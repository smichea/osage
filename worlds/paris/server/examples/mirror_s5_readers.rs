// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Six simultaneous SDK connections on the two gateways of check-mirror-s5.py.
use anyhow::{Context, Result, ensure};
use osage_credentials::{Level, TestIssuer};
use osage_sdk::{
    Session, World, WorldEvent, components, connect_websocket, connect_webtransport, discover, hello, intent, types,
    v0::{ActionRequest, Role, Tier, client_message, server_message::Message},
    with_identity,
};
use osage_world_paris::{proto, tag, types as paris, walk::EYES};
use prost::Message as _;
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::{BufWriter, Write},
    path::PathBuf,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::time::timeout;

#[path = "support/walk_selector.rs"]
mod walk_selector;

const DISPLAY: &str = "paris.tag_display/1";
const TICKS: u64 = 120;
const STEPS: u64 = 192;

struct ExtensionClock {
    minimum: u64,
    delay: u64,
    display: Option<u64>,
    anchor: Option<u64>,
    ack: u64,
    through: u64,
    packets: u64,
}

impl ExtensionClock {
    fn new(minimum: u64, delay: u64) -> Result<Self> {
        ensure!(matches!(minimum, 10 | 12) && delay < 40, "invalid State extension");
        Ok(Self { minimum, delay, display: None, anchor: None, ack: 0, through: 0, packets: 0 })
    }

    // Return true for a spare State send, false for a regular slot.
    fn receipt(&mut self, offset: u64, applied: Option<u64>) -> Option<bool> {
        let shared = if let Some(prefix) = applied {
            if prefix <= self.ack {
                return None;
            }
            self.ack = prefix;
            offset >= 40 && self.display.is_none_or(|d| offset > d)
        } else {
            self.display = Some(self.display.unwrap_or(0).max(offset));
            true
        };
        if !(self.delay..TICKS).contains(&offset) || self.ack >= STEPS || self.packets >= 40 {
            return None;
        }
        let through = (self.ack + 24).min(STEPS);
        let ordinary = shared && self.anchor.is_none_or(|a| offset >= a + 3);
        if ordinary {
            self.anchor = Some(offset);
        } else {
            let remaining = (TICKS - 1 - self.anchor?) / 3;
            if applied.is_none() || through < self.through + self.minimum || self.packets + remaining >= 40 {
                return None;
            }
        }
        self.packets += 1;
        self.through = through;
        Some(!ordinary)
    }
}

fn replay_extensions() -> Result<()> {
    use std::io::BufRead;
    for line in std::io::stdin().lock().lines() {
        let (minimum, delay, events): (u64, u64, Vec<(u64, Option<u64>)>) = serde_json::from_str(&line?)?;
        let mut clock = ExtensionClock::new(minimum, delay)?;
        let mut offers = Vec::new();
        for (index, (offset, applied)) in events.into_iter().enumerate() {
            if let Some(extra) = clock.receipt(offset, applied) {
                offers.push((index, clock.ack, clock.through, extra));
            }
        }
        println!("{}", serde_json::to_string(&offers)?);
    }
    Ok(())
}

#[test]
fn extensions_reserve_slots_and_keep_the_display_clock() {
    let mut clock = ExtensionClock::new(12, 16).unwrap();
    assert_eq!(clock.receipt(15, None), None);
    assert_eq!(clock.receipt(16, None), Some(false));
    assert_eq!(clock.receipt(17, Some(10)), None);
    assert_eq!(clock.receipt(18, Some(12)), Some(true));
    assert_eq!(clock.receipt(18, Some(10)), None);
    assert_eq!(clock.receipt(19, None), Some(false));
    clock.packets = 40 - (119 - 19) / 3;
    assert_eq!(clock.receipt(20, Some(24)), None);
    for offset in (22..120).step_by(3) {
        assert_eq!(clock.receipt(offset, None), Some(false));
    }
    assert_eq!(clock.packets, 40);
    assert_eq!(clock.receipt(120, Some(48)), None);
    assert_eq!(clock.ack, 48);
}
fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as u64
}
fn event(log: &mut BufWriter<File>, v: Value) -> Result<()> {
    serde_json::to_writer(&mut *log, &v)?;
    writeln!(log)?;
    Ok(())
}

// Preserve the opaque component bytes and the consumer's receive order. The
// outer protobuf is encoded again after transport decoding; this is a World
// replay, not a record of the original QUIC frames.
struct WorldCapture {
    file: BufWriter<File>,
    coalesced: World,
}

impl WorldCapture {
    fn new(file: File, welcome: &osage_sdk::v0::Welcome) -> Result<Self> {
        let mut file = BufWriter::new(file);
        file.write_all(b"OWC1")?;
        Self::payload(&mut file, welcome)?;
        Ok(Self { file, coalesced: World::new(welcome).with_coalesced_mirror_transforms() })
    }

    fn payload(file: &mut BufWriter<File>, message: &impl prost::Message) -> Result<()> {
        let bytes = message.encode_to_vec();
        file.write_all(&u32::try_from(bytes.len())?.to_le_bytes())?;
        file.write_all(&bytes)?;
        Ok(())
    }

