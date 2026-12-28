// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use crate::{Date, civil::*};

fn time(second: u32) -> Time {
    Time { hour: (second / 3600) as u8, minute: (second / 60 % 60) as u8, second: (second % 60) as u8 }
}
fn local(second: u32, offset_seconds: Option<i32>) -> Moment {
    Moment::Local { time: time(second), offset_seconds }
}
fn utc(date: Date, second: u32) -> Moment {
    Moment::Utc { date, time: time(second) }
}
fn paris(spring: bool) -> Rules {
    let (date, before, after) = if spring {
        (Date { year: 2025, month: 3, day: 30 }, 3600, 7200)
    } else {
        (Date { year: 2025, month: 10, day: 26 }, 7200, 3600)
    };
    Rules {
        zone: "Europe/Paris".into(),
        edition: "2026e".into(),
        date,
        initial_offset_seconds: before,
        changes: vec![Change { at: Utc { date, time: time(3600) }, offset_seconds: after }],
    }
}

#[test]
fn the_two_paris_days_cover_every_local_second_with_the_right_multiplicity() {
    for spring in [false, true] {
        let rules = paris(spring);
        let day = Day::new(&rules).unwrap();
        let length = if spring { 23 * 3600 } else { 25 * 3600 };
        let clock = Clock::new(day.clone(), local(0, None), 1, length).unwrap();
        assert_eq!(Clock::new(day.clone(), local(0, None), 1, length + 1), Err(Error::InvalidDuration));
        assert_eq!(clock.at(length), None);
        let mut counts = vec![0; 86400];
        for t in 0..length {
            let Label { instant: i, sub_tick } = clock.at(t).unwrap();
            assert_eq!(sub_tick, 0);
            let wall =
                usize::from(i.local.hour) * 3600 + usize::from(i.local.minute) * 60 + usize::from(i.local.second);
            counts[wall] += 1;
            let universal = Moment::Utc { date: i.utc.date, time: i.utc.time };
            assert_eq!(clock.tick_of(universal), Ok(t));
            assert_eq!(clock.tick_of(local(wall as u32, Some(i.offset_seconds))), Ok(t));
            assert_eq!(day.resolve(universal), Ok(i));
        }
        for (s, count) in counts.into_iter().enumerate() {
            let moment = local(s as u32, None);
            if (7200..10800).contains(&s) {
                if spring {
                    assert_eq!(count, 0);
                    assert_eq!(day.resolve(moment), Err(Error::Gap));
                    assert_eq!(day.resolve(local(s as u32, Some(3600))), Err(Error::Gap));
                } else {
                    assert_eq!(count, 2);
                    assert_eq!(day.resolve(moment), Err(Error::Overlap { offsets: vec![7200, 3600] }));
                    let early = clock.tick_of(local(s as u32, Some(7200))).unwrap();
                    let late = clock.tick_of(local(s as u32, Some(3600))).unwrap();
                    assert_eq!(late - early, 3600);
                }
            } else {
                assert_eq!(count, 1);
                assert_eq!(day.resolve(moment).unwrap().local, time(s as u32));
            }
        }
        assert_eq!(day.resolve(local(1, Some(0))), Err(Error::OffsetMismatch));
        assert_eq!(day.resolve(utc(rules.date, 3600)).unwrap().offset_seconds, rules.changes[0].offset_seconds);
    }
}

