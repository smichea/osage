// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Checked identities and authoritative step comparisons for native replays.
//!
//! Producers supply independently verified evidence and canonical digests.
//! This module compares pure values. It performs no hashing, asset loading,
//! simulation, rendering or device observation.

/// Maximum number of authoritative steps in one comparison window.
pub const MAX_STEPS: usize = 262_144;

/// Maximum number of correlated frame observations in one window.
pub const MAX_FRAMES: usize = 1_048_576;

/// Maximum number of distinct assets in one manifest.
pub const MAX_ASSETS: usize = 65_536;

/// Evidence rejected before a comparison can be made.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EvidenceError {
    Missing,
    Unverified,
    PinMismatch,
    EmptyManifest,
    AssetCoverage,
    InvalidWindow,
    StepOrder,
    InputOrder,
    InputSchedule,
    WrongObject,
    MissingReturnView,
    InvalidFrameCount,
    FrameOrder,
    FrameCorrelation,
    PresentationOrder,
}

/// A fixed-width value checked against an independently supplied pin.
///
/// Verification establishes equality of supplied values only. The producer
/// must establish that the observation was obtained from the actual source.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Verified<const N: usize>([u8; N]);

impl<const N: usize> Verified<N> {
    /// An absent observation represents unavailable or unverified evidence.
    /// All-zero values are reserved for missing evidence.
    pub fn check(pin: [u8; N], observed: Option<[u8; N]>) -> Result<Self, EvidenceError> {
        if pin.iter().all(|&byte| byte == 0) {
            return Err(EvidenceError::Missing);
        }
        let value = observed.ok_or(EvidenceError::Unverified)?;
        if value.iter().all(|&byte| byte == 0) {
            return Err(EvidenceError::Missing);
        }
        if value != pin {
            return Err(EvidenceError::PinMismatch);
        }
        Ok(Self(value))
    }

    pub fn bytes(&self) -> &[u8; N] {
        &self.0
    }
}

/// Canonical 256-bit evidence digest.
pub type Digest = Verified<32>;

/// Full 160-bit source revision at the pinned repository boundary.
pub type Revision = Verified<20>;

/// A manifest whose complete set of required assets has been verified.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AssetManifest {
    digest: Digest,
    entries: u32,
}

impl AssetManifest {
    /// `required` lists each distinct asset digest once, in ascending byte
    /// order. `verified` must match it exactly. The producer must derive
    /// `required` from the manifest named by `digest`.
    pub fn new(digest: Digest, required: &[Digest], verified: &[Digest]) -> Result<Self, EvidenceError> {
        if required.is_empty() {
            return Err(EvidenceError::EmptyManifest);
        }
        if required.len() > MAX_ASSETS || required.windows(2).any(|p| p[0].0 >= p[1].0) {
            return Err(EvidenceError::AssetCoverage);
        }
        if verified != required {
            return Err(EvidenceError::Unverified);
        }
        Ok(Self { digest, entries: required.len() as u32 })
    }

    pub fn digest(&self) -> Digest {
        self.digest
    }

    pub fn entries(&self) -> u32 {
        self.entries
    }
}

/// Simulation and view evidence that must agree in every comparison.
///
/// `inputs` covers ordered controls, outside decisions and their cutoffs.
/// `camera` covers the complete camera schedule. `rendering` covers shared
/// rendering settings, excluding the explicitly separate device profile.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Workload {
    pub revision: Revision,
    pub assets: AssetManifest,
    pub initial_state: Digest,
    pub execution_profile: Digest,
    pub inputs: Digest,
    pub camera: Digest,
    pub rendering: Digest,
    pub changed_object: Digest,
    pub return_view: Digest,
}

/// A device presentation configuration and its pinned executable.
/// Device configuration may include tier, resolution and local effects.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PresentationProfile {
    pub device: Digest,
    pub executable: Digest,
}

/// The complete immutable identity attached to a run.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RunIdentity {
    pub workload: Workload,
    pub presentation: PresentationProfile,
}

