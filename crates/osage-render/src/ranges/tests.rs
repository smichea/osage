// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

#[derive(Resource)]
struct Capable(bool);

fn scene(target: usize, changes: usize) -> (App, Entity, Handle<StandardMaterial>) {
    let mut app = App::new();
    app.insert_resource(Capable(true))
        .insert_resource(DeviceRangeBudget { target, changes })
        .init_resource::<Assets<StandardMaterial>>()
        .add_systems(Update, (|capable: Res<Capable>| capable.0).pipe(route));
    let eye = app.world_mut().spawn(Camera3d::default()).id();
    let mat = app.world_mut().resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial::default());
    (app, eye, mat)
}

fn place(app: &mut App, mat: &Handle<StandardMaterial>) -> Entity {
    app.world_mut()
        .spawn((
            DeviceRange,
            Mesh3d::default(),
            VisibilityRange::abrupt(3., 12.),
            MeshMaterial3d(mat.clone()),
            Aabb::from_min_max(-Vec3::ONE, Vec3::ONE),
        ))
        .id()
}

fn step(app: &mut App, expected: usize) {
    app.update();
    let world = app.world_mut();
    let mut delegated = world.query_filtered::<Has<NoCpuCulling>, With<Delegated>>();
    assert_eq!(delegated.iter(world).len(), expected);
    assert!(delegated.iter(world).all(|flag| flag));
}

#[test]
fn voluntary_changes_obey_both_bounds_and_can_pause() {
    let (mut app, _, mat) = scene(5, 2);
    for _ in 0..9 {
        place(&mut app, &mat);
    }
    for n in [2, 4, 5, 5] {
        step(&mut app, n);
    }
    app.insert_resource(DeviceRangeBudget { target: 0, changes: 0 });
    step(&mut app, 5);
    app.insert_resource(DeviceRangeBudget { target: 0, changes: 2 });
    for n in [3, 1, 0, 0] {
        step(&mut app, n);
    }
    app.insert_resource(DeviceRangeBudget { target: usize::MAX, changes: usize::MAX });
    step(&mut app, 9);
    app.world_mut().remove_resource::<DeviceRangeBudget>();
    step(&mut app, 0);
}

#[test]
fn incompatible_views_reclaim_every_mesh_in_the_same_update() {
    let (mut app, eye, mat) = scene(6, 6);
    for _ in 0..6 {
        place(&mut app, &mat);
    }
    let foreign = place(&mut app, &mat);
    app.world_mut().entity_mut(foreign).insert(NoCpuCulling);
    step(&mut app, 6);
    app.insert_resource(DeviceRangeBudget { target: 6, changes: 1 });
    let other = app.world_mut().spawn(Camera3d::default()).id();
    step(&mut app, 0);
    app.world_mut().despawn(other);
    step(&mut app, 1);
    app.world_mut().entity_mut(eye).insert(NoIndirectDrawing);
    step(&mut app, 0);
    app.world_mut().entity_mut(eye).remove::<NoIndirectDrawing>().insert(RenderLayers::layer(0));
    step(&mut app, 0);
    app.world_mut().entity_mut(eye).remove::<RenderLayers>();
    step(&mut app, 1);
    app.insert_resource(TracedLight(true));
    step(&mut app, 0);
    app.insert_resource(TracedLight(false)).insert_resource(Tier::T4);
    step(&mut app, 0);
    app.insert_resource(Tier::T2);
    step(&mut app, 1);
    app.insert_resource(Capable(false));
    step(&mut app, 0);
    app.insert_resource(Capable(true));
    step(&mut app, 1);
    app.world_mut().despawn(eye);
    step(&mut app, 0);
    assert!(app.world().get::<NoCpuCulling>(foreign).is_some());
}

