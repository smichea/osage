// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Opt-in device culling for render-only levels of detail.
//!
//! With Bevy's `NoCpuCulling`, an entity leaves CPU-visible lists
//! and its `ViewVisibility` follows inherited visibility. Only opt in
//! when no gameplay, picking, animation or streaming system needs
//! per-view CPU visibility for this mesh. The GPU then considers all
//! delegated instances in each view, including shadow views. There it
//! measures distances from Bevy's `ShadowLodOrigin` alone, which
//! [`OsageCamera`](crate::OsageCamera) carries: from anywhere else, a level
//! that nobody sees may cast a shadow, and the one that is seen none.
//!
//! Use this in a stable raster view with fixed geometry, ranges and
//! materials. Drain the budget before a planned view change. An
//! unexpected return of many meshes to CPU culling can stall a frame.
//! The [measurements](https://github.com/smichea/osage/blob/main/research/27-frame-costs.md)
//! include that transition. The plugin is separate from the tier defaults.

use bevy::{
    camera::{
        primitives::Aabb,
        visibility::{NoCpuCulling, RenderLayers, VisibilityRange, VisibilitySystems},
    },
    ecs::system::SystemParam,
    mesh::{morph::MeshMorphWeights, skinning::SkinnedMesh},
    pbr::RenderMeshInstances,
    prelude::*,
    render::{
        RenderApp, batching::gpu_preprocessing::GpuPreprocessingSupport, renderer::RenderDevice,
        view::NoIndirectDrawing,
    },
};

use crate::{Tier, TracedLight};

/// A render-only static mesh whose distance and frustum tests may
/// run on the device. Requires a range, bounds and an opaque or masked
/// standard material. Remove this component to return to CPU culling.
///
/// The plugin owns `NoCpuCulling` while it delegates the mesh. It
/// leaves entities with a pre-existing `NoCpuCulling` alone.
#[derive(Component, Default, Clone, Copy, Debug)]
pub struct DeviceRange;

/// Register after Bevy's rendering plugins, insert a [`DeviceRangeBudget`]
/// and mark the selected meshes with [`DeviceRange`]. This does not
/// change any camera, range or tier. Only one 3D camera without a
/// layer mask is supported. A direct view, a layered sun, local
/// shadow maps and traced lighting keep the CPU path for the scene.
pub struct DeviceRangePlugin;

impl Plugin for DeviceRangePlugin {
    fn build(&self, _: &mut App) {}

    fn finish(&self, app: &mut App) {
        let Some(render) = app.get_sub_app(RenderApp) else { return };
        let world = render.world();
        if !world.get_resource::<GpuPreprocessingSupport>().is_some_and(|s| s.is_culling_supported())
            || !matches!(world.get_resource::<RenderMeshInstances>(), Some(RenderMeshInstances::GpuBuilding(_)))
        {
            return;
        }
        let Some(device) = app.world().get_resource_ref::<RenderDevice>() else { return };
        // A replacement device can have weaker capabilities.
        let initial = device.last_changed();
        let same_device =
            move |current: Option<Res<RenderDevice>>| current.is_some_and(|d| d.last_changed() == initial);
        app.add_systems(
            PostUpdate,
            same_device
                .pipe(route)
                .after(VisibilitySystems::CalculateBounds)
                .before(VisibilitySystems::CheckVisibility),
        );
    }
}

#[derive(Component)]
struct Delegated;

/// Budget for extra instances considered by the device per view.
/// Set the target to zero with a positive rate to return gradually
/// to the CPU. Removing this resource forces an immediate return.
/// Incompatible views and invalid meshes always revert immediately,
/// so keep the target within the acceptable one-frame return cost.
#[derive(Resource, Clone, Copy, Debug)]
pub struct DeviceRangeBudget {
    /// Maximum steady-state number of delegated mesh entities.
    pub target: usize,
    /// Admissions or voluntary returns per update. Zero pauses both.
    pub changes: usize,
}

