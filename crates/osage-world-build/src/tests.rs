// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;

mod clearance;
mod traffic;

fn plan() -> Blueprint {
    let edge = |id, from, to, ticks, opens, closes, pass| Link {
        clearance: None,
        id,
        from,
        to,
        ticks,
        opens,
        closes,
        openings: None,
        pass,
        passage: None,
        evidence: vec![1],
    };
    Blueprint {
        frame: "test/1".into(),
        anchors: (0..4)
            .map(|id| Anchor { clearance: None, id, position_cm: [id as i64, 0, 0], evidence: vec![1] })
            .collect(),
        links: vec![
            edge(1, 0, 1, 1, 0, 12, None),
            edge(2, 1, 3, 2, 4, 6, None),
            edge(3, 0, 2, 2, 0, 12, None),
            edge(4, 2, 3, 1, 0, 12, Some(7)),
            edge(5, 1, 2, 1, 0, 12, None),
            edge(6, 2, 1, 3, 0, 12, None),
            edge(7, 0, 3, 8, 1, 12, None),
        ],
        people: vec![Person {
            door_speed_cm_s: None,
            size: None,
            id: 8,
            at: 0,
            enters: 0,
            leaves: 12,
            passes: vec![],
            evidence: vec![1],
        }],
        placement: Default::default(),
        required: vec![],
    }
}

fn assemble(map: &Blueprint) -> Result<Space, BuildError> {
    build(map, 12, &BTreeSet::from([1, 2]), &BTreeSet::from([1]))
}

// Enumerate simple paths without shuffling the frontier or pruning by best
// time. A cycle cannot help when waiting at an anchor is always allowed.
fn enumerate(map: &Blueprint, here: u64, now: u64, visited: u64) -> Option<u64> {
    if here == 3 {
        return Some(now);
    }
    let visited = visited | (1 << here);
    map.links
        .iter()
        .filter(|e| e.from == here && visited & (1 << e.to) == 0)
        .filter(|e| e.pass.is_none_or(|p| map.people[0].passes.contains(&p)))
        .filter_map(|e| {
            let arrival = (now..12).find(|&t| t >= e.opens && t + e.ticks <= e.closes)? + e.ticks;
            if arrival >= 12 { None } else { enumerate(map, e.to, arrival, visited) }
        })
        .min()
}

#[test]
fn every_subgraph_matches_exhaustive_search_with_and_without_a_pass() {
    let edges = plan().links;
    let mut comparisons = 0;
    for mask in 0..(1 << edges.len()) {
        for passes in [vec![], vec![7]] {
            let mut map = plan();
            map.people[0].passes = passes;
            map.links.retain(|e| mask & (1 << (e.id - 1)) != 0);
            let space = assemble(&map).unwrap();
            for depart in 0..12 {
                let route = space.route(8, 0, 3, depart);
                assert_eq!(route.as_ref().map(|r| r.arrival), enumerate(&map, 0, depart, 0));
                if let Some(route) = route {
                    let mut at = 0;
                    let mut tick = depart;
                    for crossing in &route.crossings {
                        let link = &space.links()[&crossing.link];
                        assert_eq!(link.from, at);
                        assert!(crossing.depart >= tick && crossing.depart >= link.opens);
                        assert_eq!(crossing.arrive, crossing.depart + link.ticks);
                        assert!(crossing.arrive <= link.closes);
                        tick = crossing.arrive;
                        at = link.to;
                    }
                    assert_eq!((at, tick), (3, route.arrival));
                }
                comparisons += 1;
            }
        }
    }
    assert_eq!(comparisons, 3072);
}

