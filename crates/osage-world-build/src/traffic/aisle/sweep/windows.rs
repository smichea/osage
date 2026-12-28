// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Relative departure windows for courses longer than one mask.
//! For every excluded offset retain the exact D-998 retry distance.
//! The first conflicting span pair in time order decides that distance.

use super::{Point, Trace, touches};
use std::hash::{DefaultHasher, Hasher};

const LIMIT: usize = 512;
const SIZE: usize = LIMIT * 2;
const STORAGE: usize = 64 << 20;
const WORK: usize = 1_300_000_000;

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub(in crate::traffic) struct Windows {
    n: usize,
    offsets: Vec<u32>,
    runs: Vec<Run>,
    data: Vec<u8>,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
struct Run {
    shift: i16,
    len: u16,
    at: u32,
}

impl Windows {
    pub fn build<'a>(traces: impl ExactSizeIterator<Item = &'a Trace>) -> Option<Self> {
        let n = traces.len();
        if n == 0 || n > 1024 {
            return None;
        }
        let traces = traces.collect::<Vec<_>>();
        if traces.iter().any(|t| t.duration() > LIMIT as u64) {
            return None;
        }
        let mut result = Self { n, offsets: vec![0; n * n], runs: vec![Run::default()], data: Vec::new() };
        let mut recent = vec![0u32; (4 * n * n).next_power_of_two().min(1 << 18)];
        let trees = traces.iter().map(|t| Tree::build(t)).collect::<Vec<_>>();
        let mut visits = 0;
        let workers = if n < 128 { 1 } else { std::thread::available_parallelism().map_or(1, |p| p.get().min(6)) };
        each_pair(&trees, workers, |pair| {
            visits += pair.visits;
            if visits > WORK {
                return None;
            }
            if pair.first == SIZE {
                return Some(());
            }
            let (a, b) = (pair.a.id, pair.b.id);
            result.encode(a, b, pair.first, &pair.forward[..pair.end], &mut recent);
            if a != b {
                result.encode(b, a, SIZE + 1 - pair.end, &pair.backward[..SIZE + 1 - pair.first], &mut recent);
            }
            (result.bytes() <= STORAGE).then_some(())
        })?;
        result.runs.shrink_to_fit();
        result.data.shrink_to_fit();
        Some(result)
    }

    pub fn bytes(&self) -> usize {
        self.offsets.len() * 4 + self.runs.len() * 8 + self.data.len()
    }

    // Each run stores one shared string of positive jumps. A direct
    // mapped cache is sufficient. Verify every byte even on a hash hit.
    fn encode(&mut self, a: usize, b: usize, mut pos: usize, jumps: &[u8], recent: &mut [u32]) {
        let first = self.runs.len();
        while pos < jumps.len() {
            let Some(delta) = jumps[pos..].iter().position(|&x| x != 0) else { break };
            pos += delta;
            let n = jumps[pos..].iter().position(|&x| x == 0).unwrap_or(jumps.len() - pos);
            let block = &jumps[pos..pos + n];
            let mut hasher = DefaultHasher::new();
            hasher.write(block);
            let key = hasher.finish() as usize & (recent.len() - 1);
            let old = recent[key] as usize;
            if self.data.get(old..old + n) != Some(block) {
                recent[key] = self.data.len() as u32;
                self.data.extend_from_slice(block);
            }
            self.runs.push(Run { shift: pos as i16 - LIMIT as i16, len: n as u16, at: recent[key] });
            pos += n;
        }
        if first < self.runs.len() {
            self.offsets[a * self.n + b] = first as u32;
            self.runs.last_mut().unwrap().len |= 0x8000;
        }
    }

    // Write only conflicting starts. Applying bookings from oldest to
    // newest reproduces the reverse priority scan on each retry.
    pub fn overlay(&self, a: usize, b: usize, relative: i32, out: &mut [u8]) {
        let offset = self.offsets[a * self.n + b] as usize;
        if offset == 0 {
            return;
        }
        for run in &self.runs[offset..] {
            let start = relative + i32::from(run.shift);
            if start >= out.len() as i32 {
                return;
            }
            let count = usize::from(run.len & 0x7fff);
            let skip = (-start).max(0) as usize;
            if skip < count {
                let left = start.max(0) as usize;
                let n = (count - skip).min(out.len() - left);
                let from = run.at as usize + skip;
                out[left..left + n].copy_from_slice(&self.data[from..from + n]);
            }
            if run.len & 0x8000 != 0 {
                return;
            }
        }
    }
}

