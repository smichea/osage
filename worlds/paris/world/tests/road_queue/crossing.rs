// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Observe patrols and controlled walkers after every regional movement step.
use super::{SIGNAL, THROUGH, convoy};
use bevy::{prelude::*, time::TimeUpdateStrategy};
use osage_world_module_api::{
    Discrete, EntityIds, IntentReceived, Joined, Left, Owner, Replicated, Schema, SessionKind, Tick, Volatile,
    osage_proto::{
        components::{Controller, ControllerKind},
        v0::Role,
    },
};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, TICK_HZ, WalkTick, Walkers, proto,
    road_queue::{Signal, SignalCrossing, SignalQueue, ThroughMovement},
    road_vehicle::RoadSurface,
    road_visit::{PassyDrive, PassyPlan, RoadVisit},
    types,
    walk::{RADIUS, Walk},
};
use prost::Message;
use std::{sync::Arc, time::Duration};

const PLAN: Signal = Signal { red_steps: 600, green_steps: 1740, ..SIGNAL };
const LANE: ThroughMovement = ThroughMovement { exit_m: 26., ..THROUGH };

fn regional_app(routes: Vec<[[f32; 2]; 2]>, surface: RoadSurface) -> App {
    let header = serde_json::json!({
        "cell": 0.5, "columns": 80, "rows": 272, "origin": [-20,-4],
        "start": [0,0,0], "patrols": routes,
    });
    let grid = Walk::parse(&header.to_string(), &vec![0; 80 * 272 * 4]).unwrap();
    let mut road = convoy(surface);
    for v in &mut road.vertices {
        if v[2] > 0. {
            v[2] = 500.;
        }
    }
    let queue = SignalQueue::approaching(LANE, PLAN, road).unwrap();
    let gate = SignalCrossing::new(queue, 0., 1.5).unwrap();
    crossing_app(grid, gate)
}

fn crossing_app(grid: Walk, gate: SignalCrossing) -> App {
    let mut app = regional_grid(grid, None, None);
    app.insert_resource(gate);
    app
}

fn regional_grid(grid: Walk, drive: Option<PassyDrive>, manifest_sha256: Option<[u8; 32]>) -> App {
    let spatial = drive.is_some();
    let module = FixedParisWalk(
        RoadVisit::new(
            ParisWorld {
                door: None,
                walk: Arc::new(grid),
                walkers: Walkers::default(),
                light_port: 0,
                horizon: 1.,
                manifest_sha256,
            },
            None,
        )
        .with_passy(drive),
    );
    let mut app = App::new();
    app.add_plugins(MinimalPlugins)
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs_f64(1. / f64::from(TICK_HZ))))
        .insert_resource(Schema::new(&module))
        .insert_resource(Tick(0))
        .init_resource::<EntityIds>()
        .add_message::<Joined>()
        .add_message::<Left>()
        .add_message::<IntentReceived>();
    if spatial {
        app.init_resource::<osage_world_module_api::InterestAnchors>()
            .add_plugins(osage_world_paris::SpatialParis(module));
    } else {
        app.add_plugins(module);
    }
    app
}

fn update(app: &mut App) {
    app.world_mut().resource_mut::<Tick>().0 += 1;
    app.update();
    assert_eq!(app.world().resource::<WalkTick>().substeps, 2);
}

#[derive(Resource)]
struct Trace {
    step: u64,
    previous: Vec<(u64, Vec2)>,
    crossed: [bool; 32],
    waited: [bool; 32],
    last_occupied: u64,
    first_clear_count: usize,
}

