// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Paris road chassis on a manifest's triangle surface. Y is up, local +Z is forward.
//! This authoritative step has no wall clock or renderer dependency.
use rapier3d::prelude::*;
use serde::{Deserialize, Serialize};

#[cfg(feature = "road-impact")]
pub mod impact;

pub const STEP_SECONDS: f32 = 1. / 60.;
const MASS_KG: f32 = 1250.;
const GRAVITY: f32 = 9.81;
const SUSPENSION_TRAVEL: f32 = 0.34;
pub(crate) const RADIUS: f32 = 0.30;
const SPRING_N_M: f32 = 30_000.;
const DAMPER_NS_M: f32 = 3_500.;
// Four simultaneous contact patches act on the same chassis inertia. Relax slip over several steps.
const TYRE_RELAXATION_S: f32 = 0.10;
// Front left/right, then rear left/right; ray origin is relative to chassis centre.
pub(crate) const WHEELS: [[f32; 3]; 4] =
    [[-0.76, -0.12, 1.28], [0.76, -0.12, 1.28], [-0.76, -0.12, -1.28], [0.76, -0.12, -1.28]];

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum RoadSurface {
    DryAsphalt,
    WetAsphalt,
}

impl RoadSurface {
    /// Paris pilot for the standard passenger tyre, relative to dry asphalt.
    /// This adjusts only the rolling component of the car voice.
    pub fn rolling_db(self) -> f32 {
        match self {
            Self::DryAsphalt => 0.,
            Self::WetAsphalt => 4.,
        }
    }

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
    /// Positive bounded brake command at the last integration, independent of speed.
    pub braking: bool,
    pub center_m: [f32; 3],
    pub rotation_xyzw: [f32; 4],
    pub velocity_m_s: [f32; 3],
    pub angular_velocity_rad_s: [f32; 3],
    /// Wheel forces and hits used by the most recently completed step.
    pub wheel_loads_n: [f32; 4],
    pub tyre_force_n: [f32; 4],
    /// Power removed by the lateral contact force in the last step, watts per wheel.
    pub lateral_power_w: [f32; 4],
    /// Sliding power proxy for the hull against installed fixed walls.
    #[serde(default)]
    pub wall_power_w: f32,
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
    walls: Vec<ColliderHandle>,
    wetness: f32,
    state: VehicleState,
}

pub(crate) fn chassis_vertices() -> impl Iterator<Item = [f32; 3]> {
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
    outline.into_iter().flat_map(|[x, z]| [-0.32, 0.32].map(|y| [x, y, z]))
}

pub(crate) fn ride_height(ground: f32) -> f32 {
    let sag = MASS_KG * GRAVITY / (4. * SPRING_N_M);
    ground + RADIUS + SUSPENSION_TRAVEL - sag - WHEELS[0][1]
}

