// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! One remote source per worklet instance. Delay, material and speaker gains
//! act on its contributions alone. Local footsteps use a distinct bank.

use std::cell::RefCell;

use osage_sound::{
    contacts::{Bank, Contact, MovingSource, MovingStep, MovingSteps, SpeakerPath as Path},
    engine::{BLOCK, RATE},
    space::vec3,
};
use osage_sound_voices::{Drive, Params, Voice, ambient::FootstepSurface, road::Car, transmission::Transmission};

use crate::footsteps::Footfalls;

/// Two seconds of mono emission history, enough for a direct path up to 686 m.
const HISTORY: usize = 2 * RATE as usize + 1;

struct Pending {
    mono: Vec<f32>,
    filter: Transmission,
    gain: [f32; 2],
    cursor: usize,
    end: usize,
    fade: usize,
}

impl Pending {
    fn new() -> Self {
        Self {
            mono: vec![0.; RATE as usize / 10],
            filter: Transmission::preallocated(),
            gain: [0.; 2],
            cursor: 0,
            end: 0,
            fade: 0,
        }
    }

    fn blend(&mut self, delay: usize, incoming: &mut [[f32; 2]; BLOCK]) {
        if self.cursor == 0 {
            self.end = self.end.min(delay + BLOCK);
            self.fade = if delay < self.end { delay } else { self.end.saturating_sub(BLOCK) };
        }
        let limit = self.end.min(self.cursor + BLOCK);
        let samples = &mut self.mono[self.cursor..limit];
        self.filter.apply(samples);
        for (i, (&x, pair)) in samples.iter().zip(incoming).enumerate() {
            let ramp = (self.cursor + i + 1).saturating_sub(self.fade) as f32 / (self.end - self.fade) as f32;
            for (y, gain) in pair.iter_mut().zip(self.gain) {
                *y = x * gain * (1. - ramp) + *y * ramp;
            }
        }
        self.cursor = limit;
    }
}

struct Motor {
    pending: Option<Pending>,
    source: MovingSource,
    params: [Params; 2],
    active: Option<(u32, bool, Car, Drive, Path)>,
}

impl Motor {
    fn stop(&mut self) {
        self.active = None;
        if let Some(pending) = &mut self.pending {
            pending.end = 0;
        }
    }
}

struct Remote {
    motors: Vec<Motor>,
    contacts: Bank,
    steps: MovingSteps,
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
            motors: Vec::new(),
            contacts: Bank::default(),
            steps: MovingSteps::default(),
            voices: Footfalls::default(),
            history: vec![0.; HISTORY],
            write: 0,
            current: None,
            target: None,
            filter: Transmission::preallocated(),
            out: [[0.; 2]; BLOCK],
        }
    }
}

impl Remote {
    fn clear(&mut self) {
        for motor in &mut self.motors {
            motor.stop();
        }
        self.contacts.clear();
        self.steps.clear();
        self.voices = Footfalls::default();
        self.history.fill(0.);
        self.write = 0;
        self.current = None;
        self.target = None;
    }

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
            self.filter.reset(path.energy);
        }
        if previous.energy != path.energy {
            // The old filter still contains the first material's history. Blend
            // its actual output into the new response over one 128-frame quantum.
            let mut old = mono;
            self.filter.apply(&mut old);
            self.filter.reset(path.energy);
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
    SOURCE.with_borrow_mut(Remote::clear);
}

