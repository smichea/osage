// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Convert Pinewood-style indexed glTF roots to spatial tiles with bounded input windows and disk-backed buckets.
use crate::geometry::relative;
use anyhow::{Context, Result, ensure};
use glam::Vec3;
use gltf::{Accessor, Semantic, accessor::DataType, buffer::Source, mesh::Mode};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write},
    path::Path,
};

struct Stream {
    file: File,
    offset: u64,
    count: usize,
    stride: usize,
    size: usize,
    first: usize,
    window: Vec<u8>,
}
impl Stream {
    fn open(base: &Path, a: &Accessor) -> Result<Self> {
        let view = a.view().context("tile export needs a dense buffer view")?;
        ensure!(a.sparse().is_none() && a.count() > 0, "empty or sparse accessor");
        let buffer = view.buffer();
        let Source::Uri(uri) = buffer.source() else { anyhow::bail!("tile export needs external buffers") };
        let file = File::open(base.join(relative(uri)?))?;
        let size = a.size();
        let stride = view.stride().unwrap_or(size);
        ensure!(stride >= size && size > 0, "invalid accessor stride");
        let last = (a.count() - 1)
            .checked_mul(stride)
            .and_then(|n| n.checked_add(a.offset()))
            .and_then(|n| n.checked_add(size))
            .context("accessor byte range overflow")?;
        let file_len = file.metadata()?.len();
        ensure!(
            last <= view.length() && view.offset().checked_add(last).is_some_and(|n| n as u64 <= file_len),
            "accessor exceeds source data"
        );
        Ok(Self {
            file,
            offset: (view.offset() + a.offset()) as u64,
            count: a.count(),
            stride,
            size,
            first: usize::MAX,
            window: Vec::new(),
        })
    }
    fn get(&mut self, i: usize) -> Result<&[u8]> {
        ensure!(i < self.count, "index outside vertex stream");
        let per_window = (65536 / self.stride).max(1);
        let first = i / per_window * per_window;
        if self.first != first {
            let records = per_window.min(self.count - first);
            self.window.resize((records - 1) * self.stride + self.size, 0);
            self.file.seek(SeekFrom::Start(self.offset + (first * self.stride) as u64))?;
            self.file.read_exact(&mut self.window)?;
            self.first = first;
        }
        let offset = (i - first) * self.stride;
        Ok(&self.window[offset..offset + self.size])
    }
}
fn position(bytes: &[u8]) -> Vec3 {
    Vec3::from_array(std::array::from_fn(|i| f32::from_le_bytes(bytes[i * 4..i * 4 + 4].try_into().unwrap())))
}
fn indices(stream: &mut Stream, face: usize) -> Result<[u32; 3]> {
    let mut tri = [0; 3];
    for (j, id) in tri.iter_mut().enumerate() {
        *id = match stream.get(face * 3 + j)? {
            [x] => u32::from(*x),
            [a, b] => u32::from(u16::from_le_bytes([*a, *b])),
            [a, b, c, d] => u32::from_le_bytes([*a, *b, *c, *d]),
            _ => anyhow::bail!("unsupported index type"),
        };
    }
    Ok(tri)
}
struct Attribute {
    name: String,
    stream: Stream,
    accessor: Value,
}
struct TileWriter<'a> {
    dir: &'a Path,
    template: &'a Value,
    node: Value,
    attrs: Vec<Attribute>,
    material: Option<usize>,
    serial: &'a mut usize,
}
impl TileWriter<'_> {
    fn emit(&mut self, faces: &[[u32; 3]]) -> Result<String> {
        let mut remap = HashMap::new();
        let mut vertices = Vec::new();
        let mut bytes = Vec::new();
        for tri in faces {
            for &id in tri {
                let local = *remap.entry(id).or_insert_with(|| {
                    let i = vertices.len() as u32;
                    vertices.push(id);
                    i
                });
                bytes.extend(local.to_le_bytes());
            }
        }
        let mut views = vec![json!({"buffer":0,"byteLength":bytes.len()})];
        let mut accessors = vec![json!({"bufferView":0,"componentType":5125,"type":"SCALAR","count":faces.len()*3})];
        let mut attributes = json!({});
        for attr in &mut self.attrs {
            bytes.resize(bytes.len().next_multiple_of(4), 0);
            let start = bytes.len();
            let mut lo = Vec3::splat(f32::INFINITY);
            let mut hi = -lo;
            for &id in &vertices {
                let sample = attr.stream.get(id as usize)?;
                if attr.name == "POSITION" {
                    let p = position(sample);
                    ensure!(p.is_finite(), "non-finite position");
                    lo = lo.min(p);
                    hi = hi.max(p);
                }
                bytes.extend(sample);
            }
            let mut a = attr.accessor.clone();
            a["bufferView"] = views.len().into();
            a["count"] = vertices.len().into();
            if attr.name == "POSITION" {
                a["min"] = json!(lo.to_array());
                a["max"] = json!(hi.to_array());
            }
            attributes[&attr.name] = accessors.len().into();
            views.push(json!({"buffer":0,"byteOffset":start,"byteLength":bytes.len()-start}));
            accessors.push(a);
        }
        let mut tile = self.template.clone();
        let mut primitive = json!({"attributes":attributes,"indices":0});
        if let Some(id) = self.material {
            primitive["material"] = id.into();
        }
        let id = *self.serial;
        *self.serial += 1;
        let bin = format!("tile-{id}.bin");
        tile["buffers"] = json!([{"byteLength":bytes.len(),"uri":bin}]);
        tile["bufferViews"] = views.into();
        tile["accessors"] = accessors.into();
        tile["meshes"] = json!([{"primitives":[primitive]}]);
        tile["nodes"] = json!([self.node]);
        fs::write(self.dir.join(&bin), bytes)?;
        let name = format!("tile-{id}.gltf");
        fs::write(self.dir.join(&name), serde_json::to_vec(&tile)?)?;
        Ok(name)
    }
}

