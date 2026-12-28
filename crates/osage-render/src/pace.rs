// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! R11 — holding a frame rate. A tier is chosen for a class of hardware,
//! but one machine of the class is slower than another, and the same
//! machine slower on a busy part of the world. Given the frame rate the
//! person wants ([`FrameTarget`]), this module climbs down a ladder of
//! cheaper pictures until frames come at that rate, and back up when there
//! is room:
//!
//! 1. fewer pixels (down to 80 % in each direction);
//! 2. the costly screen effects off (ambient occlusion, contact shadows,
//!    motion blur, bloom);
//! 3. fewer pixels again (70 %), then the sun's shadows off;
//! 4. the light from the sky (an environment map) traded for a constant
//!    light of its colour;
//! 5. the computed atmosphere traded for a sky of one colour and a haze;
//! 6. the detail textures of materials (normal, roughness, occlusion and
//!    depth maps) left out, their base colour kept;
//! 7. fewer pixels still, down to a third.
//!
//! The rate is read as the median of the last frames, so that a single
//! slow frame (a shader compiled, a texture uploaded) moves nothing.
//! For repeated misses alone we test cheaper pictures and undo changes
//! that do not help within two steps. Going
//! up is a trial: with vertical sync, a frame rate held at the screen's
//! cannot say how much room is left, so a rung up is tried, and when frames
//! then come too slowly it is undone and the next trial waits twice as long.
//!
//! The rate wanted is the application's (its person's) choice; without one
//! nothing changes, as in the bench.

use std::collections::{BTreeMap, VecDeque};

use bevy::{
    light::{AtmosphereEnvironmentMapLight, EnvironmentMapLight, light_consts::lux},
    pbr::{
        AtmosphereSettings, ContactShadows, DistanceFog, ExtendedMaterial, FogFalloff, MaterialExtension,
        ScreenSpaceAmbientOcclusion,
    },
    post_process::{bloom::Bloom, motion_blur::MotionBlur},
    prelude::*,
    window::{Monitor, PrimaryMonitor},
};

use crate::{OsageCamera, Sun, ground::GroundMaterial, panorama::Prepared, sky, sky_light};
use osage_props::LeafMaterial;

/// Frames a second wanted; `None` keeps the tier's picture whatever the rate.
#[derive(Resource, Clone, Copy, Debug, Default, PartialEq)]
pub struct FrameTarget(pub Option<f32>);

/// One step of the ladder: how much the picture gives up.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rung {
    /// Share of the tier's picture size drawn, in each direction.
    pub scale: f32,
    /// The costly screen effects are on.
    pub effects: bool,
    /// The sun casts shadows.
    pub shadows: bool,
    /// The sky lights the scene through an environment map.
    pub sky_light: bool,
    /// The atmosphere is computed.
    pub atmosphere: bool,
    /// Materials keep their detail textures.
    pub textures: bool,
}

/// A rung that has given up the first `given` of: effects, shadows, sky
/// light, atmosphere, textures.
const fn rung(scale: f32, given: u8) -> Rung {
    Rung {
        scale,
        effects: given < 1,
        shadows: given < 2,
        sky_light: given < 3,
        atmosphere: given < 4,
        textures: given < 5,
    }
}

/// From the tier's own picture down to the cheapest one.
pub const LADDER: [Rung; 12] = [
    rung(1.0, 0),
    rung(0.9, 0),
    rung(0.8, 0),
    rung(0.8, 1),
    rung(0.7, 1),
    rung(0.7, 2),
    rung(0.7, 3),
    rung(0.7, 4),
    rung(0.7, 5),
    rung(0.55, 5),
    rung(0.45, 5),
    rung(0.33, 5),
];

/// Where the picture is on the ladder, and the rate it gets: for the
/// application to show.
#[derive(Resource, Clone, Copy, Debug, PartialEq)]
pub struct Pace {
    /// Index in [`LADDER`].
    pub rung: usize,
    /// Frames a second lately (median).
    pub fps: f32,
    /// Frames a second aimed at: the target, never above the screen's rate.
    pub aim: Option<f32>,
}

impl Default for Pace {
    fn default() -> Self {
        Self { rung: 0, fps: 0.0, aim: None }
    }
}

impl Pace {
    pub fn rung(&self) -> Rung {
        LADDER[self.rung]
    }
}

/// Frames looked at.
const WINDOW: usize = 30;
/// A single long gap is a suspension, not evidence of spare rendering time.
const PAUSE: f32 = 1.0;
/// Count recurring spikes separately from the median.
const MISS: f32 = 1.5;
/// Seconds after a change (or the start) before judging again: the picture
/// is resized, and pipelines may compile.
const SETTLE: f32 = 1.5;
/// Seconds at the rate wanted before a first trial up.
const FIRST_TRIAL: f32 = 4.0;
/// The longest wait between trials, seconds.
const LONGEST_TRIAL: f32 = 64.0;
/// A trial up that fails within this many seconds is undone.
const TRIAL: f32 = 3.0;
/// Below this share of the aim, a rung down; under `FAR`, two.
const SLOW: f32 = 0.92;
const FAR: f32 = 0.6;
/// At or above this share of the aim, there may be room.
const ROOM: f32 = 0.97;

/// One bit per frame, newest first. Rolling groups keep a burst from
/// disappearing at the boundary between two fixed buckets.
#[derive(Debug, Clone, Default)]
struct MissHistory {
    bits: u128,
    samples: usize,
}

impl MissHistory {
    fn push(&mut self, missed: bool) {
        self.bits = ((self.bits << 1) | u128::from(missed)) & ((1 << (4 * WINDOW)) - 1);
        self.samples = (self.samples + 1).min(4 * WINDOW);
    }

