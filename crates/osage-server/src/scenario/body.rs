// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Optional, per-audience walking positions on the regional clock.
use super::ScenarioHost;
use osage_scenario::{BodySample, body_sample};
use std::sync::Arc;

struct Interval {
    region: u64,
    cut: usize,
    /// The active crossing must be authorized again on each read.
    crossing: Option<u64>,
    from: BodySample,
    to: BodySample,
}

/// Private to a single host, actor and continuous visibility grant.
/// The world chooses the audience and must remove the visual replica
/// and drop this track when that grant ends.
pub struct BodyTrack {
    origin: Arc<()>,
    actor: u64,
    origin_cm: [i64; 3],
    last: Option<Interval>,
}

impl ScenarioHost {
    /// Start a fresh presentation history for an independently authorized
    /// actor. This does not publish an entity or enroll a controller.
    /// Set the local visual origin in the selected frame's axes.
    pub fn body_track(&self, actor: u64, origin_cm: [i64; 3]) -> BodyTrack {
        BodyTrack { origin: self.body_origin.clone(), actor, origin_cm, last: None }
    }
}

impl BodyTrack {
    /// Call after each host step. Return only the visible position in
    /// metres relative to the visual origin. Withhold it on None. A slower
    /// scenario costs one tick of presentation delay. Use
    /// [osage_scenario::body_position] to read the current point directly.
    ///
    /// Approve the generated course for a door link or a straight
    /// segment for a manual crossing. Sample every step to preserve turns.
    /// No visual sample can make the actor available for an interaction.
    pub fn sample(&mut self, host: &ScenarioHost, visible: impl FnOnce(u64) -> bool) -> Option<[f64; 3]> {
        self.project::<true>(host, visible)
    }

    // The test control recomputes each endpoint on the very same host.
    pub(super) fn project<const REUSE: bool>(
        &mut self,
        host: &ScenarioHost,
        visible: impl FnOnce(u64) -> bool,
    ) -> Option<[f64; 3]> {
        // Forget on every failed read, even a revocation between commits.
        let last = self.last.take();
        if !Arc::ptr_eq(&self.origin, &host.body_origin) {
            return None;
        }
        let region = host.previous?;
        let cut = host.run.cut();
        // This host only appends commits. The phase can change without
        // changing either endpoint. A missed regional step still resets
        // the interpolation below, even when the point is unchanged.
        let (to, crossing) = if let Some(prev) = last.as_ref().filter(|prev| REUSE && prev.cut == cut) {
            if let Some(id) = prev.crossing
                && !visible(id)
            {
                return None;
            }
            (prev.to, prev.crossing)
        } else {
            let mut crossing = None;
            let to = body_sample(host.run(), self.actor, |id| {
                crossing = Some(id);
                visible(id)
            })?;
            (to, crossing)
        };
        let local = u64::from(host.run.model().ticks_per_second());
        let from = match last {
            _ if local == host.region_hz => to,
            Some(prev) if region - prev.region <= 1 && prev.cut == cut => prev.from,
            Some(prev) if region - prev.region == 1 && prev.cut + 1 == cut => prev.to,
            _ => to,
        };
        self.last = Some(Interval { region, cut, crossing, from, to });
        // A centimetre is a large fraction of one regional step. Keep
        // both the origin shift and the numerator exact until conversion.
        // Each difference fits in 65 signed bits and the weights sum
        // to at most the region rate (u32::MAX).
        let (remaining, elapsed) = if host.run.model().program().standing().separates_travellers() {
            // The sweep certifies a common phase. Map both ends of
            // every local tick to their nearest regional samples,
            // then move all bodies uniformly between those samples.
            // Each regional step is 'local' phase units. Ties go to
            // the earlier sample at either end of the interval.
            ((host.region_hz - host.phase + (local - 1) / 2) / local, (host.phase + local / 2) / local)
        } else {
            let phase = if from.waypoint && 2 * host.phase < local {
                0
            } else if to.waypoint && 2 * (host.region_hz - host.phase) <= local {
                host.region_hz
            } else {
                host.phase
            };
            (host.region_hz - phase, phase)
        };
        let a = i128::from(remaining);
        let b = i128::from(elapsed);
        Some(std::array::from_fn(|i| {
            let origin = i128::from(self.origin_cm[i]);
            let n = (i128::from(from.position_cm[i]) - origin) * a + (i128::from(to.position_cm[i]) - origin) * b;
            n as f64 / (100 * (remaining + elapsed)) as f64
        }))
    }
}
