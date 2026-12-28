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

/// Test-only absolute floor before Receive. All three processes use the same
/// coordinator stamp. A late update never sleeps another full interval.
#[cfg(feature = "tag-admission-trial")]
pub(super) fn install_trial(app: &mut bevy::prelude::App) {
    use bevy::prelude::{PreUpdate, Res};
    use osage_world_module_api::Tick;
    use std::{fs, path::PathBuf, time::Duration};

    let Some(dir) = std::env::var_os("OSAGE_TAG_PACE_DIR").map(PathBuf::from) else { return };
    app.add_systems(PreUpdate, move |previous: Res<Tick>| {
        let tick = previous.0 + 1;
        let path = dir.join(format!("release-{tick}"));
        let text = match fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return,
            Err(error) => panic!("read trial deadline: {error}"),
        };
        let target_us: u64 = text.parse().expect("trial deadline in Unix microseconds");
        let before_us = now();
        let wait = target_us.saturating_sub(before_us);
        assert!(wait <= 7000);
        if wait > 0 {
            std::thread::sleep(Duration::from_micros(wait));
        }
        let after_us = now();
        tracing::trace!(target:"osage_tag_pace", stage="wait", tick, target_us, before_us, after_us);
    });
}
