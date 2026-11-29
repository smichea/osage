// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context, Result, ensure};
use glam::{Affine3A, Mat4, Vec2, Vec3};
use gltf::{buffer, mesh::Mode};
use image::RgbaImage;
use parry3d::{
    bounding_volume::Aabb,
    partitioning::{Bvh, BvhBuildStrategy},
    query::Ray,
};
use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    sync::{Arc, Weak},
};

pub fn relative(name: &str) -> Result<&Path> {
    let p = Path::new(name);
    ensure!(
        !name.is_empty() && p.components().all(|c| matches!(c, Component::Normal(_))),
        "expected relative asset path: {name}"
    );
    Ok(p)
}

pub fn linear(x: u8) -> f32 {
    let x = f32::from(x) / 255.;
    if x <= 0.04045 { x / 12.92 } else { ((x + 0.055) / 1.055).powf(2.4) }
}

#[derive(Clone)]
struct Paint {
    texture: Option<Arc<RgbaImage>>,
    scale: Vec2,
    offset: Vec2,
    turn: f32,
    factor: [f32; 4],
    cutoff: f32,
}
impl Paint {
    fn colour(&self, uv: Vec2) -> Option<Vec3> {
        let pixel = self.texture.as_ref().map_or([255; 4], |im| {
            let uv = (Vec2::from_angle(self.turn).rotate(uv * self.scale) + self.offset).rem_euclid(Vec2::ONE);
            let x = ((uv.x * im.width() as f32) as u32).min(im.width() - 1);
            let y = ((uv.y * im.height() as f32) as u32).min(im.height() - 1);
            im.get_pixel(x, y).0
        });
        (self.factor[3] * f32::from(pixel[3]) / 255. >= self.cutoff).then(|| {
            Vec3::new(
                self.factor[0] * linear(pixel[0]),
                self.factor[1] * linear(pixel[1]),
                self.factor[2] * linear(pixel[2]),
            )
        })
    }
}

struct Part {
    pos: Arc<Vec<Vec3>>,
    normals: Arc<Vec<Vec3>>,
    uv: Arc<Vec<Vec2>>,
    triangles: Vec<[u32; 3]>,
    paint: Paint,
    tree: Bvh,
}
#[derive(Clone, Copy)]
pub struct Hit {
    pub t: f32,
    pub normal: Vec3,
    pub colour: Vec3,
}

impl Part {
    fn build(
        pos: Vec<Vec3>,
        normals: Vec<Vec3>,
        uv: Vec<Vec2>,
        triangles: Vec<[u32; 3]>,
        paint: Paint,
        budget: u64,
    ) -> Vec<Self> {
        let (pos, normals, uv) = (Arc::new(pos), Arc::new(normals), Arc::new(uv));
        let mut pending = vec![triangles];
        let mut parts = Vec::new();
        while let Some(mut faces) = pending.pop() {
            if faces.len() as u64 > budget {
                let centre = |f: [u32; 3]| (pos[f[0] as usize] + pos[f[1] as usize] + pos[f[2] as usize]) / 3.;
                let bounds = Aabb::from_points(faces.iter().copied().map(centre));
                let axis = (bounds.maxs - bounds.mins).max_position();
                let mid = faces.len() / 2;
                faces.select_nth_unstable_by(mid, |a, b| centre(*a)[axis].total_cmp(&centre(*b)[axis]).then(a.cmp(b)));
                let right = faces.split_off(mid);
                pending.push(right);
                pending.push(faces);
            } else {
                let tree = triangle_tree(&pos, &faces);
                parts.push(Self {
                    pos: pos.clone(),
                    normals: normals.clone(),
                    uv: uv.clone(),
                    triangles: faces,
                    paint: paint.clone(),
                    tree,
                });
            }
        }
        parts
    }

