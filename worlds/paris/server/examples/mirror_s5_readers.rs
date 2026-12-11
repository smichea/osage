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

const DISPLAY: &str = "paris.tag_display/1";
const TICKS: u64 = 120;
const STEPS: u64 = 192;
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

struct Reader {
    session: Session,
    label: String,
    file: PathBuf,
    projected: bool,
    rescue_trial: bool,
    player: bool,
}

impl Reader {
    async fn run(self, first: u64) -> Result<()> {
        let last = first + TICKS - 1;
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
        let (mut own, mut ack, mut last_offer, mut sequence, mut last_shot) = (None, 0u64, 0u64, 0u64, 0u64);
        loop {
            let (packet, bytes) = rx.next_message_with_size().await.context("closed before final marker")??;
            let read = now();
            let applied = world.apply(&packet);
            let applied_us = now();
            if let Some(capture) = &mut capture {
                capture.record(&packet, read, &applied)?;
            }
            if self.player && own.is_none() {
                own = world.controlled_by(principal);
            }
            let mut row = json!({"read_us":read,"applied_us":applied_us,"bytes":bytes});
            match packet.message {
                Some(Message::ComponentChanged(c))
                    if !c.removed && c.component.as_ref().is_some_and(|v| v.r#type == display) =>
                {
                    let timed = proto::TagDisplay::decode(c.component.unwrap().value.as_slice())?;
                    let tick = timed.tick;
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
                    if let Some(actor) = own
                        && tick >= first
                        && tick <= last
                    {
                        if last_offer + 3 <= tick && ack < STEPS {
                            let input = proto::Stroll {
                                right: if self.label.starts_with('A') { 0.1 } else { -0.15 },
                                forward: 0.25,
                                heading: 0.,
                                run: false,
                            };
                            let batch =
                                proto::WalkSteps { first: ack + 1, steps: vec![input; 24.min(STEPS - ack) as usize] };
                            let end = ack + batch.steps.len() as u64;
                            sender.send(intent(end, actor, steps, &batch)).await?;
                            last_offer = tick;
                            row["sent_steps"] = json!([actor, ack + 1, end]);
                        }
                        if self.label.starts_with('A')
                            && timed.complete
                            && tick >= first + 12
                            && sequence < 4
                            && tick >= last_shot + 22
                            && world.entities().any(|id| {
                                world.get::<proto::World>(id, paris::WORLD).is_some()
                                    && world
                                        .get::<proto::TagDisplay>(id, DISPLAY)
                                        .is_some_and(|m| m.tick == tick && m.complete)
                            })
                            && let Some(request) = aim(&world, actor, tick, sequence + 1)
                        {
                            sequence += 1;
                            last_shot = tick;
                            sender.send(client_message::Message::ActionRequest(request)).await?;
                            row["shot"] = json!(sequence);
                        }
                    }
                    if tick > last + 20 && timed.pose.is_none() {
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
                                ack = ack.max(p.applied);
                            }
                        }
                    }
                    if self.rescue_trial {
                        row["raw_poses"] = json!(raw_transforms);
                    }
                    row["poses"] = json!(transforms);
                    row["acks"] = json!(acks);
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
            event(&mut log, row)?;
        }
        log.flush()?;
        Ok(())
    }
}

#[tokio::main(flavor = "multi_thread", worker_threads = 4)]
async fn main() -> Result<()> {
    let args = std::env::args().skip(1).collect::<Vec<_>>();
    ensure!((3..=4).contains(&args.len()), "expected OUTPUT websocket|webtransport ab|ba [0|1]");
    let phase = args.get(3);
    ensure!(phase.is_none_or(|p| matches!(p.as_str(), "0" | "1") && args[1] == "webtransport"), "invalid rescue trial");
    let out = PathBuf::from(&args[0]);
    let rev = args[2] == "ba";
    let mut readers = Vec::new();
    for (region, port) in [("A", 7878), ("B", 7880)] {
        let addr = format!("ws://127.0.0.1:{port}");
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
                    connect_webtransport(&discover(&addr).await?.context("missing WT endpoint")?, request).await?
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
            });
        }
    }
    let first = fs::read_to_string(out.join("score.clock"))?.trim().parse::<u64>()? + 15;
    let tasks: Vec<_> = readers.into_iter().map(|c| tokio::spawn(c.run(first))).collect();
    for task in tasks {
        timeout(Duration::from_secs(18), task).await???;
    }
    Ok(())
}
