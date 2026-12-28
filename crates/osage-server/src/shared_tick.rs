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

// Measured only for the opt-in debug trace. The gap also includes writing
// the previous event, scheduler delays and checking for a region exit.
struct LoopTiming {
    previous_end: Instant,
    reads: u64,
    reading: Duration,
    sleeping: Duration,
}

impl LoopTiming {
    fn new(previous_end: Instant) -> Self {
        Self { previous_end, reads: 0, reading: Duration::ZERO, sleeping: Duration::ZERO }
    }

    fn finish(&mut self, tick: u64, released: u64, members: usize, start: Instant, end: Instant, wall: (u64, u64)) {
        let update = end.duration_since(start);
        tracing::debug!(
            tick,
            update_us = update.as_micros() as u64,
            released,
            members,
            begin_us = wall.0,
            end_us = wall.1,
            update_ns = update.as_nanos() as u64,
            gap_ns = start.duration_since(self.previous_end).as_nanos() as u64,
            clock_reads = self.reads,
            read_ns = self.reading.as_nanos() as u64,
            sleep_ns = self.sleeping.as_nanos() as u64,
            "shared region update"
        );
        *self = Self::new(end);
    }
}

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

#[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
#[derive(Default)]
struct Contraction {
    lower_empty_floor: bool,
    peak: usize,
    members: usize,
    consecutive: u8,
    cooldown: u8,
}

#[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
impl Contraction {
    fn sample(&mut self, used: usize, free: usize, members: usize, caught_up: bool) -> bool {
        let floor = if self.lower_empty_floor && members == 0 { 3 } else { 4 } * 1024 * 1024;
        if self.cooldown > 0 {
            self.cooldown -= 1;
            return false;
        }
        if used > self.peak {
            self.peak = used;
            self.members = members;
        }
        let drop = self.peak - used;
        if !caught_up
            || self.members == 0
            || members > self.members / 2
            || drop < floor
            || drop < self.peak.div_ceil(3)
            || free < floor
        {
            self.consecutive = 0;
            return false;
        }
        self.consecutive += 1;
        if self.consecutive < 2 {
            return false;
        }
        *self = Self { cooldown: 30, lower_empty_floor: self.lower_empty_floor, ..Self::default() };
        true
    }
}

