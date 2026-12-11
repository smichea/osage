// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Opt-in measurements on the ordinary native input, replica and camera path.
use bevy::prelude::*;
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use crate::{light::WalkerId, street::Placed, walker::Me};

#[derive(Resource)]
pub struct WalkTrace(Option<BufWriter<File>>);

impl WalkTrace {
    pub fn create(path: &Path) -> std::io::Result<Self> {
        File::create(path).map(|file| Self(Some(BufWriter::new(file))))
    }

    pub fn row(&mut self, value: Value) {
        if let Some(file) = self.0.as_mut()
            && let Err(error) = writeln!(file, "{value}").and_then(|_| file.flush())
        {
            error!("paris: walk trace closed: {error}");
            self.0 = None;
        }
    }
}

pub fn frame(me: Res<Me>, actor: Res<WalkerId>, placed: Res<Placed>, mut trace: ResMut<WalkTrace>) {
    if let (Some(actor), Some(prediction)) = (actor.0, me.prediction.as_ref()) {
        let us = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as u64;
        trace.row(json!({"frame":us, "entity":actor, "feet":me.feet.to_array(), "input":prediction.last_predicted(),
                         "forward":me.stride.forward, "right":me.stride.right, "placed":placed.ready}));
    }
}

/// An explicit rate limit for reproducing the same rendering cadence in walk trials.
#[derive(Resource)]
pub struct RenderPeriod(pub std::time::Duration);

pub fn limit_render(period: Res<RenderPeriod>, mut previous: Local<Option<std::time::Instant>>) {
    if let Some(last) = *previous {
        std::thread::sleep(period.0.saturating_sub(last.elapsed()));
    }
    *previous = Some(std::time::Instant::now());
}
