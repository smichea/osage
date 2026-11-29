// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::geometry::{Hit, Prototype, read_variants, relative};
use super::pages::{self, Cache, Tile};
use anyhow::{Context, Result, ensure};
use glam::{Affine3A, Quat, Vec3};
use parry3d::{
    bounding_volume::Aabb,
    partitioning::{Bvh, BvhBuildStrategy},
    query::Ray,
};
use serde::Deserialize;
use std::{collections::BTreeMap, path::Path};

#[derive(Deserialize)]
struct Chunk {
    at: [f32; 7],
    models: Vec<Model>,
}
#[derive(Deserialize)]
struct Model {
    path: String,
    variants: bool,
    places: Vec<[f32; 8]>,
}
struct Instance {
    inverse: Affine3A,
    rot: Quat,
    model: usize,
    bounds: Aabb,
}
enum Source {
    Resident(Prototype),
    Paged(Tile),
}
impl Source {
    fn bounds(&self) -> Aabb {
        match self {
            Self::Resident(m) => m.bounds,
            Self::Paged(t) => t.bounds,
        }
    }
    fn triangles(&self) -> u64 {
        match self {
            Self::Resident(m) => m.triangles,
            Self::Paged(t) => t.triangles,
        }
    }
}
pub struct Forest {
    models: Vec<Source>,
    pub cache: Cache,
    trees: Vec<Instance>,
    index: Bvh,
    regions: Vec<Region>,
    partition: Partition,
    pub faces: u64,
    placements: usize,
    variants: usize,
    pub chunks: Vec<[i32; 2]>,
}
struct Region {
    jobs: Vec<Job>,
    triangles: u64,
}
struct Job {
    instances: Vec<usize>,
    index: Bvh,
    triangles: u64,
}
impl Job {
    fn new(instances: Vec<usize>, trees: &[Instance], triangles: u64) -> Self {
        let index = Bvh::from_iter(
            BvhBuildStrategy::Binned,
            instances.iter().enumerate().map(|(slot, &id)| (slot, trees[id].bounds)),
        );
        Self { instances, index, triangles }
    }
}
enum Partition {
    Leaf(u32),
    Cut { axis: usize, plane: f32, children: Box<[Self; 2]> },
}
impl Partition {
    /// Return immediately when a local region finds an opaque surface.
    fn traverse(&self, ray: &Ray, lo: f32, hi: f32, visit: &mut impl FnMut(u32, f32, f32) -> bool) -> bool {
        match self {
            Self::Leaf(id) => visit(*id, lo, hi),
            Self::Cut { axis, plane, children } => {
                let speed = ray.dir[*axis];
                if speed == 0. {
                    // Rays on the shared plane belong to its positive child.
                    return children[usize::from(ray.origin[*axis] >= *plane)].traverse(ray, lo, hi, visit);
                }
                let crossing = (*plane - ray.origin[*axis]) / speed;
                let near = usize::from(speed < 0.);
                let far = 1 - near;
                if crossing <= lo {
                    return children[far].traverse(ray, lo, hi, visit);
                }
                if crossing >= hi {
                    return children[near].traverse(ray, lo, hi, visit);
                }
                children[near].traverse(ray, lo, crossing, visit) || children[far].traverse(ray, crossing, hi, visit)
            }
        }
    }
}
/// The cells are disjoint. Trees straddling a cut are referenced on both sides; only hits in the ray segment count.
fn partition(
    bounds: Aabb,
    ids: Vec<usize>,
    trees: &[Instance],
    models: &[Source],
    budget: u64,
    out: &mut Vec<Region>,
) -> Partition {
    let weight = |ids: &[usize]| ids.iter().map(|&i| models[trees[i].model].triangles()).sum::<u64>();
    let cost = weight(&ids);
    if cost > budget && ids.len() > 1 {
        let extent = bounds.maxs - bounds.mins;
        let mut axes = [0, 1, 2];
        axes.sort_by(|&a, &b| extent[b].total_cmp(&extent[a]));
        for axis in axes {
            let cut = (bounds.mins[axis] + bounds.maxs[axis]) * 0.5;
            let left: Vec<_> = ids.iter().copied().filter(|&i| trees[i].bounds.mins[axis] <= cut).collect();
            let right: Vec<_> = ids.iter().copied().filter(|&i| trees[i].bounds.maxs[axis] >= cut).collect();
            // A split must reduce the largest job and avoid repeated duplication of broad crowns.
            if left.is_empty() || right.is_empty() || weight(&left).max(weight(&right)) as f64 > 0.85 * cost as f64 {
                continue;
            }
            let (mut a, mut b) = (bounds, bounds);
            a.maxs[axis] = cut;
            b.mins[axis] = cut;
            let children = Box::new([
                partition(a, left, trees, models, budget, out),
                partition(b, right, trees, models, budget, out),
            ]);
            return Partition::Cut { axis, plane: cut, children };
        }
    }
    // Interlocking crowns may make another geometric cut expensive. Bound the remaining
    // instance groups independently; all groups in this region share the same light turn.
    let mut ids = ids;
    let axis = (bounds.maxs - bounds.mins).max_position();
    ids.sort_by(|&a, &b| trees[a].bounds.center()[axis].total_cmp(&trees[b].bounds.center()[axis]).then(a.cmp(&b)));
    let mut jobs = Vec::new();
    let mut group = Vec::new();
    let mut triangles = 0;
    for id in ids {
        let n = models[trees[id].model].triangles();
        if !group.is_empty() && n > budget.saturating_sub(triangles) {
            jobs.push(Job::new(std::mem::take(&mut group), trees, triangles));
            triangles = 0;
        }
        group.push(id);
        triangles += n;
    }
    jobs.push(Job::new(group, trees, triangles));
    let id = out.len() as u32;
    out.push(Region { jobs, triangles: cost });
    Partition::Leaf(id)
}

