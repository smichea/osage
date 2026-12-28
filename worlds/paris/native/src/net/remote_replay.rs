// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::time::Duration;

use osage_sdk::v0::{
    Component, ComponentType, EntityComponent, EntityEnter, EntityLeave, SchemaBundle, StateDatagram,
    server_message::Message,
};
use prost::Message as _;

use super::*;

fn transform(x: f32) -> Component {
    let pose = components::Transform { translation: Some(osage_sdk::math::Vec3 { x, ..default() }), ..default() };
    Component { r#type: 1, value: pose.encode_to_vec() }
}

fn enter(tick: u64, x: f32) -> Message {
    Message::EntityEnter(EntityEnter {
        entity: 7,
        snapshot_tick: Some(tick),
        components: vec![transform(x), Component { r#type: 2, value: proto::Walker::default().encode_to_vec() }],
    })
}

fn state(tick: u64, us: u64, x: f32) -> Message {
    Message::State(StateDatagram {
        tick,
        server_time_us: us,
        values: vec![EntityComponent { entity: 7, component: Some(transform(x)) }],
    })
}

#[test]
fn ordinary_replica_and_render_systems_sample_every_packet_and_reset_the_mesh_on_reentry() {
    let mut app = App::new();
    let (tx, inbox) = crossbeam_channel::unbounded();
    let (outbox, _) = tokio::sync::mpsc::unbounded_channel();
    let grid = osage_world_paris::walk::Walk::parse(
        r#"{"cell":1,"columns":3,"rows":3,"origin":[0,0],"start":[1.5,0,1.5]}"#,
        &[0; 36],
    )
    .unwrap();
    app.insert_resource(Link { inbox, outbox, host: String::new() })
        .insert_resource(crate::walker::Grid(grid.into()))
        .insert_resource(Me {
            view: None,
            feet: Vec3::ZERO,
            network_input: None,
            visual_offset: Vec3::ZERO,
            heading: 0.,
            pitch: 0.,
            stride: default(),
            speed: 0.,
            velocity: Vec3::ZERO,
        })
        .init_resource::<crate::walk_clock::WalkClock>()
        .init_resource::<Time<Real>>()
        .init_resource::<Replica>()
        .init_resource::<WalkerId>()
        .init_resource::<LightServer>()
        .add_systems(Update, (replicate, others).chain());
    let types = [(1, types::TRANSFORM), (2, paris::WALKER), (3, paris::WALK_POSE)].map(|(id, name)| ComponentType {
        id,
        name: name.to_owned(),
        volatile: id != 2,
        ..default()
    });
    let welcome = Welcome { schemas: Some(SchemaBundle { types: types.into(), ..default() }), ..default() };
    tx.send(Net::Welcome(Box::new(welcome), osage_sdk::Transport::WebSocket)).unwrap();
    let send = |message| tx.send(Net::received(ServerMessage { message: Some(message) })).unwrap();
    let frame = |app: &mut App, ms| {
        app.world_mut().resource_mut::<Time<Real>>().advance_by(Duration::from_millis(ms));
        app.update();
    };
    let mesh = |app: &App| {
        let entity = app.world().resource::<Replica>().people[&7];
        (entity, app.world().get::<Transform>(entity).unwrap().translation.x)
    };
    send(enter(0, 0.));
    frame(&mut app, 0);
    let (original, x) = mesh(&app);
    assert_eq!(x, 0.);
    // Both buffered datagrams arrive on the same frame; the actor turns back between them.
    send(state(3, 100_100_000, 1.));
    send(state(6, 100_200_000, 0.));
    frame(&mut app, 200);
    assert!((mesh(&app).1 - 1.).abs() < 1e-5);
    frame(&mut app, 50);
    assert!((mesh(&app).1 - 0.5).abs() < 1e-5);
    send(Message::EntityLeave(EntityLeave { entity: 7, ..default() }));
    send(enter(9, 40.));
    send(state(8, 100_267_000, 2.));
    frame(&mut app, 50);
    let (fresh, x) = mesh(&app);
    assert_ne!(fresh, original);
    assert!(app.world().get_entity(original).is_err());
    assert_eq!(x, 40.);
    let point = |applied, x, current_translation| {
        let pose = proto::WalkPose { applied, x, current_translation, ..default() };
        EntityComponent { entity: 7, component: Some(Component { r#type: 3, value: pose.encode_to_vec() }) }
    };
    send(state(12, 100_400_000, 40.));
    frame(&mut app, 100);
    send(Message::State(StateDatagram { tick: 15, server_time_us: 100_500_000, values: vec![point(1, 41., true)] }));
    frame(&mut app, 100);
    let Message::State(mut combined) = state(18, 100_600_000, 40.) else { unreachable!() };
    combined.values.insert(0, point(2, 99., true));
    send(Message::State(combined));
    frame(&mut app, 100);
    assert!((mesh(&app).1 - 41.).abs() < 1e-4);
    send(Message::State(StateDatagram { tick: 21, server_time_us: 100_700_000, values: vec![point(3, 99., false)] }));
    frame(&mut app, 100);
    assert!((mesh(&app).1 - 40.).abs() < 1e-4);
    send(state(24, 100_800_000, 40.));
    frame(&mut app, 100);
    assert!((mesh(&app).1 - 40.).abs() < 1e-4);
    tx.send(Net::Closed(String::from("end of trial"))).unwrap();
    frame(&mut app, 16);
    assert!(app.world().get_entity(fresh).is_err());
}
