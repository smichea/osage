// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
use crate::proto::TagPlayer;
use prost::Message;
use sha2::{Digest, Sha256};
use std::time::{SystemTime, UNIX_EPOCH};

pub(crate) fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).expect("host clock after Unix epoch").as_micros() as u64
}

pub(crate) fn start() -> Option<u64> {
    tracing::enabled!(target:"osage_score_component", tracing::Level::TRACE).then(now)
}

pub(crate) fn component(entity: u64, tick: u64, score: &TagPlayer, role: &str, before_us: u64) {
    let after_us = now();
    let digest: String = Sha256::digest(score.encode_to_vec()).iter().map(|b| format!("{b:02x}")).collect();
    tracing::trace!(target:"osage_score_component",tick,entity,role,%digest,before_us,after_us,epoch=score.epoch,
         action=score.last_action_revision, received=score.last_tag_revision);
}
