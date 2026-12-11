// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Drive region updates from the inclusive tick released by an external coordinator.
use std::{
    fs::File,
    io::Read,
    path::Path,
    thread,
    time::{Duration, Instant},
};

use anyhow::{Context, Result, ensure};
use bevy::{
    app::{MainScheduleOrder, PluginsState},
    prelude::{App, Mut, Real, Time, Virtual},
    time::TimeUpdateStrategy,
};
use osage_world_module_api::Tick;

const POLL: Duration = Duration::from_millis(4);

pub(super) fn read(path: &Path) -> Result<u64> {
    (|| -> Result<u64> {
        ensure!(path.metadata()?.is_file(), "expected a regular file");
        let mut raw = String::new();
        // 20 decimal digits plus CRLF. An extra byte detects oversized records.
        File::open(path)?.take(23).read_to_string(&mut raw)?;
        let text = raw.strip_suffix("\r\n").or_else(|| raw.strip_suffix('\n')).unwrap_or(&raw);
        ensure!(
            (1..=20).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_digit()),
            "expected one unsigned decimal tick"
        );
        Ok(text.parse()?)
    })()
    .with_context(|| format!("reading shared region tick from {}", path.display()))
}

pub(super) fn run(mut app: App, path: &Path, tick_hz: u32) -> Result<()> {
    while app.plugins_state() == PluginsState::Adding {
        bevy::tasks::tick_global_task_pools_on_main_thread();
    }
    app.finish();
    app.cleanup();

    let mut released = read(path)?;
    let period = Duration::from_secs_f64(1.0 / f64::from(tick_hz.max(1))).max(Duration::from_nanos(1));
    let elapsed_ns = u128::from(released) * period.as_nanos();
    let elapsed = Duration::new((elapsed_ns / 1_000_000_000) as u64, (elapsed_ns % 1_000_000_000) as u32);
    let world = app.world_mut();
    world.insert_resource(Tick(released));
    world.insert_resource(TimeUpdateStrategy::ManualDuration(period));
    // Prime the first real-time sample so even the first released update has a full delta.
    world.resource_mut::<Time<Real>>().update_with_duration(Duration::ZERO);
    let mut virtual_time = world.resource_mut::<Time<Virtual>>();
    let max_delta = virtual_time.max_delta().max(period);
    virtual_time.set_max_delta(max_delta);
    virtual_time.advance_to(elapsed);
    virtual_time.advance_by(Duration::ZERO);
    let initial_time = virtual_time.as_generic();
    world.insert_resource(initial_time);

    // Run the same ordered startup schedules as Bevy's Main schedule exactly once.
    // Ready is sent after world recovery. A gateway can welcome clients while
    // stopped at this tick; their world-side joins run on the next released step.
    world.resource_scope(|world, mut order: Mut<MainScheduleOrder>| {
        for label in order.startup_labels.drain(..) {
            let _ = world.try_run_schedule(label);
        }
    });
    loop {
        if let Some(exit) = app.should_exit() {
            ensure!(exit.is_success(), "region requested {exit:?}");
            return Ok(());
        }
        let current = read(path)?;
        ensure!(current >= released, "shared region tick regressed from {released} to {current} in {}", path.display());
        released = current;
        if app.world().resource::<Tick>().0 < released {
            let start = tracing::enabled!(tracing::Level::DEBUG).then(Instant::now);
            app.update();
            if let Some(start) = start {
                tracing::debug!(
                    tick = app.world().resource::<Tick>().0,
                    update_us = start.elapsed().as_micros() as u64,
                    "shared region update"
                );
            }
        } else {
            thread::sleep(POLL);
        }
    }
}
