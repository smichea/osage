// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{LeftOut, Look, Technique, Tier};

/// Change the budget in Last just where the governor would decide.
/// The real clock stays at zero to leave these scripted decisions alone.
#[derive(Resource, Default)]
struct Budget(usize);

fn light_app(without: Vec<Technique>) -> App {
    let mut app = App::new();
    let automatic = !without.contains(&Technique::SkyLight);
    app.insert_resource(Tier::T3)
        .insert_resource(LeftOut(without))
        .init_resource::<Budget>()
        .init_resource::<Look>()
        .init_resource::<Time<Real>>()
        .init_resource::<Assets<Image>>()
        .init_resource::<Assets<StandardMaterial>>()
        .add_message::<AssetEvent<StandardMaterial>>()
        .add_plugins(PacePlugin)
        .add_systems(
            Last,
            (|budget: Res<Budget>, mut pace: ResMut<Pace>| pace.rung = budget.0).after(govern).before(effects),
        );
    if automatic {
        app.add_plugins(sky_light::SkyLightPlugin);
    }
    app
}

fn step(app: &mut App, rung: usize) {
    app.world_mut().resource_mut::<Budget>().0 = rung;
    app.update();
}

/// The outputs of panorama preparation, with distinct image handles.
fn photograph(app: &mut App, scale: f32) {
    let mut images = app.world_mut().resource_mut::<Assets<Image>>();
    let skybox = images.add(Image::default());
    let light = (images.add(Image::default()), images.add(Image::default()));
    app.insert_resource(Prepared {
        skybox,
        light,
        scale,
        to_sun: Vec3::Y,
        sun_lux: 0.0,
        sun_colour: Color::WHITE,
        ambient: GlobalAmbientLight { brightness: scale, ..default() },
        haze: Color::BLACK,
    });
}

fn check_photo(app: &App, cameras: &[Entity], reduced: bool) {
    let world = app.world();
    let sky = world.resource::<Prepared>();
    let ambient = world.resource::<GlobalAmbientLight>();
    for &camera in cameras {
        let map = world.get::<EnvironmentMapLight>(camera);
        if reduced {
            assert!(map.is_none());
            assert_eq!(ambient.brightness, sky.ambient.brightness);
        } else {
            let map = map.unwrap();
            assert_eq!(map.diffuse_map, sky.light.0);
            assert_eq!(map.specular_map, sky.light.1);
            assert_eq!(map.intensity, sky.scale);
            assert_eq!(ambient.brightness, GlobalAmbientLight::NONE.brightness);
        }
    }
}

#[test]
fn a_changed_photograph_lights_existing_and_late_cameras_through_recovery() {
    let mut app = light_app(vec![]);
    let first = app.world_mut().spawn(OsageCamera).id();
    photograph(&mut app, 1_000.0);
    step(&mut app, 0);
    check_photo(&app, &[first], false);
    step(&mut app, 6);
    check_photo(&app, &[first], true);
    photograph(&mut app, 2_000.0);
    let late = app.world_mut().spawn(OsageCamera).id();
    for rung in [6, 6, 5] {
        step(&mut app, rung);
        check_photo(&app, &[first, late], true);
    }
    // The new light is first applied in Update after the decision.
    step(&mut app, 5);
    check_photo(&app, &[first, late], false);
    let tick = app.world().entity(first).get_ref::<EnvironmentMapLight>().unwrap().last_changed();
    step(&mut app, 5);
    assert_eq!(app.world().entity(first).get_ref::<EnvironmentMapLight>().unwrap().last_changed(), tick);
}

#[test]
fn the_clear_sky_rebuilds_once_for_changes_while_suspended() {
    let mut app = light_app(vec![Technique::Sky]);
    app.world_mut().spawn((Sun, GlobalTransform::IDENTITY));
    let camera = app.world_mut().spawn(OsageCamera).id();
    let map = |app: &App| app.world().get::<EnvironmentMapLight>(camera).unwrap().diffuse_map.id();
    let images = |app: &App| app.world().resource::<Assets<Image>>().len();
    step(&mut app, 0);
    let first = map(&app);
    assert_eq!(images(&app), 2);
    for rung in [6, 6, 5, 5] {
        step(&mut app, rung);
    }
    assert_eq!(map(&app), first);
    assert_eq!(images(&app), 2);
    step(&mut app, 6);
    app.world_mut().resource_mut::<Look>().ground = Color::WHITE;
    for rung in [6, 6, 5] {
        step(&mut app, rung);
        assert_eq!(images(&app), 2);
    }
    step(&mut app, 5);
    assert_ne!(map(&app), first);
    step(&mut app, 5);
    assert_eq!(images(&app), 4);
}

