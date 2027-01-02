// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! osage rendering plugins (design/03): one plugin per technique, each
//! configured for the fidelity tier the app runs at. An app adds
//! [`OsageRenderPlugin`], marks its main 3D camera [`OsageCamera`] and its
//! sun [`Sun`]; the techniques do the rest.
//!
//! | Module | Workstream | Tiers |
//! |---|---|---|
//! | [`sky`] | R1 sky and sun | T1 flat sky and fog; T2+ physical atmosphere; or the world's photograph of the sky ([`panorama`]) |
//! | [`panorama`] | R1 a photographed sky | all: the sky seen and the haze, the sun found in it; T3+ it lights the scene |
//! | [`sky_light`] | R1 light from the sky | T1–T2 a constant ambient light; T3+ the atmosphere, every frame (a clear day computed once, without an atmosphere) |
//! | [`shadows`] | R2 shadows | all tiers use cascades in raster mode, optional contact shadows from T3 |
//! | [`ambient_occlusion`] | R3 ambient occlusion | T3+ |
//! | [`particles`] | R9 variation per emission | all tiers, keyed by stable source and step |
//! | [`post`] | R10 post-processing and anti-aliasing | all: HDR, tonemapping, exposure; FXAA T1–T2, bloom T2+; TAA and motion blur T3+ |
//! | [`resolution`] | R11 resolution and upscaling | all: a picture no taller than the tier allows, stretched to the window; T2 draws 85 % |
//! | [`pace`] | R11 holding a frame rate | all, when the application names one: fewer pixels, then fewer effects, until frames come at that rate |
//! | [`ground`] | R6 materials | all: a material for ground that varies in clumps and patches, for worlds to use |
//! | [`ranges`] | R8 visibility | optional device culling for render-only distance levels |
//! | [`indexed`] | R8 shared geometry | optional indexed draws for nested procedural surfaces |
//! | [`osage_props::Leaf`] | R7 foliage | T1–T3, forward light through explicitly selected plant materials |
//! | [`osage_props::Pictures`] | R7 foliage, R8 visibility | T1–T3, a model far off as a picture of itself, for the scatters that ask |
//!
//! Each tier's set is what its budget allows on the reference hardware,
//! measured with the bench (`bench/README.md`); each module says what it
//! measured.

pub mod ambient_occlusion;
#[cfg(feature = "raytracing")]
pub mod denoise;
pub mod detail;
pub mod frame_events;
pub mod ground;
pub mod indexed;
pub mod pace;
pub mod panorama;
pub mod particles;
pub mod post;
pub mod ranges;
#[cfg(feature = "raytracing")]
pub mod raytracing;
pub mod replay_identity;
pub mod resolution;
pub mod shadows;
pub mod sky;
pub mod sky_light;
pub mod upload_acknowledgements;
pub mod verified_delivery;
pub mod visual_publication;
pub mod visual_reservations;

use std::{fmt, str::FromStr};

use bevy::{core_pipeline::tonemapping::Tonemapping, prelude::*};

/// Fidelity tiers (research/00): the same world at every tier, each with
/// its own techniques and budget. T0 (headless) renders nothing.
#[derive(Resource, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Tier {
    /// Old integrated GPUs, GLES3 / WebGL2.
    T1,
    /// Current integrated GPUs, WebGPU.
    T2,
    /// Discrete GPUs without ray tracing.
    T3,
    /// GPUs with ray tracing.
    T4,
}

impl Tier {
    /// The frame-time budget of this tier at its bench resolution,
    /// milliseconds (design/03 §3).
    pub fn budget_ms(self) -> f32 {
        match self {
            Tier::T1 | Tier::T4 => 1000.0 / 30.0,
            Tier::T2 | Tier::T3 => 1000.0 / 60.0,
        }
    }

    /// The resolution this tier is benchmarked at (design/03 §3).
    pub fn bench_resolution(self) -> (u32, u32) {
        match self {
            Tier::T1 => (1280, 720),
            Tier::T2 => (1920, 1080),
            Tier::T3 | Tier::T4 => (2560, 1440),
        }
    }
}