    fn count(&self, offset: usize) -> u32 {
        ((self.bits >> offset) & ((1 << WINDOW) - 1)).count_ones()
    }

    /// Once full this includes every starting phase for periods up to
    /// 61 frames. Only used when deciding whether to keep a change.
    fn worst_pair(&self) -> u32 {
        let span = 2 * WINDOW;
        (0..=self.samples.saturating_sub(span))
            .map(|offset| ((self.bits >> offset) & ((1 << span) - 1)).count_ones())
            .max()
            .unwrap_or_default()
    }

    fn dense(&self) -> bool {
        // Two misses put the nearest-rank p95 of 30 over budget,
        // seven do so in 120.
        self.count(0) >= 2 && self.bits.count_ones() >= 7
    }

    fn recurring(&self) -> bool {
        // Leave a whole window between the two witnesses so that one
        // short burst cannot count twice.
        self.samples >= 3 * WINDOW && self.dense() && (self.count(2 * WINDOW) >= 2 || self.count(3 * WINDOW) >= 2)
    }
}

#[derive(Debug, Clone, Copy)]
struct QualityProbe {
    start: usize,
    misses: u32,
}

/// The decisions, apart from Bevy: frame times in, rungs out.
#[derive(Debug, Clone)]
pub struct Governor {
    frames: VecDeque<f32>,
    rung: usize,
    /// Target that the current history was measured against.
    aim: Option<f32>,
    misses: MissHistory,
    probe: Option<QualityProbe>,
    /// Delay further tail-only cuts when cheaper pictures have not helped.
    cooldown: f32,
    /// Seconds of sustained headroom since the last change.
    room: f32,
    /// Seconds since the last change.
    still: f32,
    /// Seconds to wait at the aim before trying a rung up.
    wait: f32,
    /// Worst miss count before the current trial up, if any.
    trial: Option<u32>,
}

impl Default for Governor {
    fn default() -> Self {
        Self {
            frames: VecDeque::with_capacity(WINDOW),
            rung: 0,
            aim: None,
            misses: MissHistory::default(),
            probe: None,
            cooldown: 0.0,
            room: 0.0,
            still: 0.0,
            wait: FIRST_TRIAL,
            trial: None,
        }
    }
}

impl Governor {
    pub fn rung(&self) -> usize {
        self.rung
    }

    /// Frames a second lately: the median of the last frames.
    pub fn fps(&self) -> f32 {
        if self.frames.is_empty() {
            return 0.0;
        }
        let mut buffer = [0.0; WINDOW];
        let sorted = &mut buffer[..self.frames.len()];
        for (slot, &seconds) in sorted.iter_mut().zip(&self.frames) {
            *slot = seconds;
        }
        sorted.sort_unstable_by(f32::total_cmp);
        let median = sorted[sorted.len() / 2];
        if median > 0.0 { 1.0 / median } else { 0.0 }
    }

    fn record(&mut self, seconds: f32) {
        if self.frames.len() == WINDOW {
            self.frames.pop_front();
        }
        self.frames.push_back(seconds);
    }

    /// Keep confirmed quality and the retry delay. A provisional cut
    /// must not become permanent just because the measurement stopped.
    /// Call on explicit suspension. A gap of at least one second does this automatically.
    pub fn suspend(&mut self) {
        if let Some(probe) = self.probe.take()
            && (self.misses.samples < 4 * WINDOW || 4 * self.misses.worst_pair() > 3 * probe.misses)
        {
            self.rung = probe.start;
        }
        self.trial = None;
        self.cooldown = 0.0;
        self.clear_samples();
    }

    fn clear_samples(&mut self) {
        self.still = 0.0;
        self.room = 0.0;
        self.misses = MissHistory::default();
        self.frames.clear();
    }

    /// One frame of `seconds`, aiming at `aim` frames a second. Invalid samples are ignored.
    pub fn frame(&mut self, seconds: f32, aim: f32) -> usize {
        if !aim.is_finite() || aim <= 0.0 || !seconds.is_finite() || seconds <= 0.0 {
            return self.rung;
        }
        if self.aim != Some(aim) {
            self.suspend();
            self.aim = Some(aim);
            self.wait = FIRST_TRIAL;
        }
        if seconds >= PAUSE {
            self.suspend();
            return self.rung;
        }
        self.record(seconds);
        self.still += seconds;
        self.cooldown = (self.cooldown - seconds).max(0.0);
        self.misses.push(seconds * aim > MISS);
        let fps = self.fps();
        let last = LADDER.len() - 1;
        let can_probe = self.cooldown == 0.0 && (self.rung < last || self.probe.is_some());
        if fps >= aim * ROOM && (!can_probe || !self.misses.dense()) {
            self.room += seconds;
        } else {
            self.room = 0.0;
        }
        if self.still < SETTLE || self.frames.len() < WINDOW {
            return self.rung;
        }
        let slow = fps < aim * SLOW;
        let recurring = self.misses.recurring();
        // Two accepted increases must not undo a useful two-step cut:
        // (8/7) squared is below 4/3 (D-1117).
        let worse = self.trial.is_some_and(|before| recurring && 8 * before <= 7 * self.misses.worst_pair());
        if slow || worse {
            self.probe = None;
            if slow {
                self.cooldown = 0.0;
            }
            // Return to the last working rung even across a half-rate
            // cliff. Overshooting would reset the backoff on the way up.
            let steps = if self.trial.take().is_some() {
                self.wait = (self.wait * 2.0).min(LONGEST_TRIAL);
                1
            } else if fps < aim * FAR {
                2
            } else {
                1
            };
            if self.rung < last {
                self.change((self.rung + steps).min(last));
            }
        } else if self.trial.is_some() {
            if self.still > TRIAL && self.misses.samples >= 4 * WINDOW {
                // Give slower displays enough frames to judge the tail, too.
                self.trial = None;
                self.wait = FIRST_TRIAL;
            }
        } else if recurring && can_probe {
            self.test_cheaper(last);
        } else if self.rung > 0 && self.room >= self.wait {
            self.probe = None;
            self.trial = Some(self.misses.worst_pair());
            self.change(self.rung - 1);
        }
        self.rung
    }

