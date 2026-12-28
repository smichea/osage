// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Real SDK sessions, gateway and region. Pass each ingress batch to
//! the region at a known cutoff so wall time cannot choose a branch.
use super::*;
use crate::{
    Config, link,
    scenario::channel::{ACTIONS, Limits},
    world::{EntityIds, Schema, WorldActionReply},
};
use osage_proto::v0::{ActionResult, ActionStatus, Tier, server_message::Message};
use osage_scenario::{diagnose, mission::Status};
use osage_scenario_client::{Choice, Input as Perceived, Meaning, Observation, Reader};
use osage_sdk::{Session, connect_websocket, hello};
use std::{net::TcpListener, time::Duration};

mod realtime;

const HZ: u32 = 30;
const TIMEOUT: Duration = Duration::from_secs(10);

struct Meeting(Package);

impl WorldModule for Meeting {
    fn actions(&self) -> &'static [&'static str] {
        ACTIONS
    }
}

impl Plugin for Meeting {
    fn build(&self, app: &mut App) {
        app.insert_resource(ScenarioHost::new(Run::new(1, self.0.clone()), HZ).unwrap())
            .add_systems(Update, participate.in_set(RegionSet::World));
    }
}

fn participate(
    mut host: ResMut<ScenarioHost>,
    tick: Res<Tick>,
    mut joined: MessageReader<Joined>,
    mut left: MessageReader<Left>,
    mut actions: MessageReader<WorldAction>,
    mut replies: MessageWriter<WorldActionReply>,
) {
    // Start the scenario at the first join. The paced control can spend
    // an arbitrary number of region updates on the initial handshake.
    if host.run().cut() == 0 && joined.is_empty() {
        return;
    }
    for player in joined.read().filter(|j| j.role == Role::Player) {
        host.assign_player(player, 10).unwrap();
    }
    for departed in left.read() {
        host.leave(departed);
    }
    // With no visible input a watch would answer at 36 and 48.
    // The message at tick 40 must interrupt that wait.
    let limits = Limits { ticks: NonZeroUsize::new(12).unwrap(), observations: NonZeroUsize::new(2).unwrap() };
    let allowed = |actor, _: &WorldAction, c: Choice| actor == 10 && matches!(c.destination, 2 | 3);
    replies.write_batch(host.exchange(&tick, actions.read(), limits, allowed).unwrap());
}

async fn answer(session: &mut Session, id: u64) -> ActionResult {
    tokio::time::timeout(TIMEOUT, async {
        loop {
            let frame = session.next_message().await.unwrap().unwrap();
            if let Some(Message::ActionResult(r)) = frame.message {
                assert_eq!(r.request_id, id);
                return r;
            }
        }
    })
    .await
    .unwrap_or_else(|_| panic!("missing reply for session {} request {id}", session.welcome().session_id))
}

async fn connect(url: &str, role: Role, tier: Tier) -> Session {
    tokio::time::timeout(TIMEOUT, connect_websocket(url, hello("participant-test", "1", role, tier)))
        .await
        .unwrap()
        .unwrap()
}

