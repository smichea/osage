// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! R10 — post-processing and anti-aliasing. All tiers render in HDR, with
//! the exposure of a sunny day since the sun has its physical brightness
//! ([`crate::sky`]), and with the world's [`Look`]: its tonemapper, its
//! saturation, its exposure offset.
//!
//! - T1, T2: FXAA, which needs no depth prepass; T2 adds bloom.
//! - T3+: temporal anti-aliasing, bloom and motion blur; and the lens the
//!   world asks for in its look (vignette, colour fringes).
//!
//! Temporal anti-aliasing and ambient occlusion both need a depth prepass.
//! On the Intel Iris Xe reference (Mesa), the prepass and the main pass do
//! not always agree on a pixel's depth, which leaves speckles: one more
//! reason, with its cost, to keep T2 free of a prepass.

use bevy::{
    anti_alias::{fxaa::Fxaa, taa::TemporalAntiAliasing},
    camera::{CameraUpdateSystems, Exposure, Hdr, NormalizedRenderTarget, RenderTarget},
    ecs::entity::EntityHashMap,
    post_process::{
        bloom::Bloom,
        effect_stack::{ChromaticAberration, Vignette},
        motion_blur::MotionBlur,
    },
    prelude::*,
    render::view::{ColorGrading, ColorGradingGlobal},
    window::PrimaryWindow,
};

use crate::{Look, OsageCamera, Tier};

pub struct PostPlugin;

impl Plugin for PostPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(Update, (camera, regrade.run_if(resource_changed::<Look>), steady_blur))
            .add_systems(PostUpdate, temporal_history.after(CameraUpdateSystems))
            .add_observer(initial_blur);
    }
}

/// The pixel coordinates for which the previous temporal resolve was written.
#[derive(PartialEq)]
struct HistoryView {
    target: NormalizedRenderTarget,
    size: UVec2,
    viewport: URect,
}

impl HistoryView {
    fn active(camera: &Camera, target: &RenderTarget, primary: Option<Entity>) -> Option<Self> {
        let size = camera.physical_target_size()?;
        let viewport = camera.physical_viewport_rect()?;
        if !camera.is_active || size.min_element() == 0 || viewport.is_empty() {
            return None;
        }
        Some(Self { target: target.normalize(primary)?, size, viewport })
    }
}

/// Bevy can reuse old history textures on a quick return to a previous size.
/// Compare the resolved views after camera updates, so neither an effect-only
/// pace change nor a delayed image event interrupts accumulation.
fn temporal_history(
    primary: Query<Entity, With<PrimaryWindow>>,
    mut cameras: Query<(Entity, &Camera, &RenderTarget, &mut TemporalAntiAliasing), With<OsageCamera>>,
    mut previous: Local<EntityHashMap<HistoryView>>,
) {
    previous.retain(|&id, _| cameras.contains(id));
    let primary = primary.iter().next();
    for (id, camera, target, mut taa) in &mut cameras {
        let Some(view) = HistoryView::active(camera, target, primary) else {
            previous.remove(&id);
            continue;
        };
        if previous.get(&id) != Some(&view) {
            previous.insert(id, view);
            // Only Bevy clears the request. The world can signal a cut too.
            taa.reset = true;
        }
    }
}

/// How long the shutter is open, seconds: a camera's at speed, a 180°
/// shutter at 60 frames a second.
const EXPOSURE: f32 = 1.0 / 120.0;

fn shutter_angle(time: &Time) -> Option<f32> {
    let frame = time.delta_secs();
    (frame > 0.0).then(|| (EXPOSURE / frame).clamp(0.0, 0.5))
}

/// A new camera or an effect restored in Last can miss this frame's Update.
fn initial_blur(
    insert: On<Insert<MotionBlur>>,
    time: Option<Res<Time>>,
    mut cameras: Query<&mut MotionBlur, With<OsageCamera>>,
) {
    if let Some(angle) = time.as_deref().and_then(shutter_angle)
        && let Ok(mut blur) = cameras.get_mut(insert.entity)
        && blur.shutter_angle != angle
    {
        blur.shutter_angle = angle;
    }
}

/// Motion blur as a camera's: an exposure of the same length whatever the
/// frame rate. A fixed shutter angle (half a frame) blurred eight times as
/// much at 8 frames a second as at 60 (T3 on an integrated GPU, 2026-11-11).
fn steady_blur(time: Res<Time>, mut blurs: Query<&mut MotionBlur>) {
    let Some(angle) = shutter_angle(&time) else { return };
    for mut blur in &mut blurs {
        if blur.shutter_angle != angle {
            blur.shutter_angle = angle;
        }
    }
}

/// Another look (a world raced under another sky, exposed for its light):
/// cameras take its exposure and saturation.
fn regrade(look: Res<Look>, mut gradings: Query<&mut ColorGrading, With<OsageCamera>>) {
    for mut grading in &mut gradings {
        grading.global.exposure = look.exposure;
        grading.global.post_saturation = look.saturation;
    }
}

fn camera(mut commands: Commands, tier: Res<Tier>, look: Res<Look>, cameras: Query<Entity, Added<OsageCamera>>) {
    for camera in &cameras {
        let mut camera = commands.entity(camera);
        let grading = ColorGradingGlobal { exposure: look.exposure, post_saturation: look.saturation, ..default() };
        // A physical sun is about 100 000 lux: expose as a camera does in full sun.
        camera.insert((Hdr, look.tonemapping, Exposure::SUNLIGHT, Msaa::Off));
        camera.insert(ColorGrading { global: grading, ..default() });
        match *tier {
            Tier::T1 => {
                camera.insert(Fxaa::default());
            }
            Tier::T2 => {
                camera.insert((Fxaa::default(), Bloom::NATURAL));
            }
            Tier::T3 | Tier::T4 => {
                // Four samples each way: with one (Bevy's default), dithered,
                // a spinning wheel's blur showed the road through its tyre
                // like a wire mesh (2026-11-14).
                camera.insert((
                    TemporalAntiAliasing::default(),
                    Bloom::NATURAL,
                    MotionBlur { samples: 4, ..default() },
                ));
                if look.vignette > 0.0 {
                    camera.insert(Vignette { intensity: look.vignette, radius: 0.85, smoothness: 2.5, ..default() });
                }
                if look.fringe > 0.0 {
                    camera.insert(ChromaticAberration { intensity: look.fringe, ..default() });
                }
            }
        }
    }
}
