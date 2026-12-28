// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

// Four events, each on one of five days. Select their dates independently
// and check the actual days in the visit, without propagation or components.
const EDGES: [(usize, usize); 6] = [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)];
type Schedule = [usize; 4];

fn state(s: &Schedule, (a, b): (usize, usize), visit: (usize, usize)) -> Coverage {
    let count = (visit.0..=visit.1).filter(|&i| s[a] <= i && i < s[b]).count();
    match count {
        0 => Coverage::Absent,
        n if n == visit.1 - visit.0 + 1 => Coverage::Certain,
        _ => Coverage::Partial,
    }
}

fn expected(schedules: &[&Schedule], pair: (usize, usize), visit: (usize, usize)) -> Coverage {
    let first = state(schedules[0], pair, visit);
    if schedules.iter().all(|s| state(s, pair, visit) == first) {
        return first;
    }
    Coverage::Uncertain {
        can_cover: schedules.iter().any(|s| state(s, pair, visit) == Coverage::Certain),
        can_omit: schedules.iter().any(|s| state(s, pair, visit) == Coverage::Absent),
    }
}

fn accepts(s: &Schedule, pair: (usize, usize), action: usize, visit: (usize, usize)) -> bool {
    let (a, b) = pair;
    action == 0
        || (s[a] < s[b]
            && match action {
                1 => true,
                2 => state(s, pair, visit) == Coverage::Absent,
                3 => state(s, pair, visit) == Coverage::Certain,
                _ => unreachable!(),
            })
}

#[test]
fn shared_bounds_match_every_five_day_calendar() {
    // Includes the Julian leap day in a Gregorian common year.
    let cal = Calendar::Julian;
    let days = [(2, 27), (2, 28), (2, 29), (3, 1), (3, 2)].map(|(month, day)| Date { year: 1500, month, day });
    let mut total = 0;
    let mut impossible = 0;
    let mut missed = 0;
    let mut compared = 0;
    for windows in [
        [(0, 4); 4],
        [(0, 2), (1, 3), (2, 4), (1, 4)],
        [(1, 1), (0, 4), (0, 4), (3, 3)],
        [(0, 4), (2, 4), (0, 1), (3, 4)],
    ] {
        let dates: Vec<Schedule> = (0..625usize)
            .map(|mut n| {
                std::array::from_fn(|_| {
                    let day = n % 5;
                    n /= 5;
                    day
                })
            })
            .filter(|s: &Schedule| s.iter().zip(windows).all(|(&d, (lo, hi))| (lo..=hi).contains(&d)))
            .collect();
        for visit in [(2, 2), (1, 2), (0, 4)] {
            let period = (days[visit.0], days[visit.1]);
            for mask in 0..1usize << 12 {
                total += 1;
                // Two bits per potential edge. No edge, strict precedence,
                // omitted interval, or whole-visit coverage.
                let action = |i: usize| (mask >> (2 * i)) & 3;
                let compatible: Vec<_> = dates
                    .iter()
                    .filter(|s| EDGES.iter().enumerate().all(|(i, &pair)| accepts(s, pair, action(i), visit)))
                    .collect();
                let mut net = Network::default();
                let mut nodes = [Node::new(0); 4];
                for i in [3, 0, 2, 1] {
                    let (lo, hi) = windows[i];
                    nodes[i] = net.days.add_node(Window::new(i as u64, (days[lo], days[hi])));
                }
                let calculated = (|| {
                    for (i, &(a, b)) in EDGES.iter().enumerate() {
                        let kind = action(i);
                        if kind == 0 {
                            continue;
                        }
                        let pair = (nodes[a], Some(nodes[b]));
                        net.days.add_edge(nodes[a], nodes[b], ());
                        if kind >= 2 {
                            net.decide(pair, kind == 3, period, cal)?;
                        }
                    }
                    net.solve(period, cal)
                })();
                assert_eq!(calculated.is_ok(), !compatible.is_empty(), "{mask} {visit:?} {windows:?}");
                let Ok(index) = calculated else {
                    impossible += 1;
                    if EDGES
                        .iter()
                        .enumerate()
                        .all(|(i, &pair)| dates.iter().any(|s| accepts(s, pair, action(i), visit)))
                    {
                        missed += 1;
                    }
                    continue;
                };
                for (i, v) in nodes.iter().enumerate() {
                    let lo = compatible.iter().map(|s| s[i]).min().unwrap();
                    let hi = compatible.iter().map(|s| s[i]).max().unwrap();
                    let w = net.days[*v];
                    assert_eq!((w.early, w.late), (days[lo], days[hi]), "{mask} {visit:?} {windows:?}");
                }
                for (i, &(a, b)) in EDGES.iter().enumerate() {
                    if action(i) == 0 {
                        continue;
                    }
                    compared += 1;
                    let actual = net.coverage((nodes[a], Some(nodes[b])), &index, period);
                    assert_eq!(actual, expected(&compatible, (a, b), visit), "{mask} {i} {visit:?} {windows:?}");
                }
            }
        }
    }
    println!(
        "{total} graphs · {impossible} impossible · {missed} missed by independent checks · {compared} interval classifications"
    );
    assert!(missed > 0);
}
