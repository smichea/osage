// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Select one evidenced path for a stable group before frame construction.

use crate::{
    BuildError, Draft,
    build::invalid,
    history::WorldSlice,
    spatial::{
        Space,
        frames::{Key, Track, validate_keys},
    },
};
use serde::{Deserialize, Serialize};
use std::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
};

/// The track declared in `motion` supplies the membership and the first
/// possible path. Each alternative has its own complete evidence.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum MotionAlternative {
    Translation {
        track: u64,
        keys: Vec<Key>,
        evidence: Vec<u64>,
    },
    /// Legal only if none of this track's anchors exists in this reading.
    Absent {
        track: u64,
        evidence: Vec<u64>,
    },
}

#[derive(Clone, Copy)]
struct Path<'a> {
    keys: Option<&'a [Key]>,
    evidence: &'a [u64],
}

impl Draft {
    pub(super) fn select_motion(
        &self,
        catalogue: &BTreeSet<u64>,
        slice: &WorldSlice,
        space: &Space,
        require: &mut impl FnMut(String, &[u64]) -> Result<(), BuildError>,
    ) -> Result<Cow<'_, [Track]>, BuildError> {
        if self.motion_alternatives.is_empty() {
            return Ok(Cow::Borrowed(&self.motion));
        }
        let mut options = BTreeMap::new();
        for t in &self.motion {
            let path = Path { keys: Some(t.keys.as_slice()), evidence: &t.evidence };
            if options.insert(t.id, vec![path]).is_some() {
                return Err(invalid("motion", format!("duplicate track {}", t.id)));
            }
        }
        for alt in &self.motion_alternatives {
            let (id, option) = match alt {
                MotionAlternative::Translation { track, keys, evidence } => {
                    (*track, Path { keys: Some(keys), evidence })
                }
                MotionAlternative::Absent { track, evidence } => (*track, Path { keys: None, evidence }),
            };
            options
                .get_mut(&id)
                .ok_or_else(|| invalid("motion_alternatives", format!("unknown track {id}")))?
                .push(option);
        }
        // An absence must refer to a real member of the catalogue. Terrain
        // samples and room centres already reserve their fixed locations.
        let known: BTreeSet<_> = self
            .space
            .anchors
            .iter()
            .map(|a| a.id)
            .chain(self.sites.iter().flat_map(|s| s.points.iter().map(|p| p.id)))
            .collect();
        let mut members = BTreeSet::new();
        let mut tracks = Vec::new();
        for track in &self.motion {
            let id = track.id;
            let path = format!("motion[{id}]");
            if track.anchors.is_empty() {
                return Err(invalid(path, "a track needs at least one member"));
            }
            for &anchor in &track.anchors {
                if !known.contains(&anchor) || !members.insert(anchor) {
                    return Err(invalid(path, format!("unknown or repeated track member {anchor}")));
                }
            }
            let mut selected = None;
            for &option in &options[&id] {
                if let Some(keys) = option.keys {
                    validate_keys(id, self.duration, keys).map_err(|why| invalid(&path, why))?;
                }
                if option.evidence.is_empty() {
                    return Err(invalid(path, "a trajectory or absence needs evidence"));
                }
                if let Some(a) = option.evidence.iter().find(|a| !catalogue.contains(a)) {
                    return Err(invalid(path, format!("unknown assertion {a}")));
                }
                if option.evidence.iter().all(|&a| slice.contains(a)) && selected.replace(option).is_some() {
                    return Err(invalid(path, "conflicting motion alternatives"));
                }
            }
            let Some(chosen) = selected else {
                return Err(invalid(path, "no motion evidence covering this reading"));
            };
            if let Some(keys) = chosen.keys {
                tracks.push(Track {
                    id,
                    anchors: track.anchors.clone(),
                    keys: keys.to_vec(),
                    evidence: chosen.evidence.to_vec(),
                });
            } else {
                if let Some(a) = track.anchors.iter().find(|a| space.anchors().contains_key(a)) {
                    return Err(invalid(path, format!("absent track still has active member {a}")));
                }
                require(format!("motion_absences[{id}]"), chosen.evidence)?;
            }
        }
        Ok(Cow::Owned(tracks))
    }
}
