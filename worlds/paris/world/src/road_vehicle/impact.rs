// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! An articulated rig and one suspended chassis in a single contact solve.
use super::{DriverInput, RoadVehicle, STEP_SECONDS, VehicleState};
use osage_dynamics::{Part, Pose, RapierActor, RigStart};
use rapier3d::{
    math::Pose as Frame,
    prelude::{GenericJointBuilder, ImpulseJointHandle, JointAxesMask, JointAxis, MotorModel, PhysicsWorld, Vector},
};

#[cfg(feature = "road-animation")]
pub mod animation;
pub mod recovery;
pub mod sound;

pub const SUBSTEPS: u8 = 8;

/// One loaded contact after a native step. The normal points from the
/// chassis to the actor. Anchors use the two respective rigid body frames.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Witness {
    pub tick: u64,
    pub substep: u8,
    pub part: usize,
    /// Packed native feature identifiers, chassis first.
    pub features: [u32; 2],
    /// Inward normal speed of the two anchors before this solve.
    pub closing_m_s: f32,
    pub chassis_anchor_m: [f32; 3],
    pub part_anchor_m: [f32; 3],
    pub normal: [f32; 3],
    pub separation_m: f32,
    pub normal_ns: f32,
    pub tangent_ns: f32,
}

/// Posture control after leaving animation. The first loaded step starts
/// release. Later contacts cannot restart the drive.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Posture {
    Driven,
    Releasing { strength: f32 },
    Free,
}

// A tenth of a second on the native clock.
const RELEASE_STEPS: u8 = 6 * SUBSTEPS;
// Acceleration servo gains for a nominal critically damped 36 rad/s response.
const RATE: f32 = 36.;
const STIFFNESS: f32 = RATE * RATE;
const DAMPING: f32 = 2. * RATE;
const MAX_TORQUE_NM: f32 = 45.;
const AXES: [JointAxis; 3] = [JointAxis::AngX, JointAxis::AngY, JointAxis::AngZ];

#[derive(Default)]
struct Drive {
    motors: Vec<ImpulseJointHandle>,
    remaining: Option<u8>,
}

impl Drive {
    fn capture(sim: &mut PhysicsWorld, actor: &RapierActor, rig: &[Part]) -> Self {
        let mut motors = Vec::new();
        for (i, part) in rig.iter().enumerate() {
            let Some(parent) = part.parent else { continue };
            let a = actor.parts()[parent].0;
            let b = actor.parts()[i].0;
            let parent_rotation = *sim.bodies[a].rotation();
            let child_rotation = *sim.bodies[b].rotation();
            // The two motor frames coincide in the sampled posture. The
            // original limit joints retain their authored bind frames.
            let local = rig[parent].rotation.inverse() * part.joint_rotation;
            let mut motor = GenericJointBuilder::new(JointAxesMask::empty())
                .local_frame1(Frame::from_parts(Vector::ZERO, local))
                .local_frame2(Frame::from_parts(Vector::ZERO, child_rotation.inverse() * parent_rotation * local))
                .contacts_enabled(false);
            let mut active = false;
            for (axis, range) in AXES.into_iter().zip(part.limits_deg) {
                if range != [0., 0.] {
                    active = true;
                    motor = motor
                        .motor_model(axis, MotorModel::AccelerationBased)
                        .motor_position(axis, 0., STIFFNESS, DAMPING)
                        .motor_max_force(axis, MAX_TORQUE_NM);
                }
            }
            if active {
                motors.push(sim.insert_impulse_joint(a, b, motor));
            }
        }
        Self { motors, remaining: None }
    }

    fn posture(&self) -> Posture {
        if self.motors.is_empty() {
            return Posture::Free;
        }
        match self.remaining {
            None => Posture::Driven,
            Some(n) => Posture::Releasing { strength: f32::from(n) / f32::from(RELEASE_STEPS) },
        }
    }

    fn fade(&mut self, sim: &mut PhysicsWorld) {
        let Some(n) = self.remaining else { return };
        if n == 1 {
            for motor in self.motors.drain(..) {
                sim.impulse_joints.remove(motor, true);
            }
            self.remaining = None;
            return;
        }
        self.remaining = Some(n - 1);
        let strength = f32::from(n - 1) / f32::from(RELEASE_STEPS);
        for &handle in &self.motors {
            let joint = &mut sim.impulse_joints.get_mut(handle, true).unwrap().data;
            for axis in AXES {
                if joint.motor(axis).is_some() {
                    joint
                        .set_motor_position(axis, 0., STIFFNESS * strength, DAMPING * strength)
                        .set_motor_max_force(axis, MAX_TORQUE_NM * strength);
                }
            }
        }
    }
}

