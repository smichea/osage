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

/// Add the optional local FIFO advisory to a fixed walk; never enable it in a
/// transferred or regionally mirrored sporting world.
impl<W: WorldModule> FixedParisWalk<W> {
    pub fn with_admission_hint(self, enabled: bool) -> impl WorldModule {
        ConfiguredWalk { fixed: self, enabled }
    }
}

struct ConfiguredWalk<W> {
    fixed: FixedParisWalk<W>,
    enabled: bool,
}

impl<W: WorldModule> Plugin for ConfiguredWalk<W> {
    fn build(&self, app: &mut App) {
        self.fixed.build(app);
        if self.enabled {
            app.add_systems(Startup, |world: &mut World| {
                if !world.contains_resource::<handoff::WalkerCoordinator>()
                    && !world.contains_resource::<tag_geometry::RegionalTagHistory>()
                {
                    world.insert_resource(AdmissionHint);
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
        self.fixed.component_types()
    }
    fn descriptors(&self) -> Vec<u8> {
        self.fixed.descriptors()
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
        .add_systems(WalkSubstep, (step, passers::advance).chain())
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
