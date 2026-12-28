// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Bind already-local point records to one identified, dated place.
//! No geocoding, coordinate conversion or dependency on the world builder.

use crate::{
    Assertion, Period, Status, WorldSlice,
    lineage::{Lineage, Record, weakest},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Axes {
    EastNorthUp,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Unit {
    Centimetre,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Frame {
    /// Versioned reference shared with the physical blueprint.
    pub id: String,
    /// Description or identifier of the local zero.
    pub origin: String,
    /// Horizontal and vertical reference, including epoch where relevant.
    pub datum: String,
    pub axes: Axes,
    pub unit: Unit,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Kind {
    Synthetic,
    Inferred,
    Surveyed,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Point {
    /// Stable feature ID for a downstream placement anchor.
    pub id: u64,
    pub position_cm: [i64; 3],
    /// Maximum Euclidean displacement from this centre, including rounding.
    pub uncertainty_cm: u64,
    pub kind: Kind,
    /// Source record or construction recipe for these coordinates.
    pub locator: String,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Site {
    /// ID of this binding edition.
    pub id: u64,
    /// Identity independent of any place name or spelling.
    pub place: u64,
    /// Assertion with subject equal to place and property "place".
    pub identity: u64,
    /// Optional dated plan for an identity which spans several drawings.
    /// Every drawing for that identity must then cite its own plan.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition_assertion: Option<u64>,
    pub frame: Frame,
    pub points: Vec<Point>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Error {
    Missing(u64),
    Inactive { place: u64, period: Period, revision: u64 },
    Ambiguous { place: u64, sites: Vec<u64> },
    DuplicateSite(u64),
    InvalidIdentity { site: u64, assertion: u64 },
    MixedEditions { place: u64, identity: u64 },
    InvalidEdition { site: u64, assertion: u64 },
    InvalidFrame(u64),
    EmptySite(u64),
    DuplicatePoint(u64),
    MissingPoint(u64),
    MissingLocator(u64),
    InactiveEvidence { point: u64, assertion: u64 },
    UnsupportedKind { point: u64, kind: Kind },
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Missing(place) => write!(f, "unknown place {place}"),
            Self::Inactive { place, period, revision } => {
                write!(f, "no active site for place {place} in {period} at catalogue revision {revision}")
            }
            Self::Ambiguous { place, sites } => write!(f, "multiple active sites for place {place}: {sites:?}"),
            Self::DuplicateSite(id) => write!(f, "duplicate site {id}"),
            Self::InvalidIdentity { site, assertion } => {
                write!(f, "assertion {assertion} does not identify the place of site {site}")
            }
            Self::MixedEditions { place, identity } => {
                write!(f, "cite an edition for every site of place {place} sharing identity #{identity}")
            }
            Self::InvalidEdition { site, assertion } => {
                write!(f, "assertion {assertion} does not identify the edition and frame of site {site}")
            }
            Self::InvalidFrame(id) => write!(f, "site {id} requires a frame ID, origin and datum"),
            Self::EmptySite(id) => write!(f, "site {id} has no points"),
            Self::DuplicatePoint(id) => write!(f, "duplicate point {id}"),
            Self::MissingPoint(id) => write!(f, "missing point {id}"),
            Self::MissingLocator(id) => write!(f, "point {id} needs a coordinate record locator"),
            Self::InactiveEvidence { point, assertion } => {
                write!(f, "point {point} cites unavailable assertion {assertion}")
            }
            Self::UnsupportedKind { point, kind } => {
                write!(f, "point {point} lacks independent coordinate support for {kind:?}")
            }
        }
    }
}

impl std::error::Error for Error {}

/// Own the selected historical claims and their validated dependencies
/// together. A graph from another date cannot be supplied to a query.
#[derive(Clone, Debug)]
pub struct Resolver {
    slice: WorldSlice,
    lineage: Lineage,
}

impl Resolver {
    /// Supply records for the selected claims, keeping every requirement.
    pub fn new(slice: WorldSlice, records: &[Record]) -> Result<Self, String> {
        let lineage = Lineage::build(&slice, records)?;
        Ok(Self { slice, lineage })
    }

    pub fn slice(&self) -> &WorldSlice {
        &self.slice
    }

    /// Check point kinds against their entire declared coordinate ancestry.
    pub fn resolve(&self, place: u64, sites: &[Site]) -> Result<Site, Error> {
        resolve_using(&self.slice, place, sites, |claim| self.lineage.weakest_status(claim.id))
    }

    pub fn into_parts(self) -> (WorldSlice, Lineage) {
        (self.slice, self.lineage)
    }
}

/// For maps without declared lineage. Use [Resolver] if records exist.
/// Use a slice returned by the historical resolver. The caller checks all
/// reference IDs against the complete catalogue, including inactive sites.
/// Return the chosen edition with point and evidence IDs in canonical order.
pub fn resolve(slice: &WorldSlice, place: u64, sites: &[Site]) -> Result<Site, Error> {
    resolve_using(slice, place, sites, |claim| slice.dated_status(claim.id))
}

fn resolve_using(
    slice: &WorldSlice,
    place: u64,
    sites: &[Site],
    status: impl Fn(&Assertion) -> Option<Status>,
) -> Result<Site, Error> {
    let mut candidates = BTreeMap::new();
    let mut known = false;
    let mut qualified = None;
    let mut ids = std::collections::BTreeSet::new();
    for site in sites {
        if !ids.insert(site.id) {
            return Err(Error::DuplicateSite(site.id));
        }
        if site.place != place {
            continue;
        }
        known = true;
        let Some(assertion) = slice.selected.get(&site.identity) else { continue };
        if assertion.subject != place || assertion.property != "place" {
            return Err(Error::InvalidIdentity { site: site.id, assertion: site.identity });
        }
        // A slice selects at most one identity for this place. Do not
        // let a timeless drawing silently fill a gap between dated plans.
        let dated = site.edition_assertion.is_some();
        if qualified.replace(dated).is_some_and(|previous| previous != dated) {
            return Err(Error::MixedEditions { place, identity: site.identity });
        }
        if let Some(id) = site.edition_assertion {
            let Some(plan) = slice.selected.get(&id) else { continue };
            site.check_edition(plan)?;
        }
        candidates.insert(site.id, site);
    }
    if !known {
        return Err(Error::Missing(place));
    }
    let Some((_, site)) = candidates.first_key_value() else {
        return Err(Error::Inactive { place, period: slice.date, revision: slice.revision });
    };
    if candidates.len() > 1 {
        return Err(Error::Ambiguous { place, sites: candidates.into_keys().collect() });
    }
    // A selected plan belongs to the place even if its drawing was
    // omitted or filtered out with a former identity. Dated candidates
    // have already matched the unique selected plan above.
    if site.edition_assertion.is_none()
        && let Some(plan) = slice.selected.values().find(|a| a.subject == place && a.property == "site_edition")
    {
        return Err(Error::InvalidEdition { site: site.id, assertion: plan.id });
    }
    let edition = *site;
    let mut site = edition.clone();
    let f = &site.frame;
    if [&f.id, &f.origin, &f.datum].iter().any(|v| v.trim().is_empty()) {
        return Err(Error::InvalidFrame(site.id));
    }
    if site.points.is_empty() {
        return Err(Error::EmptySite(site.id));
    }
    site.points.sort_unstable_by_key(|p| p.id);
    let mut previous = None;
    for p in &mut site.points {
        if previous == Some(p.id) {
            return Err(Error::DuplicatePoint(p.id));
        }
        previous = Some(p.id);
        p.bind(edition, slice, &status)?;
    }
    Ok(site)
}

impl Point {
    fn bind(
        &mut self,
        site: &Site,
        slice: &WorldSlice,
        status: &impl Fn(&Assertion) -> Option<Status>,
    ) -> Result<(), Error> {
        if self.locator.trim().is_empty() {
            return Err(Error::MissingLocator(self.id));
        }
        self.evidence.extend(site.binding_evidence());
        self.evidence.sort_unstable();
        self.evidence.dedup();
        // Check the measurement separately from the weakest supporting status.
        let expected = (self.kind == Kind::Surveyed).then(|| site.survey_fields(self));
        let mut measured = false;
        let mut foreign_binding = false;
        let mut support = None;
        for &id in &self.evidence {
            if id == site.identity || Some(id) == site.edition_assertion {
                continue;
            }
            let inactive = || Error::InactiveEvidence { point: self.id, assertion: id };
            let claim = slice.selected.get(&id).ok_or_else(inactive)?;
            if matches!(claim.property.as_str(), "place" | "site_edition") {
                foreign_binding = true;
                continue;
            }
            if let Some((point, property, value)) = &expected {
                measured |= claim.subject == *point && claim.property == *property && claim.value == *value;
            }
            let current = status(claim).ok_or_else(inactive)?;
            support = Some(support.map_or(current, |prior| weakest(prior, current)));
        }
        let kind = support.map(|s| match s {
            Status::Invented => Kind::Synthetic,
            Status::Inferred => Kind::Inferred,
            Status::Supported => Kind::Surveyed,
        });
        if kind != Some(self.kind) || foreign_binding || (expected.is_some() && !measured) {
            return Err(Error::UnsupportedKind { point: self.id, kind: self.kind });
        }
        Ok(())
    }
}

impl Site {
    /// Canonical claim linking one stable place to a drawing and its frame.
    pub fn edition_fields(&self) -> (u64, &'static str, String) {
        (self.place, "site_edition", format!("{} @ {}", self.id, self.frame.id))
    }

    /// Check the binding even when the assertion is outside the chosen period.
    pub fn check_edition(&self, claim: &Assertion) -> Result<(), Error> {
        let (subject, property, value) = self.edition_fields();
        if self.edition_assertion != Some(claim.id)
            || claim.subject != subject
            || claim.property != property
            || claim.value != value
        {
            return Err(Error::InvalidEdition { site: self.id, assertion: claim.id });
        }
        Ok(())
    }

    /// Both assertions govern the drawing. Neither establishes coordinates.
    pub fn binding_evidence(&self) -> impl Iterator<Item = u64> {
        std::iter::once(self.identity).chain(self.edition_assertion)
    }

    /// Canonical assertion (subject, property, value) for a surveyed point.
    /// The frame ID must change when its definition changes. Generating these
    /// fields supplies neither source provenance nor approval.
    pub fn survey_fields(&self, point: &Point) -> (u64, String, String) {
        let [east, north, up] = point.position_cm;
        (
            point.id,
            format!("position_cm/{}/{}", self.place, self.id),
            format!("{east},{north},{up} +/- {} @ {}", point.uncertainty_cm, self.frame.id),
        )
    }

    /// Author-facing description. Keep the assumptions with the coordinates.
    pub fn report(&self) -> String {
        let mut lines = vec![format!(
            "Place {} · site {} · assertion #{} · {} · origin {} · datum {} · ENU cm",
            self.place, self.id, self.identity, self.frame.id, self.frame.origin, self.frame.datum
        )];
        if let Some(id) = self.edition_assertion {
            lines.push(format!("  Site edition · assertion #{id}"));
        }
        for p in &self.points {
            lines.push(format!(
                "  Point {} · {:?} {:?} ± {} cm · {} · assertions {:?}",
                p.id, p.kind, p.position_cm, p.uncertainty_cm, p.locator, p.evidence
            ));
        }
        lines.join("\n")
    }

    /// Includes the place identity even on an empty or inactive input.
    pub fn references(&self) -> impl Iterator<Item = u64> + '_ {
        self.binding_evidence().chain(self.points.iter().flat_map(|p| p.evidence.iter().copied()))
    }

    /// Compare static point centres. Use classify for translated positions.
    pub fn range(&self, a: u64, b: u64, radius_cm: u64) -> Result<Range, Error> {
        let find = |id| self.points.iter().find(|p| p.id == id).ok_or(Error::MissingPoint(id));
        let (a, b) = (find(a)?, find(b)?);
        if a.id == b.id {
            return Ok(Range::Within);
        }
        Ok(classify(a.position_cm, a.uncertainty_cm, b.position_cm, b.uncertainty_cm, radius_cm))
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Range {
    Within,
    Outside,
    /// Permitted distances include both sides of the inclusive limit.
    Uncertain,
}

// Up to nine products of 64-bit magnitudes. Count carries above bit 127.
// Tuple order compares these nonnegative sums without truncation.
fn sum_products(terms: impl Iterator<Item = (u64, u64)>) -> (u8, u128) {
    terms.fold((0, 0), |(high, low), (a, b)| {
        let (next, carry) = low.overflowing_add(u128::from(a) * u128::from(b));
        (high + u8::from(carry), next)
    })
}

/// Classify the inclusive radius for two independent closed error balls.
/// This bounds distance only. Occlusion needs a separate geometric test.
pub fn classify(a: [i64; 3], a_error_cm: u64, b: [i64; 3], b_error_cm: u64, radius_cm: u64) -> Range {
    let squared = sum_products(a.into_iter().zip(b).map(|(x, y)| {
        let d = x.abs_diff(y);
        (d, d)
    }));
    if let Some(inner) = radius_cm.checked_sub(a_error_cm).and_then(|r| r.checked_sub(b_error_cm))
        && squared <= (0, u128::from(inner).pow(2))
    {
        return Range::Within;
    }
    // Expand (radius + error_a + error_b)^2 without overflowing the sum.
    let terms = [radius_cm, a_error_cm, b_error_cm];
    let outer = sum_products(terms.into_iter().flat_map(|x| terms.into_iter().map(move |y| (x, y))));
    if squared > outer { Range::Outside } else { Range::Uncertain }
}