impl FromStr for Tier {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s.to_ascii_uppercase().as_str() {
            "T1" => Ok(Self::T1),
            "T2" => Ok(Self::T2),
            "T3" => Ok(Self::T3),
            "T4" => Ok(Self::T4),
            other => Err(format!("unknown tier {other}: T1, T2, T3 or T4")),
        }
    }
}

impl fmt::Display for Tier {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

/// How a world wants its picture to look. The engine gives the means; the
/// look is the world's: a world inserts its own before adding
/// [`OsageRenderPlugin`], and the post-processing technique applies it.
#[derive(Resource, Clone, Debug)]
pub struct Look {
    pub tonemapping: Tonemapping,
    /// 1 leaves colours as rendered; above, more vivid.
    pub saturation: f32,
    /// Stops added to the exposure of a sunny day; above 0, brighter.
    pub exposure: f32,
    /// The colour of the land, which tints the light that comes back from
    /// below ([`sky_light`]).
    pub ground: Color,
    /// How much a camera's lens darkens the corners: 0 not at all, 1 to black.
    pub vignette: f32,
    /// How much a camera's lens splits colours towards the edges (chromatic
    /// aberration): 0 not at all; a few thousandths for a real lens.
    pub fringe: f32,
}

impl Default for Look {
    fn default() -> Self {
        Self {
            tonemapping: Tonemapping::AgX,
            saturation: 1.0,
            exposure: 0.0,
            ground: Color::srgb(0.42, 0.44, 0.36),
            vignette: 0.0,
            fringe: 0.0,
        }
    }
}

/// The main 3D camera, which the techniques configure. Shadows take the
/// levels of detail that are seen from it: left to choose, Bevy prefers a
/// camera that draws to the window, which is the interface's.
#[derive(Component, Default)]
#[require(bevy::camera::ShadowLodOrigin)]
pub struct OsageCamera;

/// The sun: a directional light the techniques configure.
#[derive(Component, Default)]
pub struct Sun;

/// Whether light is traced in this run (T4 on hardware with ray queries,
/// D-093). The raster's own light and shade — the sun's shadow maps,
/// contact shadows, screen-space ambient occlusion — are then left out:
/// the traced light reads none of them, and they cost as much as at T3
/// and more (D-121).
#[derive(Resource, Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct TracedLight(pub bool);

/// A drawn mesh that traced light (T4, D-093) leaves out of its scene: a
/// world marks what is not worth its rays — a blade of grass, all but one
/// of a tree's levels of detail (D-119). It is drawn as ever, and takes
/// the traced light; it casts no traced shadow and bounces none.
#[derive(Component, Clone, Copy, Debug, Default)]
pub struct NotTraced;

/// A drawn mesh that is a lamp: traced light (T4, D-093) counts it as a
/// light source of this luminance, cd/m², whatever its drawn material
/// shows. A raster picture lights the scene with a punctual light beside
/// the lamp instead, and draws the lamp's face far dimmer, for its glow;
/// traced light has no punctual lights, only shining surfaces.
#[derive(Component, Clone, Copy, Debug)]
pub struct Emitter(pub LinearRgba);

/// A rendering technique: one module, one plugin.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Technique {
    Sky,
    /// The sky and the ground as lights ([`sky_light`]); without it, a
    /// constant ambient light.
    SkyLight,
    Shadows,
    AmbientOcclusion,
    Post,
    /// Drawing under the output size ([`resolution`]); without it, the
    /// picture has the output's size, up to the tier's height.
    Upscaling,
    /// Ray-traced light at T4 (D-093, built with the `raytracing`
    /// feature, on hardware that traces rays).
    RayTracing,
}

impl Technique {
    pub const ALL: [Technique; 7] = [
        Technique::Sky,
        Technique::SkyLight,
        Technique::Shadows,
        Technique::AmbientOcclusion,
        Technique::Post,
        Technique::Upscaling,
        Technique::RayTracing,
    ];

