// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#[path = "late_gateway.rs"]
mod late_gateway;

use std::{
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    time::Duration,
};

use osage_credentials::{Level, TestIssuer};
use osage_sdk::{
    Session, World, connect_websocket, hello,
    v0::{ActionResult, ActionStatus, Role, Tier},
};
use osage_world_paris::{proto, types};
use sha2::{Digest, Sha256};
use tokio::time::{sleep, timeout};

use super::{Region, SERVER, accepted, apply, door_request, fixture, set_door, start, writer};

struct Visit {
    _directory: tempfile::TempDir,
    manifest: PathBuf,
    ledger: PathBuf,
    door: PathBuf,
}

impl Visit {
    fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let manifest = std::env::var_os("OSAGE_ID_TEST_MANIFEST").map(PathBuf::from).unwrap_or_else(|| fixture(root));
        let ledger = root.join("paris.ids");
        osage_server::entity_ids::initialize(&ledger, "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
        Self { manifest, ledger, door: root.join("door.json"), _directory: directory }
    }

    async fn region(&self, name: &str) -> (Region, String, Reader) {
        let (mut process, url) =
            start(&self.manifest, &self.ledger, &self.door, &["--trust-dev-issuer", "--door-region", name]);
        let reader = Reader::connect(&mut process, &url, &self.manifest).await;
        (process, url, reader)
    }

    fn transfer(&self, from: &str, to: &str, epoch: u64) -> Command {
        let mut cmd = Command::new(SERVER);
        cmd.arg("transfer-door")
            .arg(&self.door)
            .args([from, to, &epoch.to_string()])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        cmd
    }
}

struct Reader {
    session: Session,
    world: World,
}

impl Reader {
    async fn connect(process: &mut Region, url: &str, manifest: &Path) -> Self {
        let expected = Sha256::digest(fs::read(manifest).unwrap());
        timeout(Duration::from_secs(15), async {
            let mut session = loop {
                assert!(process.0.try_wait().unwrap().is_none(), "region exited during SDK join");
                if let Ok(session) =
                    connect_websocket(url, hello("handoff-reader", "1", Role::Observer, Tier::T1Minimal)).await
                {
                    break session;
                }
                sleep(Duration::from_millis(20)).await;
            };
            let mut world = World::new(session.welcome());
            loop {
                world.apply(&session.next_message().await.unwrap().unwrap());
                if world.entities().any(|id| {
                    world
                        .get::<proto::World>(id, types::WORLD)
                        .is_some_and(|state| state.manifest_sha256 == expected[..])
                }) {
                    return Self { session, world };
                }
            }
        })
        .await
        .expect("SDK reader joined the same visit manifest")
    }

    // Keep this same session alive across the transfer, including empty-revision ownership changes.
    async fn door(&mut self, owner: &str, epoch: u64, revision: u64, open: bool) -> u64 {
        self.at(Some((owner, epoch)), revision, open).await
    }

    async fn at(&mut self, owner: Option<(&str, u64)>, revision: u64, open: bool) -> u64 {
        let (region, epoch) = owner.unzip();
        timeout(Duration::from_secs(12), async {
            loop {
                let doors: Vec<_> = self
                    .world
                    .entities()
                    .filter_map(|id| {
                        self.world
                            .get::<proto::DoorState>(id, types::DOOR)
                            .filter(|state| state.id == "grenelle-door")
                            .map(|state| (id, state))
                    })
                    .collect();
                assert!(doors.len() <= 1, "one SDK replica published two copies of grenelle-door");
                if let [(id, state)] = doors.as_slice()
                    && state.owner_region.as_deref() == region
                    && state.owner_epoch == epoch
                    && state.revision == revision
                    && state.open == open
                {
                    return *id;
                }
                self.world.apply(&self.session.next_message().await.unwrap().unwrap());
            }
        })
        .await
        .unwrap_or_else(|_| panic!("SDK replica did not reach {owner:?}, revision {revision}, open={open}"))
    }
}

async fn both(readers: (&mut Reader, &mut Reader), owner: &str, epoch: u64, revision: u64, open: bool, id: u64) {
    let (a, b) =
        tokio::join!(readers.0.door(owner, epoch, revision, open), readers.1.door(owner, epoch, revision, open));
    assert_eq!((a, b), (id, id));
}

fn identity(name: &str) -> String {
    TestIssuer::insecure_dev().issue("osage-paris", name, Level::A1, Duration::from_secs(300)).unwrap()
}