    fn test_cheaper(&mut self, last: usize) {
        // Compare equal spans at the old and new settings. Two steps
        // let a synced display cross a refresh boundary on the second.
        if self.probe.is_some() && self.misses.samples < 4 * WINDOW {
            return;
        }
        let misses = self.misses.worst_pair();
        if let Some(probe) = self.probe {
            if 4 * misses <= 3 * probe.misses {
                self.probe = None;
            } else if self.rung >= probe.start + 2 || self.rung == last {
                self.probe = None;
                self.cooldown = LONGEST_TRIAL;
                self.change(probe.start);
                return;
            }
        }
        if self.rung < last {
            self.probe.get_or_insert(QualityProbe { start: self.rung, misses });
            self.change(self.rung + 1);
        }
    }

    fn change(&mut self, rung: usize) {
        self.rung = rung;
        self.clear_samples();
    }
}

pub struct PacePlugin;

impl Plugin for PacePlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<FrameTarget>()
            .init_resource::<Pace>()
            .init_resource::<Driver>()
            .add_observer(discard_fog)
            .add_observer(discard_light)
            .add_systems(
                Last,
                (
                    govern,
                    effects,
                    sky_light,
                    atmosphere.pipe(sunlight),
                    textures::<StandardMaterial>,
                    textures::<GroundMaterial>.run_if(resource_exists::<Assets<GroundMaterial>>),
                    textures::<LeafMaterial>.run_if(resource_exists::<Assets<LeafMaterial>>),
                )
                    .chain(),
            )
            // Before the frame's shadow cascades and what each sees are
            // worked out (`PostUpdate`): a sun whose shadows come back in
            // `Last` would reach the renderer with cascades but nothing
            // seen in them, which Bevy does not survive.
            .add_systems(Update, (shadows.after(crate::shadows::sun), restore_sky.before(sky_light::light)));
    }
}

#[derive(Resource, Default)]
struct Driver(Governor);

/// The screen's refresh rate, frames a second, when it is known: the
/// primary screen's, or (where the system names none, as Wayland) the
/// fastest screen's.
fn refresh(monitors: &Query<(&Monitor, Has<PrimaryMonitor>)>) -> Option<f32> {
    let hz = |m: &Monitor| m.refresh_rate_millihertz.map(|mhz| mhz as f32 / 1000.0).filter(|hz| *hz > 1.0);
    let primary = monitors.iter().filter(|(_, primary)| *primary).find_map(|(m, _)| hz(m));
    primary.or_else(|| monitors.iter().filter_map(|(m, _)| hz(m)).reduce(f32::max))
}

fn govern(
    time: Res<Time<Real>>,
    target: Res<FrameTarget>,
    monitors: Query<(&Monitor, Has<PrimaryMonitor>)>,
    mut driver: ResMut<Driver>,
    mut pace: ResMut<Pace>,
) {
    let seconds = time.delta_secs();
    if !seconds.is_finite() || seconds <= 0.0 || target.0.is_some_and(|fps| !fps.is_finite() || fps <= 0.0) {
        return;
    }
    // Never more than the screen shows: with vertical sync, more cannot come.
    let aim = target.0.map(|fps| refresh(&monitors).map_or(fps, |hz| fps.min(hz)));
    let before = pace.fps;
    let rung = match aim {
        Some(aim) => driver.0.frame(seconds, aim),
        None => {
            if driver.0.aim.is_some() {
                driver.0 = Governor::default();
            }
            if seconds >= PAUSE {
                driver.0.suspend();
            } else {
                driver.0.record(seconds);
            }
            0
        }
    };
    let next = Pace { rung, fps: if rung == pace.rung { driver.0.fps() } else { before }, aim };
    if *pace != next {
        if pace.rung != next.rung {
            let rung = LADDER[next.rung];
            let on = |on: bool| if on { "on" } else { "off" };
            info!(
                "pace: {:.0} fps for {:.0} wanted: rung {} ({:.0} % size, effects {}, shadows {}, \
                 sky light {}, atmosphere {}, textures {})",
                next.fps,
                aim.unwrap_or(0.0),
                next.rung,
                rung.scale * 100.0,
                on(rung.effects),
                on(rung.shadows),
                on(rung.sky_light),
                on(rung.atmosphere),
                on(rung.textures),
            );
        }
        *pace = next;
    }
}

/// What a camera gave up while the effects are off, to give back.
#[derive(Component)]
struct Stash {
    occlusion: Option<ScreenSpaceAmbientOcclusion>,
    contact: Option<ContactShadows>,
    blur: Option<MotionBlur>,
    bloom: Option<Bloom>,
}

type WithEffect = Or<(With<ScreenSpaceAmbientOcclusion>, With<ContactShadows>, With<MotionBlur>, With<Bloom>)>;

