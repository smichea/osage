// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A crown's own shade: how far the sun gets into it.
//!
//! A shadow map tells a leaf in the sun from the one behind it only where
//! its texels are narrower than leaves are apart, which in a game ends with
//! the first cascade, some ten metres off. Further, the slack a lookup needs
//! before a shadow starts is wider than the gap between two leaves, and the
//! sun gets through: at 60 m a crown sends up to half as much light again as
//! it should, and beyond the last cascade twice as much.
//!
//! At load, the model is seen from each of the [`SIDES`] sides that the sun
//! may be at ([`sides`](crate::sides)). In each cell of a grid over it, the
//! share of the sun's light that gets to the leaves there is then known for
//! each of those suns; four numbers a cell tell it for any other, a logistic
//! function of the sun's direction. The leaves of a mesh read it where shadow
//! maps are too coarse (leaf_shade.wesl), and so do the model's pictures: a
//! tree sends the same light whichever shows it.

use bevy::{
    asset::RenderAssetUsages,
    image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor},
    prelude::*,
    render::render_resource::{Extent3d, ShaderType, TextureDimension, TextureFormat},
};

use crate::sides::{FINE, Model, SIDES, Seen, for_each, towards};

/// Cells along each side of the box around a model.
const CELLS: usize = 32;
/// The most that a cell's constant and slopes may be.
const HEIGHT: f32 = 6.0;
const SLOPE: f32 = 8.0;
/// As many triangles tell a model's shade as well as all of them.
const ENOUGH: usize = 200_000;
/// Pixels from one that tells the hot spot to the next, either way.
const APART: usize = 8;
/// How much a leaf that no side sees counts, beside one that faces them all.
const HIDDEN: f32 = 0.02;
/// The hot spot's width that says which sides see what a sun lights without
/// it: about that of a broad tree.
const USUAL: f32 = 25.0;
/// How much each cell leans towards the whole model, whose suns all of them
/// reach or none.
const LEANS: f32 = 0.02;

/// Tells the share of the light of a sun at `l` that gets in:
/// `1 / (1 + exp(-(x + yzw · l)))`.
type Line = Vec4;

fn told(line: Line, sun: Vec3) -> f32 {
    seen(odds(line, sun), 1.0)
}

/// The odds that this light does not get in.
fn odds(line: Line, sun: Vec3) -> f32 {
    (-(line.x + line.yzw().dot(sun))).exp()
}

/// How far the sun gets into a model.
pub(crate) struct Shade {
    low: Vec3,
    size: Vec3,
    lines: Vec<Line>,
    /// The angle between the eye and the sun at which most of the hot spot is
    /// gone. Of the leaves of a place, an eye that looks along the sun's rays
    /// sees those that the sun sees: all of them are lit. The narrower the
    /// leaves for the depth they are seen at, the sooner that ends.
    pub width: f32,
    /// How much of it is gone on the mean, by which the odds that the lines
    /// tell are divided ([`mostly_apart`]).
    mean: f32,
}

/// How much of the hot spot is gone where the sun is `angle` away from the
/// eye. Bruneton and Neyret (2012) have it end as an exponential; so does it
/// here, in the odds that a leaf is not lit ([`seen`]), which keeps the share
/// of the light that gets in under 1.
fn apart(angle: f32, width: f32) -> f32 {
    1.0 - (-angle / width).exp()
}

/// Which share of a sun's light gets to the leaves that the eye sees, for the
/// [`odds`] that it does not, once [`apart`] of the hot spot is gone: in its
/// middle all of it, out of it that of the whole place.
fn seen(odds: f32, apart: f32) -> f32 {
    (1.0 + apart * odds).recip()
}

