// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::*;
use std::{
    io::Write,
    os::unix::{fs::PermissionsExt, net::UnixStream as StdStream},
    sync::atomic::{AtomicU64, Ordering},
};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "osage-relay-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&dir).unwrap();
        Self(dir)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

const BINDING: Binding = Binding { manifest: [17; 32], namespace: [23; 16], entity: 1002, epoch: 4 };

fn action(session: u64) -> WorldAction {
    WorldAction {
        session,
        kind: SessionKind::Agent,
        role: Role::Observer,
        principal: format!("authenticated-{session}"),
        persistent_identity: session == 17,
        request: ActionRequest {
            target: 1002,
            action: "paris.door.set/1".into(),
            request_id: 9,
            arguments: vec![0, 255, 1, 128, 42],
        },
    }
}

fn await_value<T>(mut poll: impl FnMut() -> Option<T>) -> T {
    let start = std::time::Instant::now();
    loop {
        if let Some(value) = poll() {
            return value;
        }
        assert!(start.elapsed() < DEADLINE, "relay did not deliver");
        thread::sleep(Duration::from_millis(2));
    }
}

#[test]
fn independent_connections_carry_each_gateway_identity_and_return_to_its_original_session() {
    let folder = Folder::new();
    let journal = folder.0.join("long-journal-".repeat(12));
    let origin = Relay::bind(&journal, "west").unwrap();
    let owner = Relay::bind(&journal, "east").unwrap();
    assert!(Relay::bind(&journal, "east").is_err());
    let other_world = Relay::bind(&folder.0.join("other-door"), "east").unwrap();

    // One incomplete prefix stays in its own connection while the other requests finish.
    let mut stalled = StdStream::connect(address(&origin.0.directory, &journal, "east").unwrap()).unwrap();
    stalled.write_all(&[0, 0]).unwrap();
    for session in [17, 18] {
        origin.forward("east", BINDING, &action(session), None).unwrap();
    }
    let pending = [await_value(|| owner.incoming()), await_value(|| owner.incoming())];
    assert_ne!(pending[0].action.session, pending[1].action.session);
    for message in pending.into_iter().rev() {
        let a = message.action;
        assert_eq!(message.binding, BINDING);
        assert!(matches!(a.kind, SessionKind::Agent));
        assert_eq!(a.role, Role::Observer);
        assert_eq!(a.principal, format!("authenticated-{}", a.session));
        assert_eq!(a.persistent_identity, a.session == 17);
        assert_eq!(a.request, action(a.session).request);
        message.reply.send(ActionResult {
            request_id: 9,
            status: ActionStatus::Rejected.into(),
            reason: a.principal,
            ..Default::default()
        });
    }
    let mut sessions = Vec::new();
    for _ in 0..2 {
        let response = await_value(|| origin.completed());
        sessions.push(response.session);
        assert_eq!(response.result.request_id, 9);
        assert_eq!(response.result.status(), ActionStatus::Rejected);
        assert_eq!(response.result.reason, format!("authenticated-{}", response.session));
    }
    sessions.sort();
    assert_eq!(sessions, [17, 18]);
    assert!(other_world.incoming().is_none());
    drop(stalled);
    drop(owner);
    let _replacement = Relay::bind(&journal, "east").unwrap();
}

#[test]
fn oversized_requests_and_undrained_replies_bound_the_origin_queue() {
    let folder = Folder::new();
    let journal = folder.0.join("door");
    let relay = Relay::bind(&journal, "solo").unwrap();
    let mut too_big = action(1);
    too_big.request.arguments = vec![0; MAX_FRAME + 1];
    assert!(relay.forward("offline", BINDING, &too_big, None).is_err());
    for i in 0..CAPACITY {
        relay.forward("offline", BINDING, &action(i as u64), None).unwrap();
    }
    assert!(relay.forward("offline", BINDING, &action(100), None).is_err());
    for _ in 0..CAPACITY {
        let result = await_value(|| relay.completed());
        assert_eq!(result.result.request_id, 9);
        assert_eq!(result.result.status(), ActionStatus::Unknown);
    }
    relay.forward("offline", BINDING, &action(100), None).unwrap();
    assert_eq!(await_value(|| relay.completed()).session, 100);
}

#[test]
fn the_origin_expires_a_request_while_the_owner_still_holds_its_reply() {
    let folder = Folder::new();
    let journal = folder.0.join("door");
    let origin = Relay::bind(&journal, "west").unwrap();
    let owner = Relay::bind(&journal, "east").unwrap();
    origin.forward("east", BINDING, &action(17), None).unwrap();
    let pending = await_value(|| owner.incoming());
    let (expired, _slot) = origin.0.completed.recv_timeout(DEADLINE + Duration::from_secs(3)).unwrap();
    assert_eq!(expired.session, 17);
    assert_eq!(expired.result.request_id, 9);
    assert_eq!(expired.result.status(), ActionStatus::Unknown);
    pending.reply.send(ActionResult { request_id: 9, status: ActionStatus::Ok.into(), ..Default::default() });
    assert!(origin.completed().is_none());
}

#[test]
fn a_directory_symlink_or_shared_permissions_cannot_host_the_private_relay() {
    let folder = Folder::new();
    let path = folder.0.join("private");
    let uid = folder.0.metadata().unwrap().uid();
    let directory = private_directory(&path, uid).unwrap();
    let alias = folder.0.join("alias");
    std::os::unix::fs::symlink(&path, &alias).unwrap();
    assert!(private_directory(&alias, uid).is_err());
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(private_directory(&path, uid).is_err());
    assert!(directory.metadata().unwrap().is_dir());
}

#[test]
fn independent_completion_reaches_only_its_own_sink_before_another_tick() {
    let folder = Folder::new();
    let journal = folder.0.join("door");
    let relay = Relay::bind(&journal, "east").unwrap();
    let (finished, replies) = bounded(1);
    let sink: ActionReplySink = Arc::new(move |reply| finished.try_send(reply).unwrap());
    relay.forward("east", BINDING, &action(81), Some(sink)).unwrap();
    let incoming = await_value(|| relay.incoming());
    incoming.reply.send(ActionResult { request_id: 9, result: vec![3, 1, 2], ..Default::default() });
    let reply = replies.recv_timeout(DEADLINE).unwrap();
    assert_eq!((reply.session, reply.result.request_id, reply.result.result), (81, 9, vec![3, 1, 2]));
    assert!(relay.completed().is_none());
}

#[test]
fn regional_lease_releases_the_relay_endpoint_after_unlink() {
    let dir = Folder::new();
    let path = dir.0.join("door.sock");
    let (endpoint, listener) = Endpoint::bind(path.clone()).unwrap();
    let retained = endpoint._lock.file().try_clone().unwrap();
    assert!(Endpoint::bind(path.clone()).is_err());
    assert!(path.exists());
    drop((listener, endpoint));
    assert!(!path.exists());

    let replacement = Endpoint::bind(path.clone()).unwrap();
    drop(retained);
    assert!(Endpoint::bind(path.clone()).is_err());
    assert!(path.exists());
    drop(replacement);
    assert!(!path.exists());
}