#[test]
fn date_selection_removes_shortcuts_and_requires_a_real_witness() {
    let mut map = plan();
    map.anchors[1].evidence.push(2);
    let trip = Trip { actor: 8, to: 3, depart: 0, before: 10 };
    map.required.push(trip);
    let space = assemble(&map).unwrap();
    assert_eq!(space.witnesses()[&trip].arrival, 9);
    assert_eq!(space.excluded()[&Entity::Link(2)], vec![2]);
    assert!(!space.anchors().contains_key(&1));
    map.required[0].before = 9;
    assert_eq!(assemble(&map), Err(BuildError::ImpossibleTrip(map.required[0])));
    map.anchors[1].evidence.push(55);
    assert_eq!(assemble(&map), Err(BuildError::UnknownEvidence(Entity::Anchor(1), 55)));
    map.anchors[1].evidence.clear();
    assert_eq!(assemble(&map), Err(BuildError::MissingEvidence(Entity::Anchor(1))));
}

#[test]
fn stable_ties_waiting_and_boundary_occupancy() {
    let mut map = plan();
    let mut parallel = map.links[1].clone();
    parallel.id = 8;
    map.links.push(parallel);
    let space = assemble(&map).unwrap();
    let one = space.route(8, 0, 3, 0).unwrap();
    assert_eq!(one.crossings[1], Crossing { link: 2, depart: 4, arrive: 6 });
    map.links.reverse();
    map.anchors.reverse();
    assert_eq!(assemble(&map).unwrap(), space);
    assert!(space.route(8, 0, 0, 12).is_none());
    assert_eq!(space.route(8, 0, 0, 11).unwrap().arrival, 11);
    assert!(space.route(8, 3, 0, 0).is_none());
    assert!(space.route(8, 0, 3, 4).is_none());
    assert!(space.route(99, 0, 3, 0).is_none());
    map.people[0].leaves = 6;
    assert!(assemble(&map).unwrap().route(8, 0, 3, 0).is_none());
}

#[test]
fn malformed_cast_and_overflow_cannot_create_routes() {
    let mut map = plan();
    map.people.push(map.people[0].clone());
    assert_eq!(assemble(&map), Err(BuildError::Duplicate(Entity::Person(8))));
    map.people.pop();
    map.people[0].evidence.push(2);
    assert_eq!(assemble(&map), Err(BuildError::AbsentPerson(8, vec![2])));
    map.people[0].evidence.pop();
    map.links[0].to = 9;
    assert_eq!(assemble(&map), Err(BuildError::InvalidAnchor(Entity::Link(1), 9)));
    map.links = vec![map.links.pop().unwrap()];
    map.links[0].ticks = u64::MAX;
    assert!(assemble(&map).unwrap().route(8, 0, 3, 5).is_none());
    map.links[0].ticks = 0;
    assert_eq!(assemble(&map), Err(BuildError::ZeroDuration(7)));
}

#[test]
fn all_small_eligibility_graphs_agree_with_enumeration() {
    use placement::assign;
    fn enumerate(edges: &BTreeMap<u64, BTreeSet<u64>>, actor: u64, used: u64) -> bool {
        if actor == 3 {
            return true;
        }
        edges[&actor].iter().any(|slot| used & (1 << slot) == 0 && enumerate(edges, actor + 1, used | (1 << slot)))
    }
    let mut greedy_misses = 0;
    for mask in 0u64..4096 {
        let edges: BTreeMap<u64, BTreeSet<u64>> =
            (0..3).map(|a| (a, (0..4).filter(|s| mask & (1 << (4 * a + s)) != 0).collect())).collect();
        let possible = enumerate(&edges, 0, 0);
        let mut taken = BTreeSet::new();
        let greedy = edges.values().all(|options| options.iter().any(|&id| taken.insert(id)));
        greedy_misses += u32::from(possible && !greedy);
        match assign(&edges) {
            Ok(assignment) => {
                assert!(possible);
                assert_eq!(assignment.len(), 3);
                assert_eq!(assignment.values().collect::<BTreeSet<_>>().len(), 3);
                assert!(assignment.iter().all(|(actor, slot)| edges[actor].contains(slot)));
            }
            Err(group) => {
                assert!(!possible);
                let reachable: BTreeSet<_> = group.people.iter().flat_map(|id| &edges[id]).copied().collect();
                assert_eq!(group.slots, reachable.into_iter().collect::<Vec<_>>());
                assert!(group.slots.len() < group.people.len());
            }
        }
    }
    assert!(greedy_misses > 0);
    println!("avoidable greedy failures: {greedy_misses} / 4096");
}

