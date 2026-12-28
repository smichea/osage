// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Offline B reader for the measured first timers and optional packet 39 recovery.
use super::{STEPS, TICKS, walk_batch};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::io::{BufReader, BufWriter, Write};

const CAP: usize = 40;
const TRANSFER_US: u64 = 40_000;

#[derive(Deserialize)]
struct Trace {
    first: u64,
    delay: u64,
    actor: u64,
    rows: Vec<Row>,
    closes: Vec<u64>,
    schedules: Vec<Schedule>,
}

#[derive(Deserialize)]
struct Row {
    kind: String,
    tick: Option<u64>,
    read_us: u64,
    applied_us: u64,
    sent_steps: Option<[u64; 3]>,
    walk_send_us: Option<[u64; 2]>,
    acks: Option<Vec<[u64; 2]>>,
}

#[derive(Deserialize)]
struct Schedule {
    wakes: Vec<u64>,
    stall: bool,
    losses: Vec<(Option<usize>, u64)>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
enum Source {
    Display,
    State,
    Timer,
    Stalled,
}

#[derive(Clone, Copy)]
struct Event {
    at: u64,
    offset: u64,
    source: Source,
    start: bool,
}

#[derive(Clone, Copy, Serialize, Debug, PartialEq, Eq)]
struct Offer {
    at: u64,
    offset: u64,
    source: Source,
    ack: u64,
    through: u64,
}

#[derive(Default)]
struct Selector {
    ack: u64,
    newest_state: Option<u64>,
    latest_display: u64,
    offers: Vec<Offer>,
}

impl Selector {
    fn observe(&mut self, mut event: Event, applied: Option<u64>, delay: u64, stall: bool) -> Result<()> {
        let t = event.offset;
        match event.source {
            Source::State => {
                let head = applied.context("missing simulated walker")?;
                let newer = self.newest_state.is_none_or(|last| t > last);
                if newer {
                    self.newest_state = Some(t);
                }
                if head > self.ack {
                    self.ack = head;
                } else if stall && newer && head == self.ack && head > 0 {
                    event.source = Source::Stalled;
                } else {
                    return Ok(());
                }
            }
            Source::Display => self.latest_display = self.latest_display.max(t),
            Source::Timer if self.latest_display >= TICKS || self.ack != 0 => return Ok(()),
            Source::Timer => {}
            Source::Stalled => anyhow::bail!("unexpected input trigger"),
        }
        if !(delay..TICKS).contains(&t) || self.ack >= STEPS || self.offers.len() == CAP {
            return Ok(());
        }
        let through = (self.ack + 24).min(STEPS);
        if !self.due(event, through) {
            return Ok(());
        }
        ensure!(self.ack <= self.offers.last().map_or(0, |o| o.through), "unoffered acknowledgement");
        let batch = walk_batch(self.ack, -0.15);
        ensure!(batch.first == self.ack + 1 && batch.first + batch.steps.len() as u64 == through + 1, "bad walk batch");
        self.offers.push(Offer { at: event.at, offset: t, source: event.source, ack: self.ack, through });
        Ok(())
    }

    fn due(&self, event: Event, through: u64) -> bool {
        let n = self.offers.len();
        let Some(last) = self.offers.last() else { return event.start };
        if event.source == Source::Timer {
            return self.offers[1..].iter().all(|o| o.source == Source::Timer);
        }
        if n == 1 && self.ack == 0 {
            return false;
        }
        let elapsed = event.offset.saturating_sub(last.offset);
        if event.source == Source::Stalled {
            return n == CAP - 2
                && elapsed >= 3
                && self.ack == self.offers[n - 2].through
                && self.ack < STEPS - 24
                && last.through >= STEPS - 24;
        }
        if last.through == STEPS {
            return self.offers[n - 2].through < STEPS;
        }
        if through == STEPS {
            return true;
        }
        if n >= CAP - 2 {
            return n == CAP - 2 && last.through < STEPS - 24 && through >= STEPS - 24;
        }
        let (extension, retry) = if (36..=63).contains(&event.offset) { (4, 3) } else { (6, 6) };
        through >= last.through + extension || (event.source == Source::Display && elapsed >= retry)
    }
}

// Start deadlines share the application instant of the initial display.
const START_US: [u64; 2] = [5_000, 20_000];

pub(super) struct Live {
    selector: Selector,
    first: u64,
    delay: u64,
    timers: usize,
    origin: Option<tokio::time::Instant>,
    next: usize,
}

pub(super) struct Dispatch {
    offer: Offer,
    number: usize,
    elapsed_us: u64,
    due_us: Option<u64>,
}

impl Dispatch {
    pub(super) fn offset(&self) -> u64 {
        self.offer.offset
    }