#[test]
fn the_clock_preserves_subseconds_and_rejects_elapsed_time_outside_this_local_day() {
    let day = Day::new(&paris(false)).unwrap();
    let at = local(10799, Some(7200));
    for hz in [1, 7, 30, 60, u32::MAX] {
        let step = u64::from(hz);
        let c = Clock::new(day.clone(), at, hz, step + 1).unwrap();
        assert_eq!(c.at(step - 1).unwrap().sub_tick, hz - 1);
        assert_eq!(c.at(step - 1).unwrap().instant.local, time(10799));
        assert_eq!(c.at(step).unwrap().instant.local, time(7200));
        assert_eq!(c.at(step).unwrap().sub_tick, 0);
        assert_eq!(c.tick_of(local(7200, Some(3600))), Ok(step));
        assert_eq!(c.tick_of(local(10799, Some(3600))), Ok(step * 3600));
        assert_eq!(c.tick_of(local(10798, Some(7200))), Err(Error::BeforeStart));
        assert_eq!(c.tick_offset(local(10798, Some(7200))), Ok(-i64::from(hz)));
        assert_eq!(c.tick_offset(local(7200, Some(3600))), Ok(i64::from(hz)));
        assert_eq!(c.tick_offset(local(0, None)), Ok(-10799 * i64::from(hz)));
        assert_eq!(Clock::new(day.clone(), at, hz, u64::MAX), Err(Error::InvalidDuration));
    }
    assert_eq!(Clock::new(day.clone(), at, 0, 1), Err(Error::InvalidDuration));
    assert_eq!(Clock::new(day, at, 1, 0), Err(Error::InvalidDuration));
    // The local date changes and returns between two valid endpoints.
    let mut r = paris(false);
    r.initial_offset_seconds = 0;
    r.changes[0].offset_seconds = -5400;
    r.changes.push(Change { at: Utc { date: r.date, time: time(3610) }, offset_seconds: 0 });
    assert_eq!(Clock::new(Day::new(&r).unwrap(), utc(r.date, 3599), 1, 12), Err(Error::InvalidDuration));
}

#[test]
fn irregular_transitions_and_neighbouring_utc_dates_are_not_rounded() {
    let mut r = paris(false);
    r.changes.clear();
    let leap = Date { year: 2000, month: 2, day: 29 };
    let cases = [
        (Date { year: 2000, month: 3, day: 1 }, leap),
        (Date { year: 1900, month: 3, day: 1 }, Date { year: 1900, month: 2, day: 28 }),
        (Date { year: 2026, month: 1, day: 1 }, Date { year: 2025, month: 12, day: 31 }),
    ];
    for (later, earlier) in cases {
        r.date = later;
        r.initial_offset_seconds = 561;
        let day = Day::new(&r).unwrap();
        assert_eq!(day.resolve(local(0, None)).unwrap().utc, Utc { date: earlier, time: time(86400 - 561) });
        assert_eq!(day.resolve(utc(earlier, 86400 - 562)), Err(Error::OtherDay));
        r.date = earlier;
        r.initial_offset_seconds = -1;
        let day = Day::new(&r).unwrap();
        assert_eq!(day.resolve(local(86399, None)).unwrap().utc, Utc { date: later, time: time(0) });
    }
    r.initial_offset_seconds = 1800;
    r.changes.push(Change { at: Utc { date: r.date, time: time(7200) }, offset_seconds: 0 });
    let day = Day::new(&r).unwrap();
    assert_eq!(day.resolve(local(7200, None)), Err(Error::Overlap { offsets: vec![1800, 0] }));
    assert_eq!(day.resolve(local(9000, None)).unwrap().offset_seconds, 0);
}

#[test]
fn validate_the_whole_pinned_excerpt_before_serving_a_reading() {
    for k in 0..11 {
        let mut r = paris(false);
        match k {
            0 => r.date.year = i32::MAX,
            1 => r.date.day = 0,
            2 => r.zone.clear(),
            3 => r.edition = " ".into(),
            4 => r.initial_offset_seconds = i32::MIN,
            5 => r.changes[0].offset_seconds = 86400,
            6 => r.changes[0].at.time.hour = 24,
            7 => r.changes[0].at.date.day += 2,
            8 => r.changes[0].offset_seconds = r.initial_offset_seconds,
            9 => r.changes.push(r.changes[0]),
            _ => r.changes.push(Change { at: Utc { date: r.date, time: time(1) }, offset_seconds: 0 }),
        }
        assert!(Day::new(&r).is_err(), "case {k}");
    }
    let day = Day::new(&paris(true)).unwrap();
    assert_eq!(day.resolve(local(86400, None)), Err(Error::InvalidTime));
    assert_eq!(
        day.resolve(Moment::Local { time: Time { hour: 23, minute: 59, second: 60 }, offset_seconds: None }),
        Err(Error::InvalidTime)
    );
    assert_eq!(day.resolve(local(0, Some(-86400))), Err(Error::InvalidOffset));
}
