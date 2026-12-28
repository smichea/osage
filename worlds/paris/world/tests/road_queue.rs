// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Q13 control on an explicitly authored straight movement. No mapped lane is implied.
use bevy::math::{Quat, Vec3};
use osage_world_paris::{
    road_queue::{FlatApproach, Signal, SignalQueue, ThroughMovement},
    road_vehicle::{DriverInput, RoadSurface, RoadVehicle, VehicleState},
};

const THROUGH: ThroughMovement = ThroughMovement {
    approach: 1,
    exit: 2,
    stop_xz: [0., 0.],
    forward_xz: [0., 1.],
    exit_m: 10.,
    speed_m_s: 6.,
    gap_m: 2.,
};
const SIGNAL: Signal = Signal { red_steps: 180, green_steps: 960, entry_margin_steps: 90 };

fn car(z: f32, surface: RoadSurface) -> RoadVehicle {
    RoadVehicle::new(
        vec![[-5., 0., -70.], [-5., 0., 300.], [5., 0., 300.], [5., 0., -70.]],
        vec![[0, 1, 2], [0, 2, 3]],
        [0., z],
        [0., 1.],
        surface,
    )
    .unwrap()
}

fn queue(surface: RoadSurface) -> SignalQueue {
    let cars = (0..8).map(|i| car(-2.55 - 6.5 * i as f32, surface)).collect();
    SignalQueue::new(THROUGH, SIGNAL, cars).unwrap()
}

// Independent hull projection on +Z for the two pairs of clipped corners.
// The extreme at either end depends on yaw and pitch.
fn bumpers(state: &VehicleState) -> (f32, f32) {
    let q = Quat::from_array(state.rotation_xyzw);
    let extent = 0.32 * (q * Vec3::Y).z.abs()
        + [(0.70, 2.05), (0.88, 1.70)]
            .into_iter()
            .map(|(x, z)| x * (q * Vec3::X).z.abs() + z * (q * Vec3::Z).z.abs())
            .fold(0., f32::max);
    (state.center_m[2] - extent, state.center_m[2] + extent)
}

#[test]
fn eight_chassis_clear_on_the_second_green() {
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        let mut q = queue(surface);
        let mut entered = [None; 8];
        let mut cleared = [None; 8];
        let mut min_gap = f32::INFINITY;
        let mut min_load = f32::INFINITY;
        let mut max_load = 0_f32;
        let mut max_tilt = [0_f32; 2];
        let mut first_remaining = 0;
        for tick in 1..=2 * SIGNAL.cycle_steps() {
            q.step(true).unwrap_or_else(|e| panic!("{surface:?} tick {tick}: {e}"));
            let mut limit = f32::INFINITY;
            let mut in_box = 0;
            for (i, s) in q.states().enumerate() {
                assert_eq!(s.tick, tick);
                assert!(s.wheel_contacts.into_iter().all(|hit| hit));
                for (load, force) in s.wheel_loads_n.into_iter().zip(s.tyre_force_n) {
                    assert!(load > 0. && force <= load * surface.tyre_friction() + 0.01);
                    min_load = min_load.min(load);
                    max_load = max_load.max(load);
                }
                let up = Quat::from_array(s.rotation_xyzw) * Vec3::Y;
                max_tilt[0] = max_tilt[0].max(up.z.atan2(up.y).abs());
                max_tilt[1] = max_tilt[1].max(up.x.atan2(up.y).abs());
                let (rear, front) = bumpers(&s);
                min_gap = min_gap.min(limit - front);
                limit = rear;
                if front > 0. && entered[i].is_none() {
                    assert!((tick - 1) % SIGNAL.cycle_steps() >= u64::from(SIGNAL.red_steps));
                    entered[i] = Some(tick);
                }
                if rear >= THROUGH.exit_m {
                    cleared[i].get_or_insert(tick);
                } else if front > 0. {
                    in_box += 1;
                }
            }
            assert!(in_box <= 1);
            if tick == SIGNAL.cycle_steps() {
                first_remaining = q.remaining();
            }
        }
        println!(
            "{surface:?}: remaining after each cycle [{first_remaining}, {}], minimum gap {min_gap:.3} m, wheel load {min_load:.1}..{max_load:.1} N, peak pitch/roll {max_tilt:?} rad, entries {entered:?}, exits {cleared:?}",
            q.remaining()
        );
        assert!(min_gap > 0.);
        assert!((1..8).contains(&first_remaining));
        assert_eq!(q.remaining(), 0);
        for (i, p) in q.passages().iter().enumerate() {
            assert_eq!(p.entered, entered[i]);
            assert_eq!(p.cleared, cleared[i]);
            assert!(p.released.unwrap() < p.entered.unwrap() && p.entered.unwrap() < p.cleared.unwrap());
            if i > 0 {
                assert!(p.released.unwrap() > cleared[i - 1].unwrap());
            }
        }
    }
}

