// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A crown against the sun, on foot: one tree of the asset manifest, seen
//! from 50 m to 2 m at a walker's height, the eye on the crown and so
//! looking up as it comes near; then a few frames of walking to it, and of
//! sidesteps. The sun stands behind the tree, high then low; the exposure
//! is fixed. What is kept is linear light and coverage, before any display.
//!
//!     crown sides
//!     crown walk OUT [as=solid,leaf,…] [at=50,20,…] [closer=20] [aside=30,10]
//!                    [ground=20,…] [turned=0,30,…]
//!                    [sun=high|low|front|side] [only=sun|sky]
//!                    [lines=720|1080] [samples=1|4] [fine=1] [window=200]
//!                    [within=500] [tree=tree_small_02] [stretched=1,1,1]
//!                    [eye=1.7] [cascades=2|4] [reach=200] [maps=2048]
//!                    [sky=even|map|air] [shadows=300] [smooth] [bare]
//!                    [hardware [timed=200]] [grove=200] [from=25]
//!     crown compare REFERENCE OTHER [bare]
//!
//! `sides` checks one leaf seen from either side. `walk` draws the tree at
//! each place in each of several ways ([`Way`]) and writes them to OUT/way;
//! `as=leaf fine=4 maps=8192` draws the reference, sixteen pixels of the
//! whole mesh for one. Not `fine=2 samples=4`: of a triangle that covers a
//! few samples of a pixel but not its middle, the card reads the texture
//! beside the triangle, and most triangles of a tree far off are of those —
//! at 60 m the crown sends two thirds of its light. `compare` tells one from
//! another. `solid-cards` is the tree as a wood shows it ([`Woods`]), and
//! needs another way beside it, as `leaf-pictures` does; `turned` turns the
//! tree about its trunk, by degrees: a card hides less of the sky the more
//! it is seen from its edge.
//!
//! `eye` raises the eye above a walker's, metres: a tree seen from a hill,
//! which only walks that are both `bare` can `compare`, all of each picture.
//! `stretched` makes the tree wider, taller and deeper than it is, so many
//! times each, as a world may place it.
//!
//! `reach` and `maps` set how far shadows go and the texels of their maps in
//! place of what `cascades` chooses, those of T2 or T3. Far off, a reference
//! needs finer ones than either, or the sun gets through the crown by the
//! slack that Bevy leaves before a shadow starts (`normal_bias`, two
//! texels): `window=200` draws the middle of the picture alone, as many
//! pixels wide and high, and its shadow maps cover the tree and no more.
//! `sky=map cascades=4` lights the tree as T3 does (osage-render): an
//! environment map in place of an even light, ambient occlusion, soft
//! shadows, and its picture drawn or not pixel by pixel. Its reference is
//! `fine=4`: Bevy has no such occlusion with `samples=4`. `sky=air` has the
//! sun shine through Bevy's atmosphere, which dims and reddens it, as every
//! tier from T2 up does; `compare` does not know the sky it draws.
//! `shadows=300` has Bevy measure the levels of detail of shadows from a
//! point 300 m from the tree, as it does in a game whose window belongs to
//! an interface's camera; `shadows=0` from the eye, told outright.
//!
//! `bare` leaves out the ground, which numbers do not count and which takes
//! most of the time.
//!
//! `smooth` adds the antialiasing of T3, which blends each frame with those
//! before it: a few that are not kept lead up to each place and movement.
//! One way at a time. It smooths the light, not the coverage, so that some
//! sky stays in the light of a pixel at an edge: tell movements by numbers,
//! but places by eye, or against one another, never against the reference.
//!
//! Meant for a processor drawing
//! (`VK_DRIVER_FILES=/usr/lib/chromium/vk_swiftshader_icd.json
//! WGPU_BACKEND=vulkan`): it stops on anything else unless told `hardware`,
//! and the times it prints then compare two ways, never a graphics card.
//!
//! `timed=200` is for a graphics card (`hardware`). It keeps no picture: at each place,
//! each way in turn draws so many frames, one after the other, and the bench
//! prints the median time of each pass on the card, with the triangles and
//! the pixels that it went through. `grove=200` stands trees around the
//! first, one for 12 m by 12 m, as far as that from it. `from=25` starts the
//! pictures of `leaf-far` 25 m from the eye instead of where the lines of the
//! view put them, as a world may for a card that has too much to draw.