fn fenced(result: ActionResult) {
    assert_eq!(result.status(), ActionStatus::Rejected, "{}", result.reason);
    assert!(result.reason.contains("owner"), "expected authority rejection: {}", result.reason);
}

fn committed(output: &Output, epoch: u64) {
    assert!(
        output.status.success(),
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), epoch.to_string());
}

#[tokio::test]
async fn ownership_transfers_fence_two_live_writers_and_old_requests_after_return() {
    let visit = Visit::new();
    let (_a, a_url, mut a_reader) = visit.region("A").await;
    let id = a_reader.door("A", 1, 0, false).await;
    let (_b, b_url, mut b_reader) = visit.region("B").await;
    assert_eq!(b_reader.door("A", 1, 0, false).await, id);
    let alice = identity("alice");
    let mut a = writer(&a_url, &alice).await;
    let mut b = writer(&b_url, &alice).await;
    let mut other = writer(&b_url, &identity("bob")).await;
    let principal = |s: &Session| s.welcome().identity.as_ref().unwrap().per_world_id.clone();
    assert_eq!(principal(&a), principal(&b));
    assert_ne!(principal(&a), principal(&other));

    fenced(apply(&mut other, door_request(id, 1, 0, true, Some(1))).await);
    let original = door_request(id, 1, 0, true, Some(1));
    let opened = accepted(apply(&mut a, original.clone()).await);
    assert_eq!((opened.revision, opened.open), (1, true));
    both((&mut a_reader, &mut b_reader), "A", 1, 1, true, id).await;
    // Simulate a delayed client packet carrying the epoch and revision at intent creation.
    let delayed = door_request(id, 2, 1, false, Some(1));

    // Two independent coordinator processes race the same compare-and-swap.
    let first = visit.transfer("A", "B", 1).spawn().unwrap();
    let second = visit.transfer("A", "B", 1).spawn().unwrap();
    for process in [first, second] {
        committed(&process.wait_with_output().unwrap(), 2);
    }
    both((&mut a_reader, &mut b_reader), "B", 2, 1, true, id).await;
    // A browser retries its original bytes after losing a success reply. Only the
    // current owner can return the historical outcome for this exact operation.
    fenced(apply(&mut a, original.clone()).await);
    assert_eq!(accepted(apply(&mut b, original).await), opened);
    fenced(apply(&mut b, door_request(id, 4, 1, false, Some(1))).await);
    fenced(apply(&mut a, door_request(id, 2, 1, false, Some(2))).await);
    let replay = accepted(apply(&mut b, door_request(id, 1, 0, true, Some(2))).await);
    assert_eq!(replay, opened, "retry must return the original owner, epoch and revision");
    committed(&visit.transfer("B", "A", 2).output().unwrap(), 3);
    assert!(
        !visit.transfer("A", "B", 1).output().unwrap().status.success(),
        "old coordinator request reinstated epoch 2"
    );
    both((&mut a_reader, &mut b_reader), "A", 3, 1, true, id).await;

    // Returning to A at the same revision must still reject its old authority epoch.
    fenced(apply(&mut a, delayed).await);
    let (owner, shadow) = tokio::join!(
        apply(&mut a, door_request(id, 3, 1, false, Some(3))),
        apply(&mut other, door_request(id, 2, 1, false, Some(3)))
    );
    fenced(shadow);
    let closed = accepted(owner);
    assert_eq!((closed.revision, closed.open), (2, false));
    both((&mut a_reader, &mut b_reader), "A", 3, 2, false, id).await;
    println!(
        "Both SDK readers retained door {id} through A@1 -> B@2 -> A@3; both CAS calls confirmed epoch 2 and only the owning writer advanced the revision."
    );
}

