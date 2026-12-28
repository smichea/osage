// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Rolling, lateral scrub and discrete impact onsets on the solver clock.
use super::{RoadImpact, SUBSTEPS, Witness};
use crate::road_vehicle::{RoadSurface, VehicleState};
use osage_sound_voices::{
    Drive, Hit, Params, RATE, Voice,
    contact::{Impact, Matter},
    dsp::seed_for,
    road::Car,
};
use rapier3d::{
    math::{Pose, Rotation, Vector},
    prelude::RigidBody,
};
use serde::{Deserialize, Serialize};

/// One source per car. Keep it across 60 Hz ticks so the engine, tyre
/// noise and lateral scrub envelope all continue through a turn.
pub struct RoadCarVoice {
    car: Car,
    last_speed: Option<f32>,
}

pub const SAMPLES_PER_STEP: usize = RATE as usize / 60;

impl RoadCarVoice {
    pub fn new(seed: u32, surface: RoadSurface) -> Self {
        let params = Params::default().with("rolling_db", surface.rolling_db());
        Self { car: Car::new(seed, &params), last_speed: None }
    }

    /// Render once for each completed step, in chronological order.
    pub fn render_step(&mut self, state: &VehicleState, samples: &mut [f32; SAMPLES_PER_STEP]) {
        let speed = Vector::from_array(state.velocity_m_s).length();
        let accel = self.last_speed.replace(speed).map_or(0., |last| (speed - last) * 60.);
        self.car.set_wall_power_w(state.wall_power_w);
        self.car.set_lateral_power_w(state.lateral_power_w.iter().sum());
        self.car.render(&Drive { speed, accel, ..Drive::default() }, samples);
    }
}

pub(super) struct Motion {
    linear: Vector,
    angular: Vector,
    rotation: Rotation,
    center: Vector,
}
impl From<&RigidBody> for Motion {
    fn from(body: &RigidBody) -> Self {
        Self {
            linear: body.linvel(),
            angular: body.angvel(),
            rotation: *body.rotation(),
            center: body.local_center_of_mass(),
        }
    }
}
impl Motion {
    pub(super) fn at(&self, local: Vector) -> Vector {
        self.linear + self.angular.cross(self.rotation * (local - self.center))
    }
}

/// The strongest witness identifies the feature pair. Scalar impulse sums
/// and the work proxy include every loaded point of the onset substep.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ImpactCue {
    pub witness: Witness,
    pub point_m: [f32; 3],
    pub normal_ns: f32,
    pub tangent_ns: f32,
    pub work_j: f32,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct ImpactRecord {
    pub vehicle_id: u64,
    pub actor_id: u64,
    pub cue: ImpactCue,
}

#[derive(Default)]
pub(super) struct Episodes {
    latched: bool,
    clear: u8,
    cue: Option<ImpactCue>,
}

impl Episodes {
    pub(super) fn begin_tick(&mut self) {
        self.cue = None;
    }

    pub(super) fn observe(&mut self, touching: bool, contacts: &[Witness], chassis: &Pose) {
        if !touching {
            self.clear = self.clear.saturating_add(1);
            if self.clear >= SUBSTEPS {
                self.latched = false;
            }
            return;
        }
        self.clear = 0;
        if self.latched || contacts.is_empty() {
            return;
        }
        self.latched = true;
        let mut witness = contacts[0];
        let mut weighted = Vector::ZERO;
        let (mut normal_ns, mut tangent_ns, mut work_j) = (0., 0., 0.);
        for &c in contacts {
            if c.normal_ns > witness.normal_ns {
                witness = c;
            }
            normal_ns += c.normal_ns;
            tangent_ns += c.tangent_ns;
            work_j += 0.5 * c.normal_ns * c.closing_m_s;
            weighted += Vector::from_array(c.chassis_anchor_m) * c.normal_ns;
        }
        let point_m = chassis.transform_point(weighted / normal_ns).to_array();
        self.cue = Some(ImpactCue { witness, point_m, normal_ns, tangent_ns, work_j });
    }
}

impl RoadImpact {
    /// Includes zero-load support. Inspect inside the substep observer.
    pub fn chassis_contact(&self) -> bool {
        let sim = &self.car.sim;
        let hull = sim.bodies[self.car.chassis].colliders()[0];
        sim.contact_pairs_with(hull).any(|pair| {
            pair.has_any_active_contact()
                && self
                    .actor
                    .parts()
                    .iter()
                    .any(|&(_, collider)| pair.collider1 == collider || pair.collider2 == collider)
        })
    }