#[test]
fn a_photographed_sky_at_t2_keeps_its_new_constant_light() {
    let mut app = light_app(vec![Technique::SkyLight]);
    app.insert_resource(Tier::T2);
    // T1 and T2 already use the photograph's ambient before a map is traded.
    photograph(&mut app, 1_000.0);
    app.insert_resource(app.world().resource::<Prepared>().ambient.clone());
    let camera = app.world_mut().spawn((OsageCamera, EnvironmentMapLight::default())).id();
    step(&mut app, 6);
    photograph(&mut app, 2_000.0);
    app.insert_resource(app.world().resource::<Prepared>().ambient.clone());
    for rung in [6, 5, 5] {
        step(&mut app, rung);
        assert_eq!(app.world().resource::<GlobalAmbientLight>().brightness, 2_000.0);
    }
    assert!(app.world().entity(camera).contains::<EnvironmentMapLight>());
}

#[test]
fn the_atmosphere_producer_survives_without_its_old_generated_map() {
    let mut app = light_app(vec![]);
    let camera = app.world_mut().spawn(OsageCamera).id();
    step(&mut app, 0);
    assert!(app.world().entity(camera).contains::<AtmosphereEnvironmentMapLight>());
    app.world_mut().entity_mut(camera).insert(EnvironmentMapLight::default());
    step(&mut app, 6);
    assert!(!app.world().entity(camera).contains::<EnvironmentMapLight>());
    assert!(!app.world().entity(camera).contains::<AtmosphereEnvironmentMapLight>());
    step(&mut app, 5);
    step(&mut app, 5);
    // No render app here, so there is no producer of a fresh map.
    assert!(app.world().entity(camera).contains::<AtmosphereEnvironmentMapLight>());
    assert!(!app.world().entity(camera).contains::<EnvironmentMapLight>());
}

#[test]
fn a_camera_light_replaced_during_a_cut_neither_doubles_nor_reverts() {
    let mut app = light_app(vec![Technique::SkyLight]);
    let source = |intensity| EnvironmentMapLight { intensity, ..default() };
    app.insert_resource(GlobalAmbientLight { brightness: 25.0, ..default() });
    let id = app.world_mut().spawn((OsageCamera, source(100.0))).id();
    step(&mut app, 6);
    app.world_mut().entity_mut(id).insert(source(200.0));
    step(&mut app, 6);
    assert!(!app.world().entity(id).contains::<EnvironmentMapLight>());
    assert_eq!(app.world().resource::<GlobalAmbientLight>().brightness, sky_light::CLEAR_SKY);
    step(&mut app, 5);
    step(&mut app, 5);
    assert_eq!(app.world().get::<EnvironmentMapLight>(id).unwrap().intensity, 200.0);
    assert_eq!(app.world().resource::<GlobalAmbientLight>().brightness, 25.0);
}

fn sun_app() -> App {
    let mut app = App::new();
    app.insert_resource(crate::Tier::T3)
        .insert_resource(Pace { rung: 7, ..default() })
        .init_resource::<Assets<bevy::light::atmosphere::ScatteringMedium>>()
        .add_plugins(sky::SkyPlugin)
        .add_systems(Last, atmosphere.pipe(sunlight));
    app.world_mut().spawn(OsageCamera);
    app
}

#[test]
fn a_replacement_sun_is_dimmed_only_while_air_is_suspended() {
    let mut app = sun_app();
    let first = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(first).unwrap().illuminance, lux::DIRECT_SUNLIGHT);
    app.world_mut().despawn(first);
    let second = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
    app.update();
    let light = app.world().entity(second).get_ref::<DirectionalLight>().unwrap();
    assert_eq!(light.illuminance, lux::DIRECT_SUNLIGHT);
    let tick = light.last_changed();
    app.update();
    assert_eq!(app.world().entity(second).get_ref::<DirectionalLight>().unwrap().last_changed(), tick);
    app.world_mut().resource_mut::<Pace>().rung = 6;
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(second).unwrap().illuminance, lux::RAW_SUNLIGHT);
}

