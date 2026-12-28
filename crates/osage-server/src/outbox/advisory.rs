// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Offline dispatch fixture. The ordinary route never carries a private payload.
use super::{Outgoing, channel};
use osage_proto::v0::{Component, EntityComponent, ServerMessage, StateDatagram, server_message::Message};
use osage_region_link::{Delivery, Router, ToGateway};
use prost::Message as _;
use std::sync::Mutex;

#[cfg(unix)]
mod authority;
#[cfg(unix)]
pub(super) use authority::live::{browser_walk, door_recovery};
#[cfg(unix)]
mod writer;

const POSE: u32 = 17;

#[derive(Clone, Copy, PartialEq, Eq)]
struct Grant {
    session: u64,
    actor: u64,
    generation: u64,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Visibility {
    grant: Grant,
    entity: u64,
    snapshot: u64,
    first_tick: u64,
    home: bool,
    visible: bool,
    resumable: bool,
}

#[derive(Clone)]
struct Pending {
    visibility: Option<Visibility>,
    grant: Grant,
    tick: u64,
    prepared: u64,
    pose_type: u32,
    public_pose: Vec<u8>,
    private: Vec<u8>,
}

#[derive(Default)]
struct Slot {
    visibility: Option<Visibility>,
    actor: Option<u64>,
    generation: u64,
    active: Option<Grant>,
    pending: Option<Pending>,
    latest: Option<u64>,
    ready: Option<u64>,
    awaiting_verdict: bool,
    #[cfg(unix)]
    journal_version: Option<[u8; 32]>,
    #[cfg(unix)]
    verified: Option<std::fs::File>,
    #[cfg(unix)]
    payload: Option<[u8; 32]>,
}

// One slot per actor. The fixture injects ordered authority decisions independently
// of the route. Returning to the original session still needs a fresh generation.
#[derive(Default)]
struct Gate(Mutex<Slot>, Confirmation);

#[derive(Default)]
enum Confirmation {
    #[default]
    Local,
    Regional,
    #[cfg(unix)]
    SharedJournal(authority::live::Approval),
}

impl Gate {
    fn install(&self, grant: Grant) -> bool {
        let mut slot = self.0.lock().unwrap();
        if slot.actor.is_some_and(|id| id != grant.actor) || grant.generation <= slot.generation {
            return false;
        }
        *slot = Slot {
            visibility: slot.visibility,
            actor: Some(grant.actor),
            generation: grant.generation,
            active: Some(grant),
            ..Default::default()
        };
        true
    }

    fn revoke(&self, grant: Grant) {
        let mut slot = self.0.lock().unwrap();
        // A revocation may overtake the matching grant. Retain its generation
        // even when the writer has never seen the corresponding installation.
        if slot.actor.is_some_and(|id| id != grant.actor) {
            return;
        }
        if slot.active == Some(grant) || grant.generation > slot.generation {
            *slot = Slot {
                visibility: slot.visibility,
                actor: Some(grant.actor),
                generation: grant.generation,
                ..Default::default()
            };
        }
    }

    fn stage(&self, value: Pending) -> bool {
        self.stage_sample(value.grant, value.tick, Some(value))
    }

    // A confirmed empty queue supersedes a pending or already prepared tail
    // even when the new public State is still behind an older delivery.
    fn stage_sample(&self, grant: Grant, tick: u64, pending: Option<Pending>) -> bool {
        let mut slot = self.0.lock().unwrap();
        if slot.active != Some(grant)
            || slot.latest.is_some_and(|latest| latest >= tick)
            || pending.as_ref().is_some_and(|p| p.grant != grant || p.tick != tick)
        {
            return false;
        }
        slot.latest = Some(tick);
        slot.ready = None;
        slot.pending = pending;
        #[cfg(unix)]
        {
            slot.journal_version = None;
            slot.verified = None;
            if matches!(self.1, Confirmation::SharedJournal(_)) {
                slot.payload = slot.pending.as_ref().map(Pending::payload_digest);
            }
        }
        slot.awaiting_verdict = !matches!(self.1, Confirmation::Local);
        true
    }

