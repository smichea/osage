// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Isolated private delivery fixture. No schema registration or transport.
use super::*;
use osage_world_module_api::{
    Discrete, Replicated,
    osage_proto::v0::{Component, EntityEnter, Intent},
};

// Supplied by the coordinator. Rotate on transfer, reconnection or replacement,
// including a return to the original owner. Never derive it from a pose.
#[derive(Clone, Copy, PartialEq, Eq)]
struct Route {
    actor: u64,
    session: u64,
    generation: u64,
    role: Role,
    principal: &'static str,
}

#[derive(Clone, PartialEq, Message)]
struct Advisory {
    #[prost(uint64, tag = "1")]
    actor: u64,
    #[prost(uint64, tag = "2")]
    session: u64,
    #[prost(uint64, tag = "3")]
    generation: u64,
    #[prost(uint64, tag = "4")]
    tick: u64,
    #[prost(uint64, tag = "5")]
    applied: u64,
    #[prost(uint64, tag = "6")]
    tail: u64,
}

#[derive(Clone, Copy)]
struct Grant {
    entity: Entity,
    route: Route,
    start: u64,
    inherited_through: u64,
}

impl Grant {
    fn open(world: &World, entity: Entity, route: Route) -> Option<Self> {
        let grant = Self::bind(world, entity, route)?;
        (grant.queue(world, route)?.pending_count() == 0).then_some(grant)
    }

    fn replace(self, world: &World, next: Route) -> Option<Self> {
        if next.actor != self.route.actor || next.generation <= self.route.generation {
            return None;
        }
        Self::bind(world, self.entity, next)
    }

    // Snapshot once at binding. Later arrivals cannot move this boundary.
    fn bind(world: &World, entity: Entity, route: Route) -> Option<Self> {
        let mut grant = Self { entity, route, start: world.resource::<Tick>().0, inherited_through: 0 };
        grant.inherited_through = grant.queue(world, route)?.admitted_through();
        Some(grant)
    }

    fn eligible(self, tick: u64, applied: u64) -> bool {
        tick > self.start && applied >= self.inherited_through
    }

    fn queue(self, world: &World, active: Route) -> Option<&super::super::Authority> {
        let e = self.entity;
        if active != self.route
            || active.role != Role::Player
            || active.generation == 0
            || active.principal.is_empty()
            || world.get::<checkpoint::WalkerProxy>(e).is_some()
            || world.get::<Replicated>(e)?.0 != active.actor
            || world.get::<Owner>(e)?.0 != active.session
        {
            return None;
        }
        let controller = world.get::<Discrete>(e)?.get::<components::Controller>(world.resource::<Ids>().controller)?;
        (controller.per_world_id == active.principal).then_some(&world.get::<Striding>(e)?.steps)
    }

    fn sample(self, world: &World, active: Route) -> Option<Advisory> {
        let queue = self.queue(world, active)?;
        let tick = world.resource::<Tick>().0;
        let pose = world.get::<Volatile>(self.entity)?.get::<proto::WalkPose>(world.resource::<Ids>().walk_pose)?;
        if !self.eligible(tick, queue.applied)
            || queue.pending_count() == 0
            || pose.applied != queue.applied
            || pose.admitted_through.is_some()
        {
            return None;
        }
        Some(Advisory {
            actor: active.actor,
            session: active.session,
            generation: active.generation,
            tick,
            applied: pose.applied,
            tail: queue.admitted_through(),
        })
    }

    // Revalidate the queued sample just before writing to one continuing session.
    fn dispatch(self, world: &World, active: Route, reader: Route, pending: &Advisory) -> Option<Vec<u8>> {
        (reader == active && self.sample(world, active).as_ref() == Some(pending)).then(|| pending.encode_to_vec())
    }
}

fn receive(bytes: &[u8], reader: Route, tick: u64, pose: &proto::WalkPose) -> Option<u64> {
    let a = Advisory::decode(bytes).ok()?;
    (reader.role == Role::Player
        && reader.generation != 0
        && (a.actor, a.session, a.generation) == (reader.actor, reader.session, reader.generation)
        && a.tick == tick
        && a.applied == pose.applied
        && a.tail > a.applied
        && a.tail - a.applied <= 48)
        .then_some(a.tail)
}