fn sample(
    gate: Res<SignalCrossing>,
    schema: Res<Schema>,
    people: Query<(&Replicated, &Transform, &Discrete)>,
    mut trace: ResMut<Trace>,
) {
    trace.step += 1;
    let tick = trace.step;
    let queue = gate.queue();
    assert_eq!(gate.failure(), None);
    assert_eq!(queue.motions().count(), 32);
    assert!(queue.motions().all(|m| m.tick == tick));
    let walker = schema.id(osage_world_paris::types::WALKER).unwrap();
    let mut now: Vec<_> = people
        .iter()
        .filter(|(_, _, d)| d.0.contains_key(&walker))
        .map(|(id, p, _)| (id.0, p.translation.xz()))
        .collect();
    now.sort_unstable_by_key(|p| p.0);
    assert_eq!(now.len(), 128);
    let reserved = queue.passages().iter().any(|p| p.released.is_some() && p.cleared.is_none());
    let car_inside = queue.states().any(|s| {
        let (rear, front) = super::bumpers(&s);
        rear < LANE.exit_m && front > 0.
    });
    let red = (tick - 1) % PLAN.cycle_steps() < u64::from(PLAN.red_steps);
    if !trace.previous.is_empty() {
        for (i, &(id, point)) in now.iter().enumerate() {
            let (prior_id, prior) = trace.previous[i];
            assert_eq!(id, prior_id);
            assert!(point.distance(prior) <= 1.4 / 60. + 0.00001);
            if i >= 32 {
                assert!(point.x > 5.);
                continue;
            }
            assert!(point.y > RADIUS && point.y < LANE.exit_m - RADIUS);
            let edge = 1.5 + RADIUS;
            let inside = prior.x.abs() <= edge;
            let swept = point.x.min(prior.x) <= edge && point.x.max(prior.x) >= -edge;
            if swept {
                assert!(!reserved && !car_inside, "walker {i} and car reserved the lane at {tick}");
                if !inside {
                    assert!(red && gate.walk_open(), "late entry at {tick}");
                }
                if tick <= PLAN.cycle_steps() {
                    trace.last_occupied = tick;
                }
            }
            trace.crossed[i] |= point.x > edge;
            trace.waited[i] |= !red && prior == point && (edge..edge + 0.03).contains(&point.x.abs());
        }
    }
    if tick == PLAN.cycle_steps() {
        trace.first_clear_count = 32 - queue.remaining();
    }
    trace.previous = now;
}

#[test]
fn regional_patrols_and_moving_cars_share_two_cycles() {
    // Thirty-one enter together. The final walker reaches the lane near
    // the end of red and is still inside at the first vehicle green.
    let routes: Vec<_> = (0..32)
        .map(|i| {
            let z = 1.25 + 0.75 * i as f32;
            [[if i == 31 { -15. } else { -6. }, z], [6., z]]
        })
        .chain((0..96).map(|i| {
            let z = 30.25 + i as f32;
            [[7., z], [12., z]]
        }))
        .collect();
    for surface in [RoadSurface::DryAsphalt, RoadSurface::WetAsphalt] {
        let mut app = regional_app(routes.clone(), surface);
        app.insert_resource(Trace {
            step: 0,
            previous: Vec::new(),
            crossed: [false; 32],
            waited: [false; 32],
            last_occupied: 0,
            first_clear_count: 0,
        });
        WalkTick::after_substep(&mut app, sample);
        for _ in 0..PLAN.cycle_steps() {
            update(&mut app);
            assert_eq!(app.world().resource::<WalkTick>().passer_steps, 256);
        }
        let trace = app.world().resource::<Trace>();
        let gate = app.world().resource::<SignalCrossing>();
        let queue = gate.queue();
        let first = queue.passages()[0].released.unwrap();
        println!(
            "{surface:?} occupied through {}, first release {first}, cleared {} then {}, final near exit {:?}",
            trace.last_occupied,
            trace.first_clear_count,
            32 - queue.remaining(),
            queue.passages()[7].cleared
        );
        assert!(trace.last_occupied > u64::from(PLAN.red_steps));
        assert_eq!(first, trace.last_occupied + 1);
        assert_eq!(trace.step, 2 * PLAN.cycle_steps());
        assert!(trace.crossed.into_iter().all(|v| v));
        assert!(trace.waited.into_iter().all(|v| v));
        assert!((1..8).contains(&trace.first_clear_count));
        assert_eq!(queue.remaining(), 24);
        assert_eq!(queue.states().count(), 8);
    }
}

