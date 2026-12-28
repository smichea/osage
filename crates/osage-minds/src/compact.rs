// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::collections::BTreeMap;

use crate::Mind;

impl Mind {
    /// Include expired revisions so the earlier ones cannot reappear.
    pub(super) fn latest_revisions(&self, now: u64) -> BTreeMap<(u64, u64), u64> {
        let mut latest = BTreeMap::new();
        for r in self.records.values().filter(|r| r.delivered <= now) {
            let key = (r.topic, r.source);
            let revision = latest
                .entry(key)
                .or_insert_with(|| self.prior.as_ref().and_then(|p| p.latest.get(&key)).copied().unwrap_or_default());
            *revision = (*revision).max(r.revision);
        }
        latest
    }

    /// Discard obsolete records in a forward simulation. Returns the number
    /// removed. Small histories may be left intact to amortize this pass.
    ///
    /// The caller must guarantee globally fresh observation IDs, including
    /// IDs of discarded reports. All subsequent deliveries, compactions and
    /// queries must be at or after `now`. Restore an earlier checkpoint for
    /// earlier queries. For duplicate detection or unrestricted historical
    /// queries keep an ordinary, uncompacted mind.
    pub fn compact_for_unique_stream(&mut self, now: u64) -> usize {
        let before = self.records.len();
        if before < 5 {
            return 0;
        }
        let latest = self.latest_revisions(now);
        self.records.retain(|_, r| {
            if r.delivered > now {
                return true;
            }
            let key = (r.topic, r.source);
            if r.revision != latest[&key] {
                return false;
            }
            if r.expires.is_some_and(|end| end <= now) {
                // A stale report may arrive later. Preserve the revision
                // without keeping expired content or marking new mail as prior.
                self.prior.get_or_insert_with(Default::default).latest.insert(key, r.revision);
                return false;
            }
            true
        });
        if let Some(prior) = &mut self.prior {
            prior.ids.retain(|id| self.records.contains_key(id));
        }
        if before != self.records.len()
            && let Some(entries) = &mut self.citations
        {
            std::sync::Arc::make_mut(entries).retain(|id, _| self.records.contains_key(id));
            if entries.is_empty() {
                self.citations = None;
            }
        }
        before - self.records.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        Agenda, Belief, Goal, Observation, Policy, Reason,
        language::{Book, Entry},
        prelude::Prelude,
    };

    fn policy() -> Policy {
        Policy { actor: 1, trusted: vec![1, 2], topic: 7, verb: 8 }
    }

    fn report(id: u64, revision: u64, value: u64, delivered: u64) -> Observation {
        Observation { id, revision, value, delivered, recipient: 1, source: 1, topic: 7, observed: 0, expires: None }
    }

    fn compare(full: &Mind, live: &Mind, now: u64) {
        let agenda = Agenda::new(&[Goal {
            id: 1,
            topic: 7,
            priority: 1,
            opens: 0,
            before: 100,
            estimated_ticks: 1,
            targets: vec![],
            evidence: vec![1],
        }])
        .unwrap();
        let book = Book::new(&[1, 2].map(|value| Entry {
            actor: 1,
            language: 3,
            topic: 7,
            value,
            form: value + 1,
            speak: true,
            understand: true,
            evidence: vec![3],
        }))
        .unwrap();
        for tick in now..=now + 4 {
            for topic in [7, 9] {
                assert_eq!(live.belief(topic, tick), full.belief(topic, tick));
                assert_eq!(live.support(topic, tick), full.support(topic, tick));
            }
            assert_eq!(live.propose(tick), full.propose(tick));
            assert_eq!(live.briefing(tick, Some(&agenda), None), full.briefing(tick, Some(&agenda), None));
            assert_eq!(agenda.decide(live, tick), agenda.decide(full, tick));
            assert_eq!(book.encode(live, 7, 3, tick), book.encode(full, 7, 3, tick));
        }
    }

    #[test]
    fn forward_decisions_match_across_ties_delays_and_expiry() {
        let mut full = Mind::new(policy());
        let mut live = full.clone();
        let mut dropped = 0;
        for tick in 0..24 {
            for slot in 0..4 {
                let report = Observation {
                    source: if slot == 3 { 2 } else { 1 },
                    topic: if slot == 2 && tick % 2 == 1 { 9 } else { 7 },
                    expires: if slot == 1 { Some(tick + 1) } else { Some(tick + 3) },
                    ..report(
                        1000 - tick * 4 - slot,
                        (tick / 3).saturating_sub(slot % 2 * (tick % 2)),
                        1 + (tick + slot) % 2,
                        tick,
                    )
                };
                assert_eq!(full.observe(&report, tick), live.observe(&report, tick));
                dropped += live.compact_for_unique_stream(tick);
                compare(&full, &live, tick);
            }
        }
        assert!(dropped > 80);
        let mut restored = live.clone();
        for expiry in 24..=28 {
            restored.compact_for_unique_stream(expiry);
            compare(&full, &restored, expiry);
        }
        compare(&full, &live, 23);
    }

    #[test]
    fn an_expired_high_revision_prevents_resurrection_but_all_ties_survive() {
        let mut live = Mind::new(policy());
        for id in 1..=8 {
            let r = Observation { expires: Some(2), ..report(id, 10, 1, 1) };
            live.observe(&r, 1).unwrap();
        }
        assert_eq!(live.compact_for_unique_stream(1), 0);
        assert_eq!(live.support(7, 1), (1..=8).collect::<Vec<_>>());
        assert_eq!(live.compact_for_unique_stream(2), 8);
        live.observe(&report(9, 9, 1, 3), 3).unwrap();
        assert_eq!(live.belief(7, 3), Belief::Unknown);
        live.observe(&report(10, 10, 2, 3), 3).unwrap();
        assert_eq!(live.support(7, 3), [10]);
    }

    #[test]
    fn prelude_marks_survive_compaction_and_buffered_updates_never_leak() {
        let p = Prelude { start: 1, observations: vec![report(1, 9, 1, 0)], encounters: vec![] };
        let opening = p.compile(&[policy()]).unwrap();
        let mut full = opening.mind(1).unwrap().clone();
        for id in 2..6 {
            full.observe(&report(id, 2, 2, 0), 0).unwrap();
        }
        full.observe(&report(6, 10, 2, 4), 4).unwrap();
        let mut live = full.clone();
        assert_eq!(live.compact_for_unique_stream(0), 4);
        compare(&full, &live, 0);
        assert_eq!(live.propose(0).unwrap().reason, Reason::Memory);
        let same_tick = report(7, 9, 1, 0);
        for m in [&mut live, &mut full] {
            m.observe(&same_tick, 0).unwrap();
        }
        compare(&full, &live, 0);
        assert_eq!(live.propose(0).unwrap().reason, Reason::Observation);
        assert_eq!(live.propose(4).unwrap().evidence, [6]);
    }

    #[test]
    fn sustained_revisions_have_constant_storage_per_person() {
        let mut live = Mind::new(policy());
        live.observe(&Observation { topic: 9, ..report(0, 1, 1, 0) }, 0).unwrap();
        for tick in 0..512 {
            live.observe(&report(tick + 1, tick + 1, 2, tick), tick).unwrap();
            live.compact_for_unique_stream(tick);
            assert!(live.records.len() <= 4);
            assert_eq!(live.support(7, tick), [tick + 1]);
            assert_eq!(live.support(9, tick), [0]);
        }
    }
}