    pub fn name(self) -> &'static str {
        match self {
            Technique::Sky => "sky",
            Technique::SkyLight => "sky-light",
            Technique::Shadows => "shadows",
            Technique::AmbientOcclusion => "ambient-occlusion",
            Technique::Post => "post",
            Technique::Upscaling => "upscaling",
            Technique::RayTracing => "ray-tracing",
        }
    }
}

/// The techniques left out of this run.
#[derive(Resource, Clone, Default)]
pub struct LeftOut(pub Vec<Technique>);

impl FromStr for Technique {
    type Err = String;

    fn from_str(s: &str) -> Result<Self, Self::Err> {
        let names = || Technique::ALL.map(Technique::name).join(", ");
        Technique::ALL.into_iter().find(|t| t.name() == s).ok_or_else(|| format!("unknown technique {s}: {}", names()))
    }
}

/// The rendering techniques at `tier`, except those in `without` — left out
/// to measure what each one costs, or to find which one causes a defect.
pub struct OsageRenderPlugin {
    pub tier: Tier,
    pub without: Vec<Technique>,
}

impl Plugin for OsageRenderPlugin {
    fn build(&self, app: &mut App) {
        app.insert_resource(self.tier)
            .insert_resource(LeftOut(self.without.clone()))
            .init_resource::<Look>()
            .init_resource::<TracedLight>()
            .insert_resource(sky_light::constant_ambient())
            .add_plugins((resolution::ResolutionPlugin, pace::PacePlugin, ground::GroundPlugin));
        register_foliage(app, self.tier);
        for technique in Technique::ALL.into_iter().filter(|t| !self.without.contains(t)) {
            match technique {
                Technique::Sky => app.add_plugins(sky::SkyPlugin),
                Technique::SkyLight => app.add_plugins(sky_light::SkyLightPlugin),
                Technique::Shadows => app.add_plugins(shadows::ShadowsPlugin),
                Technique::AmbientOcclusion => app.add_plugins(ambient_occlusion::AmbientOcclusionPlugin),
                Technique::Post => app.add_plugins(post::PostPlugin),
                // Always there: leaving it out only sets its scale to one.
                Technique::Upscaling => app,
                #[cfg(feature = "raytracing")]
                Technique::RayTracing => app.add_plugins(raytracing::RayTracingPlugin),
                #[cfg(not(feature = "raytracing"))]
                Technique::RayTracing => app,
            };
        }
    }
}

// Solari can select deferred shading before we know whether the device
// supports tracing. Keep the standard material on both T4 paths.
fn register_foliage(app: &mut App, tier: Tier) {
    if tier == Tier::T4 || app.world().resource::<TracedLight>().0 {
        app.insert_resource(osage_props::LeafLighting::Standard);
    } else if !app.is_plugin_added::<osage_props::LeafPlugin>() {
        app.add_plugins(osage_props::LeafPlugin);
    }
}

#[cfg(test)]
mod foliage_tests {
    use super::*;
    use osage_props::{LeafLighting, LeafMaterial, LeafPlugin};

    #[test]
    fn shadows_take_the_levels_that_the_main_camera_sees() {
        let mut world = World::new();
        let camera = world.spawn(OsageCamera).id();
        assert!(world.get::<bevy::camera::ShadowLodOrigin>(camera).is_some());
    }

    #[test]
    fn foliage_is_available_only_on_the_forward_tiers() {
        for tier in [Tier::T1, Tier::T2, Tier::T3, Tier::T4] {
            for traced in [false, true] {
                let forward = tier < Tier::T4 && !traced;
                for manual_first in [false, true] {
                    let mut app = App::new();
                    app.add_plugins((MinimalPlugins, AssetPlugin::default()))
                        .init_asset::<Shader>()
                        .insert_resource(TracedLight(traced));
                    if manual_first {
                        app.add_plugins(LeafPlugin);
                    }
                    register_foliage(&mut app, tier);
                    assert_eq!(app.world().contains_resource::<Assets<LeafMaterial>>(), manual_first || forward);
                    if !manual_first {
                        app.add_plugins(LeafPlugin);
                    }
                    assert_eq!(*app.world().resource::<LeafLighting>() == LeafLighting::Forward, forward);
                }
            }
        }
    }
}
