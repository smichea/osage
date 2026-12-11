// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::world::{Audience, Reach, ReplicatedVisibility, SpatialInterest};
use osage_proto::v0::{Role, Tier, TimeSync, server_message::Message};
use osage_sdk::{Session, World as Replica};
use std::net::TcpListener;
use tokio::time::{sleep, timeout};

struct TestWorld {
    scoped: bool,
}
impl Plugin for TestWorld {
    fn build(&self, app: &mut App) {
        app.add_systems(Update, (replace, apply_intent).chain().in_set(RegionSet::World));
    }
}
impl WorldModule for TestWorld {
    fn spatial_interest(&self) -> Option<SpatialInterest> {
        self.scoped.then(|| SpatialInterest { cell_metres: 10.try_into().unwrap(), radius_cells: 0 })
    }
}

fn visible(audience: Audience) -> ReplicatedVisibility {
    ReplicatedVisibility { reach: Reach::Global, audience }
}
fn content(uri: &str) -> Discrete {
    Discrete(BTreeMap::from([(schema::CONTENT_REF, builtin(uri).encode_to_vec())]))
}

#[derive(Resource)]
struct Replace {
    old: Entity,
    owner: u64,
    audience: Audience,
}
fn replace(mut commands: Commands, request: Option<Res<Replace>>) {
    if let Some(request) = request {
        commands.entity(request.old).despawn();
        commands.spawn((
            Replicated(42),
            Transform::default(),
            Owner(request.owner),
            visible(request.audience.clone()),
            content("successor"),
        ));
        commands.remove_resource::<Replace>();
    }
}
fn apply_intent(mut intents: MessageReader<IntentReceived>, mut bodies: Query<&mut Discrete>) {
    for input in intents.read() {
        let mut value = bodies.get_mut(input.entity).unwrap();
        *value = content("moved");
    }
}

// Wait only for receipt at the region. The test controls each subsequent simulation step.
async fn step_input(app: &mut App) {
    while app.world().resource::<Inbox>().incoming.is_empty() {
        sleep(Duration::from_millis(1)).await;
    }
    app.update();
}

async fn drain(app: &mut App, session: &mut Session, replica: &mut Replica) -> Vec<Message> {
    session
        .send(client_message::Message::TimeSync(TimeSync { client_time_us: 17, ..Default::default() }))
        .await
        .unwrap();
    step_input(app).await;
    let mut events = Vec::new();
    loop {
        let message = session.next_message().await.unwrap().unwrap();
        if matches!(message.message,Some(Message::TimeSync(v)) if v.client_time_us==17) {
            return events;
        }
        replica.apply(&message);
        if let Some(event @ (Message::EntityEnter(_) | Message::EntityLeave(_))) = message.message {
            events.push(event);
        }
    }
}

async fn exercise(scoped: bool) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    let (gateway, region) = osage_region_link::in_process();
    let world = TestWorld { scoped };
    let mut app = app(region, 30, Schema::new(&world), world, false, Default::default());
    let mut old_content = content("original");
    old_content.0.insert(schema::CONTROLLER, components::Controller::default().encode_to_vec());
    let old =
        app.world_mut().spawn((Replicated(42), Transform::default(), visible(Audience::Everyone), old_content)).id();
    app.update();
    let gateway = crate::spawn_gateway(listener, crate::Config::default(), gateway).unwrap();
    let mut session =
        osage_sdk::connect_websocket(&url, osage_sdk::hello("replacement", "1", Role::Player, Tier::T0Headless))
            .await
            .unwrap();
    let mut replica = Replica::new(session.welcome());
    step_input(&mut app).await;
    drain(&mut app, &mut session, &mut replica).await;
    let uri = |world: &Replica| world.get::<components::ContentRef>(42, types::CONTENT_REF).map(|v| v.uri);
    assert_eq!(uri(&replica).as_deref(), Some("original"));
    assert!(replica.get::<components::Controller>(42, types::CONTROLLER).is_some());

    let owner = session.welcome().session_id;
    app.insert_resource(Replace { old, owner, audience: Audience::Everyone });
    app.update();
    let replacement_tick = app.world().resource::<Tick>().0;
    let events = drain(&mut app, &mut session, &mut replica).await;
    assert_eq!(uri(&replica).as_deref(), Some("successor"), "replacement lifecycle {events:?}");
    assert!(replica.get::<components::Controller>(42, types::CONTROLLER).is_none());
    let admitted = if scoped {
        assert_eq!(events.len(), 1);
        &events[0]
    } else {
        assert_eq!(events.len(), 2);
        assert!(
            matches!(&events[0], Message::EntityLeave(l) if l.entity == 42 && l.reason() == LeaveReason::Destroyed)
        );
        &events[1]
    };
    assert!(matches!(admitted, Message::EntityEnter(e) if e.entity == 42 && e.snapshot_tick == Some(replacement_tick)));

    session.send(osage_sdk::intent(1, 42, schema::TRANSFORM, &components::Transform::default())).await.unwrap();
    step_input(&mut app).await;
    drain(&mut app, &mut session, &mut replica).await;
    assert_eq!(uri(&replica).as_deref(), Some("moved"), "intent must route to the successor");

    if scoped {
        let old = app.world_mut().query::<(Entity, &Replicated)>().single(app.world()).unwrap().0;
        app.insert_resource(Replace { old, owner, audience: Audience::Sessions(Default::default()) });
        app.update();
        let events = drain(&mut app, &mut session, &mut replica).await;
        assert!(
            matches!(events.as_slice(), [Message::EntityLeave(l)] if l.entity == 42 && l.reason() == LeaveReason::Permission)
        );
        assert!(uri(&replica).is_none());
    }
    drop(session);
    drop(app);
    gateway.join().unwrap();
}

#[tokio::test]
async fn sdk_observes_public_same_tick_replacement_and_later_input() {
    timeout(Duration::from_secs(8), exercise(false)).await.unwrap();
}
#[tokio::test]
async fn sdk_observes_scoped_same_tick_replacement_later_input_and_revocation() {
    timeout(Duration::from_secs(8), exercise(true)).await.unwrap();
}
