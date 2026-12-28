// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The walker, seen from its own eyes: the keys tell its stride, the mouse
//! where it looks, and its steps are taken here at once with the world's
//! own walk grid — the server, taking the same steps, only corrects it
//! when they part.

use std::sync::Arc;

use bevy::{
    input::mouse::AccumulatedMouseMotion,
    prelude::*,
    window::{CursorGrabMode, CursorOptions, PrimaryWindow},
};
use osage_render::OsageCamera;
use osage_world_paris::walk::{EYES, Stride, Walk};

use crate::{
    Options,
    light::WalkerId,
    street::{Piece, Placed},
};
use osage_world_paris::walk::camera::{Rig, near_plane};

/// The street's walk grid.
#[derive(Resource, Clone)]
pub struct Grid(pub Arc<Walk>);

/// The walker as this client sees it.
#[derive(Resource, Debug, Clone)]
pub struct Me {
    pub feet: Vec3,
    pub view: Option<Vec3>,
    pub network_input: Option<u64>,
    pub visual_offset: Vec3,
    /// Radians about y, 0 facing -z.
    pub heading: f32,
    /// Radians, up positive.
    pub pitch: f32,
    pub stride: Stride,
    /// How fast it went over the last frame, m/s, and where.
    pub speed: f32,
    pub velocity: Vec3,
}

impl Me {
    pub fn eyes(&self) -> Vec3 {
        self.view.unwrap_or(self.feet + Vec3::Y * EYES + self.visual_offset)
    }
}

pub struct WalkerPlugin;

/// The walker's own systems, a frame's: what reads where it is and how it
/// strides comes after them. (Before some of them, a film's count of its
/// pictures saw the walker standing — the keys read, the film's stride not
/// yet set — and left the picture out: films of 7 s walked 10, and told of
/// two frames in three.)
#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
pub struct Walking;

impl Plugin for WalkerPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(Startup, setup)
            .add_systems(Update, (grab, look, keys, film, step, follow).chain().in_set(Walking));
    }
}

fn setup(mut commands: Commands, grid: Res<Grid>, options: Res<Options>) {
    let me = match &options.shot {
        Some(shot) => Me {
            network_input: None,
            view: None,
            visual_offset: Vec3::ZERO,
            feet: shot.eyes - Vec3::Y * EYES,
            heading: shot.heading,
            pitch: 0.0,
            stride: Stride { heading: shot.heading, ..Stride::default() },
            speed: 0.0,
            velocity: Vec3::ZERO,
        },
        None => {
            let (feet, heading) = (options.at.map_or(grid.0.start, |eyes| eyes - Vec3::Y * EYES), options.heading);
            Me {
                feet,
                network_input: None,
                view: None,
                visual_offset: Vec3::ZERO,
                heading,
                pitch: 0.0,
                stride: Stride { heading, ..Stride::default() },
                speed: 0.0,
                velocity: Vec3::ZERO,
            }
        }
    };
    // osage-render draws the scene into its picture, shown in the window or
    // (a shot) taken from it.
    commands.spawn((
        Camera3d::default(),
        OsageCamera,
        Projection::Perspective(PerspectiveProjection {
            fov: options.fov.to_radians(),
            near: 0.05,
            far: 3000.0,
            ..default()
        }),
        Transform::from_translation(me.eyes()),
    ));
    commands.insert_resource(me);
}

/// A click takes the mouse; Escape lets it go.
fn grab(
    mouse: Res<ButtonInput<MouseButton>>,
    keys: Res<ButtonInput<KeyCode>>,
    mut cursors: Query<&mut CursorOptions, With<PrimaryWindow>>,
) {
    let Ok(mut cursor) = cursors.single_mut() else { return };
    if mouse.just_pressed(MouseButton::Left) {
        cursor.grab_mode = CursorGrabMode::Locked;
        cursor.visible = false;
    }
    if keys.just_pressed(KeyCode::Escape) {
        cursor.grab_mode = CursorGrabMode::None;
        cursor.visible = true;
    }
}

/// How fast the keys turn the eyes, radians a second.
const TURN: f32 = 1.6;

/// The eyes turned: by the mouse once it is taken, and by W A S D (physical
/// keys, so Z Q S D on a French keyboard are where they are).
fn look(
    time: Res<Time>,
    keys: Res<ButtonInput<KeyCode>>,
    motion: Res<AccumulatedMouseMotion>,
    cursors: Query<&CursorOptions, With<PrimaryWindow>>,
    mut me: ResMut<Me>,
) {
    let held = |key: KeyCode| f32::from(keys.pressed(key));
    let by_keys = Vec2::new(held(KeyCode::KeyD) - held(KeyCode::KeyA), held(KeyCode::KeyS) - held(KeyCode::KeyW));
    let mut turn = by_keys * TURN * time.delta_secs();
    if cursors.single().is_ok_and(|c| c.grab_mode != CursorGrabMode::None) {
        turn += motion.delta * 0.0025;
    }
    if turn != Vec2::ZERO {
        me.heading -= turn.x;
        me.pitch = (me.pitch - turn.y).clamp(-1.4, 1.4);
    }
}