fn pose(p: &[f32], scale: f32) -> Result<(Affine3A, Quat)> {
    let q = Quat::from_xyzw(p[3], p[4], p[5], p[6]);
    ensure!(
        p.iter().all(|v| v.is_finite()) && q.is_normalized() && scale.is_finite() && scale > 0.,
        "invalid tree pose"
    );
    Ok((Affine3A::from_scale_rotation_translation(Vec3::splat(scale), q, Vec3::from_slice(p)), q))
}
impl Forest {
    pub fn load(chunks: &Path, assets: &Path, budget: u64, cache_budget: u64, tile_leaf_size: usize) -> Result<Self> {
        ensure!(budget > 0 && cache_budget > 0, "empty triangle budget");
        let list = std::fs::read_to_string(chunks.join("chunks.txt"))?;
        let mut models = Vec::new();
        let mut trees = Vec::new();
        let mut loaded = BTreeMap::new();
        let mut faces = 0;
        let mut placements = 0;
        let mut variants = 0;
        let mut coverage = Vec::new();
        for line in list.lines() {
            let id = line.split_whitespace().next().context("blank chunk name")?;
            let chunk: Chunk = serde_json::from_slice(&std::fs::read(chunks.join(relative(id)?).join("scene.json"))?)?;
            coverage.push([(chunk.at[0] / 60.).floor() as i32, (chunk.at[2] / 60.).floor() as i32]);
            let (world, turn) = pose(&chunk.at, 1.)?;
            for m in chunk.models {
                if m.places.is_empty() {
                    continue;
                }
                if !loaded.contains_key(&m.path) {
                    let mut pieces = Vec::new();
                    let path = assets.join(relative(&m.path)?);
                    if m.path.ends_with(".tiles.json") {
                        for variant in pages::catalogue(&path, budget, cache_budget)? {
                            let start = models.len();
                            models.extend(variant.into_iter().map(Source::Paged));
                            pieces.push(start..models.len());
                        }
                    } else {
                        for variant in read_variants(&path, budget)? {
                            let start = models.len();
                            models.extend(variant.fragments(budget).into_iter().map(Source::Resident));
                            pieces.push(start..models.len());
                        }
                    }
                    variants += pieces.len();
                    loaded.insert(m.path.clone(), pieces);
                }
                let pieces = &loaded[&m.path];
                ensure!(m.variants || pieces.len() == 1, "multi-root whole model is unsupported in this forest bake");
                for (i, p) in m.places.iter().enumerate() {
                    let (local, rot) = pose(p, p[7])?;
                    let place = world * local;
                    placements += 1;
                    for model in pieces[i % pieces.len()].clone() {
                        let place = match &models[model] {
                            Source::Paged(tile) => place * Affine3A::from_translation(tile.offset),
                            Source::Resident(_) => place,
                        };
                        let bounds =
                            Aabb::from_points(models[model].bounds().vertices().map(|p| place.transform_point3(p)));
                        trees.push(Instance { inverse: place.inverse(), rot: turn * rot, model, bounds });
                        faces += models[model].triangles();
                    }
                }
            }
        }
        ensure!(!trees.is_empty(), "empty forest");
        let index = Bvh::from_iter(BvhBuildStrategy::Binned, trees.iter().enumerate().map(|(i, t)| (i, t.bounds)));
        let mut regions = Vec::new();
        let partition = partition(index.root_aabb(), (0..trees.len()).collect(), &trees, &models, budget, &mut regions);
        Ok(Self {
            models,
            cache: Cache::new(cache_budget, tile_leaf_size),
            trees,
            index,
            regions,
            partition,
            faces,
            placements,
            variants,
            chunks: coverage,
        })
    }
    pub fn forest_free(&self, cell: osage_kart_boundary_light::Cell) -> bool {
        let lo = Vec3::from(cell.min);
        let world = Aabb::new(lo, lo + cell.side);
        !self.index.intersect_aabb(&world).any(|i| {
            let tree = &self.trees[i as usize];
            self.query(tree.model, |m| m.intersects_box(world, tree.inverse)).unwrap_or(false)
        })
    }
    pub fn stats(&self) -> serde_json::Value {
        serde_json::json!({
            "instances":self.placements,"placed_fragments":self.trees.len(),"variants":self.variants,"prototype_fragments":self.models.len(),
            "unique_triangles":self.models.iter().map(Source::triangles).sum::<u64>(), "instanced_triangles":self.faces,
            "regions":self.regions.len(), "max_region_triangles":self.regions.iter().map(|r|r.triangles).max(),
            "jobs":self.regions.iter().map(|r|r.jobs.len()).sum::<usize>(),
            "max_job_triangles":self.regions.iter().flat_map(|r|&r.jobs).map(|job|job.triangles).max()
        })
    }
    fn query<T>(&self, id: usize, f: impl Fn(&Prototype) -> T) -> Option<T> {
        match &self.models[id] {
            Source::Resident(m) => Some(f(m)),
            Source::Paged(tile) => self.cache.query(id, tile, f),
        }
    }
    fn tree_hit(&self, i: usize, ray: &Ray, lo: f32, hi: f32) -> Option<Hit> {
        let tree = &self.trees[i];
        let local = Ray::new(tree.inverse.transform_point3(ray.origin), tree.inverse.transform_vector3(ray.dir));
        let mut hit = self.query(tree.model, |m| m.hit(&local, lo, hi))??;
        hit.normal = tree.rot * hit.normal;
        if hit.normal.dot(ray.dir) > 0. {
            hit.normal = -hit.normal
        }
        Some(hit)
    }

