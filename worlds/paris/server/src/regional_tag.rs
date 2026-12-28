// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use std::path::{Path, PathBuf};

use anyhow::{Result, ensure};
use osage_world_paris::{
    tag::{TagCourse, TagStore},
    tag_geometry::RegionalTagHistory,
};
use sha2::{Digest, Sha256};

pub(super) struct RegionalTag {
    history: PathBuf,
    region: String,
    peer: String,
    gate_region: String,
    ledger: PathBuf,
    clock: PathBuf,
}

impl RegionalTag {
    pub fn configured(
        history: Option<PathBuf>,
        region: Option<String>,
        peer: Option<String>,
        gate_region: Option<String>,
        ledger: Option<&Path>,
        clock: Option<&Path>,
    ) -> Result<Option<Self>> {
        match (history, region, peer, gate_region) {
            (None, None, None, None) => Ok(None),
            (Some(history), Some(region), Some(peer), Some(gate_region)) => {
                ensure!(region != peer, "regional tag needs two different region names");
                ensure!(
                    gate_region == region || gate_region == peer,
                    "tag gate region must be one of the participating regions"
                );
                let (Some(ledger), Some(clock)) = (ledger, clock) else {
                    anyhow::bail!("regional tag needs --entity-id-ledger and --region-tick-file");
                };
                Ok(Some(Self { history, region, peer, gate_region, ledger: ledger.into(), clock: clock.into() }))
            }
            _ => anyhow::bail!(
                "regional tag requires --visit-tag-history, --visit-tag-region, --visit-tag-peer and --visit-tag-gate-region together"
            ),
        }
    }

    pub fn region(&self) -> &str {
        &self.region
    }

    pub fn open(self, score: PathBuf, binding: &str, course: &mut TagCourse) -> Result<(TagStore, RegionalTagHistory)> {
        ensure!(score != self.history, "tag score and history need separate journal files");
        let binding = format!("{binding}/gates:{}", self.gate_region);
        let history = RegionalTagHistory::open(
            self.history.clone(),
            self.region.clone(),
            self.peer.clone(),
            Sha256::digest(binding.as_bytes()).into(),
            self.ledger.clone(),
            self.clock.clone(),
            score.clone(),
        )?;
        let store = TagStore::open_regional(
            score,
            binding,
            self.region.clone(),
            self.peer,
            self.ledger,
            self.clock,
            self.history,
        )?;
        if self.region != self.gate_region {
            course.gates.clear();
        }
        Ok((store, history))
    }
}

/// A scoring hit advances the shooter's action revision and the target's hit revision.
pub(super) const SCORE_PAIR: osage_server::IndependentPairing = osage_server::IndependentPairing {
    component: "paris.tag_player/1",
    identify: |bytes| {
        use osage_server::PublicationPart;
        use prost::Message as _;
        let score = osage_world_paris::proto::TagPlayer::decode(bytes).ok()?;
        let action = score.last_action_revision;
        let hit = score.last_tag_revision;
        match action.cmp(&hit) {
            std::cmp::Ordering::Greater => Some(PublicationPart::First { epoch: score.epoch, revision: action }),
            std::cmp::Ordering::Less => Some(PublicationPart::Second { epoch: score.epoch, revision: hit }),
            std::cmp::Ordering::Equal => None,
        }
    },
};

#[cfg(test)]
mod tests {
    use super::*;
    use osage_world_paris::tag::Gate;

    #[test]
    fn both_regions_must_share_one_score_and_one_gate_authority() {
        let d = tempfile::tempdir().unwrap();
        let file = |name: &str| d.path().join(name);
        std::fs::write(file("clock"), "100").unwrap();
        osage_server::entity_ids::initialize(&file("ids"), "osage-paris", 1000, 32.try_into().unwrap()).unwrap();
        let course = TagCourse {
            manifest_sha256: "same".into(),
            gates: vec![Gate { centre: [0., 1., 1.], half_extents: [1.; 3], travel: [0.; 3], period_ticks: 0 }],
        };
        let region = |name: &str, gate: &str| RegionalTag {
            history: file("frames"),
            region: name.into(),
            peer: if name == "A" { "B".into() } else { "A".into() },
            gate_region: gate.into(),
            ledger: file("ids"),
            clock: file("clock"),
        };
        let mut course_a = course.clone();
        let _a = region("A", "B").open(file("score"), "scene/course", &mut course_a).unwrap();
        assert!(course_a.gates.is_empty());
        assert!(region("B", "A").open(file("score"), "scene/course", &mut course.clone()).is_err());
        let separate = file("different-score");
        assert!(region("B", "B").open(separate.clone(), "scene/course", &mut course.clone()).is_err());
        assert!(!separate.exists());
        let mut course_b = course;
        let _b = region("B", "B").open(file("score"), "scene/course", &mut course_b).unwrap();
        assert_eq!(course_b.gates.len(), 1);
    }
}
