// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Physical construction and population for a bounded, single-frame world.
//!
//! The author supplies the topology and the evidence supporting each part.
//! Resolution happens before routing. This authority-side graph describes
//! what a person *can* do, independently of what they believe is possible.

pub mod frames;
mod openings;
pub use openings::Opening;
pub mod placement;
pub mod rooms;
pub mod scope;
pub mod sight;
pub mod terrain;
pub mod traffic;
pub use traffic::PassageLimit;

use serde::Deserialize;
use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, BinaryHeap};
use std::fmt;
use std::num::NonZeroU64;

/// Axis-aligned square footprint and vertical extent above the supporting floor.
/// Absence in a plan keeps the original point or unrestricted passage.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Size {
    pub width_cm: NonZeroU64,
    pub height_cm: NonZeroU64,
}

impl Size {
    pub fn new(width_cm: u64, height_cm: u64) -> Option<Self> {
        Some(Self { width_cm: NonZeroU64::new(width_cm)?, height_cm: NonZeroU64::new(height_cm)? })
    }

    pub fn fits(self, clearance: Self) -> bool {
        self.width_cm < clearance.width_cm && self.height_cm < clearance.height_cm
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Blueprint {
    /// Names a versioned frame with origin and axes defined by the world.
    pub frame: String,
    pub anchors: Vec<Anchor>,
    pub links: Vec<Link>,
    #[serde(default)]
    pub people: Vec<Person>,
    #[serde(default)]
    pub placement: placement::Placement,
    /// Independent feasibility probes, each starting from the person's spawn.
    #[serde(default)]
    pub required: Vec<Trip>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Anchor {
    /// Width and headroom between closed boundaries. Both must exceed the person's size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearance: Option<Size>,
    pub id: u64,
    pub position_cm: [i64; 3],
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    /// A finite resource shared by all admitted links with this passage ID.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passage: Option<PassageLimit>,
    /// Width and headroom between closed boundaries. Both must exceed the person's size.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clearance: Option<Size>,
    pub id: u64,
    pub from: u64,
    pub to: u64,
    pub ticks: u64,
    /// Occupancy of the link must fit in [opens, closes).
    pub opens: u64,
    pub closes: u64,
    /// A finite union inside the envelope. Omit for continuous access.
    /// An empty list admits no crossing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub openings: Option<Vec<Opening>>,
    pub pass: Option<u64>,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Person {
    /// Maximum horizontal speed along each straight leg of a generated
    /// door course. Requires a standing plan and its scenario clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub door_speed_cm_s: Option<std::num::NonZeroU32>,
    /// Optional square footprint and standing height, including the load.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub size: Option<Size>,
    pub id: u64,
    pub at: u64,
    pub enters: u64,
    pub leaves: u64,
    #[serde(default)]
    pub passes: Vec<u64>,
    pub evidence: Vec<u64>,
}

impl Person {
    pub fn present(&self, tick: u64) -> bool {
        (self.enters..self.leaves).contains(&tick)
    }
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Trip {
    pub actor: u64,
    pub to: u64,
    pub depart: u64,
    pub before: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Crossing {
    pub link: u64,
    pub depart: u64,
    pub arrive: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
pub struct Route {
    pub crossings: Vec<Crossing>,
    pub arrival: u64,
}

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Entity {
    Anchor(u64),
    Link(u64),
    Person(u64),
    Slot(u64),
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum BuildError {
    MissingFrame,
    EmptyHorizon,
    Duplicate(Entity),
    MissingEvidence(Entity),
    UnknownEvidence(Entity, u64),
    InvalidAnchor(Entity, u64),
    InvalidWindow(Entity),
    ZeroDuration(u64),
    ConflictingCapacity(u64),
    UnavailableLink(u64),
    InactiveAccess(u64, Vec<u64>),
    AbsentPerson(u64, Vec<u64>),
    UnavailableSpawn(u64, u64),
    InsufficientClearance(u64, u64),
    ImpossibleTrip(Trip),
    Standing(String),
    InsufficientSlots(placement::Shortage),
}

impl fmt::Display for BuildError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingFrame => write!(f, "name the physical reference frame"),
            Self::EmptyHorizon => write!(f, "supply a positive duration"),
            Self::Duplicate(e) => write!(f, "duplicate {e:?}"),
            Self::MissingEvidence(e) => write!(f, "provide evidence for {e:?}"),
            Self::UnknownEvidence(e, id) => write!(f, "unknown assertion {id} on {e:?}"),
            Self::InvalidAnchor(e, id) => write!(f, "unknown anchor {id} on {e:?}"),
            Self::InvalidWindow(e) => write!(f, "invalid availability interval on {e:?}"),
            Self::UnavailableLink(id) => write!(f, "unknown or inactive link {id}"),
            Self::InactiveAccess(id, missing) => write!(f, "access to link {id} lacks active assertions {missing:?}"),
            Self::ConflictingCapacity(id) => write!(f, "inconsistent capacity for passage {id}"),
            Self::ZeroDuration(id) => write!(f, "link {id} needs positive travel time"),
            Self::AbsentPerson(id, missing) => write!(f, "person {id} lacks active assertions {missing:?}"),
            Self::UnavailableSpawn(id, at) => write!(f, "person {id} starts on unavailable anchor {at}"),
            Self::InsufficientClearance(id, at) => write!(f, "person {id} does not fit at anchor {at}"),
            Self::Standing(why) => f.write_str(why),
            Self::ImpossibleTrip(trip) => write!(f, "no eligible route for {trip:?}"),
            Self::InsufficientSlots(group) => {
                write!(f, "people {:?} compete for only these eligible slots {:?}", group.people, group.slots)
            }
        }
    }
}

impl std::error::Error for BuildError {}

/// Immutable construction for the current horizon. The maps preserve ID
/// order, including for parallel links and simultaneous arrival ties.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Space {
    frame: String,
    duration: u64,
    anchors: BTreeMap<u64, Anchor>,
    links: BTreeMap<u64, Link>,
    outgoing: BTreeMap<u64, Vec<u64>>,
    passages: BTreeMap<u64, PassageLimit>,
    // Door timings depend on the assigned person. A missing course
    // for a paced resident cannot fall back to the faster base link.
    paced_doors: BTreeSet<u64>,
    door_ticks: BTreeMap<(u64, u64), u64>,
    people: BTreeMap<u64, Person>,
    assigned: BTreeMap<u64, u64>,
    excluded: BTreeMap<Entity, Vec<u64>>,
    witnesses: BTreeMap<Trip, Route>,
}

/// Every referenced ID must exist. Inactive evidence can suppress optional
/// topology, but a person or mandatory trip must always be realizable.
pub fn build(
    plan: &Blueprint,
    duration: u64,
    catalogue: &BTreeSet<u64>,
    selected: &BTreeSet<u64>,
) -> Result<Space, BuildError> {
    prepare(plan, duration, catalogue, selected)?.populate()
}

fn validate<'a>(
    catalogue: &'a BTreeSet<u64>,
    selected: &'a BTreeSet<u64>,
) -> impl FnMut(Entity, &[u64]) -> Result<Vec<u64>, BuildError> + 'a {
    let mut seen = BTreeSet::new();
    move |entity, ids: &[u64]| -> Result<Vec<u64>, BuildError> {
        if !seen.insert(entity) {
            return Err(BuildError::Duplicate(entity));
        }
        if ids.is_empty() {
            return Err(BuildError::MissingEvidence(entity));
        }
        let mut missing = BTreeSet::new();
        for &id in ids {
            if !catalogue.contains(&id) {
                return Err(BuildError::UnknownEvidence(entity, id));
            }
            if !selected.contains(&id) {
                missing.insert(id);
            }
        }
        Ok(missing.into_iter().collect())
    }
}

/// A selected topology, before travel constraints determine the cast.
/// Access rules can only narrow an active link before population.
pub struct Construction<'a> {
    plan: &'a Blueprint,
    catalogue: &'a BTreeSet<u64>,
    selected: &'a BTreeSet<u64>,
    space: Space,
}

pub fn prepare<'a>(
    plan: &'a Blueprint,
    duration: u64,
    catalogue: &'a BTreeSet<u64>,
    selected: &'a BTreeSet<u64>,
) -> Result<Construction<'a>, BuildError> {
    if duration == 0 {
        return Err(BuildError::EmptyHorizon);
    }
    if plan.frame.trim().is_empty() {
        return Err(BuildError::MissingFrame);
    }
    let mut check = validate(catalogue, selected);
    let mut space = Space {
        frame: plan.frame.clone(),
        duration,
        anchors: BTreeMap::new(),
        links: BTreeMap::new(),
        outgoing: BTreeMap::new(),
        passages: BTreeMap::new(),
        paced_doors: BTreeSet::new(),
        door_ticks: BTreeMap::new(),
        people: BTreeMap::new(),
        assigned: BTreeMap::new(),
        excluded: BTreeMap::new(),
        witnesses: BTreeMap::new(),
    };
    for anchor in &plan.anchors {
        let entity = Entity::Anchor(anchor.id);
        let missing = check(entity, &anchor.evidence)?;
        if missing.is_empty() {
            space.anchors.insert(anchor.id, anchor.clone());
        } else {
            space.excluded.insert(entity, missing);
        }
    }
    for link in &plan.links {
        let entity = Entity::Link(link.id);
        let mut missing = check(entity, &link.evidence)?;
        let openings = link.validated_openings()?;
        for at in [link.from, link.to] {
            if let Some(unsupported) = space.excluded.get(&Entity::Anchor(at)) {
                missing.extend(unsupported);
            } else if !space.anchors.contains_key(&at) {
                return Err(BuildError::InvalidAnchor(entity, at));
            }
        }
        if missing.is_empty() {
            space.links.insert(link.id, Link { openings, ..link.clone() });
        } else {
            missing.sort_unstable();
            missing.dedup();
            space.excluded.insert(entity, missing);
        }
    }
    for link in space.links.values() {
        if let Some(p) = link.passage
            && space.passages.insert(p.id, p).is_some_and(|previous| previous != p)
        {
            return Err(BuildError::ConflictingCapacity(p.id));
        }
        space.outgoing.entry(link.from).or_default().push(link.id);
    }
    Ok(Construction { plan, catalogue, selected, space })
}

