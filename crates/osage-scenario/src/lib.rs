// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Local authoring contracts for situated missions. An editor can inspect
//! the readings before requesting a build. Worlds can implement
//! [osage_run::Model] over a linked [Program] or use the reference [Package].
//! Neither a draft nor its private history is a wire format.

mod actor_editions;
pub mod archive;
mod authority;
mod boarding;
mod build;
mod comparison;
mod dated_motion;
mod explanation;
mod geography;
pub mod library;
mod perceptions;
pub mod planning;
mod population;
pub mod questions;
mod reconstruction;
pub mod relative;
mod revisions;
pub mod strategy;
mod timing;
mod trial;
pub use actor_editions::{ActorEdition, ActorProfile, ActorStart, Attendance, SelectedActor};
pub use boarding::{Boarding, BoardingCheck};
pub use comparison::{BranchError, Comparison, Continuation, branch_at, compare, simulate_until};
pub use dated_motion::MotionAlternative;
pub use explanation::{Audit, Cause, Explanation, Phase, Position, Support, diagnose, explain};
pub use osage_minds::prelude::EarlierProfile;
pub use perceptions::{Answer, Perception, PerceptionChange, PerceptionHead, PerceptionOffset, project_perceptions};
pub use population::{Backstory, Basis, EarlierEvent};
pub use trial::{Alternatives, Trial};

pub use authority::*;
pub use build::{BuildError, Package, Producer, Program, ProgramProgress, compile, link};
pub use osage_history::{self as history, History};
pub use osage_minds::{self as minds, Observation, Policy};
pub use osage_mission::{self as mission, Objective};
pub use osage_run as run;
pub use osage_world_build::{self as spatial, Blueprint};
pub use reconstruction::{BarrierAbsence, Impact, Reconstruction};
pub use revisions::RevisionBasis;
use serde::Deserialize;
pub use timing::{AccessHours, CivilInterval, CivilPlan, Cutoff, Deadline, Passage, ResolvedInterval, Timeline};

/// Candidate interpretations are supplied by the editor or catalogue.
/// The author explicitly selects and explains one of them.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Brief {
    pub intent: String,
    pub readings: Vec<Reading>,
    pub choice: Option<history::Choice>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Reading {
    pub id: u64,
    pub label: String,
    pub place: String,
    /// Stable identity when a setting offers dated local point records.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place_id: Option<u64>,
    pub period: String,
    /// Optional explicit alternative in the catalogue's calendar.
    pub when: Option<history::Period>,
    /// Optional evidenced origin, access hours and deadlines for one exact local day.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub clock: Option<CivilPlan>,
    /// Elapsed constraints from a named origin, with or without a civil day.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub relative: Option<relative::Plan>,
    /// Added to the common decisions only for this reading.
    #[serde(default)]
    pub evidence_choices: Vec<history::Choice>,
    /// Reviewed membership of imprecisely dated assertions for this period.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub presence: Vec<history::Presence>,
    #[serde(default)]
    pub questions: Vec<String>,
    #[serde(default)]
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Draft {
    #[serde(rename = "SPDX-FileCopyrightText")]
    pub copyright: Option<String>,
    #[serde(rename = "SPDX-License-Identifier")]
    pub licence: Option<String>,
    pub version: u32,
    pub revision: String,
    pub brief: Brief,
    pub ticks_per_second: u32,
    /// Exclusive upper bound on the local tick, starting at zero.
    pub duration: u64,
    pub history: History,
    #[serde(default)]
    pub lineage: Vec<history::lineage::Record>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub sites: Vec<history::place::Site>,
    pub space: Blueprint,
    pub layout: Option<spatial::rooms::Layout>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub terrain: Option<spatial::terrain::Patch>,
    #[serde(default)]
    pub motion: Vec<spatial::frames::Track>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub motion_alternatives: Vec<MotionAlternative>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub boarding: Vec<Boarding>,
    #[serde(default)]
    pub barriers: Vec<spatial::sight::Barrier>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub barrier_absences: Vec<BarrierAbsence>,
    #[serde(default)]
    pub looks: Vec<Look>,
    #[serde(default)]
    pub cast: Vec<Member>,
    /// Optional alternatives selected as a unit from the resolved historical claims.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actor_editions: Vec<ActorEdition>,
    #[serde(default)]
    pub vocabulary: Vec<minds::language::Entry>,
    #[serde(default)]
    pub objects: Vec<Object>,
    #[serde(default)]
    pub memories: Vec<Memory>,
    /// Optional earlier chronology instead of direct opening memories.
    pub backstory: Option<Backstory>,
    #[serde(default)]
    pub signals: Vec<Signal>,
    #[serde(default)]
    pub agreements: Vec<Agreement>,
    #[serde(default)]
    pub objectives: Vec<Objective>,
}

impl Draft {
    pub fn from_json(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }
}

/// An authored policy to revisit a destination on newly received
/// information while still waiting at the initial anchor.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReconsiderWait {
    pub evidence: Vec<u64>,
}