#[test]
fn empty_crossing_still_advances_and_respects_downstream_closure() {
    let mut app = regional_app(Vec::new(), RoadSurface::DryAsphalt);
    app.world_mut().resource_mut::<SignalCrossing>().set_exit_clear(false);
    for _ in 0..310 {
        update(&mut app);
    }
    let gate = app.world().resource::<SignalCrossing>();
    assert_eq!(gate.failure(), None);
    assert_eq!(gate.queue().states().next().unwrap().tick, 620);
    assert!(gate.queue().passages().iter().all(|p| p.released.is_none()));
    app.world_mut().resource_mut::<SignalCrossing>().set_exit_clear(true);
    update(&mut app);
    assert_eq!(app.world().resource::<SignalCrossing>().queue().passages()[0].released, Some(621));
}

#[test]
fn short_green_keeps_walkers_waiting_until_the_rear_clears_on_red() {
    // At 1.4 m/s this patrol reaches the waiting line just after green begins.
    let mut app = regional_app(vec![[[-16., 8.], [6., 8.]]], RoadSurface::WetAsphalt);
    let signal = Signal { green_steps: 100, ..PLAN };
    let queue = SignalQueue::approaching(LANE, signal, convoy(RoadSurface::WetAsphalt)).unwrap();
    app.insert_resource(SignalCrossing::new(queue, 0., 1.5).unwrap());
    let walker = app.world().resource::<Schema>().id(osage_world_paris::types::WALKER).unwrap();
    let mut held_on_red = 0;
    let mut entered = false;
    for frame in 1..=550 {
        update(&mut app);
        let world = app.world_mut();
        let x = world
            .query::<(&Discrete, &Transform)>()
            .iter(world)
            .find(|(d, _)| d.0.contains_key(&walker))
            .unwrap()
            .1
            .translation
            .x;
        let gate = world.resource::<SignalCrossing>();
        assert_eq!(gate.failure(), None);
        if frame * 2 > signal.cycle_steps() {
            let first = gate.queue().passages()[0];
            assert_eq!(first.released, Some(601));
            assert!(first.entered.is_some());
            if first.cleared.is_none() {
                assert!(!gate.walk_open());
                assert!((-1.73..-1.7).contains(&x));
                held_on_red += 1;
            } else if x > -1.7 {
                assert!(gate.walk_open());
                entered = true;
            }
        }
    }
    assert!(held_on_red > 50 && entered);
}

#[test]
fn only_the_matching_level_holds_a_transverse_lane() {
    // Rotate the approach to +X and translate it. The same pedestrian
    // reaches its centreline during green at ground level in both runs.
    let lane = ThroughMovement { stop_xz: [-6., 18.], forward_xz: [1., 0.], ..LANE };
    for (ground, expected) in [(0., 717), (4., 601)] {
        let mut app = regional_app(vec![[[1., 3.], [1., 24.]]], RoadSurface::DryAsphalt);
        let mut road = convoy(RoadSurface::DryAsphalt);
        for p in &mut road.vertices {
            *p = [p[2] - 6., ground, 18. - p[0]];
        }
        let queue = SignalQueue::approaching(lane, PLAN, road).unwrap();
        app.insert_resource(SignalCrossing::new(queue, ground, 1.5).unwrap());
        for _ in 0..370 {
            update(&mut app);
        }
        let gate = app.world().resource::<SignalCrossing>();
        assert_eq!(gate.failure(), None);
        assert_eq!(gate.queue().passages()[0].released, Some(expected));
    }
}

const PASSY_HALF: Vec2 = Vec2::new(0.98, 2.05);

#[derive(Clone, Copy)]
struct PassySample {
    delta: Vec2,
    right: Vec2,
}

impl PassySample {
    fn clearance(self) -> f32 {
        let local = Vec2::new(self.delta.dot(self.right), self.delta.perp_dot(self.right));
        (local.abs() - PASSY_HALF).max(Vec2::ZERO).length() - RADIUS
    }

