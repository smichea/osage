// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! End-of-tick membership for worlds that select spatial interest.
use super::*;
use crate::world::{Reach, ReplicatedVisibility, SpatialInterest};
use std::collections::{BTreeSet, VecDeque};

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
    #[cfg(test)]
    direct_entries: bool,
    #[cfg(test)]
    direct_views: bool,
    #[cfg(test)]
    single_centre: bool,
    config: SpatialInterest,
    cells: Cells,
    volatile_types: HashMap<u64, Vec<u32>>,
    pub(super) views: HashMap<u64, View>,
}

impl Spatial {
    pub(super) fn new(config: SpatialInterest) -> Self {
        Self {
            #[cfg(test)]
            direct_entries: false,
            #[cfg(test)]
            direct_views: false,
            #[cfg(test)]
            single_centre: false,
            config,
            cells: Cells::default(),
            volatile_types: HashMap::new(),
            views: HashMap::new(),
        }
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

// The message contains entity data only. Authorize the recipient before
// looking it up and never reuse it across membership passes.
#[derive(Default)]
struct Entries(HashMap<u64, ServerMessage>);

impl Entries {
    fn snapshot(&mut self, id: u64, build: impl FnOnce() -> ServerMessage) -> ServerMessage {
        if let Some(message) = self.0.get(&id) {
            return message.clone();
        }
        let message = build();
        if self.0.len() < 1024
            && let Some(server_message::Message::EntityEnter(entry)) = &message.message
            && entry.components.len() <= 16
            && entry.components.iter().map(|c| c.value.len()).sum::<usize>() <= 4096
        {
            self.0.insert(id, message.clone());
        }
        message
    }
}

// Never stored across ticks. An empty positions list has not been materialized yet.
struct PublicView {
    centre: Option<Cell>,
    ids: BTreeSet<u64>,
    positions: Vec<(u64, Vec2)>,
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
    let start = tracing::enabled!(target: "osage_membership", tracing::Level::DEBUG).then(std::time::Instant::now);
    let mut sent = 0usize;
    let get = |id: &u64| index.entities.get(id).and_then(|e| entities.get(*e).ok());
    let gone: Vec<_> = scope.cells.locations.keys().copied().filter(|id| get(id).is_none()).collect();
    for id in gone {
        scope.cells.remove(id);
        scope.volatile_types.remove(&id);
    }
    let mut refresh = BTreeSet::new();
    let mut public = members.len() > 1;
    for (id, t, vis, owner, _, volatile) in &entities {
        public &= matches!(vis.audience, crate::world::Audience::Everyone);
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
    let reuse = members.len() > 1
        && (!refresh.is_empty() || members.keys().filter(|s| !scope.views.contains_key(*s)).take(2).count() == 2);
    #[cfg(test)]
    let reuse = reuse && !scope.direct_entries;
    let mut entries = Entries::default();
    #[cfg(test)]
    let public = public && !scope.direct_views;
    let dense = public;
    #[cfg(test)]
    let dense = dense && !scope.single_centre;
    let mut neighbourhoods = VecDeque::<PublicView>::new();
    let mut distances = Vec::new();
    for session in members.keys().copied() {
        let view = scope.views.entry(session).or_default();
        let permitted = |id: &u64| get(id).is_some_and(|(_, _, v, ..)| v.audience.permits(session));
        let anchor = anchors.0.get(&session).filter(|id| permitted(id));
        let centre = anchor.and_then(|id| scope.cells.locations.get(id)).and_then(|p| p.cell);
        view.snapshotted.clear();
        let mut visible = if let Some(base) = neighbourhoods.iter_mut().find(|base| base.centre == centre) {
            // The public union already includes every selector in this case.
            // Compare exact sets before using the previous authorized membership.
            if dense
                && refresh.is_empty()
                && view.subscriptions.is_empty()
                && scope.cells.owned.get(&session).is_none_or(|owned| owned.is_subset(&base.ids))
                && view.visible == base.ids
                && let Some((_, t, ..)) = anchor.and_then(get)
            {
                if base.positions.is_empty() {
                    base.positions.extend(base.ids.iter().map(|id| {
                        let (_, pose, ..) = get(id).expect("permitted public entity");
                        (*id, pose.translation.xz())
                    }));
                }
                let origin = t.translation.xz();
                distances.clear();
                distances
                    .extend(base.positions.iter().map(|&(id, point)| (origin.distance_squared(point).to_bits(), id)));
                // The old stable sort received its keys in ascending ID order.
                distances.sort_unstable();
                view.distance_order.clear();
                view.distance_order.extend(distances.iter().map(|&(_, id)| id));
                tracing::trace!(
                    session,
                    tick = tick.0,
                    visible = base.ids.len(),
                    snapshotted = 0usize,
                    "scoped region membership"
                );
                continue;
            }
            base.ids.clone()
        } else {
            let mut ids = scope.cells.globals.clone();
            if let Some((x, z)) = centre {
                let r = i64::from(scope.config.radius_cells);
                for dx in -r..=r {
                    for dz in -r..=r {
                        if let Some(group) = scope.cells.cells.get(&(x + dx, z + dz)) {
                            ids.extend(group);
                        }
                    }
                }
            }
            if public {
                ids.retain(permitted);
                // Keep one entry on large views. Four small centres cover a grid corner.
                let limit = if dense && ids.len() <= 1024 { 4 } else { 1 };
                while neighbourhoods.len() >= limit {
                    neighbourhoods.pop_front();
                }
                neighbourhoods.push_back(PublicView { centre, ids: ids.clone(), positions: Vec::new() });
            }
            ids
        };
        // Ownership and subscriptions are specific to one session, even
        // when the same public neighbourhood serves several readers.
        visible.extend(scope.cells.owned.get(&session).into_iter().flatten().filter(|id| permitted(id)));
        visible.extend(view.subscriptions.values().filter(|id| {
            get(id).is_some_and(|(_, _, v, ..)| v.reach == Reach::NearbyOrSubscribed && v.audience.permits(session))
        }));
        if !public {
            visible.retain(permitted);
        }
        let unchanged = public && refresh.is_empty() && visible == view.visible;
        let send = |message| {
            let _ = gateway.send(ToGateway::Send { session, message });
        };
        if !unchanged {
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
            for id in visible.iter().filter(|id| !view.visible.contains(id) || refresh.contains(id)) {
                let build = || {
                    let (_, transform, _, _, discrete, volatile) = get(id).expect("permitted replicated entity");
                    enter(*id, transform, discrete, volatile.as_deref(), tick.0)
                };
                send(if reuse { entries.snapshot(*id, build) } else { build() });
                sent += 1;
                view.snapshotted.insert(*id);
            }
            view.budget.retain(|entity| visible.contains(&entity) && !view.snapshotted.contains(&entity));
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
        view.visible = visible;
    }
    if let Some(start) = start {
        tracing::debug!(target: "osage_membership", tick = tick.0, entries = sent, cached = entries.0.len(),
            membership_ns = start.elapsed().as_nanos() as u64, "spatial membership");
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
    fn bounded_entry_reuse_preserves_fallback_payloads() {
        let mut memo = Entries::default();
        let snapshot = |id, size, kinds: u32| {
            let data = Discrete((30..30 + kinds).map(|k| (k, vec![7; size])).collect());
            enter(id, &Transform::default(), Some(&data), None, 1)
        };
        for (size, kinds) in [(4097, 1), (1, 16)] {
            let expected = snapshot(1, size, kinds);
            assert_eq!(memo.snapshot(1, || expected.clone()), expected);
            assert!(memo.0.is_empty());
        }
        for id in 1..=1025 {
            let expected = snapshot(id, 1, 15);
            assert_eq!(memo.snapshot(id, || expected.clone()), expected);
        }
        assert_eq!(memo.0.len(), 1024);
        assert!(!memo.0.contains_key(&1025));
        assert_eq!(memo.snapshot(1, || panic!("duplicate encoding")), snapshot(1, 1, 15));
    }

    #[test]
    fn reused_entries_follow_each_ticks_audience_and_replacement() {
        let mut h = Harness::new(District, 30);
        let (first, mut a) = h.join(SessionKind::Human, Role::Player, "a");
        let (second, mut b) = h.join(SessionKind::Human, Role::Player, "b");
        let (third, mut c) = h.join(SessionKind::Human, Role::Player, "c");
        let body = |audience: [u64; 2], marker| {
            (
                Replicated(7),
                Transform::default(),
                ReplicatedVisibility { reach: Reach::Global, audience: Audience::Sessions(audience.into()) },
                Discrete(BTreeMap::from([(31, vec![marker])])),
            )
        };
        let old = h.app.world_mut().spawn(body([first, second], 1)).id();
        h.run(1);
        let initial = ticks(&mut a);
        assert_eq!(enters(&initial), [7]);
        assert_eq!(initial, ticks(&mut b));
        assert_scope(&ticks(&mut c), &[]);
        h.app.world_mut().despawn(old);
        h.app.world_mut().spawn(body([second, third], 2));
        h.run(1);
        let revoked = ticks(&mut a);
        assert_eq!(leaves(&revoked), [(7, LeaveReason::Permission)]);
        assert_scope(&revoked, &[]);
        for messages in [ticks(&mut b), ticks(&mut c)] {
            assert_eq!(enters(&messages), [7]);
            let entry = messages
                .iter()
                .find_map(|m| match m {
                    server_message::Message::EntityEnter(e) => Some(e),
                    _ => None,
                })
                .unwrap();
            assert_eq!(entry.components.iter().find(|c| c.r#type == 31).unwrap().value, [2]);
        }
    }

    #[test]
    fn public_neighbourhood_keeps_personal_selectors_and_rechecks_visibility() {
        for direct in [true, false] {
            let mut h = Harness::new(District, 30);
            h.app.world_mut().resource_mut::<Sessions>().spatial.as_mut().unwrap().direct_views = direct;
            let (alice, mut a) = h.join(SessionKind::Human, Role::Player, "a");
            let (bob, mut b) = h.join(SessionKind::Human, Role::Player, "b");
            let world = h.app.world_mut();
            world.resource_mut::<InterestAnchors>().0.extend([(alice, 1), (bob, 2)]);
            world.spawn((Replicated(1), Transform::from_xyz(1., 0., 0.), public(false)));
            let anchor = world.spawn((Replicated(2), Transform::from_xyz(8., 0., 0.), public(false))).id();
            world.spawn((Replicated(3), Transform::from_xyz(15., 0., 0.), public(false), Owner(alice)));
            world.spawn((Replicated(4), Transform::from_xyz(25., 0., 0.), public(false)));
            world.spawn((Replicated(5), Transform::default(), Owner(bob)));
            let subject = world.spawn((Replicated(6), Transform::from_xyz(3., 0., 0.), public(false))).id();
            h.send(bob, client_message::Message::Subscribe(Subscribe { subscription_id: 1, query: "entity/4".into() }));
            h.run(1);
            assert_eq!(enters(&ticks(&mut a)), [1, 2, 3, 6]);
            assert_eq!(enters(&ticks(&mut b)), [1, 2, 4, 6]);
            h.run(1);
            let order = |h: &Harness, session| {
                h.app.world().resource::<Sessions>().spatial.as_ref().unwrap().views[&session].distance_order.clone()
            };
            assert_eq!(order(&h, alice), [1, 6, 2, 3]);
            assert_eq!(order(&h, bob), [2, 6, 1, 4]);
            h.app.world_mut().get_mut::<Transform>(subject).unwrap().translation.x = 9.;
            h.run(1);
            assert_eq!(order(&h, alice), [1, 2, 6, 3]);
            ticks(&mut a);
            ticks(&mut b);
            h.app
                .world_mut()
                .entity_mut(subject)
                .insert(ReplicatedVisibility { reach: Reach::Nearby, audience: Audience::Sessions([alice].into()) });
            h.run(1);
            assert_eq!(leaves(&ticks(&mut b)), [(6, LeaveReason::Permission)]);
            h.app.world_mut().entity_mut(subject).insert(public(false));
            h.app.world_mut().get_mut::<Transform>(anchor).unwrap().translation.x = 11.;
            h.run(1);
            assert_eq!(leaves(&ticks(&mut a)), [(2, LeaveReason::OutOfScope)]);
            let moved = ticks(&mut b);
            assert_eq!(leaves(&moved), [(1, LeaveReason::OutOfScope)]);
            assert_eq!(enters(&moved), [3]);
        }
    }

    #[test]
    fn public_distance_order_matches_direct_through_churn() {
        fn capture(direct: bool) -> Vec<(Vec<u64>, Vec<server_message::Message>)> {
            let mut h = Harness::new(District, 30);
            h.app.world_mut().resource_mut::<Sessions>().spatial.as_mut().unwrap().direct_views = direct;
            let mut readers = Vec::new();
            for id in 1..=16 {
                let (session, reader) = h.join(SessionKind::Human, Role::Player, &format!("reader-{id}"));
                h.app.world_mut().resource_mut::<InterestAnchors>().0.insert(session, id);
                readers.push((session, reader));
            }
            let mut objects = Vec::new();
            for id in 1..=48 {
                let mut entity = h.app.world_mut().spawn((Replicated(id), Transform::default(), public(id == 48)));
                if id <= 16 {
                    entity.insert(Owner(readers[id as usize - 1].0));
                }
                objects.push(entity.id());
            }
            let mut result = Vec::new();
            for step in 0..18 {
                let world = h.app.world_mut();
                match step {
                    3 => {
                        world.entity_mut(objects[19]).insert(Owner(readers[1].0));
                    }
                    4 => {
                        world.entity_mut(objects[20]).insert(ReplicatedVisibility {
                            reach: Reach::Global,
                            audience: Audience::Sessions([readers[0].0].into()),
                        });
                    }
                    5 => {
                        world.entity_mut(objects[20]).insert(public(false));
                    }
                    6 => {
                        world.entity_mut(objects[21]).insert(Volatile([(77, vec![1])].into()));
                    }
                    7 => {
                        world.entity_mut(objects[21]).remove::<Volatile>();
                    }
                    8 => {
                        world.despawn(objects[22]);
                        objects[22] = world.spawn((Replicated(23), Transform::default(), public(false))).id();
                    }
                    _ => {}
                }
                let centres = if step < 3 {
                    1
                } else if step < 10 {
                    4
                } else {
                    8
                };
                for (i, &entity) in objects.iter().enumerate() {
                    let x = (i % centres) as f32 * 10. + ((i + step) % 3) as f32;
                    world.get_mut::<Transform>(entity).unwrap().translation.x = x;
                }
                h.run(1);
                let scope = h.app.world().resource::<Sessions>().spatial.as_ref().unwrap();
                for (session, reader) in &mut readers {
                    let life = ticks(reader)
                        .into_iter()
                        .filter(|packet| {
                            matches!(
                                packet,
                                server_message::Message::EntityEnter(_) | server_message::Message::EntityLeave(_)
                            )
                        })
                        .collect();
                    result.push((scope.views[session].distance_order.clone(), life));
                }
            }
            result
        }
        assert_eq!(capture(false), capture(true));
    }

    #[test]
    #[ignore = "release timing comparison of steady neighbourhoods"]
    fn measure_steady_views() {
        for centres in [1, 4, 64] {
            time_views(centres);
        }
    }

    fn time_views(centres: u64) {
        let mut h = Harness::new(District, 10000);
        for id in 1..=192 {
            let x = (id % centres) as f32 * 10. + id as f32 * 0.04;
            h.app.world_mut().spawn((Replicated(id), Transform::from_xyz(x, 0., 2.), public(false)));
        }
        let mut readers = Vec::new();
        for id in 1..=64 {
            let (session, reader) = h.join(SessionKind::Human, Role::Player, &format!("reader-{id}"));
            h.app.world_mut().resource_mut::<InterestAnchors>().0.insert(session, id);
            readers.push(reader);
        }
        h.run(1);
        for reader in &mut readers {
            assert_eq!(enters(&ticks(reader)).len(), 192 / centres as usize);
        }
        let mut times = [Vec::new(), Vec::new(), Vec::new()];
        for round in 0..22 {
            for index in [round % 3, (round + 1) % 3, (round + 2) % 3] {
                {
                    let mut sessions = h.app.world_mut().resource_mut::<Sessions>();
                    let scope = sessions.spatial.as_mut().unwrap();
                    scope.direct_views = index == 0;
                    scope.single_centre = index == 1;
                }
                let start = std::time::Instant::now();
                h.run(10);
                if round > 0 {
                    times[index].push(start.elapsed().as_nanos() / 10);
                }
                for reader in &mut readers {
                    assert!(ticks(reader).is_empty());
                }
            }
        }
        for row in &mut times {
            row.sort_unstable();
        }
        eprintln!(
            "steady centres={centres} median ns direct={} single={} dense={}",
            times[0][10], times[1][10], times[2][10]
        );
    }

    fn arrival_burst(joining: usize, direct: bool) -> (u128, Vec<Vec<server_message::Message>>) {
        let mut h = Harness::new(District, 30);
        h.app.world_mut().resource_mut::<Sessions>().spatial.as_mut().unwrap().direct_entries = direct;
        let mut readers = Vec::new();
        for i in 0..16 + joining {
            if i == 16 {
                for id in 1..=144 {
                    h.app.world_mut().spawn((
                        Replicated(id),
                        Transform::from_xyz(id as f32, 0., 2.),
                        public(true),
                        Discrete(BTreeMap::from([(31, vec![1; 16])])),
                    ));
                }
                h.run(1);
                for reader in &mut readers {
                    ticks(reader);
                }
            }
            let (_, reader) = h.join(SessionKind::Human, Role::Player, &format!("reader-{i}"));
            readers.push(reader);
        }
        for id in 145..=192 {
            h.app.world_mut().spawn((
                Replicated(id),
                Transform::from_xyz(id as f32, 0., 2.),
                public(true),
                Discrete(BTreeMap::from([(31, vec![1; 16]), (32, vec![2; 24])])),
                Volatile(BTreeMap::from([(33, vec![3; 18])])),
            ));
        }
        let start = std::time::Instant::now();
        h.app.update();
        let elapsed = start.elapsed().as_nanos();
        h.run(1);
        let packets = readers
            .iter_mut()
            .map(|reader| {
                ticks(reader).into_iter().filter(|m| matches!(m, server_message::Message::EntityEnter(_))).collect()
            })
            .collect();
        (elapsed, packets)
    }

    #[test]
    fn simultaneous_entries_match_direct_messages() {
        let (_, expected) = arrival_burst(4, true);
        let (_, actual) = arrival_burst(4, false);
        assert_eq!(expected, actual);
        for (i, row) in actual.iter().enumerate() {
            assert_eq!(row.len(), if i < 16 { 48 } else { 192 });
        }
    }

    #[test]
    #[ignore = "release timing comparison of simultaneous admissions"]
    fn measure_arrival_burst() {
        for joining in [1, 48] {
            let mut timings = [Vec::new(), Vec::new()];
            for round in 0..22 {
                for index in [round % 2, 1 - round % 2] {
                    let (elapsed, messages) = arrival_burst(joining, index == 0);
                    assert_eq!(messages.iter().map(Vec::len).sum::<usize>(), 16 * 48 + joining * 192);
                    if round > 0 {
                        timings[index].push(elapsed);
                    }
                }
            }
            for times in &mut timings {
                times.sort_unstable();
            }
            eprintln!("joining={joining} median ns direct={} reuse={}", timings[0][10], timings[1][10]);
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
                    state_identity_defaults: false,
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
            state_identity_defaults: false,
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
    fn private_updates_follow_controller_replacement_while_the_actor_stays_public() {
        let mut h = Harness::new(District, 1);
        let (old, mut a) = h.join(SessionKind::Human, Role::Player, "first");
        let (new, mut b) = h.join(SessionKind::Human, Role::Player, "second");
        let (reader, mut observer) = h.join(SessionKind::Agent, Role::Observer, "reader");
        let actor = h.app.world_mut().spawn((Replicated(1), Transform::default(), public(true), Owner(old))).id();
        let private = |session| ReplicatedVisibility {
            reach: Reach::NearbyOrSubscribed,
            audience: Audience::Sessions([session].into()),
        };
        let companion = h
            .app
            .world_mut()
            .spawn((Replicated(2), Transform::default(), Owner(old), private(old), Discrete::default()))
            .id();
        let changes = |packets: &[server_message::Message]| {
            packets
                .iter()
                .filter_map(|m| match m {
                    server_message::Message::ComponentChanged(change) if change.entity == 2 => {
                        let c = change.component.as_ref().unwrap();
                        assert_eq!(c.r#type, 10);
                        assert!(!change.removed);
                        Some(c.value.clone())
                    }
                    _ => None,
                })
                .collect::<Vec<_>>()
        };
        h.run(1);
        assert_eq!(enters(&ticks(&mut a)), [1, 2]);
        for rx in [&mut b, &mut observer] {
            let packets = ticks(rx);
            assert_eq!(enters(&packets), [1]);
            assert_scope(&packets, &[1]);
        }
        let subscribe =
            || client_message::Message::Subscribe(Subscribe { subscription_id: 1, query: "entity/2".into() });
        for session in [new, reader] {
            h.send(session, subscribe());
        }
        let value = |session: u64| Discrete(BTreeMap::from([(10, session.to_le_bytes().to_vec())]));
        h.app.world_mut().entity_mut(companion).insert(value(old));
        h.run(1);
        assert_eq!(changes(&ticks(&mut a)), [old.to_le_bytes().to_vec()]);
        assert_scope(&ticks(&mut b), &[1]);
        assert_scope(&ticks(&mut observer), &[1]);

        // Revoke and clear in the same tick. The successor must never
        // receive the previous controller's last value in its snapshot.
        h.app.world_mut().entity_mut(actor).insert(Owner(new));
        h.app.world_mut().entity_mut(companion).insert((Owner(new), private(new), Discrete::default()));
        h.run(1);
        let revoked = ticks(&mut a);
        assert_eq!(leaves(&revoked), [(2, LeaveReason::Permission)]);
        assert_scope(&revoked, &[1]);
        let admitted = ticks(&mut b);
        assert_eq!(enters(&admitted), [2]);
        assert!(changes(&admitted).is_empty());
        for packet in admitted {
            if let server_message::Message::EntityEnter(entry) = packet {
                assert!(entry.components.iter().all(|c| c.r#type != 10));
            }
        }
        assert_scope(&ticks(&mut observer), &[1]);
        h.send(old, subscribe());
        h.app.world_mut().entity_mut(companion).insert(value(new));
        h.run(1);
        assert_scope(&ticks(&mut a), &[1]);
        assert_eq!(changes(&ticks(&mut b)), [new.to_le_bytes().to_vec()]);
        assert_scope(&ticks(&mut observer), &[1]);
    }

    #[test]
    fn stationary_transform_refresh_obeys_scope_and_preserves_simulation_change_ticks() {
        use crate::world::{TransformRefresh, VolatileBandwidth};
        use std::num::NonZeroU32;
        for paced in [false, true] {
            let mut h = Harness::new(District, 30);
            if paced {
                h.app.insert_resource(VolatileBandwidth(NonZeroU32::new(1_000_000).unwrap()));
            }
            let (_, mut reader) = h.join(SessionKind::Human, Role::Observer, "guest");
            let period = TransformRefresh(NonZeroU32::new(5).unwrap());
            let mut residents = Vec::new();
            for id in 1..=512 {
                residents
                    .push(h.app.world_mut().spawn((Replicated(id), Transform::default(), public(true), period)).id());
            }
            // No marker, an unrelated volatile, and a hidden entity.
            h.app.world_mut().spawn((Replicated(513), Transform::default(), public(true)));
            h.app.world_mut().entity_mut(residents[0]).insert(Volatile([(400, vec![1])].into()));
            h.app.world_mut().spawn((Replicated(514), Transform::default(), period));
            h.run(1);
            assert_eq!(enters(&ticks(&mut reader)).len(), 513);
            let changed =
                |h: &Harness| h.app.world().entity(residents[0]).get_ref::<Transform>().unwrap().last_changed();
            let before = changed(&h);
            let mut calendar = vec![Vec::new(); 514];
            for t in 2_u64..=39 {
                h.run(1);
                let mut ids = Vec::new();
                for packet in ticks(&mut reader) {
                    if let server_message::Message::State(state) = packet {
                        assert_eq!(state.tick, t);
                        for v in state.values {
                            if v.component.unwrap().r#type == schema::TRANSFORM {
                                ids.push(v.entity);
                                calendar[v.entity as usize].push(t);
                            } else {
                                assert_eq!((t, v.entity), (30, 1));
                            }
                        }
                    }
                }
                ids.sort_unstable();
                let expected: Vec<_> = (1..=513).filter(|id| t == 30 || (*id <= 512 && id % 5 == t % 5)).collect();
                assert_eq!(ids, expected);
                if t != 30 {
                    assert!((102..=103).contains(&ids.len()));
                }
            }
            assert_eq!(changed(&h), before);
            let missed = |id: usize| {
                (1_u64..=30).filter(|start| !calendar[id].iter().any(|t| (*start + 4..=*start + 8).contains(t))).count()
            };
            assert_eq!(missed(513), 25);
            assert!((1..=512).all(|id| missed(id) == 0));
            let published = calendar[1..=512].iter().flatten().filter(|&&t| t <= 31).count();
            assert_eq!(published, 3482);

            // Tick 40 offers every fifth ID. Revoke 5, remove the option on
            // 10, and move 1 before its slot. All take effect immediately.
            h.app.world_mut().entity_mut(residents[4]).remove::<ReplicatedVisibility>();
            h.app.world_mut().entity_mut(residents[9]).remove::<TransformRefresh>();
            h.app.world_mut().entity_mut(residents[0]).get_mut::<Transform>().unwrap().translation.x = 2.;
            h.run(1);
            let packets = ticks(&mut reader);
            assert_eq!(leaves(&packets).len(), 1);
            let sent: Vec<_> = packets
                .into_iter()
                .filter_map(|p| match p {
                    server_message::Message::State(s) => Some(s.values),
                    _ => None,
                })
                .flatten()
                .map(|v| v.entity)
                .collect();
            assert!(sent.contains(&1));
            assert!(!sent.contains(&5) && !sent.contains(&10));
        }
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
