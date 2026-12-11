// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional sporting visit with one authoritative result per numbered tag.
mod course;
mod store;
pub use course::{Gate, TagCourse};
pub use store::TagStore;

use bevy::{ecs::system::SystemParam, prelude::*};
use osage_world_module_api::{
    Discrete, Owner, RegionSet, Replicated, Schema, SessionKind, Tick, TypeSpec, WorldAction, WorldActionReply,
    WorldModule,
    osage_proto::{
        components::Controller,
        types as core,
        v0::{ActionResult, ActionStatus, Role},
    },
};
use prost::Message;

use crate::{
    ParisWorld, door,
    proto::{TagAttempt, tag_attempt::Point, tag_result::Decision},
    tag_geometry::{TagFocus, TagGeometry, TagGeometrySet, TagHistory},
};
use store::Operation;

pub const TAG: &str = "paris.tag/1";
pub const PLAYER: &str = "paris.tag_player/1";
pub const GATE: &str = "paris.tag_gate/1";

pub struct SportingParis {
    world: ParisWorld,
    course: TagCourse,
    store: std::sync::Mutex<Option<TagStore>>,
}

impl SportingParis {
    pub fn new(world: ParisWorld, store: TagStore, course: TagCourse) -> Result<Self, &'static str> {
        let manifest = world.manifest_sha256.map(|hash| hash.iter().map(|b| format!("{b:02x}")).collect::<String>());
        course.validate(manifest.as_deref().unwrap_or(&course.manifest_sha256))?;
        Ok(Self { world, course, store: std::sync::Mutex::new(Some(store)) })
    }
}

impl Plugin for SportingParis {
    fn build(&self, app: &mut App) {
        self.world.build(app);
        app.add_plugins(TagGeometry)
            .insert_resource(self.store.lock().expect("tag store lock").take().expect("one region owns each tag store"))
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

type NewParticipants = (With<Owner>, Without<Participant>, With<crate::Striding>);

fn register(
    mut commands: Commands,
    schema: Res<Schema>,
    store: Res<TagStore>,
    mut players: Query<(Entity, &mut Discrete), NewParticipants>,
) {
    let controller = schema.id(core::CONTROLLER).expect("controller registered");
    let state = schema.id(PLAYER).expect("tag player registered");
    for (entity, mut discrete) in &mut players {
        let Some(id) = discrete.get::<Controller>(controller) else { continue };
        discrete.set(state, &store.state(&id.per_world_id));
        commands.entity(entity).insert(Participant {
            principal: id.per_world_id,
            last_sequence: 0,
            last_played_tick: None,
        });
    }
}

type Players<'w, 's> =
    Query<'w, 's, (&'static Replicated, &'static Owner, &'static mut Participant, &'static mut Discrete)>;

fn point(p: &Point) -> Vec3 {
    Vec3::new(p.x, p.y, p.z)
}

type Failure = (ActionStatus, String);
fn rejected(reason: impl Into<String>) -> Failure {
    (ActionStatus::Rejected, reason.into())
}

fn act(
    action: &WorldAction,
    tick: u64,
    now: std::time::Duration,
    history: &TagHistory,
    players: &mut Players,
    state_type: u32,
    store: &mut TagStore,
) -> Result<Vec<u8>, Failure> {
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
    if let Some(answer) = store.previous(&op) {
        return answer.map_err(rejected);
    }
    if args.epoch != store.epoch() {
        return Err(rejected("tag incarnation expired"));
    }
    let (_, _, actor, _) = players
        .iter()
        .find(|(id, owner, actor, _)| {
            id.0 == request.target && owner.0 == action.session && actor.principal == action.principal
        })
        .ok_or_else(|| rejected("tag requires your current avatar"))?;
    if args.sequence <= actor.last_sequence {
        return Err(rejected("tag sequence expired"));
    }
    let decision = if actor.last_played_tick.is_some_and(|previous| tick.saturating_sub(previous) < 3) {
        Err("tag cooldown")
    } else {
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
    let answer = store.commit(&op, tick, recorded).map_err(|err| {
        tracing::error!(%err,"could not persist sporting visit");
        (ActionStatus::Failed, "tag persistence failed".into())
    })?;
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
    store: ResMut<'w, TagStore>,
    players: Players<'w, 's>,
}

fn handle(mut requests: MessageReader<WorldAction>, mut replies: MessageWriter<WorldActionReply>, mut round: TagRound) {
    let state_type = round.schema.id(PLAYER).expect("tag player registered");
    for action in requests.read().filter(|a| a.request.action == TAG) {
        let mut result = ActionResult { request_id: action.request.request_id, ..default() };
        match act(
            action,
            round.tick.0,
            round.time.elapsed(),
            &round.history,
            &mut round.players,
            state_type,
            &mut round.store,
        ) {
            Ok(bytes) => {
                result.status = ActionStatus::Ok.into();
                result.result = bytes;
            }
            Err((status, reason)) => {
                result.status = status.into();
                result.reason = reason;
            }
        }
        replies.write(WorldActionReply { session: action.session, result });
    }
}