    fn surface(&self, ray: &Ray, id: u32, lo: f32, hi: f32) -> Option<Hit> {
        let idx = self.triangles[id as usize].map(|i| i as usize);
        let [a, b, c] = idx.map(|i| self.pos[i]);
        let ab = b - a;
        let ac = c - a;
        // Camera-to-surface distances can span thousands of tiny triangles. Form
        // the edge predicates before rounding to the precision of the stored field.
        let origin = ray.origin.as_dvec3();
        let dir = ray.dir.as_dvec3();
        let a64 = a.as_dvec3();
        let ab64 = b.as_dvec3() - a64;
        let ac64 = c.as_dvec3() - a64;
        let p = dir.cross(ac64);
        let det = ab64.dot(p);
        if det == 0. {
            return None;
        }
        let from = origin - a64;
        let u = from.dot(p) / det;
        if !(0. ..=1.).contains(&u) {
            return None;
        }
        let q = from.cross(ab64);
        let v = dir.dot(q) / det;
        if v < 0. || u + v > 1. {
            return None;
        }
        let w = Vec3::new((1. - u - v) as f32, u as f32, v as f32);
        let t = (ac64.dot(q) / det) as f32;
        if t < lo || t >= hi {
            return None;
        }
        let uv = if self.uv.is_empty() {
            let p = ray.point_at(t);
            Vec2::new(p.z.atan2(p.x) / std::f32::consts::TAU, p.y)
        } else {
            self.uv[idx[0]] * w.x + self.uv[idx[1]] * w.y + self.uv[idx[2]] * w.z
        };
        let colour = self.paint.colour(uv)?;
        let normal = if self.normals.is_empty() {
            ab.cross(ac).normalize_or_zero()
        } else {
            (self.normals[idx[0]] * w.x + self.normals[idx[1]] * w.y + self.normals[idx[2]] * w.z)
                .normalize_or(ab.cross(ac).normalize_or_zero())
        };
        Some(Hit { t, normal, colour })
    }
    fn hit(&self, ray: &Ray, lo: f32, hi: f32) -> Option<Hit> {
        let (id, _) = self.tree.cast_ray(ray, hi, |i, limit| self.surface(ray, i, lo, limit).map(|h| h.t))?;
        self.surface(ray, id, lo, hi)
    }
}
pub struct Prototype {
    parts: Vec<Part>,
    pub bounds: Aabb,
    pub triangles: u64,
}
impl Prototype {
    /// Divide an oversized variant before placing it. Vertex streams and textures are shared by its fragments.
    pub fn fragments(self, budget: u64) -> Vec<Self> {
        if self.triangles <= budget {
            return vec![self];
        }
        let mut fragments = Vec::new();
        let mut parts = Vec::new();
        let mut bounds = Aabb::new_invalid();
        let mut count = 0;
        for part in self.parts {
            let n = part.triangles.len() as u64;
            if count > budget - n {
                fragments.push(Self { parts: std::mem::take(&mut parts), bounds, triangles: count });
                bounds = Aabb::new_invalid();
                count = 0;
            }
            let a = part.tree.root_aabb();
            bounds.take_point(a.mins);
            bounds.take_point(a.maxs);
            parts.push(part);
            count += n;
        }
        fragments.push(Self { parts, bounds, triangles: count });
        fragments
    }

    /// Narrow-phase check for camera cells at the edge of a rotated crown's world box.
    pub fn intersects_box(&self, world: Aabb, inverse: Affine3A) -> bool {
        let query = Aabb::from_points(world.vertices().map(|p| inverse.transform_point3(p)));
        let transform = inverse.inverse();
        self.parts.iter().any(|part| {
            part.tree.intersect_aabb(&query).any(|id| {
                let [a, b, c] = part.triangles[id as usize].map(|i| transform.transform_point3(part.pos[i as usize]));
                parry3d::query::details::intersection_test_aabb_triangle(
                    &world,
                    &parry3d::shape::Triangle::new(a, b, c),
                )
            })
        })
    }
    pub fn hit(&self, ray: &Ray, lo: f32, hi: f32) -> Option<Hit> {
        let mut found = None;
        for p in &self.parts {
            if let Some(hit) = p.hit(ray, lo, found.map_or(hi, |h: Hit| h.t)) {
                found = Some(hit);
            }
        }
        found
    }
}

