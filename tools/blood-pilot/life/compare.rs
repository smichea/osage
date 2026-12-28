// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Synthetic inputs only. The repository's v1 Life model supplies every expected receipt.

use osage_asset_oak::history::{Change::*, *};
use osage_run::{Model, Run, Stamp};

#[link(name = "life")]
unsafe extern "C" {
    fn blood_thread_enter() -> i32;
    fn blood_thread_leave();
    fn blood_last_trap_code() -> i32;
    fn osage_life_step(
        state: *mut u64,
        words: usize,
        tick: u64,
        phase: u32,
        op: u32,
        path: *const u32,
        depth: usize,
        slot: u32,
        cycle: u32,
    ) -> u32;
}

const MODEL: Life = Life { seed: 1253, version: 1 };
const SITE: Site = Site { twig: [7, 5, 4], slot: 8 };
const OTHER: Site = Site { twig: [7, 4, 4], slot: 0 };
type Words = [u64; 15];

fn input(tick: u64, phase: u16, change: Change) -> Input {
    Input { stamp: Stamp { tick, phase }, change }
}

fn blood(state: &mut Words, input: &Input) -> usize {
    let (op, path, slot, cycle): (_, &[u32], _, _) = match &input.change {
        Grow => (0, &[], 0, 0),
        Sleep => (1, &[], 0, 0),
        Wake => (2, &[], 0, 0),
        Die => (3, &[], 0, 0),
        Cut(path) => (4, path, 0, 0),
        Flower(s) => (5, &s.twig, s.slot, 0),
        Ripen(s, c) => (6, &s.twig, s.slot, *c),
        Fall(s, c) => (7, &s.twig, s.slot, *c),
        Pick(s, c) => (8, &s.twig, s.slot, *c),
    };
    // SAFETY: single registered thread, disjoint slices valid for this synchronous
    // call. The generated life.h uses element counts and a read-only path.
    unsafe {
        let code = osage_life_step(
            state.as_mut_ptr(),
            state.len(),
            input.stamp.tick,
            input.stamp.phase.into(),
            op,
            path.as_ptr(),
            path.len(),
            slot,
            cycle,
        );
        assert_eq!(blood_last_trap_code(), 0, "Blood trap on {input:?}");
        code as usize
    }
}

fn expected(stamp: Stamp, receipt: Receipt, state: &State) -> Words {
    let mut words = [0; 15];
    words[0] = stamp.tick;
    words[1] = u64::from(stamp.phase) + 1;
    words[2] = match receipt.stage {
        Stage::Growing => 0,
        Stage::Dormant => 1,
        Stage::Dead => 2,
    };
    words[3] = receipt.growth.into();
    if let Some(f) = receipt.fruit {
        words[4] = match f.phase {
            Phase::Flower => 1,
            Phase::Ripe => 2,
            Phase::Fallen => 3,
            Phase::Picked => 4,
        };
        words[5] = f.cycle.into();
        words[6..9].copy_from_slice(&f.site.twig.map(u64::from));
        words[9] = f.site.slot.into();
    }
    // Ask the real Rust model about every address. No guest interval arithmetic here.
    let mut i = 0;
    paths(|path| {
        if !state.supports(path) {
            words[10 + i / 64] |= 1 << (i % 64);
        }
        i += 1;
    });
    assert_eq!(i, 296);
    words
}

fn paths(mut visit: impl FnMut(&[u32])) {
    for a in 0..8 {
        visit(&[a]);
        for b in 0..6 {
            visit(&[a, b]);
            for c in 0..5 {
                visit(&[a, b, c]);
            }
        }
    }
}

fn fresh_cuts(counts: &mut Counts) {
    paths(|path| {
        let mut trial = Trial::new();
        let mut site = SITE;
        site.twig[..path.len()].copy_from_slice(path);
        assert!(trial.apply(input(0, 0, Flower(site)), counts));
        assert!(trial.apply(input(1, 0, Ripen(site, 1)), counts));
        assert!(trial.apply(input(1, 1, Cut(path.to_vec())), counts));
        assert!(!trial.apply(input(1, 2, Pick(site, 1)), counts));
        assert!(!trial.apply(input(1, 2, Flower(site)), counts));
        assert!(!trial.apply(input(1, 2, Cut(site.twig.to_vec())), counts));
    });
}

#[derive(Clone)]
struct Trial {
    rust: State,
    guest: Words,
}

type Counts = [usize; 9];

impl Trial {
    fn new() -> Self {
        Self { rust: MODEL.start(), guest: [0; 15] }
    }

