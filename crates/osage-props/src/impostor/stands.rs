// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Keep tree silhouettes in the shadow map during a colour handoff.

use std::{any::TypeId, collections::HashMap};

use super::silhouette::{CastOnly, Silhouettes};
use super::*;
use bevy::camera::visibility::VisibilityClass;

/// Optional replacements for individual placements. Attach before planting.
/// `replacements` is empty or parallel to `places`.
#[derive(Component, Default)]
pub struct WoodsCoverage {
    pub replacements: Vec<Option<Entity>>,
    /// Whether the cards cast shadows, replaced or not.
    pub shadows: bool,
}

/// A signal from the renderer on a replacement parent with live children.
/// Withdraw it if the replacement cannot draw. Never set it on discovery.
#[derive(Component)]
pub struct WoodReady(pub Entity);

#[derive(Component)]
pub(crate) struct CoveredBy(Entity);

/// Camera culling fills the list for each visibility class. The sun
/// tests bounds, inherited visibility and caster exclusion independently.
/// Leave other classes and the light's layer mask intact.
pub(crate) fn cover(
    ready: Query<(&WoodReady, &InheritedVisibility)>,
    children: Query<(&ChildOf, &InheritedVisibility)>,
    mut cards: Query<(&CoveredBy, &mut VisibilityClass)>,
    mut strips: Query<&mut VisibilityClass, (With<CastOnly>, Without<CoveredBy>)>,
) {
    let mesh = TypeId::of::<Mesh3d>();
    for mut class in &mut strips {
        if class.0.contains(&mesh) {
            class.0.retain(|kind| *kind != mesh);
        }
    }
    for (&CoveredBy(replacement), mut class) in &mut cards {
        let retire = ready.get(replacement).is_ok_and(|(draw, visible)| {
            visible.get()
                && children.get(draw.0).is_ok_and(|(parent, shown)| parent.parent() == replacement && shown.get())
        });
        // Write only on a change.
        if retire == class.0.contains(&mesh) {
            if retire {
                class.0.retain(|kind| *kind != mesh);
            } else {
                class.0.push(mesh);
            }
        }
    }
}

type Parts = (Vec<usize>, Vec<(Entity, Vec<usize>)>);

/// Unassociated places, and each replacement's, as original indices.
fn partition(count: usize, replacements: &[Option<Entity>]) -> Option<Parts> {
    if !replacements.is_empty() && replacements.len() != count {
        return None;
    }
    let (mut free, mut covered) = (Vec::new(), Vec::<(Entity, Vec<usize>)>::new());
    let mut slots = HashMap::new();
    for i in 0..count {
        match replacements.get(i).copied().flatten() {
            None => free.push(i),
            Some(entity) => {
                let slot = *slots.entry(entity).or_insert_with(|| {
                    covered.push((entity, Vec::new()));
                    covered.len() - 1
                });
                covered[slot].1.push(i);
            }
        }
    }
    Some((free, covered))
}

#[allow(clippy::too_many_arguments)]
pub(super) fn attach_covered(
    mut root: EntityCommands,
    meshes: &mut Assets<Mesh>,
    material: Handle<StandardMaterial>,
    places: &[Transform],
    views: &[Vec<View>],
    variants: Option<&WoodsVariants>,
    batches: Option<SpatialBatches>,
    coverage: &WoodsCoverage,
    supported: bool,
    silhouettes: Option<&Silhouettes>,
) {
    let Some((free, covered)) = partition(places.len(), &coverage.replacements).filter(|_| supported) else {
        warn!("woods coverage declined: the cards stay");
        return attach(root, meshes, material, places, views, variants, batches);
    };
    root.insert(Planted).insert_if_new((Transform::IDENTITY, Visibility::Inherited));
    root.with_children(|parent| {
        let sets = std::iter::once((None, free)).chain(covered.into_iter().map(|(e, ids)| (Some(e), ids)));
        for (replacement, places_in_set) in sets.filter(|(_, ids)| !ids.is_empty()) {
            let groups = match batches.filter(|b| b.limit(places_in_set.len()) > 1) {
                Some(budget) => {
                    let anchors: Vec<_> = places_in_set.iter().map(|&i| places[i].translation).collect();
                    budget
                        .groups(&anchors)
                        .into_iter()
                        .map(|g| g.into_iter().map(|j| places_in_set[j]).collect())
                        .collect()
                }
                None => vec![places_in_set],
            };
            for ids in groups {
                let mesh = meshes.add(cards(places, views, variants, Some(&ids)));
                let mut child = parent.spawn((Mesh3d(mesh), MeshMaterial3d(material.clone())));
                if let Some(entity) = replacement {
                    child.insert(CoveredBy(entity));
                }
                if !coverage.shadows || silhouettes.is_some() {
                    child.insert(NotShadowCaster);
                }
                if let Some(cast) = silhouettes.filter(|_| coverage.shadows) {
                    let shape = meshes.add(cast.mesh(places, views, variants, &ids));
                    parent.spawn((Mesh3d(shape), MeshMaterial3d(cast.material.clone()), CastOnly));
                }
            }
        }
    });
}

#[cfg(test)]
mod coverage_tests {
    use bevy::ecs::system::RunSystemOnce;

    use super::*;

    fn views() -> Vec<Vec<View>> {
        (0..3)
            .map(|row| {
                let view = View { pixels: Vec::new(), right: 0.0, foot: row as f32, size: 2.0 };
                vec![view; VIEWS]
            })
            .collect()
    }

