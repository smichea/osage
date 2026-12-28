// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Test-only absolute component on a private companion. No schema registration.
pub(super) mod live;
mod spatial;
use super::*;
use futures_util::FutureExt;
use osage_region_link::{GatewayEnd, RegionEnd, in_process, network};
pub(super) use spatial::exercise;
use std::net::{TcpListener, TcpStream};

const COMPANION: u64 = 400;
const AUTHORITY: u32 = 91;

#[derive(Clone, PartialEq, prost::Message)]
struct Decision {
    #[prost(uint64, tag = "1")]
    actor: u64,
    #[prost(uint64, tag = "2")]
    session: u64,
    #[prost(uint64, tag = "3")]
    epoch: u64,
    #[prost(bool, tag = "4")]
    home: bool,
    #[prost(uint64, tag = "5")]
    first_tick: u64,
}

impl Gate {
    // Observe the publisher's ordered controls before queue folding. A
    // visibility decision never installs the coordinator's independent grant.
    pub(super) fn observe(&self, control: &ToGateway) -> bool {
        let ToGateway::Send { session, message } = control else { return false };
        let mut slot = self.0.lock().unwrap();
        let Some(actor) = slot.actor else { return false };
        let Some(next) = Visibility::transition(slot.visibility, actor, *session, message) else { return false };
        slot.visibility = Some(next);
        slot.ready = None;
        slot.pending = None;
        true
    }
}

