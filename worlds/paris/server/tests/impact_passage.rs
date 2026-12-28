// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#![cfg(feature = "road-animation")]

#[allow(dead_code, reason = "use the production loader for a local passage manifest")]
#[path = "../src/visit.rs"]
mod mapped;

use osage_sdk::{
    World,
    v0::{ActionRequest, Role, client_message},
};
use osage_server::world::{Harness, SessionKind};
use osage_world_paris::{
    FixedParisWalk, ParisWorld, SpatialParis, TICK_HZ, Walkers,
    door::DoorStore,
    proto,
    road_vehicle::impact::animation::{
        acoustics::{DoorPath, PassageGraph},
        replica::{ImpactVisit, PASSAGE, Passage},
    },
    types,
};
use prost::Message;
use std::sync::Arc;

#[test]
#[ignore = "uses OSAGE_TEST_PASSAGE_MANIFEST from the local courtyard cook"]
fn mapped_passage_arrives_with_the_door() {
    let path = std::env::var_os("OSAGE_TEST_PASSAGE_MANIFEST").expect("courtyard manifest");
    let (visit, _) = mapped::load_with_road(std::path::Path::new(&path), true).unwrap();
    let recipe = visit.acoustics.unwrap();
    let value: serde_json::Value = serde_json::from_slice(&recipe).unwrap();
    use osage_server::world::bevy::math::Vec3;
    let courtyard: [f32; 3] = serde_json::from_value(value["source_m"].clone()).unwrap();
    assert!(visit.walk.paving_at(Vec3::from_array(courtyard) - Vec3::Y * 1.5));
    let dir = tempfile::tempdir().unwrap();
    let door =
        DoorStore::open(dir.path().join("door.json")).unwrap().at_hinge(visit.hinge).with_acoustics(&recipe).unwrap();
    let street = ParisWorld {
        walk: Arc::new(visit.walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 1.,
        door: Some(door),
        manifest_sha256: Some(visit.digest),
    };
    let mut region = Harness::new(FixedParisWalk(ImpactVisit(SpatialParis(street))), TICK_HZ);
    let (writer, mut feed) = region.join_with_identity(SessionKind::Human, Role::Player, "passage", true);
    let mut client = World::new(&region.welcome());
    region.run(2);
    while let Ok(m) = feed.try_recv() {
        client.apply(&m);
    }
    let (id, door) =
        client.entities().find_map(|e| client.get::<proto::DoorState>(e, types::DOOR).map(|d| (e, d))).unwrap();
    let passage = client.get::<Passage>(id, PASSAGE).unwrap();
    assert_eq!(door.id, passage.door_id);
    let geometry = DoorPath::new(&passage).unwrap();
    let source = serde_json::from_value(value["source_m"].clone()).unwrap();
    let eye = serde_json::from_value(value["listener_m"].clone()).unwrap();
    assert_eq!(geometry.energy(source, eye, false), [0.25, 0.04, 0.0025]);
    assert_eq!(geometry.energy(source, eye, true), [1.; 3]);
    println!("{} entity {id}, {} bytes", door.id, prost::Message::encoded_len(&passage));

    let Some(exit) = value.get("exit") else {
        assert!(passage.exit.is_none());
        return;
    };
    let arrival: [f64; 3] = serde_json::from_value(exit["listener_m"].clone()).unwrap();
    let mut graph = PassageGraph::default();
    let mut states = Vec::new();
    for revision in 0..=2 {
        let open = revision == 1;
        if revision != 0 {
            let set = proto::DoorSet {
                id: door.id.clone(),
                open: Some(open),
                expected_revision: Some(revision - 1),
                incarnation: "passage-test".into(),
                ..Default::default()
            };
            region.send(
                writer,
                client_message::Message::ActionRequest(ActionRequest {
                    request_id: revision,
                    target: id,
                    action: osage_world_paris::door::SET.into(),
                    arguments: set.encode_to_vec(),
                }),
            );
            region.run(2);
            while let Ok(message) = feed.try_recv() {
                client.apply(&message);
            }
        }
        let state = client.get::<proto::DoorState>(id, types::DOOR).unwrap();
        assert_eq!((state.revision, state.open), (revision, open));
        assert_eq!(client.get::<Passage>(id, PASSAGE).unwrap(), passage);
        states.push(state.encode_to_vec());
        graph.replace(id, &passage, state.open).unwrap();
        let route = graph.route(source.into(), arrival.into());
        assert!(route.complete);
        assert_eq!(route.doors, [id]);
        assert_eq!(route.energy, if open { [1.; 3] } else { [0.25, 0.04, 0.0025] });
        let direct = std::array::from_fn::<_, 3, _>(|i| source[i] - arrival[i]);
        assert!(route.relative.distance(direct.into()) < 1e-4);
        println!("revision {revision}, {:.6} m, bands {:?}", route.relative.length(), route.energy);
    }
    if let Some(path) = std::env::var_os("OSAGE_TEST_PASSAGE_REPLAY") {
        let record = serde_json::json!({
            "entity": id.to_string(), "passage": passage.encode_to_vec(),
            "states": states, "source":source, "arrival":arrival
        });
        std::fs::write(path, serde_json::to_vec(&record).unwrap()).unwrap();
    }
}

#[test]
fn players_agree_on_the_support_at_each_stride() {
    stride_trial("OSAGE_TEST_HEEL_REPLAY", -2., 8, |_| false);
}

#[test]
fn players_agree_on_running_contacts() {
    stride_trial("OSAGE_TEST_RUN_REPLAY", -6., 10, |_| true);
}

#[test]
fn players_agree_across_four_pace_changes() {
    stride_trial("OSAGE_TEST_MIXED_REPLAY", -5., 9, |i| matches!(i, 18..42 | 66..96));
}

fn stride_trial(output: &str, start: f32, expected: usize, running: impl Fn(u64) -> bool) {
    use osage_server::world::bevy::math::{Vec2, Vec3};
    use osage_world_paris::{
        road_vehicle::impact::animation::replica::{FOOTFALL, Footfall},
        walk::Walk,
    };
    let surface = |left: i32, right: i32, kind: &str| {
        serde_json::json!({
            "positions":[left,0,-12,right,0,-12,right,0,12,left,0,12],
            "indices":[0,2,1,0,3,2],"footstepMaterial":kind
        })
    };
    let bytes = serde_json::to_vec(
        &serde_json::json!({"scene_sha256":"scene","shapes":[surface(-12,0,"asphalt"),surface(0,12,"paving")]}),
    )
    .unwrap();
    let walk = Walk::new(0.5, 60, 60, Vec2::splat(-15.), vec![0.; 3600], Vec3::new(start, 0., 0.))
        .with_footstep_materials(&bytes, "scene")
        .unwrap();
    let street = ParisWorld {
        walk: Arc::new(walk),
        walkers: Walkers::default(),
        light_port: 0,
        horizon: 0.,
        door: None,
        manifest_sha256: None,
    };
    let mut region = Harness::new(FixedParisWalk(ImpactVisit(SpatialParis(street))), TICK_HZ);
    let (writer, a) = region.join(SessionKind::Human, Role::Player, "alice");
    let (_, b) = region.join(SessionKind::Human, Role::Player, "bob");
    let mut views = [a, b].map(|feed| (feed, World::new(&region.welcome()), Vec::<Footfall>::new()));
    let mut delivery = Vec::new();
    let stroll = region.schema().id(types::STROLL).unwrap();
    for i in 0..130 {
        if i % 6 == 5 {
            let actor = views[0].1.controlled_by("alice").unwrap();
            region.send(
                writer,
                osage_sdk::intent(
                    i,
                    actor,
                    stroll,
                    &proto::Stroll { right: 1., run: running(i - 5), ..Default::default() },
                ),
            );
        }
        region.run(1);
        for (index, (feed, world, hits)) in views.iter_mut().enumerate() {
            while let Ok(m) = feed.try_recv() {
                if index == 1 {
                    delivery.push(m.encode_to_vec());
                }
                world.apply(&m);
            }
            let Some(actor) = world.controlled_by("alice") else { continue };
            if let Some(hit) = world.get::<Footfall>(actor, FOOTFALL)
                && hits.last().is_none_or(|last| last.tick != hit.tick)
            {
                assert_eq!(hit.sequence, hits.len() as u32 + 1);
                assert_eq!(hit.paving, hit.feet_m[0] > 0.);
                hits.push(hit);
            }
        }
    }
    let hits = &views[0].2;
    eprintln!("footfalls {hits:?}");
    assert_eq!(hits, &views[1].2);
    assert!(hits.iter().any(|h| h.paving) && hits.iter().any(|h| !h.paving));
    assert_eq!(hits.len(), expected);
    if let Some(path) = std::env::var_os(output) {
        std::fs::write(
            path,
            serde_json::to_vec(
                &serde_json::json!({"welcome":region.welcome().encode_to_vec(),"delivery":delivery,"packets":hits.iter().map(Message::encode_to_vec).collect::<Vec<_>>()}),
            )
            .unwrap(),
        )
        .unwrap();
    }
}