fn effects(
    mut commands: Commands,
    pace: Res<Pace>,
    active: Query<Entity, (With<OsageCamera>, WithEffect)>,
    saved: Query<(Entity, Has<OsageCamera>), With<Stash>>,
) {
    let on = pace.rung().effects;
    // A camera spawned after Update can receive its effects a frame later.
    // Another queued command may also despawn it before these run.
    if !on {
        for entity in &active {
            commands.entity(entity).queue_silenced(hold_effects);
        }
    }
    for (entity, managed) in &saved {
        if on || !managed {
            commands.entity(entity).queue_silenced(restore_effects);
        }
    }
}

fn hold_effects(mut camera: EntityWorldMut) {
    if !camera.contains::<OsageCamera>() {
        return;
    }
    // Read at application time so earlier queued replacements win.
    // Keep the other saved settings when only one effect changes.
    let old = camera.get::<Stash>();
    let stash = Stash {
        occlusion: camera.get().or_else(|| old?.occlusion.as_ref()).cloned(),
        contact: camera.get().copied().or_else(|| old?.contact),
        blur: camera.get().or_else(|| old?.blur.as_ref()).cloned(),
        bloom: camera.get().or_else(|| old?.bloom.as_ref()).cloned(),
    };
    if stash.occlusion.is_some() || stash.contact.is_some() || stash.blur.is_some() || stash.bloom.is_some() {
        camera.remove::<(ScreenSpaceAmbientOcclusion, ContactShadows, MotionBlur, Bloom)>().insert(stash);
    }
}

fn restore_effects(mut camera: EntityWorldMut) {
    let Some(stash) = camera.take::<Stash>() else { return };
    // The owner may already have supplied new settings on this frame.
    if let Some(c) = stash.occlusion {
        camera.insert_if_new(c);
    }
    if let Some(c) = stash.contact {
        camera.insert_if_new(c);
    }
    if let Some(c) = stash.blur {
        camera.insert_if_new(c);
    }
    if let Some(c) = stash.bloom {
        camera.insert_if_new(c);
    }
}

/// A sun whose shadows were turned off here, to turn back on.
#[derive(Component)]
pub(crate) struct Unshadowed;

/// A replacement on the same entity owns both its shadow switch and its intensity.
fn discard_light(discard: On<Discard<DirectionalLight>>, mut commands: Commands) {
    commands.entity(discard.entity).try_remove::<(Unshadowed, AboveAir)>();
}

type ShadowLight<'a> = (Entity, &'a mut DirectionalLight, Has<Sun>, Has<Unshadowed>);
type CurrentOrUnshadowedSun = Or<(With<Sun>, With<Unshadowed>)>;

fn shadows(mut commands: Commands, pace: Res<Pace>, mut lights: Query<ShadowLight, CurrentOrUnshadowedSun>) {
    for (entity, mut light, sun, saved) in &mut lights {
        if sun && !pace.rung().shadows {
            if light.shadow_maps_enabled {
                commands.entity(entity).queue_silenced(hold_shadows);
            }
        } else if saved {
            light.shadow_maps_enabled = true;
            commands.entity(entity).try_remove::<Unshadowed>();
        }
    }
}

/// A pending replacement can arrive before this command. Save its switch only
/// if this is still a managed light with active maps.
fn hold_shadows(mut entity: EntityWorldMut) {
    if entity.contains::<Sun>()
        && let Some(mut light) = entity.get_mut::<DirectionalLight>()
        && light.shadow_maps_enabled
    {
        light.shadow_maps_enabled = false;
        entity.insert_if_new(Unshadowed);
    }
}

/// What a camera gave up while the sky does not light the scene.
#[derive(Component)]
enum SkyStash {
    Map(EnvironmentMapLight),
    Atmosphere(AtmosphereEnvironmentMapLight),
}

/// The constant light that stood before the sky's was traded for one.
#[derive(Resource)]
struct AmbientStash {
    before: Option<GlobalAmbientLight>,
    substitute: GlobalAmbientLight,
}

impl AmbientStash {
    fn owns(&self, current: Option<&GlobalAmbientLight>) -> bool {
        current.is_some_and(|light| {
            light.brightness == self.substitute.brightness
                && light.color == self.substitute.color
                && light.affects_lightmapped_meshes == self.substitute.affects_lightmapped_meshes
        })
    }

    fn restore(&self, commands: &mut Commands, current: Option<&GlobalAmbientLight>) {
        if self.owns(current) {
            match &self.before {
                Some(before) => commands.insert_resource(before.clone()),
                None => commands.remove_resource::<GlobalAmbientLight>(),
            }
        }
        commands.remove_resource::<AmbientStash>();
    }
}

/// Keep the fallback until Update. The producer can then refresh an
/// outdated map before asset events and extraction, even on the first frame back.
fn restore_sky(
    mut commands: Commands,
    pace: Res<Pace>,
    ambient: Option<Res<GlobalAmbientLight>>,
    stashed: Option<Res<AmbientStash>>,
    cameras: Query<(Entity, Has<OsageCamera>), With<SkyStash>>,
) {
    let on = pace.rung().sky_light;
    for (entity, managed) in &cameras {
        if on || !managed {
            commands.entity(entity).queue_silenced(|mut camera: EntityWorldMut| {
                let Some(stash) = camera.take::<SkyStash>() else { return };
                if camera.contains::<EnvironmentMapLight>() || camera.contains::<AtmosphereEnvironmentMapLight>() {
                    return;
                }
                match stash {
                    SkyStash::Map(map) => camera.insert(map),
                    SkyStash::Atmosphere(atmosphere) => camera.insert(atmosphere),
                };
            });
        }
    }
    if on && let Some(before) = stashed {
        before.restore(&mut commands, ambient.as_deref());
    }
}