/// The line that tells best what share of each sun's light gets in, each
/// counted for its weight: a logistic regression, which keeps the sum of the
/// light and its slopes.
fn fit(shares: &[Vec2; SIDES], suns: &[Vec3; SIDES], from: Line) -> Line {
    let mut line = from;
    for _ in 0..12 {
        let (mut slope, mut bend) = (Vec4::ZERO, Mat4::from_diagonal(Vec4::splat(1e-3)));
        for (share, sun) in shares.iter().zip(suns) {
            let (row, now) = (sun.extend(1.0).wxyz(), told(line, *sun));
            slope += row * (share.x - now) * share.y;
            bend += Mat4::from_cols(row * row.x, row * row.y, row * row.z, row * row.w) * (now * (1.0 - now) * share.y);
        }
        let step = (bend.inverse() * slope).clamp(Vec4::splat(-2.0), Vec4::splat(2.0));
        line += step;
        if step.abs().max_element() < 1e-3 {
            break;
        }
    }
    line
}

/// The eight cells around a place told in cells, and how much each counts.
fn around(at: Vec3) -> [(u32, f32); 8] {
    let at = (at - 0.5).clamp(Vec3::ZERO, Vec3::splat(CELLS as f32 - 1.0));
    let first = at.floor().min(Vec3::splat(CELLS as f32 - 2.0));
    let within = at - first;
    std::array::from_fn(|corner| {
        let far = [corner & 1, corner >> 1 & 1, corner >> 2];
        let [x, y, z] = [0, 1, 2].map(|i| first[i] as usize + far[i]);
        let counts = [0, 1, 2].map(|i| if far[i] == 1 { within[i] } else { 1.0 - within[i] });
        (((z * CELLS + y) * CELLS + x) as u32, counts.iter().product())
    })
}

/// How much of a sun's light a surface gets if nothing stands in between, of
/// normal as long as its area: a leaf on either side, wood on its own.
fn facing(normal: Vec3, sun: Vec3, leaf: bool) -> f32 {
    let facing = normal.dot(sun);
    if leaf { facing.abs() } else { facing.max(0.0) }
}

/// The light that falls on a triangle from each sun if nothing stands in
/// between, times how much an eye sees of it, on the mean from all sides,
/// beside a triangle that faces them all. An eye sees the leaves near the
/// outside of a crown, which the sun gets to more than to the others around
/// them: the light of a cell is that of what is seen of it.
///
/// `free`: the sides it is seen from, a bit each; `eyes`: how much each counts
/// under each sun ([`eyes`]).
fn light(normal: Vec3, leaf: bool, free: u32, suns: &[Vec3; SIDES], eyes: &[[f32; SIDES]; SIDES]) -> [f32; SIDES] {
    let falls = suns.map(|sun| facing(normal, sun, leaf));
    let seen: [f32; SIDES] = std::array::from_fn(|i| if free >> i & 1 == 1 { falls[i] } else { 0.0 });
    let area = normal.length().max(f32::MIN_POSITIVE);
    std::array::from_fn(|sun| {
        let shown: f32 = eyes[sun].iter().zip(&seen).map(|(counts, seen)| counts * seen).sum();
        falls[sun] * (HIDDEN + shown / area)
    })
}

/// The normal of a piece of wood on its outer side, the one that more sides
/// see: a material drawn on both sides says nothing of which it is, and some
/// models have branches inside out.
fn outer(normal: Vec3, free: u32, sides: &[Vec3; SIDES]) -> Vec3 {
    let towards: Vec3 = sides.iter().enumerate().filter(|(i, _)| free >> i & 1 == 1).map(|(_, side)| *side).sum();
    if normal.dot(towards) < 0.0 { -normal } else { normal }
}

/// The sides that a place is seen from, a bit each.
fn free(p: Vec3, sides: &[Seen]) -> u32 {
    (0..SIDES).filter(|side| sides[*side].reaches(p)).fold(0, |free, side| free | 1 << side)
}

