// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Paris road chassis on a manifest's triangle surface. Y is up, local +Z is forward.
//! This authoritative step has no wall clock or renderer dependency.
use rapier3d::prelude::*;
use serde::{Deserialize, Serialize};

pub const STEP_SECONDS: f32 = 1. / 60.;
const MASS_KG: f32 = 1250.;
const GRAVITY: f32 = 9.81;
const SUSPENSION_TRAVEL: f32 = 0.34;
const RADIUS: f32 = 0.30;
const SPRING_N_M: f32 = 30_000.;
const DAMPER_NS_M: f32 = 3_500.;
// Four simultaneous contact patches act on the same chassis inertia. Relax slip over several steps.
const TYRE_RELAXATION_S: f32 = 0.10;
// Front left/right, then rear left/right; ray origin is relative to chassis centre.
const WHEELS: [[f32; 3]; 4] = [[-0.76, -0.12, 1.28], [0.76, -0.12, 1.28], [-0.76, -0.12, -1.28], [0.76, -0.12, -1.28]];

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RoadSurface {
    DryAsphalt,
    WetAsphalt,
}

impl RoadSurface {
    /// Explicit tyre calibration for this pilot. All included triangles belong to the same road material.
    pub fn tyre_friction(self) -> f32 {
        match self {
            Self::DryAsphalt => 0.85,
            Self::WetAsphalt => 0.48,
        }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct DriverInput {
    pub throttle: f32,
    pub brake: f32,
    /// -1 steers left, +1 steers right.
    pub steering: f32,
}

#[derive(Clone, Copy, Debug, Default, Serialize, PartialEq)]
pub struct VehicleState {
    pub tick: u64,
    pub center_m: [f32; 3],
    pub rotation_xyzw: [f32; 4],
    pub velocity_m_s: [f32; 3],
    pub angular_velocity_rad_s: [f32; 3],
    /// Wheel forces and hits used by the most recently completed step.
    pub wheel_loads_n: [f32; 4],
    pub tyre_force_n: [f32; 4],
    pub wheel_contacts: [bool; 4],
    pub support_triangles: [Option<u32>; 4],
    pub wheel_points_m: [[f32; 3]; 4],
}

#[derive(Clone, Copy, Default)]
struct Contact {
    point: Vector,
    normal: Vector,
    velocity: Vector,
    load: f32,
    triangle: Option<u32>,
}

/// One convex chassis supported by four independent wheel rays. Rapier integrates the complete rigid
/// body and resolves any chassis/road contact in addition to the forces on the wheel contact patches.
pub struct RoadVehicle {
    sim: PhysicsWorld,
    chassis: RigidBodyHandle,
    road: ColliderHandle,
    surface: RoadSurface,
    state: VehicleState,
}

impl RoadVehicle {
    pub fn new(
        vertices: Vec<[f32; 3]>,
        triangles: Vec<[u32; 3]>,
        spawn_xz: [f32; 2],
        forward_xz: [f32; 2],
        surface: RoadSurface,
    ) -> Result<Self, String> {
        if vertices.is_empty()
            || triangles.is_empty()
            || !vertices.iter().flatten().all(|v| v.is_finite())
            || triangles.iter().flatten().any(|&i| i as usize >= vertices.len())
            || !spawn_xz.into_iter().chain(forward_xz).all(f32::is_finite)
        {
            return Err("invalid road geometry or spawn".into());
        }
        let forward =
            Vector::new(forward_xz[0], 0., forward_xz[1]).try_normalize().ok_or("invalid forward direction")?;
        let yaw = forward.x.atan2(forward.z);
        let orientation = Rotation::from_rotation_y(yaw);
        let max_y = vertices.iter().map(|v| v[1]).fold(f32::NEG_INFINITY, f32::max);
        let min_y = vertices.iter().map(|v| v[1]).fold(f32::INFINITY, f32::min);
        let mut sim = PhysicsWorld::new();
        sim.gravity = Vector::NEG_Y * GRAVITY;
        sim.integration_parameters.dt = STEP_SECONDS;
        let road_shape = ColliderBuilder::trimesh(vertices.into_iter().map(Vector::from_array).collect(), triangles)
            .map_err(|e| format!("invalid road triangle mesh: {e}"))?;
        let (_, road) = sim.insert(RigidBodyBuilder::fixed(), road_shape.friction(0.6));
        // Populate the static broad phase before sampling the initial four supports.
        sim.step();
        let mut heights = [0.; 4];
        for (i, wheel) in WHEELS.iter().enumerate() {
            let offset = orientation * Vector::from_array(*wheel);
            let ray = Ray::new(Vector::new(spawn_xz[0] + offset.x, max_y + 1., spawn_xz[1] + offset.z), Vector::NEG_Y);
            let (_, hit) = sim
                .cast_ray_and_get_normal(&ray, max_y - min_y + 2., true, QueryFilter::only_fixed())
                .filter(|(h, hit)| *h == road && hit.normal.y > 0.5)
                .ok_or_else(|| format!("wheel {i} has no road support at admission"))?;
            heights[i] = ray.point_at(hit.time_of_impact).y;
        }
        let sag = MASS_KG * GRAVITY / (4. * SPRING_N_M);
        let center = Vector::new(
            spawn_xz[0],
            heights.iter().sum::<f32>() / 4. + RADIUS + SUSPENSION_TRAVEL - sag - WHEELS[0][1],
            spawn_xz[1],
        );
        // Octagonal horizontal section, clipped corners reduce edge snagging. Dimensions 4.1 × 1.76 × 0.64 m.
        let outline = [
            [-0.70, 2.05],
            [0.70, 2.05],
            [0.88, 1.70],
            [0.88, -1.70],
            [0.70, -2.05],
            [-0.70, -2.05],
            [-0.88, -1.70],
            [-0.88, 1.70],
        ];
        let points: Vec<_> =
            outline.into_iter().flat_map(|[x, z]| [-0.32, 0.32].map(|y| Vector::new(x, y, z))).collect();
        let hull = ColliderBuilder::convex_hull(&points).ok_or("invalid chassis hull")?.mass(MASS_KG).friction(0.6);
        let (chassis, _) = sim.insert(
            RigidBodyBuilder::dynamic()
                .translation(center)
                .rotation(Vector::Y * yaw)
                .ccd_enabled(true)
                .can_sleep(false),
            hull,
        );
        let mut car = Self { sim, chassis, road, surface, state: VehicleState::default() };
        car.read_body();
        let contacts = car.contacts();
        if contacts.iter().any(|c| c.triangle.is_none() || c.load <= 0.) {
            return Err("unsupported suspension at road spawn".into());
        }
        car.record_contacts(contacts);
        Ok(car)
    }

    fn contacts(&self) -> [Contact; 4] {
        let body = &self.sim.bodies[self.chassis];
        let down = *body.rotation() * Vector::NEG_Y;
        WHEELS.map(|wheel| {
            let origin = body.translation() + *body.rotation() * Vector::from_array(wheel);
            let ray = Ray::new(origin, down);
            let Some((_, hit)) = self
                .sim
                .cast_ray_and_get_normal(&ray, SUSPENSION_TRAVEL + RADIUS, true, QueryFilter::only_fixed())
                .filter(|(h, hit)| *h == self.road && hit.normal.dot(-down) > 0.5)
            else {
                return Contact::default();
            };
            let point = ray.point_at(hit.time_of_impact);
            let velocity = body.velocity_at_point(point);
            let compression = (SUSPENSION_TRAVEL + RADIUS - hit.time_of_impact).clamp(0., SUSPENSION_TRAVEL);
            let load = (SPRING_N_M * compression - DAMPER_NS_M * velocity.dot(hit.normal)).clamp(0., MASS_KG * GRAVITY);
            Contact { point, normal: hit.normal, velocity, load, triangle: Some(hit.subshape) }
        })
    }

    fn record_contacts(&mut self, contacts: [Contact; 4]) {
        self.state.wheel_contacts = contacts.map(|c| c.triangle.is_some());
        self.state.wheel_loads_n = contacts.map(|c| c.load);
        self.state.support_triangles = contacts.map(|c| c.triangle);
        self.state.wheel_points_m = contacts.map(|c| c.point.to_array());
    }
    fn read_body(&mut self) {
        let b = &self.sim.bodies[self.chassis];
        self.state.center_m = b.translation().to_array();
        self.state.rotation_xyzw = b.rotation().to_array();
        self.state.velocity_m_s = b.linvel().to_array();
        self.state.angular_velocity_rad_s = b.angvel().to_array();
    }

    pub fn surface(&self) -> RoadSurface {
        self.surface
    }

    pub fn state(&self) -> VehicleState {
        self.state
    }

    /// Start a measured run at a known speed after suspension settlement. Uses chassis-local +Z.
    pub fn set_forward_speed(&mut self, metres_per_second: f32) -> Result<(), String> {
        if !metres_per_second.is_finite() {
            return Err("nonfinite chassis speed".into());
        }
        let body = &mut self.sim.bodies[self.chassis];
        body.set_linvel(*body.rotation() * Vector::Z * metres_per_second, true);
        self.read_body();
        Ok(())
    }

    pub fn step(&mut self, input: DriverInput) -> VehicleState {
        let bounded = |v: f32, lo, hi| if v.is_finite() { v.clamp(lo, hi) } else { 0. };
        let brake = bounded(input.brake, 0., 1.);
        let throttle = bounded(input.throttle, 0., 1.) * (1. - brake);
        let steer = bounded(input.steering, -1., 1.) * 0.5;
        let contacts = self.contacts();
        let rotation = *self.sim.bodies[self.chassis].rotation();
        let supported = contacts.iter().filter(|c| c.load > 0.).count().max(1) as f32;
        self.record_contacts(contacts);
        self.state.tyre_force_n = [0.; 4];
        // Integrate gravity and suspension together over Rapier’s solver substeps. Lumping the
        // suspension into an impulse before gravity leaves a nonzero end-of-step velocity at rest.
        self.sim.bodies[self.chassis].reset_forces(true);
        self.sim.bodies[self.chassis].reset_torques(true);
        for (i, c) in contacts.iter().enumerate().filter(|(_, c)| c.load > 0.) {
            let direction = rotation * Rotation::from_rotation_y(if i < 2 { steer } else { 0. }) * Vector::Z;
            let longitudinal = (direction - c.normal * direction.dot(c.normal)).normalize_or_zero();
            let lateral = c.normal.cross(longitudinal);
            // Oppose slip over the tyre relaxation time. Static friction must also balance gravity on a grade.
            let predicted = c.velocity + self.sim.gravity * TYRE_RELAXATION_S;
            let correction = MASS_KG / (supported * TYRE_RELAXATION_S);
            let drive = throttle * 4000. / 4. - brake * correction * predicted.dot(longitudinal);
            let side = -correction * predicted.dot(lateral);
            let tyre = (longitudinal * drive + lateral * side).clamp_length_max(c.load * self.surface.tyre_friction());
            self.state.tyre_force_n[i] = tyre.length();
            self.sim.bodies[self.chassis].add_force_at_point(c.normal * c.load + tyre, c.point, true);
        }
        self.sim.step();
        self.state.tick += 1;
        self.read_body();
        self.state
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn road(x: f32, z: f32, surface: RoadSurface) -> Result<RoadVehicle, String> {
        RoadVehicle::new(
            vec![[-5., 0., -5.], [-5., 0., 100.], [5., 0., 100.], [5., 0., -5.]],
            vec![[0, 1, 2], [0, 2, 3]],
            [x, z],
            [0., 1.],
            surface,
        )
    }

    #[test]
    fn all_four_wheels_need_verified_support_to_admit() {
        assert!(road(4.5, 0., RoadSurface::DryAsphalt).is_err());
        assert!(road(0., 100., RoadSurface::DryAsphalt).is_err());
        assert!(road(0., 0., RoadSurface::DryAsphalt).is_ok());
    }

    #[test]
    fn parked_chassis_settles_in_three_dimensions_on_a_cross_slope() {
        let mut car = RoadVehicle::new(
            vec![[-5., -0.15, -5.], [-5., 0.05, 5.], [5., 0.15, 5.], [5., -0.05, -5.]],
            vec![[0, 1, 2], [0, 2, 3]],
            [0., 0.],
            [0., 1.],
            RoadSurface::WetAsphalt,
        )
        .unwrap();
        let hold = DriverInput { brake: 1., ..Default::default() };
        for _ in 0..180 {
            car.step(hold);
        }
        let parked = car.state();
        assert!(Vector::from_array(parked.velocity_m_s).length() < 0.002, "{parked:?}");
        for _ in 0..120 {
            car.step(hold);
        }
        let delta = Vector::from_array(car.state().center_m) - Vector::from_array(parked.center_m);
        assert!(delta.length() < 0.002, "{delta:?}");
    }

    #[test]
    fn a_chassis_leaving_the_mesh_falls_without_wheel_forces() {
        let mut car = road(0., 97., RoadSurface::DryAsphalt).unwrap();
        car.set_forward_speed(15.).unwrap();
        for _ in 0..90 {
            car.step(DriverInput::default());
        }
        let state = car.state();
        assert!(state.center_m[1] < -1.);
        assert!(state.wheel_contacts.into_iter().all(|c| !c));
        assert_eq!(state.wheel_loads_n, [0.; 4]);
        assert_eq!(state.tyre_force_n, [0.; 4]);
    }

    #[test]
    fn braking_keeps_combined_lateral_and_longitudinal_force_inside_each_contact_circle() {
        for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
            let mut car = road(0., 0., surface).unwrap();
            car.set_forward_speed(15.).unwrap();
            let mut previous = 15.;
            for _ in 0..30 {
                let s = car.step(DriverInput { brake: 1., steering: 0.25, ..Default::default() });
                assert!(s.wheel_contacts.into_iter().all(|c| c));
                for i in 0..4 {
                    assert!(s.tyre_force_n[i] <= s.wheel_loads_n[i] * surface.tyre_friction() + 0.01);
                }
                let speed = Vector::from_array(s.velocity_m_s).length();
                assert!(speed < previous);
                previous = speed;
            }
        }
    }
}
