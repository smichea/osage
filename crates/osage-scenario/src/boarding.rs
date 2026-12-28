// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Optional distance requirement for an existing directed crossing.
//! All positions, evidence and range judgments stay with the author.

use crate::{
    BuildError, Draft,
    build::invalid,
    geography::site_point,
    history::place::Site,
    spatial::{Construction, Opening, Space, frames::Frames},
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Clone, Debug, Eq, PartialEq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Boarding {
    pub link: u64,
    pub max_gap_cm: u64,
    pub max_tests: u64,
    pub evidence: Vec<u64>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BoardingCheck {
    pub rule: Boarding,
    pub uncertainty_cm: [u64; 2],
    /// No radius can guarantee contact when the uncertainty alone
    /// exceeds the permitted gap.
    pub radius_cm: Option<u64>,
    pub examined: u64,
    pub contacts: usize,
}

impl BoardingCheck {
    pub fn report(&self, space: &Space) -> String {
        let rule = &self.rule;
        let mut line = format!(
            "Boarding · link {} · gap ≤ {} cm · endpoint errors {:?} cm · {} contact intervals · {} tests",
            rule.link, rule.max_gap_cm, self.uncertainty_cm, self.contacts, self.examined,
        );
        if self.radius_cm.is_none() {
            line.push_str(" · insufficient precision");
        }
        if let Some(link) = space.links().get(&rule.link) {
            use std::fmt::Write;
            write!(&mut line, " · assertions {:?} · occupation", link.evidence).unwrap();
            let spans = link.openings.as_deref().unwrap_or_default();
            if spans.is_empty() {
                line.push_str(" closed");
            }
            for span in spans {
                write!(&mut line, " [{}, {})", span.opens, span.closes).unwrap();
            }
        }
        line
    }
}

impl Draft {
    pub(super) fn restrict_boarding(
        &self,
        site: Option<&Site>,
        frames: &Frames,
        construction: &mut Construction<'_>,
        require: &mut impl FnMut(String, &[u64]) -> Result<(), BuildError>,
    ) -> Result<BTreeMap<u64, BoardingCheck>, BuildError> {
        let mut checks = BTreeMap::new();
        for rule in &self.boarding {
            let path = format!("boarding[{}]", rule.link);
            if checks.contains_key(&rule.link) {
                return Err(invalid(path, "duplicate boarding rule"));
            }
            require(path.clone(), &rule.evidence)?;
            let space = construction.topology();
            let link =
                space.links().get(&rule.link).ok_or_else(|| invalid(&path, "expected an active directed link"))?;
            if link.from == link.to || rule.max_tests == 0 {
                return Err(invalid(&path, "use two distinct anchors and a positive test limit"));
            }
            let mut support = rule.evidence.clone();
            let uncertainty_cm = [link.from, link.to].map(|id| {
                support.extend_from_slice(&space.anchors()[&id].evidence);
                if let Some(track) = frames.track_for(id) {
                    support.extend_from_slice(&track.evidence);
                }
                if let Some(site) = site
                    && let Some(point) = site_point(site, id)
                {
                    support.extend(site.binding_evidence());
                    point.uncertainty_cm
                } else {
                    0
                }
            });
            let radius_cm =
                rule.max_gap_cm.checked_sub(uncertainty_cm[0]).and_then(|r| r.checked_sub(uncertainty_cm[1]));
            let contact = match radius_cm {
                Some(r) => frames
                    .contact(link.from, link.to, r, rule.max_tests)
                    .map_err(|why| invalid(&path, why.to_string()))?,
                None => Default::default(),
            };
            // A transfer must be possible on the arrival sample too.
            // A one-tick encounter admits no positive-duration crossing.
            let windows: Vec<_> = contact
                .intervals
                .iter()
                .filter_map(|s| {
                    let closes = s.closes - 1;
                    (s.opens < closes).then_some(Opening { opens: s.opens, closes })
                })
                .collect();
            construction.restrict(rule.link, &windows, &support).map_err(|why| invalid(&path, why.to_string()))?;
            checks.insert(
                rule.link,
                BoardingCheck {
                    rule: rule.clone(),
                    uncertainty_cm,
                    radius_cm,
                    examined: contact.examined,
                    contacts: contact.intervals.len(),
                },
            );
        }
        Ok(checks)
    }
}