/// How much each side counts for what is seen under a sun at each side, one
/// in all. A side near the sun would see the lit leaves alone: that is the hot
/// spot, told apart.
fn eyes(suns: &[Vec3; SIDES]) -> [[f32; SIDES]; SIDES] {
    suns.map(|sun| {
        let counts = suns.map(|side| apart(side.angle_between(sun), USUAL.to_radians()));
        counts.map(|count| count / counts.iter().sum::<f32>())
    })
}

/// How much of a hot spot of this width is gone for an eye, on the mean.
/// Little of it is left far from the sun, but there most eyes are.
fn mostly_apart(width: f32, suns: &[Vec3; SIDES], eyes: &[[f32; SIDES]; SIDES]) -> f32 {
    let under = |(sun, counts): (&Vec3, &[f32; SIDES])| -> f32 {
        suns.iter().zip(counts).map(|(side, counts)| apart(side.angle_between(*sun), width) * counts).sum()
    };
    suns.iter().zip(eyes).map(under).sum::<f32>() / SIDES as f32
}

impl Shade {
    pub fn of(model: &Model, sides: &[Seen]) -> Self {
        let (low, size) = (model.low, (model.high - model.low).max(Vec3::splat(1e-3)));
        let suns: [Vec3; SIDES] = std::array::from_fn(towards);
        let eyes = eyes(&suns);
        let some: Vec<_> = model.triangles(model.count().div_ceil(ENOUGH)).collect();
        let chunks: Vec<_> = some.chunks(some.len().div_ceil(SIDES).max(1)).collect();
        // Of some triangles: the cells around, the sides that see it, its light.
        let some = for_each(chunks.len(), |i| {
            let looked = |(p, normal, leaf): &(Vec3, Vec3, bool)| {
                let free = free(*p, sides);
                let normal = if *leaf { *normal } else { outer(*normal, free, &suns) };
                (around((*p - low) / size * CELLS as f32), free, light(normal, *leaf, free, &suns, &eyes))
            };
            chunks[i].iter().map(looked).collect::<Vec<_>>()
        })
        .concat();
        // For each sun, by cell: the light that gets there, and all of it.
        let sums = for_each(SIDES, |side| {
            let mut sums = vec![Vec2::ZERO; CELLS.pow(3)];
            for (cells, free, light) in &some {
                let light = Vec2::new(if free >> side & 1 == 1 { light[side] } else { 0.0 }, light[side]);
                for (cell, counts) in cells {
                    sums[*cell as usize] += light * *counts;
                }
            }
            sums
        });
        let whole = fit(
            &std::array::from_fn(|i| {
                let sum: Vec2 = sums[i].iter().sum();
                Vec2::new(sum.x / sum.y.max(f32::MIN_POSITIVE), 1.0)
            }),
            &suns,
            Line::ZERO,
        );
        let of = |cell: usize| {
            let all = sums.iter().map(|sums| sums[cell].y).sum::<f32>() / SIDES as f32;
            (all > 0.0).then(|| {
                let shares = std::array::from_fn(|i| {
                    let own = sums[i][cell] / all;
                    Vec2::new((own.x + LEANS * told(whole, suns[i])) / (own.y + LEANS), own.y + LEANS)
                });
                fit(&shares, &suns, whole)
            })
        };
        let layers = for_each(CELLS, |z| (0..CELLS * CELLS).map(|i| of(z * CELLS * CELLS + i)).collect::<Vec<_>>());
        let mut lines = layers.concat();
        fill(&mut lines);
        let lines = lines.into_iter().map(|line| line.unwrap_or(whole)).collect();
        let mut shade = Self { low, size, lines, width: 0.0, mean: 1.0 };
        shade.width = shade.spot(model, sides, &suns, &eyes);
        // What the hot spot gives is taken from the rest.
        shade.mean = mostly_apart(shade.width, &suns, &eyes);
        let left = shade.mean.ln();
        shade.lines.iter_mut().for_each(|line| line.x += left);
        shade
    }

