// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

fn span(id: u64, from: u64, to: u64, min_seconds: i64, max_seconds: i64) -> Span {
    Span { id, from, to, min_seconds, max_seconds, evidence: vec![10 + id] }
}
fn pin(mark: u64, seconds: i64) -> Choice {
    Choice { mark, seconds, rationale: "Test this realization.".into(), approved: true }
}
fn sequence(n: u64, spans: Vec<Span>) -> Sequence {
    Sequence {
        origin: "Watch begins".into(),
        evidence: vec![10],
        marks: (1..=n).map(|id| Mark { id, label: format!("Bell {id}") }).collect(),
        spans,
    }
}

fn extent(rows: &[[i64; 4]], i: usize) -> Window {
    Window { earliest: rows.iter().map(|r| r[i]).min().unwrap(), latest: rows.iter().map(|r| r[i]).max().unwrap() }
}

#[test]
fn compare_every_small_cycle_and_joint_choice_with_integer_schedules() {
    let offsets = [(-2, -1), (-1, 1), (0, 0), (1, 2), (-2, 2), (-1, -1), (1, 1), (0, 2)];
    let choices = [None, Some(-2), Some(-1), Some(0), Some(1), Some(2)];
    let (mut count, mut accepted, mut independent_errors) = (0, 0, 0);
    for &(a, b) in &offsets {
        for &(c, d) in &offsets {
            for &(e, f) in &offsets {
                let seq = sequence(
                    3,
                    vec![
                        span(1, 0, 1, -2, 2),
                        span(2, 0, 2, -2, 2),
                        span(3, 0, 3, -2, 2),
                        span(4, 1, 2, a, b),
                        span(5, 2, 3, c, d),
                        span(6, 3, 1, e, f),
                    ],
                );
                let mut all = vec![];
                for x in -2..=2 {
                    for y in -2..=2 {
                        for z in -2..=2 {
                            if (a..=b).contains(&(y - x)) && (c..=d).contains(&(z - y)) && (e..=f).contains(&(x - z)) {
                                all.push([0, x, y, z]);
                            }
                        }
                    }
                }
                for left in choices {
                    for right in choices {
                        count += 1;
                        let picks: Vec<_> =
                            [left.map(|t| pin(1, t)), right.map(|t| pin(3, t))].into_iter().flatten().collect();
                        let fits = |r: &[i64; 4], p: &Choice| r[p.mark as usize] == p.seconds;
                        let feasible: Vec<_> =
                            all.iter().copied().filter(|r| picks.iter().all(|p| fits(r, p))).collect();
                        let separate = !all.is_empty() && picks.iter().all(|p| all.iter().any(|r| fits(r, p)));
                        independent_errors += usize::from(separate && feasible.is_empty());
                        let result = seq.resolve(&picks);
                        if feasible.is_empty() {
                            assert!(
                                matches!(result,Err(Error::Conflict{with_choices,..}) if with_choices== !all.is_empty())
                            );
                            continue;
                        }
                        accepted += 1;
                        let schedule = result.unwrap();
                        let mut early = [0; 4];
                        let mut late = [0; 4];
                        for i in 0..4 {
                            let mark = &schedule.marks()[&(i as u64)];
                            assert_eq!(mark.source, extent(&all, i));
                            assert_eq!(mark.remaining, extent(&feasible, i));
                            early[i] = mark.remaining.earliest;
                            late[i] = mark.remaining.latest;
                            let proof = schedule.support(i as u64).unwrap();
                            assert!(proof.assertions.contains(&10));
                        }
                        assert!(feasible.contains(&early) && feasible.contains(&late));
                    }
                }
            }
        }
    }
    println!(
        "{count} schedules checked · {accepted} feasible · {independent_errors} extra approvals from independent choices"
    );
    assert_eq!(count, 18432);
    assert!(independent_errors > 0);
}

#[test]
fn a_bound_keeps_its_sources_and_the_decision_that_narrowed_it() {
    let mut seq =
        sequence(4, vec![span(1, 0, 1, -1, 1), span(2, 1, 2, 4, 4), span(3, 2, 3, -1, -1), span(4, 0, 4, 1, 10)]);
    let result = seq.resolve(&[pin(1, 1)]).unwrap();
    let v = &result.marks()[&3];
    assert_eq!(v.source, Window { earliest: 2, latest: 4 });
    assert_eq!(v.remaining.exact(), Some(4));
    let proof = result.support(3).unwrap();
    assert_eq!(proof.spans, [1, 2, 3].into());
    assert_eq!(proof.choices, [1].into());
    assert_eq!(proof.assertions, [10, 11, 12, 13].into());
    assert!(result.support(0).unwrap().spans.is_empty());
    assert!(result.support(42).is_none());
    seq.marks.reverse();
    seq.spans.reverse();
    assert_eq!(seq.resolve(&[pin(1, 1)]).unwrap(), result);
    assert!(matches!(seq.resolve(&[pin(1, 1), pin(3, 2)]), Err(Error::Conflict { with_choices: true, .. })));
}