fn run(app: &App) -> &Run<Package> {
    app.world().resource::<ScenarioHost>().run()
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Schedule {
    EveryTick,
    Sparse,
    Watch,
}

struct ResultLog {
    app: App,
    observations: Vec<Observation>,
    learned: u64,
    ordered: u64,
    bytes: usize,
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_sdk_connections_follow_either_appointment_under_different_polling_rates() {
    for desk in [2, 3] {
        let mut draft = appointments::meeting(desk, Some(40));
        draft.ticks_per_second = 7;
        let model = compile(&draft).unwrap();
        let direct = reference(&model, desk, 49);
        let expected = diagnose(&direct, 102).unwrap().outcome.status;
        assert!(matches!(expected, Status::Met { tick, .. } if tick == if desk == 2 { 64 } else { 119 }));
        let mut totals = Vec::new();
        for schedule in [Schedule::EveryTick, Schedule::Sparse, Schedule::Watch] {
            let client = participate_over_socket(model.clone(), schedule, 49).await;
            assert_eq!(
                client.observations,
                [Observation {
                    tick: 40,
                    input: Perceived::Received {
                        from: 20,
                        content: Meaning { topic: 50, value: desk, cited_origin: None }
                    },
                }]
            );
            assert_eq!(client.learned, if schedule == Schedule::Sparse { 48 } else { 40 });
            assert_eq!(client.ordered, 49);
            totals.push(client.bytes);
            let live = run(&client.app);
            assert_eq!(first_difference(live.commits(), direct.commits()), None);
            assert_eq!(live.state(), direct.state());
            assert_eq!(diagnose(live, 102).unwrap().outcome.status, expected);
        }
        assert!(totals[0] > 6 * totals[1]);
        assert!(totals[0] > 6 * totals[2]);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_shorter_deadline_requires_the_cue_before_the_sparse_poll() {
    let mut draft = appointments::meeting(3, Some(40));
    draft.ticks_per_second = 7;
    draft.objectives.iter_mut().find(|o| o.id == 102).unwrap().end = 112;
    let model = compile(&draft).unwrap();
    // Act at the first opportunity after the cue, with no access to the
    // assigned place until the SDK delivers the participant's message.
    for schedule in [Schedule::EveryTick, Schedule::Sparse, Schedule::Watch] {
        let client = participate_over_socket(model.clone(), schedule, 0).await;
        assert_eq!(client.ordered, client.learned + 1);
        let live = run(&client.app);
        let direct = reference(&model, 3, client.ordered);
        assert_eq!(first_difference(live.commits(), direct.commits()), None);
        let status = diagnose(live, 102).unwrap().outcome.status;
        if schedule == Schedule::Sparse {
            assert_eq!(client.ordered, 49);
            assert_eq!(status, Status::Expired);
        } else {
            assert_eq!(client.ordered, 41);
            assert!(matches!(status, Status::Met { tick: 111, .. }));
        }
    }
}

fn reference(model: &Package, desk: u64, when: u64) -> Run<Package> {
    let mut direct = Run::new(2, model.clone());
    for tick in 0..model.duration() {
        let mut frame = Frame::default();
        if tick == 0 {
            frame.control.push(Control { actor: 10, manual: true });
        }
        if tick == when {
            frame.orders.push(Order::travel(10, desk));
        }
        direct.advance(frame).unwrap();
    }
    direct
}

async fn participate_over_socket(model: Package, schedule: Schedule, earliest: u64) -> ResultLog {
    let tier = if schedule == Schedule::EveryTick { Tier::T4Ultra } else { Tier::T1Minimal };
    let rate = u64::from(model.ticks_per_second());
    let duration = model.duration();
    let (mut gateway, region) = link::in_process();
    let (ingress, pending) = crossbeam_channel::unbounded();
    let send = std::mem::replace(&mut gateway.to_region, ingress);
    let pass = |count| {
        for _ in 0..count {
            send.send(pending.recv_timeout(TIMEOUT).expect("gateway input")).unwrap();
        }
    };
    let world = Meeting(model);
    let mut app = crate::region::app(region, HZ, Schema::new(&world), world, false, EntityIds::default());
    app.update();
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("ws://{}", listener.local_addr().unwrap());
    listener.set_nonblocking(true).unwrap();
    let server = tokio::spawn(crate::gateway::serve(listener, Config { tick_hz: HZ, ..default() }, gateway));
    let mut player = connect(&url, Role::Player, tier).await;
    let mut observer = connect(&url, Role::Observer, Tier::T1Minimal).await;
    assert_ne!(player.welcome().session_id, observer.welcome().session_id);
    pass(2);

    let mut reader = Reader::default();
    let mut observations = Vec::new();
    let mut log = ResultLog { app, observations: Vec::new(), bytes: 0, learned: u64::MAX, ordered: u64::MAX };
    let mut last_view = None;
    let mut polls = 0;
    let mut cursor = log.app.world().resource::<Messages<WorldActionReply>>().get_cursor();
    let mut in_flight = None;
    let mut denied = 0;
    let mut accepted = 0;
    for elapsed in 0..duration * u64::from(HZ) {
        let tick = elapsed * rate / u64::from(HZ);
        let next = run(&log.app).state().next_tick();
        if next == duration {
            break;
        }
        let due = next == tick;
        let request = match schedule {
            Schedule::EveryTick => due,
            Schedule::Sparse => due && (tick == 0 || tick % 9 == 48 % 9 || tick + 1 == duration),
            Schedule::Watch => in_flight.is_none() && !reader.finished(),
        };
        if request {
            polls += 1;
            assert!(in_flight.replace(polls).is_none());
            let read = if schedule == Schedule::Watch { reader.watch(polls) } else { reader.poll(polls) };
            player.send(Input::ActionRequest(read.clone())).await.unwrap();
            observer.send(Input::ActionRequest(read)).await.unwrap();
            pass(2);
        }
        if due
            && tick >= earliest
            && log.ordered == u64::MAX
            && let [Observation { input: Perceived::Received { content, .. }, .. }] = observations.as_slice()
        {
            log.ordered = tick;
            let choice = Choice { destination: content.value, commitment: None, replace_since: None };
            let order = reader.choose(1000, choice).unwrap();
            player.send(Input::ActionRequest(order.clone())).await.unwrap();
            observer.send(Input::ActionRequest(order)).await.unwrap();
            pass(2);
        }
        log.app.update();
        assert_eq!(run(&log.app).state().next_tick(), tick + 1);
        // Peek only at routing metadata to know when to await a frame.
        // Every payload and decision comes from the actual SDK connection.
        let routes: Vec<_> = cursor
            .read(log.app.world().resource::<Messages<WorldActionReply>>())
            .map(|r| (r.session, r.result.request_id))
            .collect();
        for (session, id) in routes {
            if session == observer.welcome().session_id {
                let refused = answer(&mut observer, id).await;
                assert_eq!(refused.status(), ActionStatus::Rejected);
                assert!(refused.result.is_empty());
                denied += 1;
                continue;
            }
            assert_eq!(session, player.welcome().session_id);
            let reply = answer(&mut player, id).await;
            if id == 1000 {
                assert_eq!(reply.status(), ActionStatus::Ok);
                accepted += 1;
                continue;
            }
            assert_eq!(in_flight.take(), Some(id));
            log.bytes += reply.result.len();
            let update = reader.accept(id, &reply).unwrap();
            let current = update.current.unwrap();
            assert_eq!((current.person, current.tick), (10, tick));
            if !update.observations.is_empty() {
                if schedule == Schedule::Watch {
                    assert_eq!((last_view, tick), (Some(36), 40));
                }
                log.learned = tick;
            }
            last_view = Some(tick);
            observations.extend(update.observations);
        }
    }
    match schedule {
        Schedule::EveryTick => assert_eq!(polls, 130),
        Schedule::Sparse => assert_eq!(polls, 16),
        Schedule::Watch => assert!(reader.finished() && polls <= 18),
    }
    assert!(in_flight.is_none());
    assert_eq!(denied, polls + 1);
    assert_eq!(accepted, 1);
    eprintln!(
        "{tier:?} {schedule:?} polls={polls} result_bytes={} learned={} ordered={} commits={}",
        log.bytes,
        log.learned,
        log.ordered,
        run(&log.app).cut()
    );
    server.abort();
    assert!(server.await.unwrap_err().is_cancelled());
    log.observations = observations;
    log
}