#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn sky_light(
    mut commands: Commands,
    pace: Res<Pace>,
    tier: Option<Res<crate::Tier>>,
    automatic: Option<Res<sky_light::AutomaticSkyLight>>,
    ambient: Option<Res<GlobalAmbientLight>>,
    stashed: Option<Res<AmbientStash>>,
    panorama: Option<Res<Prepared>>,
    cameras: Query<
        (Entity, Option<&EnvironmentMapLight>, Option<&AtmosphereEnvironmentMapLight>, Has<SkyStash>),
        With<OsageCamera>,
    >,
) {
    if pace.rung().sky_light && stashed.is_none() {
        return;
    }
    let mut traded = false;
    for (entity, map, atmosphere, held) in &cameras {
        traded |= held || automatic.is_some();
        // The atmosphere owns its generated map. Save the producer when both
        // are present. A newly supplied light supersedes any saved one.
        let stash = match (atmosphere, map) {
            (Some(source), _) => SkyStash::Atmosphere(source.clone()),
            (None, Some(map)) => SkyStash::Map(map.clone()),
            (None, None) => continue,
        };
        commands.entity(entity).remove::<(EnvironmentMapLight, AtmosphereEnvironmentMapLight)>().insert(stash);
        traded = true;
    }
    // At T1 and T2 the panorama already supplies the constant light.
    // Restoring an old copy would undo a change of photograph.
    if panorama.is_some() && tier.is_some_and(|t| *t < crate::Tier::T3) {
        return;
    }
    match (traded, stashed) {
        (true, None) => {
            let substitute = panorama.map_or_else(sky_light::constant_ambient, |p| p.ambient.clone());
            commands.insert_resource(substitute.clone());
            commands.insert_resource(AmbientStash { before: ambient.as_deref().cloned(), substitute });
        }
        (true, Some(saved)) => {
            if let Some(sky) = panorama.filter(|p| p.is_changed())
                && saved.owns(ambient.as_deref())
            {
                commands.insert_resource(sky.ambient.clone());
                commands
                    .insert_resource(AmbientStash { before: saved.before.clone(), substitute: sky.ambient.clone() });
            }
        }
        (false, Some(before)) => before.restore(&mut commands, ambient.as_deref()),
        (false, None) => {}
    }
}

/// What a camera gave up while the atmosphere is not computed.
#[derive(Component)]
struct AirStash {
    settings: AtmosphereSettings,
    temporary_fog: bool,
}

/// Replacing the temporary haze gives ownership to the scene. Weather
/// can still tint the existing haze in place without keeping it forever.
fn discard_fog(discard: On<Discard<DistanceFog>>, mut held: Query<&mut AirStash>) {
    if let Ok(mut stash) = held.get_mut(discard.entity) {
        stash.temporary_fog = false;
    }
}

fn hold_air(mut camera: EntityWorldMut) {
    if !camera.contains::<OsageCamera>() {
        return;
    }
    let Some(settings) = camera.take::<AtmosphereSettings>() else { return };
    if let Some(mut stash) = camera.get_mut::<AirStash>() {
        stash.settings = settings;
        return;
    }
    let temporary_fog = !camera.contains::<DistanceFog>();
    if temporary_fog {
        camera.insert(DistanceFog {
            color: sky::SKY_BLUE,
            falloff: FogFalloff::from_visibility_colors(sky::VISIBILITY, sky::SKY_BLUE, sky::SKY_BLUE),
            ..default()
        });
    }
    camera.insert(AirStash { settings, temporary_fog });
}

fn restore_air(mut camera: EntityWorldMut) {
    let Some(stash) = camera.take::<AirStash>() else { return };
    if stash.temporary_fog {
        camera.remove::<DistanceFog>();
    }
    camera.insert_if_new(stash.settings);
}

/// The colour behind everything before trading the atmosphere.
#[derive(Resource)]
struct ClearStash(Option<ClearColor>);

#[allow(clippy::type_complexity)]
fn atmosphere(
    mut commands: Commands,
    pace: Res<Pace>,
    clear: Option<Res<ClearColor>>,
    stashed: Option<Res<ClearStash>>,
    cameras: Query<
        (Entity, Has<OsageCamera>, Has<AtmosphereSettings>, Has<AirStash>),
        Or<(With<OsageCamera>, With<AirStash>)>,
    >,
) -> bool {
    let mut suspended = false;
    for (entity, managed, active, held) in &cameras {
        if managed && !pace.rung().atmosphere {
            suspended |= active || held;
            if active {
                commands.entity(entity).queue_silenced(hold_air);
            }
        } else if held {
            commands.entity(entity).queue_silenced(restore_air);
        }
    }
    if suspended && stashed.is_none() {
        commands.insert_resource(ClearStash(clear.map(|c| c.clone())));
        commands.insert_resource(ClearColor(sky::SKY_BLUE));
    } else if !suspended && let Some(stashed) = stashed {
        if clear.is_some_and(|c| c.0 == sky::SKY_BLUE) {
            match &stashed.0 {
                Some(clear) => commands.insert_resource(clear.clone()),
                None => commands.remove_resource::<ClearColor>(),
            }
        }
        commands.remove_resource::<ClearStash>();
    }
    suspended
}

/// Illuminance before the air took its share, only on lights we dimmed.
#[derive(Component)]
struct AboveAir(f32);

type Sunlight<'a> = (Entity, Option<&'a mut DirectionalLight>, Has<Sun>, Option<&'a AboveAir>);
type CurrentOrDimmedSun = Or<(With<Sun>, With<AboveAir>)>;

