// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::{case, claim, day};
use crate::{Assertion, History, Status, place::*};

fn catalogue() -> History {
    let mut h = case();
    h.assertions.extend([
        Assertion { subject: 2, property: "position_cm/4/5".into(), value: "0,0,0 +/- 2 @ test/1".into(), ..claim(20) },
        Assertion {
            property: "estimate".into(),
            status: Status::Inferred,
            rationale: Some("offset from marker".into()),
            ..claim(21)
        },
        Assertion {
            property: "control".into(),
            status: Status::Invented,
            rationale: Some("synthetic marker".into()),
            source: None,
            approved: true,
            ..claim(22)
        },
    ]);
    h
}

fn site() -> Site {
    Site {
        id: 5,
        place: 4,
        identity: 10,
        edition_assertion: None,
        frame: Frame {
            id: "test/1".into(),
            origin: "marker A".into(),
            datum: "test grid, local floor".into(),
            unit: Unit::Centimetre,
            axes: Axes::EastNorthUp,
        },
        points: vec![
            Point {
                id: 8,
                position_cm: [3, 4, 0],
                uncertainty_cm: 1,
                kind: Kind::Synthetic,
                locator: "fixture A".into(),
                evidence: vec![22, 21],
            },
            Point {
                id: 2,
                position_cm: [0; 3],
                uncertainty_cm: 2,
                kind: Kind::Surveyed,
                locator: "log p.1".into(),
                evidence: vec![20],
            },
        ],
    }
}

#[test]
fn choose_by_identity_and_period_or_report_the_gap() {
    let mut h = catalogue();
    h.assertions.push(Assertion { valid_from: day(18).into(), valid_until: None, ..claim(11) });
    for point in &mut h.assertions[1..4] {
        point.valid_until = None;
    }
    let mut other = Site { id: 6, identity: 11, ..site() };
    other.points[1].evidence = vec![24];
    let (subject, property, value) = other.survey_fields(&other.points[1]);
    h.assertions.push(Assertion {
        subject,
        property,
        value,
        valid_from: day(18).into(),
        valid_until: None,
        ..claim(24)
    });
    let sites = [other.clone(), site()];
    let slice = crate::resolve(&h).unwrap();
    assert_eq!(resolve(&slice, 4, &sites).unwrap().id, 5);
    assert_eq!(resolve(&slice, 9, &sites), Err(Error::Missing(9)));
    assert!(matches!(resolve(&slice, 4, &[other]), Err(Error::Inactive { .. })));
    for (place, identity) in [(7, 10), (4, 20)] {
        assert!(matches!(
            resolve(&slice, place, &[Site { place, identity, ..site() }]),
            Err(Error::InvalidIdentity { .. })
        ));
    }
    assert_eq!(resolve(&slice, 4, &[site(), site()]), Err(Error::DuplicateSite(5)));
    assert_eq!(
        resolve(&slice, 4, &[site(), Site { id: 3, ..site() }]),
        Err(Error::Ambiguous { place: 4, sites: vec![3, 5] })
    );
    h.date = day(18).into();
    assert_eq!(resolve(&crate::resolve(&h).unwrap(), 4, &sites).unwrap().id, 6);
    h.revision = 1;
    assert!(matches!(resolve(&crate::resolve(&h).unwrap(), 4, &sites), Err(Error::Inactive { revision: 1, .. })));
}

#[test]
fn a_survey_is_specific_to_one_place_edition_point_frame_position_and_bound() {
    let mut h = catalogue();
    h.assertions.push(Assertion { property: "episode".into(), value: "Land in sight".into(), ..claim(30) });
    h.assertions.push(Assertion { subject: 9, ..claim(31) });
    let slice = crate::resolve(&h).unwrap();
    let resolver = Resolver::new(slice.clone(), &[]).unwrap();
    let original = site();
    let point = &original.points[1];
    assert_eq!(original.survey_fields(point), (2, "position_cm/4/5".into(), "0,0,0 +/- 2 @ test/1".into()));
    let check = |s: &Site| {
        let sites = std::slice::from_ref(s);
        let direct = resolve(&slice, s.place, sites);
        assert_eq!(resolver.resolve(s.place, sites), direct);
        direct
    };
    assert!(check(&original).is_ok());
    for edit in 0..10 {
        let mut s = original.clone();
        let p = &mut s.points[1];
        match edit {
            0 => {
                s.place = 9;
                s.identity = 31;
            }
            1 => s.id = 6,
            2 => p.id = 3,
            3 => s.frame.id = "test/2".into(),
            4..=6 => p.position_cm[edit - 4] = -1,
            7 => p.uncertainty_cm = 1,
            8 => p.evidence = vec![30],
            _ => p.evidence = vec![31],
        }
        let expected = Error::UnsupportedKind { point: p.id, kind: Kind::Surveyed };
        assert_eq!(check(&s), Err(expected), "substitution {edit}");
    }

    // A narrative may provide context alongside the actual measurement.
    let mut s = original;
    s.points[1].evidence = vec![30, 20];
    assert!(check(&s).is_ok());
    // An unrelated identity cannot be passed off as geometric support.
    s.points[0].evidence.push(31);
    assert_eq!(check(&s), Err(Error::UnsupportedKind { point: 8, kind: Kind::Synthetic }));
    s.points[0].evidence.push(99);
    assert_eq!(check(&s), Err(Error::InactiveEvidence { point: 8, assertion: 99 }));
}

