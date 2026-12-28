// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Short material strikes with independent speaker paths, shared by native and Web Audio.
mod moving;
pub use moving::{MovingSource, MovingStep, MovingSteps};

use crate::{
    ears::{Listening, hear_for},
    engine::{BLOCK, RATE},
    scene::Head,
    space::Vec3,
    ways::SOUND,
};
use osage_sound_voices::ambient::{FootstepSurface, Footsteps};
use osage_sound_voices::{Drive, Hit, Params, Voice, contact::Impact, transmission::Transmission};

#[derive(Clone, Copy)]
pub struct SpeakerPath {
    pub energy: [f64; 3],
    pub delay: usize,
    pub gain: [f32; 2],
}

impl SpeakerPath {
    pub fn new(energy: [f64; 3], relative: Vec3) -> Option<Self> {
        let distance = relative.length();
        if !distance.is_finite() || distance > 2. * SOUND || !energy.iter().all(|e| (0. ..=1.).contains(e)) {
            return None;
        }
        let head = Head { at: Vec3::ZERO, forward: -Vec3::Z, right: Vec3::X, up: Vec3::Y };
        let heard = hear_for(relative, &head, Listening::Speakers, false);
        Some(Self {
            energy,
            delay: (distance / SOUND * f64::from(RATE)).round() as usize,
            gain: heard.pan.map(|p| (p / distance.max(1.)) as f32),
        })
    }
}

// Short contacts hold the propagation path measured at the strike.
// They do not inherit later path changes from the walking source.
pub struct Contact<V = Impact> {
    voice: V,
    filter: Transmission,
    gain: [f32; 2],
    wait: usize,
    strength: Option<f32>,
    left: usize,
}

impl<V: Voice> Contact<V> {
    fn mix(&mut self, out: &mut [[f32; 2]; BLOCK]) -> bool {
        let start = self.wait.min(BLOCK);
        self.wait -= start;
        if start == BLOCK {
            return true;
        }
        let count = self.left.min(BLOCK - start);
        let mut block = [0.; BLOCK];
        let samples = &mut block[..count];
        let hit = self.strength.take().map(|strength| Hit { at: 0, strength });
        self.voice.render(&Drive { hit, ..Default::default() }, samples);
        self.filter.apply(samples);
        for (&x, pair) in samples.iter().zip(&mut out[start..]) {
            let fade = self.left.min(480) as f32 / 480.;
            for (y, gain) in pair.iter_mut().zip(self.gain) {
                *y += x * gain * fade;
            }
            self.left -= 1;
        }
        self.left > 0
    }
}

impl Contact {
    /// Build the voice on the producer thread. Offset is measured in frames at RATE.
    pub fn new(seed: u32, params: &Params, strength: f32, offset: u32, path: SpeakerPath) -> Option<Self> {
        if offset > RATE || !(0. ..=1.).contains(&strength) {
            return None;
        }
        Some(Self {
            voice: Impact::new(seed, params),
            filter: Transmission::new(path.energy),
            gain: path.gain,
            wait: path.delay + offset as usize,
            strength: Some(strength),
            left: RATE as usize,
        })
    }
}

/// A pair of successive heel numbers shares a gait seed, as in the web worklet.
pub fn numbered_step(sequence: u32, speed: f32, surface: FootstepSurface) -> Footsteps {
    let seed = (sequence / 2).wrapping_add(0x7629_6909);
    Footsteps::single_strike_on(seed, sequence & 1 != 0, speed, surface)
}

impl Contact<Footsteps> {
    /// Start an explicit heel on an independent path without advancing the gait clock.
    pub fn step(sequence: u32, speed: f32, surface: FootstepSurface, path: SpeakerPath) -> Option<Self> {
        if !speed.is_finite() || speed <= 0. {
            return None;
        }
        Some(Self {
            voice: numbered_step(sequence, speed, surface),
            filter: Transmission::new(path.energy),
            gain: path.gain,
            wait: path.delay,
            strength: None,
            left: RATE as usize,
        })
    }
}

pub type Bank = Voices<Impact>;
pub type StepBank = Voices<Footsteps>;

/// Keep sounding contacts when full. Discard new arrivals without queuing a backlog.
pub struct Voices<V>(Vec<Contact<V>>);

impl<V: Voice> Default for Voices<V> {
    fn default() -> Self {
        Self(Vec::with_capacity(Self::LIMIT))
    }
}

impl<V: Voice> Voices<V> {
    pub const LIMIT: usize = 8;

    pub fn clear(&mut self) {
        self.0.clear();
    }

    pub fn full(&self) -> bool {
        self.0.len() >= Self::LIMIT
    }

    pub fn start(&mut self, voice: Contact<V>) -> bool {
        if self.full() {
            return false;
        }
        self.0.push(voice);
        true
    }

    /// Add to a block already containing other sources.
    pub fn mix(&mut self, out: &mut [[f32; 2]; BLOCK]) {
        if self.0.is_empty() {
            return;
        }
        self.0.retain_mut(|contact| contact.mix(out));
        for sample in out.iter_mut().flatten() {
            *sample = sample.clamp(-1., 1.);
        }
    }
}