#[test]
fn a_new_sun_intensity_wins_during_the_cut_or_at_recovery() {
    let mut app = sun_app();
    let sun = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
    let other = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
    app.update();
    app.world_mut().get_mut::<DirectionalLight>(sun).unwrap().illuminance = 115_000.0;
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, lux::DIRECT_SUNLIGHT);
    app.world_mut().entity_mut(sun).remove::<Sun>();
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, 115_000.0);
    app.world_mut().get_mut::<DirectionalLight>(other).unwrap().illuminance = 20_000.0;
    app.world_mut().resource_mut::<Pace>().rung = 6;
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(other).unwrap().illuminance, 20_000.0);
}

#[test]
fn without_an_atmosphere_the_sun_keeps_its_own_intensity() {
    let mut app = App::new();
    app.insert_resource(Pace { rung: 7, ..default() }).add_systems(Last, atmosphere.pipe(sunlight));
    app.world_mut().spawn(OsageCamera);
    let light = DirectionalLight { illuminance: lux::RAW_SUNLIGHT, ..default() };
    let sun = app.world_mut().spawn((Sun, light)).id();
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, lux::RAW_SUNLIGHT);
}

#[test]
fn air_and_sun_follow_the_last_managed_camera() {
    let mut app = light_app(vec![Technique::SkyLight]);
    let sun = app.world_mut().spawn((Sun, DirectionalLight { illuminance: lux::RAW_SUNLIGHT, ..default() })).id();
    let first = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default())).id();
    let last = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default())).id();
    step(&mut app, 7);
    app.world_mut().entity_mut(first).insert(AtmosphereSettings { sky_max_samples: 42, ..default() });
    step(&mut app, 7);
    assert!(!app.world().entity(first).contains::<AtmosphereSettings>());
    app.world_mut().entity_mut(first).remove::<OsageCamera>();
    step(&mut app, 7);
    assert_eq!(app.world().get::<AtmosphereSettings>(first).unwrap().sky_max_samples, 42);
    assert!(!app.world().entity(first).contains::<DistanceFog>());
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, lux::DIRECT_SUNLIGHT);
    app.world_mut().despawn(last);
    step(&mut app, 7);
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, lux::RAW_SUNLIGHT);
    assert!(!app.world().contains_resource::<ClearStash>());
}

#[test]
fn leaving_the_scene_keeps_new_global_settings_and_explicit_removals() {
    for remove in [false, true] {
        let mut app = light_app(vec![]);
        app.insert_resource(ClearColor(Color::WHITE));
        let camera = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default())).id();
        step(&mut app, 7);
        assert_eq!(app.world().resource::<ClearColor>().0, sky::SKY_BLUE);
        assert_eq!(app.world().resource::<GlobalAmbientLight>().brightness, sky_light::CLEAR_SKY);
        if remove {
            app.world_mut().remove_resource::<ClearColor>();
            app.world_mut().remove_resource::<GlobalAmbientLight>();
        } else {
            app.insert_resource(ClearColor(Color::BLACK));
            app.world_mut().resource_mut::<GlobalAmbientLight>().affects_lightmapped_meshes = false;
        }
        app.world_mut().despawn(camera);
        step(&mut app, 7);
        assert!(!app.world().contains_resource::<AmbientStash>());
        assert!(!app.world().contains_resource::<ClearStash>());
        if remove {
            assert!(!app.world().contains_resource::<GlobalAmbientLight>());
            assert!(!app.world().contains_resource::<ClearColor>());
        } else {
            assert_eq!(app.world().resource::<ClearColor>().0, Color::BLACK);
            assert!(!app.world().resource::<GlobalAmbientLight>().affects_lightmapped_meshes);
        }
    }
}