#[test]
fn coordinates_need_separate_support_and_explicit_units() {
    let slice = crate::resolve(&catalogue()).unwrap();
    let mut s = site();
    let bind = |s: &Site| resolve(&slice, 4, std::slice::from_ref(s));
    assert_eq!(s.references().collect::<Vec<_>>(), [10, 22, 21, 20]);
    let resolved = bind(&s).unwrap();
    assert_eq!(resolved.points[0].id, 2);
    assert_eq!(resolved.points[1].evidence, [10, 21, 22]);
    assert_eq!(bind(&resolved).unwrap(), resolved);
    s.points.reverse();
    s.points[1].evidence.reverse();
    assert_eq!(bind(&s).unwrap(), resolved);
    s.points[1].kind = Kind::Surveyed;
    assert!(matches!(bind(&s), Err(Error::UnsupportedKind { .. })));
    s.points[1].kind = Kind::Inferred;
    s.points[1].evidence = vec![20, 21];
    assert!(bind(&s).is_ok());
    s.points[1].evidence = vec![10];
    assert!(matches!(bind(&s), Err(Error::UnsupportedKind { .. })));
    s.points[1].evidence = vec![88];
    assert_eq!(bind(&s), Err(Error::InactiveEvidence { point: 8, assertion: 88 }));
    s.points[1].locator = " ".into();
    assert_eq!(bind(&s), Err(Error::MissingLocator(8)));
    s.points[1] = s.points[0].clone();
    assert_eq!(bind(&s), Err(Error::DuplicatePoint(2)));
    s.points.clear();
    assert_eq!(bind(&s), Err(Error::EmptySite(5)));
    s.frame.origin.clear();
    assert_eq!(bind(&s), Err(Error::InvalidFrame(5)));
}

#[test]
fn uncertainty_boundaries_and_full_width_sums() {
    let s = site();
    assert_eq!(s.range(2, 8, 1), Ok(Range::Outside));
    assert_eq!(s.range(2, 8, 2), Ok(Range::Uncertain));
    assert_eq!(s.range(2, 8, 7), Ok(Range::Uncertain));
    assert_eq!(s.range(2, 8, 8), Ok(Range::Within));
    assert_eq!(s.range(8, 8, 0), Ok(Range::Within));
    assert_eq!(s.range(2, 3, 100), Err(Error::MissingPoint(3)));
    let (a, b, m) = ([i64::MIN; 3], [i64::MAX; 3], u64::MAX);
    assert_eq!(classify(a, 0, b, 0, m), Range::Outside);
    assert_eq!(classify(a, m, b, m, m), Range::Uncertain);
    assert_eq!(classify(a, m, b, m, 0), Range::Uncertain);
    assert_eq!(classify(a, m / 2, b, 0, m), Range::Outside);
    assert_eq!(classify(a, 0, [i64::MAX, i64::MIN, i64::MIN], 0, m), Range::Within);
    assert_eq!(classify(a, 1, [i64::MAX, i64::MIN, i64::MIN], 0, m), Range::Uncertain);
    assert_eq!(classify(a, m, a, 0, m), Range::Within);
}

#[test]
fn small_centres_match_direct_distance_bounds() {
    // All exact threshold ties here have an integer square root.
    let mut count = 0;
    for x in -4..=4 {
        for y in -4..=4 {
            for z in -4..=4 {
                let d = ((x * x + y * y + z * z) as f64).sqrt();
                for a in 0..=3 {
                    for b in 0..=3 {
                        let error = (a + b) as f64;
                        for r in 0..=13 {
                            let expected = if d + error <= r as f64 {
                                Range::Within
                            } else if d - error > r as f64 {
                                Range::Outside
                            } else {
                                Range::Uncertain
                            };
                            assert_eq!(classify([x, y, z], a, [0; 3], b, r), expected);
                            count += 1;
                        }
                    }
                }
            }
        }
    }
    assert_eq!(count, 163_296);
}

