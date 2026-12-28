// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Ground that varies, and does not repeat:
//!
//! - **variation:** a standard material whose colour is multiplied, in
//!   world space, by clumps a metre or two across and by drier and lusher
//!   patches tens of metres across, so that a tiled grain no longer reads as
//!   a carpet and the ground keeps texture where the grain has blurred to
//!   its mean;
//! - **no tile** ([`Ground::with_grain`]): the grain — the surface's colour
//!   map, given to this material instead of the standard one — is sampled
//!   by hexagonal cells, each shifted and turned by a hash of where it is,
//!   blended across their edges ([`hex_tiles`]): no period anywhere;
//! - **a paved path** ([`Ground::paved`]): on a mesh whose texture
//!   coordinates are metres across and along a road, the road's history
//!   drawn from the distance — paving seams, repaired patches, cracks,
//!   stains — a deterministic function of where, the same on every client.
//!
//! Octaves smaller than a few pixels fade out, so the far ground does not
//! shimmer. A world chooses the strengths, sizes and colours; the engine
//! provides the material. Every tier: a few noise lookups a pixel, and
//! three samples of the grain where it is not tiled.

use bevy::{
    asset::embedded_asset,
    mesh::MeshVertexBufferLayoutRef,
    pbr::{ExtendedMaterial, MaterialExtension, MaterialExtensionKey, MaterialExtensionPipeline, MeshPipelineKey},
    prelude::*,
    render::{
        RenderApp,
        render_resource::{AsBindGroup, RenderPipelineDescriptor, SpecializedMeshPipelineError},
    },
    shader::{ShaderRef, load_shader_library},
};

/// The standard material with [`Ground`] variation.
pub type GroundMaterial = ExtendedMaterial<StandardMaterial, Ground>;

/// How a ground varies.
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
#[bind_group_data(GroundKey)]
pub struct Ground {
    /// Strength of the clumps and of the patches (0 to 1), the size of a
    /// clump and of a patch in metres.
    #[uniform(100)]
    pub variation: Vec4,
    /// The colour multiplier of a dry patch (yellower, paler).
    #[uniform(101)]
    pub dry: Vec4,
    /// The colour multiplier of a lush patch (darker, greener).
    #[uniform(102)]
    pub lush: Vec4,
    /// The grain: x 1 to sample it without a tile (hexagonal cells), 0 as
    /// a plain repeat; y its repeat in metres of texture coordinates; z
    /// how far a cell may turn (1: any angle); w how sharp the blend
    /// between cells is.
    #[uniform(103)]
    pub tiling: Vec4,
    /// A paved path's history: x strength (0 none), y the length of a
    /// stretch in metres, each with its own patches and cracks; z the
    /// road's width in metres; w the colour of fresh asphalt in a patch,
    /// as a multiplier.
    #[uniform(104)]
    pub path: Vec4,
    /// The surface's colour map, multiplied in place of the standard
    /// material's (which should then have none). White when there is none.
    #[texture(105)]
    #[sampler(106)]
    pub grain: Option<Handle<Image>>,
    /// Rock on steep ground (D-081): x its strength (0 none), y the
    /// repeat of its grain in metres, z the strength of its strata, w how
    /// far apart they lie, m. The grain is projected along the three axes,
    /// as a cliff has no texture coordinates of its own.
    #[uniform(107)]
    pub rock: Vec4,
    #[texture(108)]
    #[sampler(109)]
    pub rock_grain: Option<Handle<Image>>,
    /// Mown grass in stripes (D-101): x how much lighter or darker a
    /// stripe looks as its blades lean away from or towards the eye (0
    /// none), y a stripe's width, m; z and w the direction the mower went.
    /// Mown where the vertex colour's alpha says so (1 mown, 0 not).
    #[uniform(110)]
    pub mowing: Vec4,
    /// The shadows of clouds passing over (D-108): x how much a shadow
    /// darkens the ground (0 none), y a cloud's size, m; z and w the wind
    /// that carries them, m/s — the shader moves them by the engine's
    /// clock, so that the material itself changes only with the weather.
    #[uniform(111)]
    pub clouds: Vec4,
    /// Request the short directional shadow test on this receiver.
    /// See [`Ground::with_solar_contacts`] for the view requirements.
    pub solar_contacts: bool,
}