    #[test]
    fn partition_keeps_original_indices() {
        let mut world = World::new();
        let (a, b) = (world.spawn_empty().id(), world.spawn_empty().id());
        let parts = partition(5, &[Some(a), None, Some(b), Some(a), None]);
        assert_eq!(parts, Some((vec![1, 4], vec![(a, vec![0, 3]), (b, vec![2])])));
        assert_eq!(partition(2, &[]), Some((vec![0, 1], vec![])));
        assert_eq!(partition(2, &[Some(a)]), None);
    }

    #[test]
    fn groups_keep_variants_material_and_shadow_choice() {
        for shadows in [false, true] {
            for batches in [None, Some(SpatialBatches { target_size: 1, max_groups: 2 })] {
                let mut world = World::new();
                let mut meshes = Assets::<Mesh>::default();
                let (a, b) = (world.spawn_empty().id(), world.spawn_empty().id());
                let places: Vec<_> = (0..6).map(|i| Transform::from_xyz(i as f32 * 10.0, 0.0, 0.0)).collect();
                let coverage =
                    WoodsCoverage { replacements: vec![Some(a), None, Some(b), Some(a), None, Some(b)], shadows };
                let variants = WoodsVariants(vec![2, 0, 1, 0, 2, 1]);
                let views = views();
                let material = Handle::<StandardMaterial>::default();
                let root = world.spawn_empty().id();
                attach_covered(
                    world.commands().entity(root),
                    &mut meshes,
                    material.clone(),
                    &places,
                    &views,
                    Some(&variants),
                    batches,
                    &coverage,
                    true,
                    None,
                );
                world.flush();
                let children: Vec<Entity> = world.get::<Children>(root).unwrap().iter().collect();
                assert_eq!(children.len(), if batches.is_some() { 6 } else { 3 });
                for &child in &children {
                    assert_eq!(world.get::<NotShadowCaster>(child).is_some(), !shadows);
                    let used = world.get::<MeshMaterial3d<StandardMaterial>>(child).unwrap();
                    assert_eq!(used.id(), material.id());
                }
                if batches.is_some() {
                    continue;
                }
                let all = cards(&places, &views, Some(&variants), None);
                let expected = [(None, vec![1, 4]), (Some(a), vec![0, 3]), (Some(b), vec![2, 5])];
                for (&child, (owner, ids)) in children.iter().zip(expected) {
                    assert_eq!(world.get::<CoveredBy>(child).map(|c| c.0), owner);
                    let mesh = meshes.get(&world.get::<Mesh3d>(child).unwrap().0).unwrap();
                    for attribute in [Mesh::ATTRIBUTE_POSITION, Mesh::ATTRIBUTE_UV_0] {
                        let whole = all.attribute(attribute).unwrap().get_bytes();
                        let stride = whole.len() / places.len();
                        let want: Vec<u8> =
                            ids.iter().flat_map(|&i| whole[i * stride..(i + 1) * stride].to_vec()).collect();
                        assert_eq!(mesh.attribute(attribute).unwrap().get_bytes(), want.as_slice());
                    }
                }
            }
        }
    }

    #[test]
    fn unsupported_input_keeps_the_old_cards() {
        for (replacements, supported) in [(vec![None, None], true), (vec![], false)] {
            let mut world = World::new();
            let mut meshes = Assets::<Mesh>::default();
            let root = world.spawn_empty().id();
            let coverage = WoodsCoverage { replacements, shadows: true };
            attach_covered(
                world.commands().entity(root),
                &mut meshes,
                Handle::default(),
                &[Transform::IDENTITY],
                &views(),
                None,
                None,
                &coverage,
                supported,
                None,
            );
            world.flush();
            assert!(world.get::<Mesh3d>(root).is_some());
            assert!(world.get::<NotShadowCaster>(root).is_some());
            assert!(world.get::<Children>(root).is_none());
        }
    }

    #[test]
    fn readiness_retires_and_withdrawal_restores() {
        let mut world = World::new();
        let replacement = world.spawn(InheritedVisibility::VISIBLE).id();
        let card = world.spawn((Mesh3d::default(), CoveredBy(replacement))).id();
        let mut class = VisibilityClass::default();
        class.0.push(TypeId::of::<Mesh3d>());
        world.entity_mut(card).insert(class);
        let drawn = |world: &mut World| {
            world.run_system_once(cover).unwrap();
            assert!(world.get::<NotShadowCaster>(card).is_none());
            world.get::<VisibilityClass>(card).unwrap().0.contains(&TypeId::of::<Mesh3d>())
        };
        assert!(drawn(&mut world));
        let child = world.spawn(InheritedVisibility::VISIBLE).id();
        world.entity_mut(replacement).insert(WoodReady(child));
        assert!(drawn(&mut world), "no child yet");
        world.spawn((ChildOf(replacement), InheritedVisibility::VISIBLE));
        assert!(drawn(&mut world), "unrelated child");
        world.entity_mut(child).insert(ChildOf(replacement));
        assert!(!drawn(&mut world));
        world.entity_mut(child).insert(InheritedVisibility::HIDDEN);
        assert!(drawn(&mut world));
        world.entity_mut(child).insert(InheritedVisibility::VISIBLE);
        assert!(!drawn(&mut world));
        world.entity_mut(replacement).insert(InheritedVisibility::HIDDEN);
        assert!(drawn(&mut world));
        world.entity_mut(replacement).insert(InheritedVisibility::VISIBLE);
        assert!(!drawn(&mut world));
        world.entity_mut(replacement).remove::<WoodReady>();
        assert!(drawn(&mut world));
        world.entity_mut(replacement).insert(WoodReady(child));
        assert!(!drawn(&mut world));
        world.despawn(replacement);
        assert!(drawn(&mut world));
    }
}
