// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! One illustrative oak with a single reproductive site in use at a time.
//! The world dates each change. Elapsed ticks alone trigger no development.
//! An organ address survives a change in mesh detail or a winter at rest.

use crate::BUDS;
use osage_run::{Model, Stamp, Transition};
use std::collections::BTreeSet;

/// Immutable program revision and inherited shape of this individual.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Life {
    pub seed: u64,
    pub version: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
    Growing,
    Dormant,
    Dead,
}

/// Zero-based path from the trunk, then an attachment on the terminal twig.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Site {
    pub twig: [u32; 3],
    pub slot: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Flower,
    Ripe,
    Fallen,
    Picked,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fruit {
    pub site: Site,
    /// One-based flowering number on this tree, including previous sites.
    pub cycle: u32,
    pub phase: Phase,
}

/// Each operation on an existing fruit names its site and cycle. An old
/// picking request cannot take a later fruit borne at the same address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Change {
    Grow,
    Sleep,
    Wake,
    Die,
    Cut(Vec<u32>),
    Flower(Site),
    Ripen(Site, u32),
    Fall(Site, u32),
    Pick(Site, u32),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Input {
    pub stamp: Stamp,
    pub change: Change,
}

/// The journal retains the result of earlier cycles after the site is reused.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    pub stage: Stage,
    pub growth: u32,
    pub fruit: Option<Fruit>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct State {
    last: Option<Stamp>,
    cuts: BTreeSet<Vec<u32>>,
    current: Receipt,
}

impl State {
    /// The trunk is the empty path. A dead tree retains its standing wood.
    pub fn supports(&self, path: &[u32]) -> bool {
        path.len() < BUDS.len()
            && path.iter().zip(BUDS).all(|(&slot, limit)| slot < limit)
            && (1..=path.len()).all(|n| !self.cuts.contains(&path[..n]))
    }

    pub fn stage(&self) -> Stage {
        self.current.stage
    }

    /// Number of growth increments admitted by the world.
    pub fn growth(&self) -> u32 {
        self.current.growth
    }

    /// The latest cycle, including its outcome if the organ has detached.
    pub fn fruit(&self) -> Option<Fruit> {
        self.current.fruit
    }
}

impl Model for Life {
    type State = State;
    type Input = Input;
    type Receipt = Receipt;
    type Error = &'static str;

    fn start(&self) -> State {
        State { last: None, cuts: BTreeSet::new(), current: Receipt { stage: Stage::Growing, growth: 0, fruit: None } }
    }

    fn transition(&self, mut state: State, input: &Input) -> Result<Transition<State, Receipt>, Self::Error> {
        if state.last.is_some_and(|last| input.stamp <= last) {
            return Err("give each change a later tick or phase");
        }
        let growing = state.stage() == Stage::Growing;
        let attached = state.fruit().filter(|f| matches!(f.phase, Phase::Flower | Phase::Ripe));
        match &input.change {
            Change::Grow if growing => {
                state.current.growth = state.growth().checked_add(1).ok_or("growth exhausted")?
            }
            Change::Sleep if growing => state.current.stage = Stage::Dormant,
            Change::Wake if state.stage() == Stage::Dormant => state.current.stage = Stage::Growing,
            Change::Die if state.stage() != Stage::Dead => state.current.stage = Stage::Dead,
            Change::Cut(path) if !path.is_empty() && state.supports(path) => {
                state.cuts.retain(|cut| !cut.starts_with(path));
                state.cuts.insert(path.clone());
                // A severed twig takes its flower or ripe fruit down with it.
                if let Some(fruit) = attached.filter(|f| f.site.twig.starts_with(path)) {
                    state.current.fruit = Some(Fruit { phase: Phase::Fallen, ..fruit });
                }
            }
            Change::Flower(site) if growing && attached.is_none() => {
                if !state.supports(&site.twig) || site.slot >= BUDS[site.twig.len()] {
                    return Err("missing flowering site");
                }
                let cycle = state.fruit().map_or(0, |f| f.cycle).checked_add(1).ok_or("cycles exhausted")?;
                state.current.fruit = Some(Fruit { site: *site, cycle, phase: Phase::Flower });
            }
            Change::Ripen(site, cycle) | Change::Fall(site, cycle) | Change::Pick(site, cycle) => {
                let mut fruit = attached.filter(|f| (f.site, f.cycle) == (*site, *cycle)).ok_or("no such organ")?;
                fruit.phase = match (&input.change, fruit.phase) {
                    (Change::Ripen(..), Phase::Flower) if growing => Phase::Ripe,
                    (Change::Fall(..), Phase::Ripe) => Phase::Fallen,
                    (Change::Pick(..), Phase::Ripe) => Phase::Picked,
                    _ => return Err("invalid fruit transition"),
                };
                state.current.fruit = Some(fruit);
            }
            _ => return Err("invalid change for this tree"),
        }
        state.last = Some(input.stamp);
        Ok(Transition { stamp: input.stamp, receipt: state.current, state })
    }
}

