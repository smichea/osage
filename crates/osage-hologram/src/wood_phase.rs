// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Match a prepared main-view item to its exact plot and material.
//! A phase acknowledgement is stronger than file or CPU readiness.
//! Presentation and actual pixel coverage require separate probes.

use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};

use bevy::{
    camera::visibility::VisibilitySystems,
    core_pipeline::core_3d::Transparent3d,
    prelude::*,
    render::{
        Extract, ExtractSchedule, Render, RenderApp, RenderSystems, render_phase::ViewSortedRenderPhases,
        render_resource::PipelineCache,
    },
};
use osage_props::WoodReady;

use crate::{HologramMaterial, pages::Paged};

/// Only pages selected for this particular camera can retire cards.
#[derive(Component)]
pub(super) struct Stand(pub Entity);

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
struct Target {
    parent: Entity,
    child: Entity,
    camera: Entity,
    material: AssetId<HologramMaterial>,
}

type Snapshot = HashSet<Target>;
type Stands<'a> = (Entity, &'a ChildOf, &'a Stand, &'a MeshMaterial3d<HologramMaterial>);

fn target((child, link, stand, material): Stands) -> Target {
    Target { parent: link.parent(), child, camera: stand.0, material: material.id() }
}

/// Keep the last completed observation. The pipelined renderer need not
/// finish a new view between two main-world updates. A completed empty
/// view still explicitly revokes coverage.
#[derive(Resource, Clone, Default)]
struct Mailbox(Arc<Mutex<Snapshot>>);

impl Mailbox {
    fn replace(&self, next: Snapshot) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = next;
    }

    fn latest(&self) -> Snapshot {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }
}

#[derive(Resource, Default)]
struct Pending(HashMap<Entity, Target>);

pub(super) fn install(app: &mut App) {
    let mailbox = Mailbox::default();
    app.insert_resource(mailbox.clone())
        .add_systems(PostUpdate, publish.before(VisibilitySystems::VisibilityPropagate));
    if let Some(render) = app.get_sub_app_mut(RenderApp) {
        render
            .insert_resource(mailbox)
            .init_resource::<Pending>()
            .add_systems(ExtractSchedule, extract_stands)
            .add_systems(Render, acknowledge.in_set(RenderSystems::Cleanup).after(RenderSystems::Render));
    }
}

fn extract_stands(stands: Extract<Query<Stands>>, mut pending: ResMut<Pending>) {
    pending.0.clear();
    pending.0.extend(stands.iter().map(target).map(|item| (item.child, item)));
}

fn prepared(item: &Target, camera: Entity, nonempty: bool, compiled: bool) -> bool {
    camera == item.camera && nonempty && compiled && item.material != AssetId::default()
}

fn acknowledge(
    pending: Res<Pending>,
    phases: Option<Res<ViewSortedRenderPhases<Transparent3d>>>,
    cache: Option<Res<PipelineCache>>,
    mailbox: Res<Mailbox>,
) {
    let mut accepted = Snapshot::new();
    if !pending.0.is_empty()
        && let (Some(phases), Some(cache)) = (phases, cache)
    {
        for (view, phase) in &phases.0 {
            for item in phase.items.values() {
                if let Some(candidate) = pending.0.get(&item.entity.1.id())
                    && prepared(
                        candidate,
                        view.main_entity.id(),
                        !item.batch_range.is_empty(),
                        cache.get_render_pipeline(item.pipeline).is_some(),
                    )
                {
                    accepted.insert(*candidate);
                }
            }
        }
    }
    mailbox.replace(accepted);
}

// Check the snapshot again in the current main world. On an eviction,
// replacement, camera cut or missing observation the cards stay drawable.
fn publish(
    mut commands: Commands,
    mailbox: Res<Mailbox>,
    stands: Query<Stands>,
    plots: Query<(Entity, &Paged, Option<&WoodReady>)>,
) {
    let accepted = mailbox.latest();
    for (entity, plot, was_ready) in &plots {
        let ready = plot
            .child()
            .and_then(|child| stands.get(child).ok())
            .map(target)
            .filter(|now| now.parent == entity && accepted.contains(now))
            .map(|now| now.child);
        if ready != was_ready.map(|r| r.0) {
            debug!(plot = plot.name(), ready = ready.is_some(), "hologram coverage changed");
            if let Some(child) = ready {
                commands.entity(entity).insert(WoodReady(child));
            } else {
                commands.entity(entity).remove::<WoodReady>();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_camera_and_nonempty_prepared_draws_can_retire_cards() {
        let mut world = World::new();
        let mut materials = Assets::<HologramMaterial>::default();
        let item = Target {
            parent: world.spawn_empty().id(),
            child: world.spawn_empty().id(),
            camera: world.spawn_empty().id(),
            material: materials.add(HologramMaterial::default()).id(),
        };
        assert!(prepared(&item, item.camera, true, true));
        assert!(!prepared(&item, item.parent, true, true));
        assert!(!prepared(&item, item.camera, true, false));
        assert!(!prepared(&item, item.camera, false, true));
        let empty = Target { material: AssetId::default(), ..item };
        assert!(!prepared(&empty, item.camera, true, true));
        let mailbox = Mailbox::default();
        mailbox.replace(HashSet::from([item]));
        let received = mailbox.latest();
        assert!(received.contains(&item));
        assert!(!received.contains(&empty));
        assert!(!received.contains(&Target { child: world.spawn_empty().id(), ..item }));
        assert!(!received.contains(&Target { parent: world.spawn_empty().id(), ..item }));
        assert_eq!(mailbox.latest(), received);
        mailbox.replace(Snapshot::new());
        assert!(mailbox.latest().is_empty());
    }
}
