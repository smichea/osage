// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! What the walker reads on screen — where it is, how much light has come,
//! the street's credit — and the shot: one picture from a place once the
//! light is there.

use std::collections::VecDeque;

use bevy::{
    prelude::*,
    render::{
        Render, RenderApp, RenderSystems,
        render_resource::PollType,
        renderer::{RenderDevice, RenderQueue},
        view::screenshot::{Screenshot, save_to_disk},
    },
};
use osage_world_paris::tiles::Block;

use osage_render::resolution::Picture;

use crate::{
    Options,
    light::Store,
    street::Placed,
    walker::{Me, Walking},
};

pub struct HudPlugin;

impl Plugin for HudPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(Startup, setup).add_systems(Update, (read, credit, shoot, film).after(Walking));
    }

    fn finish(&self, app: &mut App) {
        let options = app.world().resource::<Options>();
        let windowless = options.shot.is_some() || options.film.is_some();
        if let (true, Some(render)) = (windowless, app.get_sub_app_mut(RenderApp)) {
            render.add_systems(Render, pace.after(RenderSystems::Render).before(RenderSystems::Cleanup));
        }
    }
}

/// A frame's wait for the GPU, once it is sent.
type Wait = Box<dyn FnOnce(&RenderDevice) + Send + Sync>;

/// Without a window (a shot, a film) nothing paces the frames, as showing
/// them does: the processor sent them faster than the GPU drew them, until
/// the driver held it half a second at a time, about once a second while a
/// cube's five probes were drawn. As a window would, a frame waits for the
/// GPU to have drawn the one two before it.
fn pace(device: Res<RenderDevice>, queue: Res<RenderQueue>, mut sent: Local<VecDeque<Wait>>) {
    // What is sent so far, this frame's with it.
    let frame = queue.submit(None);
    sent.push_back(Box::new(move |device: &RenderDevice| {
        let _ = device.poll(PollType::Wait { submission_index: Some(frame), timeout: None });
    }));
    if sent.len() > 2
        && let Some(wait) = sent.pop_front()
    {
        wait(&device);
    }
}

#[derive(Component)]
struct Readout;

#[derive(Component)]
struct SceneCredit;

fn setup(mut commands: Commands, options: Res<Options>) {
    if options.shot.is_some() || options.film.is_some() {
        return;
    }
    let text = |size: f32| TextFont { font_size: bevy::text::FontSize::Px(size), ..default() };
    commands.spawn((
        Text::new(""),
        text(15.0),
        TextColor(Color::srgba(1.0, 1.0, 1.0, 0.9)),
        Node { position_type: PositionType::Absolute, top: Val::Px(12.0), left: Val::Px(14.0), ..default() },
        Readout,
    ));
    commands.spawn((
        Text::new(
            "Walk: the arrows, Shift to run; look: W A S D (Z Q S D), or click to look with the mouse, Escape to let it go.\n\
             Sky: San Giuseppe Bridge, Poly Haven, CC0.",
        ),
        text(12.0),
        TextColor(Color::srgba(1.0, 1.0, 1.0, 0.75)),
        children![(TextSpan::new(""), SceneCredit)],
        Node { position_type: PositionType::Absolute, bottom: Val::Px(10.0), left: Val::Px(14.0), ..default() },
    ));
}

fn credit(placed: Option<Res<Placed>>, mut credits: Query<&mut TextSpan, With<SceneCredit>>) {
    let Some(placed) = placed.filter(|placed| placed.is_changed()) else { return };
    for mut text in &mut credits {
        text.0 = format!(" {}", placed.credit);
    }
}

fn read(
    #[cfg(feature = "road-animation")] recovery: Option<Res<crate::net::recovery::Recovery>>,
    ride: Option<Res<crate::ride::Ride>>,
    #[cfg(feature = "road-animation")] mut listener: Option<ResMut<crate::net::contacts::Listener>>,
    me: Res<Me>,
    store: Res<Store>,
    placed: Option<Res<Placed>>,
    mut readouts: Query<&mut Text, With<Readout>>,
) {
    let Ok(mut text) = readouts.single_mut() else { return };
    let block = Block::of(me.eyes());
    let name = placed.as_ref().map_or("Paris", |p| p.name.as_str());
    let street = if placed.as_ref().is_some_and(|p| p.ready) { "" } else { " — the street is loading" };
    **text = format!(
        "{name}{street}\n{:.1}, {:.1}, {:.1} m · {:.1} m/s · block {} {} {}\nlight: {} of 30 tiles of this block · {} tiles came, {:.1} MB",
        me.feet.x,
        me.feet.y,
        me.feet.z,
        me.speed,
        block.cube.x,
        block.cube.y,
        block.cube.z,
        store.drawn,
        store.received,
        store.bytes as f64 / 1e6,
    );
    if let Some(ride) = &ride {
        if let Some(view) = &ride.view {
            **text = format!(
                "{name}{street} · vehicle observer\nEye {:.1}, {:.1}, {:.1} m",
                view.eye.x, view.eye.y, view.eye.z
            );
        } else {
            text.push_str("\nObserver waiting for the matching vehicle");
        }
    }
    #[cfg(feature = "road-animation")]
    if let Some(label) = recovery.as_ref().and_then(|camera| camera.status()) {
        text.push('\n');
        text.push_str(label);
    }
    #[cfg(feature = "road-animation")]
    let heading = ride
        .as_ref()
        .and_then(|ride| ride.view.as_ref())
        .map(|v| (-v.direction.x).atan2(-v.direction.z))
        .or_else(|| recovery.as_ref().and_then(|camera| camera.heading))
        .unwrap_or(me.heading);
    #[cfg(feature = "road-animation")]
    if let Some(listener) = listener.as_mut()
        && let Some(caption) = listener.caption(me.eyes(), heading, std::time::Instant::now())
    {
        text.push('\n');
        text.push_str(caption);
    }
}

