// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Version each account independently of delivery order.

use crate::{BuildError, Resident, Signal, build::invalid, minds::language::Book};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RevisionBasis {
    /// An authored revision. Equal revisions may disagree.
    #[default]
    Fixed,
    /// The authored revision plus the tick at which the speaker actually sent.
    Dispatch,
}

impl RevisionBasis {
    pub(crate) fn is_fixed(&self) -> bool {
        *self == Self::Fixed
    }
}

impl Signal {
    /// None outside the opportunity or on revision overflow.
    pub fn revision_at(&self, send: u64) -> Option<u64> {
        if send < self.first_dispatch()? || send > self.last_dispatch()? {
            return None;
        }
        match self.revision_basis {
            RevisionBasis::Fixed => Some(self.revision),
            RevisionBasis::Dispatch => self.revision.checked_add(send),
        }
    }
}

// Peers with the same send tick must not take precedence by input order.
// Record only the earliest opportunity for the opening-memory check.
struct Stream {
    base: Option<u64>,
    first: (u64, u64),
}

pub(crate) fn validate(
    signals: &[Signal],
    people: &BTreeMap<u64, Resident>,
    vocabulary: &Book,
) -> Result<(), BuildError> {
    if signals.iter().all(|s| s.revision_basis.is_fixed()) {
        return Ok(());
    }
    let mut streams = BTreeMap::new();
    for signal in signals {
        let base = (signal.revision_basis == RevisionBasis::Dispatch).then_some(signal.revision);
        if signal.last_dispatch().and_then(|tick| signal.revision_at(tick)).is_none() {
            return Err(invalid(
                format!("signals[{}].revision", signal.id),
                "revision overflows in the dispatch window",
            ));
        }
        let mut register = |topic| {
            let at = (signal.first_dispatch().expect("checked opportunity"), signal.id);
            let key = (signal.source, signal.recipient, topic);
            let stream = streams.entry(key).or_insert(Stream { base, first: at });
            if stream.base != base {
                return Err(invalid(
                    format!("signals[{}].revision_basis", signal.id),
                    format!(
                        "use one revision basis and dispatch base for {} → {} on listener topic {topic}",
                        signal.source, signal.recipient
                    ),
                ));
            }
            stream.first = stream.first.min(at);
            Ok(())
        };
        if let Some(language) = signal.language {
            let learned = people[&signal.recipient].mind.learning_rule(language).map(|p| p.topic);
            for topic in vocabulary.possible_topics(signal.source, signal.recipient, signal.topic, language, learned) {
                register(topic)?;
            }
        } else {
            register(signal.topic)?;
        }
    }
    for ((source, recipient, topic), Stream { base, first: (tick, id) }) in streams {
        let Some(base) = base else { continue };
        if let Some(prior) = people[&recipient].mind.latest_revision(source, topic, 0)
            && base + tick <= prior
        {
            return Err(invalid(
                format!("signals[{id}].revision"),
                format!(
                    "the earliest dispatch revision must exceed opening revision {prior} on listener topic {topic}"
                ),
            ));
        }
    }
    Ok(())
}