fn sunlight(In(suspended): In<bool>, mut commands: Commands, mut lights: Query<Sunlight, CurrentOrDimmedSun>) {
    for (entity, light, sun, saved) in &mut lights {
        let Some(mut light) = light else {
            if saved.is_some() {
                commands.entity(entity).try_remove::<AboveAir>();
            }
            continue;
        };
        // A new sun can arrive after the atmosphere was traded away.
        // A dimmer setting supplied meanwhile supersedes the saved one.
        let dim = sun && suspended;
        if dim && light.illuminance > lux::DIRECT_SUNLIGHT {
            commands.entity(entity).try_insert(AboveAir(light.illuminance));
            light.illuminance = lux::DIRECT_SUNLIGHT;
        } else if let Some(saved) = saved {
            if light.illuminance == lux::DIRECT_SUNLIGHT {
                if dim {
                    continue;
                }
                light.illuminance = saved.0;
            }
            commands.entity(entity).try_remove::<AboveAir>();
        }
    }
}

/// Extensions keep their own colour inputs when detail is reduced.
trait Detailed: Asset {
    fn standard(&self) -> &StandardMaterial;
    fn standard_mut(&mut self) -> &mut StandardMaterial;
}

impl Detailed for StandardMaterial {
    fn standard(&self) -> &StandardMaterial {
        self
    }

    fn standard_mut(&mut self) -> &mut StandardMaterial {
        self
    }
}

impl<E: MaterialExtension> Detailed for ExtendedMaterial<StandardMaterial, E> {
    fn standard(&self) -> &StandardMaterial {
        &self.base
    }

    fn standard_mut(&mut self) -> &mut StandardMaterial {
        &mut self.base
    }
}

/// A material's detail textures, while they are left out.
#[derive(Default)]
struct Detail {
    normal: Option<Handle<Image>>,
    roughness: Option<Handle<Image>>,
    occlusion: Option<Handle<Image>>,
    depth: Option<Handle<Image>>,
}

impl Detail {
    fn present(material: &StandardMaterial) -> bool {
        material.normal_map_texture.is_some()
            || material.metallic_roughness_texture.is_some()
            || material.occlusion_texture.is_some()
            || material.depth_map.is_some()
    }

    /// Only a new texture supersedes a previously saved channel.
    fn hold(&mut self, material: &mut StandardMaterial) {
        self.normal = material.normal_map_texture.take().or(self.normal.take());
        self.roughness = material.metallic_roughness_texture.take().or(self.roughness.take());
        self.occlusion = material.occlusion_texture.take().or(self.occlusion.take());
        self.depth = material.depth_map.take().or(self.depth.take());
    }

    fn give_back(self, material: &mut StandardMaterial) {
        material.normal_map_texture = material.normal_map_texture.take().or(self.normal);
        material.metallic_roughness_texture = material.metallic_roughness_texture.take().or(self.roughness);
        material.occlusion_texture = material.occlusion_texture.take().or(self.occlusion);
        material.depth_map = material.depth_map.take().or(self.depth);
    }
}

type HeldDetails<M> = BTreeMap<AssetId<M>, Detail>;

