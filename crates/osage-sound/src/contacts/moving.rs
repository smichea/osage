// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! One ground contact per history. Only the listener moves after the heel lands.
use super::{
    BLOCK, Drive, FootstepSurface, Footsteps, RATE, SpeakerPath, StepBank, Transmission, Voice, numbered_step,
};

pub struct MovingStep {
    id: u32,
    voice: Footsteps,
    current: SpeakerPath,
    target: SpeakerPath,
    frame: usize,
}

impl MovingStep {
    pub fn new(id: u32, speed: f32, surface: FootstepSurface, path: SpeakerPath) -> Option<Self> {
        Self::numbered(id, id, speed, surface, path)
    }

    /// Keep a local mixer handle independent of the replicated walker gait.
    pub fn numbered(id: u32, sequence: u32, speed: f32, surface: FootstepSurface, path: SpeakerPath) -> Option<Self> {
        if !speed.is_finite() || speed <= 0. {
            return None;
        }
        Some(Self { id, voice: numbered_step(sequence, speed, surface), current: path, target: path, frame: 0 })
    }

    fn mix(&mut self, filter: &mut Transmission, history: &mut [f32], out: &mut [[f32; 2]; BLOCK]) -> bool {
        let start = self.frame;
        let old = self.current;
        let new = self.target;
        if start < history.len() {
            let samples = &mut history[start..start + BLOCK];
            if self.voice.sounding() {
                self.voice.render(&Drive::default(), samples);
            } else {
                samples.fill(0.);
            }
        }
        let tap = |frame: usize, delay| frame.checked_sub(delay).and_then(|i| history.get(i)).copied().unwrap_or(0.);
        mix_path(old, new, filter, |i, delay| tap(start + i, delay), out);
        self.current = new;
        self.frame += BLOCK;
        self.frame < history.len() + new.delay
    }
}

fn mix_path(
    old: SpeakerPath,
    new: SpeakerPath,
    filter: &mut Transmission,
    tap: impl Fn(usize, usize) -> f32,
    out: &mut [[f32; 2]; BLOCK],
) {
    let ramp = |i: usize| (i + 1) as f32 / BLOCK as f32;
    let mut mono = std::array::from_fn::<_, BLOCK, _>(|i| {
        let previous = tap(i, old.delay);
        previous + ramp(i) * (tap(i, new.delay) - previous)
    });
    if old.energy != new.energy {
        let mut previous = mono;
        filter.apply(&mut previous);
        filter.reset(new.energy);
        filter.apply(&mut mono);
        for (i, (sample, before)) in mono.iter_mut().zip(previous).enumerate() {
            *sample = before + ramp(i) * (*sample - before);
        }
    } else {
        filter.apply(&mut mono);
    }
    for (i, (pair, x)) in out.iter_mut().zip(mono).enumerate() {
        for (ch, sample) in pair.iter_mut().enumerate() {
            *sample += x * (old.gain[ch] + ramp(i) * (new.gain[ch] - old.gain[ch]));
        }
    }
}

/// Bounded delay line for one continuous emitter, including the block
/// being written. Allocate off the render thread.
pub struct MovingSource {
    history: Vec<f32>,
    frame: usize,
    filter: Transmission,
    current: Option<SpeakerPath>,
}

impl Default for MovingSource {
    fn default() -> Self {
        Self {
            history: vec![0.; 2 * RATE as usize + BLOCK],
            frame: 0,
            filter: Transmission::preallocated(),
            current: None,
        }
    }
}

impl MovingSource {
    /// Drop all audible history without clearing two seconds of samples.
    pub fn clear(&mut self) {
        self.frame = 0;
        self.current = None;
    }

    /// Retire the emitter and transfer already emitted samples due at the
    /// last rendered path, in arrival order. The caller supplies both the
    /// time limit (buffer length) and replacement filter storage.
    pub fn take_pending(&mut self, samples: &mut [f32], filter: &mut Transmission) -> Option<([f32; 2], usize)> {
        let path = self.current?;
        let n = samples.len().min(path.delay);
        let silence = path.delay.saturating_sub(self.frame).min(n);
        samples[..silence].fill(0.);
        let len = self.history.len();
        let start = (self.frame + len - path.delay + silence) % len;
        let first = (n - silence).min(len - start);
        samples[silence..silence + first].copy_from_slice(&self.history[start..start + first]);
        samples[silence + first..n].copy_from_slice(&self.history[..n - silence - first]);
        std::mem::swap(filter, &mut self.filter);
        self.clear();
        Some((path.gain, n))
    }

    pub fn mix(&mut self, input: &[f32; BLOCK], path: SpeakerPath, out: &mut [[f32; 2]; BLOCK]) {
        let old = self.current.replace(path).unwrap_or_else(|| {
            self.filter.reset(path.energy);
            path
        });
        let len = self.history.len();
        let start = self.frame % len;
        self.history[start..start + BLOCK].copy_from_slice(input);
        let tap = |i: usize, delay: usize| (self.frame + i).checked_sub(delay).map_or(0., |at| self.history[at % len]);
        mix_path(old, path, &mut self.filter, tap, out);
        self.frame += BLOCK;
        // Keep one full lap valid even on 32-bit hosts.
        if self.frame >= 2 * len {
            self.frame -= len;
        }
    }
}

