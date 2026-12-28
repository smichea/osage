// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! An invented, disjoint walking graph in the appointment control's
//! metric frame. Only the authority sees the drawings or the speaker.
use super::*;
use osage_scenario::{
    Look, Memory,
    spatial::{Anchor, Link},
};

const FIRST: u64 = 20_000;
const SPEAKER: u64 = 35_000;
const LISTENER: u64 = FIRST + WATCHED as u64;
const REPORT: u64 = 90_001;

#[derive(Clone, Copy, Debug)]
pub(super) enum Message {
    Along,
    Across,
}

fn anchor(index: usize) -> u64 {
    1000 + 5 * index as u64
}

fn scene([east, north, up]: [f64; 3]) -> Vec3 {
    Vec3::new(east as f32, up as f32, -north as f32)
}

fn centre(p: Vec3) -> [i64; 3] {
    [p.x, -p.z, p.y].map(|v| (v * 100.).round() as i64)
}

impl Routes {
    pub(super) fn expected_pause(&self, message: Message) -> (Vec3, f64) {
        // Independent, straight-line distance from the local drawing.
        let point = |lane: usize, k| scene(centre(self.lanes[lane][k]).map(|v| v as f64 / 100.));
        let at = point(
            match message {
                Message::Along => 3,
                Message::Across => 2,
            },
            99,
        );
        let distance = f64::from(at.distance(point(3, 92)));
        let start = (WATCHED * 197 % ACTORS) as f64 / ACTORS as f64;
        (at, (start + distance / (0.979 * 40.0 / 30.0)).fract())
    }

    pub(in super::super) fn populate(&self, d: &mut Draft) {
        let Some(message) = self.message else { return };
        d.revision = "walking-meeting/1".into();
        let mut person = d.space.people[0].clone();
        let mut role = d.cast[0].clone();
        role.playable = false;
        role.offer = None;
        for i in 0..ACTORS {
            let actor = FIRST + i as u64;
            let home = anchor(i);
            let (lane, slot, count) = if i < 480 { (i % 4, i, 480) } else { (4 + i % 2, i - 480, 32) };
            let path = &self.lanes[lane];
            let start = slot * (path.len() - 1) / count;
            let forward = start < 22 || (lane % 2 == 1 && start + 22 < path.len());
            let at = |step| if forward { start + step } else { start - step };
            let point = |id, p| Anchor { clearance: None, id, position_cm: centre(p), evidence: vec![10] };
            d.space.anchors.push(point(home, path[start]));
            let opens = if i == WATCHED {
                57
            } else if lane == 3 {
                56
            } else {
                42
            };
            let mut add = |from: u64, line: &[Vec3]| {
                d.space.anchors.push(point(from + 1, line[at(7)]));
                d.space.anchors.push(point(from + 2, line[at(if lane == 3 { 19 } else { 22 })]));
                let link = |id, from, to, opens, ticks| Link {
                    clearance: None,
                    id,
                    from,
                    to,
                    ticks,
                    opens,
                    closes: 130,
                    openings: None,
                    pass: None,
                    passage: None,
                    evidence: vec![10],
                };
                d.space.links.push(link(from, home, from + 1, 0, 42));
                d.space.links.push(link(from + 1, from + 1, from + 2, opens, 128 - opens));
            };
            add(home, path);
            if i == WATCHED {
                assert_eq!((lane, start, forward), (3, 92, true));
                // Both alternatives exist in both readings.
                add(home + 2, &self.lanes[2]);
            } else {
                d.looks.push(Look {
                    id: actor,
                    actor,
                    target: home + 2,
                    subject: None,
                    tick: 0,
                    search: None,
                    radius_cm: 2500,
                    topic: 50,
                    revision: 1,
                    evidence: vec![10],
                });
            }
            person.id = actor;
            person.at = home;
            role.policy.actor = actor;
            role.policy.trusted = vec![if i == WATCHED { SPEAKER } else { actor }];
            d.space.people.push(person.clone());
            d.cast.push(role.clone());
        }
        person.id = SPEAKER;
        person.at = anchor(WATCHED);
        role.policy.actor = SPEAKER;
        role.policy.trusted = vec![SPEAKER];
        role.mobile = false;
        d.space.people.push(person);
        d.cast.push(role);
        // Only this one value differs. The listener must actually receive
        // a distinct report before the submitted positions can diverge.
        let value = anchor(WATCHED)
            + match message {
                Message::Along => 2,
                Message::Across => 4,
            };
        d.memories.push(Memory {
            observation: osage_scenario::Observation {
                id: REPORT - 1,
                source: SPEAKER,
                recipient: SPEAKER,
                topic: 50,
                value,
                revision: 1,
                observed: 0,
                delivered: 0,
                expires: None,
            },
            evidence: vec![10],
        });
        let mut signal = d.signals[0].clone();
        signal.id = REPORT;
        signal.source = SPEAKER;
        signal.recipient = LISTENER;
        signal.dispatch = 0;
        signal.delay = 1;
        d.signals.push(signal);
    }
}

#[derive(Component)]
struct Visual(BodyTrack);

#[derive(Resource, Default)]
struct Timings(Vec<u128>);

pub(super) fn install(app: &mut App) {
    app.init_resource::<Timings>().add_systems(Update, bodies.after(participate).before(RegionSet::Replicate));
}

fn position(body: &mut BodyTrack, host: &ScenarioHost) -> Vec3 {
    // All 512 roles are authorized throughout this control. Only their
    // disjoint straight links belong to this drawing.
    scene(body.sample(host, |link| (anchor(0)..anchor(ACTORS)).contains(&link)).expect("missing walking body"))
}