    fn through(self, next: Self) -> f32 {
        // At time t, the start distance can shrink by at most t * travel.
        // From the end it can shrink by (1 - t) * travel. Average both bounds.
        let yaw = self.right.perp_dot(next.right).atan2(self.right.dot(next.right)).abs();
        let travel = self.delta.distance(next.delta) + PASSY_HALF.length() * yaw;
        0.5 * (self.clearance() + next.clearance() - travel)
    }
}

#[test]
fn passy_intervals_detect_translation_and_rotation_between_clear_poses() {
    let a = PassySample { delta: Vec2::new(1.7, 0.), right: Vec2::X };
    let b = PassySample { delta: -a.delta, ..a };
    let c = PassySample { right: -a.right, ..a };
    assert!(a.clearance() > 0.5 && b.clearance() > 0.5 && c.clearance() > 0.5);
    assert!(a.through(b) <= 0. && a.through(c) <= 0.);
    assert!(a.through(a) > 0.5);
}

#[derive(Resource)]
struct PassyTrace {
    previous: [Option<PassySample>; 8],
    intervals: u64,
    swept: f32,
    clearance: f32,
    start: Vec2,
    across: Vec2,
    step: u64,
    furthest: f32,
    occupied_window: u32,
    changes: Vec<(u64, bool)>,
}

fn passy_step(
    gate: Res<SignalCrossing>,
    schema: Res<Schema>,
    people: Query<(&Transform, &Discrete), With<Replicated>>,
    mut trace: ResMut<PassyTrace>,
) {
    let walker = schema.id(osage_world_paris::types::WALKER).unwrap();
    let mut patrol = people.iter().filter(|(_, d)| d.0.contains_key(&walker));
    let at = patrol.next().unwrap().0.translation.xz() - trace.start;
    assert!(patrol.next().is_none());
    measure_clearance(&gate, &mut trace, at);
}

fn measure_clearance(gate: &SignalCrossing, trace: &mut PassyTrace, at: Vec2) {
    trace.step += 1;
    let step = trace.step;
    assert_eq!(gate.failure(), None);
    let center = trace.start + trace.across * 5.7;
    for (slot, state) in gate.queue().states().enumerate() {
        let heading = Quat::from_array(state.rotation_xyzw) * Vec3::Z;
        let right = heading.cross(Vec3::Y).normalize().xz();
        let delta = trace.start + at - Vec3::from_array(state.center_m).xz();
        let sample = PassySample { delta, right };
        let clearance = sample.clearance();
        assert!(clearance > 0., "pedestrian overlap at step {step}, slot {slot}");
        if let Some(previous) = trace.previous[slot].replace(sample) {
            let bound = previous.through(sample);
            assert!(bound > 0., "unresolved approach ending at step {step}, slot {slot}: {bound}");
            trace.intervals += 1;
            trace.swept = trace.swept.min(bound);
        }
        trace.clearance = trace.clearance.min(clearance);
        let offset = (Vec3::from_array(state.center_m).xz() - center).dot(right);
        assert!((offset - 1.8).abs() < 0.1, "wrong side or heading at {step}: {offset}");
    }
    let progress = at.dot(trace.across);
    trace.furthest = trace.furthest.max(progress);
    if (600..630).contains(&step) && (progress - 7.5).abs() <= 1.5 + RADIUS {
        trace.occupied_window += 1;
    }
    assert!(at.perp_dot(trace.across).abs() < 1.);
    if gate.queue().passages().iter().any(|car| car.released.is_some() && car.cleared.is_none()) {
        assert!(!gate.walk_open());
        assert!((progress - 7.5).abs() > 1.5 + RADIUS);
    }
    if trace.changes.last().is_none_or(|&(_, open)| open != gate.walk_open()) {
        trace.changes.push((step, gate.walk_open()));
    }
}

#[test]
#[ignore = "set PASSY_MANIFEST to the combined S6 walk"]
fn passy_signal() {
    passy_trial(PassyPlan::Solo);
}