/// Ordered authoritative evidence at one committed step.
///
/// Positions cover all participating actors in canonical order. Contacts
/// include the canonical encoding of an empty contact set when appropriate.
/// The object state identifies its committed value at this particular step.
/// Input cutoffs are cumulative ordered cause ordinals, including no-ops.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StepOutcome {
    pub step: u64,
    pub input_cutoff: u64,
    pub positions: Digest,
    pub contacts: Digest,
    pub object: Digest,
    pub object_state: Digest,
    pub authoritative_state: Digest,
}

/// The expected inclusive step window and paired return observation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Window {
    pub first: u64,
    pub last: u64,
    pub return_step: u64,
}

/// What a run must reproduce. Pin it from the workload definition before
/// the run, never from the receipt under test.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Plan<'a> {
    pub identity: RunIdentity,
    pub window: Window,
    /// Expected input cutoff for each step of the window, in order.
    pub cutoffs: &'a [u64],
}

/// A return-view observation linked to an authoritative step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ReturnObservation {
    pub step: u64,
    pub view: Digest,
    pub object_state: Digest,
}

/// A validated, borrowed run. Construction never copies the step trace.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Run<'a> {
    identity: RunIdentity,
    window: Window,
    steps: &'a [StepOutcome],
    returned: ReturnObservation,
}

impl<'a> Run<'a> {
    /// Validate a receipt against its pinned plan.
    pub fn new(
        plan: &Plan<'_>,
        observed: RunIdentity,
        steps: &'a [StepOutcome],
        returned: Option<ReturnObservation>,
    ) -> Result<Self, EvidenceError> {
        if plan.identity != observed {
            return Err(EvidenceError::PinMismatch);
        }
        let window = plan.window;
        if steps.is_empty()
            || steps.len() > MAX_STEPS
            || plan.cutoffs.len() != steps.len()
            || window.last.checked_sub(window.first) != Some((steps.len() - 1) as u64)
            || !(window.first..=window.last).contains(&window.return_step)
        {
            return Err(EvidenceError::InvalidWindow);
        }

        let mut cutoff = 0;
        for (index, (outcome, &expected)) in steps.iter().zip(plan.cutoffs).enumerate() {
            if window.first.checked_add(index as u64) != Some(outcome.step) {
                return Err(EvidenceError::StepOrder);
            }
            if outcome.input_cutoff < cutoff {
                return Err(EvidenceError::InputOrder);
            }
            if outcome.input_cutoff != expected {
                return Err(EvidenceError::InputSchedule);
            }
            if outcome.object != observed.workload.changed_object {
                return Err(EvidenceError::WrongObject);
            }
            cutoff = outcome.input_cutoff;
        }

        let returned = returned.ok_or(EvidenceError::MissingReturnView)?;
        let index = (window.return_step - window.first) as usize;
        if returned.step != window.return_step
            || returned.view != observed.workload.return_view
            || returned.object_state != steps[index].object_state
        {
            return Err(EvidenceError::MissingReturnView);
        }

        Ok(Self { identity: observed, window, steps, returned })
    }

    pub fn identity(&self) -> RunIdentity {
        self.identity
    }

    pub fn window(&self) -> Window {
        self.window
    }