    fn prepare(&self, session: u64, delivery: &Delivery) -> Option<Pending> {
        self.prepare_if(session, delivery, |_| true)
    }

    fn prepare_if(
        &self,
        session: u64,
        delivery: &Delivery,
        accepts: impl FnOnce(Option<Visibility>) -> bool,
    ) -> Option<Pending> {
        let Delivery::Automatic(packet) = delivery else { return None };
        let Some(Message::State(state)) = &packet.message else { return None };
        let mut slot = self.0.lock().unwrap();
        if session != slot.active?.session || !accepts(slot.visibility) {
            return None;
        }
        if slot.latest.is_none_or(|tick| state.tick > tick) {
            slot.latest = Some(state.tick);
            slot.pending = None;
            slot.ready = None;
            return None;
        }
        let pending = slot.pending.as_ref()?;
        if state.tick != pending.tick {
            return None;
        }
        if state.server_time_us != pending.prepared
            || !state.values.iter().any(|v| {
                v.entity == pending.grant.actor
                    && v.component
                        .as_ref()
                        .is_some_and(|c| c.r#type == pending.pose_type && c.value == pending.public_pose)
            })
        {
            return None;
        }
        let mut candidate = slot.pending.take()?;
        candidate.visibility = slot.visibility;
        slot.ready = Some(state.tick);
        Some(candidate)
    }

    // The last check and the synchronous handoff have one ordering with revocation.
    // No writer lock is held across an await. Already committed bytes cannot be recalled.
    fn commit(&self, session: u64, value: Pending, sink: &mut Vec<Vec<u8>>) {
        self.commit_with(session, value, |bytes| sink.push(bytes));
    }

    fn commit_with(&self, session: u64, value: Pending, send: impl FnOnce(Vec<u8>)) {
        let mut slot = self.0.lock().unwrap();
        if slot.active == Some(value.grant)
            && session == value.grant.session
            && !slot.awaiting_verdict
            && slot.ready == Some(value.tick)
            && slot.visibility == value.visibility
        {
            slot.ready = None;
            #[cfg(unix)]
            let _guard = if let Confirmation::SharedJournal(approval) = &self.1 {
                let Some(file) = slot.verified.take() else { return };
                if slot.payload.take() != Some(value.payload_digest()) {
                    return;
                }
                match approval.check(file) {
                    Ok(guard) => Some(guard),
                    Err(authority::live::Failure::Sample) => return,
                    Err(authority::live::Failure::Home) => {
                        slot.active = None;
                        return;
                    }
                }
            } else {
                None
            };
            send(value.private);
        }
    }
}

fn open(router: &mut Router<Delivery>, session: u64, scoped: bool) -> Outgoing {
    let (tx, rx) = channel(scoped);
    router.open_with_checked_sink(session, true, move |m| tx.send(m).is_ok());
    router.deliver(ToGateway::Joined { session });
    rx
}

const HOME: Grant = Grant { session: 7, actor: 42, generation: 1 };

fn sample(grant: Grant, tick: u64) -> (Pending, ServerMessage) {
    let pending = Pending {
        visibility: None,
        grant,
        tick,
        prepared: tick * 1000,
        pose_type: POSE,
        public_pose: vec![8, 2],
        private: format!("private-{}-{tick}", grant.generation).into_bytes(),
    };
    let state = StateDatagram {
        tick,
        server_time_us: pending.prepared,
        values: vec![EntityComponent {
            entity: grant.actor,
            component: Some(Component { r#type: POSE, value: pending.public_pose.clone() }),
        }],
    };
    (pending, ServerMessage { message: Some(Message::State(state)) })
}

fn broadcast(router: &mut Router<Delivery>, message: &ServerMessage) {
    let wire = ToGateway::Broadcast { message: message.clone() }.encode();
    router.deliver(ToGateway::decode(&wire).unwrap());
}

#[tokio::test]
async fn closing_a_route_does_not_cancel_its_queued_state() {
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut old = open(&mut router, HOME.session, scoped);
        let gate = Gate::default();
        assert!(gate.install(HOME));
        let (hint, state) = sample(HOME, 10);
        assert!(gate.stage(hint.clone()));
        broadcast(&mut router, &state);
        gate.revoke(HOME);
        router.deliver(ToGateway::Left { session: HOME.session });
        let queued = old.recv().await.unwrap();
        assert!(gate.prepare(HOME.session, &queued).is_none());
        assert_eq!(ServerMessage::from(queued), state);
        assert!(old.recv().await.is_none());
        assert!(!gate.install(HOME));
        assert!(!gate.stage(hint));
    }
}

#[tokio::test]
async fn transfer_and_return_cancel_a_pop_that_already_reached_the_writer() {
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut owner = open(&mut router, HOME.session, scoped);
        let mut spectator = open(&mut router, 9, scoped);
        let gate = Gate::default();
        assert!(gate.install(HOME));
        let (hint, state) = sample(HOME, 10);
        assert!(gate.stage(hint));
        broadcast(&mut router, &state);
        let other = spectator.recv().await.unwrap();
        assert!(gate.prepare(9, &other).is_none());
        assert_eq!(ServerMessage::from(other).encode_to_vec(), state.encode_to_vec());
        let waiting = gate.prepare(HOME.session, &owner.recv().await.unwrap()).unwrap();
        let away = Grant { session: 8, generation: 2, ..HOME };
        let returned = Grant { generation: 3, ..HOME };
        assert!(gate.install(away));
        assert!(gate.install(returned));
        gate.revoke(away);
        assert!(!gate.install(away));
        let mut writes = vec![];
        gate.commit(HOME.session, waiting, &mut writes);
        assert!(writes.is_empty());
        let (fresh, state) = sample(returned, 11);
        assert!(gate.stage(fresh.clone()));
        broadcast(&mut router, &state);
        let current = owner.recv().await.unwrap();
        let ready = gate.prepare(HOME.session, &current).unwrap();
        assert!(gate.prepare(HOME.session, &current).is_none());
        gate.commit(9, ready.clone(), &mut writes);
        assert!(writes.is_empty());
        gate.commit(HOME.session, ready, &mut writes);
        assert_eq!(writes, [fresh.private]);
    }
}

#[tokio::test]
async fn supersession_and_duplicate_delivery_cannot_revive_a_sample() {
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut owner = open(&mut router, HOME.session, scoped);
        let gate = Gate::default();
        assert!(gate.install(HOME));
        let (old, first) = sample(HOME, 10);
        let (new, second) = sample(HOME, 11);
        assert!(gate.stage(old.clone()));
        broadcast(&mut router, &first);
        let ready = gate.prepare(HOME.session, &owner.recv().await.unwrap()).unwrap();
        assert!(!gate.stage(old));
        assert!(gate.stage(new.clone()));
        let mut writes = vec![];
        gate.commit(HOME.session, ready, &mut writes);
        assert!(writes.is_empty());
        broadcast(&mut router, &second);
        let ready = gate.prepare(HOME.session, &owner.recv().await.unwrap()).unwrap();
        gate.commit(HOME.session, ready.clone(), &mut writes);
        gate.commit(HOME.session, ready, &mut writes);
        assert_eq!(writes, [new.private]);
        let (pending, third) = sample(HOME, 12);
        assert!(gate.stage(pending.clone()));
        broadcast(&mut router, &third);
        let (_, fourth) = sample(HOME, 13);
        broadcast(&mut router, &fourth);
        if !scoped {
            // The public queue preserves both samples. The scoped queue replaces the older value.
            assert_eq!(ServerMessage::from(owner.recv().await.unwrap()), third);
        }
        let surviving = owner.recv().await.unwrap();
        assert_eq!(ServerMessage::from(surviving.clone()), fourth);
        assert!(gate.prepare(HOME.session, &surviving).is_none());
        assert!(!gate.stage(pending));
    }
}

#[tokio::test]
async fn a_paused_writer_observes_replacement_before_commit() {
    use std::sync::Arc;
    use tokio::sync::oneshot;
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut old = open(&mut router, HOME.session, scoped);
        let gate = Arc::new(Gate::default());
        assert!(gate.install(HOME));
        let (pending, state) = sample(HOME, 10);
        assert!(gate.stage(pending));
        broadcast(&mut router, &state);
        let (pop, popped) = oneshot::channel();
        let (resume, paused) = oneshot::channel();
        let writer = gate.clone();
        let task = tokio::spawn(async move {
            let item = writer.prepare(HOME.session, &old.recv().await.unwrap()).unwrap();
            pop.send(()).unwrap();
            paused.await.unwrap();
            let mut writes = vec![];
            writer.commit(HOME.session, item, &mut writes);
            writes
        });
        popped.await.unwrap();
        gate.revoke(HOME);
        router.deliver(ToGateway::Left { session: HOME.session });
        let replacement = Grant { session: 8, generation: 2, ..HOME };
        let mut active = open(&mut router, replacement.session, scoped);
        assert!(gate.install(replacement));
        let (fresh, state) = sample(replacement, 11);
        assert!(gate.stage(fresh.clone()));
        broadcast(&mut router, &state);
        let item = gate.prepare(replacement.session, &active.recv().await.unwrap()).unwrap();
        resume.send(()).unwrap();
        assert!(task.await.unwrap().is_empty());
        let mut writes = vec![];
        gate.commit(replacement.session, item, &mut writes);
        assert_eq!(writes, [fresh.private]);
    }
}

