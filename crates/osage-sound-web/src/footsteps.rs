// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use std::cell::RefCell;

use osage_sound::engine::BLOCK;
use osage_sound_voices::{
    Drive, Voice,
    ambient::{FootstepSurface, Footsteps},
};

#[derive(Default)]
pub(crate) struct Footfalls {
    voices: [Option<Footsteps>; 8],
    started: Option<usize>,
    onset: Option<usize>,
}

// Keep the ABI pointer stable between render calls. Each Wasm instance belongs to one listener.
thread_local! {
    static VOICES: RefCell<Footfalls> = RefCell::default();
    static OUTPUT: RefCell<[f32; BLOCK]> = const { RefCell::new([0.; BLOCK]) };
}

/// Silence both the heel and the pending sole of every outstanding event.
#[unsafe(no_mangle)]
pub extern "C" fn footsteps_reset() {
    VOICES.with_borrow_mut(|bank| *bank = Footfalls::default());
}

/// Start one numbered strike for the next render quantum. A full bank or a second
/// admission before that quantum leaves the event unaccepted; the caller may try it later.
#[unsafe(no_mangle)]
pub extern "C" fn footsteps_strike(id_low: u32, speed: f32) -> u32 {
    footsteps_strike_material(id_low, speed, 0)
}

/// Select the support beneath this strike (1 = limestone paving, otherwise asphalt).
#[unsafe(no_mangle)]
pub extern "C" fn footsteps_strike_material(id_low: u32, speed: f32, material: u32) -> u32 {
    let surface = if material == 1 { FootstepSurface::LimestonePaving } else { FootstepSurface::Asphalt };
    VOICES.with_borrow_mut(|bank| bank.strike(id_low, speed, surface))
}

/// Render a mono quantum at 48 kHz and measure the first nonzero sample of the new
/// strike before summing any tails from previous strikes.
#[unsafe(no_mangle)]
pub extern "C" fn footsteps_render() -> *const f32 {
    VOICES.with_borrow_mut(|bank| {
        OUTPUT.with_borrow_mut(|out| {
            bank.render(out);
            out.as_ptr()
        })
    })
}

impl Footfalls {
    pub(crate) fn strike(&mut self, id_low: u32, speed: f32, surface: FootstepSurface) -> u32 {
        if self.started.is_some() || !speed.is_finite() || speed <= 0. {
            return 0;
        }
        let Some(slot) = self.voices.iter().position(Option::is_none) else { return 0 };
        self.voices[slot] = Some(osage_sound::contacts::numbered_step(id_low, speed, surface));
        self.started = Some(slot);
        1
    }

    pub(crate) fn render(&mut self, out: &mut [f32; BLOCK]) {
        out.fill(0.);
        let started = self.started.take();
        self.onset = None;
        let mut samples = [0.; BLOCK];
        for (slot, voice) in self.voices.iter_mut().enumerate() {
            let Some(playing) = voice.as_mut() else { continue };
            playing.render(&Drive::default(), &mut samples);
            if Some(slot) == started {
                self.onset = samples.iter().position(|&s| s != 0.);
            }
            for (sum, sample) in out.iter_mut().zip(samples) {
                *sum += sample;
            }
            if !playing.sounding() {
                *voice = None;
            }
        }
        for sample in out.iter_mut() {
            *sample = sample.clamp(-1., 1.);
        }
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn footsteps_onset() -> i32 {
    VOICES.with_borrow(|bank| bank.onset.map_or(-1, |offset| offset as i32))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn block() -> [f32; BLOCK] {
        // SAFETY: footsteps_render owns a full BLOCK of initialized floats on this thread.
        unsafe { *footsteps_render().cast::<[f32; BLOCK]>() }
    }

    #[test]
    fn exactly_one_heel_and_sole_per_admission() {
        footsteps_reset();
        assert_eq!(block(), [0.; BLOCK]);
        assert_eq!(footsteps_strike(1, f32::NAN), 0);
        assert_eq!(footsteps_strike(1, 1.4), 1);
        assert_eq!(footsteps_strike(2, 1.4), 0);
        let first = block();
        assert_eq!(footsteps_onset() as usize, first.iter().position(|&s| s != 0.).unwrap());
        let mut later_sole = false;
        for i in 0..220 {
            let samples = block();
            if (56..70).contains(&i) && samples.iter().any(|s| s.abs() > 0.001) {
                later_sole = true;
            }
            if i > 190 {
                assert_eq!(samples, [0.; BLOCK]);
            }
            assert_eq!(footsteps_onset(), -1);
        }
        assert!(later_sole);
        assert_eq!(footsteps_strike(2, 1.4), 1);
        assert_ne!(block(), first);
        footsteps_reset();
        assert_eq!(block(), [0.; BLOCK]);
        assert_eq!(footsteps_strike(1, 1.4), 1);
        assert_eq!(block(), first);
    }

    #[test]
    fn successive_heels_vary_by_more_than_gain() {
        for material in [0, 1] {
            let heels: Vec<_> = (0..8)
                .map(|id| {
                    footsteps_reset();
                    assert_eq!(footsteps_strike_material(id, 1.4, material), 1);
                    (0..10).flat_map(|_| block()).collect::<Vec<_>>()
                })
                .collect();
            let correlation: f32 = heels
                .windows(2)
                .map(|pair| {
                    let (a, b) = (&pair[0], &pair[1]);
                    let power = |samples: &[f32]| samples.iter().map(|x| x * x).sum::<f32>();
                    let dot = a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>();
                    dot.abs() / (power(a) * power(b)).sqrt()
                })
                .sum::<f32>()
                / (heels.len() - 1) as f32;
            assert!(correlation < 0.65, "material {material} has repeating heels: {correlation}");
        }
    }
}
