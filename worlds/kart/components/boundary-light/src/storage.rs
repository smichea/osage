// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Lossless storage for fixed-sky fields. The sky depends only on sampled direction.
use super::{Layout, direction};
use anyhow::{Result, ensure};
use glam::{Vec2, Vec3};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Encoding {
    #[default]
    Raw,
    SkyMask,
}

pub fn sky(d: Vec3) -> Vec3 {
    Vec3::new(0.68, 0.77, 0.87).lerp(Vec3::new(0.22, 0.40, 0.76), d.y.clamp(0., 1.))
}

impl Encoding {
    pub fn file(self, face: usize) -> String {
        let suffix = match self {
            Self::Raw => "rgba32f",
            Self::SkyMask => "mask-rgba32f",
        };
        format!("face-{face}.{suffix}")
    }

    pub fn write_sky_mask(mut writer: impl Write, pixels: &[[f32; 4]]) -> Result<usize> {
        let mut mask = vec![0u8; pixels.len().div_ceil(8)];
        for (i, p) in pixels.iter().enumerate() {
            if p[3] >= 0. {
                mask[i / 8] |= 1 << (i % 8);
            }
        }
        writer.write_all(&mask)?;
        let mut bytes = mask.len();
        for p in pixels.iter().filter(|p| p[3] >= 0.) {
            for v in p {
                writer.write_all(&v.to_le_bytes())?;
            }
            bytes += 16;
        }
        writer.flush()?;
        Ok(bytes)
    }

    /// Expand into an upload buffer. On error, restore its previous length.
    pub fn append(self, layout: Layout, face: usize, mut reader: impl Read, out: &mut Vec<u8>) -> Result<()> {
        ensure!(face < 6, "invalid light field face");
        let width = layout.width()? as usize;
        let count = width * width;
        let start = out.len();
        out.try_reserve_exact(count * 16)?;
        let result = (|| {
            match self {
                Self::Raw => {
                    out.resize(start + count * 16, 0);
                    reader.read_exact(&mut out[start..])?;
                }
                Self::SkyMask => {
                    let mut mask = vec![0u8; count.div_ceil(8)];
                    reader.read_exact(&mut mask)?;
                    if !count.is_multiple_of(8) {
                        ensure!(mask[count / 8] >> (count % 8) == 0, "invalid sky mask padding");
                    }
                    let n = layout.directions as usize;
                    let sky: Vec<[u8; 16]> = (0..n * n)
                        .map(|i| {
                            let uv = (Vec2::new((i % n) as f32, (i / n) as f32) + 0.5) / n as f32;
                            let rgba = sky(direction(face, uv)).extend(-1.).to_array();
                            let mut bytes = [0; 16];
                            for (dst, v) in bytes.as_chunks_mut::<4>().0.iter_mut().zip(rgba) {
                                dst.copy_from_slice(&v.to_le_bytes())
                            }
                            bytes
                        })
                        .collect();
                    for i in 0..count {
                        if mask[i / 8] & (1 << (i % 8)) == 0 {
                            out.extend_from_slice(&sky[((i / width) % n) * n + (i % width) % n]);
                        } else {
                            let mut rgba = [0; 16];
                            reader.read_exact(&mut rgba)?;
                            out.extend_from_slice(&rgba);
                        }
                    }
                }
            }
            ensure!(reader.read(&mut [0])? == 0, "unexpected trailing light field data");
            Ok(())
        })();
        if result.is_err() {
            out.truncate(start);
        }
        result
    }
}

/// Reversible changes to decoded, little-endian RGBA32F texels, in face-major order.
pub const POSE_PATCH: &str = "pose.delta";
pub struct PosePatchWriter<W: Write> {
    output: W,
    texels: u32,
    previous: Option<u32>,
}
impl<W: Write> PosePatchWriter<W> {
    pub fn new(mut output: W, texels: u32) -> Result<Self> {
        output.write_all(b"KPD1")?;
        output.write_all(&texels.to_le_bytes())?;
        Ok(Self { output, texels, previous: None })
    }
    pub fn change(&mut self, index: u32, from: [f32; 4], to: [f32; 4]) -> Result<()> {
        ensure!(index < self.texels && self.previous.is_none_or(|p| p < index), "invalid pose change index");
        self.output.write_all(&index.to_le_bytes())?;
        for (a, b) in from.into_iter().zip(to) {
            self.output.write_all(&(a.to_bits() ^ b.to_bits()).to_le_bytes())?;
        }
        self.previous = Some(index);
        Ok(())
    }
    pub fn finish(mut self) -> Result<()> {
        self.output.flush()?;
        Ok(())
    }
}