#[test]
fn pending_emission_respects_start_and_ring_wrap() {
    let path = SpeakerPath { delay: BLOCK + 3, energy: [1.; 3], gain: [1., 0.] };
    let mut source = MovingSource::default();
    let mut filter = Transmission::preallocated();
    let mut samples = [f32::NAN; BLOCK + 4];
    let mut out = [[0.; 2]; BLOCK];
    source.mix(&[1.; BLOCK], path, &mut out);
    assert_eq!(source.take_pending(&mut samples, &mut filter), Some((path.gain, BLOCK + 3)));
    assert_eq!(samples[..3], [0.; 3]);
    assert_eq!(samples[3..BLOCK + 3], [1.; BLOCK]);
    assert!(samples[BLOCK + 3].is_nan());
    assert!(source.take_pending(&mut samples, &mut filter).is_none());
    let blocks = source.history.len() / BLOCK;
    for i in 0..=blocks {
        source.mix(&[i as f32; BLOCK], path, &mut out);
    }
    assert_eq!(source.take_pending(&mut samples[..5], &mut filter), Some((path.gain, 5)));
    assert_eq!(samples[..3], [(blocks - 1) as f32; 3]);
    assert_eq!(samples[3..5], [blocks as f32; 2]);
}

#[test]
fn continuous_delay_wrap_and_reset() {
    let path = SpeakerPath { delay: 2 * RATE as usize, energy: [1.; 3], gain: [1., 0.] };
    let mut source = MovingSource::default();
    let mut impulse = [0.; BLOCK];
    impulse[0] = 1.;
    let blocks = path.delay / BLOCK;
    for n in 0..=3 * blocks {
        let mut out = [[0.; 2]; BLOCK];
        source.mix(&impulse, path, &mut out);
        assert_eq!(out[0], if n < blocks { [0.; 2] } else { [1., 0.] });
    }
    source.clear();
    let mut out = [[0.; 2]; BLOCK];
    source.mix(&[0.; BLOCK], path, &mut out);
    assert_eq!(out, [[0.; 2]; BLOCK]);
}

struct Slot {
    filter: Transmission,
    step: Option<MovingStep>,
    history: Vec<f32>,
}

pub struct MovingSteps(Vec<Slot>);

impl Default for MovingSteps {
    fn default() -> Self {
        const { assert!((RATE as usize).is_multiple_of(BLOCK)) };
        Self::with_capacity(Self::LIMIT)
    }
}

impl MovingSteps {
    /// Reserve part of the bank for other emitters during graph setup.
    pub fn with_capacity(count: usize) -> Self {
        Self(
            (0..count.min(Self::LIMIT))
                .map(|_| Slot { filter: Transmission::preallocated(), step: None, history: vec![0.; RATE as usize] })
                .collect(),
        )
    }

    pub const LIMIT: usize = StepBank::LIMIT;

    pub fn full(&self) -> bool {
        self.0.iter().all(|slot| slot.step.is_some())
    }

    pub fn clear(&mut self) {
        for slot in &mut self.0 {
            slot.step = None;
        }
    }

    pub fn start(&mut self, step: MovingStep) -> bool {
        if self.0.iter().any(|slot| slot.step.as_ref().is_some_and(|s| s.id == step.id)) {
            return false;
        }
        let Some(slot) = self.0.iter_mut().find(|slot| slot.step.is_none()) else { return false };
        // Every readable history frame is overwritten before its first tap.
        slot.filter.reset(step.current.energy);
        slot.step = Some(step);
        true
    }

    pub fn update(&mut self, id: u32, path: SpeakerPath) -> bool {
        let Some(step) = self.0.iter_mut().filter_map(|slot| slot.step.as_mut()).find(|s| s.id == id) else {
            return false;
        };
        step.target = path;
        true
    }

    pub fn mix(&mut self, out: &mut [[f32; 2]; BLOCK]) {
        for slot in &mut self.0 {
            if let Some(step) = &mut slot.step
                && !step.mix(&mut slot.filter, &mut slot.history, out)
            {
                slot.step = None;
            }
        }
        for sample in out.iter_mut().flatten() {
            *sample = sample.clamp(-1., 1.);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::space::vec3;

    fn step(id: u32, x: f64) -> MovingStep {
        let path = SpeakerPath::new([1.; 3], vec3(x, 0., 0.)).unwrap();
        MovingStep::new(id, 2.5, FootstepSurface::LimestonePaving, path).unwrap()
    }

    #[test]
    fn reset_reuses_only_written_history_and_ignores_absent_ids() {
        let mut voices = MovingSteps::default();
        assert!(voices.start(step(1, 0.)));
        assert!(!voices.start(step(1, 1.)));
        let mut block = [[0.; 2]; BLOCK];
        voices.mix(&mut block);
        assert!(block.iter().flatten().any(|&s| s != 0.));
        voices.clear();
        assert!(!voices.update(1, step(1, 0.).target));
        assert!(voices.start(step(2, 3.43)));
        for _ in 0..3 {
            block.fill([0.; 2]);
            voices.mix(&mut block);
            assert_eq!(block, [[0.; 2]; BLOCK]);
        }
        voices.mix(&mut block);
        assert_eq!(block.iter().position(|p| p[1].abs() > 1e-8), Some(480 - 3 * BLOCK));
    }

    #[test]
    fn delayed_heel_survives_end_of_emission_then_frees_its_slot() {
        let mut voices = MovingSteps::default();
        for id in 0..MovingSteps::LIMIT {
            assert!(voices.start(step(id as u32, 686.)));
        }
        assert!(voices.full());
        assert!(!voices.start(step(9, 0.)));
        let mut first = None;
        for i in 0..3 * RATE as usize / BLOCK {
            let mut out = [[0.; 2]; BLOCK];
            voices.mix(&mut out);
            if first.is_none() && out.iter().flatten().any(|&x| x != 0.) {
                first = Some(i * BLOCK);
            }
        }
        assert_eq!(first, Some(2 * RATE as usize));
        assert!(voices.start(step(9, 0.)));
    }
}
