// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! `paris`: a walk on foot in a street of Paris, Amazon Lumberyard's Bistro
//! (D-136).
//!
//!     paris [ws://HOST:7878] [--tier T1..T4] [--street DIR] [--offline] [--ride MANIFEST] [--follow] [--fov DEGREES]
//!           [--walk-trace FILE] [--at X,Y,Z] [--heading DEGREES] [--shot FILE] [--film DIR SECONDS [--run]]
//!           [--plain] [--whole] [--cube-probes HOW_MANY] [--block-probes] [--ring] [--ring-cell METRES]
//!
//! With road-animation in a live walking visit, R watches one nearby recovery.
//! R or a movement arrow cancels. Vehicle observers keep their own view.
//!
//! The walker goes where the arrows say (Shift runs), looks where W A S D
//! (Z Q S D) turn its eyes, or the mouse once the window is clicked
//! (Escape lets the mouse go); it sets out from `--at` (the eyes), facing
//! `--heading`, or from the start of the street's walk. Around it, the 9 cubes of 3 m of its block
//! are drawn from the street's model; beyond them, the light coming into
//! the block, as the world's server of light sends it from where the
//! walker is and how fast it goes. `--offline` walks without a server,
//! taking the light from the street's own folder; `--shot` draws one
//! picture from where the walker sets out (`--at` is needed) once the
//! light has come, saves it and leaves; `--film` walks (`--run`: runs)
//! straight ahead for SECONDS from there and saves every third picture in
//! DIR. The street's folder (`--street`) is what `tools/bistro/export.py`
//! and the tiles' bake made (default: `orca/bistro/out` under the asset
//! manifest's content). Two options serve measures against Cycles:
//! `--plain` shows the radiance as it is, clipped at white, without
//! tonemapping or bloom; `--whole` draws the whole street from its model,
//! no light coming in, to tell the renderer's part from the light's.

mod clip;
mod foot_detail;
mod hud;
mod light;
mod look;
mod net;
mod passer_trace;
mod remote_motion;
mod ride;
mod street;
mod walk_clock;
mod walk_trace;
mod walker;

use std::path::PathBuf;

use bevy::{asset::AssetPlugin, prelude::*, window::ExitCondition, winit::WinitPlugin};
use osage_render::{OsageRenderPlugin, Technique, Tier};
use osage_world_paris::walk::Walk;

/// Where the street's files are, and how the client runs.
#[derive(Resource, Clone)]
pub struct Options {
    pub street: PathBuf,
    pub server: Option<String>,
    pub shot: Option<Shot>,
    /// The camera's field, top to bottom, degrees.
    pub fov: f32,
    pub follow: bool,
    pub film: Option<Film>,
    /// No tonemapping, no bloom: the radiance as an sRGB picture.
    pub plain: bool,
    /// The whole street drawn from its model, the block's faces hidden.
    pub whole: bool,
    /// How many of the probes inside the walker's cube to take the light
    /// from (D-137), 5 unless told; 0: the block's surface tiles (D-136).
    pub cube_probes: usize,
    /// A trial: the block drawn from the centre probes of its nine cubes.
    pub block_probes: bool,
    /// A trial: the eight blocks round the walker's drawn too, from the
    /// street's model, coloured by what the probes saw of them.
    pub ring: bool,
    /// The ring's meshes simplified: their vertices merged in cells of so
    /// many metres (0: the model's own meshes).
    pub ring_cell: f32,
    /// Where the walker's eyes set out, if not from the start of the
    /// street's walk, and the way it faces, radians.
    pub at: Option<Vec3>,
    pub heading: f32,
}

/// A walk straight ahead, filmed.
#[derive(Clone, Debug)]
pub struct Film {
    pub folder: PathBuf,
    pub seconds: f32,
    /// Running, not walking (`--run`).
    pub run: bool,
}

/// One picture from a place, then leave.
#[derive(Clone, Debug)]
pub struct Shot {
    pub file: PathBuf,
    pub eyes: Vec3,
    pub heading: f32,
}

/// The renderer's radiance (Cycles: 1 the white of a sunny day's picture)
/// as luminance, cd/m², under the sunny day's exposure the renderer of
/// osage keeps (EV 15): what a world lit as Cycles lit it multiplies by.
pub const NITS: f32 = 1.2 * 32768.0;

/// What is missing, as an error (anyhow's `context`, named apart from Bevy's).
fn need<T>(value: Option<T>, what: &str) -> anyhow::Result<T> {
    value.ok_or_else(|| anyhow::anyhow!("{what}"))
}

fn read<T, E: std::fmt::Display>(value: Result<T, E>, what: &str) -> anyhow::Result<T> {
    value.map_err(|e| anyhow::anyhow!("{what}: {e}"))
}