/// Check the entire patch before touching the atlas. Applying it twice restores the original bits.
pub fn apply_pose_patch(reader: impl Read, atlas: &mut [u8]) -> Result<usize> {
    ensure!(atlas.len().is_multiple_of(16), "invalid decoded atlas");
    let texels = atlas.len() / 16;
    let limit = 8 + 20 * u64::try_from(texels)?;
    let mut bytes = Vec::new();
    reader.take(limit + 1).read_to_end(&mut bytes)?;
    ensure!(
        bytes.len() >= 8 && &bytes[..4] == b"KPD1" && u32::from_le_bytes(bytes[4..8].try_into()?) as usize == texels,
        "pose patch layout mismatch"
    );
    let (entries, tail) = bytes[8..].as_chunks::<20>();
    ensure!(tail.is_empty() && entries.len() <= texels, "invalid pose patch length");
    let index = |r: &[u8; 20]| u32::from_le_bytes(r[..4].try_into().unwrap()) as usize;
    let mut previous = None;
    for r in entries {
        let i = index(r);
        ensure!(i < texels && previous.is_none_or(|p| p < i), "invalid pose change index");
        previous = Some(i);
    }
    for r in entries {
        let start = index(r) * 16;
        for (dst, mask) in atlas[start..start + 16].iter_mut().zip(&r[4..]) {
            *dst ^= mask;
        }
    }
    Ok(entries.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Cell;
    #[test]
    fn a_pose_patch_is_reversible_and_rejects_a_bad_tail_before_writing() {
        let before = [0.1, 0.2, 0.3, -1.0];
        let after = [0.4, 0.5, 0.6, 4.2];
        let mut bytes = Vec::new();
        let mut patch = PosePatchWriter::new(&mut bytes, 1).unwrap();
        patch.change(0, before, after).unwrap();
        patch.finish().unwrap();
        let original: Vec<_> = before.into_iter().flat_map(f32::to_le_bytes).collect();
        let mut atlas = original.clone();
        assert_eq!(apply_pose_patch(bytes.as_slice(), &mut atlas).unwrap(), 1);
        assert_eq!(atlas, after.into_iter().flat_map(f32::to_le_bytes).collect::<Vec<_>>());
        apply_pose_patch(bytes.as_slice(), &mut atlas).unwrap();
        assert_eq!(atlas, original);
        bytes.push(0);
        assert!(apply_pose_patch(bytes.as_slice(), &mut atlas).is_err());
        assert_eq!(atlas, original);
    }
    #[test]
    fn mixed_sky_and_surfaces_round_trip_with_odd_sample_count() {
        let layout = Layout { cell: Cell { min: [0.; 3], side: 3. }, positions: 3, directions: 3 };
        let w = layout.width().unwrap();
        for face in 0..6 {
            let pixels: Vec<_> = (0..w * w)
                .map(|i| {
                    if i % 7 == 0 {
                        [0.23, 0.81, 0.04, i as f32]
                    } else {
                        sky(layout.ray(face, i % w, i / w).1).extend(-1.).to_array()
                    }
                })
                .collect();
            let raw: Vec<_> = pixels.iter().flatten().flat_map(|x| x.to_le_bytes()).collect();
            let mut packed = Vec::new();
            let n = Encoding::write_sky_mask(&mut packed, &pixels).unwrap();
            assert!(n < raw.len());
            let mut decoded = vec![17];
            Encoding::SkyMask.append(layout, face, &*packed, &mut decoded).unwrap();
            assert_eq!(&decoded[1..], raw);
            let mut prefix = vec![20, 21];
            assert!(Encoding::SkyMask.append(layout, face, &packed[..n - 1], &mut prefix).is_err());
            assert_eq!(prefix, [20, 21]);
        }
    }
}