// Store consecutive time spans as a balanced tree in preorder. A
// subtree over k spans has 2k-1 nodes, with no child allocations.
struct Tree<'a> {
    trace: &'a Trace,
    nodes: Vec<Node>,
}

#[derive(Clone, Copy, Default)]
struct Node {
    lo: Point,
    hi: Point,
    first: usize,
    count: usize,
}

impl<'a> Tree<'a> {
    fn build(trace: &'a Trace) -> Self {
        let n = trace.spans.len();
        let mut tree = Self { trace, nodes: Vec::with_capacity(n * 2 - 1) };
        tree.push(0, n);
        tree
    }

    fn push(&mut self, first: usize, count: usize) -> Node {
        let here = self.nodes.len();
        self.nodes.push(Node::default());
        let (lo, hi) = if count == 1 {
            let s = &self.trace.spans[first];
            ([0, 1].map(|i| s.a[i].min(s.b[i])), [0, 1].map(|i| s.a[i].max(s.b[i])))
        } else {
            let l = self.push(first, count / 2);
            let r = self.push(first + count / 2, count - count / 2);
            ([0, 1].map(|i| l.lo[i].min(r.lo[i])), [0, 1].map(|i| l.hi[i].max(r.hi[i])))
        };
        let node = Node { lo, hi, first, count };
        self.nodes[here] = node;
        node
    }
}

struct Pair<'a> {
    a: &'a Trace,
    b: &'a Trace,
    width: i128,
    forward: [u8; SIZE],
    backward: [u8; SIZE],
    visits: usize,
    first: usize,
    end: usize,
}

// Hand back bounded batches in index order. Storage and work cutoffs
// are independent of thread scheduling. Closing the receivers stops
// all producers even if a limit is reached in the middle of a batch.
fn each_pair<'a>(trees: &[Tree<'a>], workers: usize, mut accept: impl FnMut(&Pair<'a>) -> Option<()>) -> Option<()> {
    let n = trees.len();
    if workers == 1 {
        for (i, a) in trees.iter().enumerate() {
            for b in &trees[i..] {
                accept(&Pair::new(a, b))?;
            }
        }
        return Some(());
    }
    const BATCH: usize = 64;
    let jobs = (0..n).flat_map(|i| (i..n).step_by(BATCH).map(move |j| (i, j))).collect::<Vec<_>>();
    std::thread::scope(|scope| {
        let mut lanes = Vec::new();
        for lane in 0..workers {
            let (tx, rx) = std::sync::mpsc::sync_channel(0);
            let jobs = &jobs;
            std::thread::Builder::new()
                .spawn_scoped(scope, move || {
                    for &(i, j) in jobs.iter().skip(lane).step_by(workers) {
                        let batch =
                            trees[j..n.min(j + BATCH)].iter().map(|b| Pair::new(&trees[i], b)).collect::<Vec<_>>();
                        if tx.send(batch).is_err() {
                            break;
                        }
                    }
                })
                .ok()?;
            lanes.push(rx);
        }
        for i in 0..jobs.len() {
            for pair in lanes[i % workers].recv().ok()? {
                accept(&pair)?;
            }
        }
        Some(())
    })
}

impl<'a> Pair<'a> {
    fn new(a: &Tree<'a>, b: &Tree<'a>) -> Self {
        let mut pair = Pair {
            a: a.trace,
            b: b.trace,
            width: i128::from(a.trace.width) + i128::from(b.trace.width),
            forward: [0; SIZE],
            backward: [0; SIZE],
            visits: 0,
            first: SIZE,
            end: 0,
        };
        pair.visit(&a.nodes, &b.nodes);
        pair
    }