    fn record(&self, actor: u64, row: &mut serde_json::Value) {
        row["sent_steps"] = serde_json::json!([actor, self.offer.ack + 1, self.offer.through]);
        row["walk_selector"] = serde_json::json!({
            "number": self.number, "trigger": self.offer.source, "offset": self.offer.offset,
            "elapsed_us": self.elapsed_us, "due_us": self.due_us
        });
    }

    pub(super) async fn send(
        self,
        actor: u64,
        steps: u32,
        sender: &mut osage_sdk::SessionSender,
        ready: Option<(u64, u64)>,
        row: &mut serde_json::Value,
    ) -> Result<()> {
        let batch = walk_batch(self.offer.ack, -0.15);
        let message = super::intent(self.offer.through, actor, steps, &batch);
        super::send_walk(sender, message, true, ready, row).await?;
        self.record(actor, row);
        Ok(())
    }
}

impl Live {
    pub(super) fn new(first: u64, delay: u64, timers: usize) -> Result<Self> {
        ensure!(delay < 40 && (1..=START_US.len()).contains(&timers), "invalid walk selector settings");
        Ok(Self { selector: Selector::default(), first, delay, timers, origin: None, next: 0 })
    }

    pub(super) fn deadline(&self) -> Option<tokio::time::Instant> {
        if self.next >= self.timers
            || self.selector.ack > 0
            || self.selector.latest_display >= TICKS
            || self.selector.offers.iter().skip(1).any(|o| o.source != Source::Timer)
        {
            return None;
        }
        Some(self.origin? + std::time::Duration::from_micros(START_US[self.next]))
    }

    pub(super) fn receipt(
        &mut self,
        tick: u64,
        applied: Option<u64>,
        at: u64,
        instant: tokio::time::Instant,
    ) -> Result<Option<Dispatch>> {
        let Some(offset) = tick.checked_sub(self.first) else { return Ok(None) };
        let source = if applied.is_some() { Source::State } else { Source::Display };
        let event = Event { at, offset, source, start: source == Source::Display && self.origin.is_none() };
        self.select(event, applied, instant, None)
    }

    pub(super) fn wake(&mut self, at: u64, instant: tokio::time::Instant) -> Result<Option<Dispatch>> {
        if self.deadline().is_none_or(|deadline| instant < deadline) {
            return Ok(None);
        }
        let due = START_US[self.next];
        // Coalesce both overdue timers when an application occupied the reader.
        while self.deadline().is_some_and(|deadline| deadline <= instant) {
            self.next += 1;
        }
        let offset = self.selector.offers[0].offset;
        self.select(Event { at, offset, source: Source::Timer, start: false }, None, instant, Some(due))
    }

