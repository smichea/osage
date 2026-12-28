// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Private restart records for the local reference authority.
//!
//! The caller supplies an independently approved package and resource
//! limits. A record carries no build approvals, session credentials,
//! executable state or permission to join. Checksums detect accidental
//! differences. They do not authenticate an archive or its author.

use super::{BuildError, Cause, Draft, Frame, Package, Receipt, Support, build::invalid, library::Sources, run::Run};
use serde::{Deserialize, Serialize, Serializer};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fmt;

const FORMAT: u32 = 1;
// Bump on incompatible changes to authority behaviour or canonical fields.
const ADAPTER: &str = "osage-scenario/reference/3";
type Fingerprint = [u8; 32];

fn fingerprint(value: &impl Serialize) -> Result<Fingerprint, serde_json::Error> {
    Ok(Sha256::digest(serde_json::to_vec(value)?).into())
}

/// Local drift check for issued proposals. No externally supplied digest
/// can grant permission to approve an assertion or execute a world.
pub(super) fn review_key(value: &impl Serialize) -> Result<String, BuildError> {
    let bytes = serde_json::to_vec(&("osage-scenario/review/1", ADAPTER, value))
        .map_err(|why| invalid("review", why.to_string()))?;
    use std::fmt::Write;
    let mut key = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        write!(&mut key, "{byte:02x}").expect("writing to a String is infallible");
    }
    Ok(key)
}

pub(super) fn binding(draft: &Draft, program: &super::Program) -> Result<Fingerprint, BuildError> {
    let mut source = std::borrow::Cow::Borrowed(draft);
    if let Some(site) = program.site() {
        // A different drawing of another place cannot change this run.
        source.to_mut().sites = vec![site.clone()];
    }
    if let Some(patch) = program.terrain() {
        source.to_mut().terrain = Some(patch.clone());
    }
    fingerprint(&(ADAPTER, &source)).map_err(|why| invalid("draft", why.to_string()))
}

pub(super) fn bind_sources(input: &Fingerprint, sources: &Sources) -> Result<Fingerprint, BuildError> {
    fingerprint(&(input, sources)).map_err(|why| invalid("selections", why.to_string()))
}