fn depends(assertion: u64, parents: &[u64]) -> crate::lineage::Record {
    crate::lineage::Record { assertion, origin: None, requires: parents.to_vec(), corroborated: false }
}

#[test]
fn an_indirect_invention_cannot_be_surveyed_or_inferred() {
    let slice = crate::resolve(&catalogue()).unwrap();
    let mut s = site();
    s.points.remove(0);
    let bind = |resolver: &Resolver, s: &Site| resolver.resolve(4, std::slice::from_ref(s));
    let untraced = Resolver::new(slice.clone(), &[]).unwrap();
    assert_eq!(bind(&untraced, &s), resolve(&slice, 4, std::slice::from_ref(&s)));
    assert_eq!(untraced.slice(), &slice);
    let (_, lineage) = untraced.into_parts();
    assert!(!lineage.complete(20));
    assert_eq!(lineage.weakest_status(20), Some(Status::Supported));
    assert_eq!(lineage.weakest_status(99), None);

    let estimate = Resolver::new(slice.clone(), &[depends(20, &[21])]).unwrap();
    let invented = Resolver::new(slice.clone(), &[depends(20, &[21]), depends(21, &[22])]).unwrap();
    assert!(matches!(bind(&estimate, &s), Err(Error::UnsupportedKind { point: 2, .. })));
    assert!(matches!(bind(&invented, &s), Err(Error::UnsupportedKind { point: 2, .. })));
    s.points[0].kind = Kind::Inferred;
    assert!(bind(&estimate, &s).is_ok());
    assert!(matches!(bind(&invented, &s), Err(Error::UnsupportedKind { point: 2, .. })));
    s.points[0].kind = Kind::Synthetic;
    let bound = bind(&invented, &s).unwrap();
    assert_eq!(bound.points[0].evidence, [10, 20]);
    assert!(bound.report().contains("Synthetic"));
    assert_eq!(invented.into_parts().1.weakest_status(20), Some(Status::Invented));

    // The identity's prerequisites matter only if a coordinate claim
    // explicitly relies on the identity. Identity alone is never enough.
    let identity = Resolver::new(slice.clone(), &[depends(10, &[22])]).unwrap();
    s.points[0].kind = Kind::Surveyed;
    s.points[0].evidence = vec![10, 20];
    assert!(bind(&identity, &s).is_ok());
    let via_identity = Resolver::new(slice.clone(), &[depends(10, &[22]), depends(20, &[10])]).unwrap();
    assert!(bind(&via_identity, &s).is_err());
    s.points[0].evidence = vec![10];
    assert!(bind(&identity, &s).is_err());
    assert!(Resolver::new(slice.clone(), &[depends(20, &[21]), depends(21, &[20])]).is_err());
    assert!(Resolver::new(slice, &[depends(20, &[99])]).is_err());
}

#[test]
fn status_matches_repeated_closure_over_all_ordered_five_node_graphs() {
    use std::collections::BTreeSet;
    let mut h = catalogue();
    h.assertions.push(Assertion { property: "second sample".into(), ..claim(23) });
    let slice = crate::resolve(&h).unwrap();
    let order = [22, 21, 20, 23, 10];
    let mut checks = 0;
    for mask in 0..1024 {
        let mut bit = 1;
        let mut records = Vec::new();
        for (i, &id) in order.iter().enumerate() {
            let mut r = depends(id, &[]);
            for &prior in &order[..i] {
                if mask & bit != 0 {
                    r.requires.push(prior);
                }
                bit <<= 1;
            }
            records.push(r);
        }
        let (_, graph) = Resolver::new(slice.clone(), &records).unwrap().into_parts();
        for id in order {
            let mut closure = BTreeSet::from([id]);
            loop {
                let prior = closure.len();
                for record in &records {
                    if closure.contains(&record.assertion) {
                        closure.extend(record.requires.iter().copied());
                    }
                }
                if closure.len() == prior {
                    break;
                }
            }
            let expected = if closure.contains(&22) {
                Status::Invented
            } else if closure.contains(&21) {
                Status::Inferred
            } else {
                Status::Supported
            };
            assert_eq!(graph.weakest_status(id), Some(expected));
            checks += 1;
        }
    }
    assert_eq!(checks, 5120);
}

