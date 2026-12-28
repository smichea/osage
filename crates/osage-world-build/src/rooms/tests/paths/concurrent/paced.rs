// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use crate::{
    BuildError, Trip,
    placement::{Role, Slot},
    scope::Dependencies,
};

fn rooms() -> Layout {
    let mut l = plan(0, [-500, 0], [500, 0], -40, 1);
    l.standing_gap_cm = 6.try_into().ok();
    l.doors[0].closes = 100;
    l
}

fn assemble(l: &Layout, bp: &Blueprint, hz: u32) -> Result<(Space, Standing), BuildError> {
    let ids = BTreeSet::from([1, 2, 3]);
    crate::prepare(bp, l.doors[0].closes + 1, &ids, &ids)?.populate_rooms(l, hz)
}

#[test]
fn a_mandatory_trip_can_change_the_matching_after_places_are_known() {
    let layout = rooms();
    let mut bp = blueprint(&layout, 0, None, |_| 54);
    for id in [21, 22] {
        bp.placement.roles.push(Role {
            id,
            enters: 0,
            leaves: 100,
            size: Size::new(54, 185),
            door_speed_cm_s: None,
            passes: vec![7],
            evidence: vec![1],
            needs: Default::default(),
        });
    }
    for (id, at) in [(31, 8), (32, 4)] {
        bp.placement.slots.push(Slot {
            id,
            at,
            opens: 0,
            closes: 100,
            tags: Default::default(),
            evidence: vec![if id == 31 { 1 } else { 2 }],
        });
    }
    let trip = Trip { actor: 21, depart: 0, to: 4, before: 2 };
    bp.required.push(trip);
    let (plain, _) = assemble(&layout, &bp, 1).unwrap();
    assert_eq!(plain.assigned()[&21], 31);
    assert_eq!(plain.witnesses()[&trip].arrival, 1);
    bp.placement.roles[0].door_speed_cm_s = 100.try_into().ok();
    let (paced, standing) = assemble(&layout, &bp, 1).unwrap();
    assert_eq!(paced.assigned(), &[(21, 32), (22, 31)].into());
    assert_eq!(paced.people()[&21].evidence, [1, 2]);
    assert_eq!(paced.people()[&22].at, 8);
    assert_eq!(paced.witnesses()[&trip].arrival, 0);
    assert!(paced.crossing_ticks(21, 12).unwrap() > 1);
    for id in [21, 22] {
        for room in [4, 8] {
            assert!(standing.place(id, room).is_some());
        }
    }
    bp.placement.roles.reverse();
    bp.placement.slots.reverse();
    assert_eq!(assemble(&layout, &bp, 1).unwrap(), (paced, standing));
    bp.required.push(Trip { actor: 22, ..trip });
    bp.placement.roles[0].door_speed_cm_s = 100.try_into().ok();
    assert!(matches!(assemble(&layout, &bp, 1), Err(BuildError::InsufficientSlots(_))));
}

#[test]
fn the_whole_paced_leg_must_fit_the_opening_and_the_stay() {
    let layout = rooms();
    let mut bp = blueprint(&layout, 1, None, |_| 54);
    bp.people[0].door_speed_cm_s = 100.try_into().ok();
    let (base, plan) = assemble(&layout, &bp, 1).unwrap();
    let ticks = base.crossing_ticks(100, 12).unwrap();
    assert!(ticks >= 10);
    assert_eq!(ticks, plan.courses()[&(100, 12)].ticks().unwrap());
    assert_eq!(base.crossing_ticks(100, 13), Some(ticks));
    assert!(layout.standing(&[1, 2, 3].into(), &base).is_err());
    let hours = vec![
        Opening { opens: 0, closes: ticks - 1 },
        Opening { opens: ticks + 5, closes: 2 * ticks + 4 },
        Opening { opens: 50, closes: 50 + ticks },
    ];
    for link in &mut bp.links {
        link.openings = Some(hours.clone());
    }
    let end = 50 + ticks;
    let trip = Trip { actor: 100, to: 4, depart: 0, before: end + 1 };
    bp.required.push(trip);
    let (space, _) = assemble(&layout, &bp, 1).unwrap();
    assert_eq!(space.witnesses()[&trip].crossings[0].depart, 50);
    assert_eq!(space.witnesses()[&trip].arrival, end);
    assert_eq!(space.scope(end + 1, &[100], &Dependencies::default()).unwrap().arrivals[&100][&4], end);
    assert_eq!(space.scope(end, &[100], &Dependencies::default()).unwrap().reachable, [8].into());
    // Both courses were planned on base times. Only the outbound
    // crossing still fits from this person's actual point of entry.
    assert_eq!(space.crossing_ticks(100, 13), Some(ticks));
    assert!(space.route(100, 4, 8, end).is_none());
    bp.links.iter_mut().find(|l| l.id == 13).unwrap().openings = Some(vec![Opening { opens: 0, closes: 1 }]);
    let (one_way, _) = assemble(&layout, &bp, 1).unwrap();
    assert_eq!(one_way.crossing_ticks(100, 13), None);
    assert!(one_way.route(100, 4, 8, 0).is_none());
    bp.required[0].before = end;
    assert!(matches!(assemble(&layout, &bp, 1), Err(BuildError::ImpossibleTrip(_))));
    bp.required[0] = trip;
    bp.people[0].leaves = end;
    assert!(matches!(assemble(&layout, &bp, 1), Err(BuildError::ImpossibleTrip(_))));
    let ids = BTreeSet::from([1, 2, 3]);
    assert!(matches!(build(&bp, 101, &ids, &ids), Err(BuildError::Standing(_))));
    assert!(matches!(assemble(&layout, &bp, 0), Err(BuildError::Standing(_))));
}