#[test]
fn matching_the_tick_alone_cannot_release_an_advisory() {
    let gate = Gate::default();
    assert!(gate.install(HOME));
    let (pending, message) = sample(HOME, 10);
    assert!(gate.stage(pending));
    let Some(Message::State(original)) = message.message else { unreachable!() };
    assert!(gate.prepare(HOME.session, &Delivery::ReliableState(original.clone())).is_none());
    for change in 0..5 {
        let mut state = original.clone();
        let value = &mut state.values[0];
        match change {
            0 => state.server_time_us += 1,
            1 => value.entity += 1,
            2 => value.component.as_mut().unwrap().r#type += 1,
            3 => value.component.as_mut().unwrap().value.push(1),
            _ => state.tick -= 1,
        }
        let packet = ServerMessage { message: Some(Message::State(state)) };
        assert!(gate.prepare(HOME.session, &Delivery::automatic(packet)).is_none());
    }
    let packet = ServerMessage { message: Some(Message::State(original)) };
    assert!(gate.prepare(HOME.session, &Delivery::automatic(packet)).is_some());
}

#[test]
fn revocation_can_precede_installation_but_cannot_cross_actors() {
    let gate = Gate::default();
    gate.revoke(HOME);
    assert!(!gate.install(HOME));
    let returned = Grant { generation: 3, ..HOME };
    gate.revoke(Grant { actor: 99, ..returned });
    assert!(gate.install(returned));
    gate.revoke(Grant { session: 99, ..returned });
    assert!(gate.stage(sample(returned, 16).0));
}

