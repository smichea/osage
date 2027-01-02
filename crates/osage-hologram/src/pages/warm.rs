// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Prepare a page pipeline after its first usable index, without
//! requesting its views or substituting for any scene geometry.

use super::{Index, page_material, source};
use crate::{HologramMaterial, stack};
use bevy::{camera::visibility::NoFrustumCulling, light::NotShadowCaster, mesh::Indices, prelude::*};
use osage_hologram_stream::Block;

#[derive(Component)]
pub(super) struct Primer(u8);

#[derive(Default)]
pub(super) struct Pipelines {
    issued: bool,
}

impl Pipelines {
    /// The material class is shared across all plots. The real draw
    /// remains responsible for any later view specialization.
    pub fn prepare(
        &mut self,
        mut parent: EntityCommands,
        index: &Index,
        allowance: usize,
        images: &mut Assets<Image>,
        meshes: &mut Assets<Mesh>,
        materials: &mut Assets<HologramMaterial>,
    ) {
        if self.issued || allowance == 0 {
            return;
        }
        if let Some(pack) = &index.packed {
            let Ok(page) = index.page(Block { row: 0, column: 0 }) else { return };
            if source::preflight(pack, &page, allowance).is_err() {
                return;
            }
        }
        let pixel = Image::transparent();
        let Some(array) = stack([&pixel, &pixel].into_iter()) else { return };
        let sample = images.add(array);
        let hologram = index.frame.hologram("");
        let material = page_material(&hologram, (sample.clone(), sample.clone(), sample));

        // Same vertex layout as stand_in. The sole triangle has zero
        // area at every camera pose. No Stand, so never an acknowledgement.
        let mesh = Mesh::from(Cuboid::default()).with_inserted_indices(Indices::U32(vec![0; 3]));
        parent.with_children(|children| {
            children.spawn((
                Primer(90),
                NoFrustumCulling,
                NotShadowCaster,
                Mesh3d(meshes.add(mesh)),
                MeshMaterial3d(materials.add(material)),
            ));
        });
        self.issued = true;
        debug!("preparing directional page pipeline");
    }
}

pub(super) fn retire(mut commands: Commands, mut probes: Query<(Entity, &mut Primer)>) {
    for (entity, mut probe) in &mut probes {
        probe.0 = probe.0.saturating_sub(1);
        if probe.0 == 0 {
            commands.entity(entity).try_despawn();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::ecs::system::RunSystemOnce;

    #[test]
    fn one_invisible_trial_without_coverage_or_shadow() {
        let mut world = World::new();
        let parent = world.spawn_empty().id();
        let mut materials = Assets::default();
        let mut meshes = Assets::default();
        let mut images = Assets::default();
        let mut paths = Pipelines::default();
        let index = Index::new(super::super::tests::fixture(), None).unwrap();
        for (allowance, count) in [(0, 0), (1 << 20, 1), (1 << 20, 1)] {
            paths.prepare(world.commands().entity(parent), &index, allowance, &mut images, &mut meshes, &mut materials);
            world.flush();
            assert_eq!(images.len(), count);
            assert_eq!(meshes.len(), count);
            assert_eq!(materials.len(), count);
        }
        let ids = world.get::<Children>(parent).unwrap().iter().collect::<Vec<_>>();
        assert_eq!(ids.len(), 1);
        for &id in &ids {
            let mesh = meshes.get(&world.get::<Mesh3d>(id).unwrap().0).unwrap();
            assert_eq!(mesh.indices().unwrap().iter().collect::<Vec<_>>(), [0, 0, 0]);
            assert!(world.get::<NotShadowCaster>(id).is_some());
            let handle = &world.get::<MeshMaterial3d<HologramMaterial>>(id).unwrap().0;
            assert!(crate::ViewKey::from(&materials.get(handle).unwrap().extension).page_depth);
            assert!(world.get::<crate::wood_phase::Stand>(id).is_none());
        }
        for _ in 0..90 {
            world.run_system_once(retire).unwrap();
        }
        assert!(ids.iter().all(|&id| world.get_entity(id).is_err()));
    }
}