#[test]
fn downstream_closure_holds_all_then_preserves_one_accepted_reservation() {
    let mut q = queue(RoadSurface::WetAsphalt);
    for _ in 0..SIGNAL.cycle_steps() + u64::from(SIGNAL.red_steps) {
        q.step(false).unwrap();
        assert!(q.states().all(|s| bumpers(&s).1 <= 0.));
    }
    assert!(q.passages().iter().all(|p| p.released.is_none()));
    q.step(true).unwrap();
    for _ in 1..SIGNAL.green_steps {
        q.step(false).unwrap();
    }
    assert_eq!(q.remaining(), 7);
    assert!(q.passages()[0].cleared.is_some());
    assert!(q.passages()[1..].iter().all(|p| p.released.is_none()));
}

#[test]
fn red_does_not_strand_a_vehicle_in_the_junction() {
    let signal = Signal { red_steps: 240, green_steps: 100, entry_margin_steps: 90 };
    let mut q = SignalQueue::new(THROUGH, signal, vec![car(-2.55, RoadSurface::DryAsphalt)]).unwrap();
    for _ in 0..signal.cycle_steps() {
        q.step(true).unwrap();
    }
    let p = q.passages()[0];
    assert!(p.entered.is_some() && p.cleared.is_none());
    for _ in 0..signal.red_steps {
        q.step(false).unwrap();
    }
    assert_eq!(q.remaining(), 0);
}

#[test]
fn invalid_movements_and_overlapping_or_reversed_queues_are_rejected() {
    let dry = RoadSurface::DryAsphalt;
    for movement in [
        ThroughMovement { exit: 1, ..THROUGH },
        ThroughMovement { speed_m_s: f32::NAN, ..THROUGH },
        ThroughMovement { forward_xz: [0., -1.], ..THROUGH },
        ThroughMovement { forward_xz: [0., 2.], ..THROUGH },
    ] {
        assert!(SignalQueue::new(movement, SIGNAL, vec![car(-3., dry)]).is_err());
    }
    for positions in [[-3., -4.], [-10., -3.], [0., -10.]] {
        assert!(SignalQueue::new(THROUGH, SIGNAL, positions.map(|z| car(z, dry)).into()).is_err());
    }
    assert!(SignalQueue::new(THROUGH, Signal { green_steps: 90, ..SIGNAL }, vec![car(-3., dry)]).is_err());
}

#[test]
fn exit_reopening_in_the_margin_waits_for_the_next_green() {
    let mut q = SignalQueue::new(THROUGH, SIGNAL, vec![car(-2.55, RoadSurface::WetAsphalt)]).unwrap();
    let cycle = SIGNAL.cycle_steps();
    for tick in 1..=cycle + u64::from(SIGNAL.red_steps) {
        q.step(tick > cycle - u64::from(SIGNAL.entry_margin_steps)).unwrap();
        assert_eq!(q.passages()[0].released, None);
    }
    q.step(true).unwrap();
    assert_eq!(q.passages()[0].released, Some(cycle + u64::from(SIGNAL.red_steps) + 1));
}