fn decision(sample: &serde_json::Value) -> (Grant, u64) {
    (
        Grant {
            actor: sample["actor"].as_u64().unwrap(),
            session: sample["session"].as_u64().unwrap(),
            generation: sample["generation"].as_u64().unwrap(),
        },
        sample["tick"].as_u64().unwrap(),
    )
}

#[cfg(unix)]
#[tokio::test]
#[ignore = "requires OSAGE_ADVISORY_TRACE with a surviving walker mirror"]
async fn mirror_retirement_invalidates_pending_and_prepared_feedback() {
    let trace = std::fs::read_to_string(std::env::var_os("OSAGE_ADVISORY_TRACE").unwrap()).unwrap();
    let mut cases = std::collections::BTreeSet::new();
    for (_, row) in trace.lines().filter_map(|line| line.split_once("advisory-retired=")) {
        let (independent, restart, original, retired): (bool, String, serde_json::Value, serde_json::Value) =
            serde_json::from_str(row).unwrap();
        assert!(matches!(restart.as_str(), "down" | "registered" | "started"));
        assert!(cases.insert((independent, restart)));
        let (old, tick) = decision(&original);
        let (end, last) = decision(&retired);
        assert_eq!((tick, last, old.actor), (17, 17, end.actor));
        assert_eq!((old.session, old.generation, end.session, end.generation), (7, 3, 10, 4));
        for scoped in [false, true] {
            for prepared in [false, true] {
                for grant in [old, end] {
                    for tcp in [false, true] {
                        authority::retirement(grant, end, tick, scoped, prepared, tcp).await;
                    }
                }
            }
        }
    }
    assert_eq!(cases.len(), 6);
}