    pub fn steps(&self) -> &'a [StepOutcome] {
        self.steps
    }

    pub fn returned(&self) -> ReturnObservation {
        self.returned
    }

    /// Compare every committed outcome. Report the first divergent step.
    pub fn compare(&self, other: &Run<'_>, mode: Comparison) -> Result<(), Difference> {
        if self.identity.workload != other.identity.workload {
            return Err(Difference::Workload);
        }
        match mode {
            Comparison::Exact => {
                if self.identity.presentation != other.identity.presentation {
                    return Err(Difference::Presentation);
                }
            }
            Comparison::CrossTier { reference, candidate } => {
                if self.identity.presentation != reference || other.identity.presentation != candidate {
                    return Err(Difference::Presentation);
                }
            }
        }
        if self.window != other.window {
            return Err(Difference::Window);
        }
        for (a, b) in self.steps.iter().zip(other.steps) {
            let field = if a.input_cutoff != b.input_cutoff {
                OutcomeField::InputCutoff
            } else if a.positions != b.positions {
                OutcomeField::Positions
            } else if a.contacts != b.contacts {
                OutcomeField::Contacts
            } else if a.object_state != b.object_state {
                OutcomeField::ObjectState
            } else if a.authoritative_state != b.authoritative_state {
                OutcomeField::AuthoritativeState
            } else {
                continue;
            };
            return Err(Difference::Step { step: a.step, field });
        }
        if self.returned != other.returned {
            return Err(Difference::ReturnView);
        }
        Ok(())
    }

    /// Check frame correlations only. Success does not show that any frame
    /// was presented: an all-unknown sequence passes. Times use one
    /// monotonic producer clock in nanoseconds.
    pub fn check_frames(&self, frames: &[Frame]) -> Result<(), EvidenceError> {
        if frames.is_empty() || frames.len() > MAX_FRAMES {
            return Err(EvidenceError::InvalidFrameCount);
        }
        let mut previous: Option<&Frame> = None;
        let mut last_present = None;
        for frame in frames {
            if let Some(prev) = previous
                && (frame.id <= prev.id || frame.step < prev.step || frame.submitted_ns < prev.submitted_ns)
            {
                return Err(EvidenceError::FrameOrder);
            }
            if !(self.window.first..=self.window.last).contains(&frame.step) {
                return Err(EvidenceError::FrameCorrelation);
            }
            let index = (frame.step - self.window.first) as usize;
            if frame.input_cutoff != self.steps[index].input_cutoff {
                return Err(EvidenceError::FrameCorrelation);
            }
            if let Presentation::Presented { at_ns } = frame.presentation {
                if at_ns < frame.submitted_ns || last_present.is_some_and(|t| at_ns < t) {
                    return Err(EvidenceError::PresentationOrder);
                }
                last_present = Some(at_ns);
            }
            previous = Some(frame);
        }
        Ok(())
    }
}

/// Cross-tier comparisons require the ordered pair of approved profiles.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Comparison {
    Exact,
    CrossTier { reference: PresentationProfile, candidate: PresentationProfile },
}

/// The first authoritative field that differs within a step.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OutcomeField {
    InputCutoff,
    Positions,
    Contacts,
    ObjectState,
    AuthoritativeState,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Difference {
    Workload,
    Presentation,
    Window,
    Step { step: u64, field: OutcomeField },
    ReturnView,
}

/// Missing presentation telemetry is distinct from a confirmed dropped frame.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Presentation {
    Presented { at_ns: u64 },
    Dropped,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Frame {
    pub id: u64,
    pub step: u64,
    pub input_cutoff: u64,
    pub submitted_ns: u64,
    pub presentation: Presentation,
}

#[cfg(test)]
mod tests {
    use super::*;

    const CUTOFFS: [u64; 3] = [4, 5, 6];

    fn digest(n: u8) -> Digest {
        Digest::check([n; 32], Some([n; 32])).unwrap()
    }

    fn assets(manifest: Digest, count: u8) -> AssetManifest {
        let list: Vec<Digest> = (1..=count).map(digest).collect();
        AssetManifest::new(manifest, &list, &list).unwrap()
    }

    fn identity() -> RunIdentity {
        RunIdentity {
            workload: Workload {
                revision: Revision::check([1; 20], Some([1; 20])).unwrap(),
                assets: assets(digest(2), 3),
                initial_state: digest(3),
                execution_profile: digest(4),
                inputs: digest(5),
                camera: digest(6),
                rendering: digest(7),
                changed_object: digest(8),
                return_view: digest(9),
            },
            presentation: PresentationProfile { device: digest(10), executable: digest(11) },
        }
    }

    fn outcomes() -> [StepOutcome; 3] {
        [0_u8, 1, 2].map(|i| StepOutcome {
            step: 40 + u64::from(i),
            input_cutoff: 4 + u64::from(i),
            positions: digest(20 + i),
            contacts: digest(30 + i),
            object: digest(8),
            object_state: digest(40 + i),
            authoritative_state: digest(50 + i),
        })
    }