    fn apply(&mut self, input: Input, counts: &mut Counts) -> bool {
        let before = self.guest;
        let got = blood(&mut self.guest, &input);
        let (want, words) = match MODEL.apply(&mut self.rust, &input) {
            Ok((stamp, receipt)) => (1, expected(stamp, receipt, &self.rust)),
            Err(error) => (
                match error {
                    "give each change a later tick or phase" => 2,
                    "growth exhausted" => 3,
                    "missing flowering site" => 4,
                    "cycles exhausted" => 5,
                    "no such organ" => 6,
                    "invalid fruit transition" => 7,
                    "invalid change for this tree" => 8,
                    other => panic!("unmapped Rust rejection: {other}"),
                },
                before,
            ),
        };
        assert_eq!(got, want, "status for {input:?} from {before:?}");
        assert_eq!(self.guest, words, "state for {input:?} from {before:?}");
        counts[want] += 1;
        got == 1
    }
}

// Explore each accepted prefix to depth five, including edits after death.
// Every outgoing rejection must leave the entire guest buffer unchanged.
fn visit(trial: &Trial, depth: u16, counts: &mut Counts) {
    if depth == 5 {
        return;
    }
    for change in [
        Grow,
        Sleep,
        Wake,
        Die,
        Cut(vec![7]),
        Cut(vec![7, 5]),
        Cut(SITE.twig.to_vec()),
        Flower(SITE),
        Flower(OTHER),
        Ripen(SITE, 1),
        Pick(SITE, 1),
        Fall(SITE, 1),
        Ripen(OTHER, 1),
        Pick(OTHER, 1),
        Pick(SITE, 0),
        Flower(Site { slot: 9, ..SITE }),
    ] {
        let mut next = trial.clone();
        if next.apply(input(0, depth, change), counts) {
            visit(&next, depth + 1, counts);
        }
    }
}

fn all_sites(counts: &mut Counts) {
    let mut trial = Trial::new();
    let mut cycle = 0;
    for a in 0..8 {
        for b in 0..6 {
            for c in 0..5 {
                for slot in 0..9 {
                    let site = Site { twig: [a, b, c], slot };
                    cycle += 1;
                    let tick = u64::from(cycle);
                    assert!(trial.apply(input(tick, 0, Flower(site)), counts));
                    assert!(trial.apply(input(tick, 1, Ripen(site, cycle)), counts));
                    assert!(!trial.apply(input(tick, 2, Pick(site, cycle - 1)), counts));
                    assert!(trial.apply(input(tick, 2, Pick(site, cycle)), counts));
                }
                assert!(trial.apply(input(cycle.into(), 3, Cut(vec![a, b, c])), counts));
            }
            assert!(trial.apply(input(cycle.into(), 4, Cut(vec![a, b])), counts));
        }
        assert!(trial.apply(input(cycle.into(), 5, Cut(vec![a])), counts));
    }
}

fn replay(counts: &mut Counts) {
    let mut original = Run::new(1, MODEL);
    let start = original.checkpoint();
    for change in [Flower(SITE), Ripen(SITE, 1), Fall(SITE, 1), Flower(SITE), Ripen(SITE, 2)] {
        original.advance(input(original.cut() as u64 + 1, 0, change)).unwrap();
    }
    let ripe = original.restore(&start, 2).unwrap();
    let picked = ripe.fork(2, "pick early", input(2, 1, Pick(SITE, 1))).unwrap();
    for run in [&original, &picked] {
        let mut trial = Trial::new();
        for entry in run.commits() {
            assert!(trial.apply(entry.input.clone(), counts));
            assert_eq!(trial.rust.fruit(), entry.receipt.fruit);
        }
        assert_eq!(&trial.rust, run.state());
        assert!(!trial.apply(input(6, 0, Pick(SITE, 1)), counts));
    }
}

fn main() {
    // SAFETY: register once and release on this same thread.
    assert_eq!(unsafe { blood_thread_enter() }, 0);
    let mut counts = [0; 9];
    visit(&Trial::new(), 0, &mut counts);
    fresh_cuts(&mut counts);
    all_sites(&mut counts);
    replay(&mut counts);
    let mut trial = Trial::new();
    for path in [vec![], vec![8], vec![7, 6], vec![7, 5, 5], vec![7, 5, 4, 0], vec![u32::MAX]] {
        assert!(!trial.apply(input(1, 0, Cut(path)), &mut counts));
    }
    for event in [
        input(1, 0, Grow),
        input(1, 0, Die),
        input(1, 1, Sleep),
        input(0, u16::MAX, Wake),
        input(2, 0, Wake),
        input(u64::MAX, 0, Grow),
        input(u64::MAX, u16::MAX, Die),
        input(u64::MAX, u16::MAX, Cut(vec![0])),
    ] {
        trial.apply(event, &mut counts);
    }
    unsafe { blood_thread_leave() };
    println!(
        "{} matched trials, {} receipts, {} rejections",
        counts.iter().sum::<usize>(),
        counts[1],
        counts[2..].iter().sum::<usize>()
    );
    println!("codes 1..8: {:?}", &counts[1..]);
}