fn bodies(
    mut commands: Commands,
    host: Res<ScenarioHost>,
    mut ids: ResMut<EntityIds>,
    mut costs: ResMut<Timings>,
    mut people: Query<(&mut Visual, &mut Transform)>,
) {
    if host.run().cut() == 0 {
        return;
    }
    let now = Instant::now();
    if costs.0.is_empty() {
        for i in 0..ACTORS {
            let id = ids.next_id();
            assert_eq!(id.0, i as u64 + 1);
            let mut body = host.body_track(FIRST + i as u64, [0; 3]);
            let p = position(&mut body, &host);
            commands.spawn((
                id,
                Visual(body),
                Transform::from_translation(p),
                crate::world::TransformRefresh(std::num::NonZeroU32::new(5).unwrap()),
            ));
        }
    } else {
        for (mut body, mut transform) in &mut people {
            let p = position(&mut body.0, &host);
            let change = p - transform.translation;
            if change != Vec3::ZERO {
                transform.translation = p;
                transform.rotation = Quat::from_rotation_y(change.x.atan2(change.z));
            }
        }
    }
    costs.0.push(now.elapsed().as_micros());
}

fn decisions(run: &Run<Package>) -> u64 {
    let mut chosen = std::collections::BTreeMap::new();
    for c in run.commits() {
        for a in &c.receipt.attempts {
            let id = a.order.actor;
            if !(FIRST..FIRST + ACTORS as u64).contains(&id) {
                continue;
            }
            let proposal = a.proposal.as_ref().expect("private decision");
            assert_eq!(proposal.evidence, [if id == LISTENER { REPORT } else { id }]);
            let trip = a.result.as_ref().unwrap();
            assert_eq!(trip.arrival, 128);
            assert_eq!(trip.crossings.len(), 2);
            assert!(chosen.insert(id, a.order.target).is_none());
        }
    }
    assert_eq!(chosen.len(), ACTORS);
    for (&actor, &place) in &chosen {
        assert_eq!(osage_scenario::role_view(run, actor).unwrap().at, Some(place));
        assert_eq!(run.state().belief(actor, 50), Some(Belief::Known(place)));
    }
    chosen[&LISTENER]
}

pub(super) fn audit(app: &App) {
    let Some(costs) = app.world().get_resource::<Timings>() else { return };
    let choice = decisions(run(app));
    let mut samples = costs.0.clone();
    samples.sort_unstable();
    let times = |p: usize| samples[(samples.len() * p).div_ceil(100) - 1];
    eprintln!(
        "cast decisions={ACTORS} target={choice} updates={} body_us={}/{}/{}",
        samples.len(),
        times(50),
        times(95),
        times(100)
    );
}

async fn play(tier: &'static str, message: Message) {
    let mut routes = Routes::load();
    routes.message = Some(message);
    browser_scene(HARNESS, "impostor", tier, Some(routes)).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "paced private decisions and browser bodies in software Chromium"]
async fn walking_minds_t1() {
    play("T1", Message::Along).await;
    play("T1", Message::Across).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "paced private decisions and browser bodies in software Chromium"]
async fn walking_minds_t4() {
    play("T4", Message::Across).await;
    play("T4", Message::Along).await;
}

#[test]
fn one_changed_account_moves_only_its_listener_after_receipt() {
    // Straight synthetic lanes keep the regular test independent of
    // browser assets, Node, Python and the geographic reference.
    let draft = |message| {
        let lanes = (0..6).map(|i| (0..238).map(|j| Vec3::new(i as f32, 0., j as f32)).collect()).collect();
        let routes = Routes { lanes, message: Some(message) };
        let mut d = appointments::meeting(3, Some(40));
        d.ticks_per_second = 7;
        d.objectives.iter_mut().find(|o| o.id == 102).unwrap().end = 112;
        routes.populate(&mut d);
        d
    };
    let a = draft(Message::Along);
    let mut b = draft(Message::Across);
    let mut left = Run::new(1, compile(&a).unwrap());
    let mut right = Run::new(2, compile(&b).unwrap());
    b.memories.last_mut().unwrap().observation.value = a.memories.last().unwrap().observation.value;
    assert!(a == b);
    let start = right.checkpoint();
    for tick in 0..a.duration {
        let mut action = Frame::default();
        if tick == 0 {
            action.control.push(Control { actor: 10, manual: true });
        }
        if tick == 41 {
            action.orders.push(Order::travel(10, 3));
        }
        left.advance(action.clone()).unwrap();
        right.advance(action).unwrap();
        for i in 0..ACTORS {
            let at = |r: &Run<Package>| osage_scenario::body_position(r, FIRST + i as u64, |_| true).unwrap();
            assert_eq!(at(&left) != at(&right), i == WATCHED && tick >= 2, "actor {i} tick {tick}");
        }
        for r in [&left, &right] {
            let known = r.state().belief(LISTENER, 50).unwrap();
            assert_eq!(known == Belief::Unknown, tick == 0);
        }
    }
    assert_eq!(decisions(&left), anchor(WATCHED) + 2);
    assert_eq!(decisions(&right), anchor(WATCHED) + 4);
    for r in [&left, &right] {
        assert_eq!(diagnose(r, 102).unwrap().outcome.status, Status::Met { event: 3, tick: 111 });
    }
    let restored = right.restore(&start, right.cut()).unwrap();
    assert_eq!(first_difference(right.commits(), restored.commits()), None);
    assert_eq!(restored.state(), right.state());
}