    fn record(&mut self, packet: &osage_sdk::v0::ServerMessage, read: u64, ordinary: &[WorldEvent]) -> Result<()> {
        let compact = self.coalesced.apply(packet);
        let transform =
            |e: &&WorldEvent| matches!(e, WorldEvent::Changed { type_name, .. } if type_name == types::TRANSFORM);
        ensure!(
            ordinary.iter().filter(|e| !transform(e)).eq(compact.iter().filter(|e| !transform(e))),
            "coalescing changed another Rust event"
        );
        self.file.write_all(&read.to_le_bytes())?;
        for events in [ordinary, compact.as_slice()] {
            self.file.write_all(&u32::try_from(events.iter().filter(transform).count())?.to_le_bytes())?;
        }
        Self::payload(&mut self.file, packet)
    }
}
fn xyz(world: &World, entity: u64) -> Option<[f32; 3]> {
    let t = world.get::<components::Transform>(entity, types::TRANSFORM)?.translation?;
    Some([t.x, t.y, t.z])
}
fn aim(world: &World, actor: u64, tick: u64, sequence: u64) -> Option<ActionRequest> {
    let other = world.entities().find(|&id| id != actor && world.get::<proto::TagPlayer>(id, tag::PLAYER).is_some())?;
    let p = |id| {
        let d = world.get::<proto::TagDisplay>(id, DISPLAY)?;
        let p = d.pose?.translation?;
        (d.tick == tick && d.complete).then_some([p.x, p.y, p.z])
    };
    let [x, y, z] = p(actor)?;
    let [tx, ty, tz] = p(other)?;
    let origin = proto::tag_attempt::Point { x, y: y + EYES, z };
    let (dx, dy, dz) = (tx - x, ty + EYES * 0.5 - origin.y, tz - z);
    let d = (dx * dx + dy * dy + dz * dz).sqrt();
    let shot = proto::TagAttempt {
        epoch: world.get::<proto::TagPlayer>(actor, tag::PLAYER)?.epoch,
        sequence,
        view_tick: tick,
        origin: Some(origin),
        direction: Some(proto::tag_attempt::Point { x: dx / d, y: dy / d, z: dz / d }),
    };
    Some(ActionRequest {
        target: actor,
        request_id: sequence,
        action: tag::TAG.into(),
        arguments: shot.encode_to_vec(),
    })
}

#[derive(Default)]
struct ViewSelection {
    limit: Option<u64>,
    newest_state: u64,
    sequence: u64,
    last: u64,
}

impl ViewSelection {
    fn observe(&mut self, tick: u64) {
        self.newest_state = self.newest_state.max(tick);
    }

    fn select(&mut self, world: &World, actor: u64, first: u64, view: &proto::TagDisplay) -> Option<ActionRequest> {
        let tick = view.tick;
        if !view.complete
            || !(first + 12..first + TICKS).contains(&tick)
            || self.sequence >= 4
            || tick < self.last + 22
            || self.limit.is_some_and(|limit| self.newest_state.saturating_sub(tick) > limit)
            || !world.entities().any(|id| {
                world.get::<proto::World>(id, paris::WORLD).is_some()
                    && world.get::<proto::TagDisplay>(id, DISPLAY).is_some_and(|m| m.tick == tick && m.complete)
            })
        {
            return None;
        }
        let request = aim(world, actor, tick, self.sequence + 1)?;
        self.sequence += 1;
        self.last = tick;
        Some(request)
    }
}

// Exercise the live predicate on the exact messages seen by the World, without
// a connection. Only the window origin comes from the reader log.
fn replay_views(directory: &std::path::Path) -> Result<()> {
    use osage_sdk::v0::{ServerMessage, Welcome};
    use std::io::Read;
    fn number<const N: usize>(data: &mut &[u8]) -> Result<[u8; N]> {
        let mut bytes = [0; N];
        data.read_exact(&mut bytes)?;
        Ok(bytes)
    }
    fn payload<'a>(data: &mut &'a [u8]) -> Result<&'a [u8]> {
        let len = u32::from_le_bytes(number(data)?) as usize;
        let (bytes, rest) = data.split_at_checked(len).context("truncated capture")?;
        *data = rest;
        Ok(bytes)
    }
    let log = fs::read_to_string(directory.join("A-player.jsonl"))?;
    let header: Value = serde_json::from_str(log.lines().next().context("missing reader header")?)?;
    let first = header["first"].as_u64().context("missing window")?;
    let raw = fs::read(directory.join("A-player.world"))?;
    let mut data = raw.strip_prefix(b"OWC1").context("invalid capture")?;
    let welcome = Welcome::decode(payload(&mut data)?)?;
    ensure!(header["session"] == welcome.session_id && header["last"] == first + TICKS - 1, "wrong window or session");
    let principal = &welcome.identity.as_ref().context("missing identity")?.per_world_id;
    let mut world = World::new(&welcome);
    let display = world.types().id(DISPLAY).context("no display type")?;
    let mut actor = None;
    let mut plans: Vec<_> = std::iter::once(None)
        .chain((0..=5).map(Some))
        .map(|limit| (ViewSelection { limit, ..Default::default() }, Vec::new()))
        .collect();
    let mut ended = false;
    while !data.is_empty() {
        let read = u64::from_le_bytes(number(&mut data)?);
        let _counts: [u8; 8] = number(&mut data)?;
        let packet = ServerMessage::decode(payload(&mut data)?)?;
        world.apply(&packet);
        actor = actor.or_else(|| world.controlled_by(principal));
        match packet.message {
            Some(Message::State(s)) => {
                for (selection, _) in &mut plans {
                    selection.observe(s.tick);
                }
            }
            Some(Message::ComponentChanged(c))
                if !c.removed && c.component.as_ref().is_some_and(|v| v.r#type == display) =>
            {
                let view = proto::TagDisplay::decode(c.component.unwrap().value.as_slice())?;
                if view.tick > first + TICKS - 1 + 20 && view.pose.is_none() {
                    ended = true;
                }
                if let Some(id) = actor {
                    for (selection, slots) in &mut plans {
                        if selection.select(&world, id, first, &view).is_some() {
                            slots.push(json!({"offset":view.tick-first, "read_us":read}));
                        }
                    }
                }
            }
            _ => {}
        }
    }
    ensure!(ended, "missing final marker");
    let rows: Vec<_> = plans.into_iter().map(|(s, slots)| json!({"limit":s.limit,"slots":slots})).collect();
    println!("{}", serde_json::to_string(&rows)?);
    Ok(())
}

