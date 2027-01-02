// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Opt-in measurements on the ordinary native input, replica and camera path.
use bevy::prelude::*;
use osage_render::frame_events::RunClock;
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{BufWriter, Write},
    path::Path,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

use crate::{light::WalkerId, street::Placed, walker::Me};

#[derive(Resource, Clone)]
pub struct WalkTrace {
    writer: Arc<Mutex<Option<BufWriter<File>>>>,
    clock: RunClock,
}

impl WalkTrace {
    pub fn create(path: &Path) -> std::io::Result<Self> {
        File::create(path)
            .map(|file| Self { writer: Arc::new(Mutex::new(Some(BufWriter::new(file)))), clock: RunClock::new() })
    }

    pub fn row(&self, value: Value) {
        let observed = std::time::Instant::now();
        let mut value = value;
        // Record local observation time before writer contention.
        // This establishes neither simulation order nor presentation time.
        // Leave unavailable timestamps absent and preserve existing fields.
        if let Value::Object(fields) = &mut value
            && let Some(ns) = self.clock.elapsed_ns(observed)
        {
            fields.entry("observed_ns").or_insert(Value::from(ns));
        }
        let mut out = self.writer.lock().unwrap();
        if let Some(file) = out.as_mut()
            && let Err(error) = writeln!(file, "{value}").and_then(|_| file.flush())
        {
            error!("paris: walk trace closed: {error}");
            *out = None;
        }
    }
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_micros() as u64
}

pub fn frame(
    me: Res<Me>,
    actor: Res<WalkerId>,
    placed: Res<Placed>,
    trace: Res<WalkTrace>,
    cameras: Query<&Transform, With<osage_render::OsageCamera>>,
) {
    if let (Some(actor), Some(sequence)) = (actor.0, me.network_input) {
        let us = now();
        trace.row(json!({"frame":us, "entity":actor, "feet":me.feet.to_array(), "eyes":cameras.single().ok().map(|camera| camera.translation.to_array()), "input":sequence,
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

#[cfg(test)]
mod tests {
    use super::WalkTrace;
    use serde_json::{Value, json};
    use std::{env, fs, io, path::PathBuf, process};

    struct TraceDir(PathBuf);

    impl TraceDir {
        fn create() -> io::Result<Self> {
            let root = env::temp_dir();
            let pid = process::id();
            for suffix in 0..1024 {
                let path = root.join(format!("osage-walk-trace-{pid}-{suffix}"));
                let mut builder = fs::DirBuilder::new();
                #[cfg(unix)]
                {
                    use std::os::unix::fs::DirBuilderExt;
                    builder.mode(0o700);
                }
                match builder.create(&path) {
                    Ok(()) => return Ok(Self(path)),
                    Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
                    Err(error) => return Err(error),
                }
            }
            Err(io::Error::new(io::ErrorKind::AlreadyExists, "no available private trace directory"))
        }
    }

    impl Drop for TraceDir {
        fn drop(&mut self) {
            let _ = fs::remove_file(self.0.join("trace.jsonl"));
            let _ = fs::remove_dir(&self.0);
        }
    }

    #[test]
    fn cloned_writers_preserve_rows_and_order_observations() {
        let dir = TraceDir::create().unwrap();
        let path = dir.0.join("trace.jsonl");
        let explicit = json!({"input": 44, "observed_ns": 123456789});
        let array = json!(["event", 7, {"input": 45}]);

        {
            let trace = WalkTrace::create(&path).unwrap();
            let other = trace.clone();

            trace.row(json!({"controller": 1700000000000001_u64, "input": 41}));
            other.row(json!({"frame": 1700000000000002_u64, "input": 42}));
            trace.row(json!({"server": 1700000000000003_u64, "input": 43}));
            other.row(explicit.clone());
            trace.row(array.clone());
            other.row(json!("marker"));
            trace.row(Value::Null);
        }

        let contents = fs::read_to_string(&path).unwrap();
        let rows: Vec<Value> = contents.lines().map(|line| serde_json::from_str(line).unwrap()).collect();

        assert_eq!(rows.len(), 7);
        let mut previous = None;
        for (index, key) in ["controller", "frame", "server"].iter().enumerate() {
            let row = &rows[index];
            assert_eq!(row[*key], json!(1700000000000001_u64 + index as u64));
            assert_eq!(row["input"], json!(41 + index));
            let observed = row["observed_ns"].as_u64().expect("numeric observation");
            if let Some(earlier) = previous {
                assert!(observed >= earlier);
            }
            previous = Some(observed);
        }

        assert_eq!(rows[3], explicit);
        assert_eq!(rows[4], array);
        assert_eq!(rows[5], json!("marker"));
        assert_eq!(rows[6], Value::Null);
    }
}
