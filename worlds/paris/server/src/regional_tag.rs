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