    pub fn travel(&self, ray: &Ray, regional: bool) -> Leg {
        self.walk(ray, regional, |_| {})
    }

    pub fn walk(&self, ray: &Ray, regional: bool, visit: impl FnMut(u32)) -> Leg {
        self.walk_until(ray, regional, f32::MAX, visit)
    }

    pub fn walk_until(&self, ray: &Ray, regional: bool, limit: f32, mut visit: impl FnMut(u32)) -> Leg {
        if !regional {
            let hit = self
                .index
                .cast_ray(ray, limit, |i, limit| self.tree_hit(i as usize, ray, 0., limit).map(|h| h.t))
                .and_then(|(i, _)| self.tree_hit(i as usize, ray, 0., limit));
            return Leg { hit, crossings: 0, first: None, last: None };
        }
        let mut leg = Leg { hit: None, crossings: 0, first: None, last: None };
        let Some((lo, hi)) = segment(self.index.root_aabb(), ray, limit) else { return leg };
        self.partition.traverse(ray, lo, hi, &mut |id, lo, hi| {
            leg.first.get_or_insert(id);
            visit(id);
            leg.crossings += 1;
            leg.last = Some(id);
            // Slab and barycentric intersection evaluate coplanar surfaces in different arithmetic.
            let slack = 16. * f32::EPSILON * hi.max(ray.origin.abs().max_element()).max(1.);
            let near = (lo - slack).max(0.);
            for job in &self.regions[id as usize].jobs {
                let cap = leg.hit.map_or((hi + slack).min(limit), |h| h.t);
                if segment(job.index.root_aabb(), ray, cap).is_none() {
                    continue;
                }
                let found = std::cell::Cell::new(None);
                job.index.cast_ray(ray, cap, |slot, limit| {
                    let hit = self.tree_hit(job.instances[slot as usize], ray, near, limit)?;
                    found.set(Some(hit));
                    Some(hit.t)
                });
                if let Some(hit) = found.get() {
                    leg.hit = Some(hit);
                }
            }
            leg.hit.is_some()
        });
        leg
    }
}

pub struct Leg {
    pub hit: Option<Hit>,
    pub crossings: u32,
    pub first: Option<u32>,
    pub last: Option<u32>,
}

pub fn segment(bounds: Aabb, r: &Ray, limit: f32) -> Option<(f32, f32)> {
    let (mut lo, mut hi) = (0.0f32, limit);
    for a in 0..3 {
        if r.dir[a] == 0. {
            if r.origin[a] < bounds.mins[a] || r.origin[a] > bounds.maxs[a] {
                return None;
            }
        } else {
            let x = (bounds.mins[a] - r.origin[a]) / r.dir[a];
            let y = (bounds.maxs[a] - r.origin[a]) / r.dir[a];
            lo = lo.max(x.min(y));
            hi = hi.min(x.max(y));
            if hi < lo {
                return None;
            }
        }
    }
    Some((lo, hi.next_up().min(limit)))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_plane_ownership_and_early_stop() {
        let partition =
            Partition::Cut { axis: 0, plane: 0., children: Box::new([Partition::Leaf(0), Partition::Leaf(1)]) };
        let walk = |origin: Vec3, dir: Vec3, stop: bool| {
            let mut seen = Vec::new();
            partition.traverse(&Ray::new(origin, dir), 0., 2., &mut |id, lo, hi| {
                seen.push((id, lo, hi));
                stop
            });
            seen
        };
        assert_eq!(walk(Vec3::ZERO, Vec3::Y, false), [(1, 0., 2.)]);
        assert_eq!(walk(Vec3::X, -Vec3::X, false), [(1, 0., 1.), (0, 1., 2.)]);
        assert_eq!(walk(-Vec3::X, Vec3::X, true), [(0, 0., 1.)]);
    }
}