#[test]
fn growing_the_cast_respects_tags_availability_access_and_travel() {
    use placement::{Role, Slot};
    let mut map = plan();
    map.people.clear();
    let role = |id| Role {
        door_speed_cm_s: None,
        size: None,
        id,
        enters: 0,
        leaves: 12,
        needs: BTreeSet::from(["staff".into()]),
        passes: vec![],
        evidence: vec![1],
    };
    let slot =
        |id, at| Slot { id, at, opens: 0, closes: 12, tags: BTreeSet::from(["staff".into()]), evidence: vec![1] };
    map.placement.roles = vec![role(1), role(2)];
    map.placement.slots = vec![slot(10, 0), slot(20, 2), slot(30, 0), slot(40, 0)];
    map.placement.slots[2].tags.clear();
    map.placement.slots[3].opens = 1;
    map.required.push(Trip { actor: 2, to: 1, depart: 0, before: 2 });
    let world = assemble(&map).unwrap();
    // The flexible role cannot consume the only slot meeting the second role's deadline.
    assert_eq!(world.assigned(), &BTreeMap::from([(1, 20), (2, 10)]));
    map.placement.slots.reverse();
    map.placement.roles.reverse();
    assert_eq!(assemble(&map).unwrap(), world);
    map.required.push(Trip { actor: 1, to: 3, depart: 0, before: 2 });
    assert!(matches!(assemble(&map), Err(BuildError::InsufficientSlots(_))));
    map.placement.roles[1].passes.push(7);
    assert_eq!(assemble(&map).unwrap().witnesses().len(), 2);
    map.placement.slots[2].evidence.push(2);
    assert!(matches!(assemble(&map), Err(BuildError::InsufficientSlots(_))));
    map.people.push(plan().people.remove(0));
    map.people[0].id = 2;
    assert_eq!(assemble(&map), Err(BuildError::Duplicate(Entity::Person(2))));
}

// Independent control for the four-stop map. Keep each (tick, anchor)
// state separately, including a one-tick wait and every slower crossing.
fn expand_ticks(map: &Blueprint, before: u64) -> (BTreeMap<u64, u64>, BTreeSet<u64>) {
    let actor = &map.people[0];
    let mut at = [[false; 4]; 13];
    at[actor.enters as usize][actor.at as usize] = true;
    let mut first = BTreeMap::new();
    let mut links = BTreeSet::new();
    let end = before.min(actor.leaves);
    for now in actor.enters..end {
        for here in 0..4 {
            if !at[now as usize][here] {
                continue;
            }
            first.entry(here as u64).or_insert(now);
            at[now as usize + 1][here] = true;
            for link in &map.links {
                let arrival = now + link.ticks;
                if link.from == here as u64
                    && arrival < end
                    && link.pass.is_none_or(|pass| actor.passes.contains(&pass))
                    && (now..arrival).all(|t| (link.opens..link.closes).contains(&t))
                {
                    at[arrival as usize][link.to as usize] = true;
                    links.insert(link.id);
                }
            }
        }
    }
    (first, links)
}

