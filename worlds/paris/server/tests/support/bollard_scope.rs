// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use crate::bollard::{request, with_bollard};
use osage_world_paris::bollard::TYPE;
use prost::Message as _;

// Count the actual reliable Enter/Leave edges while applying the same SDK stream to the replica.
async fn observe(peer: &mut Peer, tick: u64, target: u64, edges: &mut Vec<(bool, u64)>) {
    timeout(Duration::from_secs(8), async {
        while peer.world.tick() < tick {
            let packet = peer.session.next_message().await.unwrap().unwrap();
            match &packet.message {
                Some(server_message::Message::EntityLeave(leave)) if leave.entity == target => {
                    edges.push((false, target))
                }
                Some(server_message::Message::EntityEnter(enter)) if enter.entity == target => {
                    let ty = peer.world.types().id(TYPE).unwrap();
                    let value =
                        enter.components.iter().find(|c| c.r#type == ty).expect("returning snapshot has bollard state");
                    let state = proto::BollardState::decode(value.value.as_slice()).unwrap();
                    assert!(state.detached && state.revision == 1);
                    edges.push((true, target));
                }
                _ => (),
            }
            peer.world.apply(&packet);
        }
    })
    .await
    .expect("scoped SDK did not finish the released ticks");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn bollard_leaves_interest_and_returns_detached_on_the_original_player_socket() {
    let actual = std::env::var_os("OSAGE_BOLLARD_TEST_MANIFEST").map(PathBuf::from);
    let mut site = Trial::with_manifest(|root| actual.clone().unwrap_or_else(|| with_bollard(root, [-1.0, 0., 1.0])));
    let store = site._directory.path().join("bollard");
    let (_server, mut peer, _) = site
        .start_with(None, "scoped-bollard", |cmd| {
            cmd.arg("--visit-spatial-interest").arg("--visit-bollard-store").arg(&store);
        })
        .await;
    site.release_through(site.tick + 2);
    peer.at(site.tick).await;
    let actor = peer.actor(&peer.identity);
    let target = peer.world.entities().find(|id| peer.world.get::<proto::BollardState>(*id, TYPE).is_some()).unwrap();
    assert_ne!(target, actor);
    peer.session.send(client_message::Message::ActionRequest(request(target, 1, 0))).await.unwrap();
    peer.ingress_barrier().await;
    site.release_through(site.tick + 2);
    peer.at(site.tick).await;
    assert!(peer.world.get::<proto::BollardState>(target, TYPE).unwrap().detached);
    let committed = fs::read(&store).unwrap();
    let mut seq = 1;
    let mut edges = Vec::new();
    let spawn = peer.world.get::<components::Transform>(actor, core::TRANSFORM).unwrap().translation.unwrap();
    let mut route = vec![[spawn.x, spawn.z]];
    if let Some(path) = actual {
        let manifest: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        let route_path =
            path.parent().unwrap().parent().unwrap().join(manifest["files"]["route"]["path"].as_str().unwrap());
        let cooked: serde_json::Value = serde_json::from_slice(&fs::read(route_path).unwrap()).unwrap();
        for station in cooked["route"].as_array().expect("cooked route stations").iter().skip(1) {
            let xz = &station["xz"];
            route.push([xz[0].as_f64().unwrap() as f32, xz[1].as_f64().unwrap() as f32]);
        }
    } else {
        route.push([spawn.x + 38., spawn.z]);
    }
    let mut pos = [spawn.x, spawn.z];
    let mut coords = Vec::new();
    for returning in [false, true] {
        let mut traversed = 0;
        'stations: for (index, goal) in route.iter().enumerate().skip(1) {
            loop {
                assert!(seq < 5000, "movement failed to converge from {pos:?} to station {goal:?}");
                let dx = goal[0] - pos[0];
                let dz = goal[1] - pos[1];
                let dist = dx.hypot(dz);
                if dist < 0.03 {
                    break;
                }
                const STEP: f32 = osage_world_paris::walk::RUN / 60.;
                let n = ((dist / (2. * STEP)).ceil() as usize).clamp(1, 12) * 2;
                let amplitude = (dist / (STEP * n as f32)).min(1.);
                let input = proto::Stroll {
                    right: amplitude * dx / dist,
                    forward: -amplitude * dz / dist,
                    heading: 0.,
                    run: true,
                };
                peer.steps(actor, seq, &vec![input; n]).await;
                seq += n as u64;
                site.release_through(site.tick + n as u64 / 2);
                observe(&mut peer, site.tick, target, &mut edges).await;
                let (walk, _) = peer.pose(actor);
                assert_eq!(walk.applied, seq - 1, "continuous ownership of every walking input");
                assert!(
                    (walk.x - pos[0]).hypot(walk.z - pos[1]) > 0.01,
                    "blocked between {pos:?} and {goal:?} at {walk:?}"
                );
                pos = [walk.x, walk.z];
                if peer.world.entities().any(|id| id == target) == returning {
                    coords.push(pos);
                    traversed = index;
                    break 'stations;
                }
            }
        }
        assert_ne!(traversed, 0, "failed to walk across the interest boundary on the mapped route ending at {pos:?}");
        route.truncate(traversed);
        route.push(pos);
        route.reverse();
    }
    assert_eq!(edges, [(false, target), (true, target)]);
    assert_eq!(fs::read(store).unwrap(), committed);
    println!(
        "scoped bollard {target} left then re-entered at revision 1, actor {actor}, steps {}, observed positions {coords:?}",
        seq - 1
    );
}
