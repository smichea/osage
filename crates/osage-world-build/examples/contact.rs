// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Repeat a scan and a bounded proximity calculation over the same
//! validated frames. Alternate order within the same process.

use osage_world_build::{
    Anchor, Blueprint, Opening, build,
    frames::{Frames, Key, Track},
};
use std::{hint::black_box, time::Instant};

const TICKS: u64 = 65_536;

fn setup(tracks: &[Track]) -> Frames {
    let plan = Blueprint {
        frame: "proximity/1".into(),
        anchors: (0..2).map(|id| Anchor { clearance: None, id, position_cm: [0; 3], evidence: vec![1] }).collect(),
        links: vec![],
        people: vec![],
        placement: Default::default(),
        required: vec![],
    };
    let space = build(&plan, TICKS, &[1].into(), &[1].into()).unwrap();
    Frames::build(&space, TICKS, tracks).unwrap()
}

fn movement(id: u64, x0: i64, x1: i64, y: i64) -> Track {
    Track {
        id,
        anchors: vec![id],
        evidence: vec![1],
        keys: vec![Key { tick: 0, offset_cm: [x0, y, 0] }, Key { tick: TICKS - 1, offset_cm: [x1, y, 0] }],
    }
}

fn scan(f: &Frames, radius: u64) -> Vec<Opening> {
    let mut ranges = vec![];
    let mut start = None;
    for tick in 0..TICKS {
        if f.within(0, 1, tick, radius) {
            start.get_or_insert(tick);
        } else if let Some(opens) = start.take() {
            ranges.push(Opening { opens, closes: tick });
        }
    }
    if let Some(opens) = start {
        ranges.push(Opening { opens, closes: TICKS });
    }
    ranges
}

fn measure<T>(mut query: impl FnMut() -> T, repeat: u32) -> u128 {
    let start = Instant::now();
    for _ in 0..repeat {
        black_box(query());
    }
    start.elapsed().as_nanos() / u128::from(repeat)
}

fn main() {
    println!("label,pair,windows,checks,scan_ns,bounded_ns");
    for (name, f, radius) in [
        ("passing", setup(&[movement(0, -100000, 100000, 30)]), 100),
        ("converging", setup(&[movement(0, 0, 50000, 0), movement(1, 40000, 10000, 15)]), 100),
        ("parallel", setup(&[movement(0, 0, 200000, 0), movement(1, 0, 200000, 100)]), 100),
        ("rounding", setup(&[movement(0, 0, 32768, 0), movement(1, 0, 32767, 0)]), 0),
    ] {
        let intervals = scan(&f, radius);
        let found = f.contact(0, 1, radius, TICKS * 2).unwrap();
        assert_eq!(found.intervals, intervals);
        let repeat = if found.examined < 512 { 128 } else { 1 };
        let direct = || measure(|| scan(black_box(&f), black_box(radius)), 1);
        let bounded = || measure(|| black_box(&f).contact(0, 1, black_box(radius), TICKS * 2).unwrap(), repeat);
        for i in 0..38 {
            let (s, b) = if i % 2 == 0 {
                (direct(), bounded())
            } else {
                let b = bounded();
                (direct(), b)
            };
            if i >= 2 {
                println!("{name},{},{},{},{s},{b}", i - 1, intervals.len(), found.examined);
            }
        }
    }
}
