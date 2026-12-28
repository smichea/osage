// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional sporting visit with one authoritative result per numbered tag.
mod course;
mod store;
pub(crate) mod timing;
pub use course::{Gate, TagCourse};
pub use store::TagStore;

use bevy::{ecs::system::SystemParam, prelude::*};
use osage_world_module_api::{
    Discrete, Owner, RegionSet, Replicated, Schema, SessionKind, Tick, TypeSpec, WorldAction, WorldActionReply,
    WorldModule,
    osage_proto::{
        components::{Controller, ControllerKind},
        types as core,
        v0::{ActionResult, ActionStatus, Role},
    },
};
use prost::Message;

use crate::{
    ParisWorld, door,
    proto::{TagAttempt, tag_attempt::Point, tag_result::Decision},
    tag_geometry::{RegionalTagHistory, TagFocus, TagGeometry, TagGeometrySet, TagHistory},
};
use store::Operation;

pub const TAG: &str = "paris.tag/1";
pub const PLAYER: &str = "paris.tag_player/1";
pub const DISPLAY: &str = "paris.tag_display/1";
pub const GATE: &str = "paris.tag_gate/1";

pub struct SportingParis {
    world: ParisWorld,
    course: TagCourse,
    regional_history: Option<RegionalTagHistory>,
    store: std::sync::Mutex<Option<TagStore>>,
}

impl SportingParis {
    pub fn new(world: ParisWorld, store: TagStore, course: TagCourse) -> Result<Self, &'static str> {
        let manifest = world.manifest_sha256.map(|hash| hash.iter().map(|b| format!("{b:02x}")).collect::<String>());
        course.validate(manifest.as_deref().unwrap_or(&course.manifest_sha256))?;
        Ok(Self { world, course, regional_history: None, store: std::sync::Mutex::new(Some(store)) })
    }

    pub fn with_regional_history(mut self, history: Option<RegionalTagHistory>) -> Self {
        self.regional_history = history;
        self
    }
}

impl Plugin for SportingParis {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        #[cfg(feature = "tag-admission-trial")]
        timing::install_trial(app);
        let store = self.store.lock().expect("tag store lock").take().expect("one region owns each tag store");
        assert_eq!(
            store.history_path(),
            self.regional_history.as_ref().map(RegionalTagHistory::journal_path),
            "regional score and sporting history must share their configured binding"
        );
        if let Some(history) = &self.regional_history {
            assert_eq!(store.path(), history.score_path(), "regional history belongs to another scoreboard");
            app.insert_resource(history.clone());
            app.add_systems(Update, crate::tag_geometry::display::publish.after(handle).in_set(RegionSet::World));
        }
        app.add_plugins(TagGeometry)
            .insert_resource(store)
            .insert_resource(self.course.clone())
            .add_systems(Startup, course::spawn)
            .add_systems(Update, course::advance.before(TagGeometrySet).in_set(RegionSet::World))
            .add_systems(Update, (register, handle).chain().after(TagGeometrySet).in_set(RegionSet::World));
    }
}

impl WorldModule for SportingParis {
    fn actions(&self) -> &'static [&'static str] {
        if self.world.door.is_some() { &[door::SET, TAG] } else { &[TAG] }
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = self.world.component_types();
        types.push(TypeSpec {
            name: PLAYER.into(),
            message_type: "paris.v1.TagPlayer".into(),
            volatile: false,
            description:
                "Sporting visit. paris.tag/1 accepts paris.v1.TagAttempt on your avatar and returns paris.v1.TagResult."
                    .into(),
        });
        types.push(TypeSpec {
            name: GATE.into(),
            message_type: "paris.v1.TagGate".into(),
            volatile: false,
            description: "Visible opaque game gate, centred on its replicated transform.".into(),
        });
        if self.regional_history.is_some() {
            types.push(TypeSpec {
                name: DISPLAY.into(),
                message_type: "paris.v1.TagDisplay".into(),
                volatile: false,
                description: "Exact regional sporting pose, or the complete scene tick on the world entity.".into(),
            });
        }
        types
    }
    fn descriptors(&self) -> Vec<u8> {
        self.world.descriptors()
    }
}

#[derive(Component)]
struct Participant {
    principal: String,
    last_sequence: u64,
    last_played_tick: Option<u64>,
}

type NewParticipants = (Without<Participant>, With<crate::Striding>);

