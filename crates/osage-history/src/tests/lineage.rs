// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::lineage::{Lineage, Record};

fn slice(count: u64) -> WorldSlice {
    let mut h = case();
    h.assertions = (1..=count).map(|id| Assertion { subject: id, property: "place".into(), ..claim(id) }).collect();
    h.required.clear();
    resolve(&h).unwrap()
}

fn depends(assertion: u64, parents: &[u64]) -> Record {
    Record { assertion, requires: parents.to_vec(), origin: None, corroborated: false }
}

fn leaf(assertion: u64, origin: u64) -> Record {
    Record { origin: Some(origin), ..depends(assertion, &[]) }
}

#[test]
fn copies_cannot_confirm_their_own_source() {
    let mut claims = slice(6);
    claims.selected.get_mut(&2).unwrap().source.as_mut().unwrap().locator = "other edition".into();
    let mut records =
        vec![leaf(1, 80), leaf(2, 80), leaf(3, 90), depends(4, &[1, 3]), depends(5, &[2]), depends(6, &[4, 5])];
    let graph = Lineage::build(&claims, &records).unwrap();
    assert_eq!(graph.roots(6), Some(BTreeSet::from([80, 90])));
    assert_eq!(graph.requires(6), Some(&BTreeSet::from([4, 5])));
    assert_eq!(graph.affected(80), BTreeSet::from([1, 2, 4, 5, 6]));
    assert_eq!(graph.affected(90), BTreeSet::from([3, 4, 6]));
    records[5].corroborated = true;
    assert!(Lineage::build(&claims, &records).unwrap_err().contains("origin 80"));
    records[5].requires = vec![3, 5];
    let revised = Lineage::build(&claims, &records).unwrap();
    assert!(revised.complete(6));
    assert!(revised.corroborated(6));
    assert!(!graph.corroborated(6));
    records[5].requires.reverse();
    records.reverse();
    assert_eq!(Lineage::build(&claims, &records).unwrap(), revised);
}

#[test]
fn inventions_and_unknown_leaves_never_supply_corroboration() {
    let mut claims = slice(5);
    let invented = claims.selected.get_mut(&3).unwrap();
    invented.status = Status::Invented;
    invented.approved = true;
    invented.rationale = Some("fiction".into());
    assert!(Lineage::build(&claims, &[leaf(3, 33)]).is_err());
    let mut records = vec![leaf(1, 11), leaf(2, 22), depends(3, &[1]), depends(5, &[2, 3])];
    let graph = Lineage::build(&claims, &records).unwrap();
    assert!(!graph.complete(5));
    assert_eq!(graph.affected(11), BTreeSet::from([1, 3, 5]));
    assert_eq!(graph.roots(4), Some(BTreeSet::new()));
    assert_eq!(graph.roots(9), None);
    records[3].corroborated = true;
    assert!(Lineage::build(&claims, &records).is_err());
    records[3].requires = vec![1, 4];
    assert!(Lineage::build(&claims, &records).is_err());
    records[3].requires = vec![1];
    assert!(Lineage::build(&claims, &records).is_err());
}

#[test]
fn unselected_references_and_cycles_are_not_silently_removed() {
    let mut h = case();
    h.assertions.push(claim(11));
    h.choices.push(Choice { selected: 10, rationale: "first reading".into() });
    let claims = resolve(&h).unwrap();
    for records in [
        vec![leaf(11, 1)],
        vec![depends(10, &[11])],
        vec![depends(10, &[99])],
        vec![depends(10, &[10])],
        vec![leaf(10, 1), leaf(10, 1)],
    ] {
        assert!(Lineage::build(&claims, &records).is_err());
    }
    let claims = slice(3);
    for records in [
        vec![depends(1, &[2]), depends(2, &[3]), depends(3, &[1])],
        vec![depends(2, &[1, 1])],
        vec![Record { origin: Some(7), ..depends(2, &[1]) }],
    ] {
        assert!(Lineage::build(&claims, &records).is_err());
    }
}

#[test]
fn reverse_impact_matches_independent_closure_for_every_ordered_five_node_graph() {
    let claims = slice(5);
    let mut checks = 0;
    for mask in 0..1024 {
        let mut bit = 1;
        let mut records = Vec::new();
        for id in 1..=5 {
            let mut parents = Vec::new();
            for parent in 1..id {
                if mask & bit != 0 {
                    parents.push(parent);
                }
                bit <<= 1;
            }
            records.push(if parents.is_empty() { leaf(id, 10 * id) } else { depends(id, &parents) });
        }
        let graph = Lineage::build(&claims, &records).unwrap();
        for family in [10, 20, 30, 40, 50] {
            let mut affected: BTreeSet<_> =
                records.iter().filter(|r| r.origin == Some(family)).map(|r| r.assertion).collect();
            loop {
                let before = affected.len();
                for r in records.iter().rev() {
                    if r.requires.iter().any(|id| affected.contains(id)) {
                        affected.insert(r.assertion);
                    }
                }
                if affected.len() == before {
                    break;
                }
            }
            assert_eq!(graph.affected(family), affected);
            for id in 1..=5 {
                assert_eq!(graph.roots(id).unwrap().contains(&family), affected.contains(&id));
            }
            checks += 1;
        }
    }
    println!("impact checks={checks}");
}

#[test]
fn long_dependency_chain_is_iterative() {
    let claims = slice(4096);
    let mut records = vec![leaf(1, 7)];
    records.extend((2..=4096).map(|id| depends(id, &[id - 1])));
    let graph = Lineage::build(&claims, &records).unwrap();
    assert_eq!(graph.roots(4096), Some(BTreeSet::from([7])));
    assert_eq!(graph.affected(7).len(), 4096);
}
