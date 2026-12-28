// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! A second authority tests the common compiler contract. No exchange,
//! communication or movement policy from the reference adapter is loaded.
//! Times are the fictional control in research/18-mission-replay.md.

use osage_scenario::{
    Draft, Producer, Program, ProgramProgress, link,
    mission::{Event, Outcome, Status},
    run::{Model, Run, Stamp, Transition, first_difference},
};

const JUNCTION: u64 = 3630;
const CLOSE: u64 = 8100;
const BOARD: u64 = 7;

fn draft() -> Draft {
    Draft::from_json(include_str!("data/connection.json")).unwrap()
}
fn producers() -> [Producer; 2] {
    [10, 20].map(|actor| Producer { actor, verb: BOARD, recipient: None, object: None })
}

#[derive(Eq, PartialEq)]
struct Station(Program);

#[derive(Clone, Eq, PartialEq)]
struct State {
    next: u64,
    platform: u64,
    arrivals: Vec<(u64, u64, u64)>,
    boarded: Option<u64>,
    progress: ProgramProgress,
}

#[derive(Debug, Eq, PartialEq)]
struct Receipt {
    published: bool,
    delivered: bool,
    displayed: bool,
    accepted: Vec<Event>,
    outcomes: Vec<Outcome>,
}

impl Model for Station {
    type State = State;
    type Input = Option<u64>;
    type Receipt = Receipt;
    type Error = &'static str;

    fn start(&self) -> State {
        State { next: 0, platform: 2, arrivals: vec![], boarded: None, progress: self.0.progress() }
    }

    fn transition(&self, mut state: State, input: &Self::Input) -> Result<Transition<State, Receipt>, Self::Error> {
        let tick = state.next;
        if tick >= self.0.duration() || input.is_some() != (tick == JUNCTION) {
            return Err("unexpected choice");
        }
        if tick == 3600 {
            state.platform = 5;
        }
        if let Some(target) = *input {
            let space = self.0.space();
            // The second traveller's decision is fixed in this control.
            // Their boarding receipt must still be recomputed.
            for (actor, place) in [(10, target), (20, 5)] {
                let origin = space.people()[&actor].at;
                let path = space.route(actor, origin, place, tick).ok_or("no path")?;
                state.arrivals.push((path.arrival, actor, place));
            }
            state.arrivals.sort_unstable();
        }
        let mut accepted = Vec::new();
        if tick < CLOSE
            && state.boarded.is_none()
            && let Some(&(_, actor, place)) =
                state.arrivals.iter().find(|&&(arrival, _, at)| arrival == tick && at == state.platform)
        {
            state.boarded = Some(actor);
            accepted.push(Event {
                id: 1,
                simultaneous_with: None,
                tick,
                verb: BOARD,
                actor,
                object: None,
                recipient: None,
                place,
            });
        }
        let outcomes = state.progress.advance(&accepted, tick).map_err(|_| "invalid commit")?;
        state.next += 1;
        Ok(Transition {
            state,
            stamp: Stamp { tick, phase: 0 },
            receipt: Receipt {
                published: tick == 3600,
                delivered: tick == 3603,
                displayed: tick == 3606,
                accepted,
                outcomes,
            },
        })
    }
}

fn choose(d: &Draft) -> Run<Station> {
    let program = link(d, &producers()).unwrap();
    let mut run = Run::new(1, Station(program));
    for _ in 0..JUNCTION {
        run.advance(None).unwrap();
    }
    run
}

fn finish(run: &mut Run<Station>) {
    while run.state().next < run.model().0.duration() {
        run.advance(None).unwrap();
    }
}

#[test]
fn the_last_place_must_be_rearbitrated_after_the_junction() {
    let mut base = choose(&draft());
    let saved = base.checkpoint();
    let mut branch = base.fork(2, "try the revised platform", Some(5)).unwrap();
    base.advance(Some(2)).unwrap();
    finish(&mut base);
    finish(&mut branch);
    assert_eq!(first_difference(base.commits(), branch.commits()).unwrap().index, JUNCTION as usize);
    for run in [&base, &branch] {
        assert!(run.commits().nth(3600).unwrap().receipt.published);
        assert!(run.commits().nth(3603).unwrap().receipt.delivered);
        assert!(run.commits().nth(3606).unwrap().receipt.displayed);
        assert_eq!(run.commits().flat_map(|c| &c.receipt.accepted).count(), 1);
        let replay = run.restore(&saved, run.cut()).unwrap();
        assert!(replay.state() == run.state());
        assert_eq!(first_difference(run.commits(), replay.commits()), None);
    }
    assert_eq!(base.state().boarded, Some(20));
    assert_eq!(branch.state().boarded, Some(10));
    assert_eq!(base.commits().flat_map(|c| &c.receipt.accepted).next().unwrap().tick, 7930);
    assert_eq!(branch.commits().flat_map(|c| &c.receipt.accepted).next().unwrap().tick, 7630);
    assert_eq!(base.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Expired);
    assert_eq!(branch.commits().next_back().unwrap().receipt.outcomes[0].status, Status::Met { tick: 7630, event: 1 });
}

#[test]
fn doors_close_before_the_arrival_and_missing_authority_cannot_be_forged() {
    let mut d = draft();
    for link in &mut d.space.links[1..] {
        link.ticks = CLOSE - JUNCTION;
    }
    let mut run = choose(&d);
    run.advance(Some(5)).unwrap();
    finish(&mut run);
    assert_eq!(run.state().boarded, None);
    let mut progress = run.model().0.progress();
    let mut event = Event {
        id: 1,
        simultaneous_with: None,
        tick: 1,
        actor: 10,
        verb: BOARD,
        recipient: Some(20),
        object: None,
        place: 5,
    };
    assert!(progress.advance(std::slice::from_ref(&event), 1).is_err());
    event.recipient = None;
    assert!(progress.advance(&[event], 1).is_ok());
    d.objectives[0].place = Some(999);
    assert!(link(&d, &producers()).is_err());
    d.objectives[0].place = Some(5);
    d.history.assertions[0].approved = false;
    assert!(matches!(link(&d, &producers()), Err(osage_scenario::BuildError::History(_))));
}

#[test]
fn independently_extracted_products_can_drive_a_second_world() {
    use osage_scenario::library::{Library, ProductKeys};
    let d = draft();
    let (c, r) = d.clone().into_library("rail", ProductKeys::named("junction", 3)).unwrap();
    let library = Library::new(c).unwrap();
    for target in [2, 5] {
        let mut direct = choose(&d);
        let program = library.link(&r, &producers()).unwrap();
        assert_eq!(program.sources().unwrap().contract.namespace, "rail");
        let mut second = Run::new(1, Station(program));
        for _ in 0..JUNCTION {
            second.advance(None).unwrap();
        }
        for r in [&mut direct, &mut second] {
            r.advance(Some(target)).unwrap();
            finish(r);
        }
        assert_eq!(first_difference(direct.commits(), second.commits()), None);
        assert_eq!(second.cut(), 9000);
        assert!(direct.state() == second.state());
    }
}