fn textures<M: Detailed>(
    pace: Res<Pace>,
    mut materials: ResMut<Assets<M>>,
    mut events: MessageReader<AssetEvent<M>>,
    mut held: Local<Option<HeldDetails<M>>>,
) {
    let on = pace.rung().textures;
    let mut candidates = Vec::new();
    if let Some(saved) = held.as_mut() {
        // Events describe past edits. Forget removed assets before reading the
        // current value, even if an ID was reused during this very update.
        for event in events.read() {
            match *event {
                AssetEvent::Removed { id } | AssetEvent::Unused { id } => {
                    saved.remove(&id);
                }
                AssetEvent::Added { id } | AssetEvent::Modified { id } if !on => candidates.push(id),
                _ => {}
            }
        }
    } else {
        events.clear();
        if on {
            return;
        }
        // Assets::iter_mut marks even a plain material as modified.
        candidates.extend(materials.iter().filter_map(|(id, m)| Detail::present(m.standard()).then_some(id)));
    }
    if on {
        for (id, detail) in held.take().unwrap_or_default() {
            if let Some(mut material) = materials.get_mut(id) {
                detail.give_back(material.standard_mut());
            }
        }
        return;
    }
    let saved = held.get_or_insert_default();
    for id in candidates {
        // Our own writes also send Modified. Read before borrowing mutably.
        if let Some(mut material) = materials.get_mut(id)
            && Detail::present(material.standard())
        {
            saved.entry(id).or_default().hold(material.standard_mut());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    mod cameras;
    mod lighting;
    mod materials;

    /// Runs `seconds` of frames, each `frame` seconds long.
    fn run(governor: &mut Governor, seconds: f32, mut frame: impl FnMut(usize) -> f32, aim: f32) -> usize {
        let mut elapsed = 0.0;
        while elapsed < seconds {
            let length = frame(governor.rung());
            elapsed += length;
            governor.frame(length, aim);
        }
        governor.rung()
    }

    /// A machine whose frame time falls with each rung by a fifth.
    fn machine(full: f32) -> impl Fn(usize) -> f32 {
        move |rung| full * 0.8f32.powi(rung as i32)
    }

    #[test]
    fn a_fast_machine_keeps_the_full_picture() {
        let mut governor = Governor::default();
        assert_eq!(run(&mut governor, 30.0, |_| 1.0 / 144.0, 60.0), 0);
    }

    #[test]
    fn a_slow_machine_climbs_down_until_the_rate_is_reached() {
        let mut governor = Governor::default();
        let slow = machine(1.0 / 25.0);
        run(&mut governor, 30.0, &slow, 60.0);
        let rung = governor.rung();
        assert!(rung >= 3, "rung {rung}");
        assert!(1.0 / slow(rung) >= 60.0 * SLOW || rung == LADDER.len() - 1);
    }

    #[test]
    fn a_hitch_alone_changes_nothing() {
        let mut governor = Governor::default();
        let mut n = 0;
        let rung = run(
            &mut governor,
            20.0,
            |_| {
                n += 1;
                if n % 200 == 0 { 0.5 } else { 1.0 / 60.0 }
            },
            60.0,
        );
        assert_eq!(rung, 0);
    }

    #[test]
    fn recurring_misses_react_even_when_the_median_meets_the_target() {
        let mut governor = Governor::default();
        for i in 1..=90 {
            let frame = if i % 10 == 0 { 2.0 / 60.0 } else { 1.0 / 60.0 };
            assert_eq!(governor.frame(frame, 60.0), usize::from(i == 90));
        }
        // One isolated miss per window is below the tail threshold.
        let mut governor = Governor::default();
        for i in 1..=600 {
            let frame = if i % WINDOW == 0 { 2.0 / 60.0 } else { 1.0 / 60.0 };
            assert_eq!(governor.frame(frame, 60.0), 0);
        }
    }

    #[test]
    fn a_recurring_burst_is_detected_in_every_phase_and_only_helpful_cuts_stick() {
        for aim in [30.0, 60.0, 120.0] {
            for phase in 0..60 {
                for responsive in [false, true] {
                    let mut governor = Governor::default();
                    let mut first = None;
                    let mut late = 0;
                    for i in 0..600 {
                        let miss = (i + phase) % 60 < 14 && (!responsive || governor.rung() < 2);
                        late += usize::from(miss);
                        let rung = governor.frame(if miss { 2.0 / aim } else { 1.0 / aim }, aim);
                        if rung > 0 {
                            first.get_or_insert(i + 1);
                        }
                        assert!(rung <= 2, "{aim} Hz phase {phase}, frame {i}");
                    }
                    let bound = if aim > 60.0 { 180 } else { 120 };
                    assert!(first.is_some_and(|i| i <= bound), "{aim} Hz phase {phase}");
                    if responsive {
                        assert!(late < 100, "{aim} Hz phase {phase}, {late} late frames");
                    } else {
                        assert_eq!(governor.rung(), 0, "{aim} Hz phase {phase}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_phase_shift_cannot_masquerade_as_a_faster_picture() {
        for period in [19, 28, 40, 44, 52, 60, 67, 75, 90, 110, 120] {
            for phase in 0..period {
                let mut governor = Governor::default();
                for i in 0..900 {
                    let miss = (i + phase) % period < (period / 4).min(14);
                    let rung = governor.frame(if miss { 2.0 / 60.0 } else { 1.0 / 60.0 }, 60.0);
                    assert!(rung <= 2, "period {period}, phase {phase}, frame {i}");
                }
                assert_eq!(governor.rung(), 0, "period {period}, phase {phase}");
            }
        }
    }

    #[test]
    fn partial_relief_can_justify_another_step() {
        let mut governor = Governor::default();
        let mut best = 0;
        for i in 0..600 {
            let late = match governor.rung() {
                0 | 1 => 14,
                2 => 8,
                _ => 0,
            };
            let dt = if i % 60 < late { 2.0 / 60.0 } else { 1.0 / 60.0 };
            best = best.max(governor.frame(dt, 60.0));
        }
        assert_eq!(best, 3);
    }

    #[test]
    fn interrupted_probes_cannot_ratchet_down_the_ladder() {
        let mut governor = Governor::default();
        for i in 0..15 {
            for frame in 1..=90 {
                governor.frame(if frame % 10 == 0 { 2.0 / 60.0 } else { 1.0 / 60.0 }, 60.0);
            }
            assert_eq!(governor.rung(), 1);
            if i % 2 == 0 {
                governor.frame(1.0, 60.0);
            } else {
                governor.frame(1.0 / 30.0, 30.0);
            }
            assert_eq!(governor.rung(), 0);
        }
        // A full history showing relief confirms the cheaper picture.
        for i in 1..=90 {
            governor.frame(if i % 10 == 0 { 2.0 / 60.0 } else { 1.0 / 60.0 }, 60.0);
        }
        run(&mut governor, 2.1, |_| 1.0 / 60.0, 60.0);
        governor.suspend();
        assert_eq!(governor.rung(), 1);
    }

    #[test]
    fn half_rate_trials_back_off_and_unrelated_misses_allow_recovery() {
        for aim in [30.0, 60.0, 120.0] {
            for (cliff, sparse) in [(true, false), (false, true), (false, false)] {
                let mut governor = Governor::default();
                let mut elapsed = 0.0;
                let mut i = 0;
                let mut changes = 0;
                while elapsed < 120.0 {
                    let old = governor.rung();
                    let miss =
                        if cliff { old < 2 } else { elapsed < 2.0 || if sparse { i % 120 < 2 } else { i % 60 < 14 } };
                    let dt = if miss { 2.0 / aim } else { 1.0 / aim };
                    let rung = governor.frame(dt, aim);
                    changes += usize::from(rung != old);
                    assert!(!cliff || rung <= 2);
                    elapsed += dt;
                    i += 1;
                }
                assert!(changes <= 12, "{aim} Hz, {changes} changes");
                assert_eq!(governor.rung(), if cliff { 2 } else { 0 });
            }
        }
    }

    #[test]
    fn one_split_burst_and_sparse_misses_do_not_start_a_probe() {
        for phase in 0..60 {
            for isolated in [false, true] {
                let mut governor = Governor::default();
                for i in 0..360 {
                    let miss =
                        if isolated { (100..114).contains(&(i + phase)) } else { matches!((i + phase) % 60, 0 | 28) };
                    assert_eq!(governor.frame(if miss { 2.0 / 60.0 } else { 1.0 / 60.0 }, 60.0), 0);
                }
            }
        }
    }

    #[test]
    fn an_unhelpful_probe_never_blocks_a_slow_median_or_crosses_a_pause() {
        let mut governor = Governor::default();
        for i in 0..400 {
            governor.frame(if i % 10 == 0 { 2.0 / 60.0 } else { 1.0 / 60.0 }, 60.0);
        }
        assert_eq!(governor.rung(), 0);
        assert!(governor.cooldown > 0.0);
        let mut paused = governor.clone();
        paused.suspend();
        assert_eq!(paused.cooldown, 0.0);
        assert_eq!(paused.misses.samples, 0);
        assert!(run(&mut governor, 2.0, |_| 1.0 / 30.0, 60.0) > 0);
    }

    #[test]
    fn bad_samples_and_suspension_cannot_raise_quality() {
        let mut governor = Governor::default();
        run(&mut governor, 1.6, |_| 1.0 / 30.0, 60.0);
        run(&mut governor, 2.0, |_| 1.0 / 60.0, 60.0);
        let rung = governor.rung();
        assert!(rung > 0);
        let fps = governor.fps();
        for invalid in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY, -0.5, 0.0] {
            assert_eq!(governor.frame(invalid, 60.0), rung);
            assert_eq!(governor.frame(1.0 / 60.0, invalid), rung);
            assert_eq!(governor.fps(), fps);
        }
        assert_eq!(governor.frame(10.0, 60.0), rung);
        assert_eq!(governor.fps(), 0.0);
        assert_eq!(run(&mut governor, 3.5, |_| 1.0 / 60.0, 60.0), rung);
        assert_eq!(run(&mut governor, 1.0, |_| 1.0 / 60.0, 60.0), rung - 1);
    }

    #[test]
    fn time_in_the_dead_band_is_not_spare_capacity() {
        let mut governor = Governor::default();
        run(&mut governor, 1.6, |_| 1.0 / 30.0, 60.0);
        let rung = governor.rung();
        assert_eq!(run(&mut governor, 8.0, |_| 1.0 / 57.0, 60.0), rung);
        assert_eq!(run(&mut governor, 1.0, |_| 1.0 / 60.0, 60.0), rung);
        // A changed target starts a fresh observation period.
        assert_eq!(run(&mut governor, 3.5, |_| 1.0 / 60.0, 30.0), rung);
        assert_eq!(run(&mut governor, 1.0, |_| 1.0 / 60.0, 30.0), rung - 1);
    }

    #[test]
    fn with_vertical_sync_it_tries_up_and_comes_back_without_hunting() {
        // Rung 2 and above make 60 (the screen's rate); rungs 0 and 1 make 45.
        let screen = |rung: usize| if rung >= 2 { 1.0 / 60.0 } else { 1.0 / 45.0 };
        let mut governor = Governor::default();
        run(&mut governor, 10.0, screen, 60.0);
        assert_eq!(governor.rung(), 2);
        // Over two minutes the failed trials space out: few changes.
        let mut changes = 0;
        let mut last = governor.rung();
        let mut elapsed = 0.0;
        while elapsed < 120.0 {
            let length = screen(governor.rung());
            elapsed += length;
            let rung = governor.frame(length, 60.0);
            if rung != last {
                changes += 1;
                last = rung;
            }
        }
        assert!(changes <= 12, "{changes} changes");
        assert!(governor.rung() >= 1);
    }

    #[test]
    fn the_ladder_only_gives_up_more_going_down() {
        for pair in LADDER.windows(2) {
            let (a, b) = (pair[0], pair[1]);
            assert!(b.scale <= a.scale);
            for (above, below) in [
                (a.effects, b.effects),
                (a.shadows, b.shadows),
                (a.sky_light, b.sky_light),
                (a.atmosphere, b.atmosphere),
                (a.textures, b.textures),
            ] {
                assert!(above || !below, "{a:?} then {b:?}");
            }
            assert_ne!(a, b);
        }
        // The light from the sky comes from the atmosphere: it goes first.
        assert!(LADDER.iter().all(|r| r.atmosphere || !r.sky_light));
    }

    #[test]
    fn detail_textures_come_back_as_they_were() {
        let normal = Handle::<Image>::default();
        let mut material = StandardMaterial { normal_map_texture: Some(normal.clone()), ..default() };
        let mut detail = Detail::default();
        assert!(Detail::present(&material));
        detail.hold(&mut material);
        assert!(material.normal_map_texture.is_none());
        detail.give_back(&mut material);
        assert_eq!(material.normal_map_texture, Some(normal));
        assert!(!Detail::present(&StandardMaterial::default()));
    }

    #[test]
    fn room_brings_the_picture_back() {
        let mut governor = Governor::default();
        run(&mut governor, 20.0, |_| 1.0 / 20.0, 60.0);
        assert!(governor.rung() > 3);
        assert_eq!(run(&mut governor, 120.0, |_| 1.0 / 200.0, 60.0), 0);
    }
}