#[tokio::test]
async fn owner_and_shadow_recover_on_either_side_of_the_transfer_decision() {
    let visit = Visit::new();
    let (a, a_url, mut old_a) = visit.region("A").await;
    let id = old_a.door("A", 1, 0, false).await;
    let (b, b_url, mut old_b) = visit.region("B").await;
    let alice = identity("recovering-writer");
    let mut original = writer(&a_url, &alice).await;
    let opened = accepted(apply(&mut original, door_request(id, 1, 0, true, Some(1))).await);
    assert_eq!((opened.revision, opened.open), (1, true));
    both((&mut old_a, &mut old_b), "A", 1, 1, true, id).await;

    drop(a); // Kill the source before a durable transfer, leaving B running.
    let mut shadow = writer(&b_url, &alice).await;
    fenced(apply(&mut shadow, door_request(id, 2, 1, false, Some(1))).await);
    let (_a, a_url, mut a_reader) = visit.region("A").await;
    both((&mut a_reader, &mut old_b), "A", 1, 1, true, id).await;

    committed(&visit.transfer("A", "B", 1).output().unwrap(), 2);
    drop(b); // Kill the destination immediately after the transfer, before its first action.
    let mut old_owner = writer(&a_url, &alice).await;
    fenced(apply(&mut old_owner, door_request(id, 2, 1, false, Some(2))).await);
    let (_b, b_url, mut b_reader) = visit.region("B").await;
    both((&mut a_reader, &mut b_reader), "B", 2, 1, true, id).await;
    let mut new_owner = writer(&b_url, &alice).await;
    let closed = accepted(apply(&mut new_owner, door_request(id, 2, 1, false, Some(2))).await);
    assert_eq!((closed.revision, closed.open), (2, false));
    let retried = accepted(apply(&mut new_owner, door_request(id, 1, 0, true, Some(2))).await);
    assert_eq!(retried, opened, "restart must retain the original receipt across the transfer");
    both((&mut a_reader, &mut b_reader), "B", 2, 2, false, id).await;
    println!(
        "Pre-commit source and post-commit destination crashes restored door {id}; both SDK readers agree at B@2 revision 2 and retry returns 1."
    );
}

#[tokio::test]
async fn alternating_static_door_transfers_match_a_single_region() {
    let transfers: u64 =
        std::env::var("OSAGE_DOOR_TRANSFERS").map(|v| v.parse().expect("positive transfer count")).unwrap_or(4);
    assert!(transfers > 0 && transfers < u64::MAX);
    let visit = Visit::new();
    let (_a, a_url, mut a_reader) = visit.region("A").await;
    let id = a_reader.door("A", 1, 0, false).await;
    let (_b, b_url, mut b_reader) = visit.region("B").await;
    assert_eq!(b_reader.door("A", 1, 0, false).await, id);
    let credential = identity("crossing-writer");
    let mut a = writer(&a_url, &credential).await;
    let mut b = writer(&b_url, &credential).await;

    // Run the same accepted input stream through a third, independent Paris process.
    let control = Visit::new();
    let (mut process, url) = start(&control.manifest, &control.ledger, &control.door, &["--trust-dev-issuer"]);
    let mut reference_reader = Reader::connect(&mut process, &url, &control.manifest).await;
    let reference_id = reference_reader.at(None, 0, false).await;
    let mut reference_writer = writer(&url, &credential).await;

    for epoch in 1..=transfers {
        let (from, to, old, new) = if epoch % 2 == 1 { ("A", "B", &mut a, &mut b) } else { ("B", "A", &mut b, &mut a) };
        let revision = epoch - 1;
        let was_open = revision % 2 == 1;
        committed(&visit.transfer(from, to, epoch).output().unwrap(), epoch + 1);
        both((&mut a_reader, &mut b_reader), to, epoch + 1, revision, was_open, id).await;
        let edit = door_request(id, epoch, revision, !was_open, Some(epoch + 1));
        // A rejected shadow action must leave its key available to the owner.
        fenced(apply(old, edit.clone()).await);
        let (changed, reference) =
            tokio::join!(apply(new, edit), set_door(&mut reference_writer, reference_id, epoch, revision, !was_open));
        let changed = accepted(changed);
        assert_eq!((&changed.id, changed.open, changed.revision), (&reference.id, reference.open, reference.revision));
        assert_eq!((reference.open, reference.revision), (!was_open, epoch));
        let ((), actual_id) = tokio::join!(
            both((&mut a_reader, &mut b_reader), to, epoch + 1, reference.revision, reference.open, id),
            reference_reader.at(None, reference.revision, reference.open)
        );
        assert_eq!(actual_id, reference_id);
    }
    println!(
        "{transfers} static door transfers matched the single-region SDK oracle: ID {id}, final epoch {}, revision {transfers}, {} fenced writes.",
        transfers + 1,
        transfers
    );
}

#[cfg(target_os = "linux")]
#[path = "door_transfer_in_flight.rs"]
mod in_flight;

#[cfg(target_os = "linux")]
#[path = "door_route.rs"]
mod route;