    /// The line at a place of the model.
    fn at(&self, p: Vec3) -> Line {
        let around = around((p - self.low) / self.size * CELLS as f32);
        around.iter().map(|(cell, counts)| self.lines[*cell as usize] * *counts).sum()
    }

    /// The width of the hot spot that tells best how much light the leaves
    /// seen from each side get from the sun at each other.
    fn spot(&self, model: &Model, sides: &[Seen], suns: &[Vec3; SIDES], eyes: &[[f32; SIDES]; SIDES]) -> f32 {
        const WIDTHS: [f32; 12] = [1.0, 3.0, 6.0, 10.0, 15.0, 20.0, 25.0, 30.0, 40.0, 50.0, 65.0, 80.0];
        let left = WIDTHS.map(|width| mostly_apart(width.to_radians(), suns, eyes));
        let missed = for_each(SIDES, |side| {
            let apart = suns.map(|sun| WIDTHS.map(|width| apart(suns[side].angle_between(sun), width.to_radians())));
            // For each sun: the light there, and what each width tells of it.
            let mut light = [(0.0, [0.0; WIDTHS.len()]); SIDES];
            for i in 0..(FINE / APART).pow(2) {
                let [x, y] = [i % (FINE / APART), i / (FINE / APART)].map(|i| i * APART + APART / 2);
                let Some(point) = model.at(&sides[side], x, y).filter(|point| point.leaf) else { continue };
                let line = self.at(point.place);
                for (i, (lit, told)) in light.iter_mut().enumerate() {
                    let own = facing(point.normal, suns[i], true);
                    *lit += if sides[i].reaches(point.place) { own } else { 0.0 };
                    let odds = odds(line, suns[i]);
                    for (told, (apart, left)) in told.iter_mut().zip(apart[i].into_iter().zip(left)) {
                        *told += own * seen(odds, apart / left);
                    }
                }
            }
            let off = |w: usize| light.iter().map(|(lit, told)| (told[w] - lit).powi(2)).sum();
            std::array::from_fn::<f32, { WIDTHS.len() }, _>(off)
        });
        let of = |width: usize| missed.iter().map(|missed| missed[width]).sum::<f32>();
        let best = (0..WIDTHS.len()).min_by(|a, b| of(*a).total_cmp(&of(*b)));
        WIDTHS[best.unwrap_or_default()].to_radians()
    }

    /// The grid for the shader, a texel a cell.
    pub fn image(&self) -> Image {
        let byte = |v: f32, most: f32| ((v / most * 0.5 + 0.5) * 255.0).round().clamp(0.0, 255.0) as u8;
        let side = CELLS as u32;
        let mut image = Image::new(
            Extent3d { width: side, height: side, depth_or_array_layers: side },
            TextureDimension::D3,
            self.lines
                .iter()
                .flat_map(|l| [byte(l.x, HEIGHT), byte(l.y, SLOPE), byte(l.z, SLOPE), byte(l.w, SLOPE)])
                .collect(),
            TextureFormat::Rgba8Unorm,
            RenderAssetUsages::RENDER_WORLD,
        );
        image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
            address_mode_u: ImageAddressMode::ClampToEdge,
            address_mode_v: ImageAddressMode::ClampToEdge,
            address_mode_w: ImageAddressMode::ClampToEdge,
            mag_filter: ImageFilterMode::Linear,
            min_filter: ImageFilterMode::Linear,
            ..default()
        });
        image
    }
}

/// Cells without leaves take what is around them: leaves grown for the far
/// ones reach into them.
fn fill(lines: &mut [Option<Line>]) {
    while lines.iter().any(Option::is_none) && lines.iter().any(Option::is_some) {
        let before = lines.to_vec();
        for (i, line) in lines.iter_mut().enumerate().filter(|(_, line)| line.is_none()) {
            let (mut sum, mut n) = (Line::ZERO, 0.0);
            for step in [1, CELLS, CELLS * CELLS] {
                let along = i / step % CELLS;
                let beside = [(along > 0).then(|| i - step), (along < CELLS - 1).then(|| i + step)];
                for line in beside.into_iter().flatten().filter_map(|i| before[i]) {
                    (sum, n) = (sum + line, n + 1.0);
                }
            }
            *line = (n > 0.0).then(|| sum / n);
        }
    }
}