/// Configure the nearby graph before accepting any commands.
#[unsafe(no_mangle)]
pub extern "C" fn remote_reserve_car(wet_db: f32) {
    remote_reserve_motors(1, wet_db);
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_reserve_motors(count: usize, wet_db: f32) {
    if !(1..=2).contains(&count) {
        return;
    }
    SOURCE.with_borrow_mut(|source| {
        source.steps = MovingSteps::with_capacity(MovingSteps::LIMIT - count);
        source.motors = (0..count)
            .map(|_| Motor {
                source: MovingSource::default(),
                pending: (count == 2).then(Pending::new),
                params: [0., wet_db].map(|db| Params::default().with("rolling_db", db)),
                active: None,
            })
            .collect();
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_stop_car() {
    remote_stop_motor(0);
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_stop_motor(lane: usize) {
    SOURCE.with_borrow_mut(|source| {
        if let Some(motor) = source.motors.get_mut(lane) {
            motor.stop();
        }
    });
}

/// Called only when a still-valid car loses its lane to another entity.
#[unsafe(no_mangle)]
pub extern "C" fn remote_retire_motor(lane: usize, remaining: usize) {
    SOURCE.with_borrow_mut(|source| {
        let Some(motor) = source.motors.get_mut(lane) else { return };
        if motor.active.take().is_none() {
            return;
        }
        let Some(pending) = &mut motor.pending else { return };
        let limit = remaining.min(pending.mono.len());
        pending.cursor = 0;
        pending.end = 0;
        if let Some((gain, count)) = motor.source.take_pending(&mut pending.mono[..limit], &mut pending.filter) {
            pending.gain = gain;
            pending.end = count;
        }
    });
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_car(
    seed: u32,
    wet: bool,
    speed: f32,
    accel: f32,
    power: f32,
    low: f64,
    mid: f64,
    high: f64,
    x: f64,
    y: f64,
    z: f64,
) -> u32 {
    remote_car_with_wall(seed, wet, speed, accel, power, low, mid, high, x, y, z, 0.)
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_car_with_wall(
    seed: u32,
    wet: bool,
    speed: f32,
    accel: f32,
    power: f32,
    low: f64,
    mid: f64,
    high: f64,
    x: f64,
    y: f64,
    z: f64,
    wall: f32,
) -> u32 {
    remote_motor(0, seed, wet, speed, accel, power, low, mid, high, x, y, z, wall)
}

#[unsafe(no_mangle)]
pub extern "C" fn remote_motor(
    lane: usize,
    seed: u32,
    wet: bool,
    speed: f32,
    accel: f32,
    power: f32,
    low: f64,
    mid: f64,
    high: f64,
    x: f64,
    y: f64,
    z: f64,
    wall: f32,
) -> u32 {
    let Some(path) = Path::new([low, mid, high], vec3(x, y, z)) else { return 0 };
    if !(0. ..=150.).contains(&speed)
        || !accel.is_finite()
        || !power.is_finite()
        || power < 0.
        || !wall.is_finite()
        || wall < 0.
    {
        return 0;
    }
    SOURCE.with_borrow_mut(|source| {
        let Some(motor) = source.motors.get_mut(lane) else { return 0 };
        if motor.active.as_ref().is_none_or(|(id, surface, ..)| *id != seed || *surface != wet) {
            motor.source.clear();
            motor.active = Some((seed, wet, Car::new(seed, &motor.params[wet as usize]), Drive::default(), path));
        }
        let (_, _, car, drive, target) = motor.active.as_mut().unwrap();
        car.set_lateral_power_w(power);
        car.set_wall_power_w(wall);
        *drive = Drive { speed, accel, ..Drive::default() };
        *target = path;
        1
    })
}

/// Listener-local metres, +X right and -Z forward. Energies must be in [0,1].
#[unsafe(no_mangle)]
pub extern "C" fn remote_path(low: f64, mid: f64, high: f64, x: f64, y: f64, z: f64) -> u32 {
    let path = Path::new([low, mid, high], vec3(x, y, z));
    SOURCE.with_borrow_mut(|source| {
        if path.is_none() {
            source.clear();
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

/// Positive speed starts a new grounded step. Zero updates only its listener path.
#[unsafe(no_mangle)]
pub extern "C" fn remote_ground_step(
    id: u32,
    speed: f32,
    low: f64,
    mid: f64,
    high: f64,
    x: f64,
    y: f64,
    z: f64,
    sequence: u32,
    asphalt: bool,
) -> u32 {
    let Some(path) = Path::new([low, mid, high], vec3(x, y, z)) else { return 0 };
    SOURCE.with_borrow_mut(|source| {
        if speed == 0. {
            return u32::from(source.steps.update(id, path));
        }
        let surface = if asphalt { FootstepSurface::Asphalt } else { FootstepSurface::LimestonePaving };
        let sequence = if sequence == 0 { id } else { sequence };
        let Some(step) = MovingStep::numbered(id, sequence, speed, surface, path) else { return 0 };
        u32::from(source.steps.start(step))
    })
}

/// Use the same named source and 64-bit clock as a native voice.
/// The name is written through sound_text before this call.
#[unsafe(no_mangle)]
pub extern "C" fn remote_seed(tick: u64, len: usize) -> u32 {
    osage_sound_voices::dsp::seed_for(tick, &crate::text(len.min(128)))
}

/// Schedule one material strike with a fixed listener-relative path.
/// The source supplies a seed, strength, frame offset and mixed material.
#[unsafe(no_mangle)]
pub extern "C" fn remote_impact(
    seed: u32,
    strength: f32,
    offset: u32,
    tone: f32,
    ring: f32,
    shape: f32,
    hardness: f32,
    scuff: f32,
    grain: f32,
    low: f64,
    mid: f64,
    high: f64,
    x: f64,
    y: f64,
    z: f64,
) -> u32 {
    let Some(path) = Path::new([low, mid, high], vec3(x, y, z)) else { return 0 };
    if offset > RATE
        || !(0. ..=1.).contains(&strength)
        || ![tone, ring, shape, hardness, scuff, grain].iter().all(|v| v.is_finite())
    {
        return 0;
    }
    SOURCE.with_borrow_mut(|source| {
        if source.contacts.full() {
            return 0;
        }
        let params = Params::default()
            .with("tone", tone)
            .with("ring", ring)
            .with("shape", shape)
            .with("hardness", hardness)
            .with("scuff", scuff)
            .with("grain", grain);
        let Some(contact) = Contact::new(seed, &params, strength, offset, path) else {
            return 0;
        };
        u32::from(source.contacts.start(contact))
    })
}

/// Interleaved stereo float32, 128 frames at 48 kHz.
#[unsafe(no_mangle)]
pub extern "C" fn remote_render() -> *const f32 {
    SOURCE.with_borrow_mut(|source| {
        source.render();
        for motor in &mut source.motors {
            let Some((_, _, car, drive, path)) = &mut motor.active else { continue };
            let mut mono = [0.; BLOCK];
            car.render(drive, &mut mono);
            if let Some(pending) = &mut motor.pending
                && pending.cursor < pending.end
            {
                let mut incoming = [[0.; 2]; BLOCK];
                motor.source.mix(&mono, *path, &mut incoming);
                pending.blend(path.delay, &mut incoming);
                for (out, [l, r]) in source.out.iter_mut().zip(incoming) {
                    out[0] += l;
                    out[1] += r;
                }
            } else {
                motor.source.mix(&mono, *path, &mut source.out);
            }
        }
        source.steps.mix(&mut source.out);
        source.contacts.mix(&mut source.out);
        source.out.as_ptr().cast()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn convoy_reserves_two_independent_lanes_across_reset() {
        let start = |lane| remote_motor(lane, 4, false, 15., 0., 0., 1., 1., 1., 1., 0., 0., 0.);
        let step = |id| remote_ground_step(id, 1.4, 1., 1., 1., 0., 0., -1., id, true);
        let audible = || {
            remote_render();
            SOURCE.with_borrow(|s| s.out.iter().flatten().any(|v| *v != 0.))
        };
        remote_reserve_motors(2, 4.);
        remote_reserve_motors(3, 4.);
        for _ in 0..2 {
            assert_eq!(start(2), 0);
            assert_eq!(start(0), 1);
            assert_eq!(start(1), 1);
            assert!(!audible());
            assert!(audible());
            remote_stop_car();
            assert!(audible());
            remote_stop_motor(1);
            assert!(!audible());
            for id in 1..=6 {
                assert_eq!(step(id), 1);
            }
            assert_eq!(step(7), 0);
            assert_eq!(start(1), 1);
            remote_reset();
            assert!(!audible());
            assert!(!audible());
        }
        remote_reserve_car(4.);
        assert_eq!(start(1), 0);
        for id in 1..=7 {
            assert_eq!(step(id), 1);
        }
        assert_eq!(step(8), 0);
    }
}