#[test]
fn different_speeds_preserve_hours_capacity_and_explanations_near_the_clock_limit() {
    let mut total = 0;
    let (mut delayed, mut full, mut refused) = (0, 0, 0);
    for origin in [0, u64::MAX - 901] {
        for cap in [0, 1, 3] {
            for hours in [false, true] {
                let mut l = rooms();
                l.separate_travellers = true;
                l.doors[0].closes = origin + 900;
                l.doors[0].opens = origin;
                l.doors[0].ticks = 10;
                l.doors[0].span_cm = [183, 263];
                if cap > 0 {
                    l.doors[0].passage = Some(PassageLimit { id: 1, capacity: cap.try_into().unwrap() });
                }
                let openings = hours.then(|| {
                    vec![
                        Opening { opens: origin, closes: origin + 130 },
                        Opening { opens: origin + 141, closes: origin + 152 },
                        Opening { opens: origin + 220, closes: origin + 700 },
                        Opening { opens: origin + 790, closes: origin + 900 },
                    ]
                });
                let mut bp = blueprint(&l, 13, openings.clone(), |_| 54);
                for p in &mut bp.people {
                    p.door_speed_cm_s = [60u32, 89, 112, 159][p.id as usize % 4].try_into().ok();
                    p.enters = origin;
                }
                let (s, index) = assemble(&l, &bp, 7).unwrap();
                let s = Arc::new(s);
                let mut plain = index.clone();
                Arc::make_mut(plain.motion.as_mut().unwrap()).direct();
                assert_eq!(index, plain);
                let mut fast = Traffic::with_standing(s.clone(), &index);
                assert!(index.motion.as_ref().unwrap().index_bytes().unwrap() > 0);
                assert_eq!(plain.motion.as_ref().unwrap().index_bytes(), Some(0));
                let mut direct = Traffic::with_standing(s.clone(), &plain);
                for (&id, p) in s.people() {
                    let one = fast.request(id, p.at, 12 - p.at, origin, None);
                    let two = direct.request(id, p.at, 12 - p.at, origin, None);
                    assert_eq!(one, two);
                    total += 1;
                    delayed += usize::from(!one.encounters.is_empty());
                    full += usize::from(!one.conflicts.is_empty());
                    let Some(route) = one.route else {
                        refused += 1;
                        continue;
                    };
                    let step = &route.crossings[0];
                    let duration = step.arrive - step.depart;
                    assert_eq!(s.crossing_ticks(id, step.link), Some(duration));
                    assert_eq!(index.courses()[&(id, step.link)].ticks().unwrap(), duration);
                    assert!(
                        openings
                            .as_ref()
                            .is_none_or(|v| v.iter().any(|o| o.opens <= step.depart && step.arrive <= o.closes))
                    );
                }
            }
        }
    }
    assert!(full > 0 && delayed > 0 && refused > 0);
    eprintln!("{total} paced requests, {delayed} with motion delays, {full} with full passages and {refused} refusals");
}