fn main() -> anyhow::Result<()> {
    let mut server = Some("ws://127.0.0.1:7878".to_owned());
    let mut tier = Tier::T2;
    let mut road_audio = false;
    let mut follow = false;
    let mut manifest = None;
    let mut street: Option<PathBuf> = None;
    let mut trace_path: Option<PathBuf> = None;
    let mut passer_trace_path: Option<PathBuf> = None;
    let mut trace_rate: Option<u32> = None;
    let (mut shot_file, mut at, mut heading) = (None, None, 0.0f32);
    let mut fov = 70.0f32;
    let (mut plain, mut whole, mut cube_probes, mut run) = (false, false, osage_world_paris::tiles::PROBES, false);
    let (mut block_probes, mut ring, mut ring_cell) = (false, false, 0.0f32);
    let mut film: Option<(PathBuf, f32)> = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--tier" => tier = need(args.next(), "--tier T1..T4")?.parse().map_err(anyhow::Error::msg)?,
            "--street" => street = Some(need(args.next(), "--street needs a folder")?.into()),
            "--walk-render-hz" => {
                trace_rate = Some(need(args.next(), "--walk-render-hz needs frames per second")?.parse()?)
            }
            "--passer-trace" => {
                passer_trace_path = Some(need(args.next(), "--passer-trace needs a JSONL file")?.into())
            }
            "--walk-trace" => trace_path = Some(need(args.next(), "--walk-trace needs a JSONL file")?.into()),
            "--offline" => server = None,
            "--follow" => follow = true,
            "--ride" => manifest = Some(PathBuf::from(need(args.next(), "--ride needs a visit manifest")?)),
            "--road-audio" => road_audio = true,
            "--shot" => shot_file = Some(PathBuf::from(need(args.next(), "--shot needs a file")?)),
            "--at" => {
                let text = need(args.next(), "--at X,Y,Z")?;
                let n: Vec<f32> = text.split(',').map(str::parse).collect::<Result<_, _>>()?;
                anyhow::ensure!(n.len() == 3, "--at X,Y,Z");
                at = Some(Vec3::new(n[0], n[1], n[2]));
            }
            "--heading" => heading = need(args.next(), "--heading DEGREES")?.parse::<f32>()?.to_radians(),
            "--fov" => fov = need(args.next(), "--fov DEGREES")?.parse::<f32>()?,
            "--plain" => plain = true,
            "--run" => run = true,
            "--whole" => whole = true,
            "--cube-probes" => cube_probes = need(args.next(), "--cube-probes HOW_MANY (0 to 5)")?.parse()?,
            "--block-probes" => block_probes = true,
            "--ring" => ring = true,
            "--ring-cell" => {
                ring = true;
                ring_cell = need(args.next(), "--ring-cell METRES")?.parse()?;
            }
            "--film" => {
                let folder = PathBuf::from(need(args.next(), "--film DIR SECONDS")?);
                let seconds = need(args.next(), "--film DIR SECONDS")?.parse::<f32>()?;
                film = Some((folder, seconds));
            }
            url if url.starts_with("ws://") || url.starts_with("wss://") => server = Some(url.to_owned()),
            other => anyhow::bail!("unknown argument {other}"),
        }
    }
    let shot = match shot_file {
        Some(file) => Some(Shot { file, eyes: need(at, "--shot needs --at X,Y,Z")?, heading }),
        None => None,
    };
    let online = server.is_some();
    let film = film.map(|(folder, seconds)| Film { folder, seconds, run });
    let offscreen = shot.is_some() || film.is_some();
    anyhow::ensure!(!follow || !offscreen, "--follow needs an interactive walk");
    anyhow::ensure!(!road_audio || cfg!(feature = "road-audio"), "--road-audio requires the road-audio feature");
    anyhow::ensure!(!road_audio || (online && !offscreen), "--road-audio needs an interactive visit with a gateway");
    let root = need(osage_content::root(), "the asset manifest's content is not here (OSAGE_ASSETS)")?;
    let street = street.unwrap_or_else(|| root.join("orca/bistro/out"));
    anyhow::ensure!(manifest.is_none() || (online && !offscreen), "--ride needs a live gateway and interactive window");
    let ride = manifest.map(|path| ride::Ride::load(&path, &street.join("route.glb"))).transpose()?;
    let whole = whole || ride.is_some();
    let walk = Walk::parse(
        &read(std::fs::read_to_string(street.join("walk.json")), "walk.json (tools/bistro/export.py)")?,
        &read(std::fs::read(street.join("walk.bin")), "walk.bin")?,
    )
    .map_err(anyhow::Error::msg)?;
    if trace_path.is_some() {
        eprintln!("paris: walk grid {} and {}", street.join("walk.json").display(), street.join("walk.bin").display());
    }
    let options = Options {
        street,
        server,
        shot: shot.clone(),
        follow,
        fov,
        film,
        plain,
        whole,
        cube_probes,
        block_probes,
        ring,
        ring_cell,
        at,
        heading,
    };

    let assets = AssetPlugin { file_path: root.to_string_lossy().into_owned(), ..default() };
    let mut app = App::new();
    let street_path = std::fs::canonicalize(&options.street)?;
    app.register_asset_source(
        "street",
        bevy::asset::io::AssetSourceBuilder::platform_default(&street_path.to_string_lossy(), None),
    );
    if let Some(rate) = trace_rate {
        anyhow::ensure!(
            trace_path.is_some() && (1..=240).contains(&rate),
            "--walk-render-hz requires --walk-trace and a rate between 1 and 240"
        );
        app.insert_resource(walk_trace::RenderPeriod(std::time::Duration::from_secs_f64(1. / f64::from(rate))))
            .add_systems(First, walk_trace::limit_render);
    }
    if let Some(path) = passer_trace_path {
        anyhow::ensure!(online, "--passer-trace needs a gateway");
        app.insert_resource(passer_trace::PasserTrace(walk_trace::WalkTrace::create(&path)?))
            .add_systems(Last, passer_trace::record);
    }
    if let Some(path) = trace_path {
        anyhow::ensure!(online, "--walk-trace needs a gateway");
        app.insert_resource(walk_trace::WalkTrace::create(&path)?)
            .add_systems(Update, walk_trace::frame.after(walker::Walking));
    }
    if offscreen {
        // No window: the picture is drawn off screen.
        let windowless = WindowPlugin { primary_window: None, exit_condition: ExitCondition::DontExit, ..default() };
        app.add_plugins(DefaultPlugins.set(windowless).set(assets).disable::<WinitPlugin>())
            .add_plugins(bevy::app::ScheduleRunnerPlugin::run_loop(std::time::Duration::ZERO))
            // osage-render's picture at a fixed size, the shot taken from it.
            .insert_resource(osage_render::resolution::Output(Some(UVec2::new(1280, 720))));
    } else {
        let window = Window { title: "osage — Paris".to_owned(), ..default() };
        app.add_plugins(DefaultPlugins.set(WindowPlugin { primary_window: Some(window), ..default() }).set(assets));
    }
    if plain {
        app.insert_resource(osage_render::Look {
            tonemapping: bevy::core_pipeline::tonemapping::Tonemapping::None,
            ..default()
        })
        .add_systems(Update, unbloom);
    } else {
        app.insert_resource(osage_render::Look { tonemapping: look::tonemapping(&root), ..default() })
            .add_plugins(look::LookPlugin { table: root.join(look::TABLE) });
    }
    // The sky is the light coming into the block, and it lights the block
    // too: osage's own sky and sky light are left out. So is screen-space
    // ambient occlusion: the light coming in is already shaded by the
    // street, and over it SSAO darkened the block's cobbles by a quarter
    // against Cycles (research 10).
    let walk = std::sync::Arc::new(walk);
    let without = vec![Technique::Sky, Technique::SkyLight, Technique::AmbientOcclusion];
    app.add_plugins(OsageRenderPlugin { tier, without })
        .insert_resource(options)
        .insert_resource(walker::Grid(walk.clone()))
        .add_plugins((street::StreetPlugin, light::LightPlugin, walker::WalkerPlugin, hud::HudPlugin));
    if osage_humans::installed(&root) {
        app.add_plugins(osage_humans::HumansPlugin)
            .insert_resource(osage_humans::FootGround::new(osage_world_paris::walk::STEP, move |point| {
                walk.height(point.xz())
            }));
    }
    #[cfg(feature = "road-audio")]
    let _audio_output =
        if road_audio { Some(net::audio::install::<osage_render::OsageCamera>(&mut app)?) } else { None };
    #[cfg(feature = "road-animation")]
    if online && !offscreen {
        app.init_resource::<net::contacts::Listener>();
    }
    if let Some(ride) = ride {
        ride::install(&mut app, ride, follow);
    }
    if online {
        app.add_plugins(net::NetPlugin);
    }
    app.run();
    Ok(())
}

/// `--plain`: no bloom on the picture either.
fn unbloom(mut commands: Commands, blooming: Query<Entity, With<bevy::post_process::bloom::Bloom>>) {
    for camera in &blooming {
        commands.entity(camera).remove::<bevy::post_process::bloom::Bloom>();
    }
}
