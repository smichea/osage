// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Public SDK images of a split pair, alongside the same two inputs on a single Paris region.
use super::{Peer, Region, SERVER, Trial, visit};
use osage_sdk::{components, types as core, v0::Role};
use osage_server::world::bevy::math::{Vec2, Vec3, Vec3Swizzles};
use osage_world_paris::{
    proto, types,
    walk::{RADIUS, Stride, WALK},
    walk_steps::DT,
};
use std::{
    collections::BTreeSet,
    net::{SocketAddr, TcpListener},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::Duration,
};
use tokio::time::timeout;

#[allow(dead_code, reason = "the contact oracle only uses the production bundle loader's verified walk grid")]
#[path = "../../src/visit.rs"]
mod mapped;

struct ContactTrial {
    a_process: Region,
    b_process: Region,
    r_process: Region,
    a: Peer,
    b: Peer,
    b_observer: Peer,
    ra: Peer,
    rb: Peer,
    actors: [u64; 2],
    reference_actors: [u64; 2],
    reference_journal: PathBuf,
    sequence: u64,
    // The processes release their journals before their temporary directory is removed.
    site: Trial,
}

fn launch(site: &Trial, region: &str, journal: &Path, ledger: &Path) -> (Region, SocketAddr) {
    launch_config(site, region, journal, ledger, None)
}

fn launch_config(
    site: &Trial,
    region: &str,
    journal: &Path,
    ledger: &Path,
    walker_store: Option<&Path>,
) -> (Region, SocketAddr) {
    let address = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap();
    let mut cmd = visit(&site.manifest);
    if let Some(store) = walker_store {
        cmd.args(["--visit-walker-region", region, "--visit-walker-store"]).arg(store);
    }
    cmd.args(["--visit-fixed-walk", "--trust-dev-issuer", "--region-tick-file"])
        .arg(&site.clock)
        .arg("--entity-id-ledger")
        .arg(ledger)
        .args(["--visit-contact-region", region, "--visit-contact-store"])
        .arg(journal)
        .args(["--listen", &address.to_string()]);
    (Region(cmd.stdout(Stdio::null()).spawn().unwrap()), address)
}

fn position(peer: &Peer, id: u64) -> Vec3 {
    let at = peer.world.get::<components::Transform>(id, core::TRANSFORM).unwrap().translation.unwrap();
    Vec3::new(at.x, at.y, at.z)
}

fn projection(peer: &Peer) -> proto::ContactState {
    let world: Vec<_> =
        peer.world.entities().filter(|&id| peer.world.get::<proto::World>(id, types::WORLD).is_some()).collect();
    assert_eq!(world.len(), 1, "one regional world entity");
    peer.world.get(world[0], types::CONTACT).expect("public discrete contact projection on world")
}

impl ContactTrial {
    async fn new() -> Self {
        Self::configured(false).await
    }

    async fn configured(handoff: bool) -> Self {
        let site = Trial::new();
        let walker_file = site.record.with_file_name("mobility.json");
        let walker_store = handoff.then_some(walker_file.as_path());
        let reference_journal = site.record.with_file_name("reference-contact.json");
        let (mut a_process, address_a) = launch_config(&site, "A", &site.record, &site.ledger, walker_store);
        let (mut r_process, address_r) = launch(&site, "R", &reference_journal, &site.control_ledger);
        let (a, ra) = tokio::join!(
            Peer::connect(&mut a_process, address_a, Role::Player, "left"),
            Peer::connect(&mut r_process, address_r, Role::Player, "left")
        );
        // Reserve B session 1 without spawning another body. The right player then matches R's session 2 spawn.
        let (mut b_process, address_b) = launch_config(&site, "B", &site.record, &site.ledger, walker_store);
        let b_observer = Peer::connect(&mut b_process, address_b, Role::Observer, "watch").await;
        let (b, rb) = tokio::join!(
            Peer::connect(&mut b_process, address_b, Role::Player, "right"),
            Peer::connect(&mut r_process, address_r, Role::Player, "right")
        );
        let mut trial = Self {
            site,
            a_process,
            b_process,
            r_process,
            a,
            b,
            b_observer,
            ra,
            rb,
            actors: [0; 2],
            reference_actors: [0; 2],
            reference_journal,
            sequence: 0,
        };
        trial.advance().await;
        for process in [&mut trial.a_process, &mut trial.b_process, &mut trial.r_process] {
            assert!(process.0.try_wait().unwrap().is_none(), "all three Paris worlds admitted the players");
        }
        trial.actors = [trial.a.actor(&trial.a.identity), trial.b.actor(&trial.b.identity)];
        trial.reference_actors = [trial.ra.actor(&trial.ra.identity), trial.rb.actor(&trial.rb.identity)];
        assert!(trial.actors[0] < trial.actors[1] && trial.reference_actors[0] < trial.reference_actors[1]);
        for (id, reference) in trial.actors.into_iter().zip(trial.reference_actors) {
            let peer = if id == trial.actors[0] { &trial.a } else { &trial.b };
            assert_eq!(position(peer, id), position(&trial.ra, reference), "identical SDK admission pose");
        }
        trial
    }