#[test]
fn directional_shadows_can_stay_but_local_maps_and_layered_suns_cannot() {
    let (mut app, _, mat) = scene(1, 1);
    place(&mut app, &mat);
    let sun = app.world_mut().spawn(DirectionalLight { shadow_maps_enabled: true, ..default() }).id();
    step(&mut app, 1);
    app.world_mut().entity_mut(sun).insert(RenderLayers::layer(1));
    step(&mut app, 0);
    app.world_mut().despawn(sun);
    let light = app.world_mut().spawn(PointLight { shadow_maps_enabled: false, ..default() }).id();
    step(&mut app, 1);
    app.world_mut().get_mut::<PointLight>(light).unwrap().shadow_maps_enabled = true;
    step(&mut app, 0);
    app.world_mut().despawn(light);
    let spot = app.world_mut().spawn(SpotLight { shadow_maps_enabled: true, ..default() }).id();
    step(&mut app, 0);
    app.world_mut().despawn(spot);
    step(&mut app, 1);
}

#[test]
fn material_replacement_and_in_place_edits_revoke_even_with_no_admissions() {
    let (mut app, _, mat) = scene(2, 2);
    let glass = app
        .world_mut()
        .resource_mut::<Assets<StandardMaterial>>()
        .add(StandardMaterial { alpha_mode: AlphaMode::Blend, ..default() });
    let a = place(&mut app, &mat);
    place(&mut app, &mat);
    place(&mut app, &glass);
    step(&mut app, 2);
    app.insert_resource(DeviceRangeBudget { target: 2, changes: 0 });
    app.world_mut().entity_mut(a).insert(MeshMaterial3d(glass));
    step(&mut app, 1);
    app.world_mut().resource_mut::<Assets<StandardMaterial>>().get_mut(&mat).unwrap().alpha_mode = AlphaMode::Blend;
    step(&mut app, 0);
    app.world_mut().resource_mut::<Assets<StandardMaterial>>().get_mut(&mat).unwrap().alpha_mode = AlphaMode::Mask(0.5);
    app.insert_resource(DeviceRangeBudget { target: 2, changes: 2 });
    step(&mut app, 1);
    app.world_mut().resource_mut::<Assets<StandardMaterial>>().remove(mat.id());
    step(&mut app, 0);
}

#[test]
fn losing_a_requirement_releases_only_the_plugins_components() {
    let (mut app, _, mat) = scene(8, 8);
    let [a, b, c, d, e, f, g, h] = std::array::from_fn(|_| place(&mut app, &mat));
    step(&mut app, 8);
    app.world_mut().entity_mut(a).remove::<DeviceRange>();
    app.world_mut().entity_mut(b).remove::<VisibilityRange>();
    app.world_mut().entity_mut(c).remove::<Mesh3d>();
    app.world_mut().entity_mut(d).remove::<Aabb>();
    app.world_mut().entity_mut(e).remove::<MeshMaterial3d<StandardMaterial>>();
    app.world_mut().entity_mut(f).insert(SkinnedMesh { inverse_bindposes: default(), joints: Vec::new() });
    app.world_mut().entity_mut(g).insert(MeshMorphWeights::Value { weights: vec![0.5] });
    app.world_mut().despawn(h);
    step(&mut app, 0);
    for entity in [a, b, c, d, e, f, g] {
        assert!(app.world().get::<NoCpuCulling>(entity).is_none());
    }
    assert!(app.world().get::<VisibilityRange>(a) == Some(&VisibilityRange::abrupt(3., 12.)));
    assert_eq!(app.world().get::<MeshMaterial3d<StandardMaterial>>(b).unwrap().id(), mat.id());
    step(&mut app, 0);
}

#[test]
fn absent_renderer_does_not_claim_meshes() {
    let mut app = App::new();
    app.add_plugins(DeviceRangePlugin).insert_resource(DeviceRangeBudget { target: 1, changes: 1 });
    let mesh = place(&mut app, &Handle::default());
    app.finish();
    app.cleanup();
    step(&mut app, 0);
    assert!(app.world().get::<NoCpuCulling>(mesh).is_none());
}
