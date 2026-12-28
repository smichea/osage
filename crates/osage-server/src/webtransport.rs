// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! WebTransport transport (ADR-0002 §3). The client opens one bidirectional
//! game stream that carries reliable messages by default, length-prefixed
//! ([`osage_proto::framing`]). Negotiated independent component changes travel on a separate server stream.
//! Ordinary state travels as datagrams, cut to
//! their size limit. A region can require stream delivery for addressed state.
//! The client may send intents as datagrams. Anything else
//! arriving in a datagram is dropped.

mod independent;
mod packet;

pub(crate) use packet::split_state;

use std::{collections::HashSet, sync::Arc, time::Duration};

use anyhow::{Context, Result};
use osage_proto::{
    framing::{FrameReader, frame},
    v0::{ClientMessage, EntityComponent, ServerMessage, StateDatagram, client_message, server_message},
};
use osage_region_link::Delivery;
use prost::Message as _;
use tokio::{
    sync::mpsc::{self, Sender},
    time::timeout,
};
use wtransport::{
    Connection, Endpoint, Identity, RecvStream, SendStream, ServerConfig, VarInt,
    endpoint::{IncomingSession, endpoint_side::Server},
};

use crate::{
    WebTransportConfig,
    gateway::{Gateway, HELLO_TIMEOUT, INBOX, WriteProgress},
};

/// A client silent this long has vanished (QUIC's default is 30 s); the
/// keep-alive makes a quiet but live client answer well before.
const IDLE_TIMEOUT: Duration = Duration::from_secs(10);
const KEEP_ALIVE: Duration = Duration::from_secs(3);

/// What discovery tells clients about the endpoint.
#[derive(Clone, Debug)]
pub(crate) struct Advert {
    pub(crate) port: u16,
    /// Lowercase hexadecimal SHA-256 of a self-signed certificate; empty for
    /// a certificate the web PKI vouches for.
    pub(crate) certificate_hashes: Vec<String>,
}

pub(crate) async fn bind(config: &WebTransportConfig) -> Result<(Endpoint<Server>, Advert)> {
    let (identity, certificate_hashes) = match &config.certificate {
        Some((chain, key)) => (Identity::load_pemfiles(chain, key).await.context("loading the certificate")?, vec![]),
        None => {
            let mut names = vec!["localhost".to_owned(), "127.0.0.1".to_owned(), "::1".to_owned()];
            if !config.address.ip().is_unspecified() {
                names.push(config.address.ip().to_string());
            }
            let identity = Identity::self_signed(names)?;
            let hash = identity.certificate_chain().as_slice()[0].hash();
            let hash = hash.as_ref().iter().map(|b| format!("{b:02x}")).collect();
            (identity, vec![hash])
        }
    };
    let builder = ServerConfig::builder().with_bind_address(config.address);
    // Opt-in comparison only. A shorter queue can evict part of a split
    // state, so leave the transport defaults untouched for ordinary visits.
    let server = if std::env::var_os("OSAGE_EXPERIMENT_SHORT_DATAGRAM_QUEUE").as_deref() == Some("1".as_ref()) {
        let mut transport = wtransport::config::QuicTransportConfig::default();
        transport.datagram_send_buffer_size(8192);
        builder.with_custom_transport(identity, transport)
    } else {
        builder.with_identity(identity)
    }
    .keep_alive_interval(Some(KEEP_ALIVE))
    .max_idle_timeout(Some(IDLE_TIMEOUT))?
    .build();
    let endpoint = Endpoint::server(server)?;
    let port = endpoint.local_addr()?.port();
    tracing::info!(
        address = %endpoint.local_addr()?,
        certificate = if certificate_hashes.is_empty() { "provided" } else { "self-signed, 14 days" },
        "gateway listening (WebTransport)"
    );
    Ok((endpoint, Advert { port, certificate_hashes }))
}

pub(crate) async fn serve(endpoint: Endpoint<Server>, gateway: Arc<Gateway>) {
    loop {
        let incoming = endpoint.accept().await;
        let gateway = gateway.clone();
        tokio::spawn(async move {
            if let Err(error) = session(incoming, &gateway).await {
                tracing::debug!(%error, "WebTransport session ended with an error");
            }
        });
    }
}

async fn session(incoming: IncomingSession, gateway: &Gateway) -> Result<()> {
    let connection = incoming.await?.accept().await?;
    let (send, recv) = timeout(HELLO_TIMEOUT, connection.accept_bi()).await??;
    let (to_session, incoming) = mpsc::channel(INBOX);
    let (out, outbox) = gateway.outbox();
    let reader = tokio::spawn(read(connection.clone(), recv, to_session));
    let trace =
        gateway.traced_component.filter(|_| tracing::enabled!(target: "osage_stream_write", tracing::Level::TRACE));
    let progress = trace.map(|_| WriteProgress::default());
    let writer = tokio::spawn(write(
        connection.clone(),
        send,
        outbox,
        trace.zip(progress.clone()),
        gateway.independent_pairing(),
    ));
    let result = gateway.run("webtransport", incoming, out, reader, writer, progress).await;
    connection.close(VarInt::from_u32(0), b"");
    result
}

