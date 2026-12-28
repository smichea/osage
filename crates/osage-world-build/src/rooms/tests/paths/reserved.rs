// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use super::*;
use standing::{Omission, Standing};

fn reserve(l: &Layout, count: u64) -> Result<Standing, String> {
    let ids = BTreeSet::from([1, 2, 3]);
    let c = l.construct(&ids)?;
    let duration = l.doors[0].closes.saturating_add(1);
    let mut people = Vec::new();
    for id in (1..=count).rev() {
        people.push(Person {
            door_speed_cm_s: None,
            id,
            at: 8,
            enters: 0,
            leaves: duration,
            passes: vec![7],
            evidence: vec![1],
            size: Size::new(54 + id % 3, 185),
        });
    }
    let bp = Blueprint {
        frame: "test/1".into(),
        anchors: c.anchors,
        links: c.links,
        people,
        placement: Default::default(),
        required: vec![],
    };
    let space = build(&bp, duration, &ids, &ids).unwrap();
    l.standing(&ids, &space)
}

type Point = [i64; 3];

// Independent separating-axis test with all lengths doubled so that
// halves stay exact. Only used on the small fixtures below.
fn separate(p: Point, q: Point, centre: Point, both: i64) -> bool {
    for axis in 0..2 {
        if 2 * (p[axis].min(q[axis]) - centre[axis]) > both || 2 * (centre[axis] - p[axis].max(q[axis])) > both {
            return true;
        }
    }
    let (dx, dy) = (q[0] - p[0], q[1] - p[1]);
    2 * ((centre[0] - p[0]) * dy - (centre[1] - p[1]) * dx).abs() > both * (dx.abs() + dy.abs())
}

fn length(p: Point, q: Point) -> f64 {
    ((p[0] - q[0]) as f64).hypot((p[1] - q[1]) as f64)
}

#[test]
fn shortcuts_keep_the_swept_load_clear_of_every_reserved_place_and_panel() {
    let (mut crossings, mut checked, mut unsafe_chords) = (0, 0, 0);
    let (mut raw, mut shown) = (0, 0);
    let (mut direct_cm, mut raw_cm, mut shown_cm) = (0., 0., 0.);
    for axis in 0..2 {
        for lo in [-499, -40, 419] {
            for gap in [1, 6, 16] {
                let mut l = plan(axis, [-500, 0], [500, 0], lo, 13);
                l.standing_gap_cm = gap.try_into().ok();
                l.rooms[1].position_cm[2] = 185;
                l.doors[0].closes = 26;
                let s = reserve(&l, 56).unwrap();
                let (a, b) = (&s.rooms()[&8], &s.rooms()[&4]);
                assert_eq!(s.courses().len(), 112);
                assert!(a.capacity() >= 56);
                assert_eq!(a.pitch_cm(), 56 + gap);
                for (&actor, place) in a.places() {
                    let width = place.width_cm as i64;
                    let check = |p: Point, q: Point| {
                        let xy = |p: Point| [p[axis] as f64, p[1 - axis] as f64];
                        let inside =
                            |p: Point| 2 * p[axis].abs() + width < 2000 && 2 * p[1 - axis].abs() + width < 1000;
                        inside(p)
                            && inside(q)
                            && fitted::clear(xy(p), xy(q), width as f64 / 2., lo as f64, (lo + 80) as f64, false)
                            && a.places().iter().chain(b.places()).all(|(&id, other)| {
                                id == actor || separate(p, q, other.position_cm, width + other.width_cm as i64)
                            })
                    };
                    let start = place.position_cm;
                    let end = s.place(actor, 4).unwrap();
                    unsafe_chords += usize::from(!check(start, end));
                    direct_cm += length(start, end);
                    let mut full = a.approach(actor, axis, true, lo + 40);
                    full.extend(b.approach(actor, axis, false, lo + 40).into_iter().rev());
                    raw += full.len() - 1;
                    for pair in full.windows(2) {
                        assert!(check(pair[0], pair[1]));
                        raw_cm += length(pair[0], pair[1]);
                    }
                    let f = &s.courses()[&(actor, 12)];
                    let r = &s.courses()[&(actor, 13)];
                    shown += f.legs().unwrap();
                    let mut previous = start;
                    for t in 0..=13 {
                        assert_eq!(f.sample(t), r.sample(13 - t));
                        let (p, _) = f.sample(t).unwrap();
                        assert!(check(previous, p), "{actor} {axis} {lo} {gap} {previous:?} {p:?}");
                        checked += usize::from(t != 0);
                        shown_cm += length(previous, p);
                        previous = p;
                    }
                    assert_eq!(previous, end);
                    assert_eq!(f.sample(14), None);
                    assert_eq!(r.sample(14), None);
                    crossings += 1;
                }
            }
        }
    }
    assert!(unsafe_chords > 0 && shown < raw && shown_cm < raw_cm);
    eprintln!(
        "{crossings} routes in both directions, {unsafe_chords} unsafe chords, {checked} clear segments, legs {raw} to {shown}, cm chord/raw/drawn {direct_cm:.1}/{raw_cm:.1}/{shown_cm:.1}"
    );
}

