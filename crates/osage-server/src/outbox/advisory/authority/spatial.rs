// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Drive the real spatial membership pass before replaying its addressed output.
use super::{AUTHORITY, COMPANION, Decision, Grant};
use crate::world::{
    Audience, Discrete, EntityIds, IntentReceived, InterestAnchors, Owner, Reach, RegionSet, Replicated,
    ReplicatedVisibility, Schema, SpatialInterest, Tick, WorldModule,
};
use bevy::prelude::*;
use osage_proto::v0::{Intent, LeaveReason, Role, Subscribe, client_message, server_message::Message};
use osage_region_link::{GatewayEnd, Member, SessionKind, ToGateway, ToRegion, in_process};
use prost::Message as _;

struct District;

#[derive(Resource)]
struct Report(Decision);

#[derive(Component)]
struct Companion(u64);

impl Plugin for District {
    fn build(&self, app: &mut App) {
        app.add_systems(Update, publish.in_set(RegionSet::World));
    }
}

impl WorldModule for District {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        Some(SpatialInterest { cell_metres: 10.try_into().unwrap(), radius_cells: 0 })
    }
}

// Neither the previous report nor the mere presence of a new owner authorizes
// publication. Keep the companion empty until all three bindings agree.
fn publish(
    report: Res<Report>,
    actors: Query<(&Replicated, &Owner), Without<Companion>>,
    mut companions: Query<(&Companion, &mut ReplicatedVisibility, &mut Discrete)>,
) {
    let d = &report.0;
    let active = actors.iter().any(|(actor, owner)| actor.0 == d.actor && owner.0 == d.session);
    for (binding, mut visibility, mut values) in &mut companions {
        if active && binding.0 == d.session {
            visibility.audience = Audience::Sessions([d.session].into());
            if report.is_changed() || !values.0.contains_key(&AUTHORITY) {
                values.0.insert(AUTHORITY, d.encode_to_vec());
            }
        } else {
            visibility.audience = Audience::Sessions(Default::default());
            if !values.0.is_empty() {
                values.0.clear();
            }
        }
    }
}

fn join(link: &GatewayEnd, session: u64, role: Role) {
    let member = Member {
        kind: SessionKind::Human,
        role,
        persistent_identity: false,
        snapshot_tick_floor: true,
        state_identity_defaults: false,
        tick_group_component: None,
        projected_transform_source: 0,
        controller: Default::default(),
        owner: String::new(),
    };
    link.to_region.send(ToRegion::Join { session, member }).unwrap();
}

fn subscribe(link: &GatewayEnd, session: u64, id: u64) {
    let message = client_message::Message::Subscribe(Subscribe { subscription_id: id, query: format!("entity/{id}") });
    link.to_region.send(ToRegion::Client { session, message }).unwrap();
}

fn companion(app: &mut App, session: u64, id: u64) -> Entity {
    app.world_mut()
        .spawn((
            Replicated(id),
            Transform::default(),
            Companion(session),
            Discrete::default(),
            ReplicatedVisibility { reach: Reach::NearbyOrSubscribed, audience: Audience::Sessions(Default::default()) },
        ))
        .id()
}