impl Visibility {
    // The publisher and each transport advance independently. A folded
    // outbox can omit entire entries, so never copy the publisher's state.
    pub(super) fn transition(
        previous: Option<Self>,
        actor: u64,
        session: u64,
        message: &ServerMessage,
    ) -> Option<Self> {
        let next = match &message.message {
            Some(Message::EntityLeave(leave)) => {
                let mut old = previous?;
                if !old.visible || old.grant.session != session || old.entity != leave.entity {
                    return None;
                }
                old.visible = false;
                old.resumable = leave.reason() == osage_proto::v0::LeaveReason::OutOfScope;
                old
            }
            Some(Message::EntityEnter(entry)) => {
                let snapshot = entry.snapshot_tick?;
                let value = entry.components.iter().find(|c| c.r#type == AUTHORITY)?;
                let d = Decision::decode(value.value.as_slice()).ok()?;
                if snapshot < d.first_tick || d.session != session || actor != d.actor {
                    return None;
                }
                let grant = Grant { actor: d.actor, session: d.session, generation: d.epoch };
                if let Some(old) = previous
                    && (snapshot <= old.snapshot
                        || d.epoch < old.grant.generation
                        || (d.epoch == old.grant.generation
                            && (!old.resumable
                                || old.entity != entry.entity
                                || old.grant != grant
                                || old.home != d.home
                                || old.first_tick != d.first_tick)))
                {
                    return None;
                }
                Visibility {
                    grant,
                    entity: entry.entity,
                    snapshot,
                    first_tick: d.first_tick,
                    home: d.home,
                    visible: true,
                    resumable: false,
                }
            }
            Some(Message::ComponentChanged(change)) => {
                let mut old = previous?;
                if !old.visible || old.grant.session != session || old.entity != change.entity {
                    return None;
                }
                let value = change.component.as_ref().filter(|c| c.r#type == AUTHORITY)?;
                if change.removed {
                    old.visible = false;
                } else {
                    let d = Decision::decode(value.value.as_slice()).ok()?;
                    if d.session != session
                        || d.actor != old.grant.actor
                        || d.epoch <= old.grant.generation
                        || d.first_tick <= old.first_tick
                    {
                        return None;
                    }
                    old.grant.generation = d.epoch;
                    old.first_tick = d.first_tick;
                    old.home = d.home;
                }
                old
            }
            _ => return None,
        };
        Some(next)
    }
}

fn link(tcp: bool) -> (GatewayEnd, RegionEnd) {
    if !tcp {
        return in_process();
    }
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let stream = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
    let (peer, _) = listener.accept().unwrap();
    (network::gateway_end(stream).unwrap(), network::region_end(peer).unwrap())
}

#[derive(Clone, Copy, PartialEq)]
enum Cut {
    None,
    Disconnect,
    Remove,
}

async fn route(grant: Grant, controls: &[ToGateway], scoped: bool, tcp: bool, cut: Cut) -> Vec<Vec<u8>> {
    let (mut gateway, region) = link(tcp);
    let mut router = Router::default();
    let mut route = |session| {
        let (tx, rx) = channel(scoped);
        router.open_with_checked_sink(session, true, move |m| tx.send(m).is_ok());
        region.to_gateway.send(ToGateway::Joined { session }).unwrap();
        rx
    };
    let mut player = route(grant.session);
    let mut spectator = route(9);
    let mut replacement = route(10);
    let packets: Vec<_> = controls
        .iter()
        .map(|control| {
            let ToGateway::Send { session, message } = control else { panic!("expected addressed delivery") };
            assert_eq!(*session, grant.session);
            message.clone()
        })
        .collect();
    let send = |i: usize| region.to_gateway.send(controls[i].clone()).unwrap();
    send(0);
    send(1);
    if cut == Cut::Disconnect {
        region.to_gateway.send(ToGateway::Left { session: grant.session }).unwrap();
    }
    // Inject an already in-flight return after closing the old route.
    send(2);
    if cut == Cut::Remove {
        send(3);
    }
    if cut != Cut::Disconnect {
        region.to_gateway.send(ToGateway::Left { session: grant.session }).unwrap();
    }
    for session in [9, 10] {
        region.to_gateway.send(ToGateway::Left { session }).unwrap();
    }
    drop(region);
    // Accept the initial grant before stalling this writer. Left cannot recall
    // a queued revocation. A scoped companion leave can purge its changes.
    let mut received = Vec::new();
    while let Some(message) = gateway.from_region.recv().await {
        let enter = matches!(&message, ToGateway::Send { message, .. } if message == &packets[0]);
        router.deliver(message);
        if enter {
            received.push(ServerMessage::from(player.recv().await.unwrap()));
        }
    }
    assert!(router.is_empty());
    assert!(spectator.recv().await.is_none());
    assert!(replacement.recv().await.is_none());
    while let Some(delivery) = player.recv().await {
        let Delivery::Automatic(message) = delivery else { panic!("expected reliable component control") };
        received.push(*message);
    }
    let expected = match cut {
        Cut::None => packets[..3].to_vec(),
        Cut::Disconnect => packets[..2].to_vec(),
        Cut::Remove if scoped => vec![packets[0].clone(), packets[3].clone()],
        Cut::Remove => packets,
    };
    assert_eq!(received, expected);
    received.into_iter().map(|message| message.encode_to_vec()).collect()
}

// Replay every partition of the six controls into writer batches. Each bit
// allows the writer to drain after that control. Always drain at the end.
struct Routes {
    packets: Vec<Vec<u8>>,
    schedules: Vec<Vec<usize>>,
    public_ticks: Vec<Vec<u64>>,
    private_ticks: Vec<Vec<u64>>,
}

async fn successor_routes(actor: u64, controls: &[ToGateway], scoped: bool, tcp: bool) -> Routes {
    assert_eq!(controls.len(), 6);
    let (mut gateway, region) = link(tcp);
    for control in controls {
        region.to_gateway.send(control.clone()).unwrap();
    }
    drop(region);
    let mut incoming = vec![];
    let mut packets = vec![];
    while let Some(control) = gateway.from_region.recv().await {
        let ToGateway::Send { session: 10, ref message } = control else { panic!("unexpected successor route") };
        packets.push(message.encode_to_vec());
        incoming.push(control);
    }
    assert_eq!(incoming.len(), controls.len());

    let mut schedules = Vec::new();
    let mut public_ticks = vec![];
    let mut private_ticks = vec![];
    for mask in 0..32 {
        let gate = Gate::default();
        let mut grant = Grant { session: 10, actor, generation: 6 };
        assert!(gate.install(grant));
        let mut peer = writer::Peer::new(10, writer::Capability::Walking).await;
        let mut poses = vec![];
        let mut sent = vec![];
        let mut router = Router::default();
        let mut successor = open(&mut router, 10, scoped);
        let mut received = vec![];
        let mut start = 0;
        for (i, control) in incoming.iter().enumerate() {
            assert!(gate.observe(control));
            router.deliver(control.clone());
            if i == 5 {
                grant.generation = 8;
                assert!(gate.install(grant));
            }
            if let Some(tick) = [Some(41), None, Some(43), None, None, Some(48)][i] {
                let (pending, packet) = sample(grant, tick);
                assert!(gate.stage(pending));
                // A public copy overtaking the queued entry cannot use the
                // new scope or take its sample away from the ordered copy.
                let early = peer.write(&gate, Delivery::automatic(packet.clone())).await;
                assert_eq!(early, [packet.encode_to_vec()]);
                broadcast(&mut router, &packet);
            }
            if i != 5 && mask & (1 << i) == 0 {
                continue;
            }
            // The producer runs on this task. Poll only the finite backlog,
            // without treating a cooperative yield as an empty queue.
            while let Some(delivery) = tokio::task::unconstrained(successor.recv()).now_or_never() {
                let delivery = delivery.unwrap();
                let packet = ServerMessage::from(delivery.clone());
                let frames = peer.write(&gate, delivery).await;
                let actual = packet.encode_to_vec();
                assert_eq!(frames[0], actual);
                if let Some(Message::State(public)) = packet.message {
                    poses.push(public.tick);
                    if frames.len() == 2 {
                        let private = ServerMessage::decode(frames[1].as_slice()).unwrap();
                        let Some(Message::State(value)) = private.message else { panic!("missing private state") };
                        assert_eq!(value.tick, public.tick);
                        assert_eq!(value.values[0].entity, COMPANION + 1);
                        sent.push(public.tick);
                    }
                    continue;
                }
                assert_eq!(frames.len(), 1);
                let offset = packets[start..=i].iter().position(|p| *p == actual).expect("ordered successor control");
                let index = start + offset;
                received.push(index);
                start = index + 1;
            }
            start = i + 1;
        }
        drop(router);
        assert!(successor.recv().await.is_none());
        let mut expected = vec![];
        if mask & 1 != 0 {
            expected.push(41);
        }
        if mask & 4 != 0 {
            expected.push(43);
        }
        expected.push(48);
        assert_eq!(sent, expected, "writer mask {mask}, scoped {scoped}");
        public_ticks.push(poses);
        private_ticks.push(sent);
        schedules.push(received);
    }
    Routes { packets, schedules, public_ticks, private_ticks }
}

pub(super) async fn replay(
    grant: Grant,
    decisions: &[(u64, bool, u64)],
    folded: bool,
    scoped: bool,
    races: &[[Vec<u8>; 2]],
) -> (Vec<ToGateway>, Vec<ToGateway>) {
    assert_eq!(races.len(), 8);
    let (controls, lifecycle) = spatial::with_inputs(grant, decisions, races, scoped);
    assert_eq!(controls.len(), 4);
    for tcp in [false, true] {
        let run =
            |cut| tokio::time::timeout(std::time::Duration::from_secs(5), route(grant, &controls, scoped, tcp, cut));
        let delivered = run(Cut::None).await.unwrap();
        let disconnected = run(Cut::Disconnect).await.unwrap();
        let removed = run(Cut::Remove).await.unwrap();
        let Routes { packets: successor, schedules, public_ticks, private_ticks } = tokio::time::timeout(
            std::time::Duration::from_secs(5),
            successor_routes(grant.actor, &lifecycle, scoped, tcp),
        )
        .await
        .unwrap();
        println!(
            "advisory-authority={}",
            serde_json::json!({
                "folded": folded, "scoped": scoped, "tcp": tcp, "delivered": delivered,
                "disconnected": disconnected, "removed": removed, "successor": successor, "schedules": schedules,
                "publicTicks": public_ticks, "privateTicks": private_ticks,
            })
        );
    }
    (controls, lifecycle)
}

// A dedicated test link, consumed before the public router. A positive reply
// applies only to one staged tick. Retirement fences the entire generation.
#[derive(Clone, PartialEq, prost::Message)]
struct Verdict {
    #[prost(uint64, tag = "1")]
    generation: u64,
    #[prost(bool, optional, tag = "2")]
    retired: Option<bool>,
    #[prost(bytes, optional, tag = "3")]
    journal_version: Option<Vec<u8>>,
}

fn verdict(grant: Grant, tick: u64, retired: bool) -> ToGateway {
    versioned_verdict(grant, tick, retired, None)
}

fn versioned_verdict(grant: Grant, tick: u64, retired: bool, journal_version: Option<Vec<u8>>) -> ToGateway {
    let value = Verdict { generation: grant.generation, retired: Some(retired), journal_version }.encode_to_vec();
    ToGateway::SendReliableState {
        session: grant.session,
        state: StateDatagram {
            tick,
            server_time_us: 0,
            values: vec![EntityComponent {
                entity: grant.actor,
                component: Some(Component { r#type: AUTHORITY, value }),
            }],
        },
    }
}

impl Gate {
    async fn read_verdict(
        &self,
        gateway: &mut GatewayEnd,
        grant: Grant,
        limit: std::time::Duration,
    ) -> Result<bool, Missing> {
        let missing = match tokio::time::timeout(limit, gateway.from_region.recv()).await {
            Ok(Some(message)) => return Ok(self.receive_verdict(message)),
            Ok(None) => Missing::Disconnected,
            Err(_) => Missing::Expired,
        };
        // Never allow a late reply to reopen this generation after a gap.
        self.revoke(grant);
        Err(missing)
    }

    fn receive_verdict(&self, message: ToGateway) -> bool {
        let ToGateway::SendReliableState { session, state } = message else { return false };
        let [EntityComponent { entity, component: Some(component) }] = state.values.as_slice() else { return false };
        if component.r#type != AUTHORITY {
            return false;
        }
        let Ok(Verdict { generation, retired: Some(retired), journal_version }) =
            Verdict::decode(component.value.as_slice())
        else {
            return false;
        };
        let grant = Grant { actor: *entity, session, generation };
        if retired {
            self.revoke(grant);
            return false;
        }
        let mut slot = self.0.lock().unwrap();
        if !slot.awaiting_verdict || slot.active != Some(grant) || slot.latest != Some(state.tick) {
            return false;
        }
        if matches!(self.1, Confirmation::SharedJournal(_)) {
            let Some(version) = journal_version.and_then(|bytes| bytes.try_into().ok()) else { return false };
            slot.journal_version = Some(version);
        }
        slot.awaiting_verdict = false;
        true
    }
}

#[derive(Debug, PartialEq)]
enum Missing {
    Expired,
    Disconnected,
}

#[derive(Clone, Copy)]
enum Reply {
    Current,
    Retired,
    Late,
    Disconnected,
}

pub(super) async fn retirement(grant: Grant, end: Grant, tick: u64, scoped: bool, prepared: bool, tcp: bool) {
    use std::time::Duration;
    for reply in [Reply::Current, Reply::Retired, Reply::Late, Reply::Disconnected] {
        let (mut gateway, region) = link(tcp);
        let gate = Gate(Mutex::default(), Confirmation::Regional);
        let mut router = Router::default();
        let mut rx = open(&mut router, grant.session, scoped);
        assert!(gate.install(grant));
        let (hint, state) = sample(grant, tick);
        let expected = hint.private.clone();
        assert!(gate.stage(hint));
        broadcast(&mut router, &state);
        let delivery = rx.recv().await.unwrap();
        let held = prepared.then(|| gate.prepare(grant.session, &delivery).unwrap());
        let mut sink = Vec::new();
        if let Some(value) = held.clone() {
            gate.commit(grant.session, value, &mut sink);
            assert!(sink.is_empty());
        }
        let limit = Duration::from_secs(3);
        // A delayed positive verdict for an earlier sample cannot release this one.
        region.to_gateway.send(verdict(grant, tick - 1, false)).unwrap();
        assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(false));
        match reply {
            Reply::Current => region.to_gateway.send(verdict(grant, tick, false)).unwrap(),
            Reply::Retired => region.to_gateway.send(verdict(end, tick, true)).unwrap(),
            Reply::Late => {
                assert_eq!(
                    gate.read_verdict(&mut gateway, grant, Duration::from_millis(5)).await,
                    Err(Missing::Expired)
                );
                region.to_gateway.send(verdict(grant, tick, false)).unwrap();
                assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(false));
                region.to_gateway.send(verdict(end, tick, true)).unwrap();
            }
            Reply::Disconnected => drop(region),
        }
        let result = gate.read_verdict(&mut gateway, grant, limit).await;
        let approved = matches!(reply, Reply::Current);
        if matches!(reply, Reply::Disconnected) {
            assert_eq!(result, Err(Missing::Disconnected));
        } else {
            assert_eq!(result, Ok(approved));
        }
        if let Some(value) = held.or_else(|| gate.prepare(grant.session, &delivery)) {
            gate.commit(grant.session, value, &mut sink);
        }
        if approved {
            assert_eq!(sink, [expected]);
        } else {
            assert!(sink.is_empty());
            assert!(!gate.install(grant));
            if !matches!(reply, Reply::Disconnected) {
                assert!(!gate.install(end));
            }
            assert!(!gate.stage(sample(grant, tick + 1).0));
            assert!(gate.prepare(grant.session, &delivery).is_none());
        }
    }
}
