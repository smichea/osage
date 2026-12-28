// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Pinned offsets for an exact local Gregorian day. No ambient zone,
//! leap seconds, floating point or conversion of historical calendars.

use super::{Calendar, Date};
use serde::{Deserialize, Serialize};
use std::fmt;

const DAY: i32 = 86_400;

#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Time {
    pub hour: u8,
    pub minute: u8,
    pub second: u8,
}

impl fmt::Display for Time {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(out, "{:02}:{:02}:{:02}", self.hour, self.minute, self.second)
    }
}

impl Time {
    fn seconds(self) -> Result<i32, Error> {
        if self.hour >= 24 || self.minute >= 60 || self.second >= 60 {
            return Err(Error::InvalidTime);
        }
        Ok(i32::from(self.hour) * 3600 + i32::from(self.minute) * 60 + i32::from(self.second))
    }

    fn from_seconds(seconds: i32) -> Self {
        debug_assert!((0..DAY).contains(&seconds));
        Self { hour: (seconds / 3600) as u8, minute: ((seconds / 60) % 60) as u8, second: (seconds % 60) as u8 }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Utc {
    pub date: Date,
    pub time: Time,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub at: Utc,
    /// New offset east of UTC, inclusive from `at`.
    pub offset_seconds: i32,
}

/// Complete offset excerpt for the UTC day before `date`, that UTC
/// day itself and the following UTC day. The author pins the edition.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Rules {
    pub zone: String,
    pub edition: String,
    pub date: Date,
    pub initial_offset_seconds: i32,
    pub changes: Vec<Change>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Moment {
    /// The date is the local date of the excerpt.
    Local {
        time: Time,
        offset_seconds: Option<i32>,
    },
    Utc {
        date: Date,
        time: Time,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Instant {
    pub utc: Utc,
    pub local: Time,
    pub offset_seconds: i32,
}

impl fmt::Display for Instant {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        let d = self.utc.date;
        write!(
            out,
            "{} ({:+} s) · {:04}-{:02}-{:02} {} UTC",
            self.local, self.offset_seconds, d.year, d.month, d.day, self.utc.time
        )
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Error {
    InvalidDate,
    InvalidTime,
    Unidentified,
    InvalidChange,
    InvalidOffset,
    OtherDay,
    Gap,
    Overlap { offsets: Vec<i32> },
    OffsetMismatch,
    BeforeStart,
    InvalidDuration,
}

impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(match self {
            Self::InvalidDate => "require a valid Gregorian date with representable neighbours",
            Self::InvalidTime => "require a time between 00:00:00 and 23:59:59",
            Self::Unidentified => "name the zone and rule edition",
            Self::InvalidChange => "supply actual offset changes in increasing UTC order inside the excerpt",
            Self::InvalidOffset => "offset must be strictly within one day",
            Self::OtherDay => "instant outside the selected local day",
            Self::Gap => "nonexistent local time",
            Self::Overlap { offsets } => {
                return write!(out, "ambiguous local time, choose an offset in seconds from {offsets:?}");
            }
            Self::OffsetMismatch => "offset does not apply at this local time",
            Self::BeforeStart => "instant before the clock origin",
            Self::InvalidDuration => "require a positive frequency and duration within the local day",
        })
    }
}
impl std::error::Error for Error {}

// UTC seconds relative to midnight UTC on the selected calendar date.
// From -86400 inclusive to 172800 exclusive, even across a local fold.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Segment {
    start: i32,
    end: i32,
    offset: i32,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Day {
    zone: String,
    edition: String,
    dates: [Date; 3],
    segments: Vec<Segment>,
}

fn neighbours(date: Date) -> Result<[Date; 3], Error> {
    let c = Calendar::Gregorian;
    if !date.is_valid(c) {
        return Err(Error::InvalidDate);
    }
    let prev = date.predecessor(c).ok_or(Error::InvalidDate)?;
    let next = date.successor(c).ok_or(Error::InvalidDate)?;
    Ok([prev, date, next])
}

fn validate_offset(offset: i32) -> Result<i32, Error> {
    if (-DAY + 1..DAY).contains(&offset) { Ok(offset) } else { Err(Error::InvalidOffset) }
}

impl Day {
    pub fn new(rules: &Rules) -> Result<Self, Error> {
        if rules.zone.trim().is_empty() || rules.edition.trim().is_empty() {
            return Err(Error::Unidentified);
        }
        let mut day = Self {
            zone: rules.zone.clone(),
            edition: rules.edition.clone(),
            dates: neighbours(rules.date)?,
            segments: vec![],
        };
        let mut start = -DAY;
        let mut offset = validate_offset(rules.initial_offset_seconds)?;
        for change in &rules.changes {
            let end = day.utc_second(change.at).map_err(|_| Error::InvalidChange)?;
            if end <= start || offset == change.offset_seconds {
                return Err(Error::InvalidChange);
            }
            day.segments.push(Segment { start, end, offset });
            start = end;
            offset = validate_offset(change.offset_seconds)?;
        }
        day.segments.push(Segment { start, end: 2 * DAY, offset });
        Ok(day)
    }

    pub fn date(&self) -> Date {
        self.dates[1]
    }
    pub fn zone(&self) -> &str {
        &self.zone
    }
    pub fn edition(&self) -> &str {
        &self.edition
    }

    fn utc_second(&self, utc: Utc) -> Result<i32, Error> {
        let index = self.dates.iter().position(|&d| d == utc.date).ok_or(Error::OtherDay)?;
        Ok((index as i32 - 1) * DAY + utc.time.seconds()?)
    }

    fn instant(&self, utc: i32) -> Result<Instant, Error> {
        let index = self.segments.partition_point(|s| s.end <= utc);
        let s = self.segments.get(index).filter(|s| s.start <= utc).ok_or(Error::OtherDay)?;
        let local = utc + s.offset;
        if !(0..DAY).contains(&local) {
            return Err(Error::OtherDay);
        }
        Ok(Instant {
            utc: Utc {
                date: self.dates[(utc.div_euclid(DAY) + 1) as usize],
                time: Time::from_seconds(utc.rem_euclid(DAY)),
            },
            local: Time::from_seconds(local),
            offset_seconds: s.offset,
        })
    }

    fn second(&self, when: Moment) -> Result<i32, Error> {
        match when {
            Moment::Utc { date, time } => {
                let utc = self.utc_second(Utc { date, time })?;
                self.instant(utc)?;
                Ok(utc)
            }
            Moment::Local { time, offset_seconds } => {
                let local = time.seconds()?;
                if let Some(offset) = offset_seconds {
                    validate_offset(offset)?;
                }
                let mut offsets = Vec::new();
                for s in &self.segments {
                    if (s.start..s.end).contains(&(local - s.offset)) {
                        if offset_seconds == Some(s.offset) {
                            return Ok(local - s.offset);
                        }
                        offsets.push(s.offset);
                    }
                }
                match offsets.len() {
                    0 => Err(Error::Gap),
                    _ if offset_seconds.is_some() => Err(Error::OffsetMismatch),
                    1 => Ok(local - offsets[0]),
                    _ => Err(Error::Overlap { offsets }),
                }
            }
        }
    }

    pub fn resolve(&self, when: Moment) -> Result<Instant, Error> {
        self.instant(self.second(when)?)
    }
}

/// Exact phase of an elapsed tick inside its labelled second.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct Label {
    pub instant: Instant,
    pub sub_tick: u32,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Clock {
    day: Day,
    origin: i32,
    hz: u32,
    duration: u64,
}

impl Clock {
    /// Every occupied tick must stay in the selected dated slice.
    pub fn new(day: Day, at: Moment, hz: u32, duration: u64) -> Result<Self, Error> {
        if hz == 0 || duration == 0 {
            return Err(Error::InvalidDuration);
        }
        let origin = day.second(at)?;
        let delta = i32::try_from((duration - 1) / u64::from(hz)).map_err(|_| Error::InvalidDuration)?;
        let last = origin.checked_add(delta).filter(|&t| t < 2 * DAY).ok_or(Error::InvalidDuration)?;
        for s in &day.segments {
            let from = origin.max(s.start);
            let to = last.min(s.end - 1);
            if from <= to && (from + s.offset < 0 || to + s.offset >= DAY) {
                return Err(Error::InvalidDuration);
            }
        }
        Ok(Self { day, origin, hz, duration })
    }

    pub fn day(&self) -> &Day {
        &self.day
    }
    pub fn ticks_per_second(&self) -> u32 {
        self.hz
    }
    pub fn duration(&self) -> u64 {
        self.duration
    }
    pub fn at(&self, tick: u64) -> Option<Label> {
        if tick >= self.duration {
            return None;
        }
        let hz = u64::from(self.hz);
        let utc = self.origin + (tick / hz) as i32;
        Some(Label { instant: self.day.instant(utc).ok()?, sub_tick: (tick % hz) as u32 })
    }

    /// The first elapsed tick of the requested second, possibly beyond
    /// the mission's end. Callers apply their own deadline semantics.
    pub fn tick_of(&self, when: Moment) -> Result<u64, Error> {
        u64::try_from(self.tick_offset(when)?).map_err(|_| Error::BeforeStart)
    }

    /// Signed offset of the first tick of this second. A valid interval
    /// on the same local day can start before the mission begins.
    pub fn tick_offset(&self, when: Moment) -> Result<i64, Error> {
        let second = self.day.second(when)?;
        // Three UTC days at u32::MAX ticks per second fit even in i64.
        Ok(i64::from(second - self.origin) * i64::from(self.hz))
    }
}