impl Ground {
    /// A meadow in summer: clumps of 1.6 m, patches of 22 m, dry ones
    /// straw-coloured, lush ones a deeper green.
    pub fn meadow() -> Self {
        Self {
            variation: Vec4::new(0.38, 0.8, 1.6, 22.0),
            dry: Vec4::new(1.35, 1.12, 0.72, 1.0),
            lush: Vec4::new(0.78, 0.92, 0.8, 1.0),
            ..Self::none()
        }
    }

    /// Asphalt: faint clumps, wide patches a little greyer or darker.
    pub fn asphalt() -> Self {
        Self {
            variation: Vec4::new(0.12, 0.35, 2.5, 30.0),
            dry: Vec4::new(1.12, 1.1, 1.08, 1.0),
            lush: Vec4::new(0.9, 0.9, 0.92, 1.0),
            ..Self::none()
        }
    }

    /// The same ground with no variation: the standard material's look.
    pub fn none() -> Self {
        Self {
            variation: Vec4::new(0.0, 0.0, 1.0, 1.0),
            dry: Vec4::ONE,
            lush: Vec4::ONE,
            tiling: Vec4::new(0.0, 1.0, 1.0, 6.0),
            path: Vec4::new(0.0, 40.0, 12.0, 0.8),
            grain: None,
            rock: Vec4::new(0.0, 6.0, 0.0, 2.0),
            rock_grain: None,
            mowing: Vec4::new(0.0, 4.0, 0.0, 1.0),
            clouds: Vec4::new(0.0, 180.0, 0.0, 0.0),
            solar_contacts: false,
        }
    }

    /// Enable experimental contact shadows from one shadow-mapped sun on
    /// forward ground. Uses the camera's `ContactShadows` budget (set
    /// by Osage on T3/T4 raster views) and yields to native contacts on
    /// the light. A custom view with that component also opts in. The
    /// camera can miss off-screen or hidden objects. See D-1247.
    pub fn with_solar_contacts(self) -> Self {
        Self { solar_contacts: true, ..self }
    }

    /// Takes the grain `colour`, repeated every `tile` metres, sampled
    /// without a tile when `untiled`. Its standard material should then
    /// carry no colour map ([`untextured`]).
    pub fn with_grain(self, colour: Handle<Image>, tile: f32, untiled: bool) -> Self {
        Self { tiling: Vec4::new(if untiled { 1.0 } else { 0.0 }, tile, 1.0, 6.0), grain: Some(colour), ..self }
    }

    /// Rock where the ground is steep: the grain `colour` (a brightness
    /// map at the same mean as the surface's grain), repeated every `tile`
    /// metres, with strata of `strata` strength every `spacing` metres of
    /// height.
    pub fn with_rock(self, colour: Handle<Image>, tile: f32, strata: f32, spacing: f32) -> Self {
        Self { rock: Vec4::new(1.0, tile, strata, spacing), rock_grain: Some(colour), ..self }
    }

    /// Mown in stripes `width` metres wide, the mower going along
    /// `direction` and back, each stripe `strength` lighter or darker by
    /// the way its blades lean from the eye — where the vertex colour's
    /// alpha says the grass is mown.
    pub fn mown(self, strength: f32, width: f32, direction: Vec2) -> Self {
        let d = direction.normalize_or(Vec2::Y);
        Self { mowing: Vec4::new(strength, width, d.x, d.y), ..self }
    }

    /// Draws a road's history on a mesh whose texture coordinates are
    /// metres across (0 at the left edge) and along: stretches of
    /// `stretch` metres on a road `width` wide.
    pub fn paved(self, strength: f32, stretch: f32, width: f32) -> Self {
        Self { path: Vec4::new(strength, stretch, width, self.path.w), ..self }
    }
}