    fn window() -> Window {
        Window { first: 40, last: 42, return_step: 42 }
    }

    fn plan(identity: RunIdentity) -> Plan<'static> {
        Plan { identity, window: window(), cutoffs: &CUTOFFS }
    }

    fn returned() -> ReturnObservation {
        ReturnObservation { step: 42, view: digest(9), object_state: digest(42) }
    }

    fn run(id: RunIdentity, steps: &[StepOutcome]) -> Run<'_> {
        Run::new(&plan(id), id, steps, Some(returned())).unwrap()
    }

    #[test]
    fn rejects_missing_or_unverified_evidence() {
        assert_eq!(Digest::check([1; 32], None), Err(EvidenceError::Unverified));
        assert_eq!(Digest::check([0; 32], Some([0; 32])), Err(EvidenceError::Missing));
        assert_eq!(Digest::check([1; 32], Some([2; 32])), Err(EvidenceError::PinMismatch));
        let list = [digest(1), digest(2), digest(3)];
        assert!(AssetManifest::new(digest(2), &[], &[]).is_err());
        assert!(AssetManifest::new(digest(2), &list, &list[..2]).is_err());
        let id = identity();
        assert!(Run::new(&plan(id), id, &[], Some(returned())).is_err());
        assert!(Run::new(&plan(id), id, &outcomes(), None).is_err());
    }

    #[test]
    fn duplicate_or_substituted_assets_are_rejected() {
        let list = [digest(1), digest(2), digest(3)];
        let twice = [digest(1), digest(1), digest(2)];
        assert_eq!(AssetManifest::new(digest(2), &twice, &twice), Err(EvidenceError::AssetCoverage));
        assert_eq!(AssetManifest::new(digest(2), &list, &twice), Err(EvidenceError::Unverified));
        let manifest = assets(digest(2), 3);
        assert_eq!(manifest.entries(), 3);
        assert_eq!(manifest.digest().bytes(), &[2; 32]);
    }

    #[test]
    fn identical_omitted_inputs_are_rejected() {
        let id = identity();
        let mut steps = outcomes();
        for step in &mut steps {
            step.input_cutoff = 4;
        }
        assert_eq!(Run::new(&plan(id), id, &steps, Some(returned())), Err(EvidenceError::InputSchedule));
        let short = Plan { cutoffs: &CUTOFFS[..2], ..plan(id) };
        assert_eq!(Run::new(&short, id, &outcomes(), Some(returned())), Err(EvidenceError::InvalidWindow));
    }

    #[test]
    fn exact_and_cross_tier_require_their_approved_profiles() {
        let steps = outcomes();
        let id = identity();
        let a = run(id, &steps);
        assert_eq!(a.identity(), id);
        assert_eq!(a.window(), window());
        assert_eq!(a.steps(), &steps);
        assert_eq!(a.returned(), returned());
        assert_eq!(a.compare(&run(id, &steps), Comparison::Exact), Ok(()));
        let mut other = id;
        other.presentation.device = digest(60);
        other.presentation.executable = digest(61);
        let b = run(other, &steps);
        assert_eq!(a.compare(&b, Comparison::Exact), Err(Difference::Presentation));
        let mode = Comparison::CrossTier { reference: id.presentation, candidate: other.presentation };
        assert_eq!(a.compare(&b, mode), Ok(()));
        other.presentation.executable = digest(62);
        assert_eq!(a.compare(&run(other, &steps), mode), Err(Difference::Presentation));
        assert!(Run::new(&plan(id), other, &steps, Some(returned())).is_err());
    }

    #[test]
    fn every_shared_identity_substitution_is_rejected() {
        let id = identity();
        let w = id.workload;
        let d = digest(90);
        let steps = outcomes();
        let a = run(id, &steps);
        let mode = Comparison::CrossTier { reference: id.presentation, candidate: id.presentation };
        let changes = [
            Workload { revision: Revision::check([2; 20], Some([2; 20])).unwrap(), ..w },
            Workload { assets: assets(d, 3), ..w },
            Workload { assets: assets(digest(2), 4), ..w },
            Workload { initial_state: d, ..w },
            Workload { execution_profile: d, ..w },
            Workload { inputs: d, ..w },
            Workload { camera: d, ..w },
            Workload { rendering: d, ..w },
            Workload { changed_object: d, ..w },
            Workload { return_view: d, ..w },
        ];
        for workload in changes {
            let changed = RunIdentity { workload, ..id };
            assert!(Run::new(&plan(id), changed, &steps, Some(returned())).is_err());
            if let Ok(b) = Run::new(&plan(changed), changed, &steps, Some(returned())) {
                assert_eq!(a.compare(&b, mode), Err(Difference::Workload));
            }
        }
    }

    #[test]
    fn equal_final_state_does_not_hide_an_intermediate_divergence() {
        let id = identity();
        let steps = outcomes();
        let a = run(id, &steps);
        let mid = steps[1];
        let d = digest(70);
        for (replacement, field) in [
            (StepOutcome { input_cutoff: 4, ..mid }, OutcomeField::InputCutoff),
            (StepOutcome { positions: d, ..mid }, OutcomeField::Positions),
            (StepOutcome { contacts: d, ..mid }, OutcomeField::Contacts),
            (StepOutcome { object_state: d, ..mid }, OutcomeField::ObjectState),
            (StepOutcome { authoritative_state: d, ..mid }, OutcomeField::AuthoritativeState),
        ] {
            let changed = [steps[0], replacement, steps[2]];
            let cutoffs = changed.map(|s| s.input_cutoff);
            let own = Plan { cutoffs: &cutoffs, ..plan(id) };
            let b = Run::new(&own, id, &changed, Some(returned())).unwrap();
            assert_eq!(a.compare(&b, Comparison::Exact), Err(Difference::Step { step: 41, field }));
        }
    }

    #[test]
    fn rejects_gaps_reversed_causes_and_false_return_observations() {
        let id = identity();
        let mut steps = outcomes();
        steps[1].step = 42;
        assert_eq!(Run::new(&plan(id), id, &steps, Some(returned())), Err(EvidenceError::StepOrder));
        steps = outcomes();
        steps[1].input_cutoff = 3;
        assert_eq!(Run::new(&plan(id), id, &steps, Some(returned())), Err(EvidenceError::InputOrder));
        steps = outcomes();
        let wrong = ReturnObservation { object_state: digest(99), ..returned() };
        assert!(Run::new(&plan(id), id, &steps, Some(wrong)).is_err());
        let overflow = Plan { window: Window { first: 0, last: u64::MAX, return_step: 42 }, ..plan(id) };
        assert!(Run::new(&overflow, id, &steps, Some(returned())).is_err());
    }

    #[test]
    fn observations_preserve_unknown_and_dropped_frames() {
        let steps = outcomes();
        let a = run(identity(), &steps);
        let first = Frame {
            id: 1,
            step: 40,
            input_cutoff: 4,
            submitted_ns: 100,
            presentation: Presentation::Presented { at_ns: 150 },
        };
        let mut frames = [
            first,
            Frame { id: 2, presentation: Presentation::Dropped, ..first },
            Frame { id: 3, presentation: Presentation::Unknown, ..first },
        ];
        assert_eq!(a.check_frames(&frames), Ok(()));
        assert_ne!(frames[1].presentation, frames[2].presentation);
        frames[2].presentation = Presentation::Presented { at_ns: 120 };
        assert_eq!(a.check_frames(&frames), Err(EvidenceError::PresentationOrder));
        frames[2].presentation = Presentation::Unknown;
        frames[2].input_cutoff = 5;
        assert_eq!(a.check_frames(&frames), Err(EvidenceError::FrameCorrelation));
        frames[2].input_cutoff = 4;
        frames[2].id = 2;
        assert_eq!(a.check_frames(&frames), Err(EvidenceError::FrameOrder));
        assert!(a.check_frames(&[]).is_err());
    }
}
