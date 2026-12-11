// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use osage_sdk::{World, components, types, v0::Role};
use osage_server::world::{
    Harness, Owner, SessionKind,
    bevy::prelude::{Real, Time, Transform, Vec2, Vec3},
};
use osage_world_paris::{
    ParisWorld, TICK_HZ, Walkers,
    tag_geometry::{TagBlocker, TagError, TagFocus, TagGeometry, TagHistory},
    walk::{EYES, Walk},
};
use std::sync::Arc;

#[test]
fn published_region_ticks_include_admission_motion_and_departure() {
    let walk = Walk::new(1., 12, 110, Vec2::new(-6., -5.), vec![0.; 12 * 110], Vec3::ZERO);
    let mut h = Harness::new(
        ParisWorld {
            door: None,
            walk: Arc::new(walk),
            walkers: Walkers::default(),
            light_port: 0,
            horizon: 1.,
            manifest_sha256: None,
        },
        TICK_HZ,
    );
    h.app.add_plugins(TagGeometry);
    let mut client = World::new(&h.welcome());
    let (actor_session, mut messages) = h.join(SessionKind::Human, Role::Player, "tag-a");
    let (target_session, _) = h.join(SessionKind::Human, Role::Player, "tag-b");
    h.run(1);
    while let Ok(m) = messages.try_recv() {
        client.apply(&m);
    }
    let actor = client.controlled_by("tag-a").unwrap();
    let target = client.controlled_by("tag-b").unwrap();
    let world = h.app.world_mut();
    for (owner, mut t) in world.query::<(&Owner, &mut Transform)>().iter_mut(world) {
        t.translation = if owner.0 == actor_session { Vec3::ZERO } else { Vec3::Z * 100. };
    }
    h.run(1);
    while let Ok(m) = messages.try_recv() {
        client.apply(&m);
    }
    let open = client.tick();
    let position = |id| {
        let t = client.get::<components::Transform>(id, types::TRANSFORM).unwrap().translation.unwrap();
        Vec3::new(t.x, t.y, t.z)
    };
    let eyes = position(actor) + EYES * Vec3::Y;
    assert!((position(target).distance(position(actor)) - 100.).abs() < 1e-4);
    let resolve = |h: &Harness, tick| {
        let world = h.app.world();
        world.resource::<TagHistory>().resolve(
            world.resource::<Time<Real>>().elapsed(),
            actor_session,
            actor,
            tick,
            eyes,
            Vec3::Z,
        )
    };
    assert_eq!(resolve(&h, open), Ok(TagFocus::Avatar(target)));
    let wall = h.app.world_mut().spawn((Transform::from_xyz(0., 1., 50.), TagBlocker { half_extents: Vec3::ONE })).id();
    h.run(1);
    while let Ok(m) = messages.try_recv() {
        client.apply(&m);
    }
    let masked = client.tick();
    assert_eq!(masked, open + 1);
    assert_eq!(resolve(&h, masked), Ok(TagFocus::Blocked));
    h.app.world_mut().get_mut::<Transform>(wall).unwrap().translation.x = 10.;
    h.leave(target_session);
    h.run(1);
    while let Ok(m) = messages.try_recv() {
        client.apply(&m);
    }
    assert_eq!(client.controlled_by("tag-b"), None);
    assert_eq!(resolve(&h, client.tick()), Ok(TagFocus::Miss));
    assert_eq!(resolve(&h, masked), Ok(TagFocus::Blocked));
    assert_eq!(resolve(&h, open), Ok(TagFocus::Avatar(target)));
    h.run(6);
    assert_eq!(resolve(&h, open), Err(TagError::Expired));
}