#[test]
fn scope_matches_time_expansion_and_every_single_destination() {
    let mut counts = (0, 0);
    for mask in 0..128 {
        for passes in [vec![], vec![7]] {
            let mut map = plan();
            map.people[0].passes = passes;
            map.links.retain(|e| mask & (1 << (e.id - 1)) != 0);
            let space = assemble(&map).unwrap();
            for before in 1..=12 {
                let area = space.scope(before, &[8], &Default::default()).unwrap();
                counts.0 += 1;
                let (expected, links) = expand_ticks(&map, before);
                assert_eq!(area.arrivals[&8], expected);
                assert_eq!(area.links, links);
                assert_eq!(area.reachable, expected.keys().copied().collect());
                for dest in 0..4 {
                    let route = space.route(8, 0, dest, 0).filter(|r| r.arrival < before);
                    counts.1 += 1;
                    assert_eq!(area.arrivals[&8].get(&dest).copied(), route.as_ref().map(|r| r.arrival));
                    if let Some(route) = route {
                        for step in route.crossings {
                            assert!(area.links.contains(&step.link));
                            assert!(area.reachable.contains(&space.links()[&step.link].from));
                        }
                    }
                }
            }
        }
    }
    assert_eq!(counts, (3072, 12288));
}

#[test]
fn remote_needs_never_grant_travel_or_expand_the_interior() {
    use scope::{Dependencies, Incoming};
    let mut map = plan();
    map.links.retain(|e| e.from != 0);
    map.anchors.extend((4..=6).map(|id| Anchor { clearance: None, id, position_cm: [0; 3], evidence: vec![1] }));
    let space = assemble(&map).unwrap();
    let mut deps = Dependencies {
        visible: vec![1, 0, 1],
        audible: vec![2, 1],
        pinned: vec![4],
        incoming: vec![Incoming { id: 40, at: 5, tick: 5 }, Incoming { id: 41, at: 6, tick: 6 }],
    };
    let area = space.scope(6, &[8], &deps).unwrap();
    assert_eq!(area.reachable, [0].into());
    assert_eq!(area.visible, [0, 1].into());
    assert_eq!(area.audible, [1, 2].into());
    assert_eq!(area.pinned, [4].into());
    assert_eq!(area.remote, [1, 2, 4, 5].into());
    assert_eq!(area.anchors(), [0, 1, 2, 4, 5].into());
    assert_eq!(area.incoming, BTreeMap::from([(40, deps.incoming[0])]));
    assert!(area.links.is_empty());
    deps.incoming.reverse();
    deps.visible.reverse();
    assert_eq!(space.scope(6, &[8, 8], &deps).unwrap(), area);
    let later = space.scope(7, &[], &deps).unwrap();
    assert!(later.reachable.is_empty());
    assert_eq!(later.remote, [0, 1, 2, 4, 5, 6].into());
}

#[test]
fn scope_preserves_individual_access_and_clips_presence() {
    let mut map = plan();
    map.links.retain(|e| [3, 4].contains(&e.id));
    map.people.push(Person { id: 9, enters: 2, leaves: 6, passes: vec![7], ..map.people[0].clone() });
    let space = assemble(&map).unwrap();
    let empty = space.scope(2, &[9], &Default::default()).unwrap();
    assert!(empty.arrivals[&9].is_empty() && empty.reachable.is_empty());
    let both = space.scope(12, &[9, 8], &Default::default()).unwrap();
    assert_eq!(both.arrivals[&8], BTreeMap::from([(0, 0), (2, 2)]));
    assert_eq!(both.arrivals[&9], BTreeMap::from([(0, 2), (2, 4), (3, 5)]));
    assert_eq!(both.links, [3, 4].into());
    map.people.reverse();
    map.links.reverse();
    assert_eq!(assemble(&map).unwrap().scope(12, &[8, 9], &Default::default()).unwrap(), both);
    map.people[0].leaves = 5;
    let clipped = assemble(&map).unwrap().scope(12, &[8, 9], &Default::default()).unwrap();
    assert_eq!(clipped.links, [3].into());
    assert!(!clipped.reachable.contains(&3));
}