/// `material` without its colour map, for a [`Ground`] that takes it as
/// its grain; and the map it had.
pub fn untextured(material: StandardMaterial) -> (StandardMaterial, Option<Handle<Image>>) {
    let colour = material.base_color_texture.clone();
    (StandardMaterial { base_color_texture: None, ..material }, colour)
}

/// Ground features that change the fragment pipeline.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct GroundKey {
    solar_contacts: bool,
}

impl From<&Ground> for GroundKey {
    fn from(ground: &Ground) -> Self {
        Self { solar_contacts: ground.solar_contacts }
    }
}

impl GroundKey {
    fn march(self, view: MeshPipelineKey) -> bool {
        self.solar_contacts
            && view.contains(MeshPipelineKey::CONTACT_SHADOWS | MeshPipelineKey::DEPTH_PREPASS)
            && view.intersection(MeshPipelineKey::VIEW_PROJECTION_RESERVED_BITS)
                == MeshPipelineKey::VIEW_PROJECTION_PERSPECTIVE
            && !view.contains(MeshPipelineKey::DEFERRED_PREPASS)
            && view.msaa_samples() == 1
    }
}

impl MaterialExtension for Ground {
    fn fragment_shader() -> ShaderRef {
        "embedded://osage_render/ground.wesl".into()
    }

    /// The same, into the deferred G-buffer (D-093).
    fn deferred_fragment_shader() -> ShaderRef {
        "embedded://osage_render/ground.wesl".into()
    }

    fn specialize(
        _: &MaterialExtensionPipeline,
        descriptor: &mut RenderPipelineDescriptor,
        _: &MeshVertexBufferLayoutRef,
        key: MaterialExtensionKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        if key.bind_group_data.march(key.mesh_key)
            && let Some(fragment) = descriptor.fragment.as_mut()
        {
            fragment.shader_defs.push("OSAGE_SOLAR_CONTACTS".into());
        }
        Ok(())
    }
}

/// Registers [`GroundMaterial`].
pub struct GroundPlugin;

impl Plugin for GroundPlugin {
    fn build(&self, app: &mut App) {
        if app.get_sub_app(RenderApp).is_some() {
            load_shader_library!(app, "value_noise.wesl");
            load_shader_library!(app, "solar_contact.wesl");
        }
        embedded_asset!(app, "ground.wesl");
        app.add_plugins(MaterialPlugin::<GroundMaterial>::default());
    }
}

/// Hexagonal cells per repeat of the grain, across.
pub const HEX_CELLS: f32 = 1.6;
/// A cell weighing less than this, where a pixel lies, is not sampled.
pub const SKIP: f32 = 0.03;

/// The shader's hash, in 0..1 (`value_noise.wesl`'s `hash`, the same steps).
pub fn hash(p: Vec2) -> f32 {
    let q = (p * Vec2::new(0.1031, 0.1030)).fract_gl();
    let r = q + q.dot(q.yx() + 33.33);
    ((r.x + r.y) * r.x).fract()
}