// JSON object keys cannot express all Cause variants. Use ordered pairs.
pub(super) fn serialize_supports<S: Serializer>(
    map: &BTreeMap<Cause, Support>,
    serializer: S,
) -> Result<S::Ok, S::Error> {
    serializer.collect_seq(map.iter())
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Limits {
    pub bytes: usize,
    pub ticks: usize,
}

#[derive(Debug)]
pub enum Error {
    TooLarge,
    TooLong,
    Encoding(serde_json::Error),
    UnsupportedVersion(u32),
    Checksum,
    WrongBuild,
    Invalid(&'static str),
    Diverged(u64),
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge => out.write_str("archive exceeds the byte limit"),
            Self::TooLong => out.write_str("history exceeds the tick limit or package duration"),
            Self::Encoding(error) => write!(out, "invalid archive encoding: {error}"),
            Self::UnsupportedVersion(version) => write!(out, "unknown archive version {version}"),
            Self::Checksum => out.write_str("archive contents changed"),
            Self::WrongBuild => out.write_str("archive requires another approved build"),
            Self::Invalid(reason) => out.write_str(reason),
            Self::Diverged(tick) => write!(out, "replay differs at tick {tick}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<serde_json::Error> for Error {
    fn from(error: serde_json::Error) -> Self {
        Self::Encoding(error)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    tape: Tape,
    checksum: Fingerprint,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Tape {
    version: u32,
    build: Fingerprint,
    id: u64,
    origin: Option<Origin>,
    ticks: u64,
    inputs: Vec<InputAt>,
    receipts: Vec<ChangeAt>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Origin {
    parent: u64,
    after: u64,
    reason: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct InputAt {
    tick: u64,
    frame: Frame,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct ChangeAt {
    tick: u64,
    receipt: Fingerprint,
}

/// Encode exactly the included prefix, retaining the immediate parent
/// if this cut belongs to an alternative history.
pub fn save(run: &Run<Package>) -> Result<Vec<u8>, Error> {
    let ticks = run.state().next_tick();
    let mut inputs = Vec::new();
    let mut receipts = Vec::new();
    let mut last: Option<&Receipt> = None;
    for c in run.commits() {
        let tick = c.stamp.tick;
        if c.input != Frame::default() {
            inputs.push(InputAt { tick, frame: c.input.clone() });
        }
        if last != Some(&c.receipt) {
            receipts.push(ChangeAt { tick, receipt: fingerprint(&c.receipt)? });
            last = Some(&c.receipt);
        }
    }
    let origin = run.branch().map(|b| Origin { parent: b.parent, after: b.after as u64, reason: b.reason.clone() });
    if origin.as_ref().is_some_and(|b| b.after > ticks) {
        return Err(Error::Invalid("cut predates this branch, save it from the parent history"));
    }
    let tape = Tape { version: FORMAT, build: run.model().binding, id: run.id(), origin, ticks, inputs, receipts };
    Ok(serde_json::to_vec(&Envelope { checksum: fingerprint(&tape)?, tape })?)
}

fn ordered(ticks: impl Iterator<Item = u64>, end: u64) -> bool {
    let mut last = None;
    for t in ticks {
        if t >= end || last.is_some_and(|p| t <= p) {
            return false;
        }
        last = Some(t);
    }
    true
}

impl Tape {
    fn validate(&self, package: &Package, limits: Limits) -> Result<(), Error> {
        if self.version != FORMAT {
            return Err(Error::UnsupportedVersion(self.version));
        }
        if self.build != package.binding {
            return Err(Error::WrongBuild);
        }
        if self.ticks > package.duration() || self.ticks > limits.ticks as u64 {
            return Err(Error::TooLong);
        }
        if self
            .origin
            .as_ref()
            .is_some_and(|b| b.after > self.ticks || b.parent == self.id || b.reason.trim().is_empty())
        {
            return Err(Error::Invalid("invalid branch record"));
        }
        if !ordered(self.inputs.iter().map(|i| i.tick), self.ticks)
            || self.inputs.iter().any(|i| i.frame == Frame::default())
        {
            return Err(Error::Invalid("unexpected input group"));
        }
        if !ordered(self.receipts.iter().map(|r| r.tick), self.ticks)
            || (self.ticks > 0 && self.receipts.first().is_none_or(|r| r.tick != 0))
        {
            return Err(Error::Invalid("missing or misplaced receipt"));
        }
        Ok(())
    }
}

/// Replay every admitted group using the supplied package. No operation
/// on failure can mutate a parent, send a message or create a live seat.
pub fn load(package: Package, bytes: &[u8], limits: Limits) -> Result<Run<Package>, Error> {
    if bytes.len() > limits.bytes {
        return Err(Error::TooLarge);
    }
    let Envelope { tape, checksum } = serde_json::from_slice(bytes)?;
    tape.validate(&package, limits)?;
    if checksum != fingerprint(&tape)? {
        return Err(Error::Checksum);
    }
    let mut run = Run::new(tape.origin.as_ref().map_or(tape.id, |b| b.parent), package);
    let mut inputs = tape.inputs.into_iter().peekable();
    let mut receipts = tape.receipts.into_iter().peekable();
    for tick in 0..=tape.ticks {
        if let Some(b) = &tape.origin
            && b.after == tick
        {
            run = run.fork_writer(tape.id, &b.reason).map_err(|_| Error::Invalid("invalid branch record"))?;
        }
        if tick == tape.ticks {
            break;
        }
        let input = inputs.next_if(|i| i.tick == tick).map(|i| i.frame).unwrap_or_default();
        run.advance(input).map_err(|_| Error::Diverged(tick))?;
        let mut tail = run.commits().rev();
        let current = tail.next().unwrap();
        if current.stamp.tick != tick || current.stamp.phase != 0 || current.sequence as u64 != tick + 1 {
            return Err(Error::Diverged(tick));
        }
        let changed = tail.next().is_none_or(|p| p.receipt != current.receipt);
        let expected = receipts.next_if(|r| r.tick == tick);
        match (changed, expected) {
            (false, None) => (),
            (true, Some(check)) if check.receipt == fingerprint(&current.receipt)? => (),
            _ => return Err(Error::Diverged(tick)),
        }
    }
    Ok(run.into_replay())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Adjustment, Change, compile, simulate_until};

    fn altered(change: impl FnOnce(&mut Envelope), recompute: bool) -> Error {
        let model = compile(&Draft::from_json(include_str!("../tests/data/score.json")).unwrap()).unwrap();
        let mut run = Run::new(1, model.clone());
        simulate_until(&mut run, 39).unwrap();
        let input = Frame {
            changes: vec![Change { signal: 3, adjustment: Adjustment::Delay { extra: 10 } }],
            ..Frame::default()
        };
        let mut run = run.fork(2, "later", input).unwrap();
        simulate_until(&mut run, 130).unwrap();
        let mut doc: Envelope = serde_json::from_slice(&save(&run).unwrap()).unwrap();
        change(&mut doc);
        if recompute {
            doc.checksum = fingerprint(&doc.tape).unwrap();
        }
        let bytes = serde_json::to_vec(&doc).unwrap();
        load(model, &bytes, Limits { bytes: bytes.len(), ticks: 130 }).err().expect("invalid history accepted")
    }

    #[test]
    fn fail_at_the_first_incompatible_receipt_even_with_a_new_file_checksum() {
        assert!(matches!(altered(|e| e.tape.receipts[0].receipt[0] ^= 1, true), Error::Diverged(0)));
        assert!(matches!(altered(|e| e.tape.inputs.clear(), true), Error::Diverged(40)));
        assert!(matches!(altered(|e| e.tape.inputs[0].tick = 3, true), Error::Diverged(3)));
        assert!(matches!(altered(|e| e.tape.receipts.truncate(1), true), Error::Diverged(39)));
    }

    #[test]
    fn reject_malformed_versions_and_prefixes() {
        assert!(matches!(altered(|e| e.tape.id += 1, false), Error::Checksum));
        assert!(matches!(altered(|e| e.tape.version += 1, true), Error::UnsupportedVersion(_)));
        assert!(matches!(altered(|e| e.tape.origin.as_mut().unwrap().after = 150, true), Error::Invalid(_)));
        assert!(matches!(altered(|e| e.tape.inputs[0].tick = 130, true), Error::Invalid(_)));
        assert!(matches!(altered(|e| e.tape.receipts.reverse(), true), Error::Invalid(_)));
    }
}