impl Construction<'_> {
    /// This view has anchors and links but no people or trip witnesses.
    pub fn topology(&self) -> &Space {
        &self.space
    }

    /// Reject inactive or unsupported restrictions before changing a link.
    pub fn restrict(&mut self, id: u64, hours: &[Opening], evidence: &[u64]) -> Result<&Link, BuildError> {
        let entity = Entity::Link(id);
        let link = self.space.links.get_mut(&id).ok_or(BuildError::UnavailableLink(id))?;
        let missing = validate(self.catalogue, self.selected)(entity, evidence)?;
        if !missing.is_empty() {
            return Err(BuildError::InactiveAccess(id, missing));
        }
        link.restrict_openings(hours)?;
        link.evidence.extend(evidence);
        link.evidence.sort_unstable();
        link.evidence.dedup();
        Ok(link)
    }

    pub fn populate(self) -> Result<Space, BuildError> {
        self.populate_with(None).map(|(space, _)| space)
    }

    /// Use the same layout that supplied the prepared anchors and links.
    /// Apply all access restrictions before resolving the standing plan.
    pub fn populate_rooms(
        self,
        layout: &rooms::Layout,
        ticks_per_second: u32,
    ) -> Result<(Space, rooms::standing::Standing), BuildError> {
        self.populate_with(Some((layout, ticks_per_second)))
    }

    fn populate_with(
        self,
        rooms: Option<(&rooms::Layout, u32)>,
    ) -> Result<(Space, rooms::standing::Standing), BuildError> {
        let Self { plan, catalogue, selected, mut space } = self;
        let duration = space.duration;
        // Slots and people occupy namespaces disjoint from anchors and links.
        let mut check = validate(catalogue, selected);
        for person in &plan.people {
            let entity = Entity::Person(person.id);
            let missing = check(entity, &person.evidence)?;
            if !missing.is_empty() {
                return Err(BuildError::AbsentPerson(person.id, missing));
            }
            if !space.anchors.contains_key(&person.at) {
                return Err(BuildError::UnavailableSpawn(person.id, person.at));
            }
            if !space.fits_at(person.size, person.at) {
                return Err(BuildError::InsufficientClearance(person.id, person.at));
            }
            if person.enters >= person.leaves || person.leaves > duration {
                return Err(BuildError::InvalidWindow(entity));
            }
            space.people.insert(person.id, person.clone());
        }
        // A slower crossing can remove a candidate slot but can never
        // add one. Reserve all alternatives only if a rematch is possible.
        let rematch = plan
            .placement
            .roles
            .iter()
            .any(|r| r.door_speed_cm_s.is_some() && plan.required.iter().any(|t| t.actor == r.id));
        let mut starts = BTreeMap::new();
        space.place(plan, duration, check, rematch.then_some(&mut starts))?;
        let paced = space.people.values().any(|p| p.door_speed_cm_s.is_some());
        let standing = match rooms {
            Some((layout, hz)) if paced => {
                layout.paced(selected, &mut space, &starts, hz).map_err(BuildError::Standing)?
            }
            Some((layout, _)) => layout.standing(selected, &space).map_err(BuildError::Standing)?,
            None if paced => {
                return Err(BuildError::Standing(
                    "door_speed_cm_s requires populate_rooms and a standing layout".into(),
                ));
            }
            None => Default::default(),
        };
        if rematch {
            space.place(plan, duration, validate(catalogue, selected), None)?;
        }
        for &trip in &plan.required {
            let route = space
                .people
                .get(&trip.actor)
                .and_then(|person| space.route(trip.actor, person.at, trip.to, trip.depart))
                .filter(|route| route.arrival < trip.before)
                .ok_or(BuildError::ImpossibleTrip(trip))?;
            space.witnesses.insert(trip, route);
        }
        Ok((space, standing))
    }
}

