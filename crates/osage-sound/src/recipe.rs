// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Museeka v1. Validate and prepare one mono take off the render path.
//! A performance changes pitch, speed and level before Osage carries the
//! source to the two ears. See research/sound-recipes.md.

use crate::engine::RATE;
use serde_json::Value;
use std::{f64::consts::TAU, sync::Arc};

const HZ: f64 = RATE as f64;
const OVERLAP: usize = 960;
const MAX_NOTES: usize = 12;

#[derive(Clone)]
pub struct Recipe {
    samples: Arc<[f32]>,
    looping: bool,
    variation: f64,
    seed: u32,
}

fn number(value: &Value, key: &str, low: f64, high: f64) -> Result<f64, String> {
    value[key].as_f64().filter(|x| (low..=high).contains(x)).ok_or_else(|| format!("invalid {key}"))
}

struct Mode {
    x: f64,
    y: f64,
    a: f64,
    b: f64,
}

impl Mode {
    fn next(&mut self) -> f64 {
        let next = self.a * self.x - self.b * self.y;
        self.y = self.x;
        self.x = next;
        next
    }
}

fn mix(layer: &Value, mut seed: u32, out: &mut [f32]) -> Result<(), String> {
    let hz = number(layer, "hz", 20., 4000.)?;
    let mut gain = number(layer, "gain", 0., 1.)?;
    let attack = (HZ * number(layer, "attack", 0., 2.)?).max(1.);
    let decay = number(layer, "decay", 0., 8.)?;
    let color = number(layer, "color", 0., 1.)?;
    let kind = layer["kind"].as_str().ok_or("missing kind")?;
    if layer.as_object().map(|o| o.len()) != Some(if kind == "sample" { 7 } else { 6 }) {
        return Err("invalid layer fields".into());
    }
    let w = TAU * hz / HZ;
    let mut next: Box<dyn FnMut(usize) -> f64> = match kind {
        "bar" | "string" => {
            let ratios: &[f64] = if kind == "bar" { &[1., 2.76, 5.4, 8.9] } else { &[1., 2., 3., 4., 5., 6.] };
            let mut modes = Vec::new();
            for (i, &r) in ratios.iter().enumerate() {
                if r * hz >= HZ / 2. {
                    break;
                }
                let loss = if decay == 0. { 1. } else { (-3. * (1. + i as f64 * 0.52) / (HZ * decay)).exp() };
                let strength = if i == 0 { 1. } else { color / (i as f64 + 0.35) };
                modes.push(Mode { x: 0., y: -(w * r).sin() * strength, a: 2. * loss * (w * r).cos(), b: loss * loss });
            }
            Box::new(move |_| modes.iter_mut().map(Mode::next).sum::<f64>() * 0.55)
        }
        "sample" => {
            let text = layer["pcm"].as_str().ok_or("missing pcm")?;
            if !(8..=960000).contains(&text.len())
                || !text.len().is_multiple_of(4)
                || !text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            {
                return Err("invalid pcm".into());
            }
            let samples: Vec<f64> = (0..text.len())
                .step_by(4)
                .map(|i| f64::from(u16::from_str_radix(&text[i..i + 4], 16).expect("four hex digits") as i16) / 32768.)
                .collect();
            Box::new(move |i| {
                let p = i as f64 * hz / 261.63;
                let j = p as usize;
                samples.get(j).copied().unwrap_or(0.) * (1. - p.fract())
                    + samples.get(j + 1).copied().unwrap_or(0.) * p.fract()
            })
        }
        "noise" => {
            let mut low = 0.;
            let pole = 1. - (-w).exp();
            Box::new(move |i| {
                seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                low += pole * (f64::from(seed) / 2147483648. - 1. - low);
                low * (1. + color * (i as f64 * TAU * 1.3 / HZ).sin() * 0.5)
            })
        }
        "triangle" => Box::new(move |i| 4. / TAU * (w * i as f64).sin().asin()),
        "sine" => Box::new(move |i| (w * i as f64).sin()),
        _ => return Err("invalid kind".into()),
    };
    let loss = if decay == 0. || matches!(kind, "bar" | "string") { 1. } else { (-3. / (HZ * decay)).exp() };
    for (i, sample) in out.iter_mut().enumerate() {
        *sample = (f64::from(*sample) + next(i) * gain * (i as f64 / attack).min(1.)) as f32;
        gain *= loss;
    }
    Ok(())
}

