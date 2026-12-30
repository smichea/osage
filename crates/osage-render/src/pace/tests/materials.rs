// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::ground::Ground;
use bevy::time::TimeUpdateStrategy;
use std::time::Duration;

/// Keep the clock still while the real asset queues run.
fn rig() -> App {
    let mut app = App::new();
    app.add_plugins((MinimalPlugins, AssetPlugin::default()))
        .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::ZERO))
        .init_asset::<Image>()
        .init_asset::<StandardMaterial>()
        .init_asset::<GroundMaterial>()
        .insert_resource(Pace { rung: 8, ..default() })
        .add_plugins(PacePlugin);
    app
}

fn image(app: &mut App) -> Handle<Image> {
    app.world_mut().resource_mut::<Assets<Image>>().add(Image::default())
}

fn material<'a>(app: &'a App, id: &Handle<StandardMaterial>) -> &'a StandardMaterial {
    app.world().resource::<Assets<StandardMaterial>>().get(id).unwrap()
}

#[test]
fn each_map_keeps_its_latest_value_through_recovery() {
    let mut app = rig();
    let [base, normal, roughness, occlusion, depth, new_normal, new_depth] = [(); 7].map(|_| image(&mut app));
    let id = app.world_mut().resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial {
        base_color_texture: Some(base.clone()),
        normal_map_texture: Some(normal),
        metallic_roughness_texture: Some(roughness.clone()),
        occlusion_texture: Some(occlusion.clone()),
        depth_map: Some(depth),
        ..default()
    });
    app.update();
    assert!(!Detail::present(material(&app, &id)));
    assert_eq!(material(&app, &id).base_color_texture.as_ref(), Some(&base));
    app.world_mut().resource_mut::<Assets<StandardMaterial>>().get_mut(&id).unwrap().normal_map_texture =
        Some(new_normal.clone());
    app.update();
    assert!(!Detail::present(material(&app, &id)));
    app.world_mut().resource_mut::<Assets<StandardMaterial>>().get_mut(&id).unwrap().depth_map =
        Some(new_depth.clone());
    app.world_mut().resource_mut::<Pace>().rung = 7;
    app.update();
    let restored = material(&app, &id);
    assert_eq!(restored.normal_map_texture.as_ref(), Some(&new_normal));
    assert_eq!(restored.metallic_roughness_texture.as_ref(), Some(&roughness));
    assert_eq!(restored.occlusion_texture.as_ref(), Some(&occlusion));
    assert_eq!(restored.depth_map.as_ref(), Some(&new_depth));
    assert_eq!(restored.base_color_texture.as_ref(), Some(&base));
}

#[test]
fn leaves_added_under_pressure_recover_their_normal_map_and_keep_transmission() {
    let mut app = rig();
    app.init_asset::<LeafMaterial>();
    app.update();
    let [base, normal] = [(); 2].map(|_| image(&mut app));
    let leaf = osage_props::Leaf::BROAD.material(StandardMaterial {
        normal_map_texture: Some(normal.clone()),
        base_color_texture: Some(base.clone()),
        ..default()
    });
    let transmission = format!("{:?}", leaf.extension);
    let id = app.world_mut().resource_mut::<Assets<LeafMaterial>>().add(leaf);
    for rung in [8, 8, 7, 8, 7] {
        app.world_mut().resource_mut::<Pace>().rung = rung;
        app.update();
        let leaf = app.world().resource::<Assets<LeafMaterial>>().get(&id).unwrap();
        assert_eq!(leaf.base.normal_map_texture.as_ref(), (rung == 7).then_some(&normal));
        assert_eq!(leaf.base.base_color_texture.as_ref(), Some(&base));
        assert_eq!(format!("{:?}", leaf.extension), transmission);
    }
}