impl Space {
    pub fn frame(&self) -> &str {
        &self.frame
    }

    pub fn anchors(&self) -> &BTreeMap<u64, Anchor> {
        &self.anchors
    }

    pub fn links(&self) -> &BTreeMap<u64, Link> {
        &self.links
    }

    /// Limits on this reading, keyed by shared passage ID.
    pub fn passages(&self) -> &BTreeMap<u64, PassageLimit> {
        &self.passages
    }

    pub fn people(&self) -> &BTreeMap<u64, Person> {
        &self.people
    }

    /// Generated person ID to reserved slot ID. Fixed placements are separate.
    pub fn assigned(&self) -> &BTreeMap<u64, u64> {
        &self.assigned
    }

    /// Missing assertion IDs, including those inherited from inactive endpoints.
    pub fn excluded(&self) -> &BTreeMap<Entity, Vec<u64>> {
        &self.excluded
    }

    pub fn witnesses(&self) -> &BTreeMap<Trip, Route> {
        &self.witnesses
    }

    fn fits_at(&self, size: Option<Size>, at: u64) -> bool {
        size.is_none_or(|body| self.anchors[&at].clearance.is_none_or(|opening| body.fits(opening)))
    }

    /// Duration before checking hours or occupancy. An unplanned paced
    /// door has no duration for this person. Manual links keep their own.
    pub fn crossing_ticks(&self, actor: u64, link: u64) -> Option<u64> {
        self.duration_for(self.people.get(&actor)?, self.links.get(&link)?)
    }