#[cfg(unix)]
#[tokio::test]
#[ignore = "requires OSAGE_ADVISORY_TRACE with a same-session controller return"]
async fn returning_controller_invalidates_a_prepared_write_even_if_the_middle_decision_is_delayed() {
    let trace = std::fs::read_to_string(std::env::var_os("OSAGE_ADVISORY_TRACE").unwrap()).unwrap();
    let mut records = trace.lines().filter_map(|line| line.split_once("advisory-controller="));
    let rows: [serde_json::Value; 4] = serde_json::from_str(records.next().unwrap().1).unwrap();
    assert!(records.next().is_none());
    let [(old, first), (middle, _), (back, entry), (current, last)] = rows.each_ref().map(decision);
    assert_eq!((old.session, middle.session, back.session), (5, 10, 5));
    assert_eq!((old.generation, middle.generation, back.generation), (3, 4, 5));
    assert!(old.actor == middle.actor && old.actor == back.actor && current == back);
    assert_eq!((first, entry, last), (17, 19, 23));
    for scoped in [false, true] {
        for delayed in [false, true] {
            let mut router = Router::default();
            let mut rx = open(&mut router, old.session, scoped);
            let gate = Gate::default();
            assert!(gate.install(old));
            let (hint, state) = sample(old, first);
            assert!(gate.stage(hint));
            broadcast(&mut router, &state);
            let held = gate.prepare(old.session, &rx.recv().await.unwrap()).unwrap();
            if !delayed {
                assert!(gate.install(middle));
            }
            assert!(gate.install(back));
            assert!(!gate.install(middle));
            assert!(!gate.install(old));
            let (hint, state) = sample(current, last);
            let expected = hint.private.clone();
            assert!(gate.stage(hint));
            broadcast(&mut router, &state);
            let fresh = gate.prepare(current.session, &rx.recv().await.unwrap()).unwrap();
            gate.revoke(old);
            gate.revoke(middle);
            let mut sink = vec![];
            gate.commit(old.session, held, &mut sink);
            assert!(sink.is_empty());
            gate.commit(current.session, fresh, &mut sink);
            assert_eq!(sink, [expected]);
        }
    }
}