#[test]
fn signed_extremes_and_invalid_inputs() {
    for s in [i64::MIN, i64::MAX] {
        let seq = sequence(1, vec![span(1, 0, 1, s, s)]);
        assert_eq!(seq.resolve(&[pin(1, s)]).unwrap().marks()[&1].remaining.exact(), Some(s));
    }
    let seq = sequence(2, vec![span(1, 0, 1, i64::MIN, i64::MIN), span(2, 1, 2, -1, -1)]);
    assert_eq!(seq.resolve(&[]), Err(Error::OutOfRange(2)));
    let mut seq = sequence(2, vec![span(1, 0, 1, -5, 2)]);
    assert_eq!(seq.resolve(&[pin(2, 1)]), Err(Error::Unanchored(2)));
    seq.marks.pop();
    for picks in [
        vec![pin(2, 1)],
        vec![pin(0, 0)],
        vec![pin(1, 1), pin(1, 1)],
        vec![Choice { approved: false, ..pin(1, 1) }],
        vec![Choice { rationale: " ".into(), ..pin(1, 1) }],
    ] {
        assert!(matches!(seq.resolve(&picks), Err(Error::InvalidChoice(_))));
    }
    for bad in [
        span(1, 1, 0, 0, 1),
        span(2, 0, 3, 0, 1),
        span(2, 1, 1, 0, 0),
        span(2, 0, 1, 1, 0),
        Span { evidence: vec![], ..span(2, 1, 0, 0, 1) },
    ] {
        seq.spans.push(bad);
        assert!(matches!(seq.resolve(&[]), Err(Error::InvalidSpan(_))));
        seq.spans.pop();
    }
    seq.marks.push(seq.marks[0].clone());
    assert_eq!(seq.resolve(&[]), Err(Error::InvalidMark(1)));
    seq.origin.clear();
    assert_eq!(seq.resolve(&[]), Err(Error::InvalidOrigin));
}

// Dense all-pairs control on small connected inputs. Only the first
// row and column of the final matrix are needed by the mission.
fn closure(seq: &Sequence, choices: &[Choice]) -> Vec<Window> {
    let n = seq.marks.len() + 1;
    let inf = i64::MAX / 4;
    let mut d = vec![vec![inf; n]; n];
    for (i, row) in d.iter_mut().enumerate() {
        row[i] = 0;
    }
    for s in &seq.spans {
        let (a, b) = (s.from as usize, s.to as usize);
        d[a][b] = d[a][b].min(s.max_seconds);
        d[b][a] = d[b][a].min(-s.min_seconds);
    }
    for p in choices {
        let i = p.mark as usize;
        d[0][i] = d[0][i].min(p.seconds);
        d[i][0] = d[i][0].min(-p.seconds);
    }
    for k in 0..n {
        let (above, lower) = d.split_at_mut(k);
        let (pivot, below) = lower.split_first_mut().unwrap();
        for row in above.iter_mut().chain(below) {
            let prefix = row[k];
            if prefix == inf {
                continue;
            }
            for (cell, &tail) in row.iter_mut().zip(pivot.iter()) {
                if tail != inf {
                    *cell = (*cell).min(prefix + tail);
                }
            }
        }
    }
    assert!(d.iter().enumerate().all(|(i, row)| row[i] == 0));
    (0..n).map(|i| Window { earliest: -d[i][0], latest: d[0][i] }).collect()
}

#[test]
fn sparse_schedule_agrees_with_dense_closure() {
    use std::{hint::black_box, time::Instant};
    let n = if cfg!(debug_assertions) { 24 } else { 192 };
    let mut spans: Vec<_> = (1..=n).map(|i| span(i, i - 1, i, 1, 4)).collect();
    for i in 4..=n {
        spans.push(span(n + i, i - 4, i, 6, 9));
    }
    let seq = sequence(n, spans);
    let pin = [pin(n / 2, n as i64)];
    for picks in [&[][..], &pin[..]] {
        let a = seq.resolve(picks).unwrap();
        let b = closure(&seq, picks);
        assert!(a.marks().values().map(|m| m.remaining).eq(b));
    }
    if cfg!(debug_assertions) {
        return;
    }
    let mut times = [vec![], vec![], vec![]];
    for k in 0..21 {
        for j in 0..3 {
            let i = (j + k) % 3;
            let begin = Instant::now();
            match i {
                0 => {
                    black_box(seq.resolve(&[]).unwrap());
                }
                1 => {
                    black_box(seq.resolve(&pin).unwrap());
                }
                _ => {
                    black_box(closure(&seq, &[]));
                    black_box(closure(&seq, &pin));
                }
            }
            times[i].push(begin.elapsed().as_micros());
        }
    }
    for (i, mut t) in times.into_iter().enumerate() {
        t.sort_unstable();
        println!(
            "{} · {n} marks · {} spans · 21 samples µs min/median/max {}/{}/{}",
            ["source", "source + selection", "dense twice"][i],
            seq.spans.len(),
            t[0],
            t[10],
            t[20]
        );
    }
}