impl Recipe {
    pub fn from_json(text: &str) -> Result<Self, String> {
        if text.len() > 4_000_000 {
            return Err("recipe too large".into());
        }
        let r: Value = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if r.as_object().map(|o| o.len()) != Some(10)
            || r["format"] != "museeka/1"
            || !matches!(
                r["category"].as_str(),
                Some("instrument" | "impact" | "nature" | "machine" | "signal" | "texture")
            )
            || !(1..=80).contains(&r["name"].as_str().unwrap_or("").trim().encode_utf16().count())
            || !matches!(r["mode"].as_str(), Some("shot" | "loop" | "instrument"))
        {
            return Err("invalid recipe header".into());
        }
        let looping = r["mode"] == "loop";
        let n = (HZ * number(&r, "seconds", 0.1, 5.)?).round() as usize;
        let seed = number(&r, "seed", 1., 2147483647.)?;
        if seed.fract() != 0. {
            return Err("invalid seed".into());
        }
        let seed = seed as u32;
        let variation = number(&r, "variation", 0., 1.)?;
        let pole = 1. - (-TAU * number(&r, "cutoff", 80., 20000.)? / HZ).exp();
        let echo = number(&r, "echo", 0., 1.)?;
        let layers = r["layers"].as_array().filter(|v| (1..=4).contains(&v.len())).ok_or("invalid layers")?;
        let mut data = vec![0f32; n + if looping { OVERLAP } else { 0 }];
        for (i, l) in layers.iter().enumerate() {
            mix(l, seed + i as u32, &mut data)?;
        }
        let mut low = 0.;
        for i in 0..data.len() {
            low += pole * (f64::from(data[i]) - low);
            let delay = if i >= 8640 { f64::from(data[i - 8640]) * echo * 0.65 } else { 0. };
            data[i] = (low * 0.66 + delay).tanh() as f32;
            if !looping {
                data[i] *= ((n - 1 - i) as f32 / 480.).min(1.);
            }
        }
        if looping {
            for i in 0..OVERLAP {
                let t = i as f32 / OVERLAP as f32;
                data[i] = data[i + n] * (1. - t) + data[i] * t;
            }
        }
        data.truncate(n);
        Ok(Self { samples: data.into(), looping, variation, seed })
    }

    pub fn samples(&self) -> &[f32] {
        &self.samples
    }
}

/// Notes are MIDI key numbers relative to middle C. Control applies to
/// all active notes on this emitter. Speed 1 keeps the recorded pitch.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Command {
    Play { note: u8, level: f32, speed: f32 },
    Control { level: f32, speed: f32 },
    Release(u8),
    Stop,
}

#[derive(Clone, Copy, Default)]
struct Note {
    key: u8,
    pos: f64,
    pitch: f64,
    level: f32,
    target: f32,
    speed: f32,
    goal: f32,
    releasing: bool,
}

pub(crate) struct Player {
    recipe: Recipe,
    notes: [Option<Note>; MAX_NOTES],
    oldest: usize,
    variation: u32,
}

impl Player {
    pub(crate) fn new(recipe: Recipe) -> Self {
        Self { recipe, notes: [None; MAX_NOTES], oldest: 0, variation: 0 }
    }

    pub(crate) fn command(&mut self, command: Command) -> bool {
        let valid = |level: f32, speed: f32| (0.0..=1.0).contains(&level) && (0.25..=3.0).contains(&speed);
        match command {
            Command::Play { note, level, speed } if note <= 127 && valid(level, speed) => {
                if self.recipe.looping {
                    self.command(Command::Stop);
                }
                let i = self.notes.iter().position(Option::is_none).unwrap_or(self.oldest);
                self.oldest = (i + 1) % MAX_NOTES;
                self.recipe.seed = self.recipe.seed.wrapping_mul(1664525).wrapping_add(1013904223);
                self.variation = (self.variation + 1 + (self.recipe.seed >> 30)) % 5;
                let semitones = f64::from(note) - 60. + (f64::from(self.variation) - 2.) * self.recipe.variation;
                self.notes[i] = Some(Note {
                    key: note,
                    pitch: 2f64.powf(semitones / 12.),
                    target: level,
                    speed,
                    goal: speed,
                    ..Note::default()
                });
            }
            Command::Control { level, speed } if valid(level, speed) => {
                for note in self.notes.iter_mut().flatten().filter(|n| !n.releasing) {
                    note.target = level;
                    note.goal = speed;
                }
            }
            Command::Release(_) | Command::Stop => {
                for note in self.notes.iter_mut().flatten() {
                    if matches!(command, Command::Stop) || command == Command::Release(note.key) {
                        note.target = 0.;
                        note.releasing = true;
                    }
                }
            }
            _ => return false,
        }
        true
    }

