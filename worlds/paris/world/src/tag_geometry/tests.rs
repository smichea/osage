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
fn a_solo_gateway_retains_the_owned_proxy_as_historical_shooter_and_target() {
    let mut course = Course::new();
    course.app.world_mut().entity_mut(course.actor).insert(WalkerProxy);
    course.app.world_mut().entity_mut(course.target).insert(WalkerProxy);
    course.tick(Duration::from_millis(20));
    assert_eq!(course.resolve(2, 0.), Ok(TagFocus::Avatar(22)));
    course.app.world_mut().entity_mut(course.actor).remove::<Owner>();
    course.tick(Duration::from_millis(20));
    assert_eq!(course.resolve(3, 0.), Err(TagError::Actor));
    assert_eq!(course.resolve(2, 0.), Ok(TagFocus::Avatar(22)));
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

mod regional_frames {
    use super::*;
    use crate::{FixedParisWalk, ParisWorld, Walkers};
    use osage_world_module_api::{IntentReceived, Joined};
    use std::{
        fs, io,
        path::PathBuf,
        sync::atomic::{AtomicUsize, Ordering},
    };

    struct Site(PathBuf);
    impl Site {
        fn new() -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "osage-tag-history-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            fs::write(path.join("clock"), "0").unwrap();
            fs::write(path.join("ledger"), []).unwrap();
            Self(path)
        }
        fn open(&self, name: &str, peer: &str, course: [u8; 32]) -> io::Result<RegionalTagHistory> {
            RegionalTagHistory::open(
                self.0.join("geometry"),
                name.into(),
                peer.into(),
                course,
                self.0.join("ledger"),
                self.0.join("clock"),
                self.0.join("score"),
            )
        }
    }
    impl Drop for Site {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn region(store: RegionalTagHistory) -> App {
        let mut grid = walk::Walk::new(0.25, 16, 16, Vec2::splat(-2.), vec![0.; 256], Vec3::ZERO);
        grid.patrols = Some(vec![]);
        let module = FixedParisWalk(ParisWorld {
            door: None,
            walk: grid.into(),
            walkers: Walkers::default(),
            light_port: 0,
            horizon: 2.,
            manifest_sha256: Some([9; 32]),
        });
        let mut app = App::new();
        app.add_plugins(MinimalPlugins)
            .insert_resource(store)
            .insert_resource(Schema::new(&module))
            .insert_resource(EntityIds::with_durable_reservations([77; 16], || Ok(100..=199)).unwrap())
            .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(40)))
            .add_message::<Left>()
            .add_message::<Joined>()
            .add_message::<IntentReceived>()
            .insert_resource(Tick(10))
            .add_plugins((module, TagGeometry));
        app
    }

    fn player(app: &mut App, id: u64, principal: &str, z: f32) -> Entity {
        let ty = app.world().resource::<Schema>().id(types::CONTROLLER).unwrap();
        let controller = Controller { kind: ControllerKind::Human.into(), per_world_id: principal.into(), ..default() };
        app.world_mut()
            .spawn((
                Replicated(id),
                Striding::default(),
                Transform::from_xyz(0., 0., z),
                Discrete::default().with(ty, &controller),
            ))
            .id()
    }

    #[test]
    fn two_regions_resolve_the_authoritative_walker_and_remote_gate_at_one_tick() {
        let site = Site::new();
        let a = site.open("A", "B", [9; 32]).unwrap();
        let wrong = RegionalTagHistory::open(
            site.0.join("geometry"),
            "B".into(),
            "A".into(),
            [9; 32],
            site.0.join("ledger"),
            site.0.join("clock"),
            site.0.join("other-score"),
        );
        assert!(wrong.is_err());
        assert_eq!(a.score_path(), site.0.join("score"));
        let b = site.open("B", "A", [9; 32]).unwrap();
        assert!(site.open("B", "A", [9; 32]).is_err());
        assert!(site.open("C", "A", [9; 32]).is_err());
        assert!(site.open("B", "A", [8; 32]).is_err());
        let mut home = region(a.clone());
        let mut remote = region(b);
        let shooter = player(&mut home, 11, "alice", 0.);
        home.world_mut().entity_mut(shooter).insert(Owner(1));
        let proxy = player(&mut home, 22, "bob", 2.);
        home.world_mut().entity_mut(proxy).insert((Owner(2), WalkerProxy));
        // Imported actor on B: no local socket or Owner.
        let imported = player(&mut remote, 22, "bob", 60.);
        // Movement permission is released before the steps and frozen by the
        // coordinator immediately after it has confirmed their final pose.
        remote
            .add_systems(
                Update,
                (move |mut commands: Commands| {
                    commands.entity(imported).remove::<WalkerProxy>();
                })
                .in_set(crate::checkpoint::BeforeWalk),
            )
            .add_systems(
                Update,
                (move |mut commands: Commands| {
                    commands.entity(imported).insert(WalkerProxy);
                })
                .in_set(AfterWalk),
            );
        let resolve = |app: &App, tick, elapsed, principal: &str| {
            app.world().resource::<TagHistory>().resolve_regional(
                &a,
                elapsed,
                principal,
                11,
                tick,
                Vec3::Y * walk::EYES,
                Vec3::Z,
            )
        };
        home.update();
        assert_eq!(resolve(&home, 10, Duration::ZERO, "alice"), Err(TagError::UnknownTick));
        remote.update();
        assert_eq!(resolve(&home, 10, WINDOW, "alice"), Ok((TagFocus::Avatar(22), Some("bob".into()))));
        assert_eq!(resolve(&home, 10, WINDOW + Duration::from_nanos(1), "alice"), Err(TagError::Expired));
        assert_eq!(resolve(&home, 10, Duration::ZERO, "bob"), Err(TagError::Actor));
        remote.world_mut().spawn((Transform::from_xyz(0., 1., 20.), TagBlocker { half_extents: Vec3::ONE }));
        home.insert_resource(Tick(11)).update();
        assert_eq!(resolve(&home, 11, Duration::from_millis(40), "alice"), Err(TagError::UnknownTick));
        remote.insert_resource(Tick(11)).update();
        assert_eq!(resolve(&home, 11, Duration::from_millis(40), "alice"), Ok((TagFocus::Blocked, None)));
        assert_eq!(
            resolve(&home, 10, Duration::from_millis(40), "alice"),
            Ok((TagFocus::Avatar(22), Some("bob".into())))
        );
        drop(remote);
        assert_eq!(resolve(&home, 10, Duration::from_millis(40), "alice"), Err(TagError::UnknownTick));
        let restarted = site.open("B", "A", [9; 32]).unwrap();
        assert_eq!(resolve(&home, 10, Duration::from_millis(40), "alice"), Err(TagError::UnknownTick));
        let mut remote = region(restarted);
        let copied = player(&mut remote, 11, "alice", 44.);
        remote.insert_resource(Tick(12)).update();
        home.insert_resource(Tick(12)).update();
        assert_eq!(resolve(&home, 12, Duration::from_millis(80), "alice"), Err(TagError::Geometry));
        remote.world_mut().despawn(copied);
        remote.insert_resource(Tick(13)).update();
        home.insert_resource(Tick(13)).update();
        assert_eq!(resolve(&home, 13, Duration::from_millis(120), "alice"), Ok((TagFocus::Miss, None)));
    }

    fn display_region(site: &Site, name: &str, peer: &str, start: u64) -> App {
        use crate::tag::{SportingParis, TagCourse, TagStore};
        use osage_world_module_api::{WorldAction, WorldActionReply};
        let history = site.open(name, peer, [9; 32]).unwrap();
        let store = TagStore::open_regional(
            site.0.join("score"),
            "course".into(),
            name.into(),
            peer.into(),
            site.0.join("ledger"),
            site.0.join("clock"),
            site.0.join("geometry"),
        )
        .unwrap();
        let mut grid = walk::Walk::new(0.25, 16, 16, Vec2::splat(-2.), vec![0.; 256], Vec3::ZERO);
        grid.patrols = Some(vec![]);
        let module = SportingParis::new(
            ParisWorld {
                door: None,
                walk: grid.into(),
                walkers: Walkers::default(),
                light_port: 0,
                horizon: 2.,
                manifest_sha256: Some([9; 32]),
            },
            store,
            TagCourse { manifest_sha256: "09".repeat(32), gates: Vec::new() },
        )
        .unwrap()
        .with_regional_history(Some(history));
        let module = FixedParisWalk(module);
        let ids = EntityIds::with_shared_reservations([77; 16], move || Ok(start..=start + 63), |_, _| Ok(())).unwrap();
        let mut app = App::new();
        app.add_plugins(MinimalPlugins)
            .insert_resource(Schema::new(&module))
            .insert_resource(ids)
            .insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(40)))
            .add_message::<Left>()
            .add_message::<Joined>()
            .add_message::<IntentReceived>()
            .add_message::<WorldAction>()
            .add_message::<WorldActionReply>()
            .insert_resource(Tick(10))
            .add_plugins(module);
        app
    }

    #[test]
    fn displayed_public_entities_share_the_completed_tick_and_promote_in_place() {
        use crate::{
            checkpoint::{WalkerCheckpoint, WalkerRole},
            tag,
        };
        use osage_world_module_api::{Reach, ReplicatedVisibility, builtin, transform_to_proto};
        let site = Site::new();
        let mut a = display_region(&site, "A", "B", 1000);
        let mut b = display_region(&site, "B", "A", 2000);
        let schema = b.world().resource::<Schema>();
        let walker = schema.id(crate::types::WALKER).unwrap();
        let content = schema.id(types::CONTENT_REF).unwrap();
        let controller = schema.id(types::CONTROLLER).unwrap();
        let gate = schema.id(tag::GATE).unwrap();
        let score = schema.id(tag::PLAYER).unwrap();
        let marker = schema.id(tag::DISPLAY).unwrap();
        let subject = player(&mut b, 22, "bob", 1.);
        {
            let mut d = b.world_mut().get_mut::<Discrete>(subject).unwrap();
            d.set(walker, &crate::proto::Walker { look: 88, ..default() });
            d.set(content, &builtin(types::BUILTIN_AVATAR));
        }
        b.world_mut().get_mut::<Striding>(subject).unwrap().stride.heading = 0.67;
        let shape = TagBlocker { half_extents: Vec3::new(1., 2., 3.) };
        let transform = Transform::from_xyz(0., 1., 0.5)
            .with_rotation(Quat::from_rotation_y(0.92))
            .with_scale(Vec3::new(2., 0.5, 1.));
        let authoritative_gate = b
            .world_mut()
            .spawn((
                Replicated(23),
                transform,
                shape,
                Discrete::default().with(
                    gate,
                    &crate::proto::TagGate {
                        half_extents: Some(crate::proto::tag_attempt::Point { x: 1., y: 2., z: 3. }),
                    },
                ),
            ))
            .id();
        let id = |world: &mut World, wanted| {
            world.query::<(Entity, &Replicated)>().iter(world).find_map(|(e, id)| (id.0 == wanted).then_some(e))
        };
        a.update();
        b.update();
        display::publish(a.world_mut());
        let rendered = id(a.world_mut(), 22).unwrap();
        let gate_entity = id(a.world_mut(), 23).unwrap();
        for entity in [rendered, gate_entity] {
            assert!(a.world().get::<display::DisplayOnly>(entity).is_some());
            assert!(a.world().get::<Owner>(entity).is_none());
            assert!(a.world().get::<Striding>(entity).is_none());
            assert!(a.world().get::<TagBlocker>(entity).is_none());
            assert!(a.world().get::<Discrete>(entity).unwrap().get::<Controller>(controller).is_none());
        }
        assert!(matches!(a.world().get::<ReplicatedVisibility>(rendered).unwrap().reach, Reach::Nearby));
        assert!(matches!(a.world().get::<ReplicatedVisibility>(gate_entity).unwrap().reach, Reach::Global));
        let displayed = a.world().get::<Discrete>(rendered).unwrap();
        let tick = displayed.get::<crate::proto::TagDisplay>(marker).unwrap();
        assert!(tick.complete);
        assert_eq!(tick.tick, 10);
        let expected = transform_to_proto(b.world().get::<Transform>(subject).unwrap());
        let mut explicit = tick;
        explicit.pose.as_mut().unwrap().scale = expected.scale;
        assert_eq!(prost::Message::encoded_len(&explicit), prost::Message::encoded_len(&tick) + 17);
        let pose = tick.pose.unwrap();
        assert_eq!((pose.translation, pose.rotation, pose.scale), (expected.translation, expected.rotation, None));
        assert_eq!(displayed.get::<crate::proto::Walker>(walker).unwrap().look, 88);
        assert_eq!(
            displayed.get::<crate::proto::TagPlayer>(score),
            b.world().get::<Discrete>(subject).unwrap().get::<crate::proto::TagPlayer>(score)
        );
        assert_eq!(a.world().get::<Transform>(gate_entity), Some(&transform));
        let bounds = a.world().get::<Discrete>(gate_entity).unwrap().get::<crate::proto::TagGate>(gate).unwrap();
        assert_eq!(bounds.half_extents.unwrap().y, 2.);
        let stamped_gate = |world: &World| {
            world.get::<Discrete>(gate_entity).unwrap().get::<crate::proto::TagDisplay>(marker).unwrap().pose.unwrap()
        };
        let original = transform_to_proto(&transform);
        let scaled = stamped_gate(a.world());
        assert_eq!(
            (scaled.translation, scaled.rotation, scaled.scale),
            (original.translation, original.rotation, original.scale)
        );
        let cp = WalkerCheckpoint::capture(b.world(), subject, 10).unwrap();
        let promoted = cp.install(a.world_mut(), 22, "bob", WalkerRole::Proxy).unwrap();
        assert_eq!(rendered, promoted);
        assert!(a.world().get::<display::DisplayOnly>(promoted).is_none());
        assert!(a.world().get::<osage_world_module_api::MirrorTransformSource>(promoted).is_none());
        assert!(a.world().get::<Striding>(promoted).is_some());
        assert_eq!(a.world_mut().query::<&Replicated>().iter(a.world()).filter(|id| id.0 == 22).count(), 1);
        b.world_mut().get_mut::<Transform>(authoritative_gate).unwrap().scale = Vec3::ONE;
        b.insert_resource(Tick(11)).update();
        a.insert_resource(Tick(11)).update();
        let reset = stamped_gate(a.world());
        assert_eq!((reset.translation, reset.rotation, reset.scale), (original.translation, original.rotation, None));
        assert_eq!(a.world().get::<Transform>(gate_entity).unwrap().scale, Vec3::ONE);
        drop(b);
        a.insert_resource(Tick(12)).update();
        assert!(id(a.world_mut(), 23).is_none());
        assert_eq!(id(a.world_mut(), 22), Some(promoted));
        let scene = a
            .world_mut()
            .query::<&Discrete>()
            .iter(a.world())
            .find_map(|d| d.get::<crate::proto::TagDisplay>(marker))
            .unwrap();
        assert_eq!((scene.tick, scene.complete, scene.pose), (12, false, None));
    }

    #[test]
    fn retained_view_can_resolve_while_current_presence_is_unavailable() {
        let site = Site::new();
        let a = site.open("A", "B", [9; 32]).unwrap();
        let mut home = region(a.clone());
        let mut remote = region(site.open("B", "A", [9; 32]).unwrap());
        player(&mut home, 11, "alice", 0.);
        player(&mut remote, 22, "bob", 60.);
        for app in [&mut home, &mut remote] {
            app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_secs(1) / crate::TICK_HZ));
        }
        for tick in 320..=326 {
            home.insert_resource(Tick(tick)).update();
            if tick < 326 {
                remote.insert_resource(Tick(tick)).update();
            }
        }
        let history = home.world().resource::<TagHistory>();
        let resolve = |tick| history.resolve_regional(&a, WINDOW, "alice", 11, tick, Vec3::Y * walk::EYES, Vec3::Z);
        assert_eq!(resolve(320), Ok((TagFocus::Avatar(22), Some("bob".into()))));
        assert_eq!(a.target_present(326, 22, "bob"), Err(TagError::UnknownTick));
        assert_eq!(a.assemble(326).err(), Some(TagError::UnknownTick));
        remote.insert_resource(Tick(326)).update();
        assert_eq!(a.target_present(326, 22, "bob"), Ok(true));
    }

    #[test]
    fn adjudication_follows_a_moved_identity_and_rejects_a_replacement_or_unconfirmed_tick() {
        let site = Site::new();
        let a = site.open("A", "B", [9; 32]).unwrap();
        let b = site.open("B", "A", [9; 32]).unwrap();
        let empty = Geometry { avatars: Vec::new(), blockers: Some(Vec::new()) };
        let pose = |actor, principal: &str, z| Geometry {
            avatars: vec![Avatar {
                id: actor,
                principal: Some(principal.into()),
                feet: [0., 0., z],
                session: None,
                visual: None,
            }],
            blockers: None,
        };
        a.record(1, [1; 16], &empty).unwrap();
        b.record(1, [1; 16], &pose(22, "bob", 60.)).unwrap();
        assert_eq!(a.target_present(1, 22, "bob"), Ok(true));
        // The hit was seen on B; its current simulator is A, outside the historic reach.
        a.record(2, [1; 16], &pose(22, "bob", 150.)).unwrap();
        std::thread::scope(|scope| {
            scope.spawn(|| {
                std::thread::sleep(Duration::from_millis(4));
                b.record(2, [1; 16], &empty).unwrap();
            });
            assert_eq!(a.target_present(2, 22, "bob"), Ok(true));
        });
        // A reconnect of the same principal does not revive the retired ID.
        a.record(3, [1; 16], &empty).unwrap();
        b.record(3, [1; 16], &pose(23, "bob", 60.)).unwrap();
        assert_eq!(a.target_present(3, 22, "bob"), Ok(false));
        assert_eq!(a.target_present(3, 23, "bob"), Ok(true));
        a.record(4, [1; 16], &empty).unwrap();
        b.record(4, [1; 16], &pose(22, "charlie", 60.)).unwrap();
        assert_eq!(a.target_present(4, 22, "bob"), Err(TagError::Geometry));
        a.record(5, [1; 16], &empty).unwrap();
        let start = std::time::Instant::now();
        assert_eq!(a.target_present(5, 22, "bob"), Err(TagError::UnknownTick));
        assert!(start.elapsed() >= Duration::from_secs(2) / crate::TICK_HZ);
        drop(b);
        assert_eq!(a.target_present(5, 22, "bob"), Err(TagError::UnknownTick));
    }

    #[test]
    fn retained_ticks_are_immutable_and_reused_slots_do_not_recreate_an_old_view() {
        let site = Site::new();
        let a = site.open("A", "B", [9; 32]).unwrap();
        let b = site.open("B", "A", [9; 32]).unwrap();
        let empty = Geometry { avatars: Vec::new(), blockers: Some(Vec::new()) };
        for writer in [&a, &b] {
            writer.record(5, [1; 16], &empty).unwrap();
        }
        assert!(a.assemble(5).is_ok());
        let frame0 = site.0.join("geometry.member-frames-0-5");
        let frame1 = site.0.join("geometry.member-frames-1-5");
        let original = fs::read(&frame1).unwrap();
        fs::copy(&frame0, &frame1).unwrap();
        assert!(matches!(a.assemble(5), Err(TagError::Geometry)));
        fs::write(&frame1, original).unwrap();
        assert!(a.record(5, [1; 16], &empty).is_err());
        assert!(b.record(6, [2; 16], &empty).is_err());
        a.record(5 + MAX_FRAMES as u64, [1; 16], &empty).unwrap();
        assert!(matches!(a.assemble(5), Err(TagError::UnknownTick)));
        assert!(matches!(a.assemble(5 + MAX_FRAMES as u64), Err(TagError::UnknownTick)));
        assert!(a.record(5, [1; 16], &empty).is_err());
    }
}
