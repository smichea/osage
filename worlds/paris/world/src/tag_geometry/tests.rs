// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use bevy::time::{TimePlugin, TimeUpdateStrategy};

struct Course {
    app: App,
    actor: Entity,
    target: Entity,
}

impl Course {
    fn new() -> Self {
        let mut app = App::new();
        app.add_plugins((TimePlugin, TagGeometry))
            .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(40)))
            .add_message::<Left>()
            .insert_resource(Tick(1));
        let actor = Self::avatar(&mut app, 1, 11, Vec3::ZERO);
        let target = Self::avatar(&mut app, 2, 22, Vec3::Z * 100.);
        app.update();
        Self { app, actor, target }
    }

    fn avatar(app: &mut App, session: u64, id: u64, at: Vec3) -> Entity {
        app.world_mut()
            .spawn((Replicated(id), Owner(session), Striding::default(), Transform::from_translation(at)))
            .id()
    }

    fn tick(&mut self, dt: Duration) {
        self.app.insert_resource(TimeUpdateStrategy::ManualDuration(dt));
        self.app.world_mut().resource_mut::<Tick>().0 += 1;
        self.app.update();
    }

    fn resolve(&self, tick: u64, claimed_x: f32) -> Result<TagFocus, TagError> {
        let world = self.app.world();
        world.resource::<TagHistory>().resolve(
            world.resource::<Time<Real>>().elapsed(),
            1,
            11,
            tick,
            Vec3::new(claimed_x, walk::EYES, 0.),
            Vec3::Z,
        )
    }

    fn blocker(&mut self, position: Vec3, half_extents: Vec3) -> Entity {
        self.app.world_mut().spawn((Transform::from_translation(position), TagBlocker { half_extents })).id()
    }

    fn move_to(&mut self, entity: Entity, at: Vec3) {
        self.app.world_mut().get_mut::<Transform>(entity).unwrap().translation = at;
    }
}

#[test]
fn open_masked_and_moved_volume_are_read_from_the_displayed_tick() {
    let mut c = Course::new();
    assert_eq!(c.resolve(1, 0.), Ok(TagFocus::Avatar(22)));
    let blocker = c.blocker(Vec3::new(0., 1., 45.), Vec3::new(0.2, 2., 2.));
    c.tick(Duration::from_millis(35));
    assert_eq!(c.resolve(2, 0.), Ok(TagFocus::Blocked));
    c.move_to(blocker, Vec3::new(1., 1., 45.));
    c.tick(Duration::from_millis(70));
    assert_eq!(c.resolve(3, 0.), Ok(TagFocus::Avatar(22)));
    assert_eq!(c.resolve(2, 0.), Ok(TagFocus::Blocked));
    c.app.world_mut().get_mut::<Transform>(blocker).unwrap().rotation =
        Quat::from_rotation_y(std::f32::consts::FRAC_PI_2);
    c.tick(Duration::from_millis(10));
    assert_eq!(c.resolve(4, 0.), Ok(TagFocus::Blocked));
    assert_eq!(c.resolve(1, 0.), Ok(TagFocus::Avatar(22)));
}

#[test]
fn moving_players_use_owned_historic_eyes_and_exact_time_window() {
    let mut c = Course::new();
    c.move_to(c.actor, Vec3::X * 2.);
    c.move_to(c.target, Vec3::new(2., 0., 90.));
    c.tick(Duration::from_millis(200));
    assert_eq!(c.resolve(1, 0.), Ok(TagFocus::Avatar(22)));
    assert_eq!(c.resolve(1, 2.), Err(TagError::Origin));
    assert_eq!(c.resolve(2, 2.), Ok(TagFocus::Avatar(22)));
    assert_eq!(c.resolve(3, 2.), Err(TagError::UnknownTick));
    c.tick(Duration::from_nanos(1));
    assert_eq!(c.resolve(1, 0.), Err(TagError::Expired));
    c.app.world_mut().despawn(c.target);
    c.tick(Duration::from_millis(1));
    assert_eq!(c.resolve(4, 2.), Ok(TagFocus::Miss));
    assert_eq!(c.resolve(2, 2.), Ok(TagFocus::Avatar(22)));
    c.tick(Duration::from_millis(300));
    assert_eq!(c.resolve(4, 2.), Err(TagError::Expired));
}

#[test]
fn nearest_eligible_id_wins_and_the_claim_does_not_shift_the_selection() {
    let mut c = Course::new();
    // A decorative entity has no player controller.
    c.app.world_mut().spawn((Replicated(5), Transform::from_xyz(0., 0., 5.)));
    Course::avatar(&mut c.app, 3, 33, Vec3::Z * 60.);
    Course::avatar(&mut c.app, 4, 31, Vec3::Z * 60.);
    c.blocker(Vec3::new(0., 1., 80.), Vec3::ONE);
    c.tick(Duration::from_millis(7));
    assert_eq!(c.resolve(2, 0.24), Ok(TagFocus::Avatar(31)));
    assert_eq!(c.resolve(2, 0.26), Err(TagError::Origin));
    let world = c.app.world();
    let now = world.resource::<Time<Real>>().elapsed();
    let history = world.resource::<TagHistory>();
    let origin = Vec3::Y * walk::EYES;
    assert_eq!(history.resolve(now, 2, 11, 2, origin, Vec3::Z), Err(TagError::Actor));
    for direction in [Vec3::ZERO, Vec3::Z * 2., Vec3::NAN] {
        assert_eq!(history.resolve(now, 1, 11, 2, origin, direction), Err(TagError::Direction));
    }
    assert_eq!(history.resolve(now, 1, 11, 2, Vec3::NAN, Vec3::Z), Err(TagError::Origin));
}

#[test]
fn range_is_measured_to_the_game_volume_and_occlusion_takes_precedence_on_a_tie() {
    let mut c = Course::new();
    c.move_to(c.target, Vec3::Z * (100. + walk::RADIUS));
    c.tick(Duration::from_millis(1));
    assert_eq!(c.resolve(2, 0.), Ok(TagFocus::Avatar(22)));
    c.move_to(c.target, Vec3::Z * (100.01 + walk::RADIUS));
    c.tick(Duration::from_millis(1));
    assert_eq!(c.resolve(3, 0.), Ok(TagFocus::Miss));
    c.move_to(c.target, Vec3::Z * 100.);
    c.blocker(Vec3::new(0., walk::EYES, 100.), Vec3::new(2., 1., walk::RADIUS));
    c.tick(Duration::from_millis(1));
    assert_eq!(c.resolve(4, 0.), Ok(TagFocus::Blocked));
}

#[test]
fn invalid_course_volume_makes_only_its_sample_unavailable() {
    let mut c = Course::new();
    let b = c.blocker(Vec3::new(0., 1., 40.), Vec3::ZERO);
    c.tick(Duration::from_millis(50));
    assert_eq!(c.resolve(2, 0.), Err(TagError::Geometry));
    c.app.world_mut().despawn(b);
    c.tick(Duration::from_millis(75));
    assert_eq!(c.resolve(1, 0.), Ok(TagFocus::Avatar(22)));
    assert_eq!(c.resolve(2, 0.), Err(TagError::Geometry));
    assert_eq!(c.resolve(3, 0.), Ok(TagFocus::Avatar(22)));
}