// Split along all long axes of the primitive. Very dense or overlapping buckets are
// drained into bounded pages in original triangle order, including coincident centroids.
fn primitive_tiles(
    writer: &mut TileWriter,
    pos: &mut Stream,
    index: &mut Stream,
    bounds: gltf::mesh::BoundingBox,
    limit: usize,
) -> Result<Vec<String>> {
    let n = index.count / 3;
    ensure!(index.count.is_multiple_of(3), "incomplete triangle");
    if n <= limit {
        let faces = (0..n).map(|i| indices(index, i)).collect::<Result<Vec<_>>>()?;
        return Ok(vec![writer.emit(&faces)?]);
    }
    let lo = Vec3::from(bounds.min);
    let extent = Vec3::from(bounds.max) - lo;
    ensure!(lo.is_finite() && extent.is_finite() && extent.cmpge(Vec3::ZERO).all(), "invalid position bounds");
    let mut dims = [1usize; 3];
    while dims.iter().product::<usize>() < n.div_ceil(limit).min(64) {
        let axis =
            (0..3).max_by(|&a, &b| (extent[a] / dims[a] as f32).total_cmp(&(extent[b] / dims[b] as f32))).unwrap();
        dims[axis] *= 2;
    }
    let tmp = tempfile::Builder::new().prefix(".buckets-").tempdir_in(writer.dir)?;
    let mut buckets = (0..dims.iter().product::<usize>())
        .map(|i| File::create(tmp.path().join(i.to_string())).map(BufWriter::new))
        .collect::<std::io::Result<Vec<_>>>()?;
    for i in 0..n {
        let tri = indices(index, i)?;
        let mut centroid = Vec3::ZERO;
        for v in tri {
            centroid += position(pos.get(v as usize)?) / 3.;
        }
        let at: [usize; 3] = std::array::from_fn(|j| {
            if extent[j] > 0. {
                (((centroid[j] - lo[j]) / extent[j] * dims[j] as f32) as usize).min(dims[j] - 1)
            } else {
                0
            }
        });
        let bucket = &mut buckets[(at[2] * dims[1] + at[1]) * dims[0] + at[0]];
        for v in tri {
            bucket.write_all(&v.to_le_bytes())?;
        }
    }
    let mut tiles = Vec::new();
    let mut faces = Vec::new();
    for (id, mut bucket) in buckets.into_iter().enumerate() {
        bucket.flush()?;
        drop(bucket);
        let file = File::open(tmp.path().join(id.to_string()))?;
        let mut left = usize::try_from(file.metadata()?.len() / 12)?;
        let mut reader = BufReader::new(file);
        while left > 0 {
            faces.clear();
            let batch = limit.min(left);
            for _ in 0..batch {
                let mut data = [0; 12];
                reader.read_exact(&mut data)?;
                faces.push(std::array::from_fn(|i| u32::from_le_bytes(data[i * 4..i * 4 + 4].try_into().unwrap())));
            }
            tiles.push(writer.emit(&faces)?);
            left -= batch;
        }
    }
    Ok(tiles)
}