#[test]
#[ignore = "set PASSY_MANIFEST to the combined S6 walk"]
fn passy_convoy() {
    passy_trial(PassyPlan::Convoy);
}

#[test]
#[ignore = "set PASSY_MANIFEST to the combined S6 walk"]
fn passy_encounter() {
    passy_trial(PassyPlan::Encounter);
}

fn passy_trial(plan: PassyPlan) {
    use serde_json::{Value, json};
    use std::{fs, path::PathBuf};
    let path = PathBuf::from(std::env::var_os("PASSY_MANIFEST").unwrap());
    fn digest(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        use std::fmt::Write;
        Sha256::digest(bytes).iter().fold(String::new(), |mut output, b| {
            write!(output, "{b:02x}").unwrap();
            output
        })
    }
    let bytes = fs::read(&path).unwrap();
    let pin = digest(&bytes);
    assert_eq!(path.file_stem().unwrap().to_str().unwrap(), pin);
    let manifest: Value = serde_json::from_slice(&bytes).unwrap();
    let read = |key: &str| {
        let file = &manifest["files"][key];
        let bytes = fs::read(path.parent().unwrap().parent().unwrap().join(file["path"].as_str().unwrap())).unwrap();
        assert_eq!(digest(&bytes), file["sha256"]);
        bytes
    };
    let route: Value = serde_json::from_slice(&read("route")).unwrap();
    let targets: Vec<[f32; 2]> = serde_json::from_value(route["passy_walk_xz"].clone()).unwrap();
    let [start, end] = [targets[3], targets[4]].map(Vec2::from);
    assert!((start.distance(end) - 11.4).abs() < 0.01);
    let across = (end - start).normalize();
    let forward = -across.perp();
    let stop = start + across * 7.5 - forward * 3.;
    let lane = ThroughMovement { stop_xz: stop.to_array(), forward_xz: forward.to_array(), exit_m: 6., ..THROUGH };
    let contact: Value = serde_json::from_slice(&read("contact")).unwrap();
    let street = contact["shapes"].as_array().unwrap().iter().find(|s| s["name"] == "collider/passy-avenue").unwrap();
    let positions: Vec<f32> = serde_json::from_value(street["positions"].clone()).unwrap();
    let indices: Vec<u32> = serde_json::from_value(street["indices"].clone()).unwrap();
    assert_eq!(positions.len() % 3, 0);
    assert_eq!(indices.len() % 3, 0);
    let mut header: Value = serde_json::from_slice(&read("walkHeader")).unwrap();
    header["patrols"] = json!([[targets[3], targets[4]]]);
    let heights = read("walkHeights");
    if plan != PassyPlan::Solo {
        let mesh = (positions.as_chunks::<3>().0.to_vec(), indices.as_chunks::<3>().0.to_vec());
        let drive = PassyDrive::new("probe".into(), [targets[3], targets[4]], mesh, plan).unwrap();
        let grid = Walk::parse(&header.to_string(), &heights).unwrap();
        use sha2::{Digest, Sha256};
        let manifest = (plan == PassyPlan::Encounter).then(|| Sha256::digest(&bytes).into());
        let mut app = regional_grid(grid, Some(drive), manifest);
        app.insert_resource(PassyTrace {
            previous: [None; 8],
            intervals: 0,
            swept: f32::INFINITY,
            clearance: f32::INFINITY,
            start,
            across,
            step: 0,
            furthest: 0.,
            occupied_window: 0,
            changes: vec![],
        });
        app.insert_resource(ConvoyTrace {
            axis: Vec3::new(forward.x, 0., forward.y),
            min_gap: f32::INFINITY,
            min_load: f32::INFINITY,
            max_tilt: 0.,
        });
        if plan == PassyPlan::Encounter {
            controlled_encounter(&mut app, start, across);
            return;
        }
        WalkTick::after_substep(&mut app, (passy_step, measure_convoy));
        for cycle in 1..=2 {
            for _ in 0..720 {
                update(&mut app);
            }
            let gate = app.world().resource::<SignalCrossing>();
            println!("cycle {cycle}: {:?}", gate.queue().passages());
            assert_eq!(gate.queue().remaining(), 8 - 4 * cycle);
        }
        let queue = app.world().resource::<SignalCrossing>().queue();
        assert_eq!(queue.remaining(), 0);
        for _ in 0..300 {
            update(&mut app);
        }
        {
            use osage_world_module_api::{Reach, ReplicatedVisibility};
            let schema = app.world().resource::<Schema>();
            let vehicle = schema.id("paris.road_vehicle/1").unwrap();
            let signal = schema.id("paris.passy_signal/1").unwrap();
            let world = app.world_mut();
            let mut cars = 0;
            let mut carriers = 0;
            for (info, visibility) in world.query::<(&Discrete, &ReplicatedVisibility)>().iter(world) {
                if info.0.contains_key(&vehicle) {
                    cars += 1;
                    if info.0.contains_key(&signal) {
                        carriers += 1;
                        assert_eq!(visibility.reach, Reach::Global);
                    } else {
                        assert_eq!(visibility.reach, Reach::Nearby);
                    }
                }
            }
            assert_eq!((cars, carriers), (8, 1));
        }
        let trace = app.world().resource::<ConvoyTrace>();
        let patrol = app.world().resource::<PassyTrace>();
        let queue = app.world().resource::<SignalCrossing>().queue();
        println!(
            "changes {:?}, furthest {} m, min gap {} m, min load {} N, max tilt {} degrees",
            patrol.changes, patrol.furthest, trace.min_gap, trace.min_load, trace.max_tilt
        );
        println!("Passy pedestrian clearance {} m across {} steps", patrol.clearance, patrol.step);
        assert!(patrol.clearance.is_finite());
        assert_eq!(patrol.intervals, 8 * 3479);
        println!("Passy interval bound {} m across {} pairs", patrol.swept, patrol.intervals);
        assert!(trace.min_gap > 0. && trace.min_load > 0. && patrol.furthest > 11.);
        assert!(queue.states().all(|s| Vec3::from_array(s.velocity_m_s).length() < 0.05));
        return;
    }
    for red_steps in [600, 480] {
        let car = osage_world_paris::road_vehicle::RoadVehicle::new(
            positions.as_chunks::<3>().0.to_vec(),
            indices.as_chunks::<3>().0.to_vec(),
            (stop - forward * 2.55).to_array(),
            lane.forward_xz,
            RoadSurface::DryAsphalt,
        )
        .unwrap();
        let plan = Signal { red_steps, green_steps: 120, ..SIGNAL };
        let queue = SignalQueue::new(lane, plan, vec![car]).unwrap();
        let gate = SignalCrossing::new(queue, -0.65, 1.5).unwrap();
        let grid = Walk::parse(&header.to_string(), &heights).unwrap();
        let mut app = crossing_app(grid, gate);
        app.insert_resource(PassyTrace {
            previous: [None; 8],
            intervals: 0,
            swept: f32::INFINITY,
            clearance: f32::INFINITY,
            start,
            across,
            step: 0,
            furthest: 0.,
            occupied_window: 0,
            changes: vec![],
        });
        WalkTick::after_substep(&mut app, passy_step);
        for _ in 0..510 {
            update(&mut app);
        }
        let trace = app.world().resource::<PassyTrace>();
        let car = app.world().resource::<SignalCrossing>().queue().passages()[0];
        println!("Passy {:?}, farthest {}, {:?}", trace.changes, trace.furthest, car);
        assert!(trace.furthest > 11.);
        if red_steps == 600 {
            // The returning walker still occupies the lane during the release window.
            assert_eq!(trace.occupied_window, 30);
            assert_eq!(car.released, None);
            assert_eq!(trace.changes, [(1, true), (601, false), (721, true)]);
            continue;
        }
        assert_eq!(car.released, Some(481));
        assert!(car.entered.unwrap() <= plan.cycle_steps());
        let clear = car.cleared.unwrap();
        assert!(clear > plan.cycle_steps());
        assert_eq!(trace.changes, [(1, true), (481, false), (clear + 1, true)]);
        if let Some(out) = std::env::var_os("PASSY_SIGNAL_TRACE") {
            let replay = json!({"manifest":pin,"changes":trace.changes,"cleared":clear});
            fs::write(out, replay.to_string()).unwrap();
        }
    }
}

