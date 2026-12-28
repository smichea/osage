// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Row-major ground samples. Dictionary blocks may cross row boundaries.
use std::{
    borrow::Cow,
    ops::{Index, Range},
};

const BLOCK: usize = 64;

#[derive(Clone, Debug)]
pub(super) struct Heights {
    len: usize,
    indices: Option<Vec<u16>>,
    values: Vec<f32>,
}

impl Heights {
    pub(super) fn dense(values: Vec<f32>) -> Self {
        Self { len: values.len(), indices: None, values }
    }

    pub(super) fn parse(len: usize, encoding: Option<&str>, bytes: &[u8]) -> Result<Self, String> {
        let (indices, data) = match encoding {
            None if len.checked_mul(4) == Some(bytes.len()) => (None, bytes),
            None => return Err(format!("walk.bin: {} bytes for {len} cells", bytes.len())),
            Some("blocks64-v1") => {
                let (table, data) =
                    bytes.split_at_checked(len.div_ceil(BLOCK) * 2).ok_or("walk.bin: truncated block index")?;
                let count = data.len() / (4 * BLOCK);
                if count == 0 || count > 65536 || !data.len().is_multiple_of(4 * BLOCK) {
                    return Err("walk.bin: invalid block dictionary".into());
                }
                let indices: Vec<_> = table.as_chunks::<2>().0.iter().map(|b| u16::from_le_bytes(*b)).collect();
                if indices.iter().any(|&i| usize::from(i) >= count) {
                    return Err("walk.bin: unknown height block".into());
                }
                (Some(indices), data)
            }
            Some(other) => return Err(format!("walk.json: unknown height encoding {other}")),
        };
        let values = data.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
        Ok(Self { len, indices, values })
    }

    pub(super) fn len(&self) -> usize {
        self.len
    }

    pub(super) fn iter(&self) -> impl Iterator<Item = &f32> {
        (0..self.len).map(|id| &self[id])
    }

    // Region construction needs only two adjacent rows at a time.
    pub(super) fn row(&self, range: Range<usize>) -> Cow<'_, [f32]> {
        if self.indices.is_some() {
            Cow::Owned(range.map(|id| self[id]).collect())
        } else {
            Cow::Borrowed(&self.values[range])
        }
    }
}

impl Index<usize> for Heights {
    type Output = f32;
    #[inline]
    fn index(&self, id: usize) -> &f32 {
        match &self.indices {
            Some(indices) => &self.values[usize::from(indices[id / BLOCK]) * BLOCK + id % BLOCK],
            None => &self.values[id],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::walk::{FloorRegions, Walk};
    use bevy::math::{Vec2, Vec3Swizzles};

    #[test]
    fn dictionary_crosses_rows_and_preserves_every_bit() {
        let header =
            r#"{"cell":0.25,"columns":13,"rows":11,"origin":[0,0],"start":[1,0,1],"height_encoding":"blocks64-v1"}"#;
        let mut bytes = vec![0, 0, 1, 0, 0, 0];
        let mut values = [0f32; 128];
        values[2] = f32::from_bits(0x7fc0_0007);
        values[12] = -0.;
        values[63] = 0.125;
        values[64] = 0.25;
        bytes.extend(values.into_iter().flat_map(f32::to_le_bytes));
        let compact = Walk::parse(header, &bytes).unwrap();
        let dense = Walk::new(0.25, 13, 11, Vec2::ZERO, values.into_iter().cycle().take(143).collect(), compact.start);
        assert!(dense.heights.iter().zip(compact.heights.iter()).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert_eq!(dense.clear_cells, compact.clear_cells);
        let regions = FloorRegions::build(&compact);
        assert!(regions.connected((3, 4), (8, 6)));
        assert_eq!(dense.route(Vec2::ONE, Vec2::splat(1.75)), compact.route(Vec2::ONE, Vec2::splat(1.75)));
        for len in [0, 5, 6, 261, 262, bytes.len() - 1] {
            assert!(Walk::parse(header, &bytes[..len]).is_err());
        }
        assert!(Walk::parse(&header.replace("blocks64-v1", "other"), &bytes).is_err());
        assert!(Walk::parse(&header.replace(":13", &format!(":{}", usize::MAX)), &bytes).is_err());
        bytes[4] = 2;
        assert!(Walk::parse(header, &bytes).is_err());
    }

    #[test]
    #[ignore = "requires paired Cygnes visit manifests"]
    fn cygnes_storage_parity() {
        use std::{fs, hint::black_box, path::PathBuf, time::Instant};
        fn load(key: &str) -> Walk {
            let path = PathBuf::from(std::env::var_os(key).expect("missing manifest"));
            let manifest: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
            let read = |role: &str| {
                fs::read(
                    path.parent().unwrap().parent().unwrap().join(manifest["files"][role]["path"].as_str().unwrap()),
                )
                .unwrap()
            };
            Walk::parse(std::str::from_utf8(&read("walkHeader")).unwrap(), &read("walkHeights")).unwrap()
        }
        let dense = load("OSAGE_DENSE_GRID");
        let compact = load("OSAGE_PACKED_GRID");
        assert_eq!(
            (dense.rows, dense.columns, dense.origin, dense.cell, dense.start),
            (compact.rows, compact.columns, compact.origin, compact.cell, compact.start)
        );
        let stored = compact.heights.indices.as_ref().unwrap().len() * 2 + compact.heights.values.len() * 4;
        assert!(stored < 1024 * 1024);
        assert!(dense.heights.iter().zip(compact.heights.iter()).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert_eq!(dense.clear_cells, compact.clear_cells);
        let goal = Vec2::new(-477., 526.);
        let from = dense.start.xz();
        let route = dense.route(from, goal).expect("no dense route");
        assert_eq!(compact.route(from, goal).unwrap(), route);
        let mut previous = goal;
        for waypoint in route.iter().rev() {
            assert!(compact.clear_segment(previous, waypoint.xz()));
            previous = waypoint.xz();
        }
        println!("height bytes {stored}, clearance bytes {}, waypoints {}", compact.clear_cells.len() * 8, route.len());
        let probe = |grid: &Heights| {
            let start = Instant::now();
            let mut rng = 7u32;
            let mut sum = 0u32;
            for _ in 0..1_000_000 {
                rng = rng.wrapping_mul(1664525).wrapping_add(1013904223);
                sum = sum.wrapping_add(grid[rng as usize % grid.len()].to_bits());
            }
            black_box(sum);
            println!("{} {:?}", if grid.indices.is_some() { "packed" } else { "dense" }, start.elapsed());
            sum
        };
        for _ in 0..4 {
            assert_eq!(probe(&dense.heights), probe(&compact.heights));
        }
    }
}