fn register(
    mut commands: Commands,
    schema: Res<Schema>,
    store: Res<TagStore>,
    mut players: Query<(Entity, Option<&Owner>, &mut Discrete), NewParticipants>,
) {
    let controller = schema.id(core::CONTROLLER).expect("controller registered");
    let state = schema.id(PLAYER).expect("tag player registered");
    for (entity, owner, mut discrete) in &mut players {
        if owner.is_none() && store.history_path().is_none() {
            continue;
        }
        let Some(id) = discrete.get::<Controller>(controller) else { continue };
        if owner.is_none()
            && (!matches!(id.kind(), ControllerKind::Human | ControllerKind::Agent) || id.per_world_id.is_empty())
        {
            continue;
        }
        discrete.set(state, &store.state(&id.per_world_id));
        commands.entity(entity).insert(Participant {
            principal: id.per_world_id,
            last_sequence: 0,
            last_played_tick: None,
        });
    }
}

type Players<'w, 's> =
    Query<'w, 's, (&'static Replicated, Option<&'static Owner>, &'static mut Participant, &'static mut Discrete)>;

fn point(p: &Point) -> Vec3 {
    Vec3::new(p.x, p.y, p.z)
}

type Failure = (ActionStatus, String);
fn rejected(reason: impl Into<String>) -> Failure {
    (ActionStatus::Rejected, reason.into())
}

fn persistence_failure(err: std::io::Error) -> Failure {
    if err.kind() == std::io::ErrorKind::WouldBlock {
        return (ActionStatus::Unknown, "scoreboard busy; retry the same tag".into());
    }
    tracing::error!(%err, "could not persist sporting visit");
    (ActionStatus::Failed, "tag persistence failed".into())
}

fn act(action: &WorldAction, round: &mut TagRound, state_type: u32) -> Result<Vec<u8>, Failure> {
    let tick = round.tick.0;
    let now = round.time.elapsed();
    let history = &round.history;
    let store = &mut round.store;
    let players = &mut round.players;
    if !action.persistent_identity || action.kind != SessionKind::Human || action.role != Role::Player {
        return Err(rejected("tag requires an identified player"));
    }
    let request = &action.request;
    if request.arguments.len() > 256 {
        return Err(rejected("tag arguments too long"));
    }
    let args = TagAttempt::decode(request.arguments.as_slice()).map_err(|_| rejected("invalid tag arguments"))?;
    let (Some(origin), Some(direction)) = (&args.origin, &args.direction) else {
        return Err(rejected("missing tag pose"));
    };
    if request.request_id == 0 || args.sequence == 0 || args.epoch == 0 || request.target == 0 {
        return Err(rejected("invalid tag operation key"));
    }
    let canonical = args.encode_to_vec();
    let op = Operation {
        principal: &action.principal,
        epoch: args.epoch,
        actor: request.target,
        sequence: args.sequence,
        arguments: &canonical,
    };
    if let Some(answer) = store.previous(&op).map_err(persistence_failure)? {
        return answer.map_err(rejected);
    }
    if args.epoch != store.epoch() {
        return Err(rejected("tag incarnation expired"));
    }
    let (_, _, actor, _) = players
        .iter()
        .find(|(id, owner, actor, _)| {
            id.0 == request.target
                && owner.is_some_and(|owner| owner.0 == action.session)
                && actor.principal == action.principal
        })
        .ok_or_else(|| rejected("tag requires your current avatar"))?;
    if round.regional.is_none() && args.sequence <= actor.last_sequence {
        return Err(rejected("tag sequence expired"));
    }
    let lookup = || {
        tracing::trace!(target:"osage_tag_timing", stage="lookup", unix_us=timing::now(),
        sequence=args.sequence, epoch=args.epoch, principal=?action.principal,
        view_tick=args.view_tick, tick, now_ns=%now.as_nanos())
    };
    // Emit both checkpoints with the durable result so logging cannot delay the presence check.
    let trace_regional =
        round.regional.is_some() && tracing::enabled!(target:"osage_tag_timing", tracing::Level::TRACE);
    let mut history_end_us = None;
    let mut presence_end_us = None;
    let decision = if let Some(regional) = &round.regional {
        lookup();
        let historical = history.resolve_regional(
            regional,
            now,
            &action.principal,
            request.target,
            args.view_tick,
            point(origin),
            point(direction),
        );
        history_end_us = trace_regional.then(timing::now);
        match historical {
            Ok((TagFocus::Avatar(id), Some(principal))) => {
                let present = regional.target_present(tick, id, &principal);
                presence_end_us = trace_regional.then(timing::now);
                match present {
                    Ok(true) => Ok((Decision::Tagged, id, Some(principal))),
                    Ok(false) => Err("tag target has left"),
                    Err(e) => Err(e.as_str()),
                }
            }
            Ok((TagFocus::Avatar(_), None)) => Err("tag target identity unavailable"),
            Ok((TagFocus::Blocked, _)) => Ok((Decision::Blocked, 0, None)),
            Ok((TagFocus::Miss, _)) => Ok((Decision::Miss, 0, None)),
            Err(e) => Err(e.as_str()),
        }
    } else if actor.last_played_tick.is_some_and(|previous| tick.saturating_sub(previous) < 3) {
        Err("tag cooldown")
    } else {
        lookup();
        match history.resolve(now, action.session, request.target, args.view_tick, point(origin), point(direction)) {
            Ok(TagFocus::Avatar(target)) => players
                .iter()
                .find(|(id, _, _, _)| id.0 == target)
                .map(|(_, _, p, _)| (Decision::Tagged, target, Some(p.principal.clone())))
                .ok_or("tag target has left"),
            Ok(TagFocus::Blocked) => Ok((Decision::Blocked, 0, None)),
            Ok(TagFocus::Miss) => Ok((Decision::Miss, 0, None)),
            Err(e) => Err(e.as_str()),
        }
    };
    let recorded = decision.as_ref().map(|(d, t, p)| (*d, *t, p.as_deref())).map_err(|e| *e);
    let answer = store.commit(&op, tick, recorded).map_err(persistence_failure)?;
    tracing::trace!(target:"osage_tag_timing", stage="recorded", unix_us=timing::now(), sequence=args.sequence,
        epoch=args.epoch, view_tick=args.view_tick, tick, accepted=answer.is_ok(),
        history_end_us, presence_end_us, check_error=history_end_us.and(decision.as_ref().err().copied()),
        reason=answer.as_ref().err().map(String::as_str).unwrap_or(""));
    let recipient = decision.ok().and_then(|(_, _, p)| p);
    for (id, _, mut player, mut discrete) in players.iter_mut() {
        if id.0 == request.target {
            player.last_sequence = args.sequence;
            if answer.is_ok() {
                player.last_played_tick = Some(tick);
            }
        }
        if answer.is_ok() && (player.principal == action.principal || recipient.as_ref() == Some(&player.principal)) {
            discrete.set(state_type, &store.state(&player.principal));
        }
    }
    answer.map_err(rejected)
}