#[derive(Resource)]
struct ConvoyTrace {
    axis: Vec3,
    min_gap: f32,
    min_load: f32,
    max_tilt: f32,
}

fn measure_convoy(gate: Res<SignalCrossing>, mut trace: ResMut<ConvoyTrace>) {
    let axis = trace.axis;
    let mut rear = f32::INFINITY;
    assert_eq!(gate.queue().states().count(), 8);
    for s in gate.queue().states() {
        let q = Quat::from_array(s.rotation_xyzw);
        let extent = 0.32 * axis.dot(q * Vec3::Y).abs()
            + [(0.70, 2.05), (0.88, 1.70)]
                .into_iter()
                .map(|(x, z)| x * axis.dot(q * Vec3::X).abs() + z * axis.dot(q * Vec3::Z).abs())
                .fold(0., f32::max);
        let center = axis.dot(Vec3::from_array(s.center_m));
        trace.min_gap = trace.min_gap.min(rear - center - extent);
        rear = center - extent;
        assert!(s.wheel_contacts.into_iter().all(|v| v));
        trace.min_load = s.wheel_loads_n.into_iter().fold(trace.min_load, f32::min);
        trace.max_tilt = trace.max_tilt.max((q * Vec3::Y).angle_between(Vec3::Y).to_degrees());
    }
}