/// Where the grain is sampled for texture coordinate `uv` (in repeats),
/// and with what weight, as `ground.wesl`'s `untiled` does: the three
/// hexagonal cells around it, each shifted by a hash of its centre and
/// turned by up to `turn` of a whole turn, weighted by nearness raised to
/// `sharp`. The weights add to 1. The CPU's copy of the shader, for tests
/// and for whoever needs to know what a pixel shows.
pub fn hex_tiles(uv: Vec2, turn: f32, sharp: f32) -> [(Vec2, f32); 3] {
    // A triangular lattice: its vertices are the hexagons' centres.
    let p = uv * HEX_CELLS;
    let skewed = Vec2::new(p.x - p.y * 0.577_350_3, p.y * 1.154_700_5);
    // WGSL fract subtracts the floor, including on the negative side of zero.
    let base = skewed.floor();
    let f = skewed - base;
    let z = 1.0 - f.x - f.y;
    let (weights, corners) = if z > 0.0 {
        (Vec3::new(z, f.y, f.x), [base, base + Vec2::Y, base + Vec2::X])
    } else {
        (Vec3::new(-z, 1.0 - f.y, 1.0 - f.x), [base + Vec2::ONE, base + Vec2::X, base + Vec2::Y])
    };
    let weights = weights.max(Vec3::ZERO).powf(sharp);
    let weights = weights / (weights.x + weights.y + weights.z);
    // A cell that weighs almost nothing is not sampled.
    let weights = Vec3::select(weights.cmplt(Vec3::splat(SKIP)), Vec3::ZERO, weights);
    let total = weights.x + weights.y + weights.z;
    let mut out = [(Vec2::ZERO, 0.0); 3];
    for (k, corner) in corners.into_iter().enumerate() {
        let (angle, shift) = cell(corner, turn);
        let (s, c) = angle.sin_cos();
        let turned = Vec2::new(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
        out[k] = (turned + shift, weights[k] / total);
    }
    out
}

/// A cell's turn (radians) and shift (in repeats), from its lattice corner.
fn cell(corner: Vec2, turn: f32) -> (f32, Vec2) {
    let angle = hash(corner + 0.5) * std::f32::consts::TAU * turn;
    let shift = Vec2::new(hash(corner + Vec2::new(17.3, 3.1)), hash(corner + Vec2::new(5.7, 29.9)));
    (angle, shift)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn registering_ground_without_a_renderer_needs_no_shader_assets() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), GroundPlugin));
        assert!(app.world().contains_resource::<Assets<GroundMaterial>>());
        assert!(!app.world().contains_resource::<Assets<Shader>>());
    }

    #[test]
    fn solar_contacts_require_a_receiver_and_a_forward_contact_view() {
        let view = MeshPipelineKey::CONTACT_SHADOWS
            | MeshPipelineKey::DEPTH_PREPASS
            | MeshPipelineKey::VIEW_PROJECTION_PERSPECTIVE;
        for material in [Ground::none(), Ground::asphalt(), Ground::meadow()] {
            assert!(!GroundKey::from(&material).march(view));
            let key = GroundKey::from(&material.with_solar_contacts());
            assert!(key.march(view));
            assert!(key.march(view | MeshPipelineKey::TEMPORAL_JITTER | MeshPipelineKey::SCREEN_SPACE_REFLECTIONS));
            assert!(!key.march(view - MeshPipelineKey::CONTACT_SHADOWS));
            assert!(!key.march(view - MeshPipelineKey::DEPTH_PREPASS));
            assert!(!key.march(view | MeshPipelineKey::DEFERRED_PREPASS));
            assert!(!key.march(view | MeshPipelineKey::from_msaa_samples(4)));
            let other = view - MeshPipelineKey::VIEW_PROJECTION_PERSPECTIVE;
            assert!(!key.march(other));
            assert!(!key.march(other | MeshPipelineKey::VIEW_PROJECTION_ORTHOGRAPHIC));
        }
    }

    /// A grain with a feature every repeat: what tiling shows.
    fn grain(uv: Vec2) -> f32 {
        let f = uv.fract_gl();
        // A bright spot off-centre and a stripe: no symmetry to hide behind.
        let spot = (-((f - Vec2::new(0.3, 0.6)).length_squared() / 0.01)).exp();
        let stripe = (std::f32::consts::TAU * f.x).sin() * 0.3 + (std::f32::consts::TAU * 2.0 * f.y).cos() * 0.2;
        spot + stripe
    }

    fn untiled(uv: Vec2) -> f32 {
        hex_tiles(uv, 1.0, 6.0).iter().map(|(at, w)| grain(*at) * w).sum()
    }

    /// Correlation between a strip and itself `lag` further on, the means
    /// taken off.
    fn correlation(values: &[f32], lag: usize) -> f32 {
        let n = values.len() - lag;
        let mean = values.iter().sum::<f32>() / values.len() as f32;
        let (mut product, mut a2, mut b2) = (0.0, 0.0, 0.0);
        for i in 0..n {
            let (a, b) = (values[i] - mean, values[i + lag] - mean);
            product += a * b;
            a2 += a * a;
            b2 += b * b;
        }
        product / (a2 * b2).sqrt()
    }

    #[test]
    fn signed_positions_use_the_shaders_lattice_cell() {
        let q = Vec2::new(1.0 - 0.1031, 0.1030);
        let r = q + q.dot(q.yx() + 33.33);
        assert_eq!(hash(Vec2::new(-1., 1.)), ((r.x + r.y) * r.x).fract());

        // A quarter-cell left of zero belongs to the interval [-1, 0].
        let uv = Vec2::new(-0.25 / HEX_CELLS, 0.);
        let tiles = hex_tiles(uv, 0., 1.);
        assert_eq!(tiles.map(|(_, w)| w), [0.25, 0., 0.75]);
        assert_eq!(tiles[0].0, uv + cell(-Vec2::X, 0.).1);
        assert_eq!(tiles[2].0, uv + cell(Vec2::ZERO, 0.).1);
    }

    #[test]
    fn fractional_blending_stays_finite_across_the_origin() {
        for x in -32..=32 {
            for y in -32..=32 {
                let uv = Vec2::new(x as f32, y as f32) / 8.;
                let tiles = hex_tiles(uv, 1., 2.5);
                assert!(tiles.iter().all(|(at, w)| at.is_finite() && (0.0..=1.0).contains(w)));
                assert!((tiles.iter().map(|(_, w)| *w).sum::<f32>() - 1.).abs() < 1e-5);
            }
        }
    }

    #[test]
    fn the_weights_add_to_one_and_follow_the_nearest_cell() {
        for i in 0..500 {
            let uv = Vec2::new(i as f32 * 0.137, i as f32 * 0.071 - 3.0);
            let tiles = hex_tiles(uv, 1.0, 6.0);
            let total: f32 = tiles.iter().map(|(_, w)| w).sum();
            assert!((total - 1.0).abs() < 1e-4, "{total}");
            assert!(tiles.iter().all(|(_, w)| *w >= 0.0));
        }
        // Near a cell's centre, that cell alone shows.
        let at_centre = hex_tiles(Vec2::ZERO, 1.0, 6.0);
        assert!(at_centre.iter().any(|(_, w)| *w > 0.99), "{at_centre:?}");
    }

    #[test]
    fn a_strip_of_untiled_grain_has_no_period() {
        // 64 repeats of the grain along a road, 16 samples a repeat.
        let per = 16;
        let along = |f: &dyn Fn(Vec2) -> f32, lateral: f32| -> Vec<f32> {
            (0..64 * per).map(|i| f(Vec2::new(lateral, i as f32 / per as f32))).collect()
        };
        for lateral in [0.13, 0.5, 2.71] {
            let tiled = along(&grain, lateral);
            let untiled = along(&untiled, lateral);
            for repeats in 1..=4 {
                let lag = repeats * per;
                let (t, u) = (correlation(&tiled, lag), correlation(&untiled, lag));
                assert!(t > 0.99, "a tiled grain repeats: {t}");
                assert!(u.abs() < 0.35, "untiled, no period at {repeats} repeats: {u} (tiled {t})");
            }
            // And none at any lag of the next 30 repeats.
            let worst = (per..30 * per).map(|lag| correlation(&untiled, lag)).fold(f32::MIN, f32::max);
            assert!(worst < 0.5, "the strongest echo: {worst}");
        }
    }

    #[test]
    fn untiled_grain_keeps_its_contrast_and_mean() {
        let samples: Vec<(f32, f32)> = (0..4000)
            .map(|i| {
                let uv = Vec2::new((i % 63) as f32 * 0.173, (i / 63) as f32 * 0.191);
                (grain(uv), untiled(uv))
            })
            .collect();
        let stats = |pick: fn(&(f32, f32)) -> f32| {
            let mean = samples.iter().map(pick).sum::<f32>() / samples.len() as f32;
            let var = samples.iter().map(|s| (pick(s) - mean).powi(2)).sum::<f32>() / samples.len() as f32;
            (mean, var.sqrt())
        };
        let ((m0, s0), (m1, s1)) = (stats(|s| s.0), stats(|s| s.1));
        assert!((m0 - m1).abs() < 0.05, "mean {m0} {m1}");
        assert!(s1 > 0.8 * s0, "the blend washes out little: {s0} {s1}");
    }
}