#[tokio::test]
#[ignore = "requires OSAGE_ADVISORY_TRACE from the Paris coordinator test"]
async fn coordinator_events_in_every_delivery_order() {
    let trace = std::fs::read_to_string(std::env::var_os("OSAGE_ADVISORY_TRACE").unwrap()).unwrap();
    let mut records = trace.lines().filter_map(|line| line.split_once("advisory-decisions="));
    let events: Vec<(String, serde_json::Value)> = serde_json::from_str(records.next().unwrap().1).unwrap();
    assert!(records.next().is_none());
    assert_eq!(events.len(), 4);
    let mut grants = vec![];
    for pair in events.as_chunks::<2>().0 {
        assert_eq!((pair[0].0.as_str(), pair[1].0.as_str()), ("install", "revoke"));
        assert_eq!(pair[0].1, pair[1].1);
        grants.push(decision(&pair[0].1));
    }
    let (home, first) = grants[0];
    let (back, last) = grants[1];
    assert!(
        home.actor == back.actor && home.session == back.session && home.generation < back.generation && first < last
    );
    let cases: Vec<(String, serde_json::Value, Option<u64>)> = trace
        .lines()
        .filter_map(|line| line.split_once("advisory-dispatch="))
        .map(|(_, record)| serde_json::from_str(record).unwrap())
        .collect();
    assert_eq!(
        cases.iter().map(|case| case.0.as_str()).collect::<Vec<_>>(),
        ["unchanged", "busy", "transfer", "departure", "restart"]
    );
    let mut orders = 0;
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut rx = open(&mut router, home.session, scoped);
        // The gateway has received no new decision. Compare its actual cached write
        // with the synchronous sink recorded under the coordinator transaction.
        for (event, prepared, checked) in &cases {
            assert_eq!(prepared, &events[0].1);
            let gate = Gate::default();
            assert!(gate.install(home));
            let (hint, state) = sample(home, first);
            let expected = hint.private.clone();
            assert!(gate.stage(hint));
            broadcast(&mut router, &state);
            let pending = gate.prepare(home.session, &rx.recv().await.unwrap()).unwrap();
            let mut cached = vec![];
            gate.commit(home.session, pending, &mut cached);
            assert_eq!(cached, [expected]);
            assert_eq!(*checked, (event == "unchanged").then_some(first));
            println!("scoped={scoped} {event} cached={} checked={checked:?}", cached.len());
        }
        for a in 0..4 {
            for b in (0..4).filter(|&i| i != a) {
                for c in (0..4).filter(|&i| i != a && i != b) {
                    let gate = Gate::default();
                    let mut writes = vec![];
                    let mut held = vec![];
                    let mut newest = 0;
                    for index in [a, b, c, 6 - a - b - c] {
                        let (grant, tick) = grants[index / 2];
                        newest = newest.max(index);
                        if index % 2 == 0 {
                            let installed = gate.install(grant);
                            assert_eq!(installed, newest == index);
                            if installed {
                                let (hint, state) = sample(grant, tick);
                                assert!(gate.stage(hint));
                                broadcast(&mut router, &state);
                                held.push(gate.prepare(grant.session, &rx.recv().await.unwrap()).unwrap());
                            }
                        } else {
                            gate.revoke(grant);
                            gate.revoke(grant);
                        }
                        // Chronological event index is the oracle, independent of delivery order.
                        let expected = (newest % 2 == 0).then_some(grants[newest / 2].0);
                        assert!(gate.0.lock().unwrap().active == expected);
                    }
                    for pending in held {
                        gate.commit(home.session, pending, &mut writes);
                    }
                    assert!(writes.is_empty());
                    assert!(!gate.install(home) && !gate.install(back));
                    orders += 1;
                }
            }
        }
    }
    assert_eq!(orders, 48);
    println!("coordinator dispatch orders {orders}");
}

#[cfg(unix)]
#[tokio::test]
#[ignore = "requires OSAGE_ADVISORY_TRACE from the Paris worker replay"]
async fn worker_proof_wait_does_not_suspend_public_state() {
    let trace = std::fs::read_to_string(std::env::var_os("OSAGE_ADVISORY_TRACE").unwrap()).unwrap();
    let mut records = trace.lines().filter_map(|line| line.split_once("advisory-worker="));
    let samples: Vec<(u64, u64, Option<serde_json::Value>)> = serde_json::from_str(records.next().unwrap().1).unwrap();
    assert!(records.next().is_none());
    assert!(samples.iter().map(|row| row.0).eq((17..81).chain(87..91).chain(97..99)));
    for scoped in [false, true] {
        let mut router = Router::default();
        let mut rx = open(&mut router, 5, scoped);
        let gate = Gate::default();
        let mut writes = vec![];
        let mut previous = 0;
        for &(tick, generation, ref decision) in &samples {
            assert_eq!(
                generation,
                match tick {
                    17..=80 => 3,
                    87..=90 => 5,
                    _ => 7,
                }
            );
            let grant = Grant { actor: 77, session: 5, generation };
            if generation != previous {
                assert!(gate.install(grant));
                previous = generation;
            }
            let (pending, packet) = sample(grant, tick);
            if let Some(record) = decision {
                assert_eq!(record, &serde_json::json!({"actor":77, "session":5, "generation":generation, "tick":tick}));
                assert!(gate.stage(pending));
            }
            broadcast(&mut router, &packet);
            let delivery = rx.recv().await.unwrap();
            assert!(matches!(&delivery, Delivery::Automatic(public) if **public == packet));
            let ready = gate.prepare(grant.session, &delivery);
            assert_eq!(ready.is_some(), (88..=90).contains(&tick));
            if let Some(ready) = ready {
                gate.commit(grant.session, ready, &mut writes);
            }
        }
        assert_eq!(writes, [b"private-5-88", b"private-5-89", b"private-5-90"]);
        println!("worker scoped={scoped} public={} private={}", samples.len(), writes.len());
    }
}