fn join_walker(app: &mut App) {
    app.world_mut().write_message(Joined {
        session: 1,
        kind: SessionKind::Human,
        role: Role::Player,
        controller: Controller {
            kind: ControllerKind::Human.into(),
            per_world_id: "crossing".into(),
            ..Default::default()
        },
    });
}

fn controlled_encounter(app: &mut App, start: Vec2, across: Vec2) {
    // Check the actual replicated component after both substeps. The wet
    // midpoint is crossed at 32.7 s and passed again just after 86 2/3 s.
    app.add_systems(PostUpdate, |tick: Res<Tick>, schema: Res<Schema>, controls: Query<&Volatile>| {
        let sound = schema.id(types::ROAD_SOUND).unwrap();
        let mut count = 0;
        for bytes in controls.iter().filter_map(|v| v.0.get(&sound)) {
            let sample = proto::RoadSound::decode(bytes.as_slice()).unwrap();
            assert_eq!(sample.tick, tick.0 * 2);
            assert_eq!(sample.wet, (981..=2600).contains(&(tick.0 % 3600)));
            count += 1;
        }
        assert_eq!(count, 8);
    });
    // Let the patrol alone use a whole cycle. It cannot start this scenario.
    for _ in 0..720 {
        update(app);
    }
    assert!(app.world().resource::<SignalCrossing>().queue().passages().iter().all(|p| p.released.is_none()));
    join_walker(app);
    update(app);
    let world = app.world_mut();
    let entity = world.query_filtered::<Entity, With<Owner>>().single(world).unwrap();
    world.get_mut::<Transform>(entity).unwrap().translation = Vec3::new(start.x, -0.5, start.y);
    let type_id = world.resource::<Schema>().id(types::WALK_STEPS).unwrap();
    let pose = world.resource::<Schema>().id(types::WALK_POSE).unwrap();
    WalkTick::after_substep(
        app,
        |gate: Res<SignalCrossing>, players: Query<&Transform, With<Owner>>, mut trace: ResMut<PassyTrace>| {
            let at = players.single().unwrap().translation.xz() - trace.start;
            measure_clearance(&gate, &mut trace, at);
        },
    );
    let mut sequence = 0;
    let mut run = |app: &mut App| {
        let stride =
            proto::Stroll { forward: 1., heading: (-across.x).atan2(-across.y), run: true, ..Default::default() };
        let packet = proto::WalkSteps { first: sequence + 1, steps: vec![stride; 24] };
        sequence += 24;
        app.world_mut().write_message(IntentReceived {
            session: 1,
            entity,
            type_id,
            sequence,
            value: packet.encode_to_vec(),
        });
        for _ in 0..12 {
            update(app);
        }
        let bytes = &app.world().get::<Volatile>(entity).unwrap().0[&pose];
        let ack = proto::WalkPose::decode(bytes.as_slice()).unwrap();
        assert_eq!(ack.applied, sequence);
        Vec2::new(ack.x, ack.z)
    };
    // Joining consumed the first tick of 240 walking ticks.
    for _ in 0..239 {
        update(app);
    }
    for _ in 0..3 {
        run(app);
    }
    let held = run(app);
    assert!((5.7..5.8).contains(&held.distance(start)));
    assert_eq!(run(app), held);
    // Five batches used 60 of the 480 vehicle ticks.
    for _ in 0..420 {
        update(app);
    }
    assert!(app.world().resource::<SignalCrossing>().queue().remaining() < 8);
    for _ in 0..4 {
        run(app);
    }
    let trace = app.world().resource::<PassyTrace>();
    assert!(trace.furthest > 11. && trace.clearance < 1.);
    assert_eq!(trace.changes, [(1, true), (479, false), (1439, true)]);
    assert_eq!(trace.intervals, 8 * (trace.step - 1));
    println!(
        "Passy encounter {} steps, {} intervals, clearance {}, bound {}, changes {:?}",
        trace.step, trace.intervals, trace.clearance, trace.swept, trace.changes
    );
    // Continue through residual water, fully dry asphalt and the wrap.
    while app.world().resource::<Tick>().0 < 3600 {
        update(app);
    }
    assert_eq!(app.world().resource::<SignalCrossing>().queue().remaining(), 0);
}

