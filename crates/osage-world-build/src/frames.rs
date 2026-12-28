// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Direct tick queries for groups of anchors with a shared translation.

mod contact;
pub use contact::{Contact, ContactError};

use crate::Space;
use serde::Deserialize;
use std::collections::BTreeMap;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub id: u64,
    pub anchors: Vec<u64>,
    pub keys: Vec<Key>,
    pub evidence: Vec<u64>,
}

impl Track {
    /// Author-facing path in local centimetres. Never send provenance to a role.
    pub fn report(&self) -> String {
        let mut description =
            format!("Track {} · anchors {:?} · assertions {:?} · offsets in cm", self.id, self.anchors, self.evidence);
        for key in &self.keys {
            use std::fmt::Write;
            write!(&mut description, " · tick {} {:?}", key.tick, key.offset_cm).expect("writing to a String");
        }
        description
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Key {
    pub tick: u64,
    /// Displacement from the original anchor positions in the world frame.
    pub offset_cm: [i64; 3],
}

/// Check the sampling interval independently of which anchors are active.
pub fn validate_keys(id: u64, duration: u64, keys: &[Key]) -> Result<(), String> {
    let last = duration.checked_sub(1).ok_or("frames need a positive duration")?;
    if keys.first().map(|k| k.tick) != Some(0)
        || keys.last().map(|k| k.tick) != Some(last)
        || keys.windows(2).any(|p| p[0].tick >= p[1].tick)
    {
        return Err(format!("track {id} requires strictly increasing keys from 0 to {last}"));
    }
    Ok(())
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Frames {
    duration: u64,
    anchors: BTreeMap<u64, ([i64; 3], Option<u64>)>,
    tracks: BTreeMap<u64, Track>,
}

impl Frames {
    /// Keys must span ticks 0 through duration - 1. The caller resolves the evidence.
    pub fn build(space: &Space, duration: u64, tracks: &[Track]) -> Result<Self, String> {
        if duration == 0 {
            return Err("frames need a positive duration".into());
        }
        let mut anchors: BTreeMap<_, _> = space.anchors().iter().map(|(&id, a)| (id, (a.position_cm, None))).collect();
        let mut selected = BTreeMap::new();
        for track in tracks {
            let id = track.id;
            if selected.contains_key(&id) {
                return Err(format!("duplicate track {id}"));
            }
            if track.anchors.is_empty() || track.evidence.is_empty() {
                return Err(format!("track {id} requires anchors and evidence"));
            }
            let keys = &track.keys;
            validate_keys(id, duration, keys)?;
            // Linear interpolation stays inside each axis's key extrema.
            let mut min = keys[0].offset_cm;
            let mut max = min;
            for k in keys {
                for axis in 0..3 {
                    min[axis] = min[axis].min(k.offset_cm[axis]);
                    max[axis] = max[axis].max(k.offset_cm[axis]);
                }
            }
            for &anchor in &track.anchors {
                let (base, owner) = anchors
                    .get_mut(&anchor)
                    .ok_or_else(|| format!("unknown or inactive anchor {anchor} on track {id}"))?;
                if let Some(other) = owner.replace(id) {
                    return Err(format!("anchor {anchor} assigned twice on tracks {other} and {id}"));
                }
                for axis in 0..3 {
                    if base[axis].checked_add(min[axis]).is_none() || base[axis].checked_add(max[axis]).is_none() {
                        return Err(format!("track {id} overflows anchor {anchor} on axis {axis}"));
                    }
                }
            }
            selected.insert(id, track.clone());
        }
        Ok(Self { duration, anchors, tracks: selected })
    }

    /// Only the paths used to build this set of frames.
    pub fn tracks(&self) -> &BTreeMap<u64, Track> {
        &self.tracks
    }

    /// The chosen translation for a moving anchor, including its evidence.
    pub fn track_for(&self, anchor: u64) -> Option<&Track> {
        let id = self.anchors.get(&anchor)?.1?;
        self.tracks.get(&id)
    }

    /// Nearest centimetre, rounding a half-centimetre displacement away from zero.
    pub fn position(&self, anchor: u64, tick: u64) -> Option<[i64; 3]> {
        if tick >= self.duration {
            return None;
        }
        let &(base, owner) = self.anchors.get(&anchor)?;
        let Some(id) = owner else { return Some(base) };
        let curve = &self.tracks[&id].keys;
        let offset = match curve.binary_search_by_key(&tick, |k| k.tick) {
            Ok(i) => curve[i].offset_cm,
            Err(i) => interpolate(&curve[i - 1], &curve[i], tick),
        };
        Some(std::array::from_fn(|i| base[i] + offset[i]))
    }

    /// Inclusive Euclidean range in three dimensions. Invalid queries fail closed.
    pub fn within(&self, a: u64, b: u64, tick: u64, radius_cm: u64) -> bool {
        let (Some(a), Some(b)) = (self.position(a, tick), self.position(b, tick)) else { return false };
        within_radius(std::array::from_fn(|i| a[i].abs_diff(b[i])), radius_cm)
    }
}

fn within_radius(distances: [u64; 3], radius_cm: u64) -> bool {
    // Any single square fits in u128. Their sum might overflow.
    let mut remaining = u128::from(radius_cm).pow(2);
    for d in distances {
        let Some(rest) = remaining.checked_sub(u128::from(d).pow(2)) else { return false };
        remaining = rest;
    }
    true
}

fn interpolate(left: &Key, right: &Key, tick: u64) -> [i64; 3] {
    let a = i128::from(right.tick - tick);
    let b = i128::from(tick - left.tick);
    let span = a + b;
    std::array::from_fn(|i| {
        // Weights sum to at most 2^64 - 2. Even i64::MIN times the
        // full span leaves room in i128 for the rounding adjustment.
        let n = a * i128::from(left.offset_cm[i]) + b * i128::from(right.offset_cm[i]);
        ((n + n.signum() * (span / 2)) / span) as i64
    })
}

/// Sample between two points at elapsed / duration. Round the distance
/// from the start, breaking ties toward the destination on each axis.
/// Do not extrapolate or silently turn an empty interval into a jump.
pub fn interpolate_cm(left: [i64; 3], right: [i64; 3], elapsed: u64, duration: u64) -> Option<[i64; 3]> {
    if duration == 0 || elapsed > duration {
        return None;
    }
    let span = u128::from(duration);
    Some(std::array::from_fn(|i| {
        let delta = i128::from(right[i]) - i128::from(left[i]);
        // (2^64 - 1)^2 leaves more than enough room for span / 2.
        let shift = (delta.unsigned_abs() * u128::from(elapsed) + span / 2) / span;
        (i128::from(left[i]) + delta.signum() * shift as i128) as i64
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Anchor, Blueprint, build};

    #[test]
    fn interpolation_accepts_both_extremes_and_rejects_extrapolation() {
        let a = [i64::MIN, i64::MAX, -1];
        let b = [i64::MAX, i64::MIN, 0];
        let n = u64::MAX;
        assert_eq!(interpolate_cm(a, b, 0, 0), None);
        assert_eq!(interpolate_cm(a, b, n, n - 1), None);
        assert_eq!(interpolate_cm(a, b, 0, n), Some(a));
        assert_eq!(interpolate_cm(a, b, n, n), Some(b));
        assert_eq!(interpolate_cm(a, b, n / 2, n), Some([-1, 0, -1]));
        assert_eq!(interpolate_cm(a, b, 1, 2), Some([0, -1, 0]));
        assert_eq!(interpolate_cm([0; 3], [1; 3], 1, 2), Some([1; 3]));
    }

    #[test]
    fn nearest_coordinate_with_ties_toward_the_destination_is_independent_of_origin() {
        for a in -5_i64..=5 {
            for b in -5_i64..=5 {
                for span in 1..=12 {
                    for elapsed in 0..=span {
                        let exact = a * (span - elapsed) + b * elapsed;
                        let nearest = (-5_i64..=5).min_by_key(|&x| ((x * span - exact).abs(), (x - b).abs())).unwrap();
                        let origins = [i64::MIN + 5, 0, i64::MAX - 5];
                        assert_eq!(
                            interpolate_cm(origins.map(|x| x + a), origins.map(|x| x + b), elapsed as u64, span as u64),
                            Some(origins.map(|x| x + nearest))
                        );
                    }
                }
            }
        }
    }

    fn space() -> Space {
        let anchors = [[0; 3], [3, 4, 12], [i64::MIN; 3], [i64::MAX, i64::MIN, i64::MIN], [i64::MAX; 3], [0; 3]]
            .into_iter()
            .enumerate()
            .map(|(i, position_cm)| Anchor {
                clearance: None,
                id: i as u64,
                position_cm,
                evidence: vec![if i == 5 { 2 } else { 1 }],
            })
            .collect();
        let plan = Blueprint {
            frame: "test/1".into(),
            anchors,
            links: vec![],
            people: vec![],
            placement: Default::default(),
            required: vec![],
        };
        build(&plan, u64::MAX, &[1, 2].into(), &[1].into()).unwrap()
    }

    fn track(keys: &[(u64, i64)]) -> Track {
        Track {
            id: 1,
            anchors: vec![0],
            evidence: vec![1],
            keys: keys.iter().map(|&(tick, x)| Key { tick, offset_cm: [x; 3] }).collect(),
        }
    }

    #[test]
    fn rational_oracle_and_preserved_separation() {
        let space = space();
        for start in -4..=4 {
            for end in -4..=4 {
                for span in 1..=8 {
                    let mut path = track(&[(0, start), (span, end), (span + 1, 0)]);
                    path.anchors.push(1);
                    let frames = Frames::build(&space, span + 2, &[path]).unwrap();
                    for t in (0..=span).rev() {
                        let n = start * span as i64 + (end - start) * t as i64;
                        let expected = (-4_i64..=4).min_by_key(|x| ((x * span as i64 - n).abs(), -x.abs())).unwrap();
                        assert_eq!(frames.position(0, t), Some([expected; 3]));
                        assert_eq!(frames.position(1, t), Some([3, 4, 12].map(|x| x + expected)));
                        assert!(frames.within(0, 1, t, 13));
                        assert!(!frames.within(0, 1, t, 12));
                    }
                    assert_eq!(frames.position(0, span + 1), Some([0; 3]));
                }
            }
        }
    }

    #[test]
    fn motion_relative_to_static_anchor_and_domain() {
        let frames = Frames::build(&space(), 5, &[track(&[(0, 0), (2, 6), (4, 0)])]).unwrap();
        assert_eq!(frames.position(0, 3), Some([3; 3]));
        assert_eq!(frames.position(1, 3), Some([3, 4, 12]));
        assert!(!frames.within(0, 1, 0, 10));
        assert!(frames.within(0, 1, 3, 10));
        assert_eq!(frames.position(0, 5), None);
        assert!(!frames.within(1, 1, 5, 0));
        assert!(!frames.within(5, 1, 0, u64::MAX));
        assert!(Frames::build(&space(), 1, &[track(&[(0, 7)])]).unwrap().within(0, 0, 0, 0));
    }

    #[test]
    fn extremes_do_not_wrap() {
        let frames = Frames::build(&space(), 1, &[]).unwrap();
        assert!(frames.within(2, 3, 0, u64::MAX));
        assert!(!frames.within(3, 2, 0, u64::MAX - 1));
        assert!(!frames.within(2, 4, 0, u64::MAX));
        let last = u64::MAX - 1;
        for end in [i64::MAX, i64::MIN] {
            let path = track(&[(0, i64::MIN), (last, end)]);
            let frames = Frames::build(&space(), u64::MAX, &[path]).unwrap();
            assert_eq!(frames.position(0, last), Some([end; 3]));
            assert_eq!(frames.position(0, last / 2), Some([if end == i64::MIN { end } else { -1 }; 3]));
        }
    }

    #[test]
    fn refuse_invalid_paths_and_assignments() {
        let s = space();
        assert!(Frames::build(&s, 0, &[]).is_err());
        for ticks in [&[][..], &[1, 3], &[0, 2], &[0, 4], &[0, 1, 1, 3], &[0, 2, 1, 3]] {
            let keys: Vec<_> = ticks.iter().map(|&t| (t, 0)).collect();
            assert!(Frames::build(&s, 4, &[track(&keys)]).is_err());
        }
        let path = track(&[(0, 0), (1, 1), (2, -1), (3, 0)]);
        for anchors in [vec![], vec![0, 0], vec![2], vec![4], vec![5], vec![99]] {
            assert!(Frames::build(&s, 4, &[Track { anchors, ..path.clone() }]).is_err());
        }
        assert!(Frames::build(&s, 4, &[Track { evidence: vec![], ..path.clone() }]).is_err());
        for (id, anchor) in [(1, 1), (2, 0)] {
            assert!(
                Frames::build(&s, 4, &[path.clone(), Track { id, anchors: vec![anchor], ..path.clone() }]).is_err()
            );
        }
    }
}