/// Use the most recent completed journeys to budget time for a personal goal.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct TravelMemory {
    /// Count all completed journeys, including returns to the starting point.
    pub journeys: std::num::NonZeroU8,
    pub evidence: Vec<u64>,
}

/// The reference adapter wakes a mobile role on new evidence about its
/// policy's topic. The proposed verb becomes a fact only upon arrival.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Member {
    pub role: String,
    pub policy: Policy,
    /// Optional comprehension learned from simultaneous private sights and sounds.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub learning: Vec<minds::learning::Learning>,
    #[serde(default)]
    pub goals: Vec<minds::Goal>,
    /// Private follow-up goals, released by this member's own outcomes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub contingencies: Vec<minds::Contingency>,
    /// Private claims derived from this person's own resolved commitments.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outcome_memories: Vec<OutcomeMemory>,
    /// Optional per-goal counts of explicitly distinguishable accounts.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub requirements: Vec<minds::Requirement>,
    /// Origin labels as disclosed to this actor upon admission of a report.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attributions: Vec<minds::Attribution>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reconsider_wait: Option<ReconsiderWait>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub travel_memory: Option<TravelMemory>,
    pub playable: bool,
    pub mobile: bool,
    pub offer: Option<Offer>,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Object {
    pub id: u64,
    pub held_by: u64,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Memory {
    pub observation: Observation,
    pub evidence: Vec<u64>,
}

/// The personal meaning of finishing one commitment in time or missing
/// its deadline. Reserve one observation ID for either possible result.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct OutcomeMemory {
    pub id: u64,
    pub goal: u64,
    pub topic: u64,
    pub revision: u64,
    pub met: u64,
    pub missed: u64,
    pub evidence: Vec<u64>,
}

/// A conditional attempt to answer a private question. Among open
/// searches one stationary autonomous observer samples at most one
/// view per tick. The first clear view ends this opportunity.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Search {
    /// Exclusive end. The look's tick is the first opportunity.
    pub before: u64,
    /// Optional goal of this observer about the same topic.
    pub goal: Option<u64>,
}

/// An opportunity to see an anchor. The target becomes private evidence
/// only after the world checks the observer, any named subject, range
/// and line of sight.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Look {
    pub id: u64,
    pub actor: u64,
    pub target: u64,
    /// A named person must be present at this anchor for a sighting.
    /// Leave absent only when the anchor itself is the subject.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject: Option<u64>,
    pub tick: u64,
    /// If omitted, sample exactly once even under player control.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub search: Option<Search>,
    pub radius_cm: u64,
    pub topic: u64,
    pub revision: u64,
    pub evidence: Vec<u64>,
}

/// A request from the prospective listener to the speaker about
/// the signal's topic. The participants share the question's meaning.
/// The reply still uses its own medium, delay and interpretation.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Inquiry {
    pub opens: u64,
    pub delay: u64,
    pub medium: Medium,
    /// Optional personal commitment of the asker.
    pub goal: Option<u64>,
    /// The asker may set aside a lower-priority response while expecting
    /// this answer, if the original option remains feasible in their view.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub wait: bool,
    pub evidence: Vec<u64>,
}

/// A second private belief required for an autonomous exception.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Motive {
    pub topic: u64,
    pub value: u64,
}

/// One authored departure from the usual report of a known value.
/// Without a motive only an explicit player instruction can select it.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct AlternativeReport {
    pub believed: u64,
    pub said: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub motive: Option<Motive>,
    pub evidence: Vec<u64>,
}