#[test]
fn deep_shared_chain_is_iterative() {
    let mut h = catalogue();
    let mut records = Vec::new();
    let mut previous = 22;
    for id in 100..4196 {
        h.assertions.push(Assertion { subject: id, property: "sample".into(), ..claim(id) });
        records.push(depends(id, &[previous]));
        previous = id;
    }
    records.reverse();
    let resolver = Resolver::new(crate::resolve(&h).unwrap(), &records).unwrap();
    let mut s = site();
    for p in &mut s.points {
        p.kind = Kind::Synthetic;
        p.evidence = vec![previous];
    }
    assert!(resolver.resolve(4, &[s]).is_ok());
}

fn dated_plan(id: u64, edition: u64) -> (Site, Assertion) {
    let mut s = Site { id, edition_assertion: Some(edition), ..site() };
    s.points.truncate(1);
    let (subject, property, value) = s.edition_fields();
    (s, Assertion { subject, property: property.into(), value, ..claim(edition) })
}

#[test]
fn one_identity_spans_changed_drawings_and_retroactive_corrections() {
    let mut h = catalogue();
    for a in &mut h.assertions {
        a.valid_until = None;
    }
    let (a, early) = dated_plan(5, 30);
    let (b, mut late) = dated_plan(6, 31);
    late.valid_from = day(18).into();
    late.valid_until = Some(day(21).into());
    late.known_until = Some(4);
    let (c, mut correction) = dated_plan(7, 32);
    correction.valid_from = day(18).into();
    correction.valid_until = Some(day(21).into());
    correction.known_from = 4;
    h.assertions.extend([early, late, correction]);
    let mut sites = [a, b, c];
    for date in 15..=22 {
        for revision in 1..=5 {
            h.date = day(date).into();
            h.revision = revision;
            let slice = crate::resolve(&h).unwrap();
            let oracle = match (date, revision) {
                (16..=17, 2..) => Some((5, 30)),
                (18..=20, 2..=3) => Some((6, 31)),
                (18..=20, 4..) => Some((7, 32)),
                _ => None,
            };
            for _ in 0..2 {
                let actual = resolve(&slice, 4, &sites);
                let resolver = Resolver::new(slice.clone(), &[]).unwrap();
                assert_eq!(resolver.resolve(4, &sites), actual);
                if let Some((id, plan)) = oracle {
                    let s = actual.unwrap();
                    assert_eq!((s.id, s.identity, s.edition_assertion), (id, 10, Some(plan)));
                    assert_eq!(s.points[0].evidence, [10, 21, 22, plan]);
                    assert_eq!(resolve(&slice, 4, std::slice::from_ref(&s)), Ok(s));
                } else {
                    assert!(matches!(actual, Err(Error::Inactive { .. })));
                }
                sites.reverse();
            }
        }
    }
}

#[test]
fn selecting_a_drawing_requires_its_own_approval_and_never_uses_point_availability() {
    let mut h = catalogue();
    let (a, first) = dated_plan(5, 30);
    let (mut b, second) = dated_plan(6, 31);
    h.assertions.extend([first, second]);
    b.points[0].evidence = vec![404];
    assert!(matches!(crate::resolve(&h).unwrap_err().as_slice(),
        [crate::Diagnostic::Conflict { subject: 4, candidates, .. }] if candidates == &[30,31]));
    h.choices.push(crate::Choice { selected: 31, rationale: "Use the second drawing".into() });
    let slice = crate::resolve(&h).unwrap();
    assert_eq!(resolve(&slice, 4, &[a.clone(), b.clone()]), Err(Error::InactiveEvidence { point: 8, assertion: 404 }));
    b.points[0].evidence = vec![31, 10];
    assert_eq!(resolve(&slice, 4, &[a.clone(), b]), Err(Error::UnsupportedKind { point: 8, kind: Kind::Synthetic }));
    let legacy = Site { id: 7, ..site() };
    for sites in [[a.clone(), legacy.clone()], [legacy, a]] {
        assert_eq!(resolve(&slice, 4, &sites), Err(Error::MixedEditions { place: 4, identity: 10 }));
    }
    h.assertions.iter_mut().find(|a| a.id == 31).unwrap().source.as_mut().unwrap().approved = false;
    assert!(matches!(crate::resolve(&h).unwrap_err().as_slice(), [crate::Diagnostic::InvalidAssertion { id: 31, .. }]));
}