/// A shot: once the street is placed and the block's light has come and
/// settled, one picture, then leave.
#[allow(clippy::too_many_arguments)]
fn shoot(
    mut commands: Commands,
    options: Res<Options>,
    picture: Option<Res<Picture>>,
    placed: Option<Res<Placed>>,
    store: Res<Store>,
    mut frames: Local<u32>,
    mut all: Local<u32>,
    mut taken: Local<Option<u32>>,
    mut timed: Local<(f32, u32)>,
    mut settled: Local<f32>,
    time: Res<Time>,
    traced: Res<osage_render::TracedLight>,
    mut exit: MessageWriter<AppExit>,
) {
    let (Some(shot), Some(picture)) = (&options.shot, picture) else { return };
    *frames += 1;
    *all += 1;
    if let Some(at) = *taken {
        // Gone once the picture is on disk: on a fast GPU, 30 frames came
        // before it was read back, and it was lost.
        if (*frames > at + 30 && shot.file.exists()) || *frames > at + 3000 {
            exit.write(AppExit::Success);
        }
        return;
    }
    let street = placed.is_some_and(|p| p.ready);
    // The block's light has come and lights it, its probes' tiles all sent
    // (D-141) — or, never forever, a picture of what there is after a while.
    let come = store.drawn > 0 && store.received >= store.drawn && store.lit == store.block && !store.halved;
    let ready = street && (come || *all > 1500);
    // Some frames and seconds after, for the pipelines and the textures
    // to reach the GPU (on a fast one, 60 frames are a quarter of a second)
    // and, traced, for the light to gather frame after frame.
    const SETTLE: u32 = 60;
    let seconds = if traced.0 { 6.0 } else { 2.0 };
    if !ready {
        *frames = 0;
        *settled = 0.0;
        return;
    }
    *settled += time.delta_secs();
    if *frames < SETTLE || *settled < seconds {
        // The last half of the settling frames, timed.
        if *frames > SETTLE / 2 {
            timed.0 += time.delta_secs();
            timed.1 += 1;
        }
        return;
    }
    commands.spawn(Screenshot::image(picture.image.clone())).observe(save_to_disk(shot.file.clone()));
    let ms = 1000.0 * timed.0 / timed.1.max(1) as f32;
    info!(file = %shot.file.display(), tiles = store.drawn, frame_ms = ms, "paris: shot");
    *taken = Some(*frames);
}

/// Filming: every third picture saved while the walker walks; done after
/// the film's seconds of walking. Then how smooth the walk was is told: the
/// time from each frame to the next as a clock has it (the walk's own time
/// stops at a quarter of a second a frame: a picture held for seconds was
/// told as one of 250 ms), and how long after the eyes entered each cube
/// its light showed.
#[allow(clippy::too_many_arguments)]
fn film(
    mut commands: Commands,
    options: Res<Options>,
    picture: Option<Res<Picture>>,
    me: Res<Me>,
    store: Res<Store>,
    time: Res<Time>,
    mut last: Local<Option<std::time::Instant>>,
    mut walked: Local<f32>,
    mut frame: Local<u32>,
    mut times: Local<Vec<f32>>,
    mut before: Local<Option<(usize, usize)>>,
    mut exit: MessageWriter<AppExit>,
) {
    let (Some(film), Some(picture)) = (&options.film, picture) else { return };
    if me.stride.forward == 0.0 {
        return;
    }
    // The cubes entered, and those shown, before the walk.
    let (entered, shown) = *before.get_or_insert((store.entered, store.shown_after.len()));
    *walked += time.delta_secs();
    *frame += 1;
    let now = std::time::Instant::now();
    if let Some(before) = last.replace(now) {
        let ms = 1000.0 * (now - before).as_secs_f32();
        times.push(ms);
        if ms > 100.0 {
            debug!(ms, "paris: a long frame");
        }
    }
    if *walked > film.seconds && !times.is_empty() {
        let wall: f32 = times.iter().sum();
        times.sort_by(f32::total_cmp);
        let at = |q: f32| times[((times.len() - 1) as f32 * q) as usize];
        let shown: Vec<u32> = store.shown_after.iter().skip(shown).map(|ms| ms.round() as u32).collect();
        info!(
            frames = *frame,
            frame_ms = wall / times.len() as f32,
            median_ms = at(0.5),
            p95_ms = at(0.95),
            max_ms = at(1.0),
            over_50_ms = times.iter().filter(|&&t| t > 50.0).count(),
            over_250_ms = times.iter().filter(|&&t| t > 250.0).count(),
            wall_s = wall / 1000.0,
            cubes_entered = store.entered - entered,
            cubes_shown = shown.len(),
            shown_after_ms = ?shown,
            tiles = store.received,
            megabytes = store.bytes as f64 / 1e6,
            "paris: filmed"
        );
        exit.write(AppExit::Success);
        return;
    }
    // OSAGE_FILM_EVERY=1 saves every picture: a fault of one frame is seen.
    let every = std::env::var("OSAGE_FILM_EVERY").ok().and_then(|n| n.parse::<u32>().ok()).unwrap_or(3).max(1);
    if (*frame).is_multiple_of(every) {
        let _ = std::fs::create_dir_all(&film.folder);
        let file = film.folder.join(format!("{:05}.png", *frame / every));
        debug!(picture = *frame / every, feet = ?me.feet, light = ?store.block, "paris: filming");
        commands.spawn(Screenshot::image(picture.image.clone())).observe(save_to_disk(file));
    }
}