#[test]
fn late_ground_keeps_its_colour_and_pattern_at_both_budgets() {
    let mut app = rig();
    app.update();
    let [normal, roughness, occlusion, depth, grain, cliff] = [(); 6].map(|_| image(&mut app));
    let extension = Ground { grain: Some(grain.clone()), rock_grain: Some(cliff.clone()), ..Ground::meadow() };
    let variation = extension.variation;
    let id = app.world_mut().resource_mut::<Assets<GroundMaterial>>().add(GroundMaterial {
        base: StandardMaterial {
            normal_map_texture: Some(normal.clone()),
            metallic_roughness_texture: Some(roughness.clone()),
            occlusion_texture: Some(occlusion.clone()),
            depth_map: Some(depth.clone()),
            ..default()
        },
        extension,
    });
    let mut cursor = app.world().resource::<Messages<AssetEvent<GroundMaterial>>>().get_cursor();
    let mut writes = 0;
    for rung in [8, 8, 8, 7, 8, 7, 7] {
        app.world_mut().resource_mut::<Pace>().rung = rung;
        app.update();
        let ground = app.world().resource::<Assets<GroundMaterial>>().get(&id).unwrap();
        assert_eq!(ground.base.normal_map_texture.as_ref(), (rung == 7).then_some(&normal));
        assert_eq!(ground.base.metallic_roughness_texture.as_ref(), (rung == 7).then_some(&roughness));
        assert_eq!(ground.base.occlusion_texture.as_ref(), (rung == 7).then_some(&occlusion));
        assert_eq!(ground.base.depth_map.as_ref(), (rung == 7).then_some(&depth));
        assert_eq!(ground.extension.grain.as_ref(), Some(&grain));
        assert_eq!(ground.extension.rock_grain.as_ref(), Some(&cliff));
        assert_eq!(ground.extension.variation, variation);
        let events = app.world().resource::<Messages<AssetEvent<GroundMaterial>>>();
        writes += cursor.read(events).filter(|e| e.is_modified(id.id())).count();
    }
    assert_eq!(writes, 4);
}

#[test]
fn only_the_material_that_loses_detail_is_modified_and_only_once() {
    let mut app = rig();
    let normal = image(&mut app);
    let mut assets = app.world_mut().resource_mut::<Assets<StandardMaterial>>();
    let plain = assets.add(StandardMaterial::default());
    let detailed = assets.add(StandardMaterial { normal_map_texture: Some(normal), ..default() });
    let mut changes = Vec::new();
    // At zero elapsed time the fixed schedule does not rotate Bevy's message buffers.
    let mut cursor = app.world().resource::<Messages<AssetEvent<StandardMaterial>>>().get_cursor();
    for _ in 0..6 {
        app.update();
        let events = app.world().resource::<Messages<AssetEvent<StandardMaterial>>>();
        for event in cursor.read(events) {
            if let AssetEvent::Modified { id } = event {
                changes.push(*id);
            }
        }
    }
    assert_eq!(changes, [detailed.id()]);
    assert!(!Detail::present(material(&app, &plain)));
}

#[test]
fn removing_and_reusing_an_id_in_one_update_releases_the_old_maps() {
    let mut app = rig();
    let old = image(&mut app);
    let old_id = old.id();
    let new = image(&mut app);
    let id = app
        .world_mut()
        .resource_mut::<Assets<StandardMaterial>>()
        .add(StandardMaterial { occlusion_texture: Some(old), ..default() });
    app.update();
    // The pending modification, removal and recreation arrive together.
    let mut assets = app.world_mut().resource_mut::<Assets<StandardMaterial>>();
    assets.remove(&id);
    assets.insert(id.id(), StandardMaterial { normal_map_texture: Some(new.clone()), ..default() }).unwrap();
    for _ in 0..3 {
        app.update();
        assert!(!Detail::present(material(&app, &id)));
    }
    assert!(!app.world().resource::<Assets<Image>>().contains(old_id));
    app.world_mut().resource_mut::<Pace>().rung = 7;
    app.update();
    assert_eq!(material(&app, &id).normal_map_texture.as_ref(), Some(&new));
    assert!(material(&app, &id).occlusion_texture.is_none());
}

#[test]
fn a_material_recreated_on_recovery_inherits_no_detail() {
    let mut app = rig();
    let old = image(&mut app);
    let id = app
        .world_mut()
        .resource_mut::<Assets<StandardMaterial>>()
        .add(StandardMaterial { depth_map: Some(old), ..default() });
    app.update();
    let mut assets = app.world_mut().resource_mut::<Assets<StandardMaterial>>();
    assets.remove(&id);
    assets.insert(id.id(), StandardMaterial::default()).unwrap();
    app.world_mut().resource_mut::<Pace>().rung = 7;
    app.update();
    assert!(!Detail::present(material(&app, &id)));
}
