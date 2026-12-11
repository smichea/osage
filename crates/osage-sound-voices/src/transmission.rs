// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The three-band transfer of a material on a sound path.

use crate::dsp::Biquad;

const BAND_HZ: [u32; 3] = [250, 1000, 4000];

// Two cascaded fourth-order Butterworth filters make an eighth-order
// Linkwitz–Riley branch. Low and high branches share phase and sum to unit magnitude.
struct Branch([Biquad; 4]);

impl Branch {
    fn new(crossover: f32, low: bool) -> Self {
        Self(std::array::from_fn(|i| {
            let pole = if i % 2 == 0 { 1. } else { 3. };
            let q = 0.5 / (pole * std::f32::consts::PI / 8.).cos();
            let mut section = Biquad::default();
            if low {
                section.low_pass(crossover, q);
            } else {
                section.high_pass(crossover, q);
            }
            section
        }))
    }

    fn pass(&mut self, x: f32) -> f32 {
        self.0.iter_mut().fold(x, |signal, section| section.pass(signal))
    }
}

struct ThreeBands {
    gains: [f32; 3],
    lower_low: Branch,
    lower_high: Branch,
    upper_low: Branch,
    upper_high: Branch,
}

/// Stateful pressure filter for three transmission-energy fractions (250, 1000, 4000 Hz).
pub struct Transmission {
    gain: f32,
    bands: Option<Box<ThreeBands>>,
}

impl Transmission {
    pub fn new(energy: [f64; 3]) -> Self {
        let gains = energy.map(|e| e.sqrt() as f32);
        let [low, mid, high] = BAND_HZ.map(|hz| hz as f32);
        let bands = (gains[0] != gains[1] || gains[1] != gains[2]).then(|| {
            let lower = (low * mid).sqrt();
            let upper = (mid * high).sqrt();
            Box::new(ThreeBands {
                gains,
                lower_low: Branch::new(lower, true),
                lower_high: Branch::new(lower, false),
                upper_low: Branch::new(upper, true),
                upper_high: Branch::new(upper, false),
            })
        });
        Self { gain: gains[0], bands }
    }

    pub fn apply(&mut self, samples: &mut [f32]) {
        if let Some(b) = &mut self.bands {
            for x in samples {
                let lo = b.lower_low.pass(*x);
                let hi = b.lower_high.pass(*x);
                // Both contributions pass through both crossovers so their phase agrees.
                *x = b.upper_low.pass(b.gains[0] * lo + b.gains[1] * hi) + b.upper_high.pass(b.gains[2] * (lo + hi));
            }
        } else if self.gain != 1. {
            for x in samples {
                *x *= self.gain;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RATE;

    #[test]
    fn pressure_follows_the_three_energy_bands_and_filter_state_survives_packet_boundaries() {
        for energy in [[0.04, 0.0025, 0.0001], [1., 0., 1.], [0., 1., 0.], [0.25; 3], [0.; 3]] {
            for (band, hz) in BAND_HZ.into_iter().enumerate() {
                let rate = RATE as usize;
                let signal: Vec<_> = (0..rate / 4)
                    .map(|i| (std::f64::consts::TAU * f64::from(hz) * i as f64 / rate as f64).sin() as f32)
                    .collect();
                let mut whole = signal.clone();
                Transmission::new(energy).apply(&mut whole);
                let mut chunks = signal.clone();
                let mut filter = Transmission::new(energy);
                for block in chunks.chunks_mut(47) {
                    filter.apply(block);
                }
                assert_eq!(whole, chunks);
                let rms2 = |x: &[f32]| x.iter().map(|&p| f64::from(p).powi(2)).sum::<f64>();
                let gain = (rms2(&whole[rate / 20..]) / rms2(&signal[rate / 20..])).sqrt();
                let target = energy[band].sqrt();
                assert!((gain - target).abs() < 0.009, "{hz} Hz: {gain} instead of {target}");
                if target > 0. && energy == [0.04, 0.0025, 0.0001] {
                    assert!((20. * (gain / target).log10()).abs() < 0.2);
                }
            }
        }
    }
}