fn step(app: &mut App, link: &mut GatewayEnd, actor: u64, entries: &[u64]) -> Vec<ToGateway> {
    app.update();
    let mut public = vec![];
    let mut controls = vec![];
    while let Ok(out) = link.from_region.try_recv() {
        match &out {
            ToGateway::ReadySpatial { .. } | ToGateway::Joined { .. } => {}
            ToGateway::Send { session, message } => match message.message.as_ref().unwrap() {
                Message::EntityEnter(e) if e.entity == actor => {
                    assert!(e.components.iter().all(|c| c.r#type != AUTHORITY));
                    public.push(*session);
                }
                Message::EntityEnter(_) | Message::EntityLeave(_) | Message::ComponentChanged(_) => controls.push(out),
                _ => panic!("unexpected addressed message {out:?}"),
            },
            _ => panic!("unexpected spatial output {out:?}"),
        }
    }
    public.sort_unstable();
    assert_eq!(public, entries);
    controls
}

fn only(controls: &[ToGateway], recipient: u64) -> &Message {
    let [ToGateway::Send { session, message }] = controls else { panic!("unexpected recipients {controls:?}") };
    assert_eq!(*session, recipient);
    message.message.as_ref().unwrap()
}

fn assert_entry(controls: &[ToGateway], id: u64, report: &Decision) {
    let Message::EntityEnter(entry) = only(controls, report.session) else { panic!("missing private entry") };
    assert_eq!(entry.entity, id);
    let values: Vec<_> = entry.components.iter().filter(|c| c.r#type == AUTHORITY).collect();
    assert_eq!(values.len(), 1);
    assert_eq!(Decision::decode(values[0].value.as_slice()).unwrap(), *report);
}

pub(in crate::outbox::advisory) fn exercise(
    grant: Grant,
    decisions: &[(u64, bool, u64)],
) -> (Vec<ToGateway>, Vec<ToGateway>) {
    with_inputs(grant, decisions, &[], false)
}

fn compete(link: &GatewayEnd, actor: u64, mut packets: [(u64, &[u8]); 2], reverse: bool) {
    assert_ne!(packets[0].1, packets[1].1);
    if reverse {
        packets.reverse();
    }
    for (session, bytes) in packets {
        let intent = Intent::decode(bytes).unwrap();
        assert_eq!(intent.entity, actor);
        let message = client_message::Message::Intent(intent);
        link.to_region.send(ToRegion::Client { session, message }).unwrap();
    }
}

fn encode_input(actor: u64, event: &IntentReceived) -> Vec<u8> {
    Intent {
        entity: actor,
        sequence: event.sequence,
        input: Some(osage_proto::v0::Component { r#type: event.type_id, value: event.value.clone() }),
    }
    .encode_to_vec()
}

// Both packets are already waiting. Change the owner either immediately
// before receive or between receive and the world's movement systems.
fn cutoff(grant: Grant, [former, current]: &[Vec<u8>; 2], reverse: bool, late: bool) {
    let (mut link, region) = in_process();
    let mut app = crate::region::app(region, 30, Schema::new(&District), District, false, EntityIds::default());
    let actor = grant.actor;
    let owner = grant.session;
    let successor = 10;
    app.insert_resource(Tick(38));
    app.insert_resource(Report(Decision { actor, session: owner, epoch: 5, home: true, first_tick: 38 }));
    let body = app
        .world_mut()
        .spawn((
            Replicated(actor),
            Transform::default(),
            Owner(owner),
            ReplicatedVisibility { reach: Reach::Global, audience: Audience::Everyone },
        ))
        .id();
    for session in [owner, successor] {
        join(&link, session, Role::Player);
    }
    assert!(step(&mut app, &mut link, actor, &[owner, successor]).is_empty());
    let mut cursor = app.world().resource::<Messages<IntentReceived>>().get_cursor_current();
    compete(&link, actor, [(owner, former), (successor, current)], reverse);
    if late {
        app.add_systems(
            Update,
            (move |mut owners: Query<&mut Owner>| {
                owners.get_mut(body).unwrap().0 = successor;
            })
            .after(RegionSet::Receive)
            .before(RegionSet::World),
        );
    } else {
        app.world_mut().entity_mut(body).insert(Owner(successor));
    }
    assert!(step(&mut app, &mut link, actor, &[]).is_empty());
    assert_eq!(app.world().resource::<Tick>().0, 40);
    assert_eq!(app.world().get::<Owner>(body).unwrap().0, successor);
    let mut events = cursor.read(app.world().resource::<Messages<IntentReceived>>());
    let event = events.next().unwrap();
    assert!(events.next().is_none());
    let (session, expected) = if late { (owner, former) } else { (successor, current) };
    assert_eq!((event.entity, event.session), (body, session));
    let bytes = encode_input(actor, event);
    assert_eq!(&bytes, expected);
    println!("walk-cutoff={}", serde_json::json!([reverse, late, session, bytes]));
}

pub(super) fn with_inputs(
    grant: Grant,
    decisions: &[(u64, bool, u64)],
    races: &[[Vec<u8>; 2]],
    reverse: bool,
) -> (Vec<ToGateway>, Vec<ToGateway>) {
    let (mut link, region) = in_process();
    let mut app = crate::region::app(region, 30, Schema::new(&District), District, false, EntityIds::default());
    if let Some(pair) = races.first() {
        for late in [false, true] {
            cutoff(grant, pair, reverse, late);
        }
    }
    let owner = grant.session;
    let actor = grant.actor;
    let observer = 9;
    let successor = 10;
    let report = |session, (epoch, home, first_tick)| Decision { actor, session, epoch, home, first_tick };
    let initial = report(owner, decisions[0]);
    app.insert_resource(Tick(initial.first_tick - 1));
    app.insert_resource(Report(initial.clone()));
    let body = app
        .world_mut()
        .spawn((
            Replicated(actor),
            Transform::default(),
            Owner(owner),
            ReplicatedVisibility { reach: Reach::Global, audience: Audience::Everyone },
        ))
        .id();
    companion(&mut app, owner, COMPANION);
    for session in [owner, observer, successor] {
        app.world_mut().resource_mut::<InterestAnchors>().0.insert(session, actor);
    }
    join(&link, owner, Role::Player);
    let mut selected = step(&mut app, &mut link, actor, &[owner]);
    assert_entry(&selected, COMPANION, &initial);

    // Both late arrivals see the actor. Neither can subscribe to its private data.
    join(&link, observer, Role::Observer);
    join(&link, successor, Role::Player);
    subscribe(&link, observer, COMPANION);
    subscribe(&link, successor, COMPANION);
    assert!(step(&mut app, &mut link, actor, &[observer, successor]).is_empty());
    for &event in &decisions[1..] {
        let next = report(owner, event);
        app.insert_resource(Tick(next.first_tick - 1));
        app.insert_resource(Report(next.clone()));
        let changes = step(&mut app, &mut link, actor, &[]);
        let Message::ComponentChanged(change) = only(&changes, owner) else { panic!("missing private decision") };
        assert_eq!(change.entity, COMPANION);
        let value = change.component.as_ref().unwrap();
        assert_eq!(value.r#type, AUTHORITY);
        assert_eq!(Decision::decode(value.value.as_slice()).unwrap(), next);
        selected.extend(changes);
    }

    app.world_mut().entity_mut(body).insert(Owner(successor));
    let fresh = companion(&mut app, successor, COMPANION + 1);
    subscribe(&link, owner, COMPANION + 1);
    subscribe(&link, observer, COMPANION + 1);
    let lost = step(&mut app, &mut link, actor, &[]);
    assert!(
        matches!(only(&lost, owner), Message::EntityLeave(e) if e.entity == COMPANION && e.reason() == LeaveReason::Permission)
    );
    selected.extend(lost);

    let new = report(successor, (6, true, 40));
    app.insert_resource(Report(new.clone()));
    let admission = step(&mut app, &mut link, actor, &[]);
    assert_entry(&admission, COMPANION + 1, &new);
    app.world_mut().entity_mut(fresh).insert(Transform::from_xyz(24., 0., 0.));
    // Exercise both arrival orders at every tick across the two outbox modes.
    let mut admitted = vec![];
    let mut advance = |app: &mut App| {
        let tick = app.world().resource::<Tick>().0 + 1;
        let mut cursor = app.world().resource::<Messages<IntentReceived>>().get_cursor_current();
        let pair = races.get((tick - 41) as usize);
        if let Some([former, current]) = pair {
            compete(&link, actor, [(owner, former), (successor, current)], reverse);
        }
        let controls = step(app, &mut link, actor, &[]);
        let mut events = cursor.read(app.world().resource::<Messages<IntentReceived>>());
        if let Some([_, current]) = pair {
            let event = events.next().unwrap();
            assert_eq!((event.entity, event.session), (body, successor));
            let input = encode_input(actor, event);
            assert_eq!(&input, current);
            admitted.push((tick, event.session, input));
        }
        assert!(events.next().is_none());
        controls
    };
    let hidden = advance(&mut app);
    assert!(
        matches!(only(&hidden, successor), Message::EntityLeave(e) if e.entity == COMPANION + 1 && e.reason() == LeaveReason::OutOfScope)
    );
    let mut lifecycle = admission;
    lifecycle.extend(hidden);
    app.world_mut().entity_mut(fresh).insert(Transform::default());
    let same = advance(&mut app);
    assert_entry(&same, COMPANION + 1, &new);
    assert!(matches!(only(&same, successor), Message::EntityEnter(e) if e.snapshot_tick == Some(42)));
    lifecycle.extend(same);
    // Leave one full home tick after re-entry for a post-snapshot sample.
    assert!(advance(&mut app).is_empty());
    let away = report(successor, (7, false, 44));
    app.insert_resource(Report(away.clone()));
    let changed = advance(&mut app);
    assert!(matches!(only(&changed, successor), Message::ComponentChanged(c)
        if c.entity == COMPANION + 1 && c.component.as_ref().unwrap().value == away.encode_to_vec()));
    lifecycle.extend(changed);
    app.world_mut().entity_mut(fresh).insert(Transform::from_xyz(24., 0., 0.));
    let hidden = advance(&mut app);
    assert!(matches!(only(&hidden, successor), Message::EntityLeave(e)
        if e.entity == COMPANION + 1 && e.reason() == LeaveReason::OutOfScope));
    lifecycle.extend(hidden);
    let latest = report(successor, (8, true, 46));
    app.insert_resource(Report(latest.clone()));
    assert!(advance(&mut app).is_empty());
    app.world_mut().entity_mut(fresh).insert(Transform::default());
    let reentry = advance(&mut app);
    assert_entry(&reentry, COMPANION + 1, &latest);
    lifecycle.extend(reentry);
    assert!(advance(&mut app).is_empty());
    assert_eq!(admitted.len(), races.len());
    if !races.is_empty() {
        println!("walk-admitted={}", serde_json::json!(admitted));
    }
    (selected, lifecycle)
}

#[test]
fn companion_membership_follows_the_current_report_and_owner() {
    exercise(Grant { actor: 2, session: 7, generation: 3 }, &[(3, true, 16), (4, false, 35), (5, true, 38)]);
}
