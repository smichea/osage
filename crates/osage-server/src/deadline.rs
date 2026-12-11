// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Opt-in wall pacing outside the region's First-through-Last simulation measurements.
use bevy::{app::MainScheduleOrder, ecs::schedule::ScheduleLabel, prelude::*};
use std::time::{Duration, Instant};

#[derive(ScheduleLabel, Clone, Debug, PartialEq, Eq, Hash)]
struct AwaitRegionTick;

#[derive(Resource)]
struct Deadline {
    period: Duration,
    next: Option<Instant>,
}

impl Deadline {
    fn delay(&mut self, now: Instant) -> Duration {
        let due = self.next.unwrap_or(now);
        // Repay sub-period lateness against the original timeline. After a full missed
        // period, run one tick now and resume normal spacing without a burst of stale ticks.
        let missed_period = now.saturating_duration_since(due) >= self.period;
        let reference = if missed_period { now } else { due };
        self.next = Some(reference + self.period);
        due.saturating_duration_since(now)
    }
}

pub(super) fn install(app: &mut App, period: Duration) {
    app.insert_resource(Deadline { period, next: None }).add_systems(AwaitRegionTick, |world: &mut World| {
        let delay = world.resource_mut::<Deadline>().delay(Instant::now());
        if !delay.is_zero() {
            std::thread::sleep(delay);
        }
    });
    app.world_mut().resource_mut::<MainScheduleOrder>().insert_before(First, AwaitRegionTick);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_standard_runner_starts_once_and_exits_on_the_requested_tick() {
        use bevy::app::{AppExit, ScheduleRunnerPlugin};
        use std::sync::{Arc, Mutex};

        let events = Arc::new(Mutex::new(Vec::new()));
        let mut app = App::new();
        app.add_plugins(MinimalPlugins.set(ScheduleRunnerPlugin::run_loop(Duration::ZERO)));
        install(&mut app, Duration::from_millis(1));
        let started = events.clone();
        app.add_systems(Startup, move || started.lock().unwrap().push(0));
        let updated = events.clone();
        app.add_systems(Update, move |mut count: Local<u8>, mut exit: MessageWriter<AppExit>| {
            *count += 1;
            updated.lock().unwrap().push(*count);
            if *count == 3 {
                exit.write(AppExit::from_code(7));
            }
        });
        assert_eq!(app.run(), AppExit::from_code(7));
        assert_eq!(*events.lock().unwrap(), [0, 1, 2, 3]);
    }

    #[test]
    fn jitter_preserves_phase_and_a_long_overrun_drops_missed_slots() {
        let start = Instant::now();
        let ms = Duration::from_millis;
        let mut clock = Deadline { period: ms(10), next: None };
        assert_eq!(clock.delay(start), Duration::ZERO);
        assert_eq!(clock.delay(start + ms(2)), ms(8));
        // A 2 ms late wake followed by 1 ms of work leaves 7 ms to the original 20 ms deadline.
        assert_eq!(clock.delay(start + ms(13)), ms(7));
        assert_eq!(clock.delay(start + ms(34)), Duration::ZERO);
        assert_eq!(clock.delay(start + ms(35)), ms(5));
        assert_eq!(clock.delay(start + ms(349)), Duration::ZERO);
        assert_eq!(clock.delay(start + ms(350)), ms(9));
    }

    #[test]
    fn an_overslept_wait_allows_only_one_extra_immediate_update() {
        let start = Instant::now();
        let ms = Duration::from_millis;
        let mut clock = Deadline { period: ms(10), next: None };
        assert_eq!(clock.delay(start), Duration::ZERO);
        assert_eq!(clock.delay(start + ms(2)), ms(8));
        // This wait woke 290 ms late. The outstanding tick has now run, and the
        // next update alone can be immediate. Subsequent ticks are paced normally.
        assert_eq!(clock.delay(start + ms(300)), Duration::ZERO);
        assert_eq!(clock.delay(start + ms(301)), ms(9));
        assert_eq!(clock.delay(start + ms(311)), ms(9));
    }
}
