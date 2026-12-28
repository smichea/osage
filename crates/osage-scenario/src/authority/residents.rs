// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Population snapshots shared by the package, writer and checkpoints.
//! The actor index is immutable. A transaction copies the page directory
//! and only the pages whose occupants it changes.

use super::{Arc, BTreeMap, Resident};
use std::ops::Index;

const PAGE: usize = 16;

#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Residents {
    rows: Arc<BTreeMap<u64, usize>>,
    pages: Arc<Vec<Arc<[Resident]>>>,
}

impl Residents {
    pub(crate) fn new(people: BTreeMap<u64, Resident>) -> Self {
        let rows = people.keys().enumerate().map(|(i, &id)| (id, i)).collect();
        let mut pages = Vec::with_capacity(people.len().div_ceil(PAGE));
        let mut entries = people.into_values();
        while entries.len() > 0 {
            pages.push(entries.by_ref().take(PAGE).collect());
        }
        Self { rows: Arc::new(rows), pages: Arc::new(pages) }
    }

    pub(crate) fn get(&self, actor: &u64) -> Option<&Resident> {
        let row = *self.rows.get(actor)?;
        Some(&self.pages[row / PAGE][row % PAGE])
    }

    pub(super) fn get_mut(&mut self, actor: &u64) -> Option<&mut Resident> {
        let row = *self.rows.get(actor)?;
        let pages = Arc::make_mut(&mut self.pages);
        let page = Arc::make_mut(&mut pages[row / PAGE]);
        Some(&mut page[row % PAGE])
    }
}

impl Index<&u64> for Residents {
    type Output = Resident;

    fn index(&self, actor: &u64) -> &Resident {
        self.get(actor).expect("an admitted actor has an assigned row")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Draft, Frame, compile, run::Model};

    #[test]
    fn one_write_copies_only_its_page_including_a_short_final_page() {
        let d = Draft::from_json(include_str!("../../tests/data/score.json")).unwrap();
        let base = compile(&d).unwrap();
        let actor = &base.people[&10];
        let count = PAGE * 2 + 1;
        let ids = (0..count).map(|i| (i as u64) * 1001);
        let people = Residents::new(ids.clone().map(|id| (id, actor.clone())).collect());
        for (index, id) in ids.enumerate() {
            let mut fork = people.clone();
            assert!(Arc::ptr_eq(&fork.pages, &people.pages));
            assert!(fork.get_mut(&u64::MAX).is_none());
            assert!(Arc::ptr_eq(&fork.pages, &people.pages));
            fork.get_mut(&id).unwrap().at = 999;
            assert_eq!(people[&id].at, actor.at);
            assert!(Arc::ptr_eq(&fork.rows, &people.rows));
            for (p, page) in fork.pages.iter().enumerate() {
                assert_eq!(Arc::ptr_eq(page, &people.pages[p]), p != index / PAGE);
            }
        }
    }

    #[test]
    fn a_full_scan_agrees_on_every_decision_and_pending_arrival() {
        // Force a visit even for dormant people. Derive arrivals from
        // actual travel, independently of the scheduled callback.
        for source in [
            include_str!("../../tests/data/verse.json"),
            include_str!("../../tests/data/score.json"),
            include_str!("../../tests/data/sighting.json"),
            include_str!("../../tests/data/messenger.json"),
            include_str!("../../tests/data/witness.json"),
            include_str!("../../tests/data/ferry.json"),
        ] {
            let d = Draft::from_json(source).unwrap();
            let model = compile(&d).unwrap();
            let mut scheduled = model.start();
            let mut scanned = model.start();
            for tick in 0..d.duration {
                let mut expected = BTreeMap::<u64, Vec<u64>>::new();
                for &id in model.cast.keys() {
                    scanned.ready.push(id);
                    if let Some(trip) = &scanned.people[&id].journey {
                        expected.entry(trip.route.arrival).or_default().push(id);
                    }
                }
                let mut due = (*scheduled.arrivals).clone();
                for ids in due.values_mut() {
                    ids.sort_unstable();
                }
                assert_eq!(due, expected);
                scanned.arrivals = Arc::new(expected);
                let frame = Frame::default();
                let a = model.apply(&mut scheduled, &frame).unwrap();
                let b = model.apply(&mut scanned, &frame).unwrap();
                assert_eq!(a, b, "tick {tick}");
                assert_eq!(scheduled.people, scanned.people);
                assert_eq!(scheduled.pending, scanned.pending);
                assert_eq!(scheduled.custody, scanned.custody);
                assert_eq!(scheduled.progress, scanned.progress);
                assert_eq!(scheduled.ready, scanned.ready);
            }
        }
    }
}
