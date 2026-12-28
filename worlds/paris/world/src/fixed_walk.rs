// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Two authoritative, interleaved kinematic steps per 30 Hz Paris region tick.
use super::*;
use bevy::ecs::{schedule::ScheduleLabel, system::ScheduleSystem};
use osage_world_module_api::SpatialInterest;

/// Opt-in wrapper for a Paris visit, including a visit using spatial interest.
/// Run the region at TICK_HZ. Ordinary Paris worlds keep their existing clock.
pub struct FixedParisWalk<W>(pub W);

impl<W: WorldModule> Plugin for FixedParisWalk<W> {
    fn build(&self, app: &mut App) {
        app.init_resource::<WalkTick>();
        self.0.build(app);
    }
}

impl<W: WorldModule> WorldModule for FixedParisWalk<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.0.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.0.actions()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        self.0.component_types()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.0.descriptors()
    }
}

#[derive(Resource)]
pub(super) struct AdmissionHint;

#[derive(Resource)]
pub(super) struct StrideEvidence;

/// Add the optional local FIFO advisory to a fixed walk; never enable it in a
/// transferred or regionally mirrored sporting world.
impl<W: WorldModule> FixedParisWalk<W> {
    pub fn with_admission_hint(self, enabled: bool) -> impl WorldModule {
        self.with_walk_advisories(enabled, false)
    }

    /// Opt in only on a spatial visit. Unscoped replication broadcasts discrete changes.
    pub fn with_walk_advisories(self, enabled: bool, opening: bool) -> impl WorldModule {
        self.with_walk_publication(enabled, opening, false)
    }

    /// Certify matching remote coordinates only for paced spatial visits.
    pub fn with_walk_publication(self, enabled: bool, opening: bool, certify: bool) -> impl WorldModule {
        self.with_walk_feedback(enabled, opening, certify, false)
    }

    /// Optionally include a bounded suffix of unclipped commands with the pose.
    pub fn with_walk_feedback(self, enabled: bool, opening: bool, certify: bool, evidence: bool) -> impl WorldModule {
        assert!(!evidence || self.spatial_interest().is_some(), "stride evidence requires spatial replication");
        assert!(!certify || self.spatial_interest().is_some(), "remote coordinates require spatial replication");
        assert!(
            !opening || (enabled && self.spatial_interest().is_some()),
            "private opening requires spatial replication"
        );
        ConfiguredWalk { fixed: self, enabled, opening, certify, evidence }
    }
}

struct ConfiguredWalk<W> {
    fixed: FixedParisWalk<W>,
    enabled: bool,
    opening: bool,
    certify: bool,
    evidence: bool,
}

impl<W: WorldModule> Plugin for ConfiguredWalk<W> {
    fn build(&self, app: &mut App) {
        self.fixed.build(app);
        if self.certify {
            app.add_systems(Startup, |mut commands: Commands, schema: Res<Schema>| {
                commands.insert_resource(osage_world_module_api::RemoteVolatileProjection {
                    kind: schema.id(types::WALK_POSE).expect("missing WalkPose"),
                    project: spatial::certify_translation,
                });
            });
        }
        if self.opening {
            app.init_resource::<Restarts>().add_systems(
                Update,
                publish_opening
                    .after(checkpoint::BeforeWalk)
                    .before(advance)
                    .in_set(RegionSet::World)
                    .run_if(resource_exists::<AdmissionHint>),
            );
        }
        let (enabled, evidence) = (self.enabled, self.evidence);
        if enabled || evidence {
            app.add_systems(Startup, move |world: &mut World| {
                if !world.contains_resource::<handoff::WalkerCoordinator>()
                    && !world.contains_resource::<tag_geometry::RegionalTagHistory>()
                {
                    if enabled {
                        world.insert_resource(AdmissionHint);
                    }
                    if evidence {
                        world.insert_resource(StrideEvidence);
                    }
                }
            });
        }
    }
}

impl<W: WorldModule> WorldModule for ConfiguredWalk<W> {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.fixed.spatial_interest()
    }
    fn actions(&self) -> &'static [&'static str] {
        self.fixed.actions()
    }
    fn component_types(&self) -> Vec<TypeSpec> {
        let mut types = self.fixed.component_types();
        if self.opening {
            types.push(TypeSpec {
                name: types::PRIVATE_OPENING.into(),
                message_type: "paris.notice.v1.PrivateOpening".into(),
                volatile: false,
                description: "Controller-only opening and admitted walking prefix for display.".into(),
            });
        }
        types
    }
    fn descriptors(&self) -> Vec<u8> {
        let mut descriptors = self.fixed.descriptors();
        if self.opening {
            // FileDescriptorSet contains only repeated FileDescriptorProto entries.
            descriptors.extend_from_slice(include_bytes!(concat!(env!("OUT_DIR"), "/opening_descriptors.bin")));
        }
        descriptors
    }
}