fn joined() -> (App, Grant) {
    let mut app = region(1);
    join(&mut app);
    let entity = walker(&mut app);
    let route = Route { actor: 2, session: SESSION, generation: 1, role: Role::Player, principal: "shadow-walker" };
    let grant = Grant::open(app.world(), entity, route).unwrap();
    assert!(grant.sample(app.world(), route).is_none());
    send(&mut app, 1, &[proto::Stroll::default(); 8]);
    tick(&mut app);
    (app, grant)
}

// Include the public volatile values just as a late entity entry would.
fn entry(world: &World, entity: Entity) -> EntityEnter {
    let components = world
        .get::<Volatile>(entity)
        .unwrap()
        .0
        .iter()
        .map(|(&kind, value)| Component { r#type: kind, value: value.clone() })
        .collect();
    EntityEnter {
        entity: world.get::<Replicated>(entity).unwrap().0,
        components,
        snapshot_tick: Some(world.resource::<Tick>().0),
    }
}

#[test]
fn controller_copy_leaves_shared_pose_and_late_entry_unchanged() {
    let (app, grant) = joined();
    let w = app.world();
    let owner = grant.route;
    let before = entry(w, grant.entity);
    let sample = grant.sample(w, owner).unwrap();
    let pose = w.get::<Volatile>(grant.entity).unwrap().get::<proto::WalkPose>(w.resource::<Ids>().walk_pose).unwrap();
    assert_eq!((pose.applied, pose.admitted_through), (2, None));
    for reader in [
        Route { role: Role::Observer, ..owner },
        Route { session: SESSION + 1, ..owner },
        Route { actor: 3, ..owner },
        Route { principal: "other", ..owner },
        Route { generation: 2, ..owner },
    ] {
        assert!(grant.dispatch(w, owner, reader, &sample).is_none());
    }
    let bytes = grant.dispatch(w, owner, owner, &sample).unwrap();
    assert_eq!(receive(&bytes, owner, sample.tick, &pose), Some(8));
    assert_eq!(receive(&bytes, owner, sample.tick + 1, &pose), None);
    assert_eq!(receive(&bytes, owner, sample.tick, &proto::WalkPose { applied: 3, ..pose }), None);
    assert_eq!(entry(w, grant.entity).encode_to_vec(), before.encode_to_vec());
    assert!(Grant::open(w, grant.entity, owner).is_none());
    println!("controller advisory {} bytes at tick {}", bytes.len(), sample.tick);
}

#[test]
fn owner_change_after_receive_preserves_only_the_accepted_prefix() {
    let (mut app, grant) = joined();
    let before = snapshot(&mut app);
    assert_eq!((before.applied, before.pending.len()), (2, 6));
    // The region already emitted the old owner's message. The world has
    // not yet consumed it when the session binding changes.
    send(&mut app, 7, &[proto::Stroll { forward: -1., ..Default::default() }; 6]);
    app.world_mut().entity_mut(grant.entity).insert(Owner(SESSION + 1));
    tick(&mut app);
    let after = snapshot(&mut app);
    assert_eq!(after.applied, 4);
    assert_eq!(after.pending, before.pending[2..]);
}

#[test]
fn owner_replacement_drops_pending_and_delayed_copies() {
    let (mut app, grant) = joined();
    let owner = grant.route;
    let sample = grant.sample(app.world(), owner).unwrap();
    let bytes = grant.dispatch(app.world(), owner, owner, &sample).unwrap();
    let next = Route { session: SESSION + 1, generation: 2, ..owner };
    app.world_mut().entity_mut(grant.entity).insert(Owner(next.session));
    assert!(grant.dispatch(app.world(), owner, owner, &sample).is_none());
    assert!(grant.dispatch(app.world(), next, next, &sample).is_none());
    assert!(Grant::open(app.world(), grant.entity, next).is_none());
    let pose = pose(sample.applied, Vec3::ZERO);
    assert_eq!(receive(&bytes, next, sample.tick, &pose), None);
    for _ in 0..3 {
        tick(&mut app);
    }
    let new_grant = Grant::open(app.world(), grant.entity, next).unwrap();
    assert!(new_grant.sample(app.world(), next).is_none());
    let type_id = app.world().resource::<Ids>().walk_steps;
    app.world_mut().write_message(IntentReceived {
        session: next.session,
        entity: grant.entity,
        type_id,
        sequence: 14,
        value: proto::WalkSteps { first: 9, steps: vec![proto::Stroll::default(); 6] }.encode_to_vec(),
    });
    tick(&mut app);
    let fresh = new_grant.sample(app.world(), next).unwrap();
    assert_eq!((fresh.applied, fresh.tail), (10, 14));
    assert!(new_grant.dispatch(app.world(), next, owner, &fresh).is_none());
    assert!(new_grant.dispatch(app.world(), next, next, &fresh).is_some());
    tick(&mut app);
    assert!(new_grant.dispatch(app.world(), next, next, &fresh).is_none());
}

#[test]
fn transfer_and_return_reject_the_previous_generation() {
    let (mut app, grant) = joined();
    let owner = grant.route;
    let sample = grant.sample(app.world(), owner).unwrap();
    let bytes = grant.dispatch(app.world(), owner, owner, &sample).unwrap();
    let cut = snapshot(&mut app);
    checkpoint::set_role(app.world_mut(), grant.entity, WalkerRole::Proxy).unwrap();
    assert!(grant.dispatch(app.world(), owner, owner, &sample).is_none());
    let mut peer = region(101);
    tick(&mut peer);
    restore(&mut peer, &cut.encode_to_vec());
    let remote = walker(&mut peer);
    assert!(Grant::open(peer.world(), remote, Route { generation: 2, ..owner }).is_none());
    checkpoint::set_role(app.world_mut(), grant.entity, WalkerRole::Simulator).unwrap();
    let returned = Route { generation: 3, ..owner };
    assert!(grant.dispatch(app.world(), returned, returned, &sample).is_none());
    assert_eq!(receive(&bytes, returned, sample.tick, &pose(sample.applied, Vec3::ZERO)), None);
    assert_eq!(snapshot(&mut app), cut);
}

#[test]
fn receiver_requires_valid_bounds_and_the_exact_controller_sample() {
    let (mut app, grant) = joined();
    let owner = grant.route;
    let sample = grant.sample(app.world(), owner).unwrap();
    let bytes = grant.dispatch(app.world(), owner, owner, &sample).unwrap();
    let pose = pose(sample.applied, Vec3::ZERO);
    for reader in [
        Route { actor: 3, ..owner },
        Route { session: SESSION + 1, ..owner },
        Route { role: Role::Observer, ..owner },
        Route { generation: 0, ..owner },
    ] {
        assert_eq!(receive(&bytes, reader, sample.tick, &pose), None);
    }
    for tail in [0, sample.applied, sample.applied + 49] {
        let invalid = Advisory { tail, ..sample.clone() }.encode_to_vec();
        assert_eq!(receive(&invalid, owner, sample.tick, &pose), None);
    }
    assert_eq!(receive(&bytes[..1], owner, sample.tick, &pose), None);
    let controller = app.world().resource::<Ids>().controller;
    app.world_mut().get_mut::<Discrete>(grant.entity).unwrap().set(
        controller,
        &components::Controller {
            kind: components::ControllerKind::Human.into(),
            per_world_id: "replacement".into(),
            ..Default::default()
        },
    );
    assert!(grant.dispatch(app.world(), owner, owner, &sample).is_none());
}

// A returned home actor becomes a proxy immediately after capture. Only the
// coordinator's validated save can authorize sampling its sealed queue.
#[cfg(unix)]
pub(crate) struct HomeGrant(Grant);

#[cfg(unix)]
impl HomeGrant {
    pub(crate) fn open(app: &mut App, actor: u64, generation: u64) -> Self {
        let entity = walker(app);
        let route = Route { actor, session: SESSION, generation, role: Role::Player, principal: "shadow-walker" };
        Self(Grant::open(app.world(), entity, route).unwrap())
    }

    // A home proxy has no local queue authority. Bind the successor to
    // the immutable inherited suffix of the confirmed replacement image.
    pub(crate) fn successor(&self, world: &World, image: &Snapshot, session: u64, generation: u64) -> Self {
        let old = self.0;
        assert_eq!(world.get::<Owner>(old.entity).unwrap().0, session);
        assert!(generation > old.route.generation && session != old.route.session);
        assert_eq!(image.actor, old.route.actor);
        assert_eq!(image.controller.per_world_id, old.route.principal);
        let queue = super::super::Authority::from_queue(image.applied, &image.pending).unwrap();
        Self(Grant {
            route: Route { session, generation, ..old.route },
            start: image.tick,
            inherited_through: queue.admitted_through(),
            ..old
        })
    }

    pub(crate) fn encode(&self, image: &Snapshot, session: u64, generation: u64) -> Option<Vec<u8>> {
        let route = self.0.route;
        if (image.actor, session, generation) != (route.actor, route.session, route.generation)
            || image.controller.per_world_id != route.principal
            || !self.0.eligible(image.tick, image.applied)
            || image.pending.is_empty()
        {
            return None;
        }
        let queue = super::super::Authority::from_queue(image.applied, &image.pending)?;
        Some(
            Advisory {
                actor: image.actor,
                session,
                generation,
                tick: image.tick,
                applied: queue.applied,
                tail: queue.admitted_through(),
            }
            .encode_to_vec(),
        )
    }

    pub(crate) fn check_pose(&self, world: &World, image: &Snapshot, private: Option<&[u8]>) -> (u32, Vec<u8>) {
        let kind = world.resource::<Ids>().walk_pose;
        let public = &world.get::<Volatile>(self.0.entity).unwrap().0[&kind];
        let feet = transform_from_proto(&image.transform).translation;
        assert_eq!(*public, pose(image.applied, feet).encode_to_vec());
        let published = proto::WalkPose::decode(public.as_slice()).unwrap();
        assert!(published.admitted_through.is_none());
        if let Some(bytes) = private {
            let route = self.0.route;
            let expected = image.applied + image.pending.len() as u64;
            assert_eq!(receive(bytes, route, image.tick, &published), Some(expected));
            assert_eq!(receive(bytes, route, image.tick + 1, &published), None);
            assert_eq!(receive(bytes, Route { session: 9, ..route }, image.tick, &published), None);
        }
        (kind, public.clone())
    }
}

#[cfg(unix)]
#[test]
fn continuous_input_never_exposes_the_inherited_suffix() {
    let (mut app, old) = joined();
    let entity = old.entity;
    let next = Route { session: 10, generation: 2, ..old.route };
    assert!(old.replace(app.world(), next).is_none());
    app.world_mut().entity_mut(entity).insert(Owner(next.session));
    assert!(old.replace(app.world(), Route { generation: 1, ..next }).is_none());
    let grant = old.replace(app.world(), next).unwrap();
    assert_eq!(grant.inherited_through, 8);
    let type_id = app.world().resource::<Ids>().walk_steps;
    let mut previous = None;
    for first in (9..=25).step_by(2) {
        let steps = vec![proto::Stroll { forward: 1., ..Default::default() }; 2];
        app.world_mut().write_message(IntentReceived {
            session: next.session,
            entity,
            type_id,
            sequence: first + 1,
            value: proto::WalkSteps { first, steps }.encode_to_vec(),
        });
        tick(&mut app);
        let image = snapshot(&mut app);
        assert_eq!((image.applied, image.pending.len()), (first - 5, 6));
        assert!(Grant::open(app.world(), entity, next).is_none());
        let sample = grant.sample(app.world(), next);
        let saved = HomeGrant(grant).encode(&image, next.session, next.generation);
        assert_eq!(sample.is_some(), first >= 13);
        assert_eq!(sample.as_ref().map(Message::encode_to_vec), saved);
        if let Some(value) = &sample {
            assert_eq!((value.applied, value.tail), (image.applied, first + 1));
            assert!(grant.dispatch(app.world(), next, old.route, value).is_none());
            assert_eq!(grant.dispatch(app.world(), next, next, value), saved);
        }
        if let Some(value) = &previous {
            assert!(grant.dispatch(app.world(), next, next, value).is_none());
        }
        previous = sample;
    }
}

#[cfg(unix)]
#[test]
fn returning_session_inherits_the_intermediate_controllers_steps() {
    let (mut app, original) = joined();
    let entity = original.entity;
    let middle = Route { session: 10, generation: 2, ..original.route };
    app.world_mut().entity_mut(entity).insert(Owner(middle.session));
    let interim = original.replace(app.world(), middle).unwrap();
    let type_id = app.world().resource::<Ids>().walk_steps;
    app.world_mut().write_message(IntentReceived {
        session: middle.session,
        entity,
        type_id,
        sequence: 12,
        value: proto::WalkSteps { first: 9, steps: vec![proto::Stroll::default(); 4] }.encode_to_vec(),
    });
    tick(&mut app);
    assert!(interim.sample(app.world(), middle).is_none());
    let back = Route { generation: 3, ..original.route };
    app.world_mut().entity_mut(entity).insert(Owner(back.session));
    let current = interim.replace(app.world(), back).unwrap();
    assert_eq!((interim.inherited_through, current.inherited_through), (8, 12));
    send(&mut app, 13, &[proto::Stroll::default(); 4]);
    for applied in [6, 8, 10, 12] {
        tick(&mut app);
        let image = snapshot(&mut app);
        assert_eq!(image.applied, applied);
        assert!(original.sample(app.world(), back).is_none());
        assert!(interim.sample(app.world(), back).is_none());
        let sample = current.sample(app.world(), back);
        assert_eq!(sample.map(|a| a.tail), (applied == 12).then_some(16));
        assert_eq!(HomeGrant(current).encode(&image, back.session, back.generation).is_some(), applied == 12);
    }
}

// Replay the tick 40 region boundary independently of the normal trace.
// Commands 35 and 36 are already committed in both schedules.
#[cfg(unix)]
fn replay_cutoff(log: &str, saved: &Snapshot, drained: &Snapshot) -> Vec<u8> {
    let mut early = None;
    let mut counts = [[0; 2]; 2];
    for (_, row) in log.lines().filter_map(|line| line.split_once("walk-cutoff=")) {
        let (reverse, late, session, bytes): (bool, bool, u64, Vec<u8>) = serde_json::from_str(row).unwrap();
        counts[reverse as usize][late as usize] += 1;
        assert_eq!(session, if late { SESSION } else { 10 });
        let (mut app, _, _) = admitted_home();
        let entity = saved.install(app.world_mut(), saved.actor, "shadow-walker", WalkerRole::Simulator).unwrap();
        app.world_mut().resource_mut::<Tick>().0 = saved.tick;
        let intent = Intent::decode(bytes.as_slice()).unwrap();
        assert_eq!((intent.entity, intent.sequence), (saved.actor, 40));
        let input = intent.input.unwrap();
        assert_eq!(input.r#type, app.world().resource::<Ids>().walk_steps);
        let packet = proto::WalkSteps::decode(input.value.as_slice()).unwrap();
        assert_eq!((packet.first, packet.steps.len()), (37, 4));
        assert!(packet.steps.iter().all(|s| s.forward == if late { -1. } else { 1. }));
        if !late {
            assert_eq!(early.get_or_insert_with(|| input.value.clone()), &input.value);
        }
        app.world_mut().entity_mut(entity).insert(Owner(10));
        app.world_mut().write_message(IntentReceived {
            session,
            entity,
            type_id: input.r#type,
            sequence: intent.sequence,
            value: input.value,
        });
        tick(&mut app);
        let mut expected = drained.clone();
        if !late {
            expected.pending = packet.steps;
        }
        assert_eq!(snapshot(&mut app), expected);
    }
    assert_eq!(counts, [[2, 2], [2, 2]]);
    early.unwrap()
}

// Continue the saved return with a new local controller. The reference
// keeps its original owner and receives only the two steps needed per tick.
#[cfg(unix)]
pub(crate) fn replacement_motion(
    home: &mut App,
    saved: &Snapshot,
    former: &HomeGrant,
    session: u64,
    generation: u64,
) -> serde_json::Value {
    let (mut reference, _, _) = admitted_home();
    for app in [&mut *home, &mut reference] {
        saved.install(app.world_mut(), saved.actor, "shadow-walker", WalkerRole::Simulator).unwrap();
        app.world_mut().resource_mut::<Tick>().0 = saved.tick;
    }
    let entity = walker(home);
    let old = former.0.route;
    let mut route = Route { session, generation, ..old };
    assert_eq!(home.world().get::<Owner>(entity).unwrap().0, route.session);
    assert!(former.0.queue(home.world(), old).is_none());
    assert!(Grant::open(home.world(), entity, route).is_none());
    let mut grant = former.0.replace(home.world(), route).unwrap();
    assert_eq!(grant.inherited_through, 36);
    assert!(grant.sample(home.world(), route).is_none());
    tick(&mut reference);
    let drained = snapshot(&mut reference);
    assert_eq!((drained.tick, drained.applied, drained.pending.len()), (40, 36, 0));
    let mut races = vec![];
    // A second pass can replay the actual region output for all four modes.
    let receipts = std::env::var_os("OSAGE_WALK_ADMITTED").map(|path| {
        let log = std::fs::read_to_string(path).unwrap();
        let early = replay_cutoff(&log, saved, &drained);
        let runs: Vec<Vec<(u64, u64, Vec<u8>)>> = log
            .lines()
            .filter_map(|line| line.split_once("walk-admitted="))
            .map(|(_, row)| serde_json::from_str(row).unwrap())
            .collect();
        assert_eq!(runs.len(), 4);
        assert!(runs.iter().all(|run| run.len() == 8 && run == &runs[0]));
        (early, runs.into_iter().next().unwrap())
    });

    let type_id = home.world().resource::<Ids>().walk_steps;
    let command =
        |n: u64| proto::Stroll { forward: 1., heading: if n < 45 { 0.25 } else { -0.4 }, ..Default::default() };
    // The early switch at tick 40 admits the same packet that is
    // retransmitted at 41. The two inherited steps still execute first.
    let steps: Vec<_> = (37..=40).map(command).collect();
    let value = receipts
        .as_ref()
        .map(|(early, _)| early.clone())
        .unwrap_or_else(|| proto::WalkSteps { first: 37, steps: steps.clone() }.encode_to_vec());
    home.world_mut().write_message(IntentReceived { session: route.session, entity, type_id, sequence: 40, value });
    tick(home);
    let mut previous = snapshot(home);
    assert_eq!(previous, Snapshot { pending: steps, ..drained });
    let private = grant.sample(home.world(), route).unwrap();
    assert_eq!((private.applied, private.tail), (36, 40));
    let bytes = grant.dispatch(home.world(), route, route, &private).unwrap();
    assert_eq!(HomeGrant(grant).encode(&previous, route.session, route.generation).unwrap(), bytes);
    let (kind, public) = HomeGrant(grant).check_pose(home.world(), &previous, Some(&bytes));
    let mut trace = vec![serde_json::json!([40, kind, public, bytes])];
    for t in 41..=48 {
        if t == 47 {
            route.generation = 8;
            grant = Grant::open(home.world(), entity, route).unwrap();
        }
        let first = previous.applied + 1;
        let count = if matches!(t,41..=43 | 47..=48) { 4 } else { 2 };
        let steps: Vec<_> = (first..first + count).map(command).collect();
        send(&mut reference, first, &steps[..2]);
        assert_eq!(home.world().get::<Owner>(entity).unwrap().0, route.session);
        let packet = |steps| Intent {
            entity: route.actor,
            sequence: first + count - 1,
            input: Some(Component { r#type: type_id, value: proto::WalkSteps { first, steps }.encode_to_vec() }),
        };
        // Same actor, sequence and batch size. A stale packet would steer
        // the walker backwards if it won the race to fill the queue.
        let stale = packet(steps.iter().map(|step| proto::Stroll { forward: -1., ..*step }).collect());
        let next = packet(steps);
        races.push([stale.encode_to_vec(), next.encode_to_vec()]);
        let admitted = if let Some((_, rows)) = &receipts {
            let (tick, session, bytes) = &rows[(t - 41) as usize];
            assert_eq!((*tick, *session), (t, route.session));
            let actual = Intent::decode(bytes.as_slice()).unwrap();
            assert_eq!(actual, next);
            actual
        } else {
            next
        };
        let input = admitted.input.unwrap();
        home.world_mut().write_message(IntentReceived {
            session: route.session,
            entity,
            type_id: input.r#type,
            sequence: admitted.sequence,
            value: input.value,
        });
        tick(home);
        tick(&mut reference);
        let image = snapshot(home);
        let mut expected = snapshot(&mut reference);
        assert!(expected.pending.is_empty());
        expected.pending = (first + 2..first + count).map(command).collect();
        assert_eq!(image, expected);
        assert_ne!(image.transform.translation, previous.transform.translation);
        assert_eq!((image.tick, image.applied), (t, 36 + 2 * (t - 40)));
        let private = grant.sample(home.world(), route).map(|value| {
            assert_eq!(value.tail, first + count - 1);
            assert!(grant.dispatch(home.world(), route, old, &value).is_none());
            grant.dispatch(home.world(), route, route, &value).unwrap()
        });
        assert_eq!(private.is_some(), count == 4);
        let (kind, public) = HomeGrant(grant).check_pose(home.world(), &image, private.as_deref());
        trace.push(serde_json::json!([t, kind, public, private]));
        previous = image;
    }
    serde_json::json!([trace, races])
}
