// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Physical bindings are private products of an author-selected reading.

use super::{build::invalid, *};
use history::place::{self, Range, Site};
use spatial::sight::Visibility;
use std::collections::{BTreeMap, BTreeSet};

impl Draft {
    pub(super) fn bind_site(
        &self,
        reading: &Reading,
        resolver: &place::Resolver,
        catalogue: &BTreeSet<u64>,
    ) -> Result<Option<Site>, BuildError> {
        let Some(place) = reading.place_id else {
            if self.sites.is_empty() {
                return Ok(None);
            }
            return Err(invalid("sites", "select a place ID for this reading"));
        };
        let reserved: BTreeSet<_> = self
            .space
            .anchors
            .iter()
            .map(|a| a.id)
            .chain(self.layout.iter().flat_map(|l| l.rooms.iter().map(|r| r.id)))
            .collect();
        let mut editions = BTreeMap::new();
        for site in &self.sites {
            if let Some(id) = site.references().find(|id| !catalogue.contains(id)) {
                return Err(invalid(format!("sites[{}]", site.id), format!("unknown assertion {id}")));
            }
            if let Some(p) = site.points.iter().find(|p| reserved.contains(&p.id)) {
                return Err(invalid(format!("sites[{}]", site.id), format!("anchor {} already reserved", p.id)));
            }
            if let Some(id) = site.edition_assertion
                && editions.insert(id, site).is_some()
            {
                return Err(invalid("sites", format!("two drawings cite the same edition assertion {id}")));
            }
        }
        // Check the typed references even for drawings inactive on this date.
        if !editions.is_empty() {
            for claim in &self.history.assertions {
                if let Some(site) = editions.get(&claim.id) {
                    site.check_edition(claim).map_err(BuildError::Place)?;
                }
            }
        }
        let site = resolver.resolve(place, &self.sites).map_err(BuildError::Place)?;
        if !reading.evidence.contains(&site.identity) {
            return Err(invalid("sites", "the reading must cite the selected place assertion"));
        }
        if site.frame.id != self.space.frame
            || self.sites.iter().any(|other| other.frame.id == site.frame.id && other.frame != site.frame)
        {
            return Err(invalid("sites", "use one definition of the blueprint's coordinate frame"));
        }
        Ok(Some(site))
    }
}

pub(super) fn site_point(site: &Site, id: u64) -> Option<&place::Point> {
    let points = &site.points;
    let index = points.binary_search_by_key(&id, |p| p.id).ok()?;
    Some(&points[index])
}

impl Program {
    pub fn site(&self) -> Option<&Site> {
        self.site.as_ref()
    }

    fn site_point(&self, id: u64) -> Option<&place::Point> {
        site_point(self.site()?, id)
    }

    // Rigid translation keeps the declared bound. A purely authored
    // anchor is exact in this local control, regardless of real geography.
    fn endpoint(&self, id: u64, tick: u64) -> Option<([i64; 3], u64)> {
        let centre = self.frames.position(id, tick)?;
        let error = self.site_point(id).map_or(0, |p| p.uncertainty_cm);
        Some((centre, error))
    }

    /// Inclusive range. None means a missing endpoint or an invalid tick.
    pub fn range(&self, from: u64, to: u64, tick: u64, radius_cm: u64) -> Option<Range> {
        let (a, ea) = self.endpoint(from, tick)?;
        if from == to {
            return Some(Range::Within);
        }
        let (b, eb) = self.endpoint(to, tick)?;
        Some(place::classify(a, ea, b, eb, radius_cm))
    }

    /// A target is Clear only if both range and occlusion are settled.
    pub fn visibility(&self, from: u64, to: u64, tick: u64, radius_cm: u64) -> Visibility {
        if self.site.is_none() {
            return self.sight.visibility(&self.frames, from, to, tick, radius_cm);
        }
        let (Some((a, ea)), Some((b, eb))) = (self.endpoint(from, tick), self.endpoint(to, tick)) else {
            return Visibility::Unavailable;
        };
        if from != to {
            match place::classify(a, ea, b, eb, radius_cm) {
                Range::Outside => return Visibility::OutsideRange,
                Range::Uncertain => return Visibility::Uncertain,
                Range::Within => {}
            }
        }
        self.sight.occlusion(a, b, ea.max(eb))
    }

    pub(super) fn cite_points(&self, from: u64, to: u64, basis: &mut Vec<u64>) {
        for id in [from, to] {
            if let Some(p) = self.site_point(id) {
                basis.extend_from_slice(&p.evidence);
            }
            if let Some(track) = self.frames.track_for(id) {
                basis.extend_from_slice(&track.evidence);
            }
        }
    }
}

impl Program {
    /// One supported sample for every cell in south-to-north row order.
    pub fn terrain(&self) -> Option<&spatial::terrain::Patch> {
        self.terrain.as_ref()
    }
}

impl Draft {
    // All products reserve namespaces before selection. Otherwise a date
    // change could make an ID point at a different door, track or person.
    pub(super) fn check_terrain(
        &self,
        patch: &spatial::terrain::Patch,
        catalogue: &BTreeSet<u64>,
    ) -> Result<(), BuildError> {
        let ids = patch.reserved().map_err(|why| invalid("terrain", why))?;
        if let Some(id) = patch.references().find(|id| !catalogue.contains(id)) {
            return Err(invalid("terrain", format!("unknown assertion {id}")));
        }
        let in_grid = |id: &u64| ids.anchors.contains(id);
        if self.motion.iter().flat_map(|t| &t.anchors).any(in_grid) {
            return Err(invalid("motion", "terrain anchors must stay fixed with their columns"));
        }
        if self.space.links.iter().any(|l| in_grid(&l.from) && in_grid(&l.to)) {
            return Err(invalid("terrain", "internal terrain links must be generated from the selected cells"));
        }
        let reserved_wall = |id: &u64| ids.barriers.contains(id);
        let reserved_link = |id: &u64| ids.links.contains(id);
        if self.space.anchors.iter().any(|a| in_grid(&a.id))
            || self.sites.iter().flat_map(|s| &s.points).any(|p| in_grid(&p.id))
            || self.space.links.iter().any(|l| reserved_link(&l.id))
            || self.barriers.iter().any(|b| reserved_wall(&b.id))
            || self.layout.iter().flat_map(|l| &l.rooms).any(|r| in_grid(&r.id) || r.walls.iter().any(reserved_wall))
            || self
                .layout
                .iter()
                .flat_map(|l| &l.doors)
                .any(|d| d.fragments.iter().any(reserved_wall) || d.links.iter().any(reserved_link))
        {
            return Err(invalid("terrain", "a terrain ID is also reserved by another construction"));
        }
        Ok(())
    }
}