    async fn advance(&mut self) {
        self.site.release();
        let t = self.site.tick;
        tokio::join!(self.a.at(t), self.b.at(t), self.ra.at(t), self.rb.at(t));
    }

    async fn inputs(&mut self, left: &[proto::Stroll], right: &[proto::Stroll]) {
        assert_eq!(left.len(), right.len());
        let first = self.sequence + 1;
        tokio::join!(
            self.a.steps(self.actors[0], first, left),
            self.b.steps(self.actors[1], first, right),
            self.ra.steps(self.reference_actors[0], first, left),
            self.rb.steps(self.reference_actors[1], first, right)
        );
        self.sequence += left.len() as u64;
    }

    fn reference_feet(&self) -> [Vec3; 2] {
        self.reference_actors.map(|id| position(&self.ra, id))
    }

    fn check_feet(&self, last: u64) {
        for (i, peer) in [&self.a, &self.b].into_iter().enumerate() {
            let control = self.ra.pose(self.reference_actors[i]);
            assert_eq!(control.0.applied, last);
            assert_eq!(peer.pose(self.actors[i]), control, "body {i} at {}", self.site.tick);
            assert_eq!(self.rb.pose(self.reference_actors[i]), control);
        }
    }

    async fn position(&mut self, lateral: f32) {
        let start = self.reference_feet().map(|p| p.xz());
        let centre = (start[0] + start[1]) * 0.5;
        let targets = [centre - Vec2::X * 0.32, centre + Vec2::new(0.32, lateral)];
        for _ in 0..60 {
            let actual = self.reference_feet();
            let delta = [0, 1].map(|i| targets[i] - actual[i].xz());
            if delta.iter().all(|d| d.length() < 0.0001) {
                return;
            }
            let [left, right] = delta.map(|d| {
                let v = (d / (2. * DT * WALK)).clamp_length_max(1.);
                [proto::Stroll { right: v.x, forward: -v.y, ..Default::default() }; 2]
            });
            self.inputs(&left, &right).await;
            self.advance().await;
            self.check_feet(self.sequence);
        }
        panic!("SDK players could not reach contact fixture positions {targets:?}");
    }

    fn register(&self) {
        for (journal, ids, regions) in
            [(&self.site.record, self.actors, ["A", "B"]), (&self.reference_journal, self.reference_actors, ["R", "R"])]
        {
            let result = Command::new(SERVER)
                .arg("contact-pair")
                .arg(journal)
                .args([
                    &ids[0].to_string(),
                    regions[0],
                    &ids[1].to_string(),
                    regions[1],
                    &(self.site.tick + 1).to_string(),
                ])
                .output()
                .unwrap();
            assert!(result.status.success(), "contact-pair: {}", String::from_utf8_lossy(&result.stderr));
        }
    }

    async fn approach(&mut self) {
        let left: Vec<_> = (1..=12).map(|n| command(n, 0)).collect();
        let right: Vec<_> = (1..=12).map(|n| command(n, 1)).collect();
        self.inputs(&left, &right).await;
    }
}

fn command(step: u64, body: usize) -> proto::Stroll {
    let inward = if body == 0 { 1. } else { -1. };
    proto::Stroll { right: if step <= 7 { inward } else { -inward }, ..Default::default() }
}