#[derive(SystemParam)]
struct TagRound<'w, 's> {
    tick: Res<'w, Tick>,
    time: Res<'w, Time<Real>>,
    schema: Res<'w, Schema>,
    history: Res<'w, TagHistory>,
    regional: Option<Res<'w, RegionalTagHistory>>,
    store: ResMut<'w, TagStore>,
    players: Players<'w, 's>,
}

fn handle(mut requests: MessageReader<WorldAction>, mut replies: MessageWriter<WorldActionReply>, mut round: TagRound) {
    let state_type = round.schema.id(PLAYER).expect("tag player registered");
    for action in requests.read().filter(|a| a.request.action == TAG) {
        let _span = tracing::trace_span!(target:"osage_tag_timing","tag_attempt",session=action.session,
            request_id=action.request.request_id,actor=action.request.target)
        .entered();
        let mut result = ActionResult { request_id: action.request.request_id, ..default() };
        match act(action, &mut round, state_type) {
            Ok(bytes) => {
                result.status = ActionStatus::Ok.into();
                result.result = bytes;
            }
            Err((status, reason)) => {
                result.status = status.into();
                result.reason = reason;
            }
        }
        tracing::trace!(target:"osage_tag_timing", stage="reply", unix_us=timing::now(), status=?result.status(),
            reason=?result.reason);
        replies.write(WorldActionReply { session: action.session, result });
    }
    if round.regional.is_some() {
        if let Err(err) = round.store.refresh(round.tick.0) {
            if err.kind() != std::io::ErrorKind::WouldBlock {
                tracing::error!(%err, "could not refresh regional sporting score");
            }
            return;
        }
        let tick = round.tick.0;
        for (id, _, player, mut discrete) in &mut round.players {
            let score = round.store.state(&player.principal);
            if discrete.get::<crate::proto::TagPlayer>(state_type).as_ref() != Some(&score) {
                let started = timing::start();
                discrete.set(state_type, &score);
                if let Some(started) = started {
                    timing::component(id.0, tick, &score, "local", started);
                }
            }
        }
    }
}