pub fn run(args: &[String]) -> Result<()> {
    ensure!(args.len() == 3, "--tile-model INPUT.gltf NEW_DIR TRIANGLES_PER_TILE");
    let file = Path::new(&args[0]);
    let out = Path::new(&args[1]);
    let limit = args[2].parse::<usize>()?;
    ensure!(
        file.extension().is_some_and(|e| e == "gltf") && (1..=u32::MAX as usize / 3).contains(&limit),
        "expected JSON glTF and positive page size"
    );
    ensure!(!out.exists(), "output already exists");
    let parent = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let staging = tempfile::Builder::new().prefix(".kart-tiles-").tempdir_in(parent)?;
    let dir = staging.path();
    let base = file.parent().context("source folder")?;
    let header = fs::read(file)?;
    let gltf = gltf::Gltf::from_slice(&header)?;
    let raw: Value = serde_json::from_slice(&header)?;
    let mut template = json!({"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}]});
    for k in ["materials", "textures", "images", "samplers", "extensionsUsed", "extensionsRequired"] {
        if let Some(v) = raw.get(k) {
            template[k] = v.clone();
        }
    }
    // Reuse a texture across all generated tiles. Keep the source subdirectories in a dedicated namespace.
    if let Some(images) = template.get_mut("images").and_then(Value::as_array_mut) {
        for image in images {
            let name = relative(image["uri"].as_str().context("tile export needs external images")?)?;
            let dst = dir.join("images").join(name);
            fs::create_dir_all(dst.parent().unwrap())?;
            fs::copy(base.join(name), dst)?;
            image["uri"] = format!("images/{}", name.display()).into();
        }
    }
    let scene = gltf.default_scene().or_else(|| gltf.scenes().next()).context("missing scene")?;
    let mut variants = Vec::new();
    let mut serial = 0;
    for node in scene.nodes() {
        ensure!(node.children().next().is_none(), "expected a single mesh per variant root");
        let mesh = node.mesh().context("missing root mesh")?;
        // Match the original baker: atlas variants side by side in the asset share a placement origin.
        let mut matrix = node.transform().matrix();
        matrix[3] = [0., 0., 0., 1.];
        let output_node = json!({"mesh":0,"matrix":matrix.as_flattened()});
        let mut tiles = Vec::new();
        for p in mesh.primitives() {
            ensure!(p.mode() == Mode::Triangles, "expected triangle primitives");
            let position = p.get(&Semantic::Positions).context("missing positions")?;
            ensure!(position.data_type() == DataType::F32 && position.size() == 12, "expected float3 positions");
            let mut pos = Stream::open(base, &position)?;
            let mut index = Stream::open(base, &p.indices().context("expected indexed primitive")?)?;
            let mut attrs = Vec::new();
            for (semantic, a) in p.attributes() {
                if !matches!(semantic, Semantic::Positions | Semantic::Normals | Semantic::TexCoords(_)) {
                    continue;
                }
                let src = &raw["accessors"][a.index()];
                let mut accessor = json!({"componentType":src["componentType"],"type":src["type"]});
                if a.normalized() {
                    accessor["normalized"] = true.into();
                }
                ensure!(a.count() == position.count(), "attribute count differs from position count");
                attrs.push(Attribute { name: semantic.to_string(), stream: Stream::open(base, &a)?, accessor });
            }
            let mut writer = TileWriter {
                dir,
                template: &template,
                node: output_node.clone(),
                attrs,
                material: p.material().index(),
                serial: &mut serial,
            };
            tiles.extend(primitive_tiles(&mut writer, &mut pos, &mut index, p.bounding_box(), limit)?);
        }
        ensure!(!tiles.is_empty(), "empty variant");
        variants.push(tiles);
    }
    ensure!(!variants.is_empty(), "no variants");
    fs::write(dir.join("model.tiles.json"), serde_json::to_vec(&json!({"version":1,"variants":variants}))?)?;
    fs::rename(dir, out)?;
    eprintln!("Exported {serial} geometry tiles");
    Ok(())
}
