// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Fixed CPU views. Reuse the source frame, depth convention and lighting
//! across candidates. Count differences in coverage separately from shading.
use super::Geometry;
use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use glam::{DVec2, DVec3, DVec4};
use image::RgbaImage;
use serde::{Deserialize, Serialize};

const SIZE: usize = 128;

#[derive(Deserialize)]
pub struct Appearance {
    pub texture: Option<String>,
    pub uv: String,
    pub factor: [f64; 4],
    pub double_sided: bool,
    pub cutoff: Option<f64>,
}

#[derive(Serialize, Debug)]
pub struct Error {
    pub mask: f64,
    pub rmse: f64,
}

struct Camera {
    origin: DVec3,
    x: DVec3,
    y: DVec3,
    z: DVec3,
}

#[derive(Clone, Copy)]
struct Pixel {
    depth: f64,
    rgb: DVec3,
}
impl Pixel {
    const EMPTY: Self = Self { depth: f64::NEG_INFINITY, rgb: DVec3::ZERO };
    fn covered(self) -> bool {
        self.depth.is_finite()
    }
}

pub struct Reference {
    material: Appearance,
    texture: Option<RgbaImage>,
    views: Vec<(Camera, Vec<Pixel>)>,
}
struct Vertex {
    xy: DVec2,
    z: f64,
    normal: DVec3,
    color: DVec4,
    uv: DVec2,
}
fn linear(c: f64) -> f64 {
    if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
}

impl Reference {
    pub fn new(source: &Geometry, material: Appearance) -> Result<Self> {
        let texture = if let Some(data) = &material.texture {
            ensure!(source.attrs.contains_key(&material.uv), "missing texture coordinates");
            let bytes = STANDARD.decode(data)?;
            let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()?;
            let mut limits = image::Limits::default();
            limits.max_image_width = Some(8192);
            limits.max_image_height = Some(8192);
            limits.max_alloc = Some(256 << 20);
            reader.limits(limits);
            Some(reader.decode()?.into_rgba8())
        } else {
            None
        };
        let mut result = Self { texture, material, views: vec![] };
        let mut lo = DVec3::splat(f64::INFINITY);
        let mut hi = -lo;
        for &idx in &source.indices {
            let p = source.position(idx);
            lo = lo.min(p);
            hi = hi.max(p);
        }
        let scale = (SIZE - 4) as f64 / (hi - lo).length();
        for vector in [
            DVec3::X,
            DVec3::Y,
            DVec3::Z,
            DVec3::ONE,
            DVec3::new(-1., 1., 1.),
            DVec3::new(1., -1., 1.),
            DVec3::new(1., 1., -1.),
        ] {
            for sign in [-1., 1.] {
                let z = vector.normalize() * sign;
                let x = z.any_orthonormal_vector();
                let cam = Camera { origin: (hi + lo) * 0.5, x: x * scale, y: z.cross(x) * scale, z };
                let image = result.render(&cam, source);
                result.views.push((cam, image));
            }
        }
        Ok(result)
    }

    fn sample(&self, uv: DVec2) -> DVec4 {
        let Some(t) = &self.texture else {
            return DVec4::ONE;
        };
        let x = (uv.x.rem_euclid(1.) * t.width() as f64) as u32;
        let y = (uv.y.rem_euclid(1.) * t.height() as f64) as u32;
        let [r, g, b, a] = t.get_pixel(x % t.width(), y % t.height()).0.map(|v| v as f64 / 255.);
        DVec4::new(linear(r), linear(g), linear(b), a)
    }
    fn render(&self, cam: &Camera, g: &Geometry) -> Vec<Pixel> {
        let mut out = vec![Pixel::EMPTY; SIZE * SIZE];
        let normals = &g.attrs["NORMAL"];
        let colors = g.attrs.get("COLOR_0");
        let uvs = g.attrs.get(&self.material.uv);
        let factor = DVec4::from_array(self.material.factor);
        let light = DVec3::new(1., 2., 3.).normalize();
        let vertices: Vec<_> = (0..g.positions.len())
            .map(|i| {
                let p = g.position(i as u32) - cam.origin;
                Vertex {
                    xy: DVec2::new(cam.x.dot(p), cam.y.dot(p)) + DVec2::splat(SIZE as f64 / 2.),
                    z: cam.z.dot(p),
                    normal: DVec3::from_array(std::array::from_fn(|j| normals[i][j] as f64)),
                    color: colors
                        .map_or(DVec4::ONE, |c| DVec4::from_array(std::array::from_fn(|j| c[i][j] as f64 / 255.))),
                    uv: uvs.map_or(DVec2::ZERO, |t| DVec2::new(t[i][0] as f64, t[i][1] as f64)),
                }
            })
            .collect();
        for tri in g.indices.as_chunks::<3>().0 {
            let [a, b, c] = tri.map(|k| &vertices[k as usize]);
            let (ab, ac) = (b.xy - a.xy, c.xy - a.xy);
            let area = ab.perp_dot(ac);
            if area.abs() < 1e-12 || (!self.material.double_sided && area < 0.) {
                continue;
            }
            let low = a.xy.min(b.xy).min(c.xy).floor().max(DVec2::ZERO);
            let high = a.xy.max(b.xy).max(c.xy).ceil().min(DVec2::splat(SIZE as f64));
            for y in low.y as usize..high.y as usize {
                for x in low.x as usize..high.x as usize {
                    let p = DVec2::new(x as f64 + 0.5, y as f64 + 0.5) - a.xy;
                    let v = p.perp_dot(ac) / area;
                    let w = ab.perp_dot(p) / area;
                    let u = 1. - v - w;
                    if u.min(v).min(w) < -1e-10 {
                        continue;
                    }
                    let pixel = &mut out[y * SIZE + x];
                    let depth = a.z * u + b.z * v + c.z * w;
                    if depth <= pixel.depth {
                        continue;
                    }
                    let tex = self.sample(a.uv * u + b.uv * v + c.uv * w);
                    let color = tex * factor * (a.color * u + b.color * v + c.color * w);
                    if self.material.cutoff.is_some_and(|threshold| color.w < threshold) {
                        continue;
                    }
                    let normal = (a.normal * u + b.normal * v + c.normal * w).normalize_or_zero() * area.signum();
                    let rgb = color.truncate() * (0.2 + 0.8 * light.dot(normal).max(0.));
                    *pixel = Pixel { depth, rgb };
                }
            }
        }
        out
    }

    pub fn compare(&self, g: &Geometry) -> Result<Error> {
        let (mut union, mut diff, mut squared) = (0usize, 0usize, 0.);
        for (camera, reference) in &self.views {
            for (a, b) in reference.iter().zip(self.render(camera, g)) {
                if a.covered() || b.covered() {
                    union += 1;
                    diff += usize::from(a.covered() != b.covered());
                    squared += a.rgb.distance_squared(b.rgb);
                }
            }
        }
        ensure!(union > 0 && squared.is_finite(), "no comparable image");
        Ok(Error { mask: diff as f64 / union as f64, rmse: (squared / (3 * union) as f64).sqrt() })
    }
}