#[test]
fn selected_plan_cannot_be_lost_when_the_place_identity_changes() {
    let mut h = catalogue();
    h.assertions[0].valid_from = day(17).into();
    let (mut previous, plan) = dated_plan(6, 30);
    previous.identity = 11;
    h.assertions.extend([
        Assertion { valid_until: Some(day(17).into()), ..claim(11) },
        Assertion { known_from: 3, ..plan },
        Assertion { subject: 9, property: "site_edition".into(), value: "7 @ test/1".into(), ..claim(31) },
    ]);
    let sites = [site(), previous];
    for (date, revision) in [(16, 3), (17, 2), (17, 3)] {
        h.date = day(date).into();
        h.revision = revision;
        let slice = crate::resolve(&h).unwrap();
        let resolver = Resolver::new(slice.clone(), &[]).unwrap();
        for drawings in [&sites[..], &sites[..1]] {
            let result = resolve(&slice, 4, drawings);
            assert_eq!(resolver.resolve(4, drawings), result);
            match (date, revision) {
                (16, _) if drawings.len() == 1 => assert!(matches!(result, Err(Error::Inactive { .. }))),
                (16, _) => assert_eq!(result.unwrap().points[0].evidence, [11, 21, 22, 30]),
                (17, 2) => assert_eq!(result.unwrap().id, 5),
                _ => assert_eq!(result, Err(Error::InvalidEdition { site: 5, assertion: 30 })),
            }
        }
    }

    // Even when a disputed plan is chosen explicitly, the matching
    // drawing ID alone cannot stand in for the missing evidence link.
    let (current, alternative) = dated_plan(5, 32);
    h.assertions.push(alternative);
    h.choices.push(crate::Choice { selected: 32, rationale: "Use the corrected plan".into() });
    let slice = crate::resolve(&h).unwrap();
    assert_eq!(resolve(&slice, 4, &sites), Err(Error::InvalidEdition { site: 5, assertion: 32 }));
    assert_eq!(resolve(&slice, 4, &[current]).unwrap().points[0].evidence, [10, 21, 22, 32]);
}

#[test]
fn an_edition_claim_identifies_the_place_drawing_and_frame_exactly() {
    let (s, valid) = dated_plan(5, 30);
    assert_eq!(s.edition_fields(), (4, "site_edition", "5 @ test/1".into()));
    for wrong in [
        Assertion { subject: 3, ..valid.clone() },
        Assertion { property: "episode".into(), ..valid.clone() },
        Assertion { value: "6 @ test/1".into(), ..valid.clone() },
        Assertion { value: "5 @ test/2".into(), ..valid.clone() },
    ] {
        let mut h = catalogue();
        h.assertions.push(wrong);
        let slice = crate::resolve(&h).unwrap();
        assert_eq!(resolve(&slice, 4, std::slice::from_ref(&s)), Err(Error::InvalidEdition { site: 5, assertion: 30 }));
    }
}

#[test]
fn an_assumed_measurement_keeps_its_source_but_cannot_certify_a_survey() {
    use crate::{Period, Presence, lineage::Record, resolve_with};
    let mut h = catalogue();
    let march = Period { year: 1521, month: Some(3), day: None };
    let decision = |assertion| Presence {
        assertion,
        period: h.date,
        present: true,
        rationale: "Test the early report".into(),
        approved: true,
    };
    h.assertions[1].valid_from = march;
    let slice = resolve_with(&h, &[decision(20)]).unwrap();
    assert_eq!(slice.selected[&20].status, Status::Supported);
    assert_eq!(slice.dated_status(20), Some(Status::Invented));
    let surveyed = Err(Error::UnsupportedKind { point: 2, kind: Kind::Surveyed });
    assert_eq!(resolve(&slice, 4, &[site()]), surveyed);
    let mut synthetic = site();
    synthetic.points[1].kind = Kind::Synthetic;
    assert!(resolve(&slice, 4, &[synthetic.clone()]).is_ok());

    // A precise claim depending on a dated assumption inherits its limits.
    h.assertions[1].valid_from = day(16).into();
    h.assertions.push(Assertion { valid_from: march, property: "ref".into(), ..claim(50) });
    let slice = resolve_with(&h, &[decision(50)]).unwrap();
    let records = [
        Record { assertion: 50, origin: Some(9), requires: vec![], corroborated: false },
        Record { assertion: 20, origin: None, requires: vec![50], corroborated: false },
    ];
    let resolver = Resolver::new(slice, &records).unwrap();
    assert_eq!(resolver.resolve(4, &[site()]), surveyed);
    assert!(resolver.resolve(4, &[synthetic]).is_ok());
    let (_, lineage) = resolver.into_parts();
    assert_eq!(lineage.roots(20), Some([9].into()));
    assert_eq!(lineage.affected(9), [20, 50].into());
    for id in [20, 50] {
        assert!(!lineage.complete(id));
        assert_eq!(lineage.weakest_status(id), Some(Status::Invented));
    }
}