    fn visit(&mut self, a: &[Node], b: &[Node]) {
        self.visits += 1;
        let (x, y) = (&a[0], &b[0]);
        for i in 0..2 {
            if 2 * (i128::from(x.lo[i].max(y.lo[i])) - i128::from(x.hi[i].min(y.hi[i]))) > self.width {
                return;
            }
        }
        // For each relative shift, all common steps in the left
        // subtree precede those in the right one on the split clock.
        if x.count > 1 && x.count >= y.count {
            self.visit(&a[1..], b);
            self.visit(&a[2 * (x.count / 2)..], b);
        } else if y.count > 1 {
            self.visit(a, &b[1..]);
            self.visit(a, &b[2 * (y.count / 2)..]);
        } else {
            let p = &self.a.spans[x.first];
            let q = &self.b.spans[y.first];
            let lo = LIMIT + q.start as usize + 1 - p.end as usize;
            let hi = LIMIT + q.end as usize - p.start as usize;
            if hi - lo == 1 && (self.forward[lo] != 0 || !touches(p.a, p.b, q.a, q.b, self.width)) {
                return;
            }
            // A multi-tick span uses its whole swept box. Each span
            // lasts at most eight ticks here, so both jumps fit u8.
            self.first = self.first.min(lo);
            self.end = self.end.max(hi);
            for k in lo..hi {
                if self.forward[k] == 0 {
                    self.forward[k] = (hi - k) as u8;
                    self.backward[SIZE - k] = (k - lo + 1) as u8;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::Span;
    use super::*;

    #[test]
    fn workers_return_the_same_pairs_in_order_and_stop_at_a_limit() {
        let cases: Vec<_> = (0..135)
            .map(|id| {
                let p = [id as i64, 0];
                Trace { id, width: 11, spans: vec![Span { start: 0, end: 1, a: p, b: p }] }
            })
            .collect();
        let trees = cases.iter().map(Tree::build).collect::<Vec<_>>();
        let collect = |workers, limit| {
            let mut rows = Vec::new();
            let done = each_pair(&trees, workers, |pair| {
                rows.push((pair.a.id, pair.b.id, pair.forward[LIMIT], pair.visits));
                (rows.len() < limit).then_some(())
            });
            (done, rows)
        };
        let serial = collect(1, usize::MAX);
        assert!(serial.0.is_some());
        assert_eq!(serial.1.len(), 135 * 136 / 2);
        for workers in [2, 3, 6] {
            assert_eq!(collect(workers, usize::MAX), serial);
            let stop = collect(workers, 123);
            assert!(stop.0.is_none());
            assert_eq!(stop.1, serial.1[..123]);
        }
    }

    #[test]
    fn each_offset_keeps_the_first_hit_and_both_retry_distances() {
        let mut cases = Vec::new();
        for n in [1u64, 5, 32, 33, 63, 67, 97, 128, 177, 433, 511, 512] {
            let count = n.min(64);
            let mut start = 0;
            let mut p = [-150, 80];
            let mut spans = Vec::new();
            for k in 0..count {
                let end = start + n / count + u64::from(k < n % count);
                let q = [(k * 19 + n * 7) as i64 % 233 - 115, (k * 47 + n * 11) as i64 % 251 - 125];
                spans.push(Span { start, end, a: p, b: q });
                start = end;
                p = q;
            }
            cases.push(Trace { id: cases.len(), width: n % 11 + 1, spans });
        }
        let windows = Windows::build(cases.iter()).unwrap();
        let mut non_unit = 0;
        for a in &cases {
            for b in &cases {
                let mut out = [0u8; SIZE];
                windows.overlay(a.id, b.id, LIMIT as i32, &mut out);
                for (d, jump) in out.into_iter().enumerate() {
                    let direct = a.hit(d as u64, b, LIMIT as u64);
                    let want = direct.map_or(0, |h| h.until - d as u64);
                    assert_eq!(u64::from(jump), want, "{} vs {} at {d}", a.id, b.id);
                    non_unit += usize::from(jump > 1);
                }
                // Clip both ends and overwrite only conflicts.
                for origin in [0, 77, 411, 501, 512, 683, 900] {
                    let mut clipped = [77; 99];
                    windows.overlay(a.id, b.id, LIMIT as i32 - origin as i32, &mut clipped);
                    assert_eq!(
                        clipped,
                        out[origin..origin + 99]
                            .iter()
                            .map(|&v| if v == 0 { 77 } else { v })
                            .collect::<Vec<_>>()
                            .as_slice()
                    );
                }
            }
        }
        assert!(non_unit > 0);
        let mut large = cases.last().unwrap().clone();
        large.spans.last_mut().unwrap().end = 513;
        assert!(Windows::build([&large].into_iter()).is_none());
    }
}