#[cfg(test)]
mod tests {
    use super::{Change::*, *};
    use osage_run::{Run, RunError};

    const OAK: Life = Life { seed: 127, version: 1 };
    const SITE: Site = Site { twig: [7, 5, 4], slot: 8 };

    fn at(tick: u64, change: Change) -> Input {
        Input { stamp: Stamp { tick, phase: 0 }, change }
    }

    #[test]
    fn a_fork_changes_one_harvest_without_reusing_a_fruit() {
        let mut tree = Run::new(1, OAK);
        let start = tree.checkpoint();
        for event in [at(10, Flower(SITE)), at(21, Ripen(SITE, 1)), at(29, Fall(SITE, 1)), at(110, Flower(SITE))] {
            tree.advance(event).unwrap();
        }
        let ripe = tree.restore(&start, 2).unwrap();
        let mut picked = ripe.fork(2, "pick before it falls", at(24, Pick(SITE, 1))).unwrap();
        assert_eq!(picked.state().fruit().unwrap().phase, Phase::Picked);
        assert!(picked.advance(at(29, Fall(SITE, 1))).is_err());
        assert!(picked.advance(at(30, Pick(SITE, 1))).is_err());
        assert_eq!(picked.cut(), 3);
        assert_eq!(tree.commits().nth(2).unwrap().receipt.fruit.unwrap().phase, Phase::Fallen);
        assert_eq!(tree.state().fruit(), Some(Fruit { site: SITE, cycle: 2, phase: Phase::Flower }));
        tree.advance(at(121, Ripen(SITE, 2))).unwrap();
        assert!(tree.advance(at(125, Pick(SITE, 1))).is_err());
        tree.advance(at(125, Pick(SITE, 2))).unwrap();
        assert_eq!(tree.restore(&ripe.checkpoint(), tree.cut()).unwrap().state(), tree.state());
        for other in [Life { seed: 128, ..OAK }, Life { version: 2, ..OAK }] {
            assert!(matches!(Run::new(3, other).restore(&start, 0), Err(RunError::WrongModel)));
        }
    }

    #[test]
    fn a_second_season_can_resume_growth_but_death_cannot() {
        let mut tree = Run::new(1, OAK);
        tree.advance(at(1, Grow)).unwrap();
        tree.advance(at(12, Sleep)).unwrap();
        let winter = tree.checkpoint();
        assert!(tree.advance(at(40, Grow)).is_err());
        assert!(tree.advance(at(40, Flower(SITE))).is_err());
        tree.advance(at(101, Wake)).unwrap();
        assert!(tree.advance(at(101, Grow)).is_err());
        tree.advance(Input { stamp: Stamp { tick: 101, phase: 1 }, change: Grow }).unwrap();
        tree.advance(at(150, Die)).unwrap();
        for change in [Wake, Grow, Flower(SITE)] {
            assert!(tree.advance(at(200, change)).is_err());
        }
        assert_eq!(tree.state().stage(), Stage::Dead);
        assert_eq!(tree.state().growth(), 2);
        assert!(tree.state().supports(&SITE.twig));
        assert_eq!(tree.restore(&winter, 2).unwrap().state().stage(), Stage::Dormant);
        assert_eq!(tree.restore(&winter, tree.cut()).unwrap().state(), tree.state());
    }

    #[test]
    fn a_cut_preserves_the_addresses_of_siblings() {
        let mut tree = Run::new(1, OAK);
        let sibling = Site { twig: [7, 4, 4], ..SITE };
        for path in [vec![], vec![8], vec![7, 6], vec![7, 5, 5], vec![7, 5, 4, 0]] {
            assert!(tree.advance(at(1, Cut(path))).is_err());
        }
        assert!(tree.advance(at(1, Flower(Site { slot: 9, ..SITE }))).is_err());
        tree.advance(at(1, Flower(SITE))).unwrap();
        tree.advance(at(2, Cut(vec![7, 5]))).unwrap();
        assert!(tree.state().supports(&[]));
        assert!(tree.state().supports(&[7]));
        assert!(!tree.state().supports(&SITE.twig));
        assert!(tree.state().supports(&sibling.twig));
        assert!(tree.advance(at(3, Flower(SITE))).is_err());
        assert!(tree.advance(at(3, Cut(SITE.twig.to_vec()))).is_err());
        tree.advance(at(3, Flower(sibling))).unwrap();
        assert_eq!(tree.state().fruit().unwrap().site, sibling);
    }
}