    fn duration_for(&self, person: &Person, link: &Link) -> Option<u64> {
        if person.door_speed_cm_s.is_some() && self.paced_doors.contains(&link.id) {
            self.door_ticks.get(&(person.id, link.id)).copied()
        } else {
            Some(link.ticks)
        }
    }

    /// Earliest independent arrival, before any bookings. Each actor has
    /// constant access for their stay. All edges have positive duration.
    pub fn route(&self, actor: u64, from: u64, to: u64, depart: u64) -> Option<Route> {
        self.route_for(self.people.get(&actor)?, from, to, depart, Link::next_crossing)
    }

    fn route_for(
        &self,
        person: &Person,
        from: u64,
        to: u64,
        depart: u64,
        next: impl FnMut(&Link, u64, u64) -> Option<Crossing>,
    ) -> Option<Route> {
        if !person.present(depart) || !self.anchors.contains_key(&from) || !self.anchors.contains_key(&to) {
            return None;
        }
        if !self.fits_at(person.size, from) {
            return None;
        }
        let mut via = BTreeMap::<u64, Crossing>::new();
        let best = self.arrival_times(person, from, depart..person.leaves, Some(to), next, |link, step, improves| {
            if improves {
                via.insert(link.to, step);
            }
        });
        let arrival = *best.get(&to)?;
        let mut crossings = Vec::new();
        let mut cursor = to;
        while let Some(step) = via.remove(&cursor) {
            cursor = self.links[&step.link].from;
            crossings.push(step);
        }
        crossings.reverse();
        Some(Route { crossings, arrival })
    }

    // Both callers supply an active starting anchor and a valid departure.
    // A target limits the search to one route. Without it, every settled
    // origin reports all feasible crossings, even those losing a tie.
    fn arrival_times(
        &self,
        person: &Person,
        from: u64,
        window: std::ops::Range<u64>,
        target: Option<u64>,
        mut next: impl FnMut(&Link, u64, u64) -> Option<Crossing>,
        mut crossing: impl FnMut(&Link, Crossing, bool),
    ) -> BTreeMap<u64, u64> {
        let (depart, before) = (window.start, window.end);
        let mut best = BTreeMap::from([(from, depart)]);
        let mut frontier = BinaryHeap::from([Reverse((depart, from))]);
        while let Some(Reverse((time, at))) = frontier.pop() {
            if best[&at] != time {
                continue;
            }
            if Some(at) == target {
                break;
            }
            for &id in self.outgoing.get(&at).into_iter().flatten() {
                let link = &self.links[&id];
                if link.pass.is_some_and(|pass| !person.passes.contains(&pass)) {
                    continue;
                }
                if let Some(size) = person.size
                    && (link.clearance.is_some_and(|opening| !size.fits(opening))
                        || !self.fits_at(person.size, link.to))
                {
                    continue;
                }
                let Some(ticks) = self.duration_for(person, link) else { continue };
                let Some(step) = next(link, time, ticks) else {
                    continue;
                };
                let arrive = step.arrive;
                if arrive >= before || !person.present(arrive) {
                    continue;
                }
                let improves = best.get(&link.to).is_none_or(|&old| arrive < old);
                crossing(link, step, improves);
                if !improves {
                    continue;
                }
                best.insert(link.to, arrive);
                frontier.push(Reverse((arrive, link.to)));
            }
        }
        best
    }
}

#[cfg(test)]
mod tests;