    fn select(
        &mut self,
        event: Event,
        applied: Option<u64>,
        instant: tokio::time::Instant,
        due_us: Option<u64>,
    ) -> Result<Option<Dispatch>> {
        let count = self.selector.offers.len();
        self.selector.observe(event, applied, self.delay, true)?;
        if self.selector.offers.len() == count {
            return Ok(None);
        }
        let origin = *self.origin.get_or_insert(instant);
        let elapsed_us = instant.checked_duration_since(origin).context("walk clock regressed")?.as_micros() as u64;
        Ok(Some(Dispatch { offer: self.selector.offers[count], number: count + 1, elapsed_us, due_us }))
    }
}

pub(super) async fn read_or_wake<F: std::future::Future, W: std::future::Future>(
    read: std::pin::Pin<&mut F>,
    wake: W,
) -> Option<F::Output> {
    tokio::select! {
        biased;
        packet = read => Some(packet),
        _ = wake => None,
    }
}

impl Trace {
    fn events(&self, schedule: &Schedule) -> Result<Vec<Event>> {
        ensure!(self.delay < 40 && self.closes.len() >= TICKS as usize && self.closes.is_sorted(), "bad walk window");
        ensure!(
            matches!(schedule.wakes.as_slice(), [a] if *a > 0)
                || matches!(schedule.wakes.as_slice(), [a,b] if *a > 0 && a <= b),
            "bad start timers"
        );
        let mut events = Vec::new();
        let mut started = false;
        let mut wakes = Vec::new();
        let mut previous = 0;
        for row in &self.rows {
            ensure!(row.read_us <= row.applied_us && row.applied_us >= previous, "bad reader clocks");
            previous = row.applied_us;
            // A read tied with expiry finishes before the wake. A busy read can coalesce both timers.
            for wake in &mut wakes {
                if *wake >= row.read_us && *wake <= row.applied_us {
                    *wake = row.applied_us;
                }
            }
            let source = match row.kind.as_str() {
                "display" => Source::Display,
                "state" if row.acks.as_ref().is_some_and(|acks| acks.iter().any(|a| a[0] == self.actor)) => {
                    Source::State
                }
                _ => continue,
            };
            let Some(offset) = row.tick.context("missing walk tick")?.checked_sub(self.first) else { continue };
            let start = !started && row.sent_steps.is_some();
            if start {
                ensure!(source == Source::Display && row.sent_steps == Some([self.actor, 1, 24]), "bad initial offer");
                started = true;
                let [begin, end] = row.walk_send_us.context("missing initial send")?;
                ensure!(row.applied_us <= begin && begin <= end, "bad initial send clock");
                for wait in &schedule.wakes {
                    wakes.push(row.applied_us.checked_add(*wait).context("wake overflow")?.max(end));
                }
            }
            events.push(Event { at: row.applied_us, offset, source, start });
        }
        let offset = events.iter().find(|e| e.start).context("missing initial offer")?.offset;
        wakes.dedup();
        for at in wakes {
            if self.rows.iter().any(|r| r.read_us > at) {
                events.push(Event { at, offset, source: Source::Timer, start: false });
            }
        }
        events.sort_by_key(|e| e.at);
        Ok(events)
    }

    // Exercise the runtime adapter with the exact receipt and wake order, without sleeping or connecting.
    fn verify_live(&self, events: &[Event], timers: usize, outcome: &Outcome) -> Result<()> {
        let mut live = Live::new(self.first, self.delay, timers)?;
        let base = tokio::time::Instant::now();
        let start = events.first().context("missing events")?.at;
        let mut count = 0;
        for e in events {
            let at =
                base.checked_add(std::time::Duration::from_micros(e.at - start)).context("reader clock overflow")?;
            let dispatch = match e.source {
                Source::Timer => live.wake(e.at, at)?,
                Source::Display => live.receipt(self.first + e.offset, None, e.at, at)?,
                Source::State => {
                    live.receipt(self.first + e.offset, Some(outcome.history[e.offset as usize].0), e.at, at)?
                }
                Source::Stalled => anyhow::bail!("unexpected synthetic stall"),
            };
            if let Some(sent) = dispatch {
                ensure!(outcome.offers.get(count) == Some(&sent.offer), "adapter mismatch at packet {}", count + 1);
                ensure!(
                    sent.number == count + 1 && sent.elapsed_us == e.at - outcome.offers[0].at,
                    "dispatch clock mismatch"
                );
                ensure!(
                    sent.due_us.is_some() == (e.source == Source::Timer)
                        && sent.due_us.is_none_or(|due| due <= sent.elapsed_us),
                    "invalid adapter wake"
                );
                count += 1;
            }
        }
        ensure!(count == outcome.offers.len(), "missing adapter dispatch");
        Ok(())
    }