/// Work completed during this region tick, measured inside the actual movement systems.
#[derive(Resource, Clone, Copy, Default)]
pub struct WalkTick {
    pub substeps: u32,
    pub simulated_seconds: f64,
    pub player_steps: usize,
    pub passer_steps: usize,
    pub player_distance_m: f64,
    pub passer_distance_m: f64,
}

impl WalkTick {
    /// Observe player and passer transforms after each scheduled regional 60 Hz movement step.
    /// Inside this system, `substeps + 1` is the one-based step within the current region tick.
    pub fn after_substep<M>(app: &mut App, systems: impl IntoScheduleConfigs<ScheduleSystem, M>) {
        app.add_systems(WalkSubstep, systems.after(passers::advance));
    }
}

#[derive(ScheduleLabel, Clone, Debug, PartialEq, Eq, Hash)]
struct WalkSubstep;

pub(super) fn install(app: &mut App) {
    app.configure_sets(Update, checkpoint::BeforeWalk.after(arrivals::admit).before(advance).in_set(RegionSet::World))
        .configure_sets(Update, checkpoint::AfterWalk.after(advance).before(tell).in_set(RegionSet::World))
        .add_systems(WalkSubstep, (passers::advance_crossing, step, passers::advance).chain())
        .add_systems(Update, (stroll, arrivals::admit, advance, tell).chain().in_set(RegionSet::World));
}

pub(super) fn advance(world: &mut World) {
    *world.resource_mut::<WalkTick>() = WalkTick::default();
    for _ in 0..2 {
        world.run_schedule(WalkSubstep);
        let mut tick = world.resource_mut::<WalkTick>();
        tick.substeps += 1;
        tick.simulated_seconds += f64::from(walk_steps::DT);
    }
}

#[derive(Resource, Default)]
pub(super) struct Restarts(HashMap<Entity, Restart>);

#[derive(Clone, Copy)]
struct Restart {
    session: u64,
    restart: u64,
    tail: u64,
    admitted_us: u64,
}

impl Restarts {
    pub(super) fn record(&mut self, intent: &IntentReceived, steps: &walk_steps::Authority) {
        let Ok(now) = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH) else { return };
        self.0.insert(
            intent.entity,
            Restart {
                session: intent.session,
                restart: steps.applied + 1,
                tail: steps.admitted_through(),
                admitted_us: now.as_micros() as u64,
            },
        );
    }
}

#[derive(Component)]
struct Companion {
    walker: Entity,
    session: u64,
    actor: u64,
}

// Admission precedes both movement substeps. Wait for the panel pin and the
// tick's ownership changes before deciding which session can receive it.
fn publish_opening(
    mut commands: Commands,
    mut ids: ResMut<EntityIds>,
    (schema, grid): (Res<Schema>, Res<Grid>),
    mut starts: ResMut<Restarts>,
    doors: Query<(&Replicated, &Discrete), With<door::Door>>,
    walkers: Query<(Entity, &Replicated, &Owner), With<Striding>>,
    mut companions: Query<(Entity, &Companion, &mut Discrete), Without<door::Door>>,
) {
    use osage_world_module_api::{Audience, Reach, ReplicatedVisibility};
    let notice_type = schema.id(types::PRIVATE_OPENING).expect("registered private opening");
    let opening = doors.single().ok().and_then(|(id, values)| {
        let state = values.get::<proto::DoorState>(schema.id(types::DOOR)?)?;
        let epoch = state.owner_epoch?;
        (state.open && state.revision > 0 && epoch > 0 && grid.0.panel_pose() == Some(walk::PanelPose::Open))
            .then_some((id.0, epoch, state.revision))
    });
    let mut existing = std::collections::HashSet::new();
    for (entity, companion, mut values) in &mut companions {
        let current = walkers.get(companion.walker);
        if !current.is_ok_and(|(_, id, owner)| id.0 == companion.actor && owner.0 == companion.session) {
            commands.entity(entity).despawn();
            continue;
        }
        existing.insert(companion.walker);
        let Some((door, owner_epoch, open_revision)) = opening else {
            if values.0.contains_key(&notice_type) {
                values.0.remove(&notice_type);
            }
            continue;
        };
        let Some(&Restart { session, restart, tail, admitted_us }) = starts.0.get(&companion.walker) else { continue };
        if session != companion.session {
            continue;
        }
        let notice = proto::Opening { session, door, owner_epoch, open_revision, restart, tail, admitted_us };
        values.set(notice_type, &proto::PrivateOpening { actor: companion.actor, notice: Some(notice) });
        tracing::trace!(target: "osage_door_motion", stage = "private_opening", session, actor = companion.actor,
            door, owner_epoch, open_revision, restart, tail, admitted_us);
    }
    starts.0.clear();
    for (walker, id, owner) in &walkers {
        if !existing.contains(&walker) {
            // A replacement always starts with an empty snapshot and a new ID.
            commands.spawn((
                ids.next_id(),
                Transform::default(),
                Discrete::default(),
                ReplicatedVisibility { reach: Reach::Global, audience: Audience::Sessions([owner.0].into()) },
                Companion { walker, session: owner.0, actor: id.0 },
            ));
        }
    }
}
