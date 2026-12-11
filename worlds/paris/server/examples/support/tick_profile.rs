// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional Linux scheduler counters for the region and its Bevy pools.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    time::Instant,
};

pub fn pin_server() -> Result<()> {
    if let Some(cpus) = std::env::var_os("OSAGE_CORRIDOR_SERVER_CPUS") {
        let tid = fs::read_link("/proc/thread-self")?;
        let output = std::process::Command::new("taskset")
            .args(["--pid", "--cpu-list"])
            .arg(cpus)
            .arg(tid.file_name().context("region thread ID")?)
            .output()?;
        ensure!(output.status.success(), "pinning region: {}", String::from_utf8_lossy(&output.stderr));
    }
    Ok(())
}

#[derive(Clone, Copy, Default)]
pub struct Cpu {
    sampling_us: u64,
    main_run_ns: u64,
    main_wait_ns: u64,
    pool_run_ns: u64,
    pool_wait_ns: u64,
}

impl Cpu {
    fn difference(self, before: Self) -> Self {
        Self {
            sampling_us: before.sampling_us,
            main_run_ns: self.main_run_ns.saturating_sub(before.main_run_ns),
            main_wait_ns: self.main_wait_ns.saturating_sub(before.main_wait_ns),
            pool_run_ns: self.pool_run_ns.saturating_sub(before.pool_run_ns),
            pool_wait_ns: self.pool_wait_ns.saturating_sub(before.pool_wait_ns),
        }
    }
}

struct Counter {
    file: File,
    main: bool,
}

impl Counter {
    #[cfg(target_os = "linux")]
    fn read(&self) -> Result<(u64, u64)> {
        use std::os::unix::fs::FileExt;
        let mut buf = [0; 128];
        let size = self.file.read_at(&mut buf, 0)?;
        let mut words = std::str::from_utf8(&buf[..size])?.split_whitespace();
        Ok((
            words.next().context("schedstat runtime")?.parse()?,
            words.next().context("schedstat runqueue wait")?.parse()?,
        ))
    }
    #[cfg(not(target_os = "linux"))]
    fn read(&self) -> Result<(u64, u64)> {
        anyhow::bail!("Linux schedstat is required")
    }
}

pub struct Timer {
    counters: Vec<Counter>,
    before: Cpu,
    start: Instant,
    profile: bool,
}

impl Timer {
    pub fn new() -> Self {
        Self {
            counters: Vec::new(),
            before: Cpu::default(),
            start: Instant::now(),
            profile: std::env::var_os("OSAGE_CORRIDOR_PROFILE_TICKS").is_some(),
        }
    }

    fn read(&self) -> Result<Cpu> {
        let mut cpu = Cpu::default();
        for counter in &self.counters {
            let (runtime, wait) = counter.read()?;
            if counter.main {
                cpu.main_run_ns = runtime;
                cpu.main_wait_ns = wait;
            } else {
                cpu.pool_run_ns += runtime;
                cpu.pool_wait_ns += wait;
            }
        }
        Ok(cpu)
    }

    pub fn begin(&mut self) -> Result<()> {
        if self.profile && self.counters.is_empty() {
            let current = fs::read_link("/proc/thread-self")?;
            let current = current.file_name().context("region thread ID")?;
            for entry in fs::read_dir("/proc/self/task")? {
                let entry = entry?;
                let main = entry.file_name() == current;
                let name = fs::read_to_string(entry.path().join("comm"))?;
                if main || ["Compute Task", "Async Compute", "IO Task Pool"].iter().any(|p| name.starts_with(p)) {
                    self.counters.push(Counter { file: File::open(entry.path().join("schedstat"))?, main });
                }
            }
            ensure!(self.counters.len() >= 2 && self.counters.iter().any(|c| c.main), "missing region/Bevy counters");
        }
        let before = Instant::now();
        self.before = self.read()?;
        self.start = Instant::now();
        self.before.sampling_us = self.start.duration_since(before).as_micros() as u64;
        Ok(())
    }

    pub fn end(&self) -> Result<(Instant, u64, Cpu)> {
        let end = Instant::now();
        let mut cpu = self.read()?.difference(self.before);
        cpu.sampling_us += end.elapsed().as_micros() as u64;
        Ok((end, end.duration_since(self.start).as_micros() as u64, cpu))
    }
}

pub fn summarise(ticks: &[&super::TickSample], seconds: f64) -> Value {
    fn pct(mut values: Vec<u64>) -> Value {
        if values.is_empty() {
            return Value::Null;
        }
        values.sort_unstable();
        let at = |p: usize| values[(p * values.len()).div_ceil(100) - 1];
        json!({"p50":at(50),"p95":at(95),"p99":at(99),"max":values.last()})
    }
    let gaps = ticks.windows(2).map(|w| w[1].end.duration_since(w[0].end).as_micros() as u64).collect::<Vec<_>>();
    let span = ticks.first().zip(ticks.last()).map(|(a, b)| b.end.duration_since(a.end).as_micros() as u64);
    let mut report = json!({"ticks_per_s":ticks.len() as f64/seconds,"end_to_end_period_us":pct(gaps),
                            "first_to_last_us":span});
    if std::env::var_os("OSAGE_CORRIDOR_PROFILE_TICKS").is_some() {
        let values = |get: fn(&super::TickSample) -> u64| pct(ticks.iter().map(|t| get(t)).collect());
        report["counter_read_wall_us"] = values(|t| t.cpu.sampling_us);
        report["ticks_us_columns"] = json!([
            "wall",
            "region_cpu",
            "region_runqueue",
            "bevy_pool_cpu",
            "bevy_pool_runqueue",
            "counter_read_wall"
        ]);
        report["region_thread_cpu_us"] = values(|t| t.cpu.main_run_ns / 1000);
        report["region_thread_runqueue_us"] = values(|t| t.cpu.main_wait_ns / 1000);
        report["bevy_workers_cpu_us"] = values(|t| t.cpu.pool_run_ns / 1000);
        report["bevy_workers_runqueue_us"] = values(|t| t.cpu.pool_wait_ns / 1000);
        report["region_and_workers_cpu_us"] = values(|t| (t.cpu.main_run_ns + t.cpu.pool_run_ns) / 1000);
        report["region_thread_remaining_wall_us"] =
            values(|t| t.elapsed_us.saturating_sub((t.cpu.main_run_ns + t.cpu.main_wait_ns) / 1000));
        // Retain measurements from the same tick for each outlier; percentiles cannot be subtracted.
        report["ticks_us"] = json!(
            ticks
                .iter()
                .map(|t| [
                    t.elapsed_us,
                    t.cpu.main_run_ns / 1000,
                    t.cpu.main_wait_ns / 1000,
                    t.cpu.pool_run_ns / 1000,
                    t.cpu.pool_wait_ns / 1000,
                    t.cpu.sampling_us
                ])
                .collect::<Vec<_>>()
        );
    }
    report
}