// Rapier 0.36 Simplified solves friction per patch. It writes no
// per-point tangent impulse. Estimate sliding at the Coulomb limit.
fn sliding_work(velocity: Vector, normal: Vector, impulse_ns: f32, friction: f32) -> f32 {
    let slip = (velocity - normal * velocity.dot(normal)).length();
    if slip < 0.02 { 0. } else { impulse_ns * friction * slip }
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
        let center = Vector::new(spawn_xz[0], ride_height(heights.iter().sum::<f32>() / 4.), spawn_xz[1]);
        let points: Vec<_> = chassis_vertices().map(Vector::from_array).collect();
        let hull = ColliderBuilder::convex_hull(&points).ok_or("invalid chassis hull")?.mass(MASS_KG).friction(0.6);
        let (chassis, _) = sim.insert(
            RigidBodyBuilder::dynamic()
                .translation(center)
                .rotation(Vector::Y * yaw)
                .ccd_enabled(true)
                .can_sleep(false),
            hull,
        );
        let wetness = if surface == RoadSurface::WetAsphalt { 1. } else { 0. };
        let mut car = Self { sim, chassis, road, walls: Vec::new(), wetness, state: VehicleState::default() };
        car.read_body();
        let contacts = car.contacts();
        if contacts.iter().any(|c| c.triangle.is_none() || c.load <= 0.) {
            return Err("unsupported suspension at road spawn".into());
        }
        car.record_contacts(contacts);
        Ok(car)
    }

    /// Install a fixed solid before driving. Only the original road can support tyres.
    pub fn with_wall(mut self, min: [f32; 3], max: [f32; 3]) -> Result<Self, String> {
        let lo = Vector::from_array(min);
        let hi = Vector::from_array(max);
        let half = (hi - lo) * 0.5;
        let center = lo + half;
        if !half.is_finite() || !center.is_finite() || half.min_element() <= 0. {
            return Err("invalid wall bounds".into());
        }
        let wall = ColliderBuilder::cuboid(half.x, half.y, half.z).translation(center).friction(0.6);
        let (_, handle) = self.sim.insert(RigidBodyBuilder::fixed(), wall);
        self.walls.push(handle);
        Ok(self)
    }

    /// Keep a mapped building's openings and concave footprint. Its triangles
    /// obstruct bodies and recovery sweeps but cannot support tyres.
    pub fn with_building(mut self, vertices: Vec<[f32; 3]>, indices: Vec<[u32; 3]>) -> Result<Self, String> {
        let vertices: Vec<_> = vertices.into_iter().map(Vector::from_array).collect();
        if indices.is_empty()
            || !vertices.iter().all(|v| v.is_finite())
            || indices.iter().flatten().any(|&i| i as usize >= vertices.len())
            || indices.iter().any(|tri| {
                let [a, b, c] = tri.map(|i| vertices[i as usize]);
                let area = (b - a).cross(c - a).length_squared();
                !area.is_finite() || area == 0.
            })
        {
            return Err("invalid building triangles".into());
        }
        let mesh = SharedShape::trimesh(vertices, indices).map_err(|e| format!("invalid building mesh: {e}"))?;
        let body = &self.sim.bodies[self.chassis];
        let hull = &self.sim.colliders[body.colliders()[0]];
        if rapier3d::parry::query::intersection_test(hull.position(), hull.shape(), &Pose::IDENTITY, mesh.as_ref())
            .map_err(|_| "unsupported building intersection")?
            .intersecting
        {
            return Err("building intersects chassis at spawn".into());
        }
        let (_, handle) = self.sim.insert(RigidBodyBuilder::fixed(), ColliderBuilder::new(mesh).friction(0.6));
        self.walls.push(handle);
        Ok(self)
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

    /// Nearest rolling sound preset. The contact solver uses continuous grip.
    pub fn surface(&self) -> RoadSurface {
        if self.wetness >= 0.5 { RoadSurface::WetAsphalt } else { RoadSurface::DryAsphalt }
    }

    pub(super) fn set_wetness(&mut self, wetness: f32) {
        debug_assert!((0. ..=1.).contains(&wetness));
        self.wetness = wetness;
    }

    pub fn state(&self) -> VehicleState {
        self.state
    }

    /// Adopt the approach clock without integrating an extra step.
    pub(crate) fn join_cruise(&mut self, tick: u64, speed: f32) -> Result<(), String> {
        self.set_forward_speed(speed)?;
        self.state.tick = tick;
        Ok(())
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
        self.state.wall_power_w = 0.;
        self.integrate(input);
        self.state.tick += 1;
        self.state
    }

    fn wall_work_j(&self) -> f32 {
        let body = &self.sim.bodies[self.chassis];
        let hull = body.colliders()[0];
        let mut work = 0.;
        for pair in self.sim.contact_pairs_with(hull) {
            let first = pair.collider1 == hull;
            if !self.walls.contains(&if first { pair.collider2 } else { pair.collider1 }) {
                continue;
            }
            for manifold in pair.solver_manifolds() {
                let normal = manifold.data.normal;
                for contact in &manifold.data.solver_contacts {
                    let data = &manifold.points[contact.contact_indices()[0] as usize].data;
                    if data.impulse <= 0. {
                        continue;
                    }
                    let (a, b) = manifold.data.solver_contact_world_points(contact, &self.sim.bodies);
                    let velocity = body.velocity_at_point(if first { a } else { b });
                    work += sliding_work(velocity, normal, data.impulse, manifold.data.friction);
                }
            }
        }
        work
    }

    fn integrate(&mut self, input: DriverInput) {
        let bounded = |v: f32, lo, hi| if v.is_finite() { v.clamp(lo, hi) } else { 0. };
        let brake = bounded(input.brake, 0., 1.);
        self.state.braking = brake > 0.;
        let throttle = bounded(input.throttle, 0., 1.) * (1. - brake);
        let steer = bounded(input.steering, -1., 1.) * 0.5;
        let contacts = self.contacts();
        let rotation = *self.sim.bodies[self.chassis].rotation();
        let supported = contacts.iter().filter(|c| c.load > 0.).count().max(1) as f32;
        self.record_contacts(contacts);
        self.state.tyre_force_n = [0.; 4];
        self.state.lateral_power_w = [0.; 4];
        // Integrate gravity and suspension together over Rapier’s solver substeps. Lumping the
        // suspension into an impulse before gravity leaves a nonzero end-of-step velocity at rest.
        self.sim.bodies[self.chassis].reset_forces(true);
        self.sim.bodies[self.chassis].reset_torques(true);
        let grip = (1. - self.wetness) * RoadSurface::DryAsphalt.tyre_friction()
            + self.wetness * RoadSurface::WetAsphalt.tyre_friction();
        for (i, c) in contacts.iter().enumerate().filter(|(_, c)| c.load > 0.) {
            let direction = rotation * Rotation::from_rotation_y(if i < 2 { steer } else { 0. }) * Vector::Z;
            let longitudinal = (direction - c.normal * direction.dot(c.normal)).normalize_or_zero();
            let lateral = c.normal.cross(longitudinal);
            // Oppose slip over the tyre relaxation time. Static friction must also balance gravity on a grade.
            let predicted = c.velocity + self.sim.gravity * TYRE_RELAXATION_S;
            let correction = MASS_KG / (supported * TYRE_RELAXATION_S);
            let drive = throttle * 4000. / 4. - brake * correction * predicted.dot(longitudinal);
            let side = -correction * predicted.dot(lateral);
            let tyre = (longitudinal * drive + lateral * side).clamp_length_max(c.load * grip);
            self.state.tyre_force_n[i] = tyre.length();
            // The relaxation predictor includes gravity. Only current patch
            // velocity does work, and the friction circle caps the actual force.
            self.state.lateral_power_w[i] = (-tyre.dot(lateral) * c.velocity.dot(lateral)).max(0.);
            self.sim.bodies[self.chassis].add_force_at_point(c.normal * c.load + tyre, c.point, true);
        }
        self.sim.step();
        if !self.walls.is_empty() {
            // The impact scene integrates several times per tick. Accumulate
            // work over all substeps using the same 60 Hz denominator.
            self.state.wall_power_w += self.wall_work_j() / STEP_SECONDS;
        }
        self.read_body();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_loaded_tangential_travel_excites_the_wall() {
        let work = |v, impulse| sliding_work(v, Vector::X, impulse, 0.6);
        assert_eq!(work(Vector::X * 15., 500.), 0.);
        assert_eq!(work(Vector::Y * 0.01, 500.), 0.);
        assert_eq!(work(Vector::Z * 10., 0.), 0.);
        assert!((work(Vector::new(-5., 3., 4.), 100.) - 300.).abs() < 0.001);
    }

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
    fn brake_state_tracks_bounded_input_even_at_rest() {
        let mut car = road(0., 0., RoadSurface::DryAsphalt).unwrap();
        for brake in [1., 1., 0., 0.1, -1., 2., f32::NAN, f32::INFINITY] {
            let state = car.step(DriverInput { brake, ..Default::default() });
            assert_eq!(state.braking, brake.is_finite() && brake > 0.);
        }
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
        assert_eq!(state.lateral_power_w, [0.; 4]);
    }

    #[test]
    fn wetness_preserves_fixed_braking_endpoints_and_varies_grip_between_them() {
        let stop = |surface, water: Option<f32>| {
            let mut car = road(0., 0., surface).unwrap();
            if let Some(wetness) = water {
                car.set_wetness(wetness);
            }
            car.set_forward_speed(15.).unwrap();
            for _ in 0..300 {
                let state = car.step(DriverInput { brake: 1., ..Default::default() });
                if Vector::from_array(state.velocity_m_s).length() < 0.05 {
                    return (state.center_m[2], car.surface());
                }
            }
            panic!("braking did not stop the vehicle")
        };
        let dry = RoadSurface::DryAsphalt;
        let wet = RoadSurface::WetAsphalt;
        let distances = [0., 0.25, 0.5, 0.75, 1.].map(|water| stop(dry, Some(water)));
        assert_eq!(distances[0], stop(dry, None));
        assert_eq!(distances[4], stop(wet, None));
        assert_eq!(distances.map(|d| d.1), [dry, dry, wet, wet, wet]);
        assert!(distances.windows(2).all(|p| p[1].0 > p[0].0));
        println!("wetness braking metres {:?}", distances.map(|d| d.0));
    }

    #[test]
    fn straight_braking_does_not_count_as_lateral_work() {
        for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
            let mut car = road(0., 0., surface).unwrap();
            car.set_forward_speed(15.).unwrap();
            for _ in 0..30 {
                let state = car.step(DriverInput { brake: 1., ..Default::default() });
                assert!(state.tyre_force_n.iter().sum::<f32>() > 1000.);
                assert!(state.lateral_power_w.iter().sum::<f32>() < 0.001);
            }
        }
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
