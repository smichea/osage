// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Rust bindings for worlds offering private scenario participation.
//!
//! Use one [Reader] per continuous role assignment. Send the requests
//! through the SDK as reliable `ActionRequest` messages. Match responses
//! by request ID. Keep IDs distinct across actions and assignments.
//! Discard the reader and any displayed personal data on handover.
//! All integer fields require lossless unsigned decoding.

use osage_proto::v0::{ActionRequest, ActionResult, ActionStatus};
use serde::{Deserialize, Serialize};

pub const READ: &str = "osage.scenario.read/1";
pub const CHOOSE: &str = "osage.scenario.choose/1";
pub const WATCH: &str = "osage.scenario.watch/1";
pub const TELL: &str = "osage.scenario.tell/1";
pub const ASK: &str = "osage.scenario.ask/1";
pub const CONTRADICT: &str = "osage.scenario.contradict/1";
pub const ACTIONS: &[&str] = &[READ, CHOOSE, WATCH, TELL, ASK, CONTRADICT];
pub const MAX_ARGUMENT_BYTES: usize = 512;
pub const MAX_PAGE_BYTES: usize = 64 * 1024;

/// What reached the participant at one scenario tick.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Observation {
    pub tick: u64,
    pub input: Input,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Input {
    Heard { from: u64, language: u64, form: u64, understood: Option<Meaning> },
    Received { from: u64, content: Meaning },
    Asked { by: u64, about: u64 },
    Saw(Meaning),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Meaning {
    pub topic: u64,
    pub value: u64,
    /// Optional name cited to this listener. It identifies no private record.
    #[serde(default, skip_serializing_if = "Option::is_none", deserialize_with = "read_origin")]
    pub cited_origin: Option<u64>,
}

fn read_origin<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u64>, D::Error> {
    u64::deserialize(d).map(Some)
}

/// The role's own situation after the indicated tick. A destination
/// suggested by a commitment carries no assurance of access or success.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Situation {
    pub tick: u64,
    pub person: u64,
    pub place: Option<u64>,
    pub possessions: Vec<u64>,
    pub waiting_since: Option<u64>,
    /// Available to an opted-in reader for the carrier's active meeting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meeting: Option<Meeting>,
    pub accounts: Vec<Account>,
    pub commitments: Vec<Commitment>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Meeting {
    pub commitment: u64,
    pub recipient: u64,
    pub object: u64,
    /// False while waiting for first contact, true while awaiting acceptance.
    pub offered: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Account {
    pub from: u64,
    pub content: Meaning,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Commitment {
    pub key: u64,
    pub topic: u64,
    pub deadline: u64,
    pub expected_duration: u64,
    pub comparisons: Vec<Comparison>,
    pub advice: Advice,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
pub struct Comparison {
    pub speaker: u64,
    pub agreements: u32,
    pub checks: u32,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Advice {
    Destination(u64),
    Early,
    Late,
    NeedInformation,
    Disputed,
    NoResponse,
    NeedSources { stated: u64, minimum: u64 },
}

/// Leave both optional fields empty for ordinary travel. A commitment
/// must match the role's own response. Supply the start of the current
/// wait to replace it, including a decision to stay at the origin.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    pub destination: u64,
    pub commitment: Option<u64>,
    pub replace_since: Option<u64>,
}

/// The speaker comes from the current assignment. Use only a claim
/// known to that person. The world decides which addresses are allowed.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Tell {
    pub recipient: u64,
    pub topic: u64,
    pub value: u64,
}

/// Explicitly request a different claim. Both values are bound to
/// the request. The world must separately permit the alternative.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Contradict {
    pub recipient: u64,
    pub topic: u64,
    pub believed: u64,
    pub said: u64,
}

/// The role lacks an answer, has conflicting reports or needs more
/// sources for one of its own commitments. No answer is suggested.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Ask {
    pub recipient: u64,
    pub topic: u64,
    pub commitment: Option<u64>,
}

/// JSON payloads for implementing a world adapter. The random assignment
/// label distinguishes successive occupants. It grants no permissions.
pub mod wire {
    use super::*;

    #[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
    #[serde(deny_unknown_fields)]
    pub struct Stamp {
        pub assignment: [u8; 16],
        pub page: u64,
    }

    #[derive(Deserialize, Serialize)]
    #[serde(deny_unknown_fields)]
    pub struct Poll {
        pub after: Option<Stamp>,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        pub meetings: bool,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        pub citations: bool,
    }

    #[derive(Deserialize, Serialize)]
    #[serde(deny_unknown_fields)]
    pub struct Submission<T = Choice> {
        pub assignment: [u8; 16],
        pub choice: T,
    }

    #[derive(Deserialize, Serialize)]
    #[serde(deny_unknown_fields)]
    pub struct Page {
        pub stamp: Stamp,
        pub observations: Vec<Observation>,
        pub unfinished: bool,
        /// Present once caught up and the situation fits on this page.
        /// The last observations may need a separate page before it.
        pub current: Option<Situation>,
        /// Only a watch caught up to the final committed tick sets this.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        pub finished: bool,
    }
}

/// One accepted page. A crowded instant can require multiple polls.
/// Continue polling while `current` is absent, even on an empty update.
#[derive(Debug, Eq, PartialEq)]
pub struct Update {
    /// Each instant appears in full, in delivery order.
    pub observations: Vec<Observation>,
    pub current: Option<Situation>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReadError {
    WrongRequest,
    Status(ActionStatus),
    InvalidPage,
    OutOfSequence,
    /// Completing an instant would exceed the reader's local allowance.
    TickLimitExceeded,
}

/// Keeps a receipt and any incomplete final instant. Never stores the
/// complete history. Process pages sequentially, with one poll in flight.
#[derive(Default)]
pub struct Reader {
    last: Option<wire::Stamp>,
    through: Option<u64>,
    finished: bool,
    pending: Vec<Observation>,
    max_observations_per_tick: Option<u32>,
    meetings: bool,
    citations: bool,
}

impl Reader {
    /// Bound observations at each tick, across all pages. An unfinished
    /// tick must leave room for at least one more observation. Zero allows
    /// only pages without observations. The default reader is unbounded.
    pub fn with_max_observations_per_tick(max: u32) -> Self {
        Self { max_observations_per_tick: Some(max), ..Self::default() }
    }

    /// Opt in before the first read on hosts supporting meeting updates.
    /// Keep this choice for the whole assignment, including retries.
    pub fn with_meetings(mut self) -> Self {
        self.meetings = true;
        self
    }

    /// Request names explicitly cited to this role for the whole assignment.
    pub fn with_citations(mut self) -> Self {
        self.citations = true;
        self
    }

    /// A retry before acceptance carries the same acknowledgement.
    pub fn poll(&self, id: u64) -> ActionRequest {
        request(id, READ, wire::Poll { after: self.last, meetings: self.meetings, citations: self.citations })
    }

    /// Ask for the next visible change. The first page, backlog and ending
    /// return immediately. Otherwise the server bounds silence in scenario
    /// ticks. Keep only one read outstanding. Renew after acceptance and
    /// send choices independently while waiting.
    pub fn watch(&self, id: u64) -> ActionRequest {
        request(id, WATCH, wire::Poll { after: self.last, meetings: self.meetings, citations: self.citations })
    }

    /// Stop renewing once a watch has delivered the final situation.
    /// Immediate reads alone carry no end marker.
    pub fn finished(&self) -> bool {
        self.finished
    }

    /// Available once the first page identifies this assignment.
    /// The result is addressed to the same session. OK means the
    /// order was admitted. Arrival and mission success are separate.
    pub fn choose(&self, id: u64, choice: Choice) -> Option<ActionRequest> {
        Some(request(id, CHOOSE, wire::Submission { assignment: self.last?.assignment, choice }))
    }

    /// Try once to tell someone a known claim. OK acknowledges the
    /// attempt, with no information about contact, hearing or acceptance.
    pub fn tell(&self, id: u64, choice: Tell) -> Option<ActionRequest> {
        Some(request(id, TELL, wire::Submission { assignment: self.last?.assignment, choice }))
    }

    /// Attempt an alternative report. The recipient sees only what reaches them.
    pub fn contradict(&self, id: u64, choice: Contradict) -> Option<ActionRequest> {
        Some(request(id, CONTRADICT, wire::Submission { assignment: self.last?.assignment, choice }))
    }

    /// Ask once without blocking the next read. The result acknowledges
    /// the attempt. Only a later observation can carry a reply.
    pub fn ask(&self, id: u64, choice: Ask) -> Option<ActionRequest> {
        Some(request(id, ASK, wire::Submission { assignment: self.last?.assignment, choice }))
    }

    /// Consume the expected poll's result. An error leaves the reader
    /// unchanged, including any observations still awaiting their peers.
    pub fn accept(&mut self, id: u64, reply: &ActionResult) -> Result<Update, ReadError> {
        if id != reply.request_id {
            return Err(ReadError::WrongRequest);
        }
        if reply.status() != ActionStatus::Ok {
            return Err(ReadError::Status(reply.status()));
        }
        if reply.result.len() > MAX_PAGE_BYTES {
            return Err(ReadError::InvalidPage);
        }
        let page: wire::Page = serde_json::from_slice(&reply.result).map_err(|_| ReadError::InvalidPage)?;
        let consecutive = match self.last {
            None => page.stamp.page == 1,
            Some(s) => s.assignment == page.stamp.assignment && s.page.checked_add(1) == Some(page.stamp.page),
        };
        if !consecutive {
            return Err(ReadError::OutOfSequence);
        }
        let first = page.observations.first().map(|o| o.tick);
        let last = page.observations.last().map(|o| o.tick);
        let unexpected_name = page.observations.iter().any(|o| match &o.input {
            Input::Saw(m) => m.cited_origin.is_some(),
            Input::Received { content, .. } => !self.citations && content.cited_origin.is_some(),
            Input::Heard { understood, .. } => !self.citations && understood.is_some_and(|m| m.cited_origin.is_some()),
            Input::Asked { .. } => false,
        }) || (!self.citations
            && page.current.as_ref().is_some_and(|s| s.accounts.iter().any(|a| a.content.cited_origin.is_some())));
        if unexpected_name
            || (!self.meetings && page.current.as_ref().is_some_and(|s| s.meeting.is_some()))
            || (page.finished && page.current.is_none())
            || (page.unfinished && (last.is_none() || page.current.is_some()))
            || self.pending.first().is_some_and(|o| Some(o.tick) != first)
            || first.zip(self.through).is_some_and(|(tick, through)| tick <= through)
            || page.observations.windows(2).any(|w| w[0].tick > w[1].tick)
            || page.current.as_ref().is_some_and(|s| last.or(self.through).is_some_and(|t| t > s.tick))
        {
            return Err(ReadError::InvalidPage);
        }

        if let Some(max) = self.max_observations_per_tick {
            let mut carried = self.pending.len();
            for group in page.observations.chunk_by(|a, b| a.tick == b.tick) {
                let remaining = max as usize - carried;
                let unfinished = page.unfinished && Some(group[0].tick) == last;
                if group.len() > remaining || (unfinished && group.len() == remaining) {
                    return Err(ReadError::TickLimitExceeded);
                }
                carried = 0;
            }
        }

        self.last = Some(page.stamp);
        self.finished |= page.finished;
        let mut incoming = page.observations;
        if page.unfinished && first == last {
            self.pending.extend(incoming);
            return Ok(Update { observations: Vec::new(), current: None });
        }
        let suffix = if page.unfinished {
            let split = incoming.partition_point(|o| Some(o.tick) < last);
            incoming.split_off(split)
        } else {
            Vec::new()
        };
        let mut complete = std::mem::replace(&mut self.pending, suffix);
        if complete.is_empty() {
            complete = incoming;
        } else {
            complete.extend(incoming);
        }
        self.through =
            page.current.as_ref().map(|s| s.tick).or_else(|| complete.last().map(|o| o.tick)).or(self.through);
        Ok(Update { observations: complete, current: page.current })
    }
}

fn request(id: u64, name: &str, body: impl Serialize) -> ActionRequest {
    let arguments = serde_json::to_vec(&body).expect("fixed integer request");
    ActionRequest { request_id: id, target: 0, action: name.to_owned(), arguments }
}

#[cfg(test)]
mod tests {
    use super::*;
    use wire::{Page, Stamp};

    fn response(page: u64, ticks: &[u64], unfinished: bool) -> ActionResult {
        let observations =
            ticks.iter().map(|&tick| Observation { tick, input: Input::Asked { by: u64::MAX, about: tick } }).collect();
        let data = Page {
            stamp: Stamp { assignment: [255; 16], page },
            observations,
            unfinished,
            current: None,
            finished: false,
        };
        ActionResult {
            request_id: page,
            status: ActionStatus::Ok.into(),
            result: serde_json::to_vec(&data).unwrap(),
            ..Default::default()
        }
    }

    #[test]
    fn meeting_updates_require_a_matching_reader_and_only_the_disclosed_fields() {
        let mut reader = Reader::default().with_meetings();
        let mut ordinary = Reader::default();
        assert_eq!(ordinary.poll(1).arguments, br#"{"after":null}"#);
        assert_eq!(reader.watch(1).arguments, br#"{"after":null,"meetings":true}"#);
        let mut result = response(1, &[], false);
        let mut value: serde_json::Value = serde_json::from_slice(&result.result).unwrap();
        value["current"] = serde_json::json!({
            "person": 10, "tick": 1, "place": 4, "possessions": [77],
            "accounts": [], "commitments": [],
            "meeting": { "commitment": 2, "recipient": u64::MAX, "object": 77, "offered": false }
        });
        result.result = serde_json::to_vec(&value).unwrap();
        assert_eq!(ordinary.accept(1, &result), Err(ReadError::InvalidPage));
        assert_eq!(ordinary.poll(1).arguments, br#"{"after":null}"#);
        value["current"]["meeting"]["arrival"] = 4.into();
        let invalid = ActionResult { result: serde_json::to_vec(&value).unwrap(), ..result.clone() };
        assert_eq!(reader.accept(1, &invalid), Err(ReadError::InvalidPage));
        let current = reader.accept(1, &result).unwrap().current.unwrap();
        assert_eq!(current.meeting.unwrap().recipient, u64::MAX);
    }

    #[test]
    fn failed_reads_never_advance_the_ack_or_release_an_incomplete_instant() {
        let mut reader = Reader::default();
        let first = reader.accept(1, &response(1, &[4, 5], true)).unwrap();
        assert_eq!(first.observations.len(), 1);
        assert_eq!(first.observations[0].tick, 4);
        let poll = reader.poll(2);
        for bad in [
            response(2, &[], false),
            response(2, &[6], false),
            response(2, &[5, 4], true),
            ActionResult { result: vec![0; MAX_PAGE_BYTES + 1], ..response(2, &[5], true) },
        ] {
            assert_eq!(reader.accept(2, &bad), Err(ReadError::InvalidPage));
            assert_eq!(reader.poll(2), poll);
        }
        let mut wrong = response(2, &[5], false);
        let mut data: Page = serde_json::from_slice(&wrong.result).unwrap();
        data.stamp.assignment = [0; 16];
        wrong.result = serde_json::to_vec(&data).unwrap();
        assert_eq!(reader.accept(2, &wrong), Err(ReadError::OutOfSequence));
        assert_eq!(reader.accept(3, &response(3, &[5], false)), Err(ReadError::OutOfSequence));
        let next = reader.accept(2, &response(2, &[5, 5, 7], true)).unwrap();
        assert_eq!(next.observations.iter().map(|o| o.tick).collect::<Vec<_>>(), [5, 5, 5]);
        let last = reader.accept(3, &response(3, &[7], false)).unwrap();
        assert_eq!(last.observations.len(), 2);
        assert_eq!(reader.accept(4, &response(4, &[7], false)), Err(ReadError::InvalidPage));
    }

    #[test]
    fn observation_limit_rejects_the_whole_page_before_releasing_any_tick() {
        let mut reader = Reader::with_max_observations_per_tick(3);
        reader.accept(1, &response(1, &[4, 5, 5], true)).unwrap();
        let watch = reader.watch(2);
        for bad in [
            response(2, &[5, 5], false),            // too many including the retained pair
            response(2, &[5], true),                // at capacity with more promised
            response(2, &[5, 6, 6, 6, 6, 7], true), // oversized complete middle tick
            response(2, &[5, 6, 6, 6], true),       // tick 5 fits, tick 6 cannot finish
        ] {
            assert_eq!(reader.accept(2, &bad), Err(ReadError::TickLimitExceeded));
            assert_eq!(reader.watch(2), watch);
            assert!(!reader.finished());
        }
        let next = reader.accept(2, &response(2, &[5, 6, 6, 6, 7, 7], true)).unwrap();
        assert_eq!(next.observations.iter().map(|o| o.tick).collect::<Vec<_>>(), [5, 5, 5, 6, 6, 6]);
        let last = reader.accept(3, &response(3, &[7], false)).unwrap();
        assert_eq!(last.observations.iter().map(|o| o.tick).collect::<Vec<_>>(), [7, 7, 7]);
    }

    #[test]
    fn a_never_ending_tick_stops_before_acknowledging_an_impossible_continuation() {
        let mut reader = Reader::with_max_observations_per_tick(512);
        for page in 1..512 {
            assert!(reader.accept(page, &response(page, &[1], true)).unwrap().observations.is_empty());
        }
        let before = reader.poll(512);
        assert_eq!(reader.accept(512, &response(512, &[1], true)), Err(ReadError::TickLimitExceeded));
        assert_eq!(reader.poll(512), before);
        assert_eq!(reader.accept(512, &response(512, &[1], false)).unwrap().observations.len(), 512);
    }

    #[test]
    fn zero_allows_only_empty_observation_lists_and_refusal_cannot_finish_a_watch() {
        let mut reader = Reader::with_max_observations_per_tick(0);
        let before = reader.poll(1);
        let mut terminal = response(1, &[1], false);
        let mut page: Page = serde_json::from_slice(&terminal.result).unwrap();
        page.current = Some(Situation {
            tick: 1,
            person: 1,
            place: None,
            possessions: vec![],
            waiting_since: None,
            meeting: None,
            accounts: vec![],
            commitments: vec![],
        });
        page.finished = true;
        terminal.result = serde_json::to_vec(&page).unwrap();
        assert_eq!(reader.accept(1, &terminal), Err(ReadError::TickLimitExceeded));
        assert_eq!(reader.poll(1), before);
        assert!(!reader.finished());
        page.observations.clear();
        terminal.result = serde_json::to_vec(&page).unwrap();
        assert_eq!(reader.accept(1, &terminal).unwrap().current, page.current);
        assert!(reader.finished());
    }

    #[test]
    fn watches_share_the_receipt_and_require_a_final_situation() {
        let mut reader = Reader::default();
        let reply = response(1, &[1, 2], false);
        let json: serde_json::Value = serde_json::from_slice(&reply.result).unwrap();
        assert!(json.get("finished").is_none());
        reader.accept(1, &reply).unwrap();
        let watch = reader.watch(2);
        assert_eq!(watch.action, WATCH);
        assert_eq!(watch.arguments, reader.poll(2).arguments);
        let mut next = response(2, &[3], false);
        let mut data: Page = serde_json::from_slice(&next.result).unwrap();
        data.finished = true;
        next.result = serde_json::to_vec(&data).unwrap();
        assert_eq!(reader.accept(2, &next), Err(ReadError::InvalidPage));
        assert_eq!(reader.watch(2), watch);
        assert!(!reader.finished());
    }

    #[test]
    fn ask_preserves_assignment_and_integer_width_without_suggesting_an_answer() {
        let mut reader = Reader::default();
        let topic = (1 << 53) + 1;
        let mut choice = Ask { recipient: u64::MAX, topic, commitment: None };
        assert!(reader.ask(2, choice).is_none());
        reader.accept(1, &response(1, &[topic], false)).unwrap();
        for commitment in [None, Some(u64::MAX)] {
            choice.commitment = commitment;
            let r = reader.ask(u64::MAX, choice).unwrap();
            assert_eq!((r.request_id, r.target, r.action.as_str()), (u64::MAX, 0, ASK));
            assert!(r.arguments.len() <= MAX_ARGUMENT_BYTES);
            let input: wire::Submission<Ask> = serde_json::from_slice(&r.arguments).unwrap();
            assert_eq!(input.assignment, [255; 16]);
            assert_eq!(input.choice, choice);
            assert!(serde_json::from_slice::<wire::Submission<Tell>>(&r.arguments).is_err());
            assert!(serde_json::from_slice::<wire::Submission<Choice>>(&r.arguments).is_err());
        }
    }

    #[test]
    fn an_alternative_is_a_distinct_assigned_instruction() {
        let mut reader = Reader::default();
        let choice = Contradict { recipient: u64::MAX, topic: 0, believed: u64::MAX - 1, said: u64::MAX };
        assert!(reader.contradict(1, choice).is_none());
        reader.accept(1, &response(1, &[u64::MAX], false)).unwrap();
        let r = reader.contradict(u64::MAX, choice).unwrap();
        assert_eq!((r.request_id, r.target, r.action.as_str()), (u64::MAX, 0, CONTRADICT));
        assert!(r.arguments.len() <= MAX_ARGUMENT_BYTES);
        let input: wire::Submission<Contradict> = serde_json::from_slice(&r.arguments).unwrap();
        assert_eq!((input.assignment, input.choice), ([255; 16], choice));
        assert!(serde_json::from_slice::<wire::Submission<Tell>>(&r.arguments).is_err());
        assert!(serde_json::from_slice::<wire::Submission<Ask>>(&r.arguments).is_err());
    }

    #[test]
    fn keep_all_integer_bits_in_the_largest_request() {
        let mut reader = Reader::default();
        let view = reader.accept(1, &response(1, &[u64::MAX], false)).unwrap();
        assert_eq!(view.observations[0].input, Input::Asked { by: u64::MAX, about: u64::MAX });
        let choice = Choice { destination: u64::MAX, commitment: Some(u64::MAX), replace_since: Some(u64::MAX) };
        let request = reader.choose(u64::MAX, choice).unwrap();
        assert!(request.arguments.len() <= MAX_ARGUMENT_BYTES);
        let decoded: wire::Submission = serde_json::from_slice(&request.arguments).unwrap();
        assert_eq!(decoded.choice, choice);
        let claim = Tell { recipient: u64::MAX, topic: u64::MAX, value: u64::MAX };
        assert!(Reader::default().tell(2, claim).is_none());
        let request = reader.tell(u64::MAX, claim).unwrap();
        assert_eq!(request.action, TELL);
        assert_eq!(request.target, 0);
        assert!(request.arguments.len() <= MAX_ARGUMENT_BYTES);
        let statement: wire::Submission<Tell> = serde_json::from_slice(&request.arguments).unwrap();
        assert_eq!(statement.assignment, decoded.assignment);
        assert_eq!(statement.choice, claim);
        assert!(serde_json::from_slice::<wire::Submission>(&request.arguments).is_err());
    }
}