#[test]
fn controlled_entry_on_either_side_of_the_phase_change() {
    for admitted in [true, false] {
        let mut app = regional_app(Vec::new(), RoadSurface::DryAsphalt);
        join_walker(&mut app);
        for _ in 0..if admitted { 299 } else { 300 } {
            update(&mut app);
        }
        let world = app.world_mut();
        let entity = world.query_filtered::<Entity, With<Owner>>().single(world).unwrap();
        let start = Vec3::new(-1.51 - RADIUS, 0., 5.);
        world.get_mut::<Transform>(entity).unwrap().translation = start;
        let type_id = world.resource::<Schema>().id(types::WALK_STEPS).unwrap();
        let pose = world.resource::<Schema>().id(types::WALK_POSE).unwrap();
        let stride = |app: &mut App, first| {
            let steps = vec![proto::Stroll { right: 1., ..Default::default() }; 2];
            app.world_mut().write_message(IntentReceived {
                session: 1,
                entity,
                type_id,
                sequence: first + 1,
                value: proto::WalkSteps { first, steps }.encode_to_vec(),
            });
            update(app);
            let bytes = &app.world().get::<Volatile>(entity).unwrap().0[&pose];
            let ack = proto::WalkPose::decode(bytes.as_slice()).unwrap();
            assert_eq!(ack.applied, first + 1);
            assert_eq!(ack.x, app.world().get::<Transform>(entity).unwrap().translation.x);
            ack.x
        };
        let x = stride(&mut app, 1);
        let release = |app: &App| app.world().resource::<SignalCrossing>().queue().passages()[0].released;
        if admitted {
            assert!(x > -1.5 - RADIUS);
            for _ in 0..30 {
                update(&mut app);
                assert_eq!(release(&app), None);
            }
            for i in 1..=80 {
                let x = stride(&mut app, 2 * i + 1);
                if x <= 1.5 + RADIUS {
                    assert_eq!(release(&app), None);
                }
            }
            assert!(release(&app).is_some());
        } else {
            assert_eq!(x, start.x);
            assert_eq!(release(&app), Some(601));
        }
    }
}
