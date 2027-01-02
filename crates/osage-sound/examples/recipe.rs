// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! cargo run --release -p osage-sound --example recipe -- sound.museeka.json [mono.f32]
use osage_sound::{
    engine::{BLOCK, Engine, Options, RATE},
    recipe::{Command, Recipe},
    scene::Scene,
};
use std::{fs, time::Instant};

const SCENE: &str = r#"{
  "asset":{"version":"2.0","extras":{
    "osageObject":{"version":1,"id":"demo","collisionMaterials":{},"acousticMaterials":{}},
    "osageSound":{"version":0,"contactSounds":{}}}},
  "scene":0,"scenes":[{"nodes":[0],"extras":{"osageSound":{"seconds":8,"seed":6,
    "listener":{"node":["room","ears"]},"reverb":{"secondsT60":[0.5,0.4,0.3]},
    "air":{"celsius":20,"humidityPercent":50}}}}],
  "nodes":[
    {"children":[1,2],"extras":{"osage":{"id":"room"}}},
    {"extras":{"osage":{"id":"ears"}}},
    {"translation":[-2,0,-1],"extras":{"osage":{"id":"bell"},"osageSound":{
      "emitters":[{"id":"body","voice":"tone","params":{"level":0}}]}}}
  ]}"#;

fn main() -> Result<(), String> {
    let mut args = std::env::args().skip(1);
    let source = fs::read_to_string(args.next().ok_or("expected a recipe file")?).map_err(|e| e.to_string())?;
    let start = Instant::now();
    let recipe = Recipe::from_json(&source)?;
    println!("{} bytes, prepare {:?}, {} frames", source.len(), start.elapsed(), recipe.samples().len());
    if let Some(path) = args.next() {
        let bytes: Vec<u8> = recipe.samples().iter().flat_map(|s| s.to_le_bytes()).collect();
        fs::write(path, bytes).map_err(|e| e.to_string())?;
    }
    for use_recipe in [false, true] {
        let mut engine = Engine::new(Scene::from_json(SCENE).map_err(|e| e.to_string())?, Options::default());
        let handle = if use_recipe {
            Some(engine.bind_recipe("room / bell : body", recipe.clone()).ok_or("missing emitter")?)
        } else {
            None
        };
        let mut times = Vec::new();
        let mut energy = [0f64; 2];
        let (mut left, mut right) = ([0.; BLOCK], [0.; BLOCK]);
        for i in 0..3000 {
            if let Some(h) = handle {
                if i % 300 == 0 {
                    assert!(engine.perform(h, Command::Play { note: 60, level: 0.8, speed: 1. }));
                }
                if i % 300 == 80 {
                    assert!(engine.perform(h, Command::Control { level: 0.5, speed: 1.5 }));
                }
                if i % 300 == 260 {
                    assert!(engine.perform(h, Command::Stop));
                }
            }
            let start = Instant::now();
            engine.render(&mut left, &mut right);
            times.push(start.elapsed().as_secs_f64() * 1e6);
            for (ear, block) in [&left, &right].iter().enumerate() {
                energy[ear] += block.iter().map(|s| f64::from(*s).powi(2)).sum::<f64>();
            }
        }
        times.sort_by(f64::total_cmp);
        let over = times.iter().filter(|t| **t > 1e6 * BLOCK as f64 / f64::from(RATE)).count();
        println!(
            "recipe={use_recipe} energy={energy:?} p50={:.2} p99={:.2} us over={over}/3000",
            times[1500], times[2970]
        );
    }
    Ok(())
}