use std::{
    collections::{BTreeMap, HashMap},
    fs::File,
    io::{BufWriter, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

use bevy::{
    anti_alias::taa::TemporalAntiAliasing,
    app::ScheduleRunnerPlugin,
    asset::RenderAssetUsages,
    camera::{
        Exposure, Hdr, RenderTarget, ShadowLodOrigin,
        visibility::{RenderLayers, VisibilityRange},
    },
    core_pipeline::{
        prepass::MotionVectorPrepass,
        tonemapping::{DebandDither, Tonemapping},
    },
    diagnostic::DiagnosticsStore,
    gltf::GltfMaterial,
    image::Image,
    light::{
        Atmosphere, CascadeShadowConfig, CascadeShadowConfigBuilder, DirectionalLightShadowMap, GlobalAmbientLight,
        TransmittedShadowReceiver, atmosphere::ScatteringMedium, light_consts::lux,
    },
    pbr::{AtmosphereSettings, ScreenSpaceAmbientOcclusion},
    prelude::*,
    render::{
        Render, RenderApp, RenderPlugin, RenderSystems,
        camera::TemporalJitter,
        diagnostic::RenderDiagnosticsPlugin,
        render_resource::{
            CachedPipelineState, Extent3d, PipelineCache, PollType, TextureDimension, TextureFormat, TextureUsages,
        },
        renderer::{RenderAdapterInfo, RenderDevice},
        settings::{WgpuFeatures, WgpuSettings},
        view::screenshot::{Screenshot, ScreenshotCaptured},
    },
    shader::ShaderCacheError,
    window::ExitCondition,
    winit::WinitPlugin,
};
use osage_props::{Leaf, LeafMaterial, LeafPlugin, Pictures, PropsPlugin, Scatter, Use, Waiting, Woods, lod};

type Failure = Box<dyn std::error::Error>;

/// Where the walker stops on the way to the tree, metres from its trunk.
const AT: &str = "50,40,32,26,22,20,18,14,10,6,4,2";
/// Where it comes closer frame by frame, just before a coarser mesh gives
/// way to a finer one (at 20 m from the tree's foot to the eye).
const CLOSER: &str = "19.98";
/// Where it steps aside, in how many frames, and by how much a frame: a
/// walk of 1.4 m/s at 60 frames a second.
const ASIDE: &str = "30,10,3";
const STEPS: i32 = 6;
const STEP: f32 = 1.4 / 60.0;
/// Frames that lead up to a place or a movement when they are smoothed.
const LEAD: i32 = 24;
/// Where it looks at the shade on the ground.
const GROUND: &str = "50,26,18,6";
/// A walker's eye above the ground, metres, and how much larger than the
/// model the tree stands: the library's trees are saplings of 4 to 5 m.
const EYE: f32 = 1.7;
const GROWN: f32 = 2.0;
/// Light: the sun's illuminance; the sky's radiance on what it lights, and
/// behind the tree, where it is brighter (cd/m²).
const SUN: f32 = 100_000.0;
const SKY: f32 = 6_000.0;
const GLARE: f32 = 12_000.0;
const SKY_COLOUR: Color = Color::srgb(0.78, 0.87, 1.0);
/// What a green leaf reflects.
const GREEN: Vec3 = Vec3::new(0.10, 0.16, 0.05);

/// Three materials for the same leaves.
#[derive(Clone, Copy, PartialEq, Debug)]
enum As {
    /// The model's own: nothing comes through.
    Solid,
    /// Bevy's diffuse transmission, with the reflectance of [`As::Leaf`]
    /// and, by luminance, its transmittance.
    Bevy,
    Leaf,
}

/// The meshes the tree is drawn with.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Meshes {
    /// The model's, whole at any distance: `leaf`.
    Whole,
    /// Its levels of detail: `leaf-levels`.
    Levels,
    /// The first of them at any distance, which the shader alone thins:
    /// what the others must show too. `leaf-first`.
    First,
    /// Pictures of it on cards, at any distance: `solid-cards`.
    Cards,
    /// The picture of it from the side it is seen from, at any distance:
    /// `leaf-pictures`.
    Pictures,
    /// Its levels of detail, then that picture: `leaf-far`.
    Far,
}

/// One way to draw the tree.
#[derive(Component, Clone)]
struct Way {
    name: String,
    kind: As,
    with: Meshes,
}

impl Way {
    fn read(name: &str) -> Result<Self, Failure> {
        let (kind, with) = match name.split_once('-') {
            None => (name, Meshes::Whole),
            Some((kind, "levels")) => (kind, Meshes::Levels),
            Some((kind, "first")) => (kind, Meshes::First),
            Some((kind, "cards")) => (kind, Meshes::Cards),
            Some((kind, "pictures")) => (kind, Meshes::Pictures),
            Some((kind, "far")) => (kind, Meshes::Far),
            Some(_) => return Err(format!("no way is called {name}").into()),
        };
        let kind = match kind {
            "solid" => As::Solid,
            "bevy" => As::Bevy,
            "leaf" => As::Leaf,
            _ => return Err(format!("no way is called {name}").into()),
        };
        Ok(Self { name: name.into(), kind, with })
    }
}

#[derive(Resource, Clone)]
struct Walk {
    out: PathBuf,
    ways: Vec<Way>,
    poses: Vec<Pose>,
    within: f32,
    sun: String,
    lines: u32,
    /// The eye's height above the ground, metres.
    eye: f32,
    /// Only the middle of the picture, a square of so many pixels, with
    /// shadow maps that cover what is around the tree and no more.
    window: Option<u32>,
    samples: u32,
    fine: u32,
    tree: String,
    stretched: Vec3,
    cascades: usize,
    /// How far shadows go, and the texels along a side of their maps.
    reach: Option<f32>,
    maps: Option<usize>,
    /// Lit and shaded as at T3.
    map: bool,
    /// Lit through the air.
    air: bool,
    /// How far from the tree the point shadows' levels are measured from
    /// stands; 0 for the eye, `None` for Bevy's choice.
    shadows: Option<f32>,
    /// With the antialiasing of T3.
    smooth: bool,
    /// Without the ground.
    bare: bool,
    /// How much of the sun's light is left, and of the sky's.
    only: (f32, f32),
    hardware: bool,
    /// Frames to time at each place in each way, in place of pictures.
    timed: Option<u32>,
    /// How far around the tree others stand, metres.
    grove: f32,
    /// Where pictures start, metres; `None` for where the lines put them.
    from: Option<f32>,
}

impl Walk {
    /// Columns and lines of what is kept.
    fn size(&self) -> UVec2 {
        self.window.map_or(UVec2::new(self.lines * 16 / 9, self.lines), UVec2::splat)
    }

    /// The height of what the camera sees, as an angle.
    fn field(&self) -> f32 {
        2.0 * ((FIELD / 2.0).tan() * self.size().y as f32 / self.lines as f32).atan()
    }

    /// The shadow maps for an eye so far from the tree.
    fn cascades(&self, metres: f32) -> CascadeShadowConfig {
        if self.window.is_some() {
            let (minimum_distance, maximum_distance) = ((metres - AROUND).max(0.1), metres + AROUND);
            return CascadeShadowConfigBuilder {
                num_cascades: 1,
                minimum_distance,
                maximum_distance,
                first_cascade_far_bound: maximum_distance,
                // Its shade is that of the maps alone, to the end: the
                // crown's own is mixed in where cascades overlap.
                overlap_proportion: 0.0,
            }
            .build();
        }
        // As osage-render sets them, for T2 and for T3.
        let reach = if self.cascades == 2 { 80.0 } else { 200.0 };
        CascadeShadowConfigBuilder {
            num_cascades: self.cascades,
            first_cascade_far_bound: 12.0,
            maximum_distance: self.reach.unwrap_or(reach),
            ..default()
        }
        .build()
    }
}

/// What the camera does next, and what has come back: every way at the
/// first pose, then every way at the second.
#[derive(Resource)]
struct Film {
    target: Handle<Image>,
    next: usize,
    back: usize,
    warm: u32,
    centre: Vec3,
    camera: Option<Entity>,
    /// For each way: its trees, its file, and the time of each picture.
    trees: Vec<Entity>,
    frames: Vec<BufWriter<File>>,
    asked: Option<Instant>,
    times: Vec<Vec<f32>>,
    clock: Clock,
}

/// What the frames of one place in one way take.
#[derive(Default)]
struct Clock {
    frame: u32,
    last: Option<Instant>,
    /// Milliseconds from a frame to the next, and those of each on the card.
    frames: Vec<f64>,
    card: Vec<f64>,
    /// By pass and by what is told of it.
    told: BTreeMap<String, (Option<Instant>, Vec<f64>)>,
}

impl Clock {
    /// Frames that do not count: the card tells of each a few frames later.
    const LEAD: u32 = 30;

    /// Reads what the card told since the last frame, and tells whether
    /// `frames` have been timed.
    fn tick(&mut self, frames: u32, diagnostics: &DiagnosticsStore) -> bool {
        self.frame += 1;
        let counts = self.frame > Self::LEAD;
        let last = self.last.replace(Instant::now());
        if let Some(last) = last.filter(|_| counts) {
            self.frames.push(last.elapsed().as_secs_f64() * 1000.0);
        }
        let mut new = Vec::new();
        for diagnostic in diagnostics.iter() {
            let (Some(what), Some(now)) =
                (diagnostic.path().as_str().strip_prefix("render/"), diagnostic.measurement())
            else {
                continue;
            };
            if what.ends_with("/elapsed_cpu") {
                continue;
            }
            let (when, values) = self.told.entry(what.into()).or_default();
            if when.replace(now.time) != Some(now.time) && counts {
                // Some passes go twice under one name, those of shadows for one.
                let value = diagnostic.measurements().filter(|m| m.time == now.time).map(|m| m.value).sum();
                values.push(value);
                new.push((what, value));
            }
        }
        // A pass within another is part of it.
        let within = |a: &str, b: &str| b.len() > a.len() && b.starts_with(&format!("{a}/"));
        let time = |(what, ms): &(&str, f64)| Some((what.strip_suffix("/elapsed_gpu")?.to_owned(), *ms));
        let passes: Vec<(String, f64)> = new.iter().filter_map(time).collect();
        if !passes.is_empty() {
            let whole = passes.iter().filter(|(a, _)| !passes.iter().any(|(b, _)| within(b, a)));
            self.card.push(whole.map(|(_, ms)| ms).sum());
        }
        self.frame >= Self::LEAD + frames
    }

    fn print(self, name: &str) {
        let median = |mut values: Vec<f64>| {
            values.sort_by(f64::total_cmp);
            values.get(values.len() / 2).copied().unwrap_or(f64::NAN)
        };
        let (card, frame) = (median(self.card), median(self.frames));
        println!("{name}: {card:.2} ms on the card, {frame:.2} ms a frame");
        let told: BTreeMap<String, f64> = self.told.into_iter().map(|(what, (_, v))| (what, median(v))).collect();
        for (pass, ms) in told.iter().filter_map(|(what, ms)| Some((what.strip_suffix("/elapsed_gpu")?, ms))) {
            print!("    {pass}: {ms:.3} ms");
            for (what, name) in [
                ("vertex_shader_invocations", "vertices"),
                ("clipper_primitives_out", "triangles"),
                ("fragment_shader_invocations", "pixels"),
            ] {
                if let Some(n) = told.get(&format!("{pass}/{what}")) {
                    print!(", {:.3} M {name}", n / 1e6);
                }
            }
            println!();
        }
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Pose {
    metres: f32,
    aside: f32,
    /// How far the tree is turned about its trunk, degrees.
    turned: f32,
    /// The ground alone, seen from as far, for the shadow on it.
    ground: bool,
    /// Whether the picture is kept, or only leads up to one that is.
    kept: bool,
}

impl Pose {
    /// How the tree is turned, where it is.
    fn told(self) -> String {
        if self.turned == 0.0 { String::new() } else { format!(" turned {:.0}°", self.turned) }
    }

    /// Whether this is the next frame of a movement.
    fn follows(self, before: Self) -> bool {
        let moved = (self.metres - before.metres).abs() + (self.aside - before.aside).abs();
        !self.ground && !before.ground && self.turned == before.turned && moved > 0.0 && moved < 1.5 * STEP
    }
}

fn main() -> Result<(), Failure> {
    let mut args = std::env::args().skip(1);
    match args.next().as_deref() {
        Some("sides") => sides(args.next().as_deref() == Some("hardware")),
        Some("walk") => walk(PathBuf::from(args.next().ok_or("walk OUT")?), args),
        Some("compare") => {
            let (a, b) = (args.next().ok_or("compare REFERENCE OTHER")?, args.next().ok_or("compare REFERENCE OTHER")?);
            compare(Path::new(&a), Path::new(&b), args.next().as_deref() == Some("bare"))
        }
        _ => Err("crown sides | walk OUT … | compare REFERENCE OTHER [bare]".into()),
    }
}

/// `hardware`: drawn by a graphics card, as games are.
fn app(root: PathBuf, hardware: bool) -> App {
    let plugins = DefaultPlugins
        .build()
        .set(WindowPlugin { primary_window: None, exit_condition: ExitCondition::DontExit, ..default() })
        .set(RenderPlugin {
            synchronous_pipeline_compilation: true,
            render_creation: WgpuSettings {
                // SwiftShader crashes on a pixel that is discarded and then
                // lit by an environment map among others in an array. Many
                // cards light it so, from other lines of Bevy's shaders.
                disabled_features: (!hardware).then_some(WgpuFeatures::TEXTURE_BINDING_ARRAY),
                ..default()
            }
            .into(),
            ..default()
        })
        .set(AssetPlugin { file_path: root.to_string_lossy().into_owned(), ..default() })
        .disable::<WinitPlugin>();
    let mut app = App::new();
    app.add_plugins(plugins)
        .add_plugins(ScheduleRunnerPlugin::run_loop(Duration::ZERO))
        .add_plugins((PropsPlugin, LeafPlugin));
    if let Some(render) = app.get_sub_app_mut(RenderApp) {
        render.add_systems(Render, finish_the_frame.in_set(RenderSystems::Cleanup));
    }
    app
}

/// Waits for each frame to be drawn: without a window nothing else does,
/// and frames would pile up before a slow renderer. Stops at a shader that
/// does not compile: what it draws would only be missing from the pictures.
/// Tells the frames that make pipelines, whose time is the driver's for the
/// most part: a game shows nothing with them until they are there.
fn finish_the_frame(
    device: Res<RenderDevice>,
    pipelines: Res<PipelineCache>,
    mut before: Local<Option<(Instant, usize)>>,
) {
    use ShaderCacheError::{CreateShaderModule, ProcessShaderError};
    let _ = device.poll(PollType::wait_indefinitely());
    let mut ready = 0;
    for pipeline in pipelines.pipelines() {
        match &pipeline.state {
            CachedPipelineState::Ok(_) => ready += 1,
            CachedPipelineState::Err(error @ (CreateShaderModule(_) | ProcessShaderError(_))) => {
                eprintln!("{error}");
                std::process::exit(1);
            }
            _ => {}
        }
    }
    let last = before.replace((Instant::now(), ready));
    if let Some((last, _)) = last.filter(|(_, known)| ready > *known) {
        println!("{ready} pipelines, after a frame of {:.2} s", last.elapsed().as_secs_f32());
    }
}

/// Stops unless the processor draws, or a graphics card was asked for.
fn on_the_processor(info: Res<RenderAdapterInfo>, hardware: bool) {
    println!("drawn by {} ({:?})", info.name, info.device_type);
    assert!(hardware || format!("{:?}", info.device_type) == "Cpu", "a graphics card would draw this: say `hardware`");
}

fn target(images: &mut Assets<Image>, width: u32, height: u32) -> Handle<Image> {
    let mut image = Image::new_fill(
        Extent3d { width, height, depth_or_array_layers: 1 },
        TextureDimension::D2,
        &[0; 8],
        TextureFormat::Rgba16Float,
        RenderAssetUsages::default(),
    );
    image.texture_descriptor.usage |= TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_SRC;
    images.add(image)
}

/// The colours of a captured picture, linear, with their coverage.
fn colours(image: &Image) -> Vec<Vec4> {
    let half = |b: &[u8]| {
        let bits = u16::from_le_bytes([b[0], b[1]]);
        let (sign, exponent, rest) = (bits >> 15, i32::from(bits >> 10 & 31), f32::from(bits & 1023));
        let size = if exponent == 0 { rest * 2f32.powi(-24) } else { (1024.0 + rest) * 2f32.powi(exponent - 25) };
        if sign == 1 { -size } else { size }
    };
    let pixel = |p: &[u8; 8]| Vec4::new(half(p), half(&p[2..]), half(&p[4..]), half(&p[6..]));
    image.data.as_deref().unwrap_or_default().as_chunks().0.iter().map(pixel).collect()
}

fn luminance(c: Vec3) -> f32 {
    c.dot(Vec3::new(0.2126, 0.7152, 0.0722))
}

// ---- One leaf, from either side ----

/// Leaves in the sun: three materials, with a normal map and without, each
/// as modelled and turned round. A leaf turned round is the same leaf: both
/// must be as bright.
fn sides(hardware: bool) -> Result<(), Failure> {
    const SIDE: u32 = 192;
    const ROWS: [(As, bool, &str); 6] = [
        (As::Solid, true, "solid"),
        (As::Bevy, true, "bevy"),
        (As::Leaf, true, "leaf"),
        (As::Solid, false, "solid, no map"),
        (As::Bevy, false, "bevy, no map"),
        (As::Leaf, false, "leaf, no map"),
    ];
    /// What shines, and how far the eye stands: each before the leaves, then
    /// behind them.
    const LIGHTS: [(&str, f32); 4] = [("sun", 6.0), ("sun", 40.0), ("lamp", 6.0), ("spot", 6.0)];
    #[derive(Component)]
    struct Shines(&'static str);
    /// The picture; the light and distance it is at, and frames drawn there.
    #[derive(Resource)]
    struct Leaves {
        target: Handle<Image>,
        stop: usize,
        frame: u32,
    }
    let mut app = app(PathBuf::from("."), hardware);
    app.add_systems(
        Startup,
        move |mut commands: Commands,
              mut images: ResMut<Assets<Image>>,
              mut meshes: ResMut<Assets<Mesh>>,
              mut plain: ResMut<Assets<StandardMaterial>>,
              mut leaves: ResMut<Assets<LeafMaterial>>,
              info: Res<RenderAdapterInfo>| {
            on_the_processor(info, hardware);
            let flat = images.add(Image::new_fill(
                Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
                TextureDimension::D2,
                &[128, 128, 255, 255],
                TextureFormat::Rgba8Unorm,
                RenderAssetUsages::RENDER_WORLD,
            ));
            let base = StandardMaterial {
                base_color: Color::linear_rgb(GREEN.x, GREEN.y, GREEN.z),
                perceptual_roughness: 1.0,
                reflectance: 0.0,
                double_sided: true,
                cull_mode: None,
                ..default()
            };
            let square = meshes.add(
                Rectangle::new(0.8, 0.8).mesh().build().with_generated_tangents().expect("tangents of a rectangle"),
            );
            for (row, (kind, mapped, _)) in ROWS.into_iter().enumerate() {
                let base = StandardMaterial { normal_map_texture: mapped.then(|| flat.clone()), ..base.clone() };
                for column in 0..2 {
                    let turn = Quat::from_rotation_y(column as f32 * std::f32::consts::PI);
                    let at = Vec3::new(column as f32 - 0.5, 2.5 - row as f32, 0.0);
                    let mut leaf =
                        commands.spawn((Mesh3d(square.clone()), Transform::from_translation(at).with_rotation(turn)));
                    match kind {
                        As::Solid => leaf.insert(MeshMaterial3d(plain.add(base.clone()))),
                        As::Bevy => leaf.insert((
                            MeshMaterial3d(plain.add(bevys(base.clone(), Leaf::BROAD))),
                            TransmittedShadowReceiver,
                        )),
                        As::Leaf => leaf.insert(MeshMaterial3d(leaves.add(Leaf::BROAD.material(base.clone())))),
                    };
                }
            }
            commands.insert_resource(GlobalAmbientLight::NONE);
            commands.insert_resource(DirectionalLightShadowMap { size: 1024 });
            // The cascades of T2 (osage-render), whose far one is coarse.
            commands.spawn((
                DirectionalLight { illuminance: SUN, shadow_maps_enabled: true, ..default() },
                CascadeShadowConfigBuilder {
                    num_cascades: 2,
                    first_cascade_far_bound: 12.0,
                    maximum_distance: 80.0,
                    ..default()
                }
                .build(),
                Transform::default(),
                Shines("sun"),
            ));
            // As bright as the sun, 4 m from the leaves.
            let intensity = SUN * 16.0 * 4.0 * std::f32::consts::PI;
            commands.spawn((
                PointLight { intensity, range: 60.0, shadow_maps_enabled: true, ..default() },
                Transform::default(),
                Shines("lamp"),
            ));
            commands.spawn((
                SpotLight {
                    intensity,
                    range: 60.0,
                    shadow_maps_enabled: true,
                    inner_angle: 0.9,
                    outer_angle: 1.0,
                    ..default()
                },
                Transform::default(),
                Shines("spot"),
            ));
            let target = target(&mut images, SIDE * 2, SIDE * ROWS.len() as u32);
            commands.spawn((
                Camera3d::default(),
                Hdr,
                Tonemapping::None,
                DebandDither::Disabled,
                Exposure::SUNLIGHT,
                Msaa::Off,
                Camera { clear_color: ClearColorConfig::Custom(Color::linear_rgba(0.0, 0.0, 0.0, 0.0)), ..default() },
                RenderTarget::Image(target.clone().into()),
                Projection::Perspective(PerspectiveProjection { fov: 0.0, aspect_ratio: 1.0 / 3.0, ..default() }),
                Transform::default(),
                ShadowLodOrigin,
            ));
            commands.insert_resource(Leaves { target, stop: 0, frame: 0 });
        },
    );
    // The sun is far, a lamp or a spot 4 m away.
    app.add_systems(
        Update,
        |mut commands: Commands,
         mut leaves: ResMut<Leaves>,
         mut lights: Query<(&Shines, &mut Transform, &mut Visibility), Without<Camera3d>>,
         camera: Single<(&mut Transform, &mut Projection), With<Camera3d>>,
         mut exit: MessageWriter<AppExit>| {
            let stop = leaves.stop;
            if stop == 2 * LIGHTS.len() {
                exit.write(AppExit::Success);
                return;
            }
            leaves.frame += 1;
            let ((shining, metres), side) = (LIGHTS[stop / 2], [1.0, -1.0][stop % 2]);
            for (light, mut place, mut seen) in &mut lights {
                *place = Transform::from_translation(Vec3::new(0.2, 0.3, side).normalize() * 4.0)
                    .looking_at(Vec3::ZERO, Vec3::Y);
                *seen = if light.0 == shining { Visibility::Inherited } else { Visibility::Hidden };
            }
            let (mut place, mut projection) = camera.into_inner();
            *place = Transform::from_xyz(0.0, 0.0, metres);
            if let Projection::Perspective(view) = &mut *projection {
                view.fov = 2.0 * (3.0 / metres).atan();
            }
            if leaves.frame == 6 {
                let shot = Screenshot::image(leaves.target.clone());
                commands.spawn(shot).observe(move |shot: On<ScreenshotCaptured>, mut leaves: ResMut<Leaves>| {
                    (leaves.stop, leaves.frame) = (stop + 1, 0);
                    let pixels = colours(&shot.image);
                    let at_its = if side > 0.0 { "before" } else { "behind" };
                    for (row, (.., name)) in ROWS.iter().enumerate() {
                        let at = |column: usize| {
                            let mut sum = 0.0;
                            for y in 0..64 {
                                for x in 0..64 {
                                    let p = pixels[(row * 192 + 64 + y) * 384 + column * 192 + 64 + x];
                                    sum += luminance(p.truncate());
                                }
                            }
                            sum / 4096.0
                        };
                        println!(
                            "{metres:4} m, {shining:4} {at_its}: {name:13} as modelled {:.4}, turned round {:.4}",
                            at(0),
                            at(1)
                        );
                    }
                });
            }
        },
    );
    app.run();
    Ok(())
}

/// Bevy's own transmission, with the leaf's reflectance kept: the
/// standard material shares one colour between its two lobes, so that one
/// ratio serves the three; with it a green leaf lets as much light through.
fn bevys(material: StandardMaterial, leaf: Leaf) -> StandardMaterial {
    let c = material.base_color.to_linear();
    let through = luminance(leaf.through() * GREEN) / luminance(GREEN);
    let k = 1.0 + through;
    StandardMaterial {
        base_color: Color::linear_rgba(c.red * k, c.green * k, c.blue * k, c.alpha),
        diffuse_transmission: through / k,
        ..material
    }
}

// ---- The walk ----

fn walk(out: PathBuf, args: impl Iterator<Item = String>) -> Result<(), Failure> {
    let metres = |list: &str| -> Result<Vec<f32>, Failure> {
        list.split(',').filter(|m| !m.is_empty()).map(|m| Ok(m.parse()?)).collect()
    };
    let (mut at, mut closer) = (metres(AT)?, metres(CLOSER)?);
    let (mut aside, mut ground) = (metres(ASIDE)?, metres(GROUND)?);
    let mut turned = vec![0.0];
    let mut walk = Walk {
        out,
        ways: vec![Way::read("solid")?, Way::read("leaf")?],
        poses: Vec::new(),
        within: 500.0,
        sun: "high".into(),
        lines: 720,
        eye: EYE,
        window: None,
        samples: 1,
        fine: 1,
        tree: "tree_small_02".into(),
        stretched: Vec3::ONE,
        cascades: 2,
        reach: None,
        maps: None,
        map: false,
        air: false,
        shadows: None,
        smooth: false,
        bare: false,
        only: (1.0, 1.0),
        hardware: false,
        timed: None,
        grove: 0.0,
        from: None,
    };
    for arg in args {
        match arg.split_once('=').unwrap_or((&arg, "")) {
            ("as", ways) => walk.ways = ways.split(',').map(Way::read).collect::<Result<_, _>>()?,
            ("at", list) => at = metres(list)?,
            ("closer", list) => closer = metres(list)?,
            ("aside", list) => aside = metres(list)?,
            ("ground", list) => ground = metres(list)?,
            ("turned", list) => turned = metres(list)?,
            ("within", v) => walk.within = v.parse()?,
            ("sun", v @ ("high" | "low" | "front" | "side")) => walk.sun = v.into(),
            ("lines", v) => walk.lines = v.parse()?,
            ("eye", v) => walk.eye = v.parse()?,
            ("window", v) => walk.window = Some(v.parse()?),
            ("samples", v @ ("1" | "4")) => walk.samples = v.parse()?,
            ("fine", v) => walk.fine = v.parse()?,
            ("tree", v) => walk.tree = v.into(),
            ("stretched", v) => {
                walk.stretched = Vec3::from_slice(metres(v)?.get(..3).ok_or("stretched=WIDE,TALL,DEEP")?)
            }
            ("cascades", v @ ("2" | "4")) => walk.cascades = v.parse()?,
            ("reach", v) => walk.reach = Some(v.parse()?),
            ("maps", v) => walk.maps = Some(v.parse()?),
            ("sky", v @ ("even" | "map" | "air")) => (walk.map, walk.air) = (v == "map", v == "air"),
            ("shadows", v) => walk.shadows = Some(v.parse()?),
            ("smooth", "") => walk.smooth = true,
            ("bare", "") => walk.bare = true,
            ("only", "sun") => walk.only = (1.0, 0.0),
            ("only", "sky") => walk.only = (0.0, 1.0),
            ("hardware", "") => walk.hardware = true,
            ("timed", v) => walk.timed = Some(v.parse()?),
            ("grove", v) => walk.grove = v.parse()?,
            ("from", v) => walk.from = Some(v.parse()?),
            _ => return Err(format!("what is {arg}?").into()),
        }
    }
    let first = if walk.smooth && walk.timed.is_none() { -LEAD } else { 0 };
    for turned in turned {
        // Walked past, up to there: of a view that stands still, or comes
        // straight closer, Bevy keeps most of what it saw first.
        let still = |metres: f32, ground| {
            (first..=0).map(move |k| Pose { metres, aside: k as f32 * STEP, turned, ground, kept: k == 0 })
        };
        let moving = |metres: f32, closer: f32, aside: f32| {
            (first..STEPS).map(move |k| {
                let gone = k as f32 * STEP;
                Pose { metres: metres - closer * gone, aside: aside * gone, turned, ground: false, kept: k >= 0 }
            })
        };
        walk.poses.extend(at.iter().flat_map(|&metres| still(metres, false)));
        walk.poses.extend(closer.iter().flat_map(|&metres| moving(metres, 1.0, 0.0)));
        walk.poses.extend(aside.iter().flat_map(|&metres| moving(metres, 0.0, 1.0)));
        walk.poses.extend(ground.iter().flat_map(|&metres| still(metres, true)));
    }
    if walk.poses.is_empty() || walk.ways.is_empty() {
        return Err("nothing to draw".into());
    }
    if walk.ways.iter().all(|way| matches!(way.with, Meshes::Cards | Meshes::Pictures)) {
        return Err("cards or pictures: beside a way that has meshes, which tell where the crown is".into());
    }
    if walk.smooth && (walk.ways.len() > 1 && walk.timed.is_none() || walk.samples > 1) {
        return Err("smooth: one way at a time, at one sample".into());
    }
    if walk.map && walk.samples > 1 {
        return Err("sky=map: fine=4 in place of samples=4".into());
    }
    for way in &walk.ways {
        std::fs::create_dir_all(walk.out.join(&way.name))?;
    }
    let root =
        std::env::var_os("OSAGE_ASSETS").map_or_else(|| PathBuf::from("assets"), PathBuf::from).canonicalize()?;
    let mut app = app(root, walk.hardware);
    if walk.timed.is_some() {
        app.add_plugins(RenderDiagnosticsPlugin);
    }
    app.insert_resource(walk).add_systems(Startup, stage).add_systems(Update, (dress, film).chain());
    app.run();
    Ok(())
}

/// The tree, `stretched` so many times each way, and those that stand around
/// it as far as `reach`: on a grid, a little off it, turned any way, and none
/// where the walker comes from.
fn places(stretched: Vec3, reach: f32) -> Vec<Transform> {
    const APART: f32 = 12.0;
    let mut seed = 1u32;
    let mut chance = || {
        seed = seed.wrapping_mul(747_796_405).wrapping_add(2_891_336_453);
        (seed >> 8) as f32 / (1 << 24) as f32
    };
    let n = (reach / APART) as i32;
    let grid = (-n..=n).flat_map(|x| (-n..=n).map(move |z| Vec3::new(x as f32, 0.0, z as f32) * APART));
    let around = grid.filter_map(|at| {
        let place = Transform::from_translation(at + Vec3::new(chance() - 0.5, 0.0, chance() - 0.5) * 6.0)
            .with_rotation(Quat::from_rotation_y(chance() * std::f32::consts::TAU))
            .with_scale(Vec3::splat(GROWN * (0.8 + 0.4 * chance())));
        let stands = at != Vec3::ZERO && at.length() <= reach && !(at.x == 0.0 && at.z > 0.0);
        stands.then_some(place)
    });
    std::iter::once(Transform::from_scale(stretched * GROWN)).chain(around).collect()
}

/// Conifers let less light through.
fn leaf_of(tree: &str) -> Leaf {
    if tree.contains("fir") || tree.contains("pine") { Leaf::NEEDLE } else { Leaf::BROAD }
}

#[allow(clippy::too_many_arguments)]
fn stage(
    mut commands: Commands,
    walk: Res<Walk>,
    server: Res<AssetServer>,
    info: Res<RenderAdapterInfo>,
    mut images: ResMut<Assets<Image>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut plain: ResMut<Assets<StandardMaterial>>,
    mut media: ResMut<Assets<ScatteringMedium>>,
) {
    on_the_processor(info, walk.hardware);
    if walk.air {
        commands.spawn(Atmosphere::earth(media.add(ScatteringMedium::earth(256, 256))));
    }
    let mut trees = Vec::new();
    for way in &walk.ways {
        let model = osage_props::poly_haven(&server, &walk.tree);
        let places = places(walk.stretched, walk.grove);
        if way.with == Meshes::Cards {
            trees.push(commands.spawn((Woods { model, using: Use::Variants, places }, way.clone())).id());
            continue;
        }
        let mut tree = commands.spawn((
            Scatter {
                model,
                places,
                using: Use::Variants,
                within: (way.with != Meshes::Whole).then_some(walk.within),
                shadows: true,
                lods: way.with != Meshes::Whole,
                tint: None,
                opaque: true,
                lit_as_ground: false,
            },
            way.clone(),
        ));
        if way.kind == As::Leaf {
            tree.insert(leaf_of(&walk.tree));
        }
        match way.with {
            Meshes::Pictures => _ = tree.insert(Pictures { from: Some(0.0), ..default() }),
            Meshes::Far => _ = tree.insert(Pictures { from: walk.from, lines: walk.lines as f32 }),
            _ => {}
        }
        trees.push(tree.id());
    }
    let ground = StandardMaterial { base_color: Color::srgb(0.32, 0.34, 0.24), perceptual_roughness: 1.0, ..default() };
    commands.spawn((
        Mesh3d(meshes.add(Plane3d::default().mesh().size(400.0, 400.0))),
        MeshMaterial3d(plain.add(ground)),
        RenderLayers::layer(1),
    ));
    // The walker comes from +Z. The sun is a little to the right of the
    // tree's far side, or behind the walker, or to the right of both.
    let sun = match walk.sun.as_str() {
        "low" => Vec3::new(0.25, 0.21, -0.95),
        "front" => Vec3::new(0.25, 0.8, 0.95),
        "side" => Vec3::new(1.0, 0.6, 0.1),
        _ => Vec3::new(0.25, 1.4, -0.95),
    };
    let even = GlobalAmbientLight { color: SKY_COLOUR, brightness: SKY * walk.only.1, ..default() };
    commands.insert_resource(if walk.map { GlobalAmbientLight::NONE } else { even });
    let size = if walk.cascades == 2 { 1024 } else { 2048 };
    commands.insert_resource(DirectionalLightShadowMap { size: walk.maps.unwrap_or(size) });
    commands.spawn((
        DirectionalLight {
            illuminance: if walk.air { lux::RAW_SUNLIGHT } else { SUN } * walk.only.0,
            shadow_maps_enabled: true,
            soft_shadow_size: walk.map.then_some(1.0),
            ..default()
        },
        walk.cascades(walk.poses[0].metres),
        Transform::from_translation(sun).looking_at(Vec3::ZERO, Vec3::Y),
        RenderLayers::from_layers(&[0, 1]),
    ));
    if let Some(far) = walk.shadows.filter(|far| *far > 0.0) {
        commands.spawn((ShadowLodOrigin, Transform::from_xyz(far, 0.0, 0.0)));
    }
    let size = walk.size() * walk.fine;
    let file = |way: &Way| File::create(walk.out.join(&way.name).join("frames.bin")).expect("a file for the frames");
    commands.insert_resource(Film {
        target: target(&mut images, size.x, size.y),
        next: 0,
        back: 0,
        warm: 0,
        centre: Vec3::ZERO,
        camera: None,
        trees,
        frames: walk.ways.iter().map(|way| BufWriter::new(file(way))).collect(),
        asked: None,
        times: vec![Vec::new(); walk.ways.len()],
        clock: Clock::default(),
    });
}

/// Gives the leaves of the tree Bevy's transmission, and leaves it its first
/// mesh alone, where it is asked for.
#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn dress(
    mut commands: Commands,
    walk: Res<Walk>,
    waiting: Res<Waiting>,
    placed: Query<(Entity, Option<&MeshMaterial3d<StandardMaterial>>, &osage_props::Level, &ChildOf), Without<Seen>>,
    ways: Query<&Way>,
    sources: Res<Assets<GltfMaterial>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut made: Local<HashMap<AssetId<StandardMaterial>, Option<Handle<StandardMaterial>>>>,
) {
    if waiting.0 > 0 {
        return;
    }
    for (entity, material, level, tree) in &placed {
        let Ok(way) = ways.get(tree.parent()) else { continue };
        commands.entity(entity).insert(Seen);
        if way.with == Meshes::First {
            if level.index > 0 {
                commands.entity(entity).despawn();
                continue;
            }
            commands.entity(entity).remove::<VisibilityRange>();
        }
        let Some(material) = material.filter(|_| way.kind == As::Bevy) else { continue };
        let leaves = made.entry(material.id()).or_insert_with(|| {
            // Those that a `Leaf` selects, by the model's own materials: the
            // tree's are opaque.
            let own = materials.get(&material.0)?.clone();
            let leaves = |source: &GltfMaterial| {
                source.double_sided
                    && matches!(source.alpha_mode, AlphaMode::Blend | AlphaMode::Mask(_))
                    && source.base_color_texture == own.base_color_texture
            };
            let some = sources.iter().any(|(_, source)| leaves(source));
            some.then(|| materials.add(bevys(own, leaf_of(&walk.tree))))
        });
        if let Some(leaves) = leaves {
            commands.entity(entity).insert((MeshMaterial3d(leaves.clone()), TransmittedShadowReceiver));
        }
    }
}

#[derive(Component)]
struct Seen;

/// Where the eye is and what it looks at, for a pose.
fn eye(pose: Pose, height: f32, centre: Vec3) -> Transform {
    if pose.ground {
        // As far from the tree's foot, from above: the same levels of detail.
        let from = Vec3::new(0.0, 0.8, 0.6) * Vec2::new(pose.metres, height).length();
        return Transform::from_translation(from).looking_at(Vec3::ZERO, Vec3::Y);
    }
    // Stepping aside, the eye keeps its heading.
    let from = Vec3::new(0.0, height, pose.metres);
    Transform::from_translation(from).looking_at(centre, Vec3::Y).with_translation(from + Vec3::X * pose.aside)
}

const FIELD: f32 = std::f32::consts::FRAC_PI_3;
/// How far before and behind the tree a window's shadow maps go, metres.
const AROUND: f32 = 9.0;
/// Half the side of the ground looked at for the shadow, metres.
const SHADE: f32 = 12.0;

#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn film(
    mut commands: Commands,
    walk: Res<Walk>,
    mut film: ResMut<Film>,
    waiting: Res<Waiting>,
    placed: Query<(&Mesh3d, &GlobalTransform, &osage_props::Level, &ChildOf)>,
    copies: Query<(Entity, &Transform), (With<Mesh3d>, Without<osage_props::Level>)>,
    mut cameras: Query<&mut Camera>,
    sun: Single<Entity, With<DirectionalLight>>,
    meshes: Res<Assets<Mesh>>,
    mut images: ResMut<Assets<Image>>,
    diagnostics: Res<DiagnosticsStore>,
    mut exit: MessageWriter<AppExit>,
) {
    if waiting.0 > 0 || placed.is_empty() {
        return;
    }
    // The copies that make pipelines early, tiny before the eye, would add
    // their triangles to every picture.
    for (copy, place) in &copies {
        if place.scale.x < 1e-3 {
            commands.entity(copy).despawn();
        }
    }
    film.warm += 1;
    // One way at a time.
    let (pose, way) = (film.next / walk.ways.len(), film.next % walk.ways.len());
    let turned = walk.poses.get(pose).map_or(0.0, |pose| pose.turned.to_radians());
    for (i, tree) in film.trees.iter().enumerate() {
        let shown = if i == way { Visibility::Inherited } else { Visibility::Hidden };
        commands.entity(*tree).insert((shown, Transform::from_rotation(Quat::from_rotation_y(turned))));
    }
    // A frame after they are placed, the meshes know where they stand.
    if film.warm == 2 {
        // The crown's middle: that of the box of what is not wood; of the
        // whole, for a bush of too few pieces to tell.
        let (mut crown, mut whole) = ((Vec3::MAX, Vec3::MIN), (Vec3::MAX, Vec3::MIN));
        for (mesh, place, level, tree) in &placed {
            let Some(mesh) = meshes.get(&mesh.0) else { continue };
            // Of the trees of a grove, the one in the middle.
            if place.translation().xz().length() > 2.0 {
                continue;
            }
            let way = film.trees.iter().position(|t| *t == tree.parent()).map_or("?", |w| &walk.ways[w].name);
            let triangles = mesh.indices().map_or(0, |i| i.len() / 3);
            println!("{way}: level {} of {}: {triangles} triangles", level.index, level.of);
            if level.index == 0
                && let Some(p) = mesh.attribute(Mesh::ATTRIBUTE_POSITION).and_then(|a| a.as_float3())
            {
                let around = |(low, high): (Vec3, Vec3), p: &[f32; 3]| {
                    let p = place.transform_point(Vec3::from(*p));
                    (low.min(p), high.max(p))
                };
                whole = p.iter().fold(whole, around);
                if lod::sheets(mesh) {
                    crown = p.iter().fold(crown, around);
                }
            }
        }
        let (low, high) = if crown.0.y < crown.1.y { crown } else { whole };
        film.centre = Vec3::new(0.0, (low.y + high.y) / 2.0, 0.0);
        println!("crown from {low} to {high}");
        let kept: Vec<Pose> = walk.poses.iter().copied().filter(|pose| pose.kept).collect();
        // A window is wide enough for the crown at the nearest place.
        let aside = [low.x, low.z, high.x, high.z].map(f32::abs).into_iter().fold(high.y - film.centre.y, f32::max);
        let nearest = kept.iter().map(|pose| pose.metres).fold(f32::MAX, f32::min);
        let whole = aside * 1.5 < (nearest - aside) * (walk.field() / 2.0).tan();
        assert!(walk.window.is_none() || whole, "a window that holds a crown {aside} m wide at {nearest} m, please");
        let head = head(film.centre, &walk, &kept);
        for frames in &mut film.frames {
            frames.write_all(&head).expect("the head written");
        }
        let sky = SKY_COLOUR.to_linear() * (GLARE * Exposure::SUNLIGHT.exposure());
        let camera = commands
            .spawn((
                Camera3d::default(),
                Hdr,
                Tonemapping::None,
                DebandDither::Disabled,
                Exposure::SUNLIGHT,
                if walk.samples == 4 { Msaa::Sample4 } else { Msaa::Off },
                Camera { clear_color: ClearColorConfig::Custom(sky.with_alpha(0.0).into()), ..default() },
                RenderTarget::Image(film.target.clone().into()),
                RenderLayers::from_layers(&[0, 1]),
                eye(walk.poses[0], walk.eye, film.centre),
            ))
            .id();
        if walk.shadows == Some(0.0) {
            commands.entity(camera).insert(ShadowLodOrigin);
        }
        if walk.map {
            // As bright as the even light over the whole sky, brighter above.
            let sky = |k: f32| Color::from(SKY_COLOUR.to_linear() * k);
            commands.entity(camera).insert((
                EnvironmentMapLight::hemispherical_gradient(&mut images, sky(1.4), sky(1.0), sky(0.4))
                    .with_intensity(SKY),
                ScreenSpaceAmbientOcclusion::default(),
                (MotionVectorPrepass, TemporalJitter::default()),
            ));
        }
        if walk.air {
            commands.entity(camera).insert(AtmosphereSettings::default());
        }
        film.camera = Some(camera);
    }
    if film.warm < 4 {
        return;
    }
    // One picture at a time, so that each has its own time; nothing is
    // drawn until it is back. Smoothed, frames that follow one another do so
    // without a stop, which would lose what is remembered of them.
    let goes_on = walk.smooth
        && pose > 0
        && walk.poses.get(pose).is_some_and(|now| {
            let before = walk.poses[pose - 1];
            !before.kept || now.follows(before)
        });
    let waits = film.next > film.back && !goes_on;
    for mut camera in &mut cameras {
        camera.is_active = !waits;
    }
    if waits {
        return;
    }
    let Some(&pose_now) = walk.poses.get(pose) else {
        for (way, frames) in walk.ways.iter().zip(&mut film.frames) {
            frames.flush().unwrap_or_else(|e| panic!("{}: {e}", way.name));
        }
        for (way, times) in walk.ways.iter().zip(&mut film.times).filter(|(_, times)| !walk.smooth && !times.is_empty())
        {
            times.sort_by(f32::total_cmp);
            println!(
                "{}: {} pictures, median {:.0} ms to draw and read back",
                way.name,
                times.len(),
                times[times.len() / 2]
            );
        }
        exit.write(AppExit::Success);
        return;
    };
    // Drawn over and over, and nothing of it read back.
    if let Some(frames) = walk.timed {
        if film.clock.tick(frames, &diagnostics) {
            let (metres, name) = (pose_now.metres, &walk.ways[way].name);
            std::mem::take(&mut film.clock).print(&format!("{name} at {metres} m"));
            film.next += 1;
            film.back += 1;
            return;
        }
    } else {
        film.next += 1;
        film.asked = Some(Instant::now());
    }
    if let Some(camera) = film.camera {
        let (fov, layers) = if pose_now.ground {
            let far = Vec2::new(pose_now.metres, walk.eye).length();
            (2.0 * (SHADE / far).atan().min(1.2), RenderLayers::layer(1))
        } else if walk.bare || walk.fine > 1 {
            // Only the sky is compared: a reference spares itself the ground.
            (walk.field(), RenderLayers::layer(0))
        } else {
            (walk.field(), RenderLayers::from_layers(&[0, 1]))
        };
        let at = eye(pose_now, walk.eye, film.centre);
        commands.entity(*sun).insert(walk.cascades(at.translation.distance(film.centre)));
        commands.entity(camera).insert((
            at,
            Projection::Perspective(PerspectiveProjection { fov, near: 0.05, ..default() }),
            layers,
        ));
        if walk.smooth && !goes_on && film.clock.frame <= 1 {
            commands.entity(camera).insert(TemporalAntiAliasing::default());
        }
    }
    if walk.timed.is_some() {
        return;
    }
    if !pose_now.kept {
        film.back += 1;
        return;
    }
    commands.spawn(Screenshot::image(film.target.clone())).observe(
        move |shot: On<ScreenshotCaptured>, walk: Res<Walk>, mut film: ResMut<Film>| {
            film.back += 1;
            if let Some(asked) = film.asked.take() {
                film.times[way].push(asked.elapsed().as_secs_f32() * 1000.0);
            }
            keep(&walk, &mut film.frames[way], way, pose, &shot.image);
        },
    );
}

/// What a file of frames starts with: [`HEAD`] numbers — the crown's middle,
/// the lines of the whole picture, the size of what is kept of it, how many
/// poses — and the poses, of 4.
fn head(centre: Vec3, walk: &Walk, poses: &[Pose]) -> Vec<u8> {
    let size = walk.size().as_vec2();
    let mut head = vec![centre.x, centre.y, centre.z, walk.lines as f32, size.x, size.y, poses.len() as f32];
    for pose in poses {
        head.extend([pose.metres, pose.aside, pose.turned, f32::from(pose.ground)]);
    }
    head.iter().flat_map(|v| v.to_le_bytes()).collect()
}

const HEAD: usize = 7;

/// Brings a picture down to its size, and writes it: for each pixel the
/// light in it and how much of it is covered.
fn keep(walk: &Walk, frames: &mut BufWriter<File>, way: usize, at: usize, image: &Image) {
    let (UVec2 { x: width, y: height }, fine) = (walk.size(), walk.fine as usize);
    let (width, height) = (width as usize, height as usize);
    let full = colours(image);
    let mut pixels = vec![Vec4::ZERO; width * height];
    for (i, colour) in full.iter().enumerate() {
        let (x, y) = (i % (width * fine) / fine, i / (width * fine) / fine);
        pixels[y * width + x] += *colour / (fine * fine) as f32;
    }
    let mut bytes = Vec::with_capacity(pixels.len() * 16);
    for p in &pixels {
        for v in p.to_array() {
            bytes.extend_from_slice(&v.to_le_bytes());
        }
    }
    // In its own place: several may be on their way back at once.
    let kept = |poses: &[Pose]| poses.iter().filter(|pose| pose.kept).count();
    let place = 4 * HEAD + 16 * kept(&walk.poses) + kept(&walk.poses[..at]) * bytes.len();
    frames.seek(SeekFrom::Start(place as u64)).expect("a place in the file");
    frames.write_all(&bytes).expect("a frame written");
    let pose = walk.poses[at];
    let turned = if pose.turned == 0.0 { String::new() } else { format!("-{:02}", pose.turned) };
    let name = if pose.ground {
        format!("ground-{:02}m{turned}", pose.metres)
    } else if pose.aside > 0.0 || pose.metres.fract() > 0.0 {
        return;
    } else {
        format!("crown-{:02}m{turned}", pose.metres)
    };
    let shown: Vec<u8> = pixels.iter().flat_map(|p| shown(p.truncate())).collect();
    let size = Extent3d { width: width as u32, height: height as u32, depth_or_array_layers: 1 };
    let format = TextureFormat::Rgba8UnormSrgb;
    let picture = Image::new(size, TextureDimension::D2, shown, format, RenderAssetUsages::default());
    let path = walk.out.join(&walk.ways[way].name).join(name + ".png");
    picture.try_into_dynamic().expect("a picture").to_rgb8().save(path).expect("a picture written");
}

/// A linear colour as the kart world shows it: the fit of the ACES curve that
/// Bevy uses (tonemapping.wesl), by Stephen Hill (BakingLab, ACES.hlsl).
fn shown(c: Vec3) -> [u8; 4] {
    let into = Mat3::from_cols_array(&[0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777]);
    let back =
        Mat3::from_cols_array(&[1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602]);
    let v = into * c;
    let curve = (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
    let c = (back * curve).clamp(Vec3::ZERO, Vec3::ONE);
    Color::linear_rgb(c.x, c.y, c.z).to_srgba().to_u8_array()
}

// ---- Two ways compared ----

struct Frames {
    file: File,
    /// Of the whole picture; columns and lines of the middle of it, kept.
    lines: usize,
    size: [usize; 2],
    /// The crown's middle, which the eye is on.
    centre: Vec3,
    poses: Vec<Pose>,
}

impl Frames {
    fn open(way: &Path) -> Result<Self, Failure> {
        let mut file = File::open(way.join("frames.bin"))?;
        let mut read = |n: usize| -> Result<Vec<f32>, Failure> {
            let mut bytes = vec![0; n * 4];
            file.read_exact(&mut bytes)?;
            Ok(bytes.as_chunks().0.iter().map(|b| f32::from_le_bytes(*b)).collect())
        };
        let head = read(HEAD)?;
        let poses = read(head[6] as usize * 4)?;
        let poses: Vec<Pose> = poses
            .as_chunks()
            .0
            .iter()
            .map(|&[metres, aside, turned, g]| Pose { metres, aside, turned, ground: g > 0.0, kept: true })
            .collect();
        let size = [head[4] as usize, head[5] as usize];
        if file.metadata()?.len() as usize != 4 * HEAD + 16 * poses.len() * (1 + size[0] * size[1]) {
            return Err(format!("{}: not a whole walk", way.display()).into());
        }
        Ok(Self { file, lines: head[3] as usize, size, centre: Vec3::new(head[0], head[1], head[2]), poses })
    }

    /// The middle of the picture at a pose, if there is one.
    fn at(&mut self, pose: Pose, [width, height]: [usize; 2]) -> Result<Option<Vec<Vec4>>, Failure> {
        let Some(i) = self.poses.iter().position(|p| *p == pose) else { return Ok(None) };
        let [columns, lines] = self.size;
        let mut bytes = vec![0; columns * lines * 16];
        self.file.seek(SeekFrom::Start((4 * HEAD + 16 * self.poses.len() + i * bytes.len()) as u64))?;
        self.file.read_exact(&mut bytes)?;
        let value = |b: &[u8]| f32::from_le_bytes([b[0], b[1], b[2], b[3]]);
        let pixel = |p: &[u8; 16]| Vec4::new(value(p), value(&p[4..]), value(&p[8..]), value(&p[12..]));
        let rows = bytes.as_chunks().0.chunks(columns).skip((lines - height) / 2).take(height);
        Ok(Some(rows.flat_map(|row| &row[(columns - width) / 2..][..width]).map(pixel).collect()))
    }
}

/// How many of the `rows` in the middle of a picture of `lines`, from the
/// top, look above the horizon: there only the tree stands before the sky.
fn above(pose: Pose, centre: Vec3, rows: usize, lines: usize) -> usize {
    let eye = eye(Pose { aside: 0.0, ..pose }, EYE, centre);
    let (ahead, up) = (eye.forward().y, eye.up().y * (FIELD / 2.0).tan() / lines as f32);
    (0..rows).take_while(|y| ahead + up * (rows as f32 - 2.0 * *y as f32 - 1.0) > 0.002).count()
}

/// Prints how `other` differs from `reference`, at each pose they share.
fn compare(reference: &Path, other: &Path, bare: bool) -> Result<(), Failure> {
    let (mut a, mut b) = (Frames::open(reference)?, Frames::open(other)?);
    if a.lines != b.lines || a.centre.distance(b.centre) > 1e-3 {
        return Err("two walks that differ in size or in tree".into());
    }
    let sky = SKY_COLOUR.to_linear() * (GLARE * Exposure::SUNLIGHT.exposure());
    let sky = Vec3::new(sky.red, sky.green, sky.blue);
    let poses: Vec<Pose> = a.poses.iter().copied().filter(|pose| b.poses.contains(pose)).collect();
    let y = |c: &Vec4| luminance(c.truncate());
    let size = [0, 1].map(|i| a.size[i].min(b.size[i]));
    // The last picture of a movement, and what has changed since its first.
    let mut last: Option<(Vec<Vec4>, Vec<Vec4>)> = None;
    let mut steps = Vec::new();
    for (i, &pose) in poses.iter().enumerate() {
        let (Some(mut p), Some(mut q)) = (a.at(pose, size)?, b.at(pose, size)?) else { continue };
        if pose.ground {
            shade(pose, &p, &q);
            continue;
        }
        let sky_rows = if bare { size[1] } else { above(pose, a.centre, size[1], a.lines) };
        p.truncate(sky_rows * size[0]);
        q.truncate(sky_rows * size[0]);
        let goes_on = poses.get(i + 1).is_some_and(|next| next.follows(pose));
        if last.is_none() && !goes_on {
            stop(pose, &p, &q, sky);
            continue;
        }
        if let Some((p0, q0)) = last.take() {
            let mut step = Step::default();
            // Looking up as it comes near, the eye may see a row more.
            for j in 0..p.len().min(p0.len()) {
                let (dp, dq) = (y(&p[j]) - y(&p0[j]), y(&q[j]) - y(&q0[j]));
                step.light += (dq - dp).abs();
                step.reference += dp.abs();
                step.own += dq.abs();
                step.coverage += ((q[j].w - q0[j].w) - (p[j].w - p0[j].w)).abs();
                step.covered += p0[j].w;
            }
            steps.push(step);
        }
        if goes_on {
            last = Some((p, q));
        } else {
            let way = if pose.aside > 0.0 { "aside " } else { "closer" };
            println!("{way} {:4.1} m{}: {}", pose.metres, pose.told(), told(&steps));
            steps.clear();
        }
    }
    Ok(())
}

/// What changes from one frame of a movement to the next, summed over the
/// picture: in the reference, in the other, and in the other but not in the
/// reference.
#[derive(Default)]
struct Step {
    reference: f32,
    own: f32,
    light: f32,
    coverage: f32,
    covered: f32,
}

/// The mean step of a movement, and its worst: a crown that jumps does so
/// in one frame.
fn told(steps: &[Step]) -> String {
    let mean = |of: fn(&Step) -> f32| steps.iter().map(|s| of(s) / s.covered).sum::<f32>() / steps.len() as f32;
    let most = |of: fn(&Step) -> f32| steps.iter().map(|s| of(s) / s.covered).fold(0.0, f32::max);
    format!(
        "a frame changes the light by {:.4}, at most {:.4} (ref. {:.4}, {:.4}); not in the reference: light {:.4}, {:.4}, coverage {:.4}, {:.4}",
        mean(|s| s.own),
        most(|s| s.own),
        mean(|s| s.reference),
        most(|s| s.reference),
        mean(|s| s.light),
        most(|s| s.light),
        mean(|s| s.coverage),
        most(|s| s.coverage),
    )
}

fn stop(pose: Pose, p: &[Vec4], q: &[Vec4], sky: Vec3) {
    let (r, o) = (Crown::of(p, sky), Crown::of(q, sky));
    let covered = p.iter().map(|p| p.w).sum::<f32>().max(1e-6);
    let sum = |of: &dyn Fn(&Vec4) -> f32| p.iter().zip(q).map(|(p, q)| (of(p) - of(q)).abs()).sum::<f32>() / covered;
    println!(
        "at {:4} m{}: covers {:.4} (ref. {:.4}, ×{:.3}), outline off {:.3}; light {:.4} (ref. {:.4}), dark {:.3} (ref. {:.3}), sparkles {:.3} (ref. {:.3}); error {:.4}",
        pose.metres,
        pose.told(),
        o.covered,
        r.covered,
        o.covered / r.covered.max(1e-6),
        sum(&|c| c.w),
        o.light,
        r.light,
        o.dark,
        r.dark,
        o.sparkles,
        r.sparkles,
        sum(&|c| luminance(c.truncate())),
    );
}

fn shade(pose: Pose, p: &[Vec4], q: &[Vec4]) {
    let y = |c: &Vec4| luminance(c.truncate());
    let mut all: Vec<f32> = p.iter().map(y).collect();
    let at = all.len() * 98 / 100;
    let light = *all.select_nth_unstable_by(at, f32::total_cmp).1;
    let shade = |frame: &[Vec4]| frame.iter().map(|p| 1.0 - y(p) / light).sum::<f32>() / frame.len() as f32;
    let off = p.iter().zip(q).map(|(p, q)| (y(p) - y(q)).abs()).sum::<f32>() / light / p.len() as f32;
    let turned = pose.told();
    println!("ground {:4} m{turned}: shade {:.4} (ref. {:.4}), off {off:.4}", pose.metres, shade(q), shade(p));
}

/// What a picture says of the crown.
struct Crown {
    /// The share of the picture it covers.
    covered: f32,
    /// The mean luminance of what covers.
    light: f32,
    /// The share of it darker than a twentieth of the sky behind.
    dark: f32,
    /// The share of its light in pixels brighter than the sky behind.
    sparkles: f32,
}

impl Crown {
    fn of(frame: &[Vec4], sky: Vec3) -> Self {
        let (mut covered, mut light, mut dark, mut sparkles) = (0.0, 0.0, 0.0, 0.0);
        for p in frame {
            if p.w <= 0.0 {
                continue;
            }
            let own = luminance(p.truncate() - sky * (1.0 - p.w)).max(0.0);
            covered += p.w;
            light += own;
            if own / p.w < luminance(sky) / 20.0 {
                dark += p.w;
            } else if own / p.w > luminance(sky) {
                sparkles += own;
            }
        }
        Self {
            covered: covered / frame.len() as f32,
            light: light / covered.max(1e-6),
            dark: dark / covered.max(1e-6),
            sparkles: sparkles / light.max(1e-6),
        }
    }
}
