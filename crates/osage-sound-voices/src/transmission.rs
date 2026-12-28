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
    phase: u8,
    gains: [f32; 3],
    lower_low: Branch,
    lower_high: Branch,
    upper_low: Branch,
    upper_high: Branch,
}

impl ThreeBands {
    fn new(gains: [f32; 3]) -> Self {
        let [low, mid, high] = BAND_HZ.map(|hz| hz as f32);
        let lower = (low * mid).sqrt();
        let upper = (mid * high).sqrt();
        Self {
            phase: 0,
            gains,
            lower_low: Branch::new(lower, true),
            lower_high: Branch::new(lower, false),
            upper_low: Branch::new(upper, true),
            upper_high: Branch::new(upper, false),
        }
    }
}

/// Stateful pressure filter for three transmission-energy fractions (250, 1000, 4000 Hz).
pub struct Transmission {
    gain: f32,
    split: bool,
    bands: Option<Box<ThreeBands>>,
}

impl Transmission {
    pub fn new(energy: [f64; 3]) -> Self {
        let mut filter = Self { gain: 1., split: false, bands: None };
        filter.reset(energy);
        filter
    }

    /// Reserve all filter state before the first block, even for an initially dry path.
    pub fn preallocated() -> Self {
        Self { gain: 1., split: false, bands: Some(Box::new(ThreeBands::new([1.; 3]))) }
    }

    /// Discard signal history while retaining storage for future changes.
    pub fn reset(&mut self, energy: [f64; 3]) {
        let gains = energy.map(|e| e.sqrt() as f32);
        self.gain = gains[0];
        self.split = gains[0] != gains[1] || gains[1] != gains[2];
        if self.split {
            let state = ThreeBands::new(gains);
            if let Some(bands) = &mut self.bands {
                **bands = state;
            } else {
                self.bands = Some(Box::new(state));
            }
        }
    }

    pub fn apply(&mut self, samples: &mut [f32]) {
        if self.split {
            let b = self.bands.as_mut().expect("split filter initialized");
            for x in samples {
                let lo = b.lower_low.pass(*x);
                let hi = b.lower_high.pass(*x);
                // Both contributions pass through both crossovers so their phase agrees.
                *x = b.upper_low.pass(b.gains[0] * lo + b.gains[1] * hi) + b.upper_high.pass(b.gains[2] * (lo + hi));
                // Keep silent feedback out of the subnormal range. Advance on
                // the filter clock, independent of how the caller splits audio.
                b.phase += 1;
                if b.phase == 128 {
                    b.phase = 0;
                    for branch in [&mut b.lower_low, &mut b.lower_high, &mut b.upper_low, &mut b.upper_high] {
                        for section in &mut branch.0 {
                            section.clear_tiny_state();
                        }
                    }
                }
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
    fn preallocated_impulse_decays_to_exact_silence_independent_of_packets() {
        let mut filter = Transmission::preallocated();
        let storage = std::ptr::from_ref(filter.bands.as_deref().unwrap());
        for energy in [[0.25, 0.04, 0.0025], [1.; 3], [0.25, 0.04, 0.0025]] {
            let mut reference = vec![0.; RATE as usize];
            reference[0] = 1.;
            let mut actual = reference.clone();
            Transmission::new(energy).apply(&mut reference);
            filter.reset(energy);
            for packet in actual.chunks_mut(47) {
                filter.apply(packet);
            }
            assert_eq!(storage, std::ptr::from_ref(filter.bands.as_deref().unwrap()));
            assert_eq!(actual, reference);
            assert!(actual[..128].iter().any(|&v| v != 0.));
            assert!(actual[actual.len() / 2..].iter().all(|&v| v == 0.));
        }
    }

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