#[test]
fn scope_validates_dependencies_and_uses_only_supported_topology() {
    use scope::{Dependencies, Incoming, ScopeError::*};
    let mut map = plan();
    map.anchors[1].evidence = vec![2];
    let space = assemble(&map).unwrap();
    let mut needs = Dependencies::default();
    for t in [0, 13] {
        assert_eq!(space.scope(t, &[8], &needs), Err(InvalidHorizon(t)));
    }
    assert_eq!(space.scope(6, &[99], &needs), Err(UnknownActor(99)));
    assert_eq!(space.scope(6, &[8], &needs).unwrap().links, [3].into());
    needs.visible.push(1);
    assert_eq!(space.scope(6, &[8], &needs), Err(UnavailableAnchor(1)));
    needs.visible.clear();
    needs.incoming.push(Incoming { id: 1, at: 42, tick: 9 });
    assert_eq!(space.scope(6, &[8], &needs), Err(UnavailableAnchor(42)));
    needs.incoming[0].at = 0;
    needs.incoming.push(needs.incoming[0]);
    assert_eq!(space.scope(6, &[8], &needs), Err(DuplicateIncoming(1)));
    needs.incoming.pop();
    needs.incoming[0].tick = 12;
    assert_eq!(space.scope(6, &[8], &needs), Err(InvalidIncomingTick { id: 1, tick: 12 }));
}

#[test]
fn shared_and_individual_slots_have_the_exact_assignment_or_shortage_of_the_full_graph() {
    use placement::{Role, Slot, assign};
    let mut cases = 0;
    for n in 0..=8 {
        for m in 0..=8 {
            for mode in 0..8 {
                let mut map = plan();
                map.people.clear();
                let roles = &mut map.placement.roles;
                for i in (0..n).rev() {
                    let shift = if mode == 0 { 0 } else { i % 3 };
                    roles.push(Role {
                        door_speed_cm_s: None,
                        size: None,
                        id: i * 7 + 5,
                        enters: 1 + shift,
                        leaves: 7 + shift,
                        passes: vec![i],
                        needs: [if mode == 5 && i == 0 { "guide" } else { "staff" }.into()].into(),
                        evidence: vec![1],
                    });
                }
                let slots = &mut map.placement.slots;
                for j in (0..m).rev() {
                    let mut slot = Slot {
                        id: j * 11 + 3,
                        at: j % 4,
                        opens: 1,
                        closes: 9,
                        tags: ["staff".into()].into(),
                        evidence: vec![1],
                    };
                    if j % 2 == 0 {
                        match mode {
                            2 => slot.tags.clear(),
                            3 => slot.opens = 4,
                            4 => slot.closes = 6,
                            5 => {
                                slot.tags.insert("guide".into());
                            }
                            6 => slot.opens = 2,
                            7 => slot.closes = 8,
                            _ => {}
                        }
                    }
                    slots.push(slot);
                }
                if mode == 1 && m != 0 {
                    slots[0].evidence.push(2);
                }
                let graph = roles
                    .iter()
                    .map(|r| {
                        let neighbours = slots
                            .iter()
                            .filter(|s| {
                                !s.evidence.contains(&2)
                                    && s.opens <= r.enters
                                    && r.leaves <= s.closes
                                    && r.needs.iter().all(|n| s.tags.contains(n))
                            })
                            .map(|s| s.id)
                            .collect();
                        (r.id, neighbours)
                    })
                    .collect();
                let expected = assign(&graph).map_err(BuildError::InsufficientSlots);
                let actual = assemble(&map).map(|w| w.assigned().clone());
                assert_eq!(actual, expected, "n={n} m={m} mode={mode}");
                cases += 1;
            }
        }
    }
    assert_eq!(cases, 648);
}

