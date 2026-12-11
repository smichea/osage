// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::{
    collections::{BTreeMap, VecDeque},
    io,
    path::PathBuf,
};

use bevy::prelude::Resource;
use prost::Message;
use serde::{Deserialize, Serialize};

use crate::{
    journal::JournalFile,
    proto::{TagPlayer, TagResult, tag_result::Decision},
};

const RETAINED: usize = 64;

/// One journal belongs to one immutable sporting course and visit manifest.
#[derive(Resource)]
pub struct TagStore {
    file: JournalFile,
    data: Journal,
}

#[derive(Clone, Serialize, Deserialize)]
struct Journal {
    course: String,
    epoch: u64,
    revision: u64,
    players: BTreeMap<String, Player>,
}

#[derive(Clone, Default, Serialize, Deserialize)]
struct Player {
    times_tagged: u64,
    last_tag: u64,
    last_action: u64,
    outcomes: VecDeque<Outcome>,
}

#[derive(Clone, Serialize, Deserialize)]
struct Outcome {
    epoch: u64,
    actor: u64,
    sequence: u64,
    arguments: Vec<u8>,
    result: Vec<u8>,
    rejection: String,
}

pub(super) struct Operation<'a> {
    pub principal: &'a str,
    pub epoch: u64,
    pub actor: u64,
    pub sequence: u64,
    pub arguments: &'a [u8],
}

pub(super) type Answer = Result<Vec<u8>, String>;

impl TagStore {
    pub fn open(path: PathBuf, course: String) -> io::Result<Self> {
        let file = JournalFile::open(path)?;
        let mut data = file.read()?.unwrap_or_else(|| Journal {
            course: course.clone(),
            epoch: 0,
            revision: 0,
            players: BTreeMap::new(),
        });
        if data.course != course {
            return Err(io::Error::other("tag journal belongs to another visit or course"));
        }
        data.epoch = data.epoch.checked_add(1).ok_or_else(|| io::Error::other("tag epoch exhausted"))?;
        file.save(&data)?;
        Ok(Self { file, data })
    }

    pub(super) fn epoch(&self) -> u64 {
        self.data.epoch
    }

    pub(super) fn state(&self, principal: &str) -> TagPlayer {
        let p = self.data.players.get(principal);
        TagPlayer {
            epoch: self.epoch(),
            times_tagged: p.map_or(0, |p| p.times_tagged),
            last_tag_revision: p.map_or(0, |p| p.last_tag),
            last_action_revision: p.map_or(0, |p| p.last_action),
        }
    }

    pub(super) fn previous(&self, op: &Operation) -> Option<Answer> {
        let row = self
            .data
            .players
            .get(op.principal)?
            .outcomes
            .iter()
            .find(|row| (row.epoch, row.actor, row.sequence) == (op.epoch, op.actor, op.sequence))?;
        if row.arguments != op.arguments {
            Some(Err("tag sequence reused with different arguments".into()))
        } else if row.rejection.is_empty() {
            Some(Ok(row.result.clone()))
        } else {
            Some(Err(row.rejection.clone()))
        }
    }

    /// The same atomic replacement records the answer, the sender revision and the recipient score.
    pub(super) fn commit(
        &mut self,
        op: &Operation,
        tick: u64,
        decision: Result<(Decision, u64, Option<&str>), &str>,
    ) -> io::Result<Answer> {
        let mut data = self.data.clone();
        let answer = match decision {
            Ok((decision, target, recipient)) => {
                data.revision =
                    data.revision.checked_add(1).ok_or_else(|| io::Error::other("tag revision exhausted"))?;
                if let Some(recipient) = recipient {
                    let player = data.players.entry(recipient.into()).or_default();
                    player.times_tagged =
                        player.times_tagged.checked_add(1).ok_or_else(|| io::Error::other("tag score exhausted"))?;
                    player.last_tag = data.revision;
                }
                data.players.entry(op.principal.into()).or_default().last_action = data.revision;
                Ok(TagResult { decision: decision.into(), target, revision: data.revision, commit_tick: tick }
                    .encode_to_vec())
            }
            Err(reason) => Err(reason.to_owned()),
        };
        let outcomes = &mut data.players.entry(op.principal.into()).or_default().outcomes;
        outcomes.push_back(Outcome {
            epoch: op.epoch,
            actor: op.actor,
            sequence: op.sequence,
            arguments: op.arguments.to_vec(),
            result: answer.as_ref().ok().cloned().unwrap_or_default(),
            rejection: answer.as_ref().err().cloned().unwrap_or_default(),
        });
        if outcomes.len() > RETAINED {
            outcomes.pop_front();
        }
        self.file.save(&data)?;
        self.data = data;
        Ok(answer)
    }
}