#[test]
fn reject_ambiguous_sizes_and_shortages_and_report_undrawable_crossings() {
    let mut l = plan(0, [-500, 0], [500, 0], 410, 1);
    l.standing_gap_cm = 6.try_into().ok();
    let ids = BTreeSet::from([1, 2, 3]);
    let (unsized_people, _) = assemble(&l, ids.clone());
    assert!(l.standing(&ids, &unsized_people).unwrap_err().contains("actor 1"));
    let s = reserve(&l, 21).unwrap();
    assert!(s.reports().iter().any(|v| v.contains("withheld, needs")));
    assert_eq!(s.courses().len(), 21);
    for f in s.courses().values() {
        assert!(matches!(f.legs(), Err(Omission::NeedsTicks(2..))));
        assert_eq!(f.sample(0), None);
    }
    let cap = s.rooms()[&8].capacity();
    assert!(reserve(&l, cap as u64 + 1).unwrap_err().contains("fits"));
    l.doors[0].span_cm = [0, 57];
    assert_eq!(reserve(&l, 2).unwrap().courses()[&(2, 12)].legs(), Err(Omission::NoInteriorCentimetre));
    l.rooms[0].position_cm[2] = 210;
    assert_eq!(reserve(&l, 2).unwrap().courses()[&(1, 12)].legs(), Err(Omission::Lintel));
    l.standing_gap_cm = u64::MAX.try_into().ok();
    assert!(reserve(&l, 1).unwrap_err().contains("overflows"));
}

#[test]
fn sparse_extreme_rooms_keep_their_declared_duration_and_centimetres() {
    let ticks = u64::MAX - 1;
    let mut l = plan(1, [-500, 0], [500, 0], -40, ticks);
    l.standing_gap_cm = 1.try_into().ok();
    for r in &mut l.rooms {
        r.min_cm[0] = i64::MIN;
        r.max_cm[0] = i64::MAX;
    }
    l.rooms[0].min_cm[1] = i64::MIN;
    l.rooms[1].max_cm[1] = i64::MAX;
    l.doors[0].span_cm = [i64::MAX - 81, i64::MAX - 1];
    let s = reserve(&l, 3).unwrap();
    assert!(s.rooms()[&4].capacity() > u128::from(u64::MAX));
    let f = &s.courses()[&(2, 12)];
    assert_eq!(f.sample(0).unwrap().0, s.place(2, 8).unwrap());
    assert_eq!(f.sample(ticks).unwrap().0, s.place(2, 4).unwrap());
    assert!(f.sample(ticks / 2).is_some());
    assert_eq!(f.sample(u64::MAX), None);
}