#[test]
fn validate_even_the_last_role_before_reporting_a_uniform_shortage() {
    use placement::Role;
    let mut map = plan();
    map.people.clear();
    let role = Role {
        door_speed_cm_s: None,
        size: None,
        id: 8,
        enters: 0,
        leaves: 12,
        passes: vec![],
        needs: BTreeSet::new(),
        evidence: vec![1],
    };
    map.placement.roles = vec![role.clone(), role];
    assert_eq!(assemble(&map), Err(BuildError::Duplicate(Entity::Person(8))));
    map.placement.roles[1].id = 9;
    map.placement.roles[1].evidence = vec![2];
    assert_eq!(assemble(&map), Err(BuildError::AbsentPerson(9, vec![2])));
    map.placement.roles[1].evidence = vec![1];
    map.placement.roles[1].leaves = 13;
    assert_eq!(assemble(&map), Err(BuildError::InvalidWindow(Entity::Person(9))));
}

fn span(opens: u64, closes: u64) -> Opening {
    Opening { opens, closes }
}

#[test]
fn every_short_calendar_agrees_with_tick_by_tick_occupancy() {
    let mut map = plan();
    map.links.truncate(1);
    let mut checked = 0;
    for mask in 0..256_u16 {
        let open = |t| (mask & (1_u16 << t)) != 0;
        // Submit unsorted unit intervals, including ones too short alone.
        let hours: Vec<_> = (0..8).rev().filter(|&t| open(t)).map(|t| span(t, t + 1)).collect();
        map.links[0].openings = Some(hours);
        for duration in 1..=4 {
            map.links[0].ticks = duration;
            let space = assemble(&map).unwrap();
            for at in 0..=8 {
                let expected = (at..=8 - duration).find(|&t| (t..t + duration).all(open));
                let actual = space.route(8, 0, 1, at).map(|route| route.crossings);
                assert_eq!(
                    actual,
                    expected.map(|depart| vec![Crossing { link: 1, depart, arrive: depart + duration }]),
                    "mask={mask:08b} duration={duration} tick={at}"
                );
                checked += 1;
            }
        }
    }
    assert_eq!(checked, 9_216);
}

#[test]
fn successive_restrictions_intersect_before_search_and_never_fill_a_gap() {
    let mut map = plan();
    map.links.truncate(1);
    let link = &mut map.links[0];
    link.opens = 1;
    link.closes = 11;
    link.ticks = 2;
    link.openings = Some(vec![span(6, 9), span(8, 13), span(0, 5), span(1, 2)]);
    link.restrict_openings(&[span(0, 3), span(4, 8), span(9, 15)]).unwrap();
    assert_eq!(link.openings, Some(vec![span(1, 3), span(6, 8), span(9, 11)]));
    let space = assemble(&map).unwrap();
    for (at, arrival) in [(0, 3), (1, 3), (2, 8), (6, 8), (7, 11), (9, 11)] {
        assert_eq!(space.route(8, 0, 1, at).unwrap().arrival, arrival);
    }
    assert!(space.route(8, 0, 1, 10).is_none());
    for (before, accessible) in [(3, false), (4, true)] {
        let prefix = space.scope(before, &[8], &Default::default()).unwrap();
        assert_eq!(prefix.links.contains(&1), accessible);
        assert_eq!(prefix.reachable.contains(&1), accessible);
    }
    map.people[0].leaves = 8;
    let space = assemble(&map).unwrap();
    assert_eq!(space.route(8, 0, 1, 2), None);
    map.links[0].restrict_openings(&[]).unwrap();
    assert_eq!(assemble(&map).unwrap().route(8, 0, 1, 0), None);
}

#[test]
fn intersection_matches_every_pair_of_short_calendars() {
    let mut link = plan().links.remove(0);
    let from_mask = |mask: u8| (0_u64..6).filter(|&t| mask & (1 << t) != 0).map(|t| span(t, t + 1)).collect::<Vec<_>>();
    for ticks in 1..=3 {
        link.ticks = ticks;
        for a in 0..64 {
            for b in 0..64 {
                link.openings = Some(from_mask(a));
                link.restrict_openings(&from_mask(b)).unwrap();
                for t in 0..6 {
                    let allowed = (a & b) & (1 << t) != 0;
                    let viable = (0..=6 - ticks)
                        .any(|s| (s..s + ticks).contains(&t) && (s..s + ticks).all(|k| (a & b) & (1 << k) != 0));
                    let included = link.openings.as_ref().unwrap().iter().any(|o| (o.opens..o.closes).contains(&t));
                    assert_eq!(included, allowed && viable);
                }
            }
        }
    }
}