#[test]
fn insufficient_green_for_entry_stops_the_trial() {
    let signal = Signal { red_steps: 120, green_steps: 1, entry_margin_steps: 0 };
    let mut q = SignalQueue::new(THROUGH, signal, vec![car(-2.55, RoadSurface::DryAsphalt)]).unwrap();
    let error = (0..240).find_map(|_| q.step(true).err());
    assert_eq!(error, Some("crossed the stop line without green and reserved space"));
    let stopped = q.states().next().unwrap().tick;
    assert_eq!(q.step(true), Err("queue stopped after invalid motion"));
    assert_eq!(q.states().next().unwrap().tick, stopped);
}

fn convoy(surface: RoadSurface) -> FlatApproach {
    FlatApproach {
        vertices: vec![[-5., 0., -1100.], [-5., 0., 400.], [5., 0., 400.], [5., 0., -1100.]],
        triangles: vec![[0, 1, 2], [0, 2, 3]],
        surface,
        centres_m: (0..8).map(|i| -30. - 20. * i as f32).chain((0..24).map(|i| -500. - 20. * i as f32)).collect(),
    }
}

#[test]
fn eight_of_thirty_two_arrive_at_speed_and_clear_without_losing_a_tick() {
    let signal = Signal { red_steps: 600, ..SIGNAL };
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        let road = convoy(surface);
        let starts = road.centres_m.clone();
        let mut q = SignalQueue::approaching(THROUGH, signal, road).unwrap();
        assert_eq!(q.states().count(), 0);
        let mut previous: Vec<_> = q.motions().collect();
        let mut promoted = None;
        let mut first_remaining = None;
        let mut minimum = f32::INFINITY;
        for tick in 1..=2 * signal.cycle_steps() {
            q.step(true).unwrap_or_else(|e| panic!("{surface:?} tick {tick}: {e}"));
            let now: Vec<_> = q.motions().collect();
            assert_eq!(now.len(), 32);
            for (i, (before, after)) in previous.iter().zip(&now).enumerate() {
                assert_eq!(after.tick, tick);
                assert!(!before.physical || after.physical);
                if !after.physical {
                    assert!((after.center_m[2] - (starts[i] + tick as f32 * 0.1)).abs() < 0.0001);
                    continue;
                }
                assert!(i < 8);
                if !before.physical {
                    promoted.get_or_insert(tick);
                    assert!(before.center_m[2] < -20.);
                    assert_eq!(before.velocity_m_s, [0., 0., 6.]);
                    assert_eq!(before.rolling_rad_s, [20.; 4]);
                    assert!(
                        Vec3::from_array(after.center_m).distance(Vec3::from_array(before.center_m) + Vec3::Z * 0.1)
                            < 0.0001
                    );
                    assert!(Vec3::from_array(after.velocity_m_s).distance(Vec3::Z * 6.) < 0.0001);
                    for wheel in after.wheel_velocity_m_s {
                        assert!(Vec3::from_array(wheel).distance(Vec3::Z * 6.) < 0.0001);
                    }
                    assert!(after.rolling_rad_s.iter().all(|v| (v - 20.).abs() < 0.001));
                }
            }
            let mut rear = f32::INFINITY;
            for car in q.states() {
                let (back, front) = bumpers(&car);
                minimum = minimum.min(rear - front);
                rear = back;
            }
            if tick == signal.cycle_steps() {
                first_remaining = Some(q.remaining());
            }
            previous = now;
        }
        println!(
            "{surface:?} first promotion {promoted:?}, remaining {first_remaining:?} then {}, last near exit {:?}, minimum gap {minimum:.3} m",
            q.remaining(),
            q.passages()[7].cleared
        );
        assert!(promoted.unwrap() > 1);
        assert!((25..32).contains(&first_remaining.unwrap()));
        assert!(minimum > 0.);
        assert_eq!(q.states().count(), 8);
        assert_eq!(q.remaining(), 24);
        assert!(q.passages()[..8].iter().all(|p| p.cleared.is_some()));
        assert!(q.passages()[8..].iter().all(|p| p.released.is_none()));
    }
}