/// A minimum on the speaker's own current evidence, separate from
/// any goal. Optional inquiries are reserved for verifying a reply.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    pub minimum: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub consult: Vec<u64>,
    pub evidence: Vec<u64>,
}

/// Two names for an origin. Only the recipient's name can be sent.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct OriginName {
    pub origin: u64,
    pub cited_as: u64,
}

/// First origin on this ordered list that supports the actual report.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Citation {
    pub names: Vec<OriginName>,
    pub evidence: Vec<u64>,
}

/// One opportunity to report a topic on which the speaker has a known belief.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Signal {
    pub id: u64,
    pub source: u64,
    pub recipient: u64,
    pub topic: u64,
    /// Fixed statement version or the version at tick zero for dispatch timing.
    pub revision: u64,
    #[serde(default, skip_serializing_if = "RevisionBasis::is_fixed")]
    pub revision_basis: RevisionBasis,
    /// First attempt. Signal changes belong to this tick only.
    pub dispatch: u64,
    /// Optional exclusive end for attempts to send once when ready.
    /// Without it, the only opportunity is at the opening tick.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub before: Option<u64>,
    /// A solicited report is possible only after hearing this question.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inquiry: Option<Inquiry>,
    /// Optional use of a later first-hand observation by the listener.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<PersonalCheck>,
    /// Omit for speech that must agree with the speaker's belief.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alternative: Option<AlternativeReport>,
    /// Require distinct origins disclosed to the speaker before release.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation: Option<Confirmation>,
    /// Name an account available at dispatch, in the listener's vocabulary.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub citation: Option<Citation>,
    pub delay: u64,
    pub medium: Medium,
    /// Omit for direct semantic communication. A named language
    /// transmits only a form the listener may or may not understand.
    pub language: Option<u64>,
    #[serde(default)]
    pub permitted: Vec<Operation>,
    pub evidence: Vec<u64>,
}

/// A declared relationship between an earlier question and a goal.
/// Individual checks use different topics from the later decision.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct PersonalCheck {
    pub goal: u64,
    pub sights: Vec<u64>,
    pub evidence: Vec<u64>,
}

impl Signal {
    /// Earliest reply allowed by the channel alone. A later question,
    /// silence or failure to meet can still delay or prevent it.
    fn first_dispatch(&self) -> Option<u64> {
        match &self.inquiry {
            None => Some(self.dispatch),
            Some(q) => Some(self.dispatch.max(q.opens.checked_add(q.delay)?)),
        }
    }

    fn last_dispatch(&self) -> Option<u64> {
        match self.before {
            None => Some(self.dispatch),
            Some(end) if end > self.dispatch => Some(end - 1),
            _ => None,
        }
    }

    /// Latest possible delivery without an intervention.
    fn last_delivery(&self) -> Option<u64> {
        self.last_dispatch()?.checked_add(self.delay)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Medium {
    Together,
    /// Author-selected distance threshold at dispatch. No automatic occlusion.
    Radius {
        cm: u64,
    },
    /// Authored one-way communication between two stationary positions.
    Directed {
        from: u64,
        to: u64,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    Delay,
    Miss,
    Ignore,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct WaitForRecipient {
    /// Permit a last-chance departure for a strictly higher priority goal,
    /// including while an actual offer is open.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub protect_higher_priority: bool,
    /// Evidence for the carrier's choice of waiting policy.
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Offer {
    /// With a goal, only pursuing this commitment can prompt an
    /// offer. Keep it open during contact until its exclusive deadline.
    /// Without one, make an immediate offer after any actual arrival.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub goal: Option<u64>,
    /// Stay for first contact on a goal-bound visit. A player can still leave.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wait_for_recipient: Option<WaitForRecipient>,
    pub object: u64,
    pub recipient: u64,
    pub verb: u64,
}

/// A receiver's standing instruction. Presence, custody and the
/// acceptance window are rechecked when a real offer occurs.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
pub struct Agreement {
    pub recipient: u64,
    pub from: u64,
    pub object: u64,
    pub start: u64,
    pub end: u64,
    pub verb: u64,
    pub evidence: Vec<u64>,
}