/// The stride the arrows ask for.
fn keys(keys: Res<ButtonInput<KeyCode>>, mut me: ResMut<Me>) {
    let held = |key: KeyCode| f32::from(keys.pressed(key));
    let forward = held(KeyCode::ArrowUp) - held(KeyCode::ArrowDown);
    let right = held(KeyCode::ArrowRight) - held(KeyCode::ArrowLeft);
    let run = keys.pressed(KeyCode::ShiftLeft) || keys.pressed(KeyCode::ShiftRight);
    let heading = me.heading;
    me.stride = Stride { forward, right, heading, run };
}

/// Filming: straight ahead, a second after the street is there and the
/// light of the first block has come (what is loaded as the street appears
/// held the film's first pictures up to 0.8 s, which is not the walk's).
fn film(
    options: Res<Options>,
    placed: Option<Res<crate::street::Placed>>,
    store: Res<crate::light::Store>,
    clock: Res<Time<Real>>,
    mut ready_for: Local<f32>,
    mut me: ResMut<Me>,
) {
    if options.film.is_none() {
        return;
    }
    let ready = placed.is_some_and(|p| p.ready) && store.drawn > 0;
    *ready_for = if ready { *ready_for + clock.delta_secs() } else { 0.0 };
    me.heading = options.heading;
    let run = options.film.as_ref().is_some_and(|f| f.run);
    me.stride =
        Stride { forward: if *ready_for >= 1.0 { 1.0 } else { 0.0 }, right: 0.0, heading: options.heading, run };
}

/// The walker's own steps, taken here at once.
fn step(
    ride: Option<Res<crate::ride::Ride>>,
    time: Res<Time>,
    grid: Res<Grid>,
    options: Res<Options>,
    clock: Option<Res<crate::walk_clock::WalkClock>>,
    mut me: ResMut<Me>,
) {
    if options.shot.is_some() || ride.is_some() {
        return;
    }
    let dt = time.delta_secs().min(0.1);
    let from = me.feet;
    let stride = me.stride;
    let me = &mut *me;
    if let Some(sample) = clock.as_ref().and_then(|clock| clock.sample(stride)) {
        me.feet = sample.feet;
        me.visual_offset = sample.visual_offset;
        me.network_input = Some(sample.input);
        me.velocity = sample.velocity;
    } else {
        me.network_input = None;
        me.visual_offset = Vec3::ZERO;
        me.feet = grid.0.step(from, &stride, dt);
        me.velocity = if dt > 0.0 { (me.feet - from) / dt } else { Vec3::ZERO };
    }
    me.speed = me.velocity.length();
}

#[allow(clippy::too_many_arguments)]
fn follow(
    #[cfg(feature = "road-animation")] mut recovery: Option<ResMut<crate::net::recovery::Recovery>>,
    mut ride: Option<ResMut<crate::ride::Ride>>,
    mut me: ResMut<Me>,
    options: Res<Options>,
    time: Res<Time>,
    mut rig: Local<Rig>,
    mut actor: Local<Option<u64>>,
    owner: Res<WalkerId>,
    placed: Res<Placed>,
    pieces: Query<(&Piece, &Transform), Without<OsageCamera>>,
    meshes: Res<Assets<Mesh>>,
    mut cameras: Query<(&mut Transform, &mut Projection), With<OsageCamera>>,
) {
    let anchor = me.feet + Vec3::Y * EYES + me.visual_offset;
    let interactive = options.shot.is_none() && options.film.is_none();
    if *actor != owner.0 {
        *actor = owner.0;
        *rig = Rig::default();
    }
    let cast = |from, to| {
        pieces
            .iter()
            .filter_map(|(piece, transform)| piece.camera_hit(transform, &meshes, from, to))
            .min_by(|a, b| a.fraction.total_cmp(&b.fraction))
    };
    let view =
        ride.as_mut().filter(|_| placed.ready).and_then(|ride| ride.sample(options.follow, time.delta_secs(), cast));
    #[cfg(feature = "road-animation")]
    let recovery_view = recovery.as_mut().and_then(|camera| camera.sample(me.heading, time.delta_secs(), cast));
    #[cfg(not(feature = "road-animation"))]
    let recovery_view: Option<(Vec3, Quat)> = None;
    let (eyes, look) = if let Some(pose) = recovery_view {
        *rig = Rig::default();
        pose
    } else if let Some(view) = view {
        *rig = Rig::default();
        (view.eye, Transform::default().looking_to(view.direction, Vec3::Y).rotation)
    } else {
        let eyes = if interactive && placed.ready {
            rig.sample(anchor, me.heading, me.pitch, options.follow && ride.is_none(), time.delta_secs(), cast)
        } else {
            anchor
        };
        (eyes, Quat::from_euler(EulerRot::YXZ, me.heading, me.pitch, 0.))
    };
    me.view = Some(eyes);
    for (mut camera, mut projection) in &mut cameras {
        if interactive && let Projection::Perspective(lens) = &*projection {
            let near = near_plane(lens.fov, lens.aspect_ratio);
            if lens.near != near
                && let Projection::Perspective(lens) = &mut *projection
            {
                lens.near = near;
            }
        }
        // Written only when the eyes move: a camera marked as moved starts
        // the reference path tracer's average again every frame.
        if camera.translation != eyes || camera.rotation != look {
            camera.translation = eyes;
            camera.rotation = look;
        }
    }
}