fn triangle_tree(pos: &[Vec3], faces: &[[u32; 3]]) -> Bvh {
    Bvh::from_iter(
        BvhBuildStrategy::Binned,
        faces.iter().enumerate().map(|(i, f)| {
            let [a, b, c] = f.map(|v| pos[v as usize]);
            (i, Aabb::new(a.min(b).min(c), a.max(b).max(c)))
        }),
    )
}

pub type TextureCache = HashMap<PathBuf, Weak<RgbaImage>>;

/// The Pinewood export uses one textured mesh per glTF root and chooses a variant per placement.
pub fn read_variants(path: &Path, budget: u64) -> Result<Vec<Prototype>> {
    read_cached(path, budget, &mut TextureCache::new())
}

pub fn read_cached(path: &Path, budget: u64, textures: &mut TextureCache) -> Result<Vec<Prototype>> {
    ensure!(budget > 0, "empty mesh fragment budget");
    let file = gltf::Gltf::open(path).with_context(|| path.display().to_string())?;
    let base = path.parent().context("model folder")?;
    let mut buffers = Vec::new();
    for b in file.buffers() {
        match b.source() {
            buffer::Source::Uri(u) => buffers.push(std::fs::read(base.join(relative(u)?))?),
            buffer::Source::Bin => buffers.push(file.blob.clone().context("missing GLB buffer")?),
        }
    }
    let mut variants = Vec::new();
    let scene = file.default_scene().or_else(|| file.scenes().next()).context("missing scene")?;
    for node in scene.nodes() {
        ensure!(node.children().next().is_none(), "Pinewood tree variant must be a single mesh root");
        let mesh = node.mesh().context("empty tree root")?;
        let mut m = Affine3A::from_mat4(Mat4::from_cols_array_2d(&node.transform().matrix()));
        m.translation = Default::default(); // Placement tracks the root offset separately for paged geometry.
        let normal_matrix = m.matrix3.inverse().transpose();
        let mut parts = Vec::new();
        let mut bounds = Aabb::new_invalid();
        let mut count = 0;
        for p in mesh.primitives() {
            ensure!(p.mode() == Mode::Triangles, "expected triangles");
            let reader = p.reader(|b| Some(&buffers[b.index()]));
            let pos: Vec<_> = reader
                .read_positions()
                .context("missing positions")?
                .map(|p| m.transform_point3(Vec3::from(p)))
                .collect();
            let normals: Vec<Vec3> = reader
                .read_normals()
                .map(|v| {
                    v.map(|n| Vec3::from(normal_matrix * glam::Vec3A::from_array(n)).normalize_or_zero()).collect()
                })
                .unwrap_or_default();
            ensure!(
                !pos.is_empty()
                    && pos.iter().all(|v| v.is_finite())
                    && (normals.is_empty() || normals.len() == pos.len()),
                "invalid position or normal stream"
            );
            let mat = p.material();
            let pbr = mat.pbr_metallic_roughness();
            let mut paint = Paint {
                texture: None,
                scale: Vec2::ONE,
                offset: Vec2::ZERO,
                turn: 0.,
                factor: pbr.base_color_factor(),
                cutoff: match mat.alpha_mode() {
                    gltf::material::AlphaMode::Opaque => 0.,
                    _ => mat.alpha_cutoff().unwrap_or(0.5),
                },
            };
            let mut uv_set = 0;
            if let Some(info) = pbr.base_color_texture() {
                let image = info.texture().source();
                let gltf::image::Source::Uri { uri, .. } = image.source() else {
                    anyhow::bail!("expected external tree texture")
                };
                let file = base.join(relative(uri)?);
                paint.texture = Some(if let Some(image) = textures.get(&file).and_then(Weak::upgrade) {
                    image
                } else {
                    let image = Arc::new(image::open(&file)?.into_rgba8());
                    textures.insert(file, Arc::downgrade(&image));
                    image
                });
                uv_set = info.tex_coord();
                if let Some(t) = info.texture_transform() {
                    paint.scale = t.scale().into();
                    paint.offset = t.offset().into();
                    paint.turn = t.rotation();
                    uv_set = t.tex_coord().unwrap_or(uv_set);
                }
            }
            let uv: Vec<Vec2> =
                reader.read_tex_coords(uv_set).map(|v| v.into_f32().map(Vec2::from).collect()).unwrap_or_default();
            ensure!(uv.is_empty() || uv.len() == pos.len(), "invalid texture coordinate stream");
            let indices: Vec<_> = reader.read_indices().context("expected indexed tree mesh")?.into_u32().collect();
            let (faces, tail) = indices.as_chunks::<3>();
            ensure!(
                tail.is_empty() && !faces.is_empty() && indices.iter().all(|&i| (i as usize) < pos.len()),
                "invalid tree triangle indices"
            );
            for part in Part::build(pos, normals, uv, faces.to_vec(), paint, budget) {
                let a = part.tree.root_aabb();
                bounds.take_point(a.mins);
                bounds.take_point(a.maxs);
                count += part.triangles.len() as u64;
                parts.push(part);
            }
        }
        ensure!(count > 0, "empty variant");
        variants.push(Prototype { parts, bounds, triangles: count });
    }
    ensure!(!variants.is_empty(), "no tree variants");
    Ok(variants)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn grazing_ray_at_a_tile_corner_reaches_the_surface() {
        let hash = |x: u32, z: u32| (x.wrapping_mul(2654435761) ^ z.wrapping_mul(2246822519)).wrapping_mul(3266489917);
        let p =
            |x: u32, z: u32| Vec3::new(x as f32 / 32., -6. + (hash(x, z) >> 24) as f32 / 255. * 0.02, z as f32 / 32.);
        let vertices = vec![p(0, 0), p(0, 1), p(1, 0)];
        let triangles = vec![[0, 1, 2]];
        let tree = triangle_tree(&vertices, &triangles);
        let part = Part {
            pos: vertices.into(),
            normals: Default::default(),
            uv: Default::default(),
            triangles,
            tree,
            paint: Paint { texture: None, scale: Vec2::ONE, offset: Vec2::ZERO, turn: 0., factor: [1.; 4], cutoff: 0. },
        };
        let ray = Ray::new(Vec3::new(4., 0., 6.), Vec3::new(-0.42640144, -0.6396022, -0.6396022));
        assert!(part.surface(&ray, 0, 0., 20.).is_some(), "triangle corner");
        assert!(part.hit(&ray, 0., 20.).is_some(), "triangle bounds");
    }

    #[test]
    fn camera_can_fit_in_an_empty_corner_of_a_mesh_box() {
        let pos = vec![Vec3::ZERO, 10. * Vec3::X, 10. * Vec3::Z];
        let bounds = Aabb::from_points(pos.iter().copied());
        let tree = Bvh::from_iter(BvhBuildStrategy::Binned, [(0, bounds)]);
        let part = Part {
            pos: pos.into(),
            normals: Default::default(),
            uv: Default::default(),
            triangles: vec![[0, 1, 2]],
            paint: Paint { texture: None, scale: Vec2::ONE, offset: Vec2::ZERO, turn: 0., factor: [1.; 4], cutoff: 0. },
            tree,
        };
        let mesh = Prototype { parts: vec![part], bounds, triangles: 1 };
        let near = |x: f32, z: f32| {
            let min = Vec3::new(x, -0.5, z);
            Aabb::new(min, min + 1.)
        };
        assert!(mesh.intersects_box(near(1., 1.), Affine3A::IDENTITY));
        assert!(!mesh.intersects_box(near(8., 8.), Affine3A::IDENTITY));
    }
}