/// [`Shade`] for the shader (leaf_shade.wesl), for a mesh of the model.
#[derive(ShaderType, Reflect, Debug, Clone, Copy)]
pub(crate) struct Crown {
    /// The box's lowest corner; the hot spot's width.
    low: Vec4,
    /// Its size; [`Shade::mean`], or 0 if there is no shade to read.
    size: Vec4,
    model_from_mesh: Mat4,
    /// 1 if no shadow map holds the crown, else 0.
    alone: f32,
}

impl Crown {
    /// Of a mesh that is no part of a crown.
    pub const NONE: Self = Self { low: Vec4::ZERO, size: Vec4::ZERO, model_from_mesh: Mat4::IDENTITY, alone: 0.0 };

    /// Of what stands where the model does.
    pub fn of(shade: &Shade) -> Self {
        Self { low: shade.low.extend(shade.width), size: shade.size.extend(shade.mean), ..Self::NONE }
    }

    /// Of a mesh that the model puts at `place`.
    pub fn from(self, place: Transform) -> Self {
        Self { model_from_mesh: place.to_matrix(), ..self }
    }

    /// Of a model that `casts` a shadow or not. Shadow maps hold nothing of one
    /// that does not: its crown tells all of its own shade, however near.
    pub fn cast(self, casts: bool) -> Self {
        Self { alone: if casts { 0.0 } else { 1.0 }, ..self }
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use std::f32::consts::TAU;

    use super::*;
    use crate::sides::tests::{green, part, sheet};

    /// A crown: small leaves turned every way, evenly spread in a ball.
    pub fn ball(leaves: usize, radius: f32, side: f32) -> Mesh {
        // Steele and Vigna's SplitMix64, from 0 to 1.
        let mut state = 0u64;
        let mut random = || {
            state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
            let z = (state ^ state >> 30).wrapping_mul(0xbf58_476d_1ce4_e5b9);
            let z = (z ^ z >> 27).wrapping_mul(0x94d0_49bb_1331_11eb);
            ((z ^ z >> 31) >> 40) as f32 / (1 << 24) as f32
        };
        let mut all: Option<Mesh> = None;
        for _ in 0..leaves {
            let (z, turn, far) = (2.0 * random() - 1.0, random() * TAU, random().cbrt() * radius);
            let place = Vec3::new(turn.cos() * (1.0 - z * z).sqrt(), z, turn.sin() * (1.0 - z * z).sqrt()) * far;
            let (z, turn) = (2.0 * random() - 1.0, random() * TAU);
            let normal = Vec3::new(turn.cos() * (1.0 - z * z).sqrt(), z, turn.sin() * (1.0 - z * z).sqrt());
            let leaf = sheet(place, normal, side);
            match &mut all {
                Some(all) => all.merge(&leaf).expect("the same attributes"),
                None => all = Some(leaf),
            }
        }
        all.expect("some leaves")
    }

    #[test]
    fn the_sun_gets_to_its_side_of_a_crown() {
        let (mesh, green) = (ball(3000, 2.0, 0.12), green());
        let model = Model::of(&[part(&mesh, &green, true)]).unwrap();
        let sides = model.seen();
        let shade = Shade::of(&model, &sides);
        for sun in [Vec3::X, Vec3::new(-0.5, 0.7, 0.5).normalize(), Vec3::Y] {
            let (near, middle, far) = (shade.at(sun * 1.7), shade.at(Vec3::ZERO), shade.at(-sun * 1.7));
            let [near, middle, far] = [near, middle, far].map(|line| told(line, sun));
            assert!(near > 0.75 && far < 0.25 && near > middle && middle > far, "{sun}: {near} {middle} {far}");
        }
        // Of the leaves that the eyes see, as much of the light of each sun as
        // gets to them: a hot spot, wide or narrow, takes from some eyes what
        // it gives to others.
        let suns: [Vec3; SIDES] = std::array::from_fn(towards);
        let eyes = eyes(&suns);
        let had = mostly_apart(shade.width, &suns, &eyes);
        for width in [shade.width, 10f32.to_radians(), 40f32.to_radians()] {
            let taken = had / mostly_apart(width, &suns, &eyes);
            let apart = suns.map(|eye| suns.map(|sun| apart(eye.angle_between(sun), width) * taken));
            let mut sums = [Vec3::ZERO; SIDES];
            for (p, normal, leaf) in model.triangles(1) {
                let (free, line) = (free(p, &sides), shade.at(p));
                let falls = suns.map(|sun| facing(normal, sun, leaf));
                for (sun, sum) in sums.iter_mut().enumerate() {
                    let (lit, odds) = ((free >> sun & 1) as f32, odds(line, suns[sun]));
                    for eye in (0..SIDES).filter(|eye| free >> eye & 1 == 1) {
                        let own = falls[sun] * falls[eye] * eyes[sun][eye];
                        *sum += own * Vec3::new(lit, seen(odds, apart[eye][sun]), 1.0);
                    }
                }
            }
            for (sun, Vec3 { x: truth, y: says, z: all }) in suns.iter().zip(sums) {
                let (says, truth) = (says / all, truth / all);
                assert!((says / truth - 1.0).abs() < 0.05, "{width}, sun {sun}: {says} of {truth} told");
            }
        }
    }

    #[test]
    fn wood_has_its_outer_side_whichever_way_it_was_made() {
        let trunk = Mesh::from(Cuboid::new(1.0, 4.0, 1.0));
        let inside_out = trunk.clone().with_inverted_winding().unwrap();
        for mesh in [trunk, inside_out] {
            let bark = green();
            let model = Model::of(&[part(&mesh, &bark, false)]).unwrap();
            let sides = model.seen();
            let suns = std::array::from_fn(towards);
            for (p, normal, _) in model.triangles(1).filter(|(p, ..)| p.y > -1.9) {
                assert!(outer(normal, free(p, &sides), &suns).dot(p - Vec3::Y * p.y * 0.9) > 0.0, "{p}: {normal}");
            }
        }
    }

    #[test]
    fn an_eye_that_looks_along_the_rays_sees_only_lit_leaves() {
        let (dark, sun) = (Vec4::new(-3.0, 0.0, 0.0, 0.0), Vec3::Y);
        assert_eq!(seen(odds(dark, sun), apart(0.0, 0.1)), 1.0);
        assert!((seen(odds(dark, sun), apart(3.0, 0.001)) - told(dark, sun)).abs() < 1e-3);
    }

    /// A leaf in a crown of which every place tells the same: the shader reads
    /// it as told here, and looks up beyond the crown what else is in the way.
    #[test]
    #[ignore = "requires the SwiftShader Vulkan CPU ICD"]
    fn a_leaf_takes_the_shade_that_its_crown_tells() {
        use bevy::light::{CascadeShadowConfigBuilder, DirectionalLightShadowMap, NotShadowCaster};

        use crate::{Leaf, LeafMaterial, LeafPlugin, support};

        const SIZE: u32 = 16;
        let mut app = support::software_view(App::new(), LeafPlugin);
        // 80 m in 512 texels, too wide to tell a leaf from the next.
        app.insert_resource(DirectionalLightShadowMap { size: 512 });
        let world = app.world_mut();
        let (target, eye) = support::eye(world, UVec2::splat(SIZE), 12.0, 0.2);
        let cascades = CascadeShadowConfigBuilder { num_cascades: 1, maximum_distance: 80.0, ..default() };
        let sun = world.spawn((DirectionalLight { illuminance: 100_000.0, ..default() }, cascades.build())).id();
        let mut meshes = world.resource_mut::<Assets<Mesh>>();
        let [sheet, board] = [0.5, 1.6].map(|side| meshes.add(Rectangle::new(side, side)));
        let solid = world.resource_mut::<Assets<StandardMaterial>>().add(Color::WHITE);
        let board = world.spawn((Mesh3d(board), MeshMaterial3d(solid), Visibility::Hidden)).id();
        // The tree stands turned and twice as large; so does the leaf in it, the
        // other way, for it to face the eye.
        let tree =
            Transform::from_xyz(3.0, -1.0, 2.0).with_rotation(Quat::from_rotation_y(0.9)).with_scale(Vec3::splat(2.0));
        let place = Transform::from_matrix(tree.to_matrix().inverse());
        let leaf = world.spawn((Mesh3d(sheet), Transform::IDENTITY, NotShadowCaster)).id();
        let byte = |v: f32, most: f32| (((v / most * 0.5 + 0.5) * 255.0).round() / 255.0 * 2.0 - 1.0) * most;
        let line = Vec4::new(byte(-0.6, HEIGHT), byte(1.5, SLOPE), byte(0.4, SLOPE), byte(-0.9, SLOPE));
        let light = |app: &mut App, half: Option<f32>| {
            let mut material = Leaf::BROAD.material(StandardMaterial {
                base_color: Color::linear_rgb(0.2, 0.4, 0.1),
                perceptual_roughness: 1.0,
                reflectance: 0.0,
                ..default()
            });
            if let Some(half) = half {
                // The leaf in the middle of its crown, `half` as wide each way.
                let (low, size) = (place.translation - half, Vec3::splat(2.0 * half));
                let shade = Shade { low, size, lines: vec![line; CELLS.pow(3)], width: 0.4, mean: 1.0 };
                let cells = app.world_mut().resource_mut::<Assets<Image>>().add(shade.image());
                material.extension.shade(Crown::of(&shade), cells, place);
            }
            let material = app.world_mut().resource_mut::<Assets<LeafMaterial>>().add(material);
            app.world_mut().entity_mut(leaf).insert(MeshMaterial3d(material));
            support::at(&support::shoot(app, &target), SIZE / 2, SIZE / 2)
        };
        let shine = |app: &mut App, l: Vec3, shadows: bool| {
            let mut sun = app.world_mut().entity_mut(sun);
            sun.insert(Transform::IDENTITY.looking_to(-l, Vec3::Y));
            sun.get_mut::<DirectionalLight>().expect("the sun").shadow_maps_enabled = shadows;
        };
        // In the way of the light, `far` towards the sun.
        let block = |app: &mut App, l: Vec3, far: Option<f32>| {
            let place = Transform::from_translation(l * far.unwrap_or_default()).looking_to(-l, Vec3::Y);
            let seen = if far.is_some() { Visibility::Visible } else { Visibility::Hidden };
            app.world_mut().entity_mut(board).insert((place, seen));
        };
        let share = |l: Vec3| {
            let told = odds(line, tree.rotation.inverse() * l);
            seen(told, apart(l.angle_between(Vec3::Z), 0.4))
        };

        for l in
            [Vec3::new(0.8, 0.2, 0.6), Vec3::new(-0.3, 0.6, 0.7), Vec3::new(0.05, 0.0, 1.0), Vec3::new(0.2, 0.5, -0.8)]
        {
            let l = l.normalize();
            for shadows in [false, true] {
                shine(&mut app, l, shadows);
                block(&mut app, l, None);
                let (whole, own) = (light(&mut app, None), light(&mut app, Some(1.0)));
                let got = own / whole;
                println!("sun at {l:.2}, shadow maps {shadows}: {got:.4} gets there, {:.4} told", share(l));
                assert!(whole.min_element() > 0.001 && got.abs_diff_eq(Vec3::splat(share(l)), 0.01), "{got}");
            }
        }
        // What stands in the crown is in what the crown tells; what stands before
        // it is not.
        let l = Vec3::new(0.8, 0.2, 0.6).normalize();
        shine(&mut app, l, true);
        block(&mut app, l, None);
        let whole = light(&mut app, None);
        for (far, gets) in [(1.5, share(l)), (4.5, 0.0)] {
            block(&mut app, l, Some(far));
            let got = light(&mut app, Some(1.0)) / whole;
            println!("a board {far} m off in a crown of 2 m: {got:.4} gets there, of {gets:.4}");
            assert!(got.abs_diff_eq(Vec3::splat(gets), 0.01), "{far} m: {got}");
        }
        // Behind the eye, which a crown of 24 m is around: where the light leaves
        // it is out of what the shadow map sees.
        app.world_mut().entity_mut(eye).insert((Transform::from_xyz(0.0, 0.0, 6.0), support::sees(6.0, 0.2)));
        let l = Vec3::new(0.15, 0.1, 1.0).normalize();
        shine(&mut app, l, true);
        block(&mut app, l, None);
        let (whole, open) = (light(&mut app, None), light(&mut app, Some(12.0)));
        block(&mut app, l, Some(12.0));
        let shaded = light(&mut app, Some(12.0));
        println!("a hill behind the eye leaves {:.4} of {:.4}", shaded / whole, open / whole);
        assert!((open / whole).min_element() > share(l) - 0.01);
        assert!(shaded.max_element() < 0.02 * open.max_element(), "the sun shines through a hill");
        // A hand's breadth past where a second cascade starts, whose texels are
        // ten times as wide: the leaf casts a shadow, and none on itself.
        let cascades = CascadeShadowConfigBuilder {
            num_cascades: 2,
            first_cascade_far_bound: 7.4,
            maximum_distance: 80.0,
            ..default()
        };
        app.world_mut().entity_mut(sun).insert(cascades.build());
        app.world_mut().entity_mut(leaf).remove::<NotShadowCaster>();
        block(&mut app, l, None);
        shine(&mut app, Vec3::Z, true);
        let (whole, own) = (light(&mut app, None), light(&mut app, Some(12.0)));
        println!("where a cascade starts {:.4} gets there, of {:.4} told", own / whole, share(Vec3::Z));
        assert!((own / whole).min_element() > share(Vec3::Z) - 0.01, "a leaf stands in its own light");
        // A finger's, and aslant: the texels of the first are finer than that.
        // Then a few millimetres.
        for (past, turn) in [(0.02, 0.8), (0.01, 0.8), (0.003, 0.0)] {
            let turned = Transform::from_xyz(0.0, 0.0, 0.08 - past).with_rotation(Quat::from_rotation_y(turn));
            app.world_mut().entity_mut(leaf).insert(turned);
            let (whole, own) = (light(&mut app, None), light(&mut app, Some(12.0)));
            println!("turned by {turn}, {past} m past where it starts, {:.4} gets there", own / whole);
            assert!((own / whole).min_element() > 0.97, "a leaf stands in its own light");
        }
    }

    #[test]
    fn a_leaf_alone_is_lit_and_shades_nothing() {
        let (mesh, green) = (sheet(Vec3::ZERO, Vec3::new(0.3, 1.0, 0.2).normalize(), 1.0), green());
        let model = Model::of(&[part(&mesh, &green, true)]).unwrap();
        let shade = Shade::of(&model, &model.seen());
        assert!(shade.lines.iter().all(|line| told(*line, Vec3::Y) > 0.9));
        assert_eq!(shade.image().data.map(|data| data.len()), Some(4 * CELLS.pow(3)));
    }
}
