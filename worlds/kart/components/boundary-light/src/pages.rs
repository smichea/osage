// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Demand-loaded tiles of one model, in the same coordinate system and with the same material rules as resident glTF.
use super::geometry::{Prototype, TextureCache, read_cached, relative};
use anyhow::{Context, Result, ensure};
use glam::Vec3;
use parry3d::bounding_volume::Aabb;
use serde::Deserialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        OnceLock, RwLock,
        atomic::{AtomicU64, Ordering},
    },
};

pub struct Tile {
    file: PathBuf,
    pub offset: Vec3,
    pub bounds: Aabb,
    pub triangles: u64,
}

#[derive(Deserialize)]
struct Catalogue {
    version: u32,
    variants: Vec<Vec<String>>,
}

pub fn catalogue(file: &Path, job_budget: u64, cache_budget: u64) -> Result<Vec<Vec<Tile>>> {
    let description: Catalogue = serde_json::from_reader(std::fs::File::open(file)?)?;
    ensure!(description.version == 1 && !description.variants.is_empty(), "invalid geometry tile catalogue");
    let base = file.parent().context("catalogue folder")?;
    description
        .variants
        .into_iter()
        .map(|paths| {
            ensure!(!paths.is_empty(), "empty tiled variant");
            paths.into_iter().map(|name| tile_header(base, &name, job_budget, cache_budget)).collect()
        })
        .collect()
}

fn tile_header(base: &Path, name: &str, job_budget: u64, cache_budget: u64) -> Result<Tile> {
    let path = base.join(relative(name)?);
    ensure!(path.extension().is_some_and(|e| e == "gltf"), "tile needs an external-buffer .gltf header");
    let gltf = gltf::Gltf::open(&path).with_context(|| path.display().to_string())?;
    let scene = gltf.default_scene().or_else(|| gltf.scenes().next()).context("missing tile scene")?;
    let mut nodes = scene.nodes();
    let node = nodes.next().context("empty tile")?;
    ensure!(nodes.next().is_none() && node.children().next().is_none(), "tile must have one mesh root");
    let mut transform = glam::Affine3A::from_mat4(glam::Mat4::from_cols_array_2d(&node.transform().matrix()));
    let offset = transform.translation.into();
    transform.translation = Default::default();
    ensure!(transform.is_finite() && Vec3::is_finite(offset), "invalid tile transform");
    let mesh = node.mesh().context("missing tile mesh")?;
    let mut bounds = Aabb::new_invalid();
    let mut triangles = 0u64;
    for p in mesh.primitives() {
        ensure!(p.mode() == gltf::mesh::Mode::Triangles, "expected triangles");
        let count = p.indices().context("tile must be indexed")?.count();
        ensure!(count > 0 && count.is_multiple_of(3), "invalid tile index count");
        triangles = triangles.checked_add((count / 3) as u64).context("tile too large")?;
        let b = p.bounding_box();
        let (lo, hi) = (Vec3::from(b.min), Vec3::from(b.max));
        ensure!(lo.is_finite() && hi.is_finite() && lo.cmple(hi).all(), "invalid tile position bounds");
        for corner in Aabb::new(lo, hi).vertices() {
            bounds.take_point(transform.transform_point3(corner));
        }
    }
    ensure!(
        triangles > 0 && triangles <= job_budget && triangles <= cache_budget,
        "tile {} has {triangles} triangles and must fit both budgets",
        path.display()
    );
    Ok(Tile { file: path, offset, bounds, triangles })
}

struct Resident {
    mesh: Prototype,
    last_use: AtomicU64,
}
#[derive(Default)]
struct WorkingSet {
    entries: HashMap<usize, Resident>,
    textures: TextureCache,
    triangles: u64,
    peak: u64,
    loads: u64,
    evictions: u64,
}
pub struct Cache {
    budget: u64,
    leaf_size: usize,
    state: RwLock<WorkingSet>,
    clock: AtomicU64,
    failure: OnceLock<String>,
}

impl Cache {
    pub fn new(budget: u64, leaf_size: usize) -> Self {
        Self { budget, leaf_size, state: Default::default(), clock: AtomicU64::new(0), failure: OnceLock::new() }
    }

    pub fn stats(&self) -> serde_json::Value {
        let s = self.state.read().unwrap();
        serde_json::json!({"triangle_budget":self.budget,"triangles_per_leaf":self.leaf_size,"resident_triangles":s.triangles,"peak_resident_triangles":s.peak,
           "loads":s.loads,"evictions":s.evictions})
    }

    pub fn check(&self) -> Result<()> {
        if let Some(error) = self.failure.get() {
            anyhow::bail!("{error}")
        }
        Ok(())
    }

    // A read guard pins a tile whilst a ray uses it. A writer first evicts enough triangles,
    // then decodes exactly one tile. Concurrent misses cannot oversubscribe the cache.
    pub fn query<T>(&self, id: usize, tile: &Tile, f: impl Fn(&Prototype) -> T) -> Option<T> {
        if self.failure.get().is_some() {
            return None;
        }
        let tick = self.clock.fetch_add(1, Ordering::Relaxed);
        let state = self.state.read().unwrap();
        if let Some(entry) = state.entries.get(&id) {
            entry.last_use.fetch_max(tick, Ordering::Relaxed);
            return Some(f(&entry.mesh));
        }
        drop(state);
        let mut state = self.state.write().unwrap();
        if !state.entries.contains_key(&id) {
            if self.failure.get().is_some() {
                return None;
            }
            while state.triangles > self.budget - tile.triangles {
                let oldest = *state.entries.iter().min_by_key(|(_, r)| r.last_use.load(Ordering::Relaxed)).unwrap().0;
                state.triangles -= state.entries.remove(&oldest).unwrap().mesh.triangles;
                state.evictions += 1;
            }
            let mut load = || -> Result<Prototype> {
                let mut meshes = read_cached(&tile.file, tile.triangles, &mut state.textures, self.leaf_size)?;
                ensure!(meshes.len() == 1, "tile roots changed");
                let mesh = meshes.pop().unwrap();
                ensure!(
                    mesh.triangles == tile.triangles
                        && tile.bounds.mins.cmple(mesh.bounds.mins).all()
                        && tile.bounds.maxs.cmpge(mesh.bounds.maxs).all(),
                    "tile geometry exceeds its declared bounds or count"
                );
                Ok(mesh)
            };
            let mesh = match load() {
                Ok(mesh) => mesh,
                Err(e) => {
                    let _ = self.failure.set(format!("loading geometry tile {}: {e:#}", tile.file.display()));
                    return None;
                }
            };
            state.triangles += tile.triangles;
            state.peak = state.peak.max(state.triangles);
            state.loads += 1;
            state.entries.insert(id, Resident { mesh, last_use: AtomicU64::new(tick) });
        }
        let entry = &state.entries[&id];
        entry.last_use.fetch_max(tick, Ordering::Relaxed);
        Some(f(&entry.mesh))
    }
}