#[tokio::test]
async fn empty_confirmation_invalidates_a_paused_writer_before_public_delivery() {
    let gate = Gate::default();
    assert!(gate.install(HOME));
    let (tail, packet) = sample(HOME, 27);
    assert!(gate.stage(tail));
    let held = gate.prepare(HOME.session, &Delivery::automatic(packet)).unwrap();
    assert!(!gate.stage_sample(Grant { session: 9, ..HOME }, 28, None));
    assert!(gate.stage_sample(HOME, 28, None));
    let mut sink = Vec::new();
    gate.commit(HOME.session, held, &mut sink);
    assert!(sink.is_empty());
    assert!(!gate.stage(sample(HOME, 27).0));
}

#[cfg(unix)]
fn motion_packet(
    grant: Grant,
    tick: u64,
    kind: u32,
    pose: &[u8],
    private: &Option<Vec<u8>>,
) -> (Option<Pending>, ServerMessage) {
    let prepared = tick * 1000;
    let pending = private.as_ref().map(|bytes| Pending {
        visibility: None,
        grant,
        tick,
        prepared,
        pose_type: kind,
        public_pose: pose.to_vec(),
        private: bytes.clone(),
    });

    let packet = ServerMessage {
        message: Some(Message::State(StateDatagram {
            tick,
            server_time_us: prepared,
            values: vec![EntityComponent {
                entity: grant.actor,
                component: Some(Component { r#type: kind, value: pose.to_vec() }),
            }],
        })),
    };
    (pending, packet)
}

#[cfg(unix)]
type MotionSample = (u64, u32, Vec<u8>, Option<Vec<u8>>);

#[cfg(unix)]
#[tokio::test]
#[ignore = "requires OSAGE_ADVISORY_TRACE from the Paris home movement replay"]
async fn confirmed_queue_follows_the_surviving_home_pose() {
    let trace = std::fs::read_to_string(std::env::var_os("OSAGE_ADVISORY_TRACE").unwrap()).unwrap();
    type Return = (Vec<(u64, bool, u64)>, MotionSample, (Vec<MotionSample>, Vec<[Vec<u8>; 2]>));
    type Run = (bool, u64, u64, u64, Vec<MotionSample>, Return);
    let runs: Vec<Run> = trace
        .lines()
        .filter_map(|line| line.split_once("advisory-motion="))
        .map(|(_, record)| serde_json::from_str(record).unwrap())
        .collect();
    assert_eq!(runs.len(), 2);
    assert!(!runs[0].0 && runs[1].0);
    assert_eq!(runs[0].4, runs[1].4);
    assert_eq!(runs[0].5, runs[1].5);
    for (folded, actor, session, generation, samples, (decisions, returned, (replacement, races))) in runs {
        assert!(replacement.iter().map(|row| row.0).eq(40..=48));
        assert!(replacement.iter().filter(|row| row.3.is_some()).map(|row| row.0).eq([40, 41, 42, 43, 47, 48]));
        assert_eq!(decisions, [(3, true, 16), (4, false, 35), (5, true, 38)]);
        assert_eq!(returned.0, 39);
        assert!(returned.3.is_some());
        assert!(samples.iter().map(|row| row.0).eq(17..=32));
        assert_eq!((session, generation), (7, 3));
        let grant = Grant { actor, session, generation };
        for scoped in [false, true] {
            let (controls, lifecycle) = authority::replay(grant, &decisions, folded, scoped, &races).await;
            tokio::time::timeout(
                std::time::Duration::from_secs(15),
                writer::quic::replay(grant, (&controls, &lifecycle), &samples, &returned, &replacement, scoped, folded),
            )
            .await
            .expect("loopback walking replay timed out");
            for (delay, datagram) in [1, 2, 4].into_iter().flat_map(|d| [(d, false), (d, true)]) {
                let mut router = Router::default();
                let mut owner = open(&mut router, session, scoped);
                let mut spectator = open(&mut router, 9, scoped);
                let gate = Gate::default();
                assert!(gate.install(grant));
                assert!(gate.observe(&controls[0]));
                let mut sink = Vec::new();
                let mut expected = Vec::new();
                let mut delivered = vec![];
                let mut writer = writer::Peer::new(session, writer::Capability::Walking).await;
                let mut observer = writer::Peer::new(9, writer::Capability::Walking).await;
                writer.control(&gate, &controls[0]).await;
                let mut frames = vec![];
                for group in samples.chunks_exact(delay).chain(std::iter::once(std::slice::from_ref(&returned))) {
                    let grant = if group[0].0 == returned.0 {
                        assert!(gate.observe(&controls[1]));
                        gate.revoke(Grant { generation: decisions[1].0, ..grant });
                        assert!(!gate.install(grant));
                        let back = Grant { generation: decisions[2].0, ..grant };
                        assert!(gate.install(back));
                        assert!(gate.observe(&controls[2]));
                        writer.control(&gate, &controls[1]).await;
                        writer.control(&gate, &controls[2]).await;
                        gate.revoke(grant);
                        back
                    } else {
                        grant
                    };
                    let mut packets = vec![];
                    for (tick, kind, pose, private) in group {
                        assert_eq!(private.is_some(), *tick >= 25 && tick % 4 != 0);
                        let (pending, packet) = motion_packet(grant, *tick, *kind, pose, private);
                        assert!(gate.stage_sample(grant, *tick, pending));
                        broadcast(&mut router, &packet);
                        packets.push(packet);
                    }
                    let last = group.last().unwrap();
                    if let Some(bytes) = &last.3 {
                        expected.push(bytes.clone());
                    }
                    for packet in packets.iter().skip(if scoped { group.len() - 1 } else { 0 }) {
                        let other = spectator.recv().await.unwrap();
                        assert!(gate.prepare(9, &other).is_none());
                        let seen = observer.state(&gate, other.clone(), datagram).await;
                        assert_eq!(seen, [packet.encode_to_vec()]);
                        let delivery = owner.recv().await.unwrap();
                        assert_eq!(ServerMessage::from(other).encode_to_vec(), packet.encode_to_vec());
                        assert_eq!(ServerMessage::from(delivery.clone()).encode_to_vec(), packet.encode_to_vec());
                        let Delivery::Automatic(public) = &delivery else { panic!("expected automatic State") };
                        let Some(Message::State(state)) = &public.message else { panic!("expected State") };
                        let pose = &state.values[0].component.as_ref().unwrap().value;
                        let before = sink.len();
                        let sent = writer.state(&gate, delivery.clone(), datagram).await;
                        assert_eq!(sent[0], seen[0]);
                        if let Some(bytes) = sent.get(1) {
                            assert_eq!(state.tick, last.0);
                            let private = ServerMessage::decode(bytes.as_slice()).unwrap();
                            let Some(Message::State(sample)) = private.message else {
                                panic!("expected private state")
                            };
                            assert_eq!(sample.tick, state.tick);
                            assert_eq!(sample.server_time_us, state.server_time_us);
                            assert_eq!(sample.values.len(), 1);
                            sink.push(sample.values[0].component.as_ref().unwrap().value.clone());
                        }
                        frames.push(sent);
                        delivered.push(serde_json::json!([state.tick, pose, sink.get(before)]));
                    }
                    assert_eq!(sink, expected);
                }
                let return_sample = delivered.pop().unwrap();
                let return_frames = frames.pop().unwrap();
                assert_eq!(sink.pop(), returned.3);
                let public = delivered.len();
                assert_eq!(public, if scoped { 16 / delay } else { 16 });
                assert_eq!(
                    sink.len(),
                    match delay {
                        1 => 6,
                        2 => 2,
                        _ => 0,
                    }
                );
                println!(
                    "{}={}",
                    if datagram { "advisory-datagrams" } else { "advisory-sender" },
                    serde_json::json!({
                        "folded": folded, "scoped": scoped, "delay": delay,
                        "actor": actor.to_string(), "session": session.to_string(), "generation": generation.to_string(),
                        "delivered": delivered, "decisions": decisions, "returned": return_sample,
                        "frames": frames, "returnFrames": return_frames,
                    })
                );
                println!("home folded={folded} scoped={scoped} delay={delay} public={public} private={}", sink.len());
            }
        }
    }
}