#[test]
fn only_temporary_haze_leaves_with_the_cut() {
    let mut app = light_app(vec![Technique::SkyLight]);
    let existing = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default(), DistanceFog::default())).id();
    let replaced = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default())).id();
    let temporary = app.world_mut().spawn((OsageCamera, AtmosphereSettings::default())).id();
    step(&mut app, 7);
    app.world_mut().get_mut::<DistanceFog>(existing).unwrap().color = Color::BLACK;
    app.world_mut().entity_mut(replaced).insert(DistanceFog { color: Color::WHITE, ..default() });
    // Weather also edits the temporary haze, without taking it over.
    app.world_mut().get_mut::<DistanceFog>(temporary).unwrap().color = Color::BLACK;
    step(&mut app, 6);
    assert_eq!(app.world().get::<DistanceFog>(existing).unwrap().color, Color::BLACK);
    assert_eq!(app.world().get::<DistanceFog>(replaced).unwrap().color, Color::WHITE);
    assert!(!app.world().entity(temporary).contains::<DistanceFog>());
}

#[test]
fn removing_the_light_ends_the_saved_exposure() {
    let mut app = sun_app();
    let sun = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
    app.update();
    app.world_mut().entity_mut(sun).remove::<DirectionalLight>();
    app.update();
    app.world_mut().resource_mut::<Pace>().rung = 6;
    app.world_mut().entity_mut(sun).insert(DirectionalLight { illuminance: lux::DIRECT_SUNLIGHT, ..default() });
    app.update();
    assert_eq!(app.world().get::<DirectionalLight>(sun).unwrap().illuminance, lux::DIRECT_SUNLIGHT);
}

#[test]
fn contact_shadows_pair_the_sun_switch_with_the_camera_depth_prepass() {
    use bevy::core_pipeline::prepass::DepthPrepass;

    for (tier, traced, contacts) in [
        (Tier::T1, false, false),
        (Tier::T2, false, false),
        (Tier::T3, false, true),
        (Tier::T4, false, true),
        (Tier::T4, true, false),
    ] {
        // Isolate shadows so neither TAA nor ambient occlusion supplies depth.
        let mut app = App::new();
        app.insert_resource(tier)
            .insert_resource(crate::TracedLight(traced))
            .add_plugins(crate::shadows::ShadowsPlugin);
        let camera = app.world_mut().spawn((Camera3d::default(), OsageCamera)).id();
        // The default sun stays clear of distant self-shadowing (D-1242).
        let standard = app.world_mut().spawn((Sun, DirectionalLight::default())).id();
        let light = DirectionalLight { contact_shadows_enabled: true, ..default() };
        let sun = app.world_mut().spawn((Sun, light)).id();
        let other = app.world_mut().spawn(DirectionalLight::default()).id();
        app.update();

        let world = app.world();
        let light = world.get::<DirectionalLight>(sun).unwrap();
        let ordinary = world.get::<DirectionalLight>(standard).unwrap();
        assert!(!ordinary.contact_shadows_enabled);
        assert_eq!(ordinary.shadow_maps_enabled, !traced);
        assert_eq!(ordinary.soft_shadow_size, light.soft_shadow_size);
        assert_eq!(light.contact_shadows_enabled, contacts, "{tier:?}, traced={traced}");
        assert_eq!(light.shadow_maps_enabled, !traced);
        assert_eq!(light.soft_shadow_size.is_some(), contacts);
        assert!(!world.get::<DirectionalLight>(other).unwrap().contact_shadows_enabled);
        assert_eq!(world.get::<DepthPrepass>(camera).is_some(), contacts);
        assert_eq!(world.get::<ContactShadows>(camera).is_some_and(|c| c.linear_steps > 0), contacts);
    }
}

#[test]
fn a_late_sun_and_camera_recover_contact_shadows_after_an_effects_cut() {
    let mut app = light_app(vec![Technique::SkyLight]);
    app.init_resource::<crate::TracedLight>().add_plugins(crate::shadows::ShadowsPlugin);
    step(&mut app, 3);
    let caster = DirectionalLight { contact_shadows_enabled: true, ..default() };
    let sun = app.world_mut().spawn((Sun, caster)).id();
    let camera = app.world_mut().spawn((Camera3d::default(), OsageCamera)).id();
    for rung in [3, 2, 3, 2] {
        step(&mut app, rung);
        let light = app.world().get::<DirectionalLight>(sun).unwrap();
        assert!(light.shadow_maps_enabled && light.contact_shadows_enabled);
        let view = app.world().entity(camera);
        assert_eq!(view.contains::<ContactShadows>(), rung == 2);
        assert_eq!(view.get::<Stash>().is_some_and(|s| s.contact.is_some()), rung == 3);
    }
}