#[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
enum HeapProbe {
    Observe,
    Fixed(u64),
    Adaptive(Contraction),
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
    #[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
    let mut heap = match std::env::var("OSAGE_REGION_HEAP").as_deref() {
        Ok("observe") => Some(HeapProbe::Observe),
        Ok("adaptive-empty") => {
            Some(HeapProbe::Adaptive(Contraction { lower_empty_floor: true, ..Contraction::default() }))
        }
        Ok("adaptive") => Some(HeapProbe::Adaptive(Contraction::default())),
        Ok("trim") => Some(HeapProbe::Fixed(std::env::var("OSAGE_REGION_TRIM_TICK")?.parse::<u64>()?)),
        Err(std::env::VarError::NotPresent) => None,
        _ => anyhow::bail!("OSAGE_REGION_HEAP expects observe, trim, adaptive or adaptive-empty"),
    };
    let mut timing = tracing::enabled!(tracing::Level::DEBUG).then(|| LoopTiming::new(Instant::now()));
    loop {
        if let Some(exit) = app.should_exit() {
            ensure!(exit.is_success(), "region requested {exit:?}");
            return Ok(());
        }
        let sampling = timing.as_ref().map(|_| Instant::now());
        let current = read(path)?;
        if let (Some(timing), Some(start)) = (&mut timing, sampling) {
            timing.reads += 1;
            timing.reading += start.elapsed();
        }
        ensure!(current >= released, "shared region tick regressed from {released} to {current} in {}", path.display());
        released = current;
        if app.world().resource::<Tick>().0 < released {
            let start = timing.as_ref().map(|_| (crate::now_us(), Instant::now()));
            app.update();
            #[cfg(all(feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
            if let Some(probe) = &mut heap {
                let tick = app.world().resource::<Tick>().0;
                let hz = u64::from(tick_hz.max(1));
                let mut trim = matches!(probe, HeapProbe::Fixed(at) if *at == tick);
                if tick % hz == hz / 2 {
                    // SAFETY: glibc returns a statistics snapshot by value.
                    let stats = unsafe { libc::mallinfo2() };
                    let (views, stale, subscriptions) = crate::region::view_counts(app.world());
                    tracing::debug!(
                        tick,
                        views,
                        stale,
                        subscriptions,
                        allocated = stats.uordblks,
                        free = stats.fordblks,
                        mapped = stats.hblkhd,
                        "region heap sample"
                    );
                    if let HeapProbe::Adaptive(state) = probe {
                        trim = state.sample(
                            stats.uordblks.saturating_add(stats.hblkhd),
                            stats.fordblks,
                            crate::region::admitted_sessions(app.world()),
                            released == tick,
                        );
                    }
                }
                if trim {
                    let before = Instant::now();
                    // SAFETY: glibc takes only the amount of padding to retain.
                    let released_pages = unsafe { libc::malloc_trim(0) };
                    tracing::debug!(
                        tick,
                        released_pages,
                        trim_ns = before.elapsed().as_nanos() as u64,
                        "region heap trim"
                    );
                }
            }
            if let (Some(timing), Some((begin_us, start))) = (&mut timing, start) {
                let end = Instant::now();
                let end_us = crate::now_us();
                timing.finish(
                    app.world().resource::<Tick>().0,
                    released,
                    crate::region::admitted_sessions(app.world()),
                    start,
                    end,
                    (begin_us, end_us),
                );
            }
        } else {
            let start = timing.as_ref().map(|_| Instant::now());
            thread::sleep(POLL);
            if let (Some(timing), Some(start)) = (&mut timing, start) {
                timing.sleeping += start.elapsed();
            }
        }
    }
}

#[cfg(all(test, feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
#[test]
fn contraction_requires_a_sustained_idle_drop_and_rearms_after_cooldown() {
    const M: usize = 1024 * 1024;
    let mut state = Contraction::default();
    let low = |s: &mut Contraction| s.sample(8 * M, 4 * M, 16, true);
    assert!(!state.sample(12 * M, 0, 32, true));
    for (used, free, clients, ready) in [
        (8 * M + 1, 4 * M, 16, true),
        (8 * M, 4 * M - 1, 16, true),
        (8 * M, 4 * M, 17, true),
        (8 * M, 4 * M, 16, false),
    ] {
        assert!(!low(&mut state));
        assert!(!state.sample(used, free, clients, ready));
    }
    assert!(!low(&mut state));
    assert!(low(&mut state));
    for _ in 0..30 {
        assert!(!state.sample(20 * M, 4 * M, 64, true));
    }
    assert!(!low(&mut state));
    assert!(!low(&mut state));
    assert!(!state.sample(20 * M, 4 * M, 64, true));
    assert!(!low(&mut state));
    assert!(low(&mut state));
}

#[cfg(all(test, feature = "region-heap-probe", target_os = "linux", target_env = "gnu"))]
#[test]
fn lower_floor_requires_an_empty_region_and_survives_cooldown() {
    const M: usize = 1024 * 1024;
    for enabled in [false, true] {
        let mut state = Contraction { lower_empty_floor: enabled, ..Default::default() };
        for _ in 0..2 {
            assert!(!state.sample(6 * M, 0, 16, true));
            for _ in 0..2 {
                assert!(!state.sample(3 * M, 3 * M, 1, true));
                assert!(!state.sample(3 * M + 1, 3 * M, 0, true));
                assert!(!state.sample(3 * M, 3 * M - 1, 0, true));
            }
            assert!(!state.sample(3 * M, 3 * M, 0, true));
            assert_eq!(state.sample(3 * M, 3 * M, 0, true), enabled);
            for _ in 0..30 {
                assert!(!state.sample(3 * M, 3 * M, 0, true));
            }
        }
    }
}