// A send in the final three ticks consumes the last slot. Only wait if the
// existing prefix can support the acknowledgement needed for a full tail.
fn wait_for_tail(tick: u64, last: u64, ack: u64, offered: u64) -> bool {
    let remaining = last.saturating_sub(tick);
    let threshold = STEPS - 24;
    (1..=2).contains(&remaining) && offered >= threshold && ack < threshold && threshold - ack <= 2 * remaining
}

#[test]
fn tail_wait_needs_time_and_an_already_offered_prefix() {
    assert!(wait_for_tail(217, 219, 164, 168));
    assert!(wait_for_tail(218, 219, 166, 182));
    for (tick, ack, offered) in [
        (216, 166, 182),
        (217, 163, 182),
        (218, 165, 182),
        (218, 166, 167),
        (218, 168, 182),
        (219, 166, 182),
        (220, 166, 182),
    ] {
        assert!(!wait_for_tail(tick, 219, ack, offered));
    }
}

async fn send_walk(
    sender: &mut osage_sdk::SessionSender,
    message: client_message::Message,
    timed: bool,
    ready: Option<(u64, u64)>,
    row: &mut Value,
) -> Result<()> {
    if timed {
        let start = now();
        let stream = sender.send_timed(message, now).await?;
        let end = now();
        if let Some(snapshot) = ready {
            row["walk_ready"] = json!(snapshot);
        }
        row["walk_send_us"] = json!([start, end]);
        row["walk_stream"] = json!(stream.is_some());
    } else {
        sender.send(message).await?;
    }
    Ok(())
}

fn retry_deadline(start: u64, previous: u64, ack: u64, offered: u64) -> Option<u64> {
    let end = (start + 8_000).min(previous + 1_000_000 / 30);
    (ack + 24 == offered && offered < STEPS && end > start).then_some(end)
}

#[test]
fn retry_only_holds_compressed_repeats() {
    assert_eq!(retry_deadline(20_000, 10_000, 4, 28), Some(28_000));
    assert_eq!(retry_deadline(40_000, 10_000, 4, 28), Some(43_333));
    assert_eq!(retry_deadline(43_333, 10_000, 4, 28), None);
    assert_eq!(retry_deadline(20_000, 10_000, 6, 28), None);
    assert_eq!(retry_deadline(20_000, 10_000, 168, 192), None);
}

// Reserve the display's slot. Only log rows wait here, world application continues.
struct WalkRetry {
    actor: u64,
    steps: u32,
    right: f32,
    ack: u64,
    expiry: u64,
    rows: Vec<Value>,
}

impl WalkRetry {
    async fn release(
        mut self,
        sender: &mut osage_sdk::SessionSender,
        log: &mut BufWriter<File>,
        reason: &str,
        advance: Option<u64>,
    ) -> Result<(u64, u64)> {
        let released = now();
        let (reason, base) =
            if released >= self.expiry { ("timeout", self.ack) } else { (reason, advance.unwrap_or(self.ack)) };
        let batch = walk_batch(base, self.right);
        let through = base + batch.steps.len() as u64;
        let count = self.rows.len();
        let row = &mut self.rows[0];
        send_walk(sender, intent(through, self.actor, self.steps, &batch), true, None, row).await?;
        let start = row["walk_send_us"][0].as_u64().unwrap();
        row["walk_repeat"] = json!({"base":base, "expiry":self.expiry, "release":released,
                                    "reason":reason, "count":count});
        row["sent_steps"] = json!([self.actor, base + 1, through]);
        for record in self.rows {
            event(log, record)?;
        }
        Ok((through, start))
    }
}

fn walk_batch(ack: u64, right: f32) -> proto::WalkSteps {
    let input = proto::Stroll { right, forward: 0.25, heading: 0., run: false };
    proto::WalkSteps { first: ack + 1, steps: vec![input; 24.min(STEPS - ack) as usize] }
}

// A controlled reader-only delay after SDK receipt. Datagrams can pass the
// reliable FIFO until State is five ticks beyond the first candidate.
struct ReaderInput {
    packet: osage_sdk::v0::ServerMessage,
    bytes: usize,
    timing: Option<osage_sdk::StreamTiming>,
    datagram: Option<osage_sdk::DatagramTiming>,
    ordinal: u64,
    received: u64,
}

#[derive(Default)]
struct ViewHold {
    ordinal: u64,
    queued: std::collections::VecDeque<ReaderInput>,
}