async fn episode(lateral: f32) {
    let mut c = ContactTrial::new().await;
    c.position(lateral).await;
    let grid = mapped::load(&c.site.manifest).unwrap().walk;
    let mut feet = c.reference_feet();
    let mut inside = false;
    let mut expected = Vec::new();
    let mut histories: [Vec<proto::ContactEvent>; 2] = Default::default();
    let first = c.site.tick + 1;
    c.register();
    c.approach().await;
    for frame in 0..6 {
        c.advance().await;
        c.check_feet(c.sequence - 12 + (frame + 1) * 2);
        for substep in 1..=2 {
            let sequence = frame * 2 + substep;
            for (body, at) in feet.iter_mut().enumerate() {
                *at = grid.step(*at, &Stride { right: command(sequence, body).right, ..Default::default() }, DT);
            }
            assert!((feet[0].y - feet[1].y).abs() < 1.);
            let touching = feet[0].xz().distance(feet[1].xz()) <= 2. * RADIUS;
            if touching != inside {
                expected.push((if touching { "begin" } else { "end" }, c.site.tick, substep as u32));
                inside = touching;
            }
        }
        assert_eq!(feet, c.reference_feet(), "two normal grid substeps match mono-region SDK feet");
        let split = projection(&c.a);
        let control = projection(&c.ra);
        assert_eq!(split, projection(&c.b), "two regional sockets at {}", c.site.tick);
        assert_eq!(control, projection(&c.rb));
        for ((image, ids, solver), history) in
            [(&split, c.actors, "A"), (&control, c.reference_actors, "R")].into_iter().zip(&mut histories)
        {
            assert!(image.events.starts_with(history), "changed the ID or content of an existing {solver} receipt");
            history.clone_from(&image.events);
            if inside {
                assert_eq!(image.episode_id, image.events[0].episode_id);
            }
            assert_eq!(image.actors, ids);
            assert_eq!((image.through_tick, image.through_substep), (c.site.tick, 2));
            assert_eq!(image.phase, "resolved");
            assert_eq!(image.inside, Some(inside));
            let transitions: Vec<_> = image.events.iter().map(|e| (e.kind.as_str(), e.tick, e.substep)).collect();
            assert_eq!(transitions, expected);
            let unique: BTreeSet<_> = image.events.iter().map(|e| e.event_id.as_str()).collect();
            assert_eq!(unique.len(), image.events.len());
            for (index, e) in image.events.iter().enumerate() {
                assert_eq!(e.revisions, vec![index as u64 + 1; 2]);
                assert!(!e.event_id.is_empty() && !e.episode_id.is_empty());
                assert_eq!(e.episode_id, image.events[0].episode_id);
                assert_eq!(e.solver, solver);
                assert!(e.solver_generation > 0);
            }
        }
        assert_eq!(split.revisions, vec![expected.len() as u64; 2]);
        assert_eq!(split.revisions, control.revisions);
        assert_eq!(
            split.events.iter().map(|e| &e.revisions).collect::<Vec<_>>(),
            control.events.iter().map(|e| &e.revisions).collect::<Vec<_>>()
        );
    }
    if lateral == 0. {
        assert_eq!(expected, [("begin", first + 2, 2), ("end", first + 4, 1)]);
    } else {
        assert!(expected.is_empty());
    }
    println!(
        "pair {:?}, same SDK poses on 6 ticks, geometric contact transitions {expected:?}, lateral {lateral} m",
        c.actors
    );
}

#[tokio::test]
async fn split_contact_matches_both_sdk_replicas_and_one_region() {
    episode(0.).await;
}

#[tokio::test]
async fn split_near_miss_matches_both_sdk_replicas_and_one_region() {
    episode(0.26).await;
}

async fn leave(peer: &mut Peer) {
    peer.session.send(osage_sdk::v0::client_message::Message::Goodbye(Default::default())).await.unwrap();
    timeout(Duration::from_secs(5), async { while let Some(Ok(_)) = peer.session.next_message().await {} })
        .await
        .expect("gateway acknowledged player departure while clock was held");
}

async fn unresolved(peer: &mut Peer, tick: u64) -> proto::ContactState {
    timeout(Duration::from_secs(8), async {
        loop {
            let image = peer.world.entities().find_map(|id| peer.world.get::<proto::ContactState>(id, types::CONTACT));
            if let Some(image) =
                image.filter(|s| s.through_tick == tick && s.through_substep == 2 && s.phase == "unresolved")
            {
                return image;
            }
            let message = peer.session.next_message().await.unwrap().unwrap();
            peer.world.apply(&message);
        }
    })
    .await
    .expect("explicit absence published to the remaining SDK connection")
}

#[tokio::test]
async fn a_missing_player_image_cannot_end_a_known_contact() {
    let mut c = ContactTrial::new().await;
    c.position(0.).await;
    c.register();
    c.approach().await;
    // Stop the operator clock immediately after the begin (sixth movement input).
    for _ in 0..3 {
        c.advance().await;
    }
    c.b_observer.at(c.site.tick).await;
    let prior = projection(&c.a);
    let reference = projection(&c.ra);
    assert_eq!(prior, projection(&c.b_observer));
    assert_eq!(prior.events.len(), 1);
    assert_eq!(prior.events[0].kind, "begin");
    assert_eq!(prior.inside, Some(true));
    tokio::join!(leave(&mut c.b), leave(&mut c.rb));
    c.site.release();
    let t = c.site.tick;
    let (a, b, r) = tokio::join!(unresolved(&mut c.a, t), unresolved(&mut c.b_observer, t), unresolved(&mut c.ra, t));
    assert_eq!(a, b);
    for (now, old) in [(&a, &prior), (&r, &reference)] {
        assert!(now.inside.is_none() && now.episode_id.is_empty());
        assert!(!now.reason.is_empty());
        assert_eq!(now.revisions, old.revisions);
        assert_eq!(now.events, old.events, "absence cannot fabricate separation");
    }
    println!("pair {:?}: explicit missing image at {t}/2, preserved one begin and both revisions", c.actors);
}

#[path = "contact_faults.rs"]
mod faults;

#[cfg(target_os = "linux")]
#[path = "contact_saturation.rs"]
mod saturation;

#[path = "contact_migration.rs"]
mod migration;