/// Feeds the session until the stream ends or carries a malformed frame.
async fn read(connection: Connection, mut stream: RecvStream, to_session: Sender<ClientMessage>) {
    let mut frames = FrameReader::default();
    let mut chunk = vec![0; 16 * 1024];
    loop {
        tokio::select! {
            read = stream.read(&mut chunk) => {
                let Ok(Some(n)) = read else { return };
                let timing = tracing::enabled!(target: "osage_action_stream", tracing::Level::TRACE);
                let read_us = timing.then(crate::now_us);
                frames.push(&chunk[..n]);
                loop {
                    let payload = match frames.next_frame() {
                        Ok(Some(payload)) => payload,
                        Ok(None) => break,
                        Err(_) => return,
                    };
                    let framed_us = timing.then(crate::now_us);
                    let Ok(message) = ClientMessage::decode(payload.as_slice()) else { return };
                    let action = match (&message.message, read_us, framed_us) {
                        (Some(client_message::Message::ActionRequest(request)), Some(read), Some(framed)) =>
                            Some((request.request_id, request.target, read, framed, crate::now_us())),
                        _ => None,
                    };
                    if to_session.send(message).await.is_err() {
                        return;
                    }
                    // The gateway can dequeue before the reader task resumes.
                    if let Some((request_id, actor, read_us, framed_us, decoded_us)) = action {
                        let queued_us = crate::now_us();
                        tracing::trace!(target: "osage_action_stream", pid=std::process::id(),
                            reader_task=%tokio::task::id(), request_id, actor, read_us, framed_us, decoded_us, queued_us);
                    }
                }
            }
            datagram = connection.receive_datagram() => {
                let Ok(datagram) = datagram else { return };
                if let Ok(message) = ClientMessage::decode(datagram.payload())
                    && matches!(message.message, Some(client_message::Message::Intent(_)))
                {
                    // Intents are volatile: dropped rather than waited for when the session is busy.
                    let _ = to_session.try_send(message);
                }
            }
        }
    }
}

/// Sample packet construction even while the outbox is idle. Timestamp both
/// sides of the stats lock and never catch up missed samples in a burst.
async fn sample_datagrams(connection: Connection, session: u64) {
    let mut timer = tokio::time::interval(Duration::from_millis(2));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        timer.tick().await;
        let before_us = crate::now_us();
        let stats = connection.quic_connection().stats();
        let after_us = crate::now_us();
        tracing::trace!(target: "osage_datagram_clock", session, before_us, after_us,
            packetized = stats.frame_tx.datagram, ack_rx = stats.frame_rx.acks,
            udp_tx = stats.udp_tx.datagrams, udp_rx = stats.udp_rx.datagrams,
            lost_packets = stats.path.lost_packets, congestion_events = stats.path.congestion_events,
            cwnd_bytes = stats.path.cwnd, rtt_us = stats.path.rtt.as_micros() as u64);
    }
}

fn value_charge(value: &EntityComponent) -> usize {
    let len = value.encoded_len();
    1 + prost::length_delimiter_len(len) + len
}

/// Trace field 3 of the encoded state after splitting, filtering and packing.
/// Charge the repeated value's tag and length, leaving outer envelopes intact.
fn transform_charges(bytes: &[u8]) -> Option<(usize, String)> {
    let server_message::Message::State(part) = ServerMessage::decode(bytes).ok()?.message? else {
        return None;
    };
    let mut charges = Vec::new();
    for value in &part.values {
        if value.component.as_ref().is_some_and(|c| c.r#type == crate::schema::TRANSFORM) {
            charges.push(format!("{}:{}", value.entity, value_charge(value)));
        }
    }
    Some((part.values.len() - charges.len(), charges.join(",")))
}

