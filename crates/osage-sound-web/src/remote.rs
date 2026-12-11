// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! One remote source per worklet instance. Delay, material and speaker gains
//! act on its contributions alone. Local footsteps use a distinct bank.

use std::cell::RefCell;

use osage_sound::{
    ears::{Listening, hear_for},
    engine::{BLOCK, RATE},
    scene::Head,
    space::{Vec3, vec3},
    ways::SOUND,
};
use osage_sound_voices::{ambient::FootstepSurface, transmission::Transmission};

use crate::footsteps::Footfalls;

/// Two seconds of mono emission history, enough for a direct path up to 686 m.
const HISTORY: usize = 2 * RATE as usize + 1;

#[derive(Clone, Copy)]
struct Path {
    energy: [f64; 3],
    delay: usize,
    gain: [f32; 2],
}

impl Path {
    fn new(energy: [f64; 3], relative: Vec3) -> Option<Self> {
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

struct Remote {
    voices: Footfalls,
    history: Vec<f32>,
    write: usize,
    current: Option<Path>,
    target: Option<Path>,
    filter: Transmission,
    out: [[f32; 2]; BLOCK],
}

impl Default for Remote {
    fn default() -> Self {
        Self {
            voices: Footfalls::default(),
            history: vec![0.; HISTORY],
            write: 0,
            current: None,
            target: None,
            filter: Transmission::new([1.; 3]),
            out: [[0.; 2]; BLOCK],
        }
    }
}

impl Remote {
    fn render(&mut self) {
        let Some(path) = self.target else {
            self.out.fill([0.; 2]);
            return;
        };
        let previous = self.current.unwrap_or(path);
        let mut mono = [0.; BLOCK];
        self.voices.render(&mut mono);
        for (i, sample) in mono.iter_mut().enumerate() {
            self.history[self.write] = *sample;
            let tap = |delay| self.history[(self.write + HISTORY - delay) % HISTORY];
            // Crossfade the two delay taps when the listener moves. At a fixed
            // position the same integer arrival frame is used as the offline renderer.
            let mix = (i + 1) as f32 / BLOCK as f32;
            let old: f32 = tap(previous.delay);
            *sample = old + mix * (tap(path.delay) - old);
            self.write = (self.write + 1) % HISTORY;
        }
        if self.current.is_none() {
            self.filter = Transmission::new(path.energy);
        }
        if previous.energy != path.energy {
            // The old filter still contains the first material's history. Blend
            // its actual output into the new response over one 128-frame quantum.
            let mut old = mono;
            self.filter.apply(&mut old);
            self.filter = Transmission::new(path.energy);
            self.filter.apply(&mut mono);
            for (i, (new, old)) in mono.iter_mut().zip(old).enumerate() {
                *new = old + (i + 1) as f32 / BLOCK as f32 * (*new - old);
            }
        } else {
            self.filter.apply(&mut mono);
        }
        for (i, (&x, pair)) in mono.iter().zip(&mut self.out).enumerate() {
            let fraction = (i + 1) as f32 / BLOCK as f32;
            for (ch, y) in pair.iter_mut().enumerate() {
                *y = x * (previous.gain[ch] + fraction * (path.gain[ch] - previous.gain[ch]));
            }
        }
        self.current = Some(path);
    }
}

thread_local! { static SOURCE: RefCell<Remote> = RefCell::default(); }

#[unsafe(no_mangle)]
pub extern "C" fn remote_reset() {
    SOURCE.with_borrow_mut(|source| *source = Remote::default());
}

/// Listener-local metres, +X right and -Z forward. Energies must be in [0,1].
#[unsafe(no_mangle)]
pub extern "C" fn remote_path(low: f64, mid: f64, high: f64, x: f64, y: f64, z: f64) -> u32 {
    let path = Path::new([low, mid, high], vec3(x, y, z));
    SOURCE.with_borrow_mut(|source| {
        if path.is_none() {
            *source = Remote::default();
        } else {
            source.target = path;
        }
    });
    u32::from(path.is_some())
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_strike(id_low: u32, speed: f32) -> u32 {
    SOURCE.with_borrow_mut(|source| {
        if source.target.is_none() {
            return 0;
        }
        source.voices.strike(id_low, speed, FootstepSurface::LimestonePaving)
    })
}

/// Interleaved stereo float32, 128 frames at 48 kHz.
#[unsafe(no_mangle)]
pub extern "C" fn remote_render() -> *const f32 {
    SOURCE.with_borrow_mut(|source| {
        source.render();
        source.out.as_ptr().cast()
    })
}