#[derive(SystemParam)]
struct Views<'w, 's> {
    cameras: Query<'w, 's, (Has<NoIndirectDrawing>, Has<RenderLayers>), With<Camera3d>>,
    directional: Query<'w, 's, (), (With<RenderLayers>, With<DirectionalLight>)>,
    spots: Query<'w, 's, &'static SpotLight>,
    points: Query<'w, 's, &'static PointLight>,
    tier: Option<Res<'w, Tier>>,
    traced: Option<Res<'w, TracedLight>>,
}

impl Views<'_, '_> {
    fn compatible(&self) -> bool {
        // A layered view does not refresh the incremental device list
        // when its mask changes. Shadows can differ with multiple eyes.
        matches!(self.cameras.single(), Ok((false, false)))
            && self.directional.is_empty()
            && !self.spots.iter().any(|light| light.shadow_maps_enabled)
            && !self.points.iter().any(|light| light.shadow_maps_enabled)
            && self.tier.as_deref() != Some(&Tier::T4)
            && !self.traced.as_deref().is_some_and(|t| t.0)
    }
}

// Only visit pending archetypes when there is space. The converse
// filter also reclaims ownership on loss of required components.
type Suitable = (
    With<DeviceRange>,
    With<Mesh3d>,
    With<Aabb>,
    With<VisibilityRange>,
    Without<SkinnedMesh>,
    Without<MeshMorphWeights>,
);

type Lost = Or<(
    Without<DeviceRange>,
    Without<Mesh3d>,
    Without<Aabb>,
    Without<VisibilityRange>,
    With<SkinnedMesh>,
    With<MeshMorphWeights>,
    Without<StandardHandle>,
    Without<NoCpuCulling>,
)>;

type StandardHandle = MeshMaterial3d<StandardMaterial>;
type Pending = (Suitable, Without<NoCpuCulling>, Without<Delegated>);
type Active = (Suitable, With<NoCpuCulling>, With<Delegated>);

#[derive(SystemParam)]
struct Ranges<'w, 's> {
    owned: Query<'w, 's, Entity, With<Delegated>>,
    lost: Query<'w, 's, Entity, (With<Delegated>, Lost)>,
    pending: Query<'w, 's, (Entity, &'static StandardHandle), Pending>,
    active: Query<'w, 's, (Entity, Ref<'static, StandardHandle>), Active>,
    materials: Res<'w, Assets<StandardMaterial>>,
}

fn route(
    In(supported): In<bool>,
    mut commands: Commands,
    budget: Option<Res<DeviceRangeBudget>>,
    views: Views,
    ranges: Ranges,
) {
    let release = |commands: &mut Commands, entity| {
        commands.entity(entity).remove::<(NoCpuCulling, Delegated)>();
    };
    let Some(budget) = budget.filter(|_| supported && views.compatible()) else {
        for entity in &ranges.owned {
            release(&mut commands, entity);
        }
        return;
    };
    let accepts = |material: &StandardHandle| {
        ranges
            .materials
            .get(material.id())
            .is_some_and(|m| matches!(m.alpha_mode, AlphaMode::Opaque | AlphaMode::Mask(_)))
    };
    for entity in &ranges.lost {
        release(&mut commands, entity);
    }
    // A changed asset can change alpha mode without changing handles.
    let edited = ranges.materials.is_changed();
    let count = ranges.owned.iter().len();
    let mut excess = count.saturating_sub(budget.target).min(budget.changes);
    for (entity, material) in &ranges.active {
        if excess > 0 || ((edited || material.is_changed()) && !accepts(&material)) {
            release(&mut commands, entity);
            excess = excess.saturating_sub(1);
        }
    }
    // Reuse slots released above on the next update. An entity that
    // lost a requirement cannot be admitted again in the same pass.
    let take = budget.target.saturating_sub(count).min(budget.changes);
    if take == 0 {
        return;
    }
    let batch: Vec<_> = ranges
        .pending
        .iter()
        .filter(|(_, mat)| accepts(mat))
        .take(take)
        .map(|(entity, _)| (entity, (NoCpuCulling, Delegated)))
        .collect();
    if !batch.is_empty() {
        commands.try_insert_batch(batch);
    }
}

#[cfg(test)]
mod tests;
