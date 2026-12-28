// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use placement::{Role, Slot};

#[test]
fn shared_routes_match_a_separate_time_expansion_for_each_body() {
    // At 1 the clearance is limited by the room, at 2 by the
    // entrance. The long direct route bypasses both restrictions.
    let mut cases = 0;
    let mut detours = 0;
    let mut blocked = 0;
    for mask in 0..128 {
        for pass in [false, true] {
            let mut m = plan();
            m.anchors[1].clearance = Size::new(73, 190);
            m.links[2].clearance = Size::new(89, 200);
            m.links[4].clearance = Size::new(65, 201);
            m.links[6].clearance = Size::new(100, 210);
            m.links.retain(|e| mask & (1 << (e.id - 1)) != 0);
            let mut base = m.people.remove(0);
            if pass {
                base.passes.push(7);
            }
            let mut dimensions = vec![(0, 0)];
            for w in [64, 65, 72, 73, 88, 89, 99, 100] {
                for h in [189, 190, 199, 200, 209, 210] {
                    dimensions.push((w, h));
                }
            }
            for (id, &(width, height)) in dimensions.iter().enumerate() {
                m.people.push(Person { id: id as u64, size: Size::new(width, height), ..base.clone() });
            }
            let space = assemble(&m).unwrap();
            let point = space.route(0, 0, 3, 0);
            for (id, (width, height)) in dimensions.into_iter().enumerate() {
                let actor = id as u64;
                let mut reference = m.clone();
                // Remove the constrained edges by hand. Expand one tick
                // at a time on the remaining graph, including wait states.
                reference.links.retain(|l| {
                    if (l.from == 1 || l.to == 1) && (width >= 73 || height >= 190) {
                        return false;
                    }
                    match l.id {
                        3 => width < 89 && height < 200,
                        5 => width < 65 && height < 201,
                        7 => width < 100 && height < 210,
                        _ => true,
                    }
                });
                let (arrivals, links) = expand_ticks(&reference, 12);
                let scope = space.scope(12, &[actor], &Default::default()).unwrap();
                assert_eq!(scope.arrivals[&actor], arrivals);
                assert_eq!(scope.links, links);
                for at in 0..4 {
                    let route = space.route(actor, 0, at, 0);
                    assert_eq!(route.as_ref().map(|r| r.arrival), arrivals.get(&at).copied());
                    if at == 3
                        && let Some(short) = &point
                    {
                        match route {
                            None => blocked += 1,
                            Some(r) if r.arrival > short.arrival => detours += 1,
                            _ => {}
                        }
                    }
                    cases += 1;
                }
            }
        }
    }
    eprintln!("{cases} clearance queries, {detours} longer journeys and {blocked} unreachable at the last stop");
    assert_eq!(cases, 50_176);
    assert!(detours > 0 && blocked > 0);
}

#[test]
fn fixed_and_selected_starts_require_room_for_the_person() {
    let mut m = plan();
    m.anchors[0].clearance = Size::new(80, 210);
    m.people[0].size = Size::new(80, 180);
    assert_eq!(assemble(&m), Err(BuildError::InsufficientClearance(8, 0)));
    m.people[0].at = 1;
    let space = assemble(&m).unwrap();
    // Public route queries may start away from the person's spawn.
    assert!(space.route(8, 0, 0, 0).is_none());
    assert!(space.route(8, 0, 3, 0).is_none());
    m.people.clear();
    let role = |id, w| Role {
        door_speed_cm_s: None,
        id,
        size: Size::new(w, 180),
        enters: 0,
        leaves: 12,
        needs: Default::default(),
        passes: vec![],
        evidence: vec![1],
    };
    let slot = |id, at| Slot { id, at, opens: 0, closes: 12, tags: Default::default(), evidence: vec![1] };
    m.placement.roles = vec![role(1, 80), role(2, 79)];
    m.placement.slots = vec![slot(10, 0), slot(20, 1)];
    let space = assemble(&m).unwrap();
    assert_eq!(space.assigned(), &[(1, 20), (2, 10)].into());
    assert_eq!(space.people()[&1].size, Size::new(80, 180));
    m.placement.roles[1].size = Size::new(80, 180);
    let Err(BuildError::InsufficientSlots(lack)) = assemble(&m) else { panic!("equal roles should compete") };
    assert_eq!(lack.slots, [20]);
    m.placement.slots.push(slot(30, 2));
    assert_eq!(assemble(&m).unwrap().assigned(), &[(1, 20), (2, 30)].into());
    // Eligibility for a required trip uses the same dimensions.
    m.links[1].clearance = Size::new(90, 180);
    m.required.push(Trip { actor: 1, to: 3, depart: 0, before: 7 });
    assert!(matches!(assemble(&m), Err(BuildError::InsufficientSlots(_))));
    m.placement.roles[0].size = Size::new(80, 179);
    assert_eq!(assemble(&m).unwrap().assigned()[&1], 20);
}
