// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Sparse per-texel pose decisions. The first six layers keep the existing light-field layout.
//! A root with depth -2 addresses a preorder tree in additional RGBA32F layers.
use anyhow::{Result, ensure};
use std::io::{Read, Write};

pub const GROUP_FILE: &str = "groups.kgt";
const LEAF: u32 = u32::MAX;
const BRANCH: f32 = -2.;
const CAMERA_FACES: usize = 6;

#[derive(PartialEq)]
pub enum Decision {
    Value([u32; 4]),
    Choose { group: u32, calm: Box<Self>, raised: Box<Self> },
}
impl Decision {
    pub fn choose(group: u32, calm: Self, raised: Self) -> Self {
        if calm == raised { calm } else { Self::Choose { group, calm: Box::new(calm), raised: Box::new(raised) } }
    }
    fn write(&self, out: &mut impl Write, remaining: &mut u64) -> Result<()> {
        ensure!(*remaining > 0, "group decisions exceed the addressable atlas layers");
        *remaining -= 1;
        match self {
            Self::Value(words) => {
                out.write_all(&LEAF.to_le_bytes())?;
                for word in words {
                    out.write_all(&word.to_le_bytes())?;
                }
            }
            Self::Choose { group, calm, raised } => {
                out.write_all(&group.to_le_bytes())?;
                calm.write(out, remaining)?;
                raised.write(out, remaining)?;
            }
        }
        Ok(())
    }
}
pub struct GroupWriter<W: Write> {
    out: W,
    previous: Option<u32>,
    texels: u32,
    remaining: u64,
}
impl<W: Write> GroupWriter<W> {
    pub fn new(mut out: W, texels: u32, groups: u32) -> Result<Self> {
        ensure!((1..=32).contains(&groups), "invalid group count");
        out.write_all(b"KGT1")?;
        out.write_all(&texels.to_le_bytes())?;
        out.write_all(&groups.to_le_bytes())?;
        Ok(Self { out, previous: None, texels, remaining: 250 * u64::from(texels) / CAMERA_FACES as u64 })
    }
    pub fn append(&mut self, index: u32, tree: &Decision) -> Result<()> {
        ensure!(index < self.texels && self.previous.is_none_or(|p| p < index), "invalid group texel index");
        self.out.write_all(&index.to_le_bytes())?;
        tree.write(&mut self.out, &mut self.remaining)?;
        self.previous = Some(index);
        Ok(())
    }
    pub fn finish(mut self) -> Result<()> {
        self.out.flush()?;
        Ok(())
    }
}

fn word(input: &mut impl Read) -> Result<u32> {
    let mut bytes = [0; 4];
    input.read_exact(&mut bytes)?;
    Ok(u32::from_le_bytes(bytes))
}
fn halves(id: u32) -> [f32; 2] {
    [(id & 65535) as f32, (id >> 16) as f32]
}
struct Decoder<'a, R> {
    input: &'a mut R,
    groups: u32,
    capacity: usize,
    layer_size: usize,
    data: &'a mut Vec<u8>,
}
impl<R: Read> Decoder<'_, R> {
    fn node(&mut self, path: u32) -> Result<u32> {
        let index = self.data.len() / 16 - CAMERA_FACES * self.layer_size;
        ensure!(index < self.capacity, "group decisions exceed the addressable atlas layers");
        let tag = word(self.input)?;
        let at = self.data.len();
        if tag == LEAF {
            let mut rgba = [0; 16];
            self.input.read_exact(&mut rgba)?;
            let valid = rgba.as_chunks::<4>().0.iter().map(|w| f32::from_le_bytes(*w)).all(f32::is_finite);
            let depth = f32::from_le_bytes(rgba[12..].try_into()?);
            ensure!(valid && (depth == -1. || depth >= 0.), "invalid pose leaf");
            self.data.extend_from_slice(&rgba);
        } else {
            ensure!(tag < self.groups && path & (1 << tag) == 0, "invalid or repeated group branch");
            self.data.extend_from_slice(&[0; 16]);
            self.node(path | (1 << tag))?;
            let right = self.node(path | (1 << tag))?;
            let [lo, hi] = halves(right);
            put(&mut self.data[at..at + 16], [tag as f32, lo, hi, BRANCH]);
        }
        Ok(u32::try_from(index)?)
    }
}
fn put(bytes: &mut [u8], values: [f32; 4]) {
    for (dst, src) in bytes.as_chunks_mut::<4>().0.iter_mut().zip(values) {
        *dst = src.to_le_bytes();
    }
}

/// Consume a decoded camera page and append the decision layers. Failed construction cannot publish a partial page.
pub fn group_image(
    mut input: impl Read,
    mut data: Vec<u8>,
    width: u32,
    groups: u32,
    records: u32,
) -> Result<(Vec<u8>, u32)> {
    ensure!((1..=4096).contains(&width) && (1..=32).contains(&groups), "invalid group layout");
    let layer_size = width as usize * width as usize;
    let total = CAMERA_FACES * layer_size;
    ensure!(data.len() == total * 16 && records as usize <= total, "invalid base atlas size or record count");
    let mut magic = [0; 4];
    input.read_exact(&mut magic)?;
    ensure!(
        &magic == b"KGT1" && word(&mut input)? as usize == total && word(&mut input)? == groups,
        "group header mismatch"
    );
    // WebGPU guarantees at least 256 array layers.
    let mut decoder =
        Decoder { input: &mut input, groups, capacity: (256 - CAMERA_FACES) * layer_size, layer_size, data: &mut data };
    let mut previous = None;
    for _ in 0..records {
        let index = word(decoder.input)? as usize;
        ensure!(index < total && previous.is_none_or(|p| p < index), "invalid group texel order");
        let root = decoder.node(0)?;
        let [lo, hi] = halves(root);
        put(&mut decoder.data[index * 16..index * 16 + 16], [lo, hi, 0., BRANCH]);
        previous = Some(index);
    }
    ensure!(input.read(&mut [0])? == 0, "unexpected group data");
    let layer_bytes = layer_size * 16;
    let layers = data.len().div_ceil(layer_bytes);
    data.resize(layers * layer_bytes, 0);
    Ok((data, layers as u32))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn malformed_tree_cannot_reach_the_shader() {
        let pixel = || Decision::Value([1.0f32.to_bits(); 4]);
        let invalid_trees = [
            Decision::Choose { group: 2, calm: Box::new(pixel()), raised: Box::new(pixel()) },
            Decision::Choose {
                group: 0,
                calm: Box::new(Decision::Choose { group: 0, calm: Box::new(pixel()), raised: Box::new(pixel()) }),
                raised: Box::new(pixel()),
            },
            Decision::Value([0, 0, 0, BRANCH.to_bits()]),
        ];
        for tree in invalid_trees {
            let mut bytes = Vec::new();
            let mut writer = GroupWriter::new(&mut bytes, 6, 2).unwrap();
            writer.append(0, &tree).unwrap();
            writer.finish().unwrap();
            assert!(group_image(bytes.as_slice(), vec![0; 6 * 16], 1, 2, 1).is_err());
        }
    }
}