impl ViewHold {
    async fn next(
        &mut self,
        rx: &mut osage_sdk::SessionReceiver,
        display: u32,
        first: u64,
        newest_state: u64,
    ) -> Result<ReaderInput> {
        let released = newest_state >= first + 17;
        if released && let Some(input) = self.queued.pop_front() {
            return Ok(input);
        }
        loop {
            let (packet, bytes) = rx.next_message_with_size().await.context("closed during view trial")??;
            let received = now();
            self.ordinal += 1;
            let input = ReaderInput {
                packet,
                bytes,
                timing: rx.last_stream_timing(),
                datagram: rx.last_datagram_timing(),
                ordinal: self.ordinal,
                received,
            };
            if released || input.timing.is_none() {
                return Ok(input);
            }
            if self.queued.is_empty() {
                let Some(Message::ComponentChanged(change)) = &input.packet.message else { return Ok(input) };
                let Some(component) = change.component.as_ref().filter(|v| !change.removed && v.r#type == display)
                else {
                    return Ok(input);
                };
                if proto::TagDisplay::decode(component.value.as_slice())?.tick != first + 12 {
                    return Ok(input);
                }
            }
            ensure!(self.queued.len() < 512, "no State release for held views");
            self.queued.push_back(input);
        }
    }
}

struct Reader {
    session: Session,
    label: String,
    file: PathBuf,
    projected: bool,
    rescue_trial: bool,
    time_scores: bool,
    refill: Option<u64>,
    cadence: bool,
    selector_timers: Option<usize>,
    extension: Option<u64>,
    player: bool,
}

impl Reader {
    async fn run(self, first: u64, delays: Option<[u64; 4]>) -> Result<()> {
        let time_send = std::env::var("OSAGE_MIRROR_SDK_SEND").as_deref() == Ok("1");
        let last = first + TICKS - 1;
        let time_walk_input = self.cadence && std::env::var("OSAGE_MIRROR_WALK_INPUT").as_deref() == Ok("1");
        let time_ready = time_walk_input && std::env::var("OSAGE_MIRROR_WALK_READY").as_deref() == Ok("1");
        let scan = time_ready && std::env::var("OSAGE_MIRROR_WALK_SCAN").as_deref() == Ok("1");
        let repeat = time_ready && std::env::var("OSAGE_MIRROR_WALK_REPEAT").as_deref() == Ok("1");
        ensure!(!repeat || !scan, "incompatible walk trials");
        let mut retry: Option<WalkRetry> = None;
        let mut last_send = 0;
        let mut buffered = std::collections::VecDeque::new();
        let mut newest_walk = None;
        let defer_tail = self.cadence && std::env::var("OSAGE_MIRROR_DEFER_TAIL").as_deref() == Ok("1");
        let walk_start = if self.cadence {
            let delay =
                std::env::var("OSAGE_MIRROR_WALK_DELAY").ok().map(|n| n.parse::<u64>()).transpose()?.unwrap_or(0);
            ensure!(delay < 40, "walk must start before the pause");
            first + delay
        } else {
            first
        };
        let mut live =
            self.selector_timers.map(|n| walk_selector::Live::new(first, walk_start - first, n)).transpose()?;
        let mut extension = self.extension.map(|n| ExtensionClock::new(n, walk_start - first)).transpose()?;
        let (welcome, mut sender, mut rx) = self.session.split();
        let mut world = World::new(&welcome);
        let ids = world.types();
        let (display, transform, walk, steps, player) = (
            ids.id(DISPLAY).unwrap(),
            ids.id(types::TRANSFORM).unwrap(),
            ids.id(paris::WALK_POSE).unwrap(),
            ids.id(paris::WALK_STEPS).unwrap(),
            ids.id(tag::PLAYER).unwrap(),
        );
        ensure!(welcome.projected_transform_source == if self.projected { display } else { 0 }, "unexpected Welcome");
        let principal = &welcome.identity.as_ref().unwrap().per_world_id;
        let mut capture = if std::env::var_os("OSAGE_CAPTURE_MIRROR_WORLDS").is_some() {
            Some(WorldCapture::new(File::create_new(self.file.with_extension("world"))?, &welcome)?)
        } else {
            None
        };
        let mut log = BufWriter::new(File::create_new(self.file)?);
        event(
            &mut log,
            json!({"kind":"welcome","session":welcome.session_id,"source":welcome.projected_transform_source,"label":self.label,"player":self.player,"first":first,"last":last}),
        )?;
        let (mut own, mut ack, mut last_offer) = (None, 0u64, 0u64);
        let mut refill = self.refill;
        let mut latest_display = 0;
        let view_lead = std::env::var("OSAGE_MIRROR_VIEW_LEAD").ok().map(|s| s.parse::<u64>()).transpose()?;
        let mut views = ViewSelection { limit: view_lead, ..Default::default() };
        let mut offered = 0;
        let right = if self.label.starts_with('A') { 0.1 } else { -0.15 };
        let mut hold = (self.label == "A-player" && std::env::var("OSAGE_MIRROR_HOLD_VIEW").as_deref() == Ok("1"))
            .then(ViewHold::default);
        let mut pending: Option<(tokio::time::Instant, ActionRequest)> = None;
        loop {
            let input = if let Some(input) = buffered.pop_front() {
                input
            } else if let Some(hold) = &mut hold {
                hold.next(&mut rx, display, first, views.newest_state).await?
            } else {
                // Keep the same receive future alive when the dispatch timer wins.
                let (packet, bytes) = {
                    let read = rx.next_message_with_size();
                    tokio::pin!(read);
                    if let Some(adapter) = live.as_mut() {
                        loop {
                            let Some(deadline) = adapter.deadline() else { break read.await };
                            if deadline > tokio::time::Instant::now()
                                && let Some(packet) = walk_selector::read_or_wake(
                                    read.as_mut(), tokio::time::sleep_until(deadline)).await
                            {
                                break packet;
                            }
                            let at = now();
                            if let Some(dispatch) = adapter.wake(at, tokio::time::Instant::now())? {
                                let actor = own.context("walk timer before control")?;
                                let mut row = json!({"kind":"timer","applied_us":at,"tick":first+dispatch.offset()});
                                dispatch.send(actor, steps, &mut sender, None, &mut row).await?;
                                event(&mut log, row)?;
                            }
                        }
                    } else if let Some(wait) = retry.as_ref() {
                        let remaining = wait.expiry.saturating_sub(now());
                        tokio::select! {
                            biased;
                            _ = tokio::time::sleep(Duration::from_micros(remaining)) => {
                                (offered, last_send) = retry.take().unwrap().release(&mut sender, &mut log, "timeout", None).await?;
                                read.await
                            }
                            packet = &mut read => packet,
                        }
                    } else if let Some((deadline, request)) = pending.take() {
                        tokio::select! {
                            biased;
                            _ = tokio::time::sleep_until(deadline) => {
                                let started = now();
                                sender.send(client_message::Message::ActionRequest(request)).await?;
                                event(&mut log, json!({"kind":"dispatch","request":views.sequence,
                                    "started_us":started,"finished_us":now()}))?;
                                read.await
                            }
                            packet = &mut read => {
                                pending = Some((deadline, request));
                                packet
                            }
                        }
                    } else {
                        read.await
                    }
                }
                .context("closed before final marker")??;
                ReaderInput {
                    packet,
                    bytes,
                    timing: rx.last_stream_timing(),
                    datagram: rx.last_datagram_timing(),
                    ordinal: 0,
                    received: now(),
                }
            };
            let ReaderInput { packet, bytes, timing, datagram, ordinal, received } = input;
            let read = if hold.is_some() { now() } else { received };
            let applied = world.apply(&packet);
            let applied_us = now();
            let applied_at = tokio::time::Instant::now();
            if let Some(capture) = &mut capture {
                capture.record(&packet, read, &applied)?;
            }
            if self.player && own.is_none() {
                own = world.controlled_by(principal);
            }
            let mut row = json!({"read_us":read,"applied_us":applied_us,"bytes":bytes});
            if self.time_scores
                && let Some(t) = datagram
            {
                row["sdk_datagram_us"] = json!([t.read, t.decoded, t.received]);
            }
            if hold.is_some() {
                row["sdk_input"] = json!([ordinal, received, timing.is_some()]);
            }
            match packet.message {
                Some(Message::ComponentChanged(c))
                    if !c.removed && c.component.as_ref().is_some_and(|v| v.r#type == display) =>
                {
                    let timed = proto::TagDisplay::decode(c.component.unwrap().value.as_slice())?;
                    let tick = timed.tick;
                    latest_display = latest_display.max(tick);
                    if self.rescue_trial {
                        row["sample"] =
                            json!(timed.pose.as_ref().and_then(|p| p.translation.as_ref()).map(|p| [p.x, p.y, p.z]));
                    }
                    row["kind"] = json!("display");
                    row["tick"] = json!(tick);
                    row["id"] = json!(c.entity);
                    row["complete"] = json!(timed.complete);
                    row["has_pose"] = json!(timed.pose.is_some());
                    row["marked"] = json!(c.projects_transform);
                    row["transform_applied"] = json!(
                        applied
                            .iter()
                            .any(|e| matches!(e,WorldEvent::Changed{type_name,..} if type_name==types::TRANSFORM))
                    );
                    if c.projects_transform {
                        row["xyz"] = json!(xyz(&world, c.entity));
                    }
                    if let Some(adapter) = live.as_mut()
                        && let Some(actor) = own
                        && let Some(dispatch) = adapter.receipt(tick, None, applied_us, applied_at)?
                    {
                        let ready = time_ready.then(|| (now(), rx.published_backlog().unwrap()));
                        dispatch.send(actor, steps, &mut sender, ready, &mut row).await?;
                    }
                    if let Some(actor) = own
                        && tick >= first
                        && tick <= last
                    {
                        if live.is_none()
                            && tick >= walk_start
                            && extension.as_mut().is_none_or(|clock| clock.receipt(tick - first, None).is_some())
                            && last_offer + 3 <= tick
                            && ack < STEPS
                            && !(defer_tail && wait_for_tail(tick, last, ack, offered))
                        {
                            if let Some(wait) = retry.take() {
                                (offered, last_send) = wait.release(&mut sender, &mut log, "next slot", None).await?;
                            }
                            let snapshot = time_ready.then(|| (now(), rx.published_backlog().unwrap()));
                            let mut base = ack;
                            if scan {
                                let count = snapshot.unwrap().1;
                                // Single consumer. Each read is already published. Keep the packets
                                // for ordinary world application in exactly the same order.
                                if last_offer != 0
                                    && ack + 24 < STEPS
                                    && newest_walk.is_none_or(|t| t < tick)
                                    && count <= 4
                                {
                                    for _ in 0..count {
                                        let (packet, bytes) =
                                            rx.next_message_with_size().await.context("missing published packet")??;
                                        buffered.push_back(ReaderInput {
                                            packet,
                                            bytes,
                                            timing: rx.last_stream_timing(),
                                            datagram: rx.last_datagram_timing(),
                                            ordinal: 0,
                                            received: now(),
                                        });
                                        match buffered.back().unwrap().packet.message.as_ref() {
                                            Some(Message::State(state)) if state.tick >= tick => {
                                                if let Some(c) = state
                                                    .values
                                                    .iter()
                                                    .filter(|v| v.entity == actor)
                                                    .filter_map(|v| v.component.as_ref())
                                                    .find(|c| c.r#type == walk)
                                                {
                                                    if state.tick == tick {
                                                        base = base
                                                            .max(proto::WalkPose::decode(c.value.as_slice())?.applied);
                                                    }
                                                    break;
                                                }
                                            }
                                            Some(Message::ComponentChanged(change)) if !change.removed => {
                                                if let Some(c) =
                                                    change.component.as_ref().filter(|c| c.r#type == display)
                                                    && proto::TagDisplay::decode(c.value.as_slice())?.tick >= tick + 3
                                                {
                                                    break;
                                                }
                                            }
                                            _ => {}
                                        }
                                    }
                                }
                                row["walk_scan"] = json!([buffered.len(), base]);
                            }
                            if repeat
                                && let Some(expiry) = retry_deadline(snapshot.unwrap().0, last_send, base, offered)
                            {
                                row["walk_ready"] = json!(snapshot.unwrap());
                                retry = Some(WalkRetry { actor, steps, right, ack: base, expiry, rows: Vec::new() });
                            } else {
                                let batch = walk_batch(base, right);
                                offered = base + batch.steps.len() as u64;
                                send_walk(
                                    &mut sender,
                                    intent(offered, actor, steps, &batch),
                                    time_walk_input,
                                    snapshot,
                                    &mut row,
                                )
                                .await?;
                                row["sent_steps"] = json!([actor, base + 1, offered]);
                            }
                            last_offer = tick;
                        }
                        if self.label.starts_with('A')
                            && let Some(request) = views.select(&world, actor, first, &timed)
                        {
                            let sequence = request.request_id;
                            if let Some(plan) = delays {
                                ensure!(pending.is_none(), "previous request still pending");
                                let delay = plan[sequence as usize - 1];
                                pending = Some((applied_at + Duration::from_millis(delay), request));
                                row["delay_ms"] = json!(delay);
                            } else {
                                let started = now();
                                let message = client_message::Message::ActionRequest(request);
                                let timing = if time_send {
                                    sender.send_timed(message, now).await?
                                } else {
                                    sender.send(message).await?;
                                    None
                                };
                                let finished = now();
                                if let Some(t) = timing {
                                    row["sdk_write_us"] = json!([t.entered, t.framed, t.written]);
                                }
                                row["action_send_us"] = json!([started, finished]);
                            }
                            row["shot"] = json!(sequence);
                        }
                    }
                    if tick > last + 20 && timed.pose.is_none() {
                        if let Some(wait) = retry.take() {
                            wait.release(&mut sender, &mut log, "end", None).await?;
                        }
                        if let Some(capture) = &mut capture {
                            capture.file.flush()?;
                        }
                        let scores: Vec<_> = world
                            .entities()
                            .filter_map(|id| {
                                world
                                    .get::<proto::TagPlayer>(id, tag::PLAYER)
                                    .map(|p| (id, p.times_tagged, p.last_tag_revision))
                            })
                            .collect();
                        event(
                            &mut log,
                            json!({"kind":"end","actor":own,"ack":ack,"scores":scores,"datagrams":rx.datagrams()}),
                        )?;
                        break;
                    }
                }
                Some(Message::State(s)) => {
                    views.observe(s.tick);
                    let previous = ack;
                    row["kind"] = json!("state");
                    row["tick"] = json!(s.tick);
                    row["prepared_us"] = json!(s.server_time_us);
                    let mut transforms = Vec::new();
                    let mut raw_transforms = Vec::new();
                    let mut acks = Vec::new();
                    for v in s.values {
                        let Some(c) = v.component else {
                            continue;
                        };
                        if c.r#type == transform && self.rescue_trial {
                            let p = components::Transform::decode(c.value.as_slice())?
                                .translation
                                .context("missing ordinary pose")?;
                            raw_transforms.push((v.entity, [p.x, p.y, p.z]));
                        }
                        if c.r#type==transform && applied.iter().any(|e|matches!(e,WorldEvent::Changed{entity,type_name} if *entity==v.entity && type_name==types::TRANSFORM)){
                            transforms.push((v.entity,xyz(&world,v.entity)));
                        }
                        if c.r#type == walk {
                            let p = proto::WalkPose::decode(c.value.as_slice())?;
                            acks.push((v.entity, p.applied));
                            if Some(v.entity) == own {
                                newest_walk = Some(newest_walk.unwrap_or(0).max(s.tick));
                                ack = ack.max(p.applied);
                            }
                        }
                    }
                    if self.rescue_trial {
                        row["raw_poses"] = json!(raw_transforms);
                    }
                    row["poses"] = json!(transforms);
                    if time_ready {
                        row["walk_ack_us"] = json!(now());
                    }
                    if let Some(adapter) = live.as_mut()
                        && let Some(actor) = own
                        && let Some((_, applied)) = acks.iter().find(|(id, _)| *id == actor)
                        && let Some(dispatch) = adapter.receipt(s.tick, Some(*applied), applied_us, applied_at)?
                    {
                        let ready = time_ready.then(|| (now(), rx.published_backlog().unwrap()));
                        dispatch.send(actor, steps, &mut sender, ready, &mut row).await?;
                    }
                    row["acks"] = json!(acks);
                    // A shared clock consumes the next display slot. The separate
                    // refill experiment leaves that slot available.
                    let due = self.cadence && s.tick > latest_display && s.tick >= last_offer + 3;
                    let extra = refill.is_some_and(|reserve| ack + reserve >= offered && ack + 24 <= STEPS);
                    if ack > previous
                        && s.tick <= last
                        && let Some(wait) = retry.take()
                    {
                        let next = due && s.tick >= first + 40 && ack < STEPS;
                        let reason = if next { "next slot" } else { "advanced" };
                        (offered, last_send) =
                            wait.release(&mut sender, &mut log, reason, (!next).then_some(ack)).await?;
                    }
                    let slot = if let Some(clock) = extension.as_mut() {
                        s.tick.checked_sub(first).and_then(|offset| clock.receipt(offset, Some(ack)))
                    } else {
                        ((due || extra) && (first + 40..=last).contains(&s.tick)).then_some(!due)
                    };
                    if live.is_none()
                        && let Some(spare) = slot
                        && ack > previous
                        && ack < STEPS
                        && !(defer_tail && wait_for_tail(s.tick, last, ack, offered))
                        && let Some(actor) = own
                    {
                        let batch = walk_batch(ack, right);
                        offered = ack + batch.steps.len() as u64;
                        send_walk(
                            &mut sender,
                            intent(offered, actor, steps, &batch),
                            time_walk_input,
                            time_ready.then(|| (now(), rx.published_backlog().unwrap())),
                            &mut row,
                        )
                        .await?;
                        row["sent_steps"] = json!([actor, ack + 1, offered]);
                        if !spare {
                            last_offer = s.tick;
                        } else if extension.is_some() {
                            row["walk_extension"] = json!(self.extension);
                        } else {
                            refill = None;
                        }
                    }
                }
                Some(Message::ComponentChanged(c))
                    if !c.removed && c.component.as_ref().is_some_and(|v| v.r#type == player) =>
                {
                    let p = proto::TagPlayer::decode(c.component.unwrap().value.as_slice())?;
                    row["kind"] = json!("score");
                    row["id"] = json!(c.entity);
                    row["points"] = json!(p.times_tagged);
                    row["revision"] = json!(p.last_tag_revision);
                }
                Some(Message::ActionResult(r)) => {
                    row["kind"] = json!("result");
                    row["request"] = json!(r.request_id);
                    row["status"] = json!(r.status);
                    row["detail"] = json!(r.reason);
                    if let Ok(res) = proto::TagResult::decode(r.result.as_slice()) {
                        row["outcome"] = json!([res.decision as u64, res.target, res.revision, res.commit_tick]);
                    }
                }
                _ => {
                    row["kind"] = json!("other");
                }
            }
            if (time_ready
                || row.get("shot").is_some()
                || (self.label == "B-player" && row.get("sent_steps").is_some())
                || (self.time_scores && matches!(row["kind"].as_str(), Some("score" | "display"))))
                && let Some(t) = timing
            {
                row["sdk_stream_us"] = json!([t.read, t.framed, t.decoded, t.reserved, t.received]);
            }
            if let Some(wait) = &mut retry {
                wait.rows.push(row);
                if now() >= wait.expiry {
                    (offered, last_send) =
                        retry.take().unwrap().release(&mut sender, &mut log, "timeout", None).await?;
                }
            } else {
                if repeat && row.get("sent_steps").is_some() {
                    last_send = row["walk_send_us"][0].as_u64().unwrap();
                }
                event(&mut log, row)?;
            }
        }
        ensure!(pending.is_none(), "unfinished dispatch");
        log.flush()?;
        Ok(())
    }
}

// Isolate timer wakeup on the same runtime as the readers. No sessions are opened.
async fn walk_timer_samples() -> Vec<(u64, u64)> {
    let mut samples = Vec::with_capacity(384);
    for round in 0..128 {
        for index in 0..3 {
            let wait_us = [1000, 1500, 2000][(index + round) % 3];
            let start = tokio::time::Instant::now();
            tokio::time::sleep_until(start + Duration::from_micros(wait_us)).await;
            samples.push((wait_us, start.elapsed().as_nanos() as u64));
        }
    }
    samples
}

// Both deadlines use one origin so a late first wake does not shift the second.
async fn start_timer_samples() -> Vec<[u64; 2]> {
    let mut samples = Vec::with_capacity(128);
    for _ in 0..128 {
        let start = tokio::time::Instant::now();
        let mut elapsed = [0; 2];
        for (slot, wait_ms) in elapsed.iter_mut().zip([5, 20]) {
            tokio::time::sleep_until(start + Duration::from_millis(wait_ms)).await;
            *slot = start.elapsed().as_nanos() as u64;
        }
        samples.push(elapsed);
    }
    samples
}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.as_slice() == ["--replay-walk"] {
        return walk_selector::replay();
    }
    if args.as_slice() == ["--start-timers"] {
        let samples = tokio::spawn(start_timer_samples()).await?;
        println!("{}", serde_json::to_string(&samples)?);
        return Ok(());
    }
    if args.as_slice() == ["--walk-timers"] {
        let samples = tokio::spawn(walk_timer_samples()).await?;
        println!("{}", serde_json::to_string(&samples)?);
        return Ok(());
    }
    if args.as_slice() == ["--replay-extensions"] {
        return replay_extensions();
    }
    if args.len() == 2 && args[0] == "--replay-views" {
        return replay_views(std::path::Path::new(&args[1]));
    }
    ensure!(
        (3..=4).contains(&args.len()) || (args.len() == 5 && args[3] == "gateway" && args[4] == "cadence"),
        "expected OUTPUT websocket|webtransport ab|ba [0|1|delay|refill|refill18|cadence|gateway [cadence]]"
    );
    let delayed = args.get(3).is_some_and(|p| p == "delay");
    let refill = match args.get(3).map(String::as_str) {
        Some("refill") => Some(12),
        Some("refill18") => Some(18),
        _ => None,
    };
    let cadence = args.iter().skip(3).any(|p| p == "cadence");
    let selector_timers = match std::env::var("OSAGE_MIRROR_WALK_SELECTOR") {
        Err(std::env::VarError::NotPresent) => None,
        Ok(n) if cadence && matches!(n.as_str(), "1" | "2") => {
            ensure!(
                ["WALK_SCAN", "WALK_REPEAT", "DEFER_TAIL"].iter().all(|key| std::env::var(format!(
                    "OSAGE_MIRROR_{key}"
                ))
                .as_deref()
                    != Ok("1")),
                "incompatible selector trial"
            );
            Some(n.parse::<usize>()?)
        }
        _ => anyhow::bail!("OSAGE_MIRROR_WALK_SELECTOR requires cadence and one or two timers"),
    };
    let extension = std::env::var("OSAGE_MIRROR_WALK_EXTENSION").ok().map(|n| n.parse::<u64>()).transpose()?;
    if let Some(minimum) = extension {
        ensure!(
            cadence
                && matches!(minimum, 10 | 12)
                && selector_timers.is_none()
                && ["WALK_SCAN", "WALK_REPEAT", "DEFER_TAIL"].iter().all(|key| std::env::var(format!(
                    "OSAGE_MIRROR_{key}"
                ))
                .as_deref()
                    != Ok("1")),
            "incompatible State extension trial"
        );
    }
    let gateway = args.get(3).is_some_and(|p| p == "gateway");
    ensure!(!gateway || args[1] == "webtransport", "gateway discovery requires WebTransport");
    let phase = args.get(3).filter(|_| !gateway && !cadence && !delayed && refill.is_none());
    ensure!(phase.is_none_or(|p| matches!(p.as_str(), "0" | "1") && args[1] == "webtransport"), "invalid rescue trial");
    let out = PathBuf::from(&args[0]);
    let rev = args[2] == "ba";
    let delays = delayed.then_some(if rev { [110, 80, 50, 0] } else { [0, 50, 80, 110] });
    let mut readers = Vec::new();
    let mut connections = Vec::new();
    let timed = std::env::var("OSAGE_MIRROR_SDK_RECEIVE").as_deref() == Ok("1");
    let time_walk = std::env::var("OSAGE_MIRROR_WALK_RECEIVE").as_deref() == Ok("1");
    let score_receipt = std::env::var("OSAGE_MIRROR_SCORE_RECEIVE").as_deref() == Ok("1");
    for (region, port) in [("A", 7878), ("B", 7880)] {
        let addr = format!("ws://127.0.0.1:{port}");
        let time_scores = score_receipt && region == "B";
        // Only the endpoint is shared, and only within this gateway's three joins.
        let mut endpoint = None;
        let specs = [
            ("player", true, region == "B"),
            (if rev { "new" } else { "old" }, false, rev),
            (if rev { "old" } else { "new" }, false, !rev),
        ];
        for (suffix, player, projected) in specs {
            let rescue = phase.is_some() && suffix == "old";
            let projected = projected || rescue;
            let label = format!("{region}-{}", if rescue { "rescue" } else { suffix });
            let role = if player { Role::Player } else { Role::Observer };
            let cred = TestIssuer::insecure_dev().issue("osage-paris", &label, Level::A1, Duration::from_secs(180))?;
            let implementation =
                phase.filter(|_| rescue).map_or_else(|| "mirror-s5".into(), |p| format!("mirror-s5-rescue/{p}"));
            let mut request = with_identity(hello(&implementation, "1", role, Tier::T1Minimal), &cred);
            if projected {
                request.capabilities.as_mut().unwrap().projected_transform_source = DISPLAY.into();
            }
            let session = match args[1].as_str() {
                "websocket" => connect_websocket(&addr, request).await?,
                "webtransport" => {
                    let start = now();
                    let lookup = !gateway || endpoint.is_none();
                    if lookup {
                        endpoint = Some(discover(&addr).await?.context("missing WT endpoint")?);
                    }
                    let connect = now();
                    let endpoint = endpoint.as_ref().context("missing WT endpoint")?;
                    let session = if timed && (time_scores || label == "A-player" || (time_walk && label == "B-player"))
                    {
                        osage_sdk::connect_webtransport_timed(endpoint, request, now).await?
                    } else {
                        connect_webtransport(endpoint, request).await?
                    };
                    connections.push(json!({"label": label, "port": port, "lookup": lookup,
                        "start_us": start, "connect_us": connect, "end_us": now()}));
                    session
                }
                _ => anyhow::bail!("unknown transport"),
            };
            readers.push(Reader {
                session,
                file: out.join(format!("{label}.jsonl")),
                label,
                player,
                projected,
                rescue_trial: phase.is_some(),
                time_scores,
                cadence: cadence && player && region == "B",
                selector_timers: selector_timers.filter(|_| player && region == "B"),
                extension: extension.filter(|_| player && region == "B"),
                refill: refill.filter(|_| player && region == "B"),
            });
        }
    }
    let first = fs::read_to_string(out.join("score.clock"))?.trim().parse::<u64>()? + 15;
    let tasks: Vec<_> = readers.into_iter().map(|c| tokio::spawn(c.run(first, delays))).collect();
    for task in tasks {
        timeout(Duration::from_secs(18), task).await???;
    }
    if !connections.is_empty() {
        fs::write(out.join("connections.json"), serde_json::to_vec_pretty(&connections)?)?;
    }
    Ok(())
}
