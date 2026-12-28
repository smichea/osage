// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Two single-source searches give tight bounds relative to mark zero.

use super::{BTreeMap, Error, Span, Support, Window};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Reason {
    Span(u64),
    Choice(u64),
}

#[derive(Clone, Copy)]
struct Edge {
    to: usize,
    weight: i128,
    reason: Reason,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Step {
    from: usize,
    reason: Reason,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub(super) struct Limits {
    pub windows: Vec<Window>,
    paths: [Vec<Option<Step>>; 2],
}

impl Limits {
    pub fn trace(&self, mut i: usize, support: &mut Support) {
        let start = i;
        for path in &self.paths {
            i = start;
            while let Some(step) = path[i] {
                match step.reason {
                    Reason::Span(id) => {
                        support.spans.insert(id);
                    }
                    Reason::Choice(id) => {
                        support.choices.insert(id);
                    }
                }
                i = step.from;
            }
        }
    }
}

pub(super) struct Graph {
    ids: Vec<u64>,
    forward: Vec<Vec<Edge>>,
    reverse: Vec<Vec<Edge>>,
}

impl Graph {
    pub fn new<'a>(indices: &BTreeMap<u64, usize>, spans: impl Iterator<Item = &'a Span>) -> Self {
        let mut g = Self {
            ids: indices.keys().copied().collect(),
            forward: vec![vec![]; indices.len()],
            reverse: vec![vec![]; indices.len()],
        };
        for s in spans {
            g.interval(indices[&s.from], indices[&s.to], s.min_seconds, s.max_seconds, Reason::Span(s.id));
        }
        g
    }

    pub fn choose(&mut self, i: usize, id: u64, seconds: i64) {
        self.interval(0, i, seconds, seconds, Reason::Choice(id));
    }

    fn interval(&mut self, a: usize, b: usize, min: i64, max: i64, reason: Reason) {
        // min <= t[b]-t[a] <= max. Widen before negating i64::MIN.
        for (from, to, weight) in [(a, b, i128::from(max)), (b, a, -i128::from(min))] {
            self.forward[from].push(Edge { to, weight, reason });
            self.reverse[to].push(Edge { to: from, weight, reason });
        }
    }

    pub fn solve(&self, with_choices: bool) -> Result<Limits, Error> {
        let run =
            |edges: &[Vec<Edge>]| shortest(edges).map_err(|at| Error::Conflict { mark: self.ids[at], with_choices });
        let (upper, future) = run(&self.forward)?;
        let (neg_lower, past) = run(&self.reverse)?;
        let mut windows = Vec::with_capacity(self.ids.len());
        for (i, &id) in self.ids.iter().enumerate() {
            let narrow = |s: i128| i64::try_from(s).map_err(|_| Error::OutOfRange(id));
            if upper[i] == i128::MAX {
                return Err(Error::Unanchored(id));
            }
            // Every interval supplies both edges, so reachability is symmetric.
            windows.push(Window { earliest: narrow(-neg_lower[i])?, latest: narrow(upper[i])? });
        }
        Ok(Limits { windows, paths: [past, future] })
    }
}

// Read only distances fixed at the start of this round. A walk can have
// at most one more edge per round, so even signed extreme weights fit in
// i128 on a machine capable of storing the graph. The nth improvement
// needs a negative cycle. Strict improvement also keeps zero cycles out
// of the chosen paths.
fn shortest(edges: &[Vec<Edge>]) -> Result<(Vec<i128>, Vec<Option<Step>>), usize> {
    let n = edges.len();
    let mut distance = vec![i128::MAX; n];
    distance[0] = 0;
    let mut paths = vec![None; n];
    let mut current = vec![(0, 0i128)];
    let mut next = Vec::new();
    let mut queued = vec![false; n];
    for round in 1..=n {
        for (from, d) in current.drain(..) {
            for &Edge { to, weight, reason } in &edges[from] {
                let value = d + weight;
                if value < distance[to] {
                    if round == n {
                        return Err(to);
                    }
                    distance[to] = value;
                    paths[to] = Some(Step { from, reason });
                    if !queued[to] {
                        queued[to] = true;
                        next.push(to);
                    }
                }
            }
        }
        if next.is_empty() {
            break;
        }
        for i in next.drain(..) {
            queued[i] = false;
            current.push((i, distance[i]));
        }
    }
    Ok((distance, paths))
}