    pub(crate) fn render(&mut self, out: &mut [f32]) {
        out.fill(0.);
        let data = &self.recipe.samples;
        for slot in &mut self.notes {
            let Some(v) = slot else { continue };
            for sample in out.iter_mut() {
                if v.pos >= data.len() as f64 {
                    if !self.recipe.looping {
                        *slot = None;
                        break;
                    }
                    v.pos %= data.len() as f64;
                }
                let i = v.pos as usize;
                let b = data.get(i + 1).copied().unwrap_or(if self.recipe.looping { data[0] } else { 0. });
                v.level += (v.target - v.level) * 0.005;
                v.speed += (v.goal - v.speed) * 0.002;
                *sample += (data[i] + (b - data[i]) * v.pos.fract() as f32) * v.level;
                v.pos += v.pitch * f64::from(v.speed);
                if v.releasing && v.level < 0.00001 {
                    *slot = None;
                    break;
                }
            }
        }
        for sample in out {
            *sample = sample.clamp(-1., 1.);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const TONE: &str = r#"{"format":"museeka/1","name":"A","category":"signal","mode":"loop","seed":17,"seconds":0.1,"cutoff":9000,"variation":0,"echo":0,"layers":[{"kind":"sine","hz":440,"gain":0.8,"attack":0,"decay":0,"color":0.5}]}"#;
    fn play(note: u8) -> Command {
        Command::Play { note, level: 0.8, speed: 1. }
    }
    #[test]
    fn invalid_input_cannot_allocate_an_unbounded_take() {
        for (from, to) in [
            ("0.1", "1e30"),
            ("sine", "sample"),
            ("sine", "unknown"),
            ("museeka/1", "museeka/2"),
            ("440", "-2"),
            ("440", "null"),
        ] {
            assert!(Recipe::from_json(&TONE.replace(from, to)).is_err());
        }
        let tiny = TONE.replace("sine", "bar").replace("\"decay\":0", "\"decay\":1e-30");
        assert!(Recipe::from_json(&tiny).unwrap().samples().iter().all(|s| s.is_finite()));
    }
    #[test]
    fn loop_controls_and_release() {
        let mut p = Player::new(Recipe::from_json(TONE).unwrap());
        let mut out = [0.; 4800];
        p.render(&mut out);
        assert!(out.iter().all(|&s| s == 0.));
        assert!(!p.command(Command::Control { level: f32::NAN, speed: 1. }));
        assert!(p.command(play(60)));
        p.render(&mut out);
        let crossings = |x: &[f32]| x.windows(2).filter(|ab| ab[0] < 0. && ab[1] >= 0.).count();
        assert!((42..=46).contains(&crossings(&out)));
        assert!(p.command(Command::Control { level: 0.4, speed: 2. }));
        p.render(&mut out);
        p.render(&mut out);
        assert!((86..=90).contains(&crossings(&out)));
        assert!(out.iter().all(|s| s.abs() < 0.25));
        p.command(Command::Release(60));
        p.render(&mut out);
        assert!(out[3000..].iter().all(|&s| s == 0.));
    }
    #[test]
    fn shot_and_polyphony_are_bounded() {
        let mut p = Player::new(Recipe::from_json(&TONE.replace("loop", "shot")).unwrap());
        for _ in 0..30 {
            p.command(play(72));
        }
        let mut out = [0.; 4800];
        p.render(&mut out);
        assert!(out.iter().all(|v| v.abs() <= 1.));
        assert!(out[..2400].iter().any(|s| s.abs() > 0.1));
        assert!(out[2400..].iter().all(|&s| s == 0.));
    }
}