    fn run(&self, events: &[Event], stall: bool, drop: Option<usize>, width: u64) -> Result<Outcome> {
        ensure!(drop.is_some() || width == 0, "missing loss start");
        let mut selector = Selector::default();
        let mut history: Vec<(u64, u64)> = Vec::new();
        let mut samples = Vec::new();
        let mut admitted = 0;
        let mut head = 0;
        let mut tail = 0;
        let missing =
            |i: usize, offers: &[Offer]| drop.is_some_and(|j| i == j || (i > j && offers[i].at - offers[j].at < width));
        let mut receipts = events.iter().peekable();
        for &close in &self.closes {
            while receipts.peek().is_some_and(|e| e.at <= close) {
                observe(&mut selector, *receipts.next().unwrap(), &history, &mut samples, self.delay, stall)?;
            }
            while let Some(o) = selector.offers.get(admitted) {
                if o.at.checked_add(TRANSFER_US).context("arrival overflow")? > close {
                    break;
                }
                if !missing(admitted, &selector.offers) && o.ack <= tail && o.through > head && o.through <= head + 48 {
                    tail = tail.max(o.through);
                }
                admitted += 1;
            }
            head = (head + 2).min(tail);
            history.push((head, tail));
        }
        for &event in receipts {
            observe(&mut selector, event, &history, &mut samples, self.delay, stall)?;
        }
        ensure!(!selector.offers.is_empty() && drop.is_none_or(|j| j < selector.offers.len()), "missing walk offer");
        // The loss interval charges even sends whose arrival is beyond the final poll.
        let lost = (0..selector.offers.len()).filter(|&i| missing(i, &selector.offers)).count();
        Ok(Outcome { offers: selector.offers, history, samples, lost })
    }
}

fn observe(
    selector: &mut Selector,
    event: Event,
    history: &[(u64, u64)],
    samples: &mut Vec<(u64, u64)>,
    delay: u64,
    stall: bool,
) -> Result<()> {
    let applied = if event.source == Source::State {
        let head = history.get(event.offset as usize).context("State before service")?.0;
        samples.push((event.offset, head));
        Some(head)
    } else {
        None
    };
    selector.observe(event, applied, delay, stall)
}

#[derive(Serialize)]
struct Outcome {
    offers: Vec<Offer>,
    history: Vec<(u64, u64)>,
    samples: Vec<(u64, u64)>,
    lost: usize,
}

pub(super) fn replay() -> Result<()> {
    let trace: Trace = serde_json::from_reader(BufReader::new(std::io::stdin().lock()))?;
    ensure!(!trace.schedules.is_empty(), "missing timer schedules");
    let mut out = BufWriter::new(std::io::stdout().lock());
    for schedule in &trace.schedules {
        let events = trace.events(schedule)?;
        for &(drop, width) in &schedule.losses {
            let result = trace.run(&events, schedule.stall, drop, width)?;
            if schedule.stall {
                trace.verify_live(&events, schedule.wakes.len(), &result)?;
            }
            serde_json::to_writer(&mut out, &result)?;
            writeln!(out)?;
        }
    }
    out.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use Source::{Display, State, Timer};

    fn event(source: Source, offset: u64) -> Event {
        Event { at: offset * 1000, offset, source, start: false }
    }

    #[test]
    fn live_deadlines_dispatch_records_and_cancellation() -> Result<()> {
        let start = tokio::time::Instant::now();
        let clock = |us| start + std::time::Duration::from_micros(us);
        let mut live = Live::new(100, 16, 2)?;
        assert!(live.receipt(115, None, 1, start)?.is_none());
        assert!(live.deadline().is_none());
        let initial = live.receipt(117, None, 10, start)?.unwrap();
        assert_eq!(initial.number, 1);
        assert_eq!(live.deadline(), Some(clock(5000)));
        assert!(live.wake(5009, clock(4999))?.is_none());
        let timer = live.wake(6150, clock(6140))?.unwrap();
        let mut row = serde_json::json!({});
        timer.record(8, &mut row);
        assert_eq!(
            row,
            serde_json::json!({
                "sent_steps":[8,1,24],
                "walk_selector":{"number":2,"offset":17,"trigger":"timer","elapsed_us":6140,"due_us":5000}
            })
        );
        assert_eq!(live.deadline(), Some(clock(20000)));
        assert!(live.receipt(118, Some(2), 10010, clock(10000))?.is_none());
        assert!(live.deadline().is_none());
        assert!(live.wake(22010, clock(22000))?.is_none());
        let advance = live.receipt(120, Some(6), 30010, clock(30000))?.unwrap();
        assert_eq!((advance.offer.source, advance.offer.ack, advance.offer.through), (State, 6, 30));
        Ok(())
    }

    #[test]
    fn live_busy_wakes_and_end_of_window() -> Result<()> {
        let start = tokio::time::Instant::now();
        let late = start + std::time::Duration::from_millis(25);
        for n in [1, 2] {
            let mut live = Live::new(100, 16, n)?;
            live.receipt(116, None, 10, start)?;
            assert_eq!(live.wake(25010, late)?.unwrap().number, 2);
            assert!(live.deadline().is_none());
            assert!(live.wake(25011, late)?.is_none());
        }
        let mut live = Live::new(100, 16, 2)?;
        live.receipt(116, None, 10, start)?;
        live.receipt(220, None, 25010, late)?;
        assert!(live.wake(25011, late)?.is_none());
        assert!(Live::new(100, 40, 1).is_err());
        assert!(Live::new(100, 16, 3).is_err());
        Ok(())
    }

    #[test]
    fn live_packet_limit_still_accepts_post_window_ack() -> Result<()> {
        let start = tokio::time::Instant::now();
        let mut live = Live::new(100, 16, 2)?;
        live.selector = crossing();
        live.origin = Some(start);
        let retry = live.receipt(213, Some(162), 113, start)?.unwrap();
        assert_eq!((retry.number, retry.offer.source), (39, Source::Stalled));
        assert_eq!(live.receipt(218, Some(168), 118, start)?.unwrap().number, CAP);
        assert!(live.receipt(219, None, 119, start)?.is_none());
        assert!(live.receipt(224, Some(192), 124, start)?.is_none());
        assert_eq!(live.selector.ack, STEPS);
        Ok(())
    }

    #[tokio::test]
    async fn two_wakes_keep_the_same_pending_read_and_a_ready_read_wins() {
        let mut polls = 0;
        let read = std::future::poll_fn(|_| {
            polls += 1;
            if polls == 3 { std::task::Poll::Ready(42) } else { std::task::Poll::Pending }
        });
        tokio::pin!(read);
        for expected in [None, None, Some(42)] {
            assert_eq!(read_or_wake(read.as_mut(), std::future::ready(())).await, expected);
        }
    }

    fn crossing() -> Selector {
        let mut offers: Vec<_> =
            (0..37).map(|i| Offer { at: i * 1000, offset: i, source: Display, ack: 138, through: 162 }).collect();
        offers.push(Offer { at: 103000, offset: 103, source: State, ack: 144, through: 168 });
        Selector { ack: 162, newest_state: Some(112), latest_display: 112, offers }
    }

    #[test]
    fn only_a_fresh_stall_can_take_packet_39() -> Result<()> {
        let mut s = crossing();
        for t in [111, 112] {
            s.observe(event(State, t), Some(162), 16, true)?;
        }
        s.observe(event(Display, 113), None, 16, true)?;
        assert_eq!(s.offers.len(), 38);
        s.observe(event(State, 113), Some(162), 16, true)?;
        assert_eq!(s.offers[38].source, Source::Stalled);
        assert_eq!(s.offers[38].through, 186);
        s.observe(event(State, 114), Some(162), 16, true)?;
        s.observe(event(State, 118), Some(168), 16, true)?;
        s.observe(event(Display, 119), None, 16, true)?;
        assert_eq!(s.offers.len(), CAP);
        assert_eq!(s.offers[39].through, STEPS);
        s.observe(event(State, 130), Some(192), 16, true)?;
        assert_eq!(s.ack, STEPS);
        Ok(())
    }

    #[test]
    fn progress_preserves_the_terminal_repeat() -> Result<()> {
        let mut s = crossing();
        s.observe(event(State, 113), Some(164), 16, true)?;
        s.observe(event(State, 114), Some(164), 16, true)?;
        s.observe(event(State, 115), Some(168), 16, true)?;
        s.observe(event(Display, 116), None, 16, true)?;
        assert_eq!(s.offers.len(), CAP);
        assert!(s.offers[38..].iter().all(|o| o.through == STEPS));
        Ok(())
    }

    #[test]
    fn first_ack_cancels_the_second_timer_even_before_extension() -> Result<()> {
        let mut s = Selector::default();
        s.observe(Event { start: true, ..event(Display, 16) }, None, 16, true)?;
        s.observe(event(Timer, 16), None, 16, true)?;
        s.observe(event(State, 17), Some(2), 16, true)?;
        s.observe(event(Timer, 16), None, 16, true)?;
        assert_eq!(s.offers.len(), 2);
        s.observe(event(State, 18), Some(6), 16, true)?;
        assert_eq!(s.offers[2].through, 30);
        Ok(())
    }

    #[test]
    fn loss_is_charged_beyond_last_poll_and_future_states_are_rejected() -> Result<()> {
        let trace = Trace { first: 100, delay: 0, actor: 8, rows: vec![], closes: vec![1000; 120], schedules: vec![] };
        let start = Event { start: true, ..event(Display, 0) };
        let late = trace.run(&[start, event(Timer, 2)], true, Some(1), 0)?;
        assert_eq!(late.lost, 1);
        assert_eq!(late.history.last(), Some(&(0, 0)));
        assert!(trace.run(&[start, event(State, 1)], true, None, 0).is_err());
        Ok(())
    }

    #[test]
    fn pause_and_terminal_boundaries_are_inclusive_only_inside_the_window() -> Result<()> {
        let mut s = Selector::default();
        s.observe(Event { start: true, ..event(Display, 16) }, None, 16, true)?;
        s.observe(event(State, 35), Some(4), 16, true)?;
        assert_eq!(s.offers.len(), 1);
        s.observe(event(Display, 36), None, 16, true)?;
        assert_eq!(s.offers[1].through, 28);
        s.observe(event(Display, 38), None, 16, true)?;
        assert_eq!(s.offers.len(), 2);
        s.observe(event(Display, 39), None, 16, true)?;
        assert_eq!(s.offers.len(), 3);
        s.observe(event(State, 119), Some(10), 16, true)?;
        s.observe(event(State, 120), Some(16), 16, true)?;
        assert_eq!(s.offers.len(), 4);
        assert_eq!(s.ack, 16);
        Ok(())
    }

    #[test]
    fn loss_ends_before_the_right_boundary_and_busy_wakes_coalesce() -> Result<()> {
        let mut trace: Trace = serde_json::from_value(serde_json::json!({
            "first":100,"delay":0,"actor":8,"closes":vec![60010;120],
            "rows":[
                {"kind":"display","tick":100,"read_us":1,"applied_us":10,"sent_steps":[8,1,24],"walk_send_us":[11,12]},
                {"kind":"other","read_us":30000,"applied_us":30001}
            ],
            "schedules":[{"wakes":[5000,20000],"stall":true,"losses":[]}]
        }))?;
        let events = trace.events(&trace.schedules[0])?;
        let exact = trace.run(&events, true, Some(0), 20000)?;
        assert_eq!(exact.lost, 2);
        assert_eq!(exact.history[0], (2, 24));
        assert_eq!(trace.run(&events, true, Some(0), 20001)?.history[0], (0, 0));
        assert!(trace.run(&events, true, Some(3), 0).is_err());
        trace.rows[0].walk_send_us = Some([11, 22000]);
        assert_eq!(trace.events(&trace.schedules[0])?.len(), 2);
        Ok(())
    }
}
