// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! End-of-tick membership for worlds that select spatial interest.
use super::*;
use crate::world::{Reach, ReplicatedVisibility, SpatialInterest};
use std::collections::BTreeSet;

type Cell = (i64, i64);
type SpatialEntity<'a> = (
    Ref<'a, Replicated>,
    &'a Transform,
    &'a ReplicatedVisibility,
    Option<&'a Owner>,
    Option<&'a Discrete>,
    Option<Ref<'a, Volatile>>,
);

#[derive(Default)]
pub(super) struct View {
    pub(super) subscriptions: HashMap<u64, u64>,
    visible: BTreeSet<u64>,
    snapshotted: BTreeSet<u64>,
    pub(super) distance_order: Vec<u64>,
    pub(super) budget: super::state_budget::Pending,
}

impl View {
    pub(super) fn subscribe(&mut self, key: u64, query: &str) {
        self.subscriptions.remove(&key);
        if self.subscriptions.len() < 64
            && let Some(id) = query.strip_prefix("entity/").and_then(|s| s.parse().ok())
        {
            self.subscriptions.insert(key, id);
        }
    }

    pub(super) fn continuing_ids(&self) -> impl Iterator<Item = &u64> {
        self.distance_order.iter()
    }

    pub(super) fn continues(&self, id: u64) -> bool {
        self.visible.contains(&id) && !self.snapshotted.contains(&id)
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Location {
    cell: Option<Cell>,
    global: bool,
    owner: Option<u64>,
}

#[derive(Default)]
struct Cells {
    locations: HashMap<u64, Location>,
    cells: HashMap<Cell, BTreeSet<u64>>,
    globals: BTreeSet<u64>,
    owned: HashMap<u64, BTreeSet<u64>>,
}

impl Cells {
    fn remove(&mut self, id: u64) {
        if let Some(old) = self.locations.remove(&id) {
            if let Some(c) = old.cell
                && let Some(group) = self.cells.get_mut(&c)
            {
                group.remove(&id);
                if group.is_empty() {
                    self.cells.remove(&c);
                }
            }
            if let Some(owner) = old.owner
                && let Some(group) = self.owned.get_mut(&owner)
            {
                group.remove(&id);
                if group.is_empty() {
                    self.owned.remove(&owner);
                }
            }
            self.globals.remove(&id);
        }
    }

    fn place(&mut self, id: u64, loc: Location) {
        if self.locations.get(&id) == Some(&loc) {
            return;
        }
        self.remove(id);
        self.locations.insert(id, loc);
        if let Some(c) = loc.cell {
            self.cells.entry(c).or_default().insert(id);
        }
        if let Some(owner) = loc.owner {
            self.owned.entry(owner).or_default().insert(id);
        }
        if loc.global {
            self.globals.insert(id);
        }
    }
}

pub(super) struct Spatial {
    config: SpatialInterest,
    cells: Cells,
    volatile_types: HashMap<u64, Vec<u32>>,
    pub(super) views: HashMap<u64, View>,
}

impl Spatial {
    pub(super) fn new(config: SpatialInterest) -> Self {
        Self { config, cells: Cells::default(), volatile_types: HashMap::new(), views: HashMap::new() }
    }
}

fn cell(translation: Vec3, width: f64) -> Option<Cell> {
    let axis = |v| {
        let v = (f64::from(v) / width).floor();
        // Leave room at either end for the configured neighbourhood radius.
        (v.abs() < (1_u64 << 62) as f64).then_some(v as i64)
    };
    Some((axis(translation.x)?, axis(translation.z)?))
}

pub(super) fn update(
    mut sessions: ResMut<Sessions>,
    tick: Res<Tick>,
    index: Res<Index>,
    anchors: Res<InterestAnchors>,
    entities: Query<SpatialEntity>,
) {
    let Sessions { members, spatial: Some(scope), gateway } = &mut *sessions else {
        return;
    };
    let get = |id: &u64| index.entities.get(id).and_then(|e| entities.get(*e).ok());
    let gone: Vec<_> = scope.cells.locations.keys().copied().filter(|id| get(id).is_none()).collect();
    for id in gone {
        scope.cells.remove(id);
        scope.volatile_types.remove(&id);
    }
    let mut refresh = BTreeSet::new();
    for (id, t, vis, owner, _, volatile) in &entities {
        // A successor can retain the public ID and the same audience while changing every component.
        if id.is_added() && scope.cells.locations.contains_key(&id.0) {
            refresh.insert(id.0);
        }
        match volatile {
            Some(v) if !v.0.is_empty() => {
                let previous = scope.volatile_types.entry(id.0).or_default();
                if (previous.is_empty() || v.is_changed()) && !previous.iter().eq(v.0.keys()) {
                    if previous.iter().any(|t| !v.0.contains_key(t)) {
                        refresh.insert(id.0);
                    }
                    previous.clear();
                    previous.extend(v.0.keys());
                }
            }
            _ => {
                if scope.volatile_types.remove(&id.0).is_some() {
                    refresh.insert(id.0);
                }
            }
        }
        let loc = Location {
            cell: cell(t.translation, f64::from(scope.config.cell_metres.get())),
            global: vis.reach == Reach::Global,
            owner: owner.map(|o| o.0),
        };
        scope.cells.place(id.0, loc);
    }
    for session in members.keys().copied() {
        let view = scope.views.entry(session).or_default();
        let permitted = |id: &u64| get(id).is_some_and(|(_, _, v, ..)| v.audience.permits(session));
        let mut visible = scope.cells.globals.clone();
        visible.extend(scope.cells.owned.get(&session).into_iter().flatten());
        visible.extend(
            view.subscriptions
                .values()
                .filter(|id| get(id).is_some_and(|(_, _, v, ..)| v.reach == Reach::NearbyOrSubscribed)),
        );
        let anchor = anchors.0.get(&session).filter(|id| permitted(id));
        if let Some((x, z)) = anchor.and_then(|id| scope.cells.locations.get(id)).and_then(|p| p.cell) {
            let r = i64::from(scope.config.radius_cells);
            for dx in -r..=r {
                for dz in -r..=r {
                    if let Some(ids) = scope.cells.cells.get(&(x + dx, z + dz)) {
                        visible.extend(ids);
                    }
                }
            }
        }
        visible.retain(permitted);
        let send = |message| {
            let _ = gateway.send(ToGateway::Send { session, message });
        };
        for id in view.visible.difference(&visible) {
            let reason = if !index.entities.contains_key(id) {
                LeaveReason::Destroyed
            } else if !permitted(id) {
                LeaveReason::Permission
            } else {
                LeaveReason::OutOfScope
            };
            send(leave(*id, reason));
        }
        view.snapshotted.clear();
        for id in visible.iter().filter(|id| !view.visible.contains(id) || refresh.contains(id)) {
            let (_, transform, _, _, discrete, volatile) = get(id).expect("permitted replicated entity");
            send(enter(*id, transform, discrete, volatile.as_deref(), tick.0));
            view.snapshotted.insert(*id);
        }
        view.distance_order.clear();
        view.distance_order.extend(visible.difference(&view.snapshotted));
        if let Some((_, t, ..)) = anchor.and_then(get) {
            let origin = t.translation.xz();
            view.distance_order.sort_by_cached_key(|id| {
                // Positive squared distances sort in the same order as their bits.
                get(id).map_or(u32::MAX, |(_, t, ..)| origin.distance_squared(t.translation.xz()).to_bits())
            });
        }
        tracing::trace!(
            session,
            tick = tick.0,
            visible = visible.len(),
            snapshotted = view.snapshotted.len(),
            "scoped region membership"
        );
        view.budget.retain(|entity| visible.contains(&entity) && !view.snapshotted.contains(&entity));
        view.visible = visible;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::world::{Audience, Harness};
    use osage_proto::v0::{Role, Subscribe, Unsubscribe};
    use std::num::NonZeroU16;
    use tokio::sync::mpsc::UnboundedReceiver;

    struct District;
    impl Plugin for District {
        fn build(&self, _: &mut App) {}
    }
    impl WorldModule for District {
        fn spatial_interest(&self) -> Option<SpatialInterest> {
            Some(SpatialInterest { cell_metres: NonZeroU16::new(10).unwrap(), radius_cells: 0 })
        }
    }

    fn public(global: bool) -> ReplicatedVisibility {
        ReplicatedVisibility {
            reach: if global { Reach::Global } else { Reach::NearbyOrSubscribed },
            audience: Audience::Everyone,
        }
    }
    fn ticks(rx: &mut UnboundedReceiver<ServerMessage>) -> Vec<server_message::Message> {
        std::iter::from_fn(|| rx.try_recv().ok()).filter_map(|m| m.message).collect()
    }
    fn enters(packets: &[server_message::Message]) -> Vec<u64> {
        packets
            .iter()
            .filter_map(|m| if let server_message::Message::EntityEnter(e) = m { Some(e.entity) } else { None })
            .collect()
    }
    fn leaves(packets: &[server_message::Message]) -> Vec<(u64, LeaveReason)> {
        packets
            .iter()
            .filter_map(|m| {
                if let server_message::Message::EntityLeave(e) = m { Some((e.entity, e.reason())) } else { None }
            })
            .collect()
    }
    fn assert_scope(packets: &[server_message::Message], allowed: &[u64]) {
        for packet in packets {
            match packet {
                server_message::Message::EntityEnter(e) => assert!(allowed.contains(&e.entity)),
                server_message::Message::ComponentChanged(c) => assert!(allowed.contains(&c.entity)),
                server_message::Message::State(s) => assert!(s.values.iter().all(|v| allowed.contains(&v.entity))),
                server_message::Message::EntityLeave(_) => (),
                _ => panic!("unexpected scoped replication packet"),
            }
        }
    }

    #[test]
    fn tick_group_uses_each_readers_continuing_entities_and_keeps_old_order() {
        use crate::{IndependentPairing, PublicationPart};
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let mut scope = Spatial::new(District.spatial_interest().unwrap());
        let mut sessions = Sessions { members: Default::default(), spatial: None, gateway: tx };
        for (session, visible, snapshots, component) in [
            (1, vec![11, 22, 33], vec![], Some(7)),
            (2, vec![11, 22], vec![22], Some(7)),
            (3, vec![22], vec![], Some(7)),
            (4, vec![11, 22], vec![], None),
        ] {
            scope.views.insert(
                session,
                View {
                    visible: visible.into_iter().collect(),
                    snapshotted: snapshots.into_iter().collect(),
                    ..Default::default()
                },
            );
            sessions.members.insert(
                session,
                Member {
                    kind: Kind::Human,
                    role: Role::Player,
                    persistent_identity: false,
                    snapshot_tick_floor: true,
                    tick_group_component: component,
                    projected_transform_source: 0,
                    controller: Default::default(),
                    owner: String::new(),
                },
            );
        }
        sessions.spatial = Some(scope);
        let group = TickGrouping(
            7,
            IndependentPairing {
                component: "score",
                identify: |v| match v {
                    [1] => Some(PublicationPart::First { epoch: 1, revision: 1 }),
                    [2] => Some(PublicationPart::Second { epoch: 1, revision: 1 }),
                    _ => None,
                },
            },
        );
        let change = |id, value| component_changed(id, 7, vec![value], false);
        group.flush(&sessions, 9, &[(11, change(11, 1)), (22, change(22, 2)), (33, change(33, 3))]);
        let mut by_session = BTreeMap::<u64, Vec<_>>::new();
        while let Ok(row) = rx.try_recv() {
            let session = match &row {
                ToGateway::Send { session, .. } | ToGateway::SendPair { session, .. } => *session,
                _ => panic!(),
            };
            by_session.entry(session).or_default().push(row);
        }
        assert_eq!(
            by_session.remove(&1).unwrap(),
            [
                ToGateway::SendPair {
                    session: 1,
                    tick: 9,
                    first: Box::new(change(11, 1)),
                    second: Box::new(change(22, 2))
                },
                ToGateway::Send { session: 1, message: change(33, 3) }
            ]
        );
        assert_eq!(by_session.remove(&2).unwrap(), [ToGateway::Send { session: 2, message: change(11, 1) }]);
        assert_eq!(by_session.remove(&3).unwrap(), [ToGateway::Send { session: 3, message: change(22, 2) }]);
        assert!(by_session.is_empty());
    }

    #[test]
    fn deleting_volatile_types_refreshes_the_whole_entity_at_the_removal_tick() {
        let (mut gateway, link) = osage_region_link::in_process();
        let mut app = super::super::app(link, 1, Schema::new(&District), District, false, Default::default());
        let member = Member {
            kind: Kind::Human,
            role: Role::Observer,
            persistent_identity: false,
            snapshot_tick_floor: true,
            tick_group_component: None,
            projected_transform_source: 0,
            controller: Default::default(),
            owner: String::new(),
        };
        gateway.to_region.send(ToRegion::Join { session: 1, member }).unwrap();
        let entity = app
            .world_mut()
            .spawn((
                Replicated(7),
                Transform::default(),
                public(true),
                Volatile(BTreeMap::from([(12, vec![1]), (13, vec![2])])),
            ))
            .id();
        for (tick, keys) in [(1, vec![12, 13]), (2, vec![13]), (3, vec![])] {
            match tick {
                2 => {
                    app.world_mut().get_mut::<Volatile>(entity).unwrap().0.remove(&12);
                }
                3 => {
                    app.world_mut().entity_mut(entity).remove::<Volatile>();
                }
                _ => {}
            }
            app.update();
            let mut snapshots = Vec::new();
            while let Ok(message) = gateway.from_region.try_recv() {
                if let ToGateway::Send { session: 1, message } = message
                    && let Some(server_message::Message::EntityEnter(e)) = message.message
                {
                    snapshots.push(e);
                }
            }
            assert_eq!(snapshots.len(), 1);
            assert_eq!(snapshots[0].snapshot_tick, Some(tick));
            assert_eq!(
                snapshots[0]
                    .components
                    .iter()
                    .map(|c| c.r#type)
                    .filter(|&t| t != schema::TRANSFORM)
                    .collect::<Vec<_>>(),
                keys
            );
        }
    }

    #[test]
    fn subscription_ids_replace_within_the_per_session_limit() {
        let mut view = View::default();
        for key in 1..=65 {
            view.subscribe(key, "entity/7");
        }
        assert_eq!(view.subscriptions.len(), 64);
        assert!(!view.subscriptions.contains_key(&65));
        view.subscribe(1, "entity/8");
        assert_eq!(view.subscriptions[&1], 8);
        view.subscribe(1, "not-an-entity");
        assert!(!view.subscriptions.contains_key(&1));
    }

    #[test]
    fn movement_grants_and_subscriptions_filter_snapshots_changes_and_keyframes() {
        exercise_membership(Harness::new(District, 1));
    }

    #[test]
    fn budgeted_refresh_obeys_the_same_membership_and_revocations() {
        let mut h = Harness::new(District, 1);
        h.app.insert_resource(crate::world::VolatileBandwidth(std::num::NonZeroU32::new(16_000).unwrap()));
        exercise_membership(h);
    }

    fn exercise_membership(mut h: Harness) {
        // At one tick per second every tick exercises the periodic full volatile refresh.
        let (alice, mut a) = h.join(SessionKind::Human, Role::Player, "alice");
        let (bob, mut b) = h.join(SessionKind::Agent, Role::Observer, "bob");
        let origin = h
            .app
            .world_mut()
            .spawn((Replicated(1), Transform::from_xyz(-0.01, 0., 0.), Owner(alice), public(false)))
            .id();
        let target = h
            .app
            .world_mut()
            .spawn((Replicated(2), Transform::from_xyz(0.01, 0., 0.), public(false), Discrete::default()))
            .id();
        h.app.world_mut().spawn((Replicated(3), Transform::default(), public(true)));
        h.app.world_mut().spawn((Replicated(4), Transform::default(), Owner(alice)));
        h.app.world_mut().spawn((
            Replicated(5),
            Transform::default(),
            ReplicatedVisibility { reach: Reach::Global, audience: Audience::Sessions([bob].into()) },
        ));
        h.app.world_mut().resource_mut::<InterestAnchors>().0.insert(alice, 1);
        h.run(1);
        let first = ticks(&mut a);
        assert_eq!(enters(&first), vec![1, 3]);
        assert_scope(&first, &[1, 3]);
        assert_eq!(enters(&ticks(&mut b)), vec![3, 5]);

        let subscribe = |entity| {
            client_message::Message::Subscribe(Subscribe { subscription_id: 1, query: format!("entity/{entity}") })
        };
        h.send(bob, subscribe(2));
        h.app.world_mut().entity_mut(origin).get_mut::<Transform>().unwrap().translation.x = 0.1;
        h.run(1);
        for (packets, allowed) in [(ticks(&mut a), vec![1, 2, 3]), (ticks(&mut b), vec![2, 3, 5])] {
            assert_eq!(enters(&packets), vec![2]);
            assert_scope(&packets, &allowed);
        }
        // A real permission change and oversized volatile update happen on the same tick.
        h.app.world_mut().entity_mut(target).insert((
            ReplicatedVisibility { reach: Reach::NearbyOrSubscribed, audience: Audience::Sessions([alice].into()) },
            Volatile(BTreeMap::from([(12, vec![42; 8192])])),
            Discrete(BTreeMap::from([(10, vec![3])])),
        ));
        h.run(1);
        let revoked = ticks(&mut b);
        assert_eq!(leaves(&revoked), vec![(2, LeaveReason::Permission)]);
        assert_scope(&revoked, &[3, 5]);
        let kept = ticks(&mut a);
        assert!(kept.iter().any(|m| matches!(m, server_message::Message::ComponentChanged(c) if c.entity==2)));
        assert!(kept.iter().any(|m| matches!(m, server_message::Message::State(s) if s.values.iter().any(|v| v.entity==2 && v.component.as_ref().unwrap().value.len()==8192))));
        h.send(bob, subscribe(2));
        h.run(1);
        assert_scope(&ticks(&mut b), &[3, 5]);
        h.app.world_mut().entity_mut(target).insert(public(false));
        h.run(1);
        assert_eq!(enters(&ticks(&mut b)), vec![2]);
        h.send(bob, client_message::Message::Unsubscribe(Unsubscribe { subscription_id: 1 }));
        h.app.world_mut().entity_mut(origin).get_mut::<Transform>().unwrap().translation.x = -0.01;
        h.run(1);
        assert_eq!(leaves(&ticks(&mut a)), vec![(2, LeaveReason::OutOfScope)]);
        assert_eq!(leaves(&ticks(&mut b)), vec![(2, LeaveReason::OutOfScope)]);
        // Movement of the subject brings it back even with a stationary anchor.
        h.app.world_mut().entity_mut(target).get_mut::<Transform>().unwrap().translation.x = -0.02;
        h.run(1);
        assert_eq!(enters(&ticks(&mut a)), vec![2]);
        h.app.world_mut().despawn(target);
        h.run(1);
        assert_eq!(leaves(&ticks(&mut a)), vec![(2, LeaveReason::Destroyed)]);
        h.leave(bob);
        h.run(1);
        let (_, mut rejoined) = h.join(SessionKind::Agent, Role::Observer, "bob");
        h.run(1);
        assert_eq!(enters(&ticks(&mut rejoined)), vec![3]);
    }
}