#[test]
fn shadow_maps_follow_new_raster_suns_and_leave_traced_suns_alone() {
    for traced in [false, true] {
        let mut app = light_app(vec![Technique::SkyLight]);
        app.insert_resource(crate::TracedLight(traced)).add_plugins(crate::shadows::ShadowsPlugin);
        step(&mut app, 5);
        let id = app.world_mut().spawn((Sun, DirectionalLight { shadow_maps_enabled: traced, ..default() })).id();
        step(&mut app, 5);
        let light = app.world().entity(id).get_ref::<DirectionalLight>().unwrap();
        assert!(!light.shadow_maps_enabled);
        assert_eq!(app.world().entity(id).contains::<Unshadowed>(), !traced);
        let tick = light.last_changed();
        step(&mut app, 4);
        assert_eq!(app.world().entity(id).get_ref::<DirectionalLight>().unwrap().last_changed(), tick);
        step(&mut app, 4);
        assert_eq!(app.world().get::<DirectionalLight>(id).unwrap().shadow_maps_enabled, !traced);
        assert!(!app.world().entity(id).contains::<Unshadowed>());
    }
}

#[test]
fn a_released_light_recovers_its_shadows_but_a_replacement_keeps_its_own_settings() {
    let mut app = light_app(vec![Technique::SkyLight]);
    step(&mut app, 5);
    let [released, replaced] =
        [0, 1].map(|_| app.world_mut().spawn((Sun, DirectionalLight { shadow_maps_enabled: true, ..default() })).id());
    step(&mut app, 5);
    for id in [released, replaced] {
        assert!(app.world().entity(id).contains::<Unshadowed>());
    }
    app.world_mut().entity_mut(released).remove::<Sun>();
    app.world_mut().entity_mut(replaced).insert(DirectionalLight { shadow_maps_enabled: false, ..default() });
    step(&mut app, 4);
    assert!(app.world().get::<DirectionalLight>(released).unwrap().shadow_maps_enabled);
    assert!(!app.world().entity(released).contains::<Unshadowed>());
    step(&mut app, 4);
    assert!(!app.world().get::<DirectionalLight>(replaced).unwrap().shadow_maps_enabled);
    assert!(!app.world().entity(replaced).contains::<Unshadowed>());
}

#[test]
fn a_traced_sun_inserted_after_tier_setup_does_not_restore_raster_maps() {
    fn late_sun(mut commands: Commands, pace: Res<Pace>, suns: Query<(), With<Sun>>) {
        if suns.is_empty() && !pace.rung().shadows {
            commands.spawn((Sun, DirectionalLight { shadow_maps_enabled: true, ..default() }));
        }
    }
    let mut app = light_app(vec![Technique::SkyLight]);
    app.insert_resource(crate::TracedLight(true))
        .add_plugins(crate::shadows::ShadowsPlugin)
        .add_systems(Update, late_sun.after(crate::shadows::sun).before(shadows));
    for rung in [5, 5, 5, 4, 4] {
        step(&mut app, rung);
    }
    let mut suns = app.world_mut().query_filtered::<(&DirectionalLight, Has<Unshadowed>), With<Sun>>();
    let (light, saved) = suns.single(app.world()).unwrap();
    assert!(!light.shadow_maps_enabled);
    assert!(!saved);
}

#[test]
fn a_replacement_waiting_in_the_command_queue_owns_its_shadow_switch() {
    fn replace(mut commands: Commands, sun: Single<Entity, With<Sun>>) {
        commands.entity(*sun).insert(DirectionalLight { shadow_maps_enabled: false, ..default() });
    }
    let mut app = light_app(vec![Technique::SkyLight]);
    let sun = app.world_mut().spawn((Sun, DirectionalLight { shadow_maps_enabled: true, ..default() })).id();
    step(&mut app, 5);
    app.add_systems(Update, replace.run_if(run_once).before_ignore_deferred(shadows));
    step(&mut app, 4);
    step(&mut app, 4);
    assert!(!app.world().get::<DirectionalLight>(sun).unwrap().shadow_maps_enabled);
    assert!(!app.world().entity(sun).contains::<Unshadowed>());
}
