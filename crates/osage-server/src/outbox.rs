// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Per-peer output buffering. Scoped worlds can forget superseded volatile
//! values while keeping lifecycle events and state delivery instructions ordered.
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    sync::{Arc, Mutex},
    time::Instant,
};

use anyhow::{Result, anyhow};
use osage_proto::v0::{EntityComponent, Goodbye, GoodbyeReason, ServerMessage, StateDatagram, server_message::Message};
use osage_region_link::Delivery;
use prost::Message as _;
use tokio::sync::{Notify, mpsc};

// Charge framing, per-entry metadata and indices in addition to protobuf body bytes.
const LIMIT: usize = 4 * 1024 * 1024;
const ENTRY_CHARGE: usize = 256;

#[derive(Clone)]
pub(crate) enum Outbox {
    Public(mpsc::UnboundedSender<Delivery>),
    Scoped(Arc<Shared>, mpsc::Sender<()>),
}

pub(crate) struct Outgoing {
    queue: OutputQueue,
    mirror_probe: Option<crate::mirror_timing::Probe>,
    suffix: osage_proto::suffix::Bases,
}

enum OutputQueue {
    Public(mpsc::UnboundedReceiver<Delivery>),
    Scoped(Arc<Shared>, mpsc::Receiver<()>),
}

pub(crate) struct Shared {
    state: Mutex<Queue>,
    overload: Notify,
}

pub(crate) fn channel(scoped: bool) -> (Outbox, Outgoing) {
    if !scoped {
        let (tx, rx) = mpsc::unbounded_channel();
        return (Outbox::Public(tx), Outgoing::new(OutputQueue::Public(rx)));
    }
    let state = Arc::new(Shared { state: Mutex::new(Queue::new(LIMIT)), overload: Notify::new() });
    let (tx, rx) = mpsc::channel(1);
    (Outbox::Scoped(state.clone(), tx), Outgoing::new(OutputQueue::Scoped(state, rx)))
}

impl Outbox {
    pub(crate) fn send(&self, delivery: Delivery) -> Result<()> {
        match self {
            Self::Public(tx) => tx.send(delivery).map_err(|_| anyhow!("peer output closed")),
            Self::Scoped(shared, tx) => {
                if tx.is_closed() {
                    return Err(anyhow!("peer output closed"));
                }
                let mut queue = shared.state.lock().expect("peer outbox");
                if queue.overloaded {
                    return Err(anyhow!("peer outbox overloaded"));
                }
                queue.push(delivery);
                if queue.overloaded {
                    tracing::warn!(
                        peak_bytes = queue.peak,
                        oldest_ms = queue.max_age_ms,
                        coalesced = queue.coalesced,
                        purged = queue.purged,
                        dropped = queue.dropped,
                        "scoped peer outbox overloaded"
                    );
                    shared.overload.notify_one();
                }
                let _ = tx.try_send(());
                Ok(())
            }
        }
    }

    pub(crate) fn report(&self, session: u64) {
        if let Self::Scoped(shared, _) = self {
            let q = shared.state.lock().expect("peer outbox");
            tracing::debug!(
                session,
                peak_bytes = q.peak,
                oldest_ms = q.max_age_ms,
                coalesced = q.coalesced,
                purged = q.purged,
                dropped = q.dropped,
                "scoped outbox at leave"
            );
        }
    }

    pub(crate) async fn overloaded(&self) {
        match self {
            Self::Public(_) => std::future::pending().await,
            Self::Scoped(shared, _) => shared.overload.notified().await,
        }
    }
}

impl Outgoing {
    fn new(queue: OutputQueue) -> Self {
        Self { queue, mirror_probe: None, suffix: Default::default() }
    }

    pub(crate) async fn recv(&mut self) -> Option<Delivery> {
        let mut delivery = self.queue.recv().await?;
        if let Some(probe) = &self.mirror_probe {
            let now = crate::now_us();
            if let Some(stamp) = probe.stamp(&delivery) {
                stamp.record("pop", now, now);
            }
        } else if let Delivery::Automatic(packet) = &delivery
            && matches!(packet.message, Some(Message::Welcome(_)))
        {
            self.mirror_probe = crate::mirror_timing::Probe::welcome(packet);
        }
        // Only this transport's surviving, ordered reliable deliveries can become references.
        if let Delivery::Automatic(packet) = &mut delivery {
            self.suffix.encode(packet);
        }
        Some(delivery)
    }
}

