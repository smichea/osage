// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use osage_proto::{
    components::Controller,
    v0::{Intent, Role},
};
use osage_world_module_api::{SessionKind, WorldAction};

fn fixture() -> (Dispatcher, Receiver<WorldAction>, Receiver<WorldActionReply>) {
    let (send, submitted) = unbounded();
    let (out, replies) = unbounded();
    let d = Dispatcher {
        service: IndependentAction { name: "door", submit: Box::new(move |action, _| send.send(action).unwrap()) },
        sessions: HashMap::new(),
        waiting: VecDeque::new(),
        reply: Arc::new(move |r| out.send(r).unwrap()),
        completed: Arc::new(|_| unreachable!()),
    };
    (d, submitted, replies)
}

fn join(session: u64) -> ToRegion {
    ToRegion::Join {
        session,
        member: Member {
            kind: osage_region_link::SessionKind::Human,
            role: Role::Player,
            persistent_identity: true,
            snapshot_tick_floor: true,
            state_identity_defaults: false,
            tick_group_component: None,
            projected_transform_source: 0,
            owner: String::new(),
            controller: Controller { per_world_id: format!("player-{session}"), ..Default::default() },
        },
    }
}

fn request(session: u64, id: u64, name: &str) -> ToRegion {
    ToRegion::Client {
        session,
        message: client_message::Message::ActionRequest(ActionRequest {
            request_id: id,
            action: name.into(),
            arguments: vec![9, 0, 255],
            ..Default::default()
        }),
    }
}

fn completed(session: u64, request_id: u64) -> Notice {
    Notice::Completed(WorldActionReply { session, result: ActionResult { request_id, ..Default::default() } })
}

#[test]
fn independent_requests_keep_credentials_deadlines_and_order_across_admission() {
    let (mut d, submitted, replies) = fixture();
    let now = Instant::now();
    let mut fifo = Vec::new();
    let intent = |sequence| ToRegion::Client {
        session: 47,
        message: client_message::Message::Intent(Intent { entity: 901, sequence, ..Default::default() }),
    };
    for m in [join(47), request(47, 1, "door"), intent(1), request(47, 3, "sport"), intent(2), join(48)] {
        fifo.extend(d.input(m, now));
    }
    assert_eq!(fifo, [join(47), intent(1), request(47, 3, "sport"), intent(2), join(48)]);
    assert!(submitted.try_recv().is_err());
    d.notice(Notice::Joined(47), now);
    d.notice(Notice::Joined(48), now);
    assert!(d.input(request(47, 2, "door"), now).is_none());
    assert!(d.input(request(48, 2, "door"), now).is_none());
    let first = submitted.try_recv().unwrap();
    assert_eq!(
        (first.session, first.kind, first.role, first.persistent_identity),
        (47, SessionKind::Human, Role::Player, true)
    );
    assert_eq!(
        (first.principal.as_str(), first.request.request_id, first.request.arguments),
        ("player-47", 1, vec![9, 0, 255])
    );
    assert_eq!(submitted.try_recv().unwrap().session, 48);
    assert!(submitted.try_recv().is_err());
    d.notice(completed(47, 1), now);
    assert_eq!(replies.try_recv().unwrap().result.request_id, 1);
    let second = submitted.try_recv().unwrap();
    assert_eq!((second.session, second.request.request_id), (47, 2));
    assert!(submitted.try_recv().is_err());
}

#[test]
fn independent_departure_wins_over_a_late_join_ack_or_completion() {
    let (mut d, submitted, replies) = fixture();
    let now = Instant::now();
    for m in [join(47), request(47, 1, "door"), ToRegion::Leave { session: 47 }] {
        d.input(m, now);
    }
    d.notice(Notice::Joined(47), now);
    d.input(request(47, 2, "door"), now);
    let rejected = replies.try_recv().unwrap();
    assert_eq!(
        (rejected.session, rejected.result.request_id, rejected.result.status()),
        (47, 2, ActionStatus::Rejected)
    );
    assert!(submitted.try_recv().is_err());
    d.notice(completed(47, 1), now);
    assert!(replies.try_recv().is_err());
}

#[test]
fn independent_pending_work_is_bounded_and_expires_without_a_region_tick() {
    let (mut d, submitted, replies) = fixture();
    let now = Instant::now();
    d.input(join(47), now);
    for id in 0..=MAX_WAITING as u64 {
        d.input(request(47, id + 1, "door"), now);
    }
    let full = replies.try_recv().unwrap();
    assert_eq!((full.result.request_id, full.result.status()), (MAX_WAITING as u64 + 1, ActionStatus::Unknown));
    d.notice(Notice::Joined(47), now + MAX_WAIT);
    let expired: Vec<_> = replies.try_iter().collect();
    assert_eq!(expired.len(), MAX_WAITING);
    assert!(expired.iter().all(|r| r.result.status() == ActionStatus::Unknown));
    assert!(submitted.try_recv().is_err());
    d.input(request(47, 99, "door"), now + MAX_WAIT);
    assert_eq!(submitted.try_recv().unwrap().request.request_id, 99);
}