/// Compare component bytes only within this diagnostic connection. The
/// random salt and component payloads never enter the trace.
fn field_fingerprints(bytes: &[u8], salt: &[u8; 32]) -> Option<String> {
    let server_message::Message::State(part) = ServerMessage::decode(bytes).ok()?.message? else {
        return None;
    };
    let mut fields = Vec::new();
    for value in &part.values {
        let component = value.component.as_ref()?;
        let mut bytes = salt.to_vec();
        value.encode(&mut bytes).ok()?;
        let hash = crate::gateway::component_digest(&bytes);
        fields.push(format!("{}:{}:{}:{hash}", value.entity, component.r#type, value_charge(value)));
    }
    Some(fields.join(","))
}

/// Experimental loss on the volatile lane only. Keep both envelopes so
/// that the pose, other component types and publication clocks stay put.
fn thin_transforms(datagrams: &mut [Vec<u8>], mut keep: impl FnMut(&EntityComponent) -> bool) -> Vec<EntityComponent> {
    let mut skipped = Vec::new();
    for bytes in datagrams {
        let Ok(mut message) = ServerMessage::decode(bytes.as_slice()) else { continue };
        let Some(server_message::Message::State(part)) = &mut message.message else { continue };
        let before = part.values.len();
        part.values.retain(|v| {
            let hold = v.component.as_ref().is_some_and(|c| c.r#type == crate::schema::TRANSFORM) && !keep(v);
            if hold {
                skipped.push(v.clone());
            }
            !hold
        });
        if part.values.len() != before {
            *bytes = message.encode_to_vec();
        }
    }
    skipped
}

/// Keep replacements and every non-transform value in the primary offer.
/// Leave a transform-only batch intact when it would have no primary.
fn coalesce_transforms(
    datagrams: &mut [Vec<u8>],
    protected: &HashSet<u64>,
    cap: Option<usize>,
) -> Vec<EntityComponent> {
    let mut candidate = datagrams.to_vec();
    let mut remaining = cap.unwrap_or(usize::MAX);
    let held = thin_transforms(&mut candidate, |value| {
        if protected.contains(&value.entity) {
            return true;
        }
        let Some(left) = remaining.checked_sub(value_charge(value)) else { return true };
        remaining = left;
        false
    });
    if held.is_empty()
        || !candidate.iter().any(|d| {
            matches!(ServerMessage::decode(d.as_slice()).ok().and_then(|m| m.message),
                 Some(server_message::Message::State(part)) if !part.values.is_empty())
        })
    {
        return Vec::new();
    }
    datagrams.swap_with_slice(&mut candidate);
    held
}

/// Measure the exact wire size after dropping the second envelope.
fn combined_state(parts: &[Vec<u8>]) -> Option<Vec<u8>> {
    let [first, second] = parts else { return None };
    let mut message = ServerMessage::decode(first.as_slice()).ok()?;
    let Some(server_message::Message::State(left)) = &mut message.message else { return None };
    let Some(server_message::Message::State(right)) = ServerMessage::decode(second.as_slice()).ok()?.message else {
        return None;
    };
    if (left.tick, left.server_time_us) != (right.tick, right.server_time_us) {
        return None;
    }
    left.values.extend(right.values);
    Some(message.encode_to_vec())
}

/// Keep the original tick for a final transform. Only a strictly newer
/// automatic state can replace it. A lifecycle event forces a flush first.
fn retain_final(held: &mut StateDatagram, next: Option<&Delivery>, protected: Option<&mut HashSet<u64>>) {
    let Some(Delivery::Automatic(message)) = next else { return };
    let Some(server_message::Message::State(state)) = &message.message else { return };
    if state.tick <= held.tick {
        return;
    }
    let newer: std::collections::HashSet<_> = state
        .values
        .iter()
        .filter(|v| v.component.as_ref().is_some_and(|c| c.r#type == crate::schema::TRANSFORM))
        .map(|v| v.entity)
        .collect();
    if let Some(keys) = protected {
        keys.extend(held.values.iter().map(|v| v.entity).filter(|id| newer.contains(id)));
    }
    held.values.retain(|v| !newer.contains(&v.entity));
}

#[derive(Default)]
struct Deferred {
    held: Option<StateDatagram>,
    queued: Option<Delivery>,
    // A replacement must be offered in the next primary even under continued pressure.
    protected: Option<HashSet<u64>>,
}

impl Deferred {
    async fn next(&mut self, outbox: &mut crate::outbox::Outgoing, session: u64) -> Option<(Delivery, bool)> {
        if let Some(next) = self.queued.take() {
            return Some((next, false));
        }
        if let Some(keys) = self.protected.as_mut() {
            keys.clear();
        }
        let Some(mut held) = self.held.take() else {
            return outbox.recv().await.map(|d| (d, false));
        };
        let next = timeout(Duration::from_millis(40), outbox.recv()).await;
        let expired = next.is_err();
        self.queued = next.ok().flatten();
        let count = held.values.len();
        retain_final(&mut held, self.queued.as_ref(), self.protected.as_mut());
        let restored = held.values.len();
        tracing::trace!(target: "osage_datagram_settle", session, tick = held.tick, prepared_us = held.server_time_us,
            restored, superseded = count - restored, expired);
        if restored == 0 {
            return self.queued.take().map(|d| (d, false));
        }
        Some((Delivery::automatic(ServerMessage { message: Some(server_message::Message::State(held)) }), true))
    }
}

/// Sample only original publications. A restoration must neither consume
/// nor renew the one-publication extension.
fn pressure_window(
    previous: &mut bool,
    parts: usize,
    available: usize,
    threshold: usize,
    extend: bool,
) -> (bool, bool) {
    let pressure = parts == 2 && available < threshold;
    let release = extend && *previous && parts == 2 && !pressure;
    *previous = pressure;
    (pressure, release)
}

/// Carries the session's messages until every sender is gone.
async fn write(
    connection: Connection,
    mut stream: SendStream,
    mut outbox: crate::outbox::Outgoing,
    trace: Option<(crate::gateway::PublicTrace, WriteProgress)>,
    pairing: Option<(u32, crate::IndependentPairing, bool)>,
) {
    let trace_datagrams = tracing::enabled!(target: "osage_datagram_queue", tracing::Level::TRACE);
    let budget = tracing::enabled!(target: "osage_datagram_budget", tracing::Level::TRACE);
    let reduce = budget && std::env::var_os("OSAGE_EXPERIMENT_THIN_TRANSFORMS").as_deref() == Some("1".as_ref());
    let early = budget && std::env::var_os("OSAGE_EXPERIMENT_RESERVE_PAIRS").as_deref() == Some("3".as_ref());
    let pack = early && reduce && std::env::var_os("OSAGE_EXPERIMENT_PACK_REDUCED").as_deref() == Some("1".as_ref());
    let coalesce = pack && std::env::var_os("OSAGE_EXPERIMENT_COALESCE_TRANSFORMS").as_deref() == Some("1".as_ref());
    let cap = if coalesce {
        std::env::var("OSAGE_EXPERIMENT_HOLD_BYTES").ok().and_then(|v| v.parse::<usize>().ok()).filter(|n| *n > 0)
    } else {
        None
    };
    let extend = cap.is_some() && std::env::var_os("OSAGE_EXPERIMENT_HOLD_RELEASE").as_deref() == Some("1".as_ref());
    let mut previous_pressure = false;
    let mut deferred = Deferred { protected: coalesce.then(HashSet::new), ..Default::default() };
    let quarter = pack && std::env::var_os("OSAGE_EXPERIMENT_QUARTER_TRANSFORMS").as_deref() == Some("1".as_ref());
    let groups = if quarter { 4 } else { 2 };
    let mut phase = 0;
    // Dropping the writer also cancels the optional sampler.
    let mut sampler = tokio::task::JoinSet::new();
    let field_salt = if trace_datagrams
        && tracing::enabled!(target: "osage_datagram_fields", tracing::Level::TRACE)
        && std::env::var_os("OSAGE_TRACE_DATAGRAM_FIELDS").as_deref() == Some("1".as_ref())
    {
        let mut salt = [0; 32];
        getrandom::fill(&mut salt).ok().map(|()| salt)
    } else {
        None
    };
    let mut offered = 0u64;
    let mut offset = 0u64;
    let mut session = 0u64;
    let mut lane: Option<independent::Lane> = None;
    let mut first = true;
    while let Some((delivery, restoring)) = deferred.next(&mut outbox, session).await {
        let dequeue = trace.as_ref().map(|_| crate::now_us());
        let part = match &delivery {
            Delivery::TickPart { part, .. } => Some(*part),
            _ => None,
        };
        let automatic = matches!(delivery, Delivery::Automatic(_));
        let mut message = ServerMessage::from(delivery);
        if let Some(server_message::Message::Welcome(w)) = &message.message {
            session = w.session_id;
            if sampler.is_empty() && tracing::enabled!(target: "osage_datagram_clock", tracing::Level::TRACE) {
                sampler.spawn(sample_datagrams(connection.clone(), session));
            }
        }
        if let Some(lane) = &mut lane
            && !matches!(part, Some(osage_region_link::TickPart::Second(_)))
            && lane.flush_group().is_err()
        {
            connection.close(VarInt::from_u32(1), b"independent writer unavailable");
            return;
        }
        if automatic
            && let Some(server_message::Message::State(state)) = &message.message
            && let Some(max) = connection.max_datagram_size()
        {
            let (mut datagrams, too_large) = split_state(state, max);
            if budget && !restoring {
                let full: usize = datagrams.iter().map(Vec::len).sum();
                let available = connection.quic_connection().datagram_send_buffer_space();
                let reserve = if early { 3 } else { 1 };
                let (pressure, release) =
                    pressure_window(&mut previous_pressure, datagrams.len(), available, full * reserve, extend);
                let selected = pressure || release;
                let original =
                    (selected && coalesce && tracing::enabled!(target: "osage_datagram_hold", tracing::Level::TRACE))
                        .then(|| {
                            datagrams
                                .iter()
                                .filter_map(|bytes| transform_charges(bytes).map(|(_, ids)| ids))
                                .filter(|ids| !ids.is_empty())
                                .collect::<Vec<_>>()
                                .join(",")
                        });
                let held = if !selected || !reduce {
                    Vec::new()
                } else if let Some(keys) = &deferred.protected {
                    coalesce_transforms(&mut datagrams, keys, cap)
                } else {
                    thin_transforms(&mut datagrams, |v| v.entity % groups == (phase ^ 1))
                };
                if let Some(keys) = &deferred.protected
                    && tracing::enabled!(target: "osage_datagram_hold", tracing::Level::TRACE)
                {
                    let ids = held.iter().map(|v| v.entity.to_string()).collect::<Vec<_>>().join(",");
                    tracing::trace!(target: "osage_datagram_hold", session, tick = state.tick,
                            prepared_us = state.server_time_us, protected = keys.len(), held = %ids, cap = cap.unwrap_or(0), original = %original.as_deref().unwrap_or(""));
                }
                let skipped = held.len();
                if early && skipped > 0 {
                    deferred.held =
                        Some(StateDatagram { tick: state.tick, server_time_us: state.server_time_us, values: held });
                }
                let separate: usize = datagrams.iter().map(Vec::len).sum();
                let candidate = if early && skipped > 0 { combined_state(&datagrams) } else { None };
                let combined = candidate.as_ref().map_or(0, Vec::len);
                let packed = pack && combined > 0 && combined <= max;
                if packed && let Some(bytes) = candidate {
                    datagrams = vec![bytes];
                }
                let sent: usize = datagrams.iter().map(Vec::len).sum();
                tracing::trace!(target: "osage_datagram_budget", session, tick = state.tick,
                    prepared_us = state.server_time_us, available, full, sent, pressure, extend, release, reduce, coalesce, parity = phase % 2, phase, groups, skipped, reserve, pack, packed, separate, combined, max);
                if pressure {
                    phase = (phase + 1) % groups;
                }
            }
            let unsent: Vec<_> = datagrams
                .into_iter()
                .filter(|d| {
                    if !trace_datagrams {
                        return connection.send_datagram(d).is_err();
                    }
                    // The only DATAGRAM producer on this connection. The counter advances
                    // as Quinn builds packets, before the UDP socket accepts them.
                    let before_us = crate::now_us();
                    let stats = connection.quic_connection().stats();
                    let available = connection.quic_connection().datagram_send_buffer_space();
                    let send_us = crate::now_us();
                    let failed = connection.send_datagram(d).is_err();
                    let after_us = crate::now_us();
                    offered += 1;
                    tracing::trace!(target: "osage_datagram_queue", session, offered,
                        packetized = stats.frame_tx.datagram, available, before_us, send_us, after_us,
                        udp_tx = stats.udp_tx.datagrams, udp_rx = stats.udp_rx.datagrams,
                        ack_rx = stats.frame_rx.acks, ack_tx = stats.frame_tx.acks,
                        ping_tx = stats.frame_tx.ping, sent_packets = stats.path.sent_packets,
                        lost_packets = stats.path.lost_packets, congestion_events = stats.path.congestion_events,
                        rtt_us = stats.path.rtt.as_micros() as u64, cwnd_bytes = stats.path.cwnd,
                        tick = state.tick, prepared_us = state.server_time_us, bytes = d.len(), failed);
                    if tracing::enabled!(target: "osage_datagram_values", tracing::Level::TRACE)
                        && let Some((others, transforms)) = transform_charges(d)
                    {
                        tracing::trace!(target: "osage_datagram_values", session, offered, tick = state.tick,
                            prepared_us = state.server_time_us, bytes = d.len(), others, transforms = %transforms);
                    }
                    if let Some(salt) = &field_salt
                        && let Some(fields) = field_fingerprints(d, salt)
                    {
                        tracing::trace!(target: "osage_datagram_fields", session, offered, tick = state.tick,
                            prepared_us = state.server_time_us, bytes = d.len(), fields = %fields);
                    }
                    failed
                })
                .collect();
            let Some(rest) = packet::fallback(state, too_large, unsent) else {
                continue;
            };
            message = rest;
        }
        if std::mem::take(&mut first)
            && let Some(server_message::Message::Welcome(w)) = &message.message
            && !w.independent_components.is_empty()
        {
            lane = Some(independent::Lane::start(
                connection.clone(),
                w.session_id,
                w.independent_components.clone(),
                trace.as_ref().map(|(trace, _)| trace.primary),
                pairing,
            ));
        }
        if let Some(lane) = &mut lane {
            match lane.route(&mut message, dequeue, part) {
                Ok(true) => continue,
                Ok(false) => {}
                Err(_) => {
                    connection.close(VarInt::from_u32(1), b"independent writer unavailable");
                    return;
                }
            }
        }
        let bytes = frame(&message);
        // On a remotely opened bidirectional WebTransport stream, the session header
        // is in the opposite direction. Welcome starts the server's byte range at zero.
        let welcome = matches!(message.message, Some(server_message::Message::Welcome(_)));
        let score = trace.as_ref().and_then(|(id, _)| crate::gateway::publication(&message, *id));
        let before = dequeue.filter(|_| welcome || score.is_some()).map(|_| crate::now_us());
        let end = offset + bytes.len() as u64;
        if let Some((_, progress)) = &trace {
            progress.lock().expect("writer bounds").offered_end = end;
        }
        let result = stream.write_all(&bytes).await;
        if result.is_ok()
            && let Some((_, progress)) = &trace
        {
            progress.lock().expect("writer bounds").accepted_end = end;
        }
        if let (Some(dequeued_us), Some(before_us)) = (dequeue, before) {
            let after_us = crate::now_us();
            let (entity, kind, digest) = match score {
                Some((entity, kind, value)) => (entity, kind, crate::gateway::component_digest(value)),
                None => (0, "welcome", String::new()),
            };
            tracing::trace!(target: "osage_stream_write", session, stream = stream.id().into_u64(), lane="game",
                peer = %connection.remote_address(), entity, kind, %digest, start = offset,
                end = offset + bytes.len() as u64, frame_digest = %crate::gateway::component_digest(&bytes),
                dequeued_us, before_us, after_us, accepted = result.is_ok());
        }
        if trace.is_some() {
            offset += bytes.len() as u64;
        }
        if result.is_err() {
            return;
        }
    }
    if let Some(lane) = lane {
        lane.finish().await;
    }
    let _ = stream.finish().await;
}

#[cfg(test)]
mod tests {
    use osage_proto::v0::Component;

    use super::*;

    fn value(entity: u64, size: usize) -> EntityComponent {
        EntityComponent { entity, component: Some(Component { r#type: 1, value: vec![7; size] }) }
    }

    #[test]
    fn combine_only_matching_state_parts_in_wire_order() {
        let state =
            StateDatagram { tick: 77, server_time_us: 321, values: vec![value(2, 800), value(3, 800), value(5, 50)] };
        let (mut parts, _) = split_state(&state, 1200);
        assert!(combined_state(&parts).unwrap().len() > 1200);
        assert_eq!(thin_transforms(&mut parts, |v| v.entity % 2 == 1), [value(2, 800)]);
        let expected = StateDatagram { values: state.values[1..].to_vec(), ..state.clone() };
        let bytes = combined_state(&parts).unwrap();
        assert_eq!(split_state(&expected, bytes.len()).0, [bytes]);
        assert!(combined_state(&parts[..1]).is_none());
        for other in [StateDatagram { tick: 78, ..expected.clone() }, StateDatagram { server_time_us: 322, ..expected }]
        {
            parts[1] = split_state(&other, 1200).0.remove(0);
            assert!(combined_state(&parts).is_none());
        }
    }

    #[test]
    fn pressure_alternates_only_transforms_and_preserves_clocks_and_other_values() {
        let mut pose = value(2, 20);
        pose.component.as_mut().unwrap().r#type = 99;
        let state =
            StateDatagram { tick: 77, server_time_us: 321, values: vec![value(2, 800), value(3, 800), pose.clone()] };
        let (original, _) = split_state(&state, 1200);
        assert_eq!(original.len(), 2);
        for parity in [0, 1] {
            let mut reduced = original.clone();
            assert_eq!(thin_transforms(&mut reduced, |v| v.entity % 2 != parity), [value(2 + parity, 800)]);
            let mut values = Vec::new();
            for (bytes, full) in reduced.iter().zip(&original) {
                assert!(bytes.len() <= full.len());
                let Some(server_message::Message::State(part)) =
                    ServerMessage::decode(bytes.as_slice()).unwrap().message
                else {
                    panic!()
                };
                assert_eq!((part.tick, part.server_time_us), (77, 321));
                values.extend(part.values);
            }
            assert_eq!(values, [value(3 - parity, 800), pose.clone()]);
        }
    }

    #[test]
    fn fingerprints_track_equal_length_changes_only_within_one_connection() {
        let mut state = StateDatagram { tick: 1, server_time_us: 2, values: vec![value(7, 18)] };
        let encode = |s: &StateDatagram| split_state(s, 1200).0.remove(0);
        let first = field_fingerprints(&encode(&state), &[1; 32]).unwrap();
        state.tick += 1;
        assert_eq!(field_fingerprints(&encode(&state), &[1; 32]).unwrap(), first);
        assert_ne!(field_fingerprints(&encode(&state), &[2; 32]).unwrap(), first);
        state.values[0].component.as_mut().unwrap().value[0] ^= 1;
        assert_ne!(field_fingerprints(&encode(&state), &[1; 32]).unwrap(), first);
        assert!(field_fingerprints(&[255], &[1; 32]).is_none());
    }

    #[test]
    fn transform_charges_exclude_other_values_and_include_varint_lengths() {
        let mut pose = value(7, 18);
        pose.component.as_mut().unwrap().r#type = 99;
        let mut state = StateDatagram { tick: 77, server_time_us: 321, values: vec![pose] };
        let empty = state.encoded_len();
        let encode = |s: &StateDatagram| split_state(s, 1200).0.remove(0);
        assert_eq!(transform_charges(&encode(&state)), Some((1, String::new())));
        state.values.push(value(7, 10));
        let short = state.encoded_len();
        state.values.push(value(300, 240));
        let expected = format!("7:{},300:{}", short - empty, state.encoded_len() - short);
        assert_eq!(transform_charges(&encode(&state)), Some((1, expected)));
        assert_eq!(transform_charges(&[255]), None);
    }

    #[test]
    fn four_pressure_phases_keep_every_pose_and_visit_each_transform_once() {
        let mut pose = value(5, 20);
        pose.component.as_mut().unwrap().r#type = 99;
        let mut values: Vec<_> = (1..=8).map(|id| value(id, 180)).collect();
        values.push(pose.clone());
        let state = StateDatagram { tick: 77, server_time_us: 321, values };
        let (original, _) = split_state(&state, 1200);
        assert_eq!(original.len(), 2);
        let mut seen = Vec::new();
        for phase in 0..4 {
            let mut parts = original.clone();
            let held = thin_transforms(&mut parts, |v| v.entity % 4 == (phase ^ 1));
            assert_eq!(held.len(), 6);
            let bytes = combined_state(&parts).unwrap();
            let Some(server_message::Message::State(mut part)) =
                ServerMessage::decode(bytes.as_slice()).unwrap().message
            else {
                panic!()
            };
            assert_eq!((part.tick, part.server_time_us), (77, 321));
            assert_eq!(part.values.pop(), Some(pose.clone()));
            assert_eq!(part.values.len(), 2);
            for item in part.values {
                assert_eq!(item.entity % 4, phase ^ 1);
                assert!(!held.contains(&item));
                seen.push(item.entity);
            }
        }
        seen.sort_unstable();
        assert_eq!(seen, (1..=8).collect::<Vec<_>>());
    }

    #[test]
    fn pressure_window_extends_once_and_consumes_an_ineligible_successor() {
        let mut previous = false;
        let mut sample = |parts, space, enabled| pressure_window(&mut previous, parts, space, 300, enabled);
        assert_eq!(sample(2, 300, true), (false, false));
        assert_eq!(sample(2, 299, true), (true, false));
        assert_eq!(sample(2, 298, true), (true, false));
        assert_eq!(sample(2, 300, true), (false, true));
        assert_eq!(sample(2, 301, true), (false, false));
        for parts in [1, 3] {
            assert_eq!(sample(2, 200, true), (true, false));
            assert_eq!(sample(parts, 100, true), (false, false));
            assert_eq!(sample(2, 300, true), (false, false));
        }
        assert_eq!(sample(2, 100, false), (true, false));
        assert_eq!(sample(2, 300, false), (false, false));
    }

    #[test]
    fn coalescing_charges_both_parts_and_skips_oversized_and_protected_values() {
        let mut pose = value(7, 10);
        pose.component.as_mut().unwrap().r#type = 99;
        let values = vec![pose.clone(), value(7, 120), value(8, 820), value(9, 500), value(300, 12)];
        let state = StateDatagram { tick: 7, server_time_us: 321, values };
        let (original, _) = split_state(&state, 1200);
        assert_eq!(original.len(), 2);
        let limit = value_charge(&state.values[1]) + value_charge(&state.values[4]);
        for cap in [limit, limit - 1] {
            let mut parts = original.clone();
            let held = coalesce_transforms(&mut parts, &HashSet::from([9]), Some(cap));
            let mut expected = vec![state.values[1].clone()];
            if cap == limit {
                expected.push(state.values[4].clone());
            }
            assert_eq!(held, expected);
            let mut retained = Vec::new();
            for bytes in parts {
                let Some(server_message::Message::State(part)) =
                    ServerMessage::decode(bytes.as_slice()).unwrap().message
                else {
                    panic!()
                };
                assert_eq!((part.tick, part.server_time_us), (7, 321));
                retained.extend(part.values);
            }
            assert_eq!(retained, state.values.iter().filter(|v| !expected.contains(v)).cloned().collect::<Vec<_>>());
        }
        let mut parts = original.clone();
        let held = coalesce_transforms(&mut parts, &HashSet::from([7, 8, 9]), Some(value_charge(&state.values[4])));
        assert_eq!(held, [state.values[4].clone()]);
    }

    #[tokio::test]
    async fn coalescing_preserves_acknowledgements_and_never_defers_a_replacement_twice() {
        let (sender, mut outbox) = crate::outbox::channel(false);
        let mut pose = value(5, 20);
        pose.component.as_mut().unwrap().r#type = 99;
        let mut state =
            StateDatagram { tick: 7, server_time_us: 321, values: vec![value(2, 800), value(3, 800), pose.clone()] };
        let mut deferred = Deferred { protected: Some(HashSet::new()), ..Default::default() };
        let (mut parts, _) = split_state(&state, 1200);
        let held = coalesce_transforms(&mut parts, deferred.protected.as_ref().unwrap(), None);
        assert_eq!(held, state.values[..2]);
        let primary = StateDatagram { values: vec![pose.clone()], ..state.clone() };
        assert_eq!(combined_state(&parts), Some(split_state(&primary, 1200).0.remove(0)));
        deferred.held = Some(StateDatagram { values: held, ..state.clone() });
        state.tick = 8;
        state.server_time_us = 422;
        state.values = vec![value(2, 820), value(4, 800), pose.clone()];
        let next = Delivery::automatic(ServerMessage { message: Some(server_message::Message::State(state.clone())) });
        sender.send(next.clone()).unwrap();
        let (flush, restoring) = deferred.next(&mut outbox, 1).await.unwrap();
        assert!(restoring);
        let Some(server_message::Message::State(part)) = ServerMessage::from(flush).message else { panic!() };
        assert_eq!((part.tick, part.server_time_us, part.values), (7, 321, vec![value(3, 800)]));
        assert_eq!(deferred.next(&mut outbox, 1).await, Some((next, false)));
        let (mut parts, _) = split_state(&state, 1200);
        assert_eq!(coalesce_transforms(&mut parts, deferred.protected.as_ref().unwrap(), None), [value(4, 800)]);
        state.values.remove(1);
        assert_eq!(combined_state(&parts), Some(split_state(&state, 1200).0.remove(0)));
    }

    #[tokio::test]
    async fn coalescing_flushes_before_lifecycle_equal_ticks_and_close() {
        let state = StateDatagram { tick: 7, server_time_us: 321, values: vec![value(2, 800), value(3, 800)] };
        let (mut parts, _) = split_state(&state, 1200);
        let original = parts.clone();
        assert!(coalesce_transforms(&mut parts, &HashSet::new(), None).is_empty());
        assert_eq!(parts, original);
        let same = Delivery::automatic(ServerMessage { message: Some(server_message::Message::State(state.clone())) });
        let leave = Delivery::automatic(ServerMessage {
            message: Some(server_message::Message::EntityLeave(Default::default())),
        });
        for next in [Some(leave), Some(same), None] {
            let (sender, mut outbox) = crate::outbox::channel(false);
            if let Some(d) = next.clone() {
                sender.send(d).unwrap();
            }
            drop(sender);
            let mut deferred = Deferred { held: Some(state.clone()), protected: Some(HashSet::new()), queued: None };
            let (flush, restoring) = deferred.next(&mut outbox, 1).await.unwrap();
            assert!(restoring);
            assert_eq!(ServerMessage::from(flush).message, Some(server_message::Message::State(state.clone())));
            assert_eq!(deferred.next(&mut outbox, 1).await, next.map(|d| (d, false)));
        }
    }

    #[tokio::test]
    async fn sparse_transforms_keep_their_stamp_and_precede_the_next_batch() {
        let (sender, mut outbox) = crate::outbox::channel(false);
        let held = StateDatagram { tick: 7, server_time_us: 321, values: vec![value(2, 8), value(4, 9)] };
        let mut other = value(4, 15);
        other.component.as_mut().unwrap().r#type = 99;
        let newer = StateDatagram { tick: 8, server_time_us: 422, values: vec![value(2, 16), other] };
        let next = Delivery::automatic(ServerMessage { message: Some(server_message::Message::State(newer)) });
        sender.send(next.clone()).unwrap();
        let mut deferred = Deferred { held: Some(held.clone()), ..Default::default() };
        let (flush, restoring) = deferred.next(&mut outbox, 1).await.unwrap();
        assert!(restoring);
        let Some(server_message::Message::State(part)) = ServerMessage::from(flush).message else { panic!() };
        assert_eq!((part.tick, part.server_time_us, part.values), (7, 321, vec![value(4, 9)]));
        assert_eq!(deferred.next(&mut outbox, 1).await, Some((next, false)));
        deferred.held = Some(held.clone());
        let (idle, restoring) = deferred.next(&mut outbox, 1).await.unwrap();
        assert!(restoring);
        assert_eq!(ServerMessage::from(idle).message, Some(server_message::Message::State(held)));
    }

    #[test]
    fn a_state_is_cut_into_datagrams_of_the_same_tick() {
        let state = StateDatagram {
            tick: 42,
            server_time_us: 1,
            values: (0..100).map(|e| value(e, 40)).chain([value(999, 5000)]).collect(),
        };
        let (datagrams, too_large) = split_state(&state, 1200);
        assert!(datagrams.len() > 1);
        let mut seen = Vec::new();
        for datagram in &datagrams {
            assert!(datagram.len() <= 1200, "{} bytes", datagram.len());
            let Some(server_message::Message::State(part)) =
                ServerMessage::decode(datagram.as_slice()).unwrap().message
            else {
                panic!("not a state");
            };
            assert_eq!((part.tick, part.server_time_us), (42, 1));
            seen.extend(part.values);
        }
        assert_eq!(seen, state.values[..100]);
        assert_eq!(too_large, [value(999, 5000)]);
    }
}
