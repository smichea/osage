// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Same-host trial. Paris binds a verdict to journal bytes at dispatch.
//! An intervening save may finish before the gateway receives the verdict.
mod browser;
use super::super::writer::{Capability, Peer};
use super::*;
pub(in crate::outbox) use browser::{browser_walk, door_recovery};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, TryLockError},
    io::{BufRead, BufReader, Read, Write},
    os::unix::fs::MetadataExt,
    path::PathBuf,
    process::{Command, Stdio},
    time::Duration,
};

impl Pending {
    pub(in crate::outbox::advisory) fn payload_digest(&self) -> [u8; 32] {
        Sha256::new()
            .chain_update(self.pose_type.to_le_bytes())
            .chain_update((self.public_pose.len() as u64).to_le_bytes())
            .chain_update(&self.public_pose)
            .chain_update(&self.private)
            .finalize()
            .into()
    }
}

#[derive(Clone)]
pub(in crate::outbox::advisory) struct Approval {
    journal: PathBuf,
    lease: PathBuf,
}

pub(in crate::outbox::advisory) enum Failure {
    Sample,
    Home,
}

impl Approval {
    // A rename after verification invalidates the sample. Keeping the old
    // file open prevents inode reuse until this comparison completes.
    pub(in crate::outbox::advisory) fn check(&self, verified: File) -> Result<File, Failure> {
        let mut path = self.journal.as_os_str().to_owned();
        path.push(".transaction.lock");
        let guard = File::open(path).map_err(|_| Failure::Sample)?;
        guard.try_lock_shared().map_err(|_| Failure::Sample)?;
        let current = fs::metadata(&self.journal).map_err(|_| Failure::Sample)?;
        let pinned = verified.metadata().map_err(|_| Failure::Sample)?;
        if (current.dev(), current.ino()) != (pinned.dev(), pinned.ino()) {
            return Err(Failure::Sample);
        }
        let lease = File::open(&self.lease).map_err(|_| Failure::Home)?;
        match lease.try_lock() {
            Err(TryLockError::WouldBlock) => Ok(guard),
            _ => Err(Failure::Home),
        }
    }
}

impl Gate {
    // A slow read never owns the slot or the transaction. Only the exact
    // sample that requested the read may collect the verified file.
    async fn verify_journal(&self, grant: Grant, tick: u64, before: impl FnOnce() + Send + 'static) -> bool {
        let Confirmation::SharedJournal(approval) = &self.1 else { return false };
        let current = |slot: &Slot| {
            slot.active == Some(grant)
                && slot.latest == Some(tick)
                && (slot.ready == Some(tick) || slot.pending.is_some())
        };
        let (version, payload) = {
            let mut slot = self.0.lock().unwrap();
            if !current(&slot) {
                return false;
            }
            let Some(version) = slot.journal_version.take() else { return false };
            let Some(payload) = slot.payload else { return false };
            (version, payload)
        };
        let path = approval.journal.clone();
        let verified = tokio::task::spawn_blocking(move || {
            before();
            let mut file = File::open(path).ok()?;
            let mut hash = Sha256::new();
            let mut buffer = [0; 8192];
            loop {
                let size = file.read(&mut buffer).ok()?;
                if size == 0 {
                    break;
                }
                hash.update(&buffer[..size]);
            }
            let bound = Sha256::new().chain_update(hash.finalize()).chain_update(payload).finalize();
            (bound[..] == version).then_some(file)
        })
        .await
        .unwrap();
        let mut slot = self.0.lock().unwrap();
        if !current(&slot) {
            return false;
        }
        slot.verified = verified;
        slot.verified.is_some()
    }
}

// Keep the blocking reader parked until the same socket has received
// its public frame. The writer must also be free to save in this interval.
async fn while_reading(
    gate: &Gate,
    peer: &mut Peer,
    grant: Grant,
    tick: u64,
    delivery: Delivery,
    writer: &File,
    retire: bool,
) -> Pending {
    let (started, waiting) = tokio::sync::oneshot::channel();
    let (release, parked) = std::sync::mpsc::channel();
    let verify = gate.verify_journal(grant, tick, move || {
        started.send(()).unwrap();
        parked.recv_timeout(Duration::from_secs(5)).unwrap();
    });
    let public = async {
        waiting.await.unwrap();
        writer.try_lock().unwrap();
        writer.unlock().unwrap();
        let held = peer.public(gate, delivery).await;
        if retire {
            gate.revoke(grant);
        }
        release.send(()).unwrap();
        held
    };
    let (verified, held) = tokio::join!(verify, public);
    assert_eq!(verified, !retire);
    held
}