    /// Read once after step. The next step clears this tick's cue. A full
    /// tick without active solver contacts is required before a new onset.
    pub fn impact_cue(&self) -> Option<ImpactCue> {
        self.sound.cue
    }
}

impl ImpactRecord {
    /// The caller supplies the material pair and stable scene identifiers.
    /// Begin rendering at the start of the recorded tick, before propagation.
    pub fn strike(&self, chassis: &Matter, actor: &Matter) -> RoadStrike {
        let c = self.cue;
        let w = c.witness;
        StrikeEvent {
            vehicle: self.vehicle_id,
            walker: self.actor_id,
            tick: w.tick,
            substep: w.substep,
            part: w.part,
            point_m: c.point_m,
            work_j: c.work_j,
        }
        .strike(chassis, actor)
    }
}

/// The subset of a solver record needed for spatial sound.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StrikeEvent {
    pub vehicle: u64,
    pub walker: u64,
    pub tick: u64,
    pub substep: u8,
    pub part: usize,
    pub point_m: [f32; 3],
    pub work_j: f32,
}

impl StrikeEvent {
    pub fn seed(&self) -> u32 {
        seed_for(self.tick, &format!("road/{}/{}/{}/{}", self.vehicle, self.walker, self.substep, self.part))
    }

    pub fn offset_frames(&self) -> u32 {
        u32::from(self.substep) * (RATE / 60 / u32::from(SUBSTEPS))
    }

    pub fn strength(&self) -> f32 {
        (self.work_j / (25. + self.work_j)).sqrt()
    }

    pub fn strike(&self, chassis: &Matter, actor: &Matter) -> RoadStrike {
        RoadStrike {
            voice: Impact::new(self.seed(), &chassis.touched_by(actor)),
            delay: self.offset_frames() as usize,
            strength: Some(self.strength()),
        }
    }
}

/// Mono pressure at one metre. Preserve the voice across output blocks.
pub struct RoadStrike {
    voice: Impact,
    delay: usize,
    strength: Option<f32>,
}

impl RoadStrike {
    pub fn render(&mut self, out: &mut [f32]) {
        let silent = self.delay.min(out.len());
        out[..silent].fill(0.);
        self.delay -= silent;
        if silent < out.len() {
            let hit = self.strength.take().map(|strength| Hit { at: 0, strength });
            self.voice.render(&Drive { hit, ..Default::default() }, &mut out[silent..]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unloaded_support_and_short_gaps_do_not_rearm_a_strike() {
        let w = Witness {
            tick: 1,
            substep: 1,
            part: 0,
            features: [0, 1],
            closing_m_s: 3.,
            chassis_anchor_m: [0.; 3],
            part_anchor_m: [0.; 3],
            normal: [0., 1., 0.],
            separation_m: 0.,
            normal_ns: 2.,
            tangent_ns: 0.1,
        };
        let hand = Witness { part: 5, normal_ns: 4., closing_m_s: 2., chassis_anchor_m: [3., 0., 0.], ..w };
        let mut episodes = Episodes::default();
        let pose = Pose::IDENTITY;
        episodes.observe(true, &[], &pose);
        assert!(episodes.cue.is_none());
        episodes.observe(true, &[w, hand], &pose);
        let cue = episodes.cue.unwrap();
        assert_eq!(cue.witness, hand);
        assert_eq!(cue.point_m, [2., 0., 0.]);
        assert_eq!(cue.normal_ns, 6.);
        assert_eq!(cue.work_j, 7.);
        episodes.begin_tick();
        for _ in 0..SUBSTEPS * 3 {
            episodes.observe(true, &[], &pose);
        }
        episodes.observe(true, &[hand], &pose);
        assert!(episodes.cue.is_none());
        for _ in 1..SUBSTEPS {
            episodes.observe(false, &[], &pose);
        }
        episodes.observe(true, &[w], &pose);
        assert!(episodes.cue.is_none());
        for _ in 0..SUBSTEPS {
            episodes.observe(false, &[], &pose);
        }
        episodes.observe(true, &[w], &pose);
        assert_eq!(episodes.cue.unwrap().witness, w);
    }
}