/// Takes ownership of the vehicle so no caller can step the chassis twice.
pub struct RoadImpact {
    car: RoadVehicle,
    actor: RapierActor,
    contacts: Vec<Witness>,
    incoming: Vec<sound::Motion>,
    sound: sound::Episodes,
    drive: Drive,
    hinge_drag: Vec<ImpulseJointHandle>,
    rig: Vec<Part>,
    #[cfg(feature = "road-animation")]
    recovery: std::sync::Arc<[animation::matching::RiseMotion]>,
    resting_ticks: u8,
    road_params: rapier3d::prelude::IntegrationParameters,
}

impl RoadImpact {
    /// Start a passive actor at a public tick boundary. The vehicle keeps
    /// its existing transform, velocities, suspension and clock.
    pub fn new(
        car: RoadVehicle,
        rig: &[Part],
        origin_m: [f32; 3],
        velocity_m_s: [f32; 3],
        friction: f32,
    ) -> Result<Self, String> {
        Self::from_rig(car, rig, RigStart { origin_m, velocity_m_s, animation: None }, friction)
    }

    /// The shared velocity includes root travel and the departing support's
    /// point velocity, excluding displacement already present in the samples.
    /// A sampled pose is held until the actor loads the car or the road.
    pub fn from_rig(mut car: RoadVehicle, rig: &[Part], start: RigStart<'_>, friction: f32) -> Result<Self, String> {
        let animated = start.animation.is_some();
        let actor = RapierActor::from_rig(&mut car.sim, rig, start, friction).map_err(|error| error.to_string())?;
        let drive = if animated { Drive::capture(&mut car.sim, &actor, rig) } else { Drive::default() };
        let params = &mut car.sim.integration_parameters;
        let road_params = *params;
        params.dt = STEP_SECONDS / f32::from(SUBSTEPS);
        params.num_solver_iterations = 8;
        params.max_ccd_substeps = 4;
        // The leg chain loads the hull and the suspension in series. Scale
        // the rigid ground contact frequency with the doubled substep rate.
        params.contact_softness = params.static_contact_softness;
        params.contact_softness.natural_frequency *= 2.;
        Ok(Self {
            car,
            actor,
            contacts: Vec::new(),
            drive,
            hinge_drag: Vec::new(),
            incoming: Vec::with_capacity(rig.len() + 1),
            sound: Default::default(),
            rig: rig.to_vec(),
            #[cfg(feature = "road-animation")]
            recovery: Default::default(),
            resting_ticks: 0,
            road_params,
        })
    }

    /// Set viscous resistance on one-axis limit joints, in N m s/rad.
    /// The separate animated posture drive and multi-axis joints are untouched.
    /// Zero restores free hinge motion. Return the number of affected hinges.
    pub fn set_hinge_damping(&mut self, damping: f32) -> Result<usize, String> {
        if !damping.is_finite() || damping < 0. {
            return Err("invalid hinge damping".into());
        }
        let sim = &mut self.car.sim;
        for handle in self.hinge_drag.drain(..) {
            sim.impulse_joints.remove(handle, true);
        }
        let mut count = 0;
        for (i, part) in self.rig.iter().enumerate() {
            let Some(parent) = part.parent else { continue };
            let mut free = AXES.into_iter().zip(part.limits_deg).filter(|(_, r)| *r != [0., 0.]);
            let (Some((axis, _)), None) = (free.next(), free.next()) else { continue };
            count += 1;
            if damping == 0. {
                continue;
            }
            // HangingBranches owns the structural joint motors. Add only
            // a velocity constraint in the same authored angular frames.
            let a = self.actor.parts()[parent].0;
            let b = self.actor.parts()[i].0;
            let bind = |p: &Part| Frame::from_parts(Vector::ZERO, p.rotation.inverse() * part.joint_rotation);
            let joint = GenericJointBuilder::new(JointAxesMask::empty())
                .local_frame1(bind(&self.rig[parent]))
                .local_frame2(bind(part))
                .contacts_enabled(false)
                .motor_model(axis, MotorModel::ForceBased)
                .motor_velocity(axis, 0., damping);
            self.hinge_drag.push(sim.insert_impulse_joint(a, b, joint));
        }
        Ok(count)
    }