#[tokio::test]
#[ignore = "requires OSAGE_PARIS_WORLD_TEST pointing to the Paris world test executable"]
async fn approval_crosses_home_exit() {
    let binary = std::env::var_os("OSAGE_PARIS_WORLD_TEST").unwrap();
    let root = std::env::temp_dir().join(format!("osage-live-approval-{}", std::process::id()));
    fs::create_dir(&root).unwrap();
    let (owner, _) =
        exercise(Grant { actor: 2, session: 7, generation: 3 }, &[(3, true, 16), (4, false, 35), (5, true, 38)]);
    for websocket in [false, true] {
        for tcp in [false, true] {
            for in_flight in [false, true] {
                for cut in ["live", "exit", "change", "busy", "early", "advance", "rewrite"] {
                    let mut child = Command::new(&binary)
                        .args([
                            "--exact",
                            "handoff::tests::history::live_gateway_home",
                            "--ignored",
                            "--nocapture",
                            "--test-threads=1",
                        ])
                        .env("OSAGE_APPROVAL_CUT", cut)
                        .env("TMPDIR", &root)
                        .stdin(Stdio::piped())
                        .stdout(Stdio::piped())
                        .spawn()
                        .unwrap();
                    let input = child.stdin.as_mut().unwrap();
                    let mut lines = BufReader::new(child.stdout.take().unwrap()).lines().map(Result::unwrap);
                    let row = lines.find_map(|s| s.split_once("home-grant=").map(|(_, row)| row.to_owned())).unwrap();
                    let (binding, journal, lease, version, mut frame): (
                        serde_json::Value,
                        PathBuf,
                        PathBuf,
                        Vec<u8>,
                        MotionSample,
                    ) = serde_json::from_str(&row).unwrap();
                    let (grant, tick) = decision(&binding);
                    assert_eq!((grant.session, grant.generation, tick), (7, 3, 17));
                    let writer = File::open(journal.with_extension("json.transaction.lock")).unwrap();
                    let approval = Approval { journal, lease };
                    let (mut gateway, region) = link(tcp);
                    let gate = Gate(Mutex::default(), Confirmation::SharedJournal(approval.clone()));
                    assert!(gate.install(grant));
                    let mut peer = Peer::new(grant.session, Capability::Walking).await;
                    assert!(gate.observe(&owner[0]));
                    peer.control(&gate, &owner[0]).await;
                    assert_eq!(frame.0, tick);
                    let (hint, state) = motion_packet(grant, tick, frame.1, &frame.2, &frame.3);
                    let hint = hint.unwrap();
                    if cut == "live" {
                        for alter_pose in [true, false] {
                            let probe = Gate(Mutex::default(), Confirmation::SharedJournal(approval.clone()));
                            assert!(probe.install(grant));
                            let mut altered = hint.clone();
                            if alter_pose {
                                altered.public_pose.push(0);
                            } else {
                                altered.private.push(0);
                            }
                            assert!(probe.stage(altered));
                            assert!(probe.receive_verdict(versioned_verdict(
                                grant,
                                tick,
                                false,
                                Some(version.clone())
                            )));
                            assert!(!probe.verify_journal(grant, tick, || {}).await);
                        }
                    }
                    let expected = hint.private.clone();
                    assert!(gate.stage(hint));
                    let mut router = Router::default();
                    let mut rx = open(&mut router, grant.session, true);
                    broadcast(&mut router, &state);
                    let held = peer.public(&gate, rx.recv().await.unwrap()).await;
                    let limit = Duration::from_secs(3);
                    region.to_gateway.send(verdict(grant, tick, false)).unwrap();
                    assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(false));
                    let original = versioned_verdict(grant, tick, false, Some(version));
                    region.to_gateway.send(original.clone()).unwrap();
                    if !in_flight {
                        assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(true));
                    }
                    let verify_first = !in_flight && !matches!(cut, "early" | "rewrite");
                    if verify_first {
                        assert!(gate.verify_journal(grant, tick, || {}).await);
                    }
                    if cut != "early" {
                        input.write_all(b"G").unwrap();
                    }
                    if cut == "exit" {
                        assert_eq!(child.wait().unwrap().code(), Some(73));
                    } else {
                        assert_eq!(lines.next().as_deref(), Some("home-barrier"));
                    }
                    if in_flight {
                        assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(true));
                    }
                    if !verify_first {
                        assert_eq!(
                            gate.verify_journal(grant, tick, || {}).await,
                            !matches!(cut, "early" | "change" | "advance")
                        );
                    }
                    let mut previous = held.clone();
                    let allowed = matches!(cut, "live" | "rewrite");
                    if websocket {
                        frame.3 = peer.resume(&gate, held.clone(), allowed).await;
                        assert!(peer.resume(&gate, held, false).await.is_none());
                    } else {
                        let mut sink = Vec::new();
                        gate.commit_with(grant.session, held.clone(), |bytes| {
                            assert!(matches!(writer.try_lock(), Err(TryLockError::WouldBlock)));
                            sink.push(bytes);
                        });
                        gate.commit(grant.session, held, &mut sink);
                        if allowed {
                            assert_eq!(sink, [expected]);
                        } else {
                            assert!(sink.is_empty());
                        }
                    }
                    if allowed {
                        writer.try_lock().unwrap();
                        writer.unlock().unwrap();
                    }
                    assert!(!gate.stage(previous.clone()));
                    let mut delivered = vec![frame];
                    if matches!(cut, "live" | "busy" | "early" | "advance") {
                        let last = if cut == "live" { 19 } else { 21 };
                        for next in 18..=last {
                            child.stdin.as_mut().unwrap().write_all(b"N").unwrap();
                            let row = lines.next().unwrap();
                            let (binding, version, mut frame): (serde_json::Value, Vec<u8>, MotionSample) =
                                serde_json::from_str(row.strip_prefix("home-next=").unwrap()).unwrap();
                            let (fresh, at) = decision(&binding);
                            assert!(fresh == grant && at == next);
                            assert_eq!(frame.0, next);
                            let (hint, state) = motion_packet(grant, next, frame.1, &frame.2, &frame.3);
                            assert_eq!(hint.is_none(), next == 20);
                            assert!(gate.stage_sample(grant, next, hint));
                            broadcast(&mut router, &state);
                            region.to_gateway.send(original.clone()).unwrap();
                            assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(false));
                            region.to_gateway.send(versioned_verdict(grant, next, false, Some(version))).unwrap();
                            assert_eq!(gate.read_verdict(&mut gateway, grant, limit).await, Ok(true));
                            if next == 20 {
                                assert_eq!(previous.tick, 19);
                                assert!(!gate.verify_journal(grant, next, || {}).await);
                                assert_eq!(peer.write(&gate, rx.recv().await.unwrap()).await, [state.encode_to_vec()]);
                                assert!(peer.resume(&gate, previous.clone(), false).await.is_none());
                                delivered.push(frame);
                                continue;
                            }
                            let retire = cut == "live" && next == 19;
                            let fresh =
                                while_reading(&gate, &mut peer, grant, next, rx.recv().await.unwrap(), &writer, retire)
                                    .await;
                            assert!(peer.resume(&gate, previous.clone(), false).await.is_none());
                            frame.3 = peer.resume(&gate, fresh.clone(), !retire).await;
                            previous = fresh;
                            assert!(peer.resume(&gate, previous.clone(), false).await.is_none());
                            delivered.push(frame);
                            if retire {
                                assert!(!gate.install(grant));
                                assert!(!gate.stage(sample(grant, next + 1).0));
                            }
                        }
                    } else if cut == "exit" {
                        assert!(!gate.stage(sample(grant, tick + 1).0));
                    }
                    if websocket {
                        println!("walk-live={}", serde_json::json!([tcp, in_flight, cut, binding, delivered]));
                    }
                    if cut != "exit" {
                        child.stdin.take().unwrap().write_all(b"Q").unwrap();
                    }
                    // wait returns the cached status for the early-exit schedule.
                    assert_eq!(child.wait().unwrap().code(), Some(if cut == "exit" { 73 } else { 0 }));
                }
            }
        }
    }
    fs::remove_dir_all(root).unwrap();
}