#[test]
fn invalid_hours_are_rejected_even_on_inactive_links_or_outside_the_envelope() {
    let mut map = plan();
    let error = BuildError::InvalidWindow(Entity::Link(1));
    map.links[0].evidence = vec![2];
    for invalid in [span(20, 20), span(3, 1)] {
        let original = map.links[0].clone();
        assert_eq!(map.links[0].restrict_openings(&[invalid]), Err(error.clone()));
        assert_eq!(map.links[0], original);
        map.links[0].openings = Some(vec![invalid]);
        assert_eq!(assemble(&map).unwrap_err(), error);
        assert_eq!(map.links[0].restrict_openings(&[]), Err(error.clone()));
        map.links[0].openings = None;
    }
}

#[test]
fn scheduled_crossing_respects_full_width_ticks_and_waits_in_the_selected_path() {
    let mut map = plan();
    let m = u64::MAX;
    map.links.truncate(1);
    let link = &mut map.links[0];
    link.closes = m;
    link.ticks = 3;
    link.openings = Some(vec![span(m - 5, m)]);
    map.people[0].leaves = m;
    let space = build(&map, m, &BTreeSet::from([1]), &BTreeSet::from([1])).unwrap();
    assert_eq!(space.route(8, 0, 1, 0).unwrap().arrival, m - 2);
    assert_eq!(space.route(8, 0, 1, m - 4).unwrap().arrival, m - 1);
    assert!(space.route(8, 0, 1, m - 3).is_none());
    assert!(space.route(8, 0, 1, m - 2).is_none());
}

#[test]
fn build_access_is_validated_and_can_change_the_feasible_spawn() {
    use placement::{Role, Slot};
    let mut map = plan();
    map.people.clear();
    map.links.truncate(1);
    map.placement.roles = vec![Role {
        door_speed_cm_s: None,
        size: None,
        id: 8,
        enters: 0,
        leaves: 12,
        passes: vec![],
        needs: BTreeSet::new(),
        evidence: vec![1],
    }];
    map.placement.slots =
        (0..=1).map(|id| Slot { id, at: id, opens: 0, closes: 12, tags: BTreeSet::new(), evidence: vec![1] }).collect();
    let trip = Trip { actor: 8, to: 1, depart: 0, before: 4 };
    map.required.push(trip);
    assert_eq!(assemble(&map).unwrap().assigned()[&8], 0);
    let known = BTreeSet::from([1, 2, 3]);
    let selected = BTreeSet::from([1, 3]);
    let mut site = prepare(&map, 12, &known, &selected).unwrap();
    assert!(site.topology().people().is_empty());
    assert_eq!(site.restrict(5, &[], &[1]), Err(BuildError::UnavailableLink(5)));
    assert_eq!(site.restrict(1, &[], &[]), Err(BuildError::MissingEvidence(Entity::Link(1))));
    assert_eq!(site.restrict(1, &[], &[99]), Err(BuildError::UnknownEvidence(Entity::Link(1), 99)));
    assert_eq!(site.restrict(1, &[], &[2]), Err(BuildError::InactiveAccess(1, vec![2])));
    assert_eq!(site.topology().links()[&1], map.links[0]);
    site.restrict(1, &[span(3, 12)], &[3]).unwrap();
    let space = site.populate().unwrap();
    assert_eq!(space.assigned()[&8], 1);
    assert_eq!(space.witnesses()[&trip].arrival, 0);
    assert_eq!(space.links()[&1].evidence, [1, 3]);
    assert_eq!(space.route(8, 0, 1, 0).unwrap().arrival, 4);
}