impl OutputQueue {
    async fn recv(&mut self) -> Option<Delivery> {
        match self {
            Self::Public(rx) => rx.recv().await,
            Self::Scoped(shared, rx) => loop {
                {
                    let mut queue = shared.state.lock().expect("peer outbox");
                    if let Some(delivery) = queue.pop() {
                        return Some(delivery);
                    }
                    if queue.overloaded {
                        return None;
                    }
                }
                rx.recv().await?;
            },
        }
    }
}

type ComponentKey = (u64, u32);

struct Slot {
    delivery: Delivery,
    charge: usize,
    queued_at: Instant,
}

fn state(delivery: &Delivery) -> Option<&StateDatagram> {
    match delivery {
        Delivery::ReliableState(s) => Some(s),
        Delivery::Automatic(m) | Delivery::TickPart { message: m, .. } => match &m.message {
            Some(Message::State(s)) => Some(s),
            _ => None,
        },
    }
}

fn component(value: &EntityComponent) -> Option<ComponentKey> {
    Some((value.entity, value.component.as_ref()?.r#type))
}

fn reliable_entity(delivery: &Delivery) -> Option<u64> {
    let (Delivery::Automatic(m) | Delivery::TickPart { message: m, .. }) = delivery else {
        return None;
    };
    match &m.message {
        Some(Message::EntityEnter(e)) => Some(e.entity),
        Some(Message::ComponentChanged(c)) => Some(c.entity),
        _ => None,
    }
}

fn deliver_state(s: StateDatagram, reliable: bool) -> Delivery {
    if reliable {
        Delivery::ReliableState(s)
    } else {
        Delivery::automatic(ServerMessage { message: Some(Message::State(s)) })
    }
}

struct Queue {
    limit: usize,
    next: u64,
    slots: BTreeMap<u64, Slot>,
    latest: BTreeMap<ComponentKey, u64>,
    clock_only: Option<u64>,
    volatile: BTreeSet<u64>,
    controls: HashMap<u64, BTreeSet<u64>>,
    bytes: usize,
    peak: usize,
    max_age_ms: u128,
    coalesced: u64,
    purged: u64,
    dropped: u64,
    overloaded: bool,
}

impl Queue {
    fn new(limit: usize) -> Self {
        Self {
            limit,
            next: 0,
            slots: Default::default(),
            latest: Default::default(),
            clock_only: None,
            volatile: Default::default(),
            controls: Default::default(),
            bytes: 0,
            peak: 0,
            max_age_ms: 0,
            coalesced: 0,
            purged: 0,
            dropped: 0,
            overloaded: false,
        }
    }

    fn remove(&mut self, id: u64) -> Slot {
        let slot = self.slots.remove(&id).expect("indexed outbox entry");
        self.bytes -= slot.charge;
        self.max_age_ms = self.max_age_ms.max(slot.queued_at.elapsed().as_millis());
        if let Some(s) = state(&slot.delivery) {
            if let Some(key) = s.values.first().and_then(component) {
                self.latest.remove(&key);
            } else {
                self.clock_only = None;
            }
            self.volatile.remove(&id);
        }
        if let Some(entity) = reliable_entity(&slot.delivery)
            && let Some(ids) = self.controls.get_mut(&entity)
        {
            ids.remove(&id);
            if ids.is_empty() {
                self.controls.remove(&entity);
            }
        }
        slot
    }

    fn insert(&mut self, delivery: Delivery, body_size: usize) {
        let charge = ENTRY_CHARGE + body_size;
        let id = self.next;
        self.next += 1;
        if let Some(s) = state(&delivery) {
            if let Some(key) = s.values.first().and_then(component) {
                self.latest.insert(key, id);
            } else {
                self.clock_only = Some(id);
            }
            self.volatile.insert(id);
        }
        if let Some(entity) = reliable_entity(&delivery) {
            self.controls.entry(entity).or_default().insert(id);
        }
        self.slots.insert(id, Slot { delivery, charge, queued_at: Instant::now() });
        self.bytes += charge;
        self.peak = self.peak.max(self.bytes);
    }

    fn purge(&mut self, entity: u64) {
        let mut ids: Vec<_> = self.latest.range((entity, 0)..=(entity, u32::MAX)).map(|(_, id)| *id).collect();
        if let Some(controls) = self.controls.get(&entity) {
            ids.extend(controls);
        }
        self.purged += ids.len() as u64;
        for id in ids {
            self.remove(id);
        }
    }

    fn offer_state(&mut self, s: StateDatagram, reliable: bool) {
        // A marked reliable pose may supply the last selected value. Preserve
        // the original datagram clock without creating an unbounded idle queue.
        if s.values.is_empty() {
            if let Some(id) = self.clock_only {
                self.remove(id);
                self.coalesced += 1;
            }
            let bytes = s.encoded_len() + 8;
            if self.bytes.saturating_add(ENTRY_CHARGE + bytes) <= self.limit {
                self.insert(deliver_state(s, reliable), bytes);
            } else {
                self.dropped += 1;
            }
            return;
        }
        for value in s.values {
            let Some(key) = component(&value) else {
                continue;
            };
            if let Some(&id) = self.latest.get(&key) {
                if state(&self.slots[&id].delivery).unwrap().tick > s.tick {
                    self.dropped += 1;
                    continue;
                }
                self.remove(id);
                self.coalesced += 1;
            }
            let single = StateDatagram { tick: s.tick, server_time_us: s.server_time_us, values: vec![value] };
            let body = single.encoded_len() + 8;
            // The region supplies nearer transforms first. Replace old-tick
            // backlog before dropping a value from the current ordered batch.
            if ENTRY_CHARGE + body <= self.limit {
                while self.bytes.saturating_add(ENTRY_CHARGE + body) > self.limit {
                    let Some(oldest) = self.volatile.first().copied() else { break };
                    if state(&self.slots[&oldest].delivery).unwrap().tick >= s.tick {
                        break;
                    }
                    self.remove(oldest);
                    self.dropped += 1;
                }
            }
            if self.bytes.saturating_add(ENTRY_CHARGE + body) > self.limit {
                self.dropped += 1;
                continue;
            }
            self.insert(deliver_state(single, reliable), body);
        }
    }

    fn push(&mut self, delivery: Delivery) {
        let reliable = matches!(delivery, Delivery::ReliableState(_));
        let part = match &delivery {
            Delivery::TickPart { part, .. } => Some(*part),
            _ => None,
        };
        let message = ServerMessage::from(delivery);
        if let Some(Message::State(s)) = message.message {
            self.offer_state(s, reliable);
            return;
        }
        match &message.message {
            Some(Message::EntityLeave(e)) => self.purge(e.entity),
            Some(Message::EntityEnter(e)) => self.purge(e.entity),
            Some(Message::ComponentChanged(c)) => {
                if let Some(v) = &c.component
                    && let Some(&id) = self.latest.get(&(c.entity, v.r#type))
                {
                    self.remove(id);
                    self.purged += 1;
                }
            }
            _ => {}
        }
        let size = message.encoded_len();
        while self.bytes.saturating_add(ENTRY_CHARGE + size) > self.limit {
            if let Some(id) = self.volatile.first().copied() {
                self.remove(id);
                self.dropped += 1;
                continue;
            }
            if let Some((_, slot)) = self.slots.first_key_value() {
                self.max_age_ms = self.max_age_ms.max(slot.queued_at.elapsed().as_millis());
            }
            self.slots.clear();
            self.controls.clear();
            self.latest.clear();
            self.volatile.clear();
            self.bytes = 0;
            self.overloaded = true;
            let bye = ServerMessage {
                message: Some(Message::Goodbye(Goodbye {
                    reason: GoodbyeReason::Overload.into(),
                    detail: "reliable peer outbox exceeded its byte budget".into(),
                })),
            };
            let n = bye.encoded_len();
            self.insert(Delivery::automatic(bye), n);
            return;
        }
        let delivery = match part {
            Some(part) => Delivery::TickPart { message: Box::new(message), part },
            None => Delivery::automatic(message),
        };
        self.insert(delivery, size);
    }

    fn pop(&mut self) -> Option<Delivery> {
        let id = *self.slots.first_key_value()?.0;
        let first = self.remove(id).delivery;
        let reliable = matches!(first, Delivery::ReliableState(_));
        if state(&first).is_none() {
            return Some(first);
        }
        let Some(Message::State(mut batch)) = ServerMessage::from(first).message else { unreachable!() };
        while let Some((&id, next)) = self.slots.first_key_value() {
            let Some(s) = state(&next.delivery) else {
                break;
            };
            if matches!(next.delivery, Delivery::ReliableState(_)) != reliable
                || s.tick != batch.tick
                || s.server_time_us != batch.server_time_us
            {
                break;
            }
            let message = ServerMessage::from(self.remove(id).delivery);
            if let Some(Message::State(mut s)) = message.message {
                batch.values.append(&mut s.values);
            }
        }
        Some(deliver_state(batch, reliable))
    }
}

#[cfg(test)]
mod admission;
#[cfg(test)]
mod advisory;

#[cfg(all(test, unix))]
#[tokio::test]
#[ignore = "started by check-live-walk-browser.mjs with a local Chromium client"]
async fn browser_walk_loopback() {
    tokio::time::timeout(std::time::Duration::from_secs(45), advisory::browser_walk()).await.unwrap();
}

#[cfg(all(test, unix))]
#[tokio::test]
#[ignore = "started by check-door-recovery.mjs in a loopback namespace"]
async fn door_recovery_loopback() {
    tokio::time::timeout(std::time::Duration::from_secs(50), advisory::door_recovery()).await.unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_proto::v0::{Component, ComponentChanged, EntityEnter, EntityLeave, TimeSync};
    use osage_region_link::{Router, ToGateway};

    #[test]
    fn revoking_either_member_of_a_tick_pair_keeps_only_the_other() {
        use osage_region_link::TickPart;
        for gone in [1, 2] {
            let mut q = Queue::new(LIMIT);
            for (entity, part) in [(1, TickPart::First(17)), (2, TickPart::Second(17))] {
                let m = Message::ComponentChanged(ComponentChanged {
                    entity,
                    component: Some(Component { r#type: 9, value: vec![1] }),
                    removed: false,
                    projects_transform: false,
                });
                q.push(Delivery::TickPart { part, message: Box::new(ServerMessage { message: Some(m) }) });
            }
            q.push(Delivery::automatic(control(Message::EntityLeave(EntityLeave {
                entity: gone,
                ..Default::default()
            }))));
            let Some(Delivery::TickPart { message, part }) = q.pop() else { panic!("surviving change") };
            assert!(matches!(message.message,Some(Message::ComponentChanged(change)) if change.entity==3-gone));
            assert_eq!(part, if gone == 1 { TickPart::Second(17) } else { TickPart::First(17) });
            assert!(matches!(ServerMessage::from(q.pop().unwrap()).message, Some(Message::EntityLeave(_))));
            assert!(q.pop().is_none());
        }
    }

    fn sample(tick: u64, ids: &[u64]) -> StateDatagram {
        StateDatagram {
            tick,
            server_time_us: tick * 1000,
            values: ids
                .iter()
                .map(|&entity| EntityComponent {
                    entity,
                    component: Some(Component { r#type: 1, value: tick.to_le_bytes().to_vec() }),
                })
                .collect(),
        }
    }
    fn control(m: Message) -> ServerMessage {
        ServerMessage { message: Some(m) }
    }

    #[tokio::test]
    async fn a_slow_route_coalesces_while_a_fast_peer_receives_every_tick() {
        let (slow, mut s) = channel(true);
        let (fast, mut f) = channel(true);
        let mut router = Router::<Delivery>::default();
        for (id, tx) in [(1, slow.clone()), (2, fast)] {
            router.open_with_sink(id, true, move |m| tx.send(m).unwrap());
            router.deliver(ToGateway::Joined { session: id });
        }
        for tick in 1..=512 {
            let state = sample(tick, &[7, 9]);
            router.deliver(ToGateway::SendReliableState { session: 1, state: state.clone() });
            router.deliver(ToGateway::Send { session: 2, message: control(Message::State(state.clone())) });
            assert_eq!(f.recv().await, Some(Delivery::automatic(control(Message::State(state)))));
        }
        // A stale enter and discrete update from a revoked entity are also purged.
        let enter = control(Message::EntityEnter(EntityEnter { entity: 7, ..Default::default() }));
        let changed = control(Message::ComponentChanged(ComponentChanged {
            entity: 7,
            component: Some(Component { r#type: 2, value: vec![8] }),
            removed: false,
            projects_transform: false,
        }));
        let leave = control(Message::EntityLeave(EntityLeave { entity: 7, reason: 3 }));
        for message in [enter, changed, leave.clone()] {
            router.deliver(ToGateway::Send { session: 1, message });
        }
        assert_eq!(s.recv().await, Some(Delivery::ReliableState(sample(512, &[9]))));
        assert_eq!(s.recv().await, Some(Delivery::automatic(leave)));
        let Outbox::Scoped(shared, _) = slow else { unreachable!() };
        let q = shared.state.lock().unwrap();
        assert_eq!(q.coalesced, 1022);
        assert_eq!(q.purged, 3);
        assert_eq!(q.bytes, 0);
        assert!(q.peak < 2048);
        println!(
            "fast_ticks=512 slow_ticks=1 peak_charged_bytes={} oldest_age_ms={} coalesced={} purged={}",
            q.peak, q.max_age_ms, q.coalesced, q.purged
        );
    }

    #[tokio::test]
    async fn scoped_suffixes_reference_only_transport_visible_controls() {
        let (tx, mut rx) = channel(true);
        let send = |m| tx.send(Delivery::automatic(control(m))).unwrap();
        let component = |value: &[u8]| Component { r#type: 2, value: value.to_vec() };
        let snapshot = |v: &[u8]| {
            Message::EntityEnter(EntityEnter { entity: 7, components: vec![component(v)], snapshot_tick: Some(9) })
        };
        let change = |v: &[u8]| {
            Message::ComponentChanged(ComponentChanged {
                entity: 7,
                component: Some(component(v)),
                removed: false,
                projects_transform: false,
            })
        };
        let leave = Message::EntityLeave(EntityLeave { entity: 7, reason: 1 });
        let welcome = Message::Welcome(osage_proto::v0::Welcome { suffix_components: vec![2], ..Default::default() });
        send(welcome);
        rx.recv().await.unwrap();
        send(snapshot(b"initial-value"));
        send(change(b"first-value"));
        send(leave.clone());
        send(snapshot(b"new-reference"));
        send(change(b"end-reference"));
        let next = |d: Delivery| ServerMessage::from(d).message.unwrap();
        assert_eq!(next(rx.recv().await.unwrap()), leave);
        assert_eq!(next(rx.recv().await.unwrap()), snapshot(b"new-reference"));
        let Message::ComponentSuffix(d) = next(rx.recv().await.unwrap()) else { panic!("expected compact change") };
        assert_eq!((d.prefix, d.suffix_bytes), (b"end".to_vec(), 10));
    }

    #[test]
    fn projection_only_clocks_do_not_accumulate_in_a_scoped_outbox() {
        let mut q = Queue::new(1024);
        for tick in 11..=30 {
            q.push(deliver_state(sample(tick, &[]), false));
        }
        assert_eq!(q.pop(), Some(deliver_state(sample(30, &[]), false)));
        assert_eq!(q.coalesced, 19);
        assert!(q.pop().is_none());
    }

    #[test]
    fn newer_near_values_replace_backlog_and_keep_their_original_tick() {
        let mut q = Queue::new(630);
        q.push(deliver_state(sample(5, &[8, 9]), false));
        q.push(deliver_state(sample(6, &[2, 3, 4]), false));
        assert_eq!(q.pop(), Some(deliver_state(sample(6, &[2, 3]), false)));
        assert!(q.pop().is_none());
        assert!(q.peak <= 630);
    }

    #[tokio::test]
    async fn reliable_overload_wakes_a_blocked_session_and_leaves_a_goodbye() {
        let (tx, mut rx) = channel(true);
        let Outbox::Scoped(shared, _) = &tx else { unreachable!() };
        shared.state.lock().unwrap().limit = 800;
        let event = || Delivery::automatic(control(Message::TimeSync(TimeSync::default())));
        for _ in 0..4 {
            tx.send(event()).unwrap();
        }
        tokio::time::timeout(std::time::Duration::from_secs(1), tx.overloaded()).await.unwrap();
        assert!(tx.send(event()).is_err());
        assert!(
            matches!(rx.recv().await.map(ServerMessage::from).and_then(|m| m.message),Some(Message::Goodbye(bye)) if bye.reason()==GoodbyeReason::Overload)
        );
        assert!(rx.recv().await.is_none());
        assert!(shared.state.lock().unwrap().peak <= 800);
    }
}