    pub fn posture(&self) -> Posture {
        self.drive.posture()
    }

    pub fn chassis(&self) -> VehicleState {
        self.car.state()
    }

    pub fn parts(&self) -> impl Iterator<Item = Pose> + '_ {
        self.actor.parts().iter().map(|&(handle, _)| {
            let body = &self.car.sim.bodies[handle];
            Pose {
                center: body.translation().to_array(),
                rotation_xyzw: body.rotation().to_array(),
                linear_velocity: body.linvel().to_array(),
                angular_velocity: body.angvel().to_array(),
            }
        })
    }

    /// Advance one 60 Hz tick. The observer sees one-based substeps,
    /// each with its own post-solve poses and loaded contact witnesses.
    pub fn step(&mut self, input: DriverInput, mut observe: impl FnMut(u8, &Self, &[Witness])) {
        self.car.state.tick += 1;
        self.car.state.wall_power_w = 0.;
        self.sound.begin_tick();
        let mut quiet = self.posture() == Posture::Free;
        for substep in 1..=SUBSTEPS {
            self.actor.prepare_step(&mut self.car.sim);
            self.drive.fade(&mut self.car.sim);
            self.incoming.clear();
            let bodies = &self.car.sim.bodies;
            self.incoming.push(sound::Motion::from(&bodies[self.car.chassis]));
            self.incoming.extend(self.actor.parts().iter().map(|&(id, _)| sound::Motion::from(&bodies[id])));
            self.car.integrate(input);
            self.read_contacts(substep);
            if self.posture() == Posture::Driven
                && self.actor.parts().iter().any(|&(_, collider)| {
                    self.car.sim.contact_pairs_with(collider).any(|p| p.total_impulse_magnitude() > 0.)
                })
            {
                self.drive.remaining = Some(RELEASE_STEPS);
            }
            quiet = quiet && self.quiet_on_road();
            if substep == SUBSTEPS {
                self.resting_ticks = if quiet { self.resting_ticks.saturating_add(1) } else { 0 };
            }
            observe(substep, self, &self.contacts);
        }
    }

    fn read_contacts(&mut self, substep: u8) {
        self.contacts.clear();
        let sim = &self.car.sim;
        let chassis = &sim.bodies[self.car.chassis];
        let hull = chassis.colliders()[0];
        let mut touching = false;
        for (part, &(handle, collider)) in self.actor.parts().iter().enumerate() {
            for pair in sim.contact_pairs_with(collider) {
                let first = pair.collider1 == hull;
                if !first && pair.collider2 != hull {
                    continue;
                }
                for manifold in pair.solver_manifolds() {
                    for contact in &manifold.data.solver_contacts {
                        touching = true;
                        let point = &manifold.points[contact.contact_indices()[0] as usize];
                        let data = &point.data;
                        if data.impulse <= 0. {
                            continue;
                        }
                        let (a, b) = manifold.data.solver_contact_world_points(contact, &sim.bodies);
                        let (car_point, part_point, normal) =
                            if first { (a, b, manifold.data.normal) } else { (b, a, -manifold.data.normal) };
                        let ca = chassis.position().inverse_transform_point(car_point);
                        let pa = sim.bodies[handle].position().inverse_transform_point(part_point);
                        let relative = self.incoming[0].at(ca) - self.incoming[part + 1].at(pa);
                        self.contacts.push(Witness {
                            tick: self.car.state.tick,
                            substep,
                            part,
                            features: if first { [point.fid1.0, point.fid2.0] } else { [point.fid2.0, point.fid1.0] },
                            closing_m_s: relative.dot(normal).max(0.),
                            chassis_anchor_m: ca.to_array(),
                            part_anchor_m: pa.to_array(),
                            normal: normal.to_array(),
                            separation_m: (part_point - car_point).dot(normal),
                            normal_ns: data.impulse,
                            tangent_ns: data.tangent_impulse.norm(),
                        });
                    }
                }
            }
        }
        self.sound.observe(touching, &self.contacts, chassis.position());
    }
}
