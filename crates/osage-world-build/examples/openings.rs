// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! CPU-only comparison of one scheduled link against parallel openings.
//! Build both maps outside the measurement and alternate the query order.

use osage_world_build::{Anchor, Blueprint, Link, Opening, Person, Space, build};
use std::collections::BTreeSet;
use std::hint::black_box;
use std::time::Instant;

fn assemble(count: u64, grouped: bool) -> Space {
    let duration = 8 * count + 1;
    let hours = (0..count).map(|i| Opening { opens: 8 * i + 1, closes: 8 * i + 6 }).collect::<Vec<_>>();
    let link = Link {
        clearance: None,
        id: 1,
        from: 0,
        to: 1,
        ticks: 3,
        opens: 0,
        closes: duration,
        openings: None,
        pass: None,
        passage: None,
        evidence: vec![1],
    };
    let links = if grouped {
        vec![Link { openings: Some(hours), ..link }]
    } else {
        hours
            .into_iter()
            .enumerate()
            .map(|(i, h)| Link { id: i as u64 + 1, opens: h.opens, closes: h.closes, ..link.clone() })
            .collect()
    };
    let plan = Blueprint {
        frame: "opening control/1".into(),
        links,
        anchors: (0..=1)
            .map(|id| Anchor { clearance: None, id, position_cm: [id as i64, 0, 0], evidence: vec![1] })
            .collect(),
        people: vec![Person {
            door_speed_cm_s: None,
            size: None,
            id: 1,
            at: 0,
            enters: 0,
            leaves: duration,
            passes: vec![],
            evidence: vec![1],
        }],
        required: vec![],
        placement: Default::default(),
    };
    let ids = BTreeSet::from([1]);
    build(&plan, duration, &ids, &ids).unwrap()
}

fn trip(space: &Space, t: u64) -> Option<(u64, u64)> {
    space.route(1, 0, 1, t).map(|r| (r.crossings[0].depart, r.arrival))
}

fn measure(space: &Space, ticks: u64) -> u128 {
    let now = Instant::now();
    for i in 0..4096 {
        black_box(trip(black_box(space), black_box(i % ticks)));
    }
    now.elapsed().as_nanos()
}

fn main() {
    println!("windows,pair,parallel_ns,grouped_ns");
    for count in [1, 4, 16, 64, 256] {
        let ticks = 8 * count;
        let reference = assemble(count, false);
        let grouped = assemble(count, true);
        assert_eq!(grouped.links().len(), 1);
        for t in 0..=ticks {
            assert_eq!(trip(&reference, t), trip(&grouped, t));
        }
        for i in 0..38 {
            let (a, b) = if i % 2 == 0 { (&reference, &grouped) } else { (&grouped, &reference) };
            let x = measure(a, ticks);
            let y = measure(b, ticks);
            if i >= 2 {
                let (par, group) = if i % 2 == 0 { (x, y) } else { (y, x) };
                println!("{count},{},{par},{group}", i - 1);
            }
        }
    }
}