#[test]
fn promotion_matches_a_running_chassis_on_a_translated_reverse_lane() {
    let mut road = convoy(RoadSurface::WetAsphalt);
    road.centres_m = vec![-24.];
    let lane = ThroughMovement { stop_xz: [1., 10.], forward_xz: [0., -1.], ..THROUGH };
    let mut control =
        RoadVehicle::new(road.vertices.clone(), road.triangles.clone(), [1., 34.], lane.forward_xz, road.surface)
            .unwrap();
    control.set_forward_speed(6.).unwrap();
    let mut q = SignalQueue::approaching(lane, SIGNAL, road).unwrap();
    for _ in 0..60 {
        let expected = control.step(DriverInput::default());
        q.step(false).unwrap();
        if let Some(actual) = q.states().next() {
            assert_eq!(actual.tick, expected.tick);
            assert!(Vec3::from_array(actual.center_m).distance(expected.center_m.into()) < 0.001);
            assert!(Vec3::from_array(actual.velocity_m_s).distance(expected.velocity_m_s.into()) < 0.0001);
            assert_eq!(actual.wheel_contacts, [true; 4]);
            return;
        }
    }
    panic!("failed to promote before braking");
}

#[test]
fn reject_unsafe_seeds_and_latch_missing_support_on_promotion() {
    for starts in [vec![], vec![-10.], vec![-30., -33.], vec![-30., f32::NAN]] {
        let mut road = convoy(RoadSurface::DryAsphalt);
        road.centres_m = starts;
        assert!(SignalQueue::approaching(THROUGH, SIGNAL, road).is_err());
    }
    let mut road = convoy(RoadSurface::DryAsphalt);
    road.vertices[0][1] = 0.01;
    assert!(SignalQueue::approaching(THROUGH, SIGNAL, road).is_err());
    let mut road = convoy(RoadSurface::DryAsphalt);
    for v in &mut road.vertices {
        v[0] += 20.;
    }
    let mut q = SignalQueue::approaching(THROUGH, SIGNAL, road).unwrap();
    assert_eq!((0..150).find_map(|_| q.step(true).err()), Some("unsupported road at promotion"));
    assert_eq!(q.step(true), Err("queue stopped after invalid motion"));
    assert!(q.passages().iter().all(|p| p.released.is_none()));
}

#[test]
fn distant_follower_promotes_against_a_stopped_leader_before_the_line_horizon() {
    let mut road = convoy(RoadSurface::WetAsphalt);
    road.centres_m = vec![-30., -90.];
    let mut q = SignalQueue::approaching(THROUGH, SIGNAL, road).unwrap();
    let mut promotions = Vec::new();
    for tick in 1..=SIGNAL.cycle_steps() {
        let before = q.motions().nth(1).unwrap();
        q.step(false).unwrap();
        let physical = q.states().count();
        if physical > promotions.len() {
            assert_eq!(physical, promotions.len() + 1);
            promotions.push(tick);
            if physical == 2 {
                let leader = q.states().next().unwrap();
                assert!(leader.velocity_m_s[2].abs() < 0.01);
                // The follower is still outside its own 18 m stop-line horizon.
                assert!(before.center_m[2] + 2.05 < -18.5);
                let gap = bumpers(&leader).0 - (before.center_m[2] + 2.05);
                assert!((19.8..=20.).contains(&gap));
            }
        }
    }
    assert_eq!(promotions.len(), 2);
    assert!(q.states().all(|s| s.velocity_m_s[2].abs() < 0.01 && bumpers(&s).1 < 0.));
    assert!(q.passages().iter().all(|p| p.released.is_none()));
}

#[path = "road_queue/crossing.rs"]
mod crossing;
