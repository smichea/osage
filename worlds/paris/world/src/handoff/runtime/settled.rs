// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A backlogged mirror can offer its exact observed checkpoint on its existing
//! live lease. Home can then commit that acknowledgement and the successor
//! checkpoint in one ordinary journal transaction. The lease is never recovery state.
use super::*;

pub(super) fn receipt(op: &Operation, generation: u64, image: &Image) -> Vec<u8> {
    let mut bytes = b"osage-walker-observed/1\0".to_vec();
    for word in [op.actor, op.epoch(), op.home_generation, generation, image.tick] {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    bytes.extend_from_slice(&image.data);
    bytes
}

pub(super) fn peer_name(op: &Operation) -> &str {
    if op.target == op.home { &op.source } else { &op.target }
}

fn offered(cfg: &WalkerCoordinator, r: &Record, op: &Operation, tick: u64, require_live: bool) -> io::Result<bool> {
    let peer = peer_name(op);
    let mark = &r.regions[peer];
    if op.ended.is_some()
        || op.first_target_tick.is_none()
        || op.owner() != op.home
        || cfg.region != op.home
        || mark.started != mark.finished
        || mark.finished.checked_add(1) != Some(tick)
    {
        return Ok(false);
    }
    let Some(image) = op.confirmed.as_ref().filter(|im| im.tick == tick) else { return Ok(false) };
    let expected = receipt(op, mark.generation, image);
    if require_live {
        return live(&cfg.file, peer, Some(&expected));
    }
    // Never take the membership lock while optimistically polling a possibly
    // dead peer: its replacement may be registering. The writer rechecks liveness.
    use std::io::Read;
    let lease = existing_lock_file(&cfg.file.member_path(peer))?;
    let mut actual = Vec::new();
    lease.take(expected.len() as u64 + 1).read_to_end(&mut actual)?;
    Ok(actual == expected)
}

// Shared host clock for joining diagnostics only. Deadlines stay monotonic.
pub(super) fn wall_ns() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos() as u64
}

// A mirror that is close to real time still persists its own mark immediately.
// The fast path requires an additional world tick already released on B, and
// falls back independently if no eligible home writer comes by within one interval.
pub(super) fn confirm_mirror(
    cfg: &WalkerCoordinator,
    op: &Operation,
    tick: u64,
    offer: Option<&Image>,
) -> io::Result<()> {
    confirm_with_poll(cfg, op, tick, offer, || poll_for(RECEIPT_BUDGET)).map(|_| ())
}

const RECEIPT_BUDGET: Duration = Duration::from_millis(33);

fn poll_for(budget: Duration) -> impl FnMut() -> bool {
    let until = std::time::Instant::now() + budget;
    move || {
        if std::time::Instant::now() >= until {
            return false;
        }
        std::thread::sleep(Duration::from_millis(2));
        true
    }
}

// Start the clock only after publishing the lease. Expiry permits a locked
// recheck. The result says whether B actually made a separate durable save.
fn confirm_with_poll<P: FnMut() -> bool>(
    cfg: &WalkerCoordinator,
    op: &Operation,
    tick: u64,
    offer: Option<&Image>,
    start_polling: impl FnOnce() -> P,
) -> io::Result<bool> {
    let trace = offer.is_some() && tracing::enabled!(target:"osage_walker_recovery",tracing::Level::DEBUG);
    let start = trace.then(|| (std::time::Instant::now(), wall_ns()));
    let mut lease_ns = 0;
    let mut seen_ns = None;
    let mut polls = 0u64;
    let mut seal = None;
    let mut sealed = false;
    let mut sync = |exclusive: bool| -> io::Result<()> {
        let guard = trace.then(wall_ns);
        cfg.file.sync_directory()?;
        if let Some(guard_ns) = guard {
            seal = Some((guard_ns, wall_ns(), exclusive));
        }
        Ok(())
    };
    if let Some(image) = offer {
        cfg.write_lease(&receipt(op, cfg.generation, image))?;
        if trace {
            lease_ns = wall_ns();
        }
        let mut poll_again = start_polling();
        loop {
            cfg.check_running()?;
            polls += 1;
            let r = read(&cfg.file)?;
            if already_confirmed(cfg, &r, tick)? {
                if trace {
                    seen_ns.get_or_insert_with(wall_ns);
                }
                match cfg.file.try_read_transaction() {
                    Ok(_guard) => {
                        // Rename precedes the writer's directory sync. Seal the name
                        // here too if the writer died in that interval.
                        sync(false)?;
                        sealed = true;
                        break;
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
                    Err(e) => return Err(e),
                }
            }
            if !poll_again() {
                break;
            }
        }
    }
    let independent = if sealed {
        false
    } else {
        cfg.update_if(|r| {
            if offer.is_some() && already_confirmed(cfg, r, tick)? {
                sync(true)?;
                return Ok((false, false));
            }
            let mark = &r.regions[&cfg.region];
            if mark.started != mark.finished || mark.finished.checked_add(1) != Some(tick) {
                return Err(invalid("settled walker mirror missed or repeated a tick"));
            }
            record_peer_confirmation(cfg, r, tick)?;
            Ok((true, true))
        })?
    };
    if let (Some((clock, start_ns)), Some((guard_ns, synced_ns, exclusive))) = (start, seal) {
        let elapsed_ns = clock.elapsed().as_nanos() as u64;
        tracing::debug!(target:"osage_walker_recovery",actor=op.actor,tick,start_ns,lease_ns,
            seen_ns=seen_ns.unwrap_or(guard_ns),guard_ns,synced_ns,elapsed_ns,polls,exclusive,
            "sealed mirror receipt");
    }
    Ok(independent)
}

fn already_confirmed(cfg: &WalkerCoordinator, r: &Record, tick: u64) -> io::Result<bool> {
    let mark = r.regions.get(&cfg.region).ok_or_else(|| invalid("missing walker mirror"))?;
    if cfg.context != r.context || mark.generation != cfg.generation || mark.finished > tick {
        return Err(invalid("stale walker mirror acknowledgement"));
    }
    Ok(mark.finished == tick)
}

pub(super) fn finish_home(
    cfg: &WalkerCoordinator,
    tick: u64,
    mut confirm: impl FnMut(&mut Record) -> io::Result<()>,
    mut after_save: impl FnMut(&Record),
) -> io::Result<()> {
    let previous = tick - 1;
    let trace = tracing::enabled!(target:"osage_walker_recovery",tracing::Level::DEBUG);
    let waiting = trace.then(wall_ns);
    loop {
        wait_checked(cfg, tick, |r, op| {
            Ok(r.regions[peer_name(op)].finished >= previous || offered(cfg, r, op, previous, false)?)
        })?;
        let mut revoked = false;
        let mut folded = false;
        let ready = trace.then(wall_ns);
        let mut saved = None;
        let result = cfg.update_observed(
            |r| {
                let op = r.operation.as_ref().ok_or_else(|| invalid("missing home walker"))?;
                let peer = peer_name(op);
                if op.ended.is_none() && r.regions[peer].finished < previous {
                    // Recheck the lease, generation, term and exact *previous* image
                    // under the writer lock. A vanished offer never grants a mark.
                    if !offered(cfg, r, op, previous, true)? {
                        revoked = true;
                        return Err(io::ErrorKind::WouldBlock.into());
                    }
                    let mark = r.regions.get_mut(peer).unwrap();
                    mark.started = previous;
                    mark.finished = previous;
                    folded = true;
                }
                confirm(r)?;
                Ok(((), true))
            },
            |r| {
                saved = trace.then(wall_ns);
                after_save(r);
            },
        );
        if revoked {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        }
        result?;
        if folded {
            if let (Some(wait_ns), Some(ready_ns), Some(saved_ns)) = (waiting, ready, saved) {
                tracing::debug!(target:"osage_walker_recovery",tick=previous,saved_ns,wait_ns,ready_ns,"saved mirror receipt");
            }
            tracing::debug!(target:"osage_walker_io",region=%cfg.region,observed_tick=previous, confirmed_tick=tick,
                "committed mirror receipt with home checkpoint");
        }
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::handoff::tests::{checkpoint, with_unconfirmed_return};

    const EXTENDED: Duration = Duration::from_millis(50);

    fn successor(a: &WalkerCoordinator, inside: Duration) {
        finish_home(
            a,
            18,
            |r| {
                assert_eq!(r.regions["B"].finished, 17);
                std::thread::sleep(inside);
                let op = r.operation.as_mut().unwrap();
                op.confirmed = Some(checkpoint(op, 18));
                let home = r.regions.get_mut("A").unwrap();
                home.started = 18;
                home.finished = 18;
                Ok(())
            },
            |_| {},
        )
        .unwrap();
    }

    fn check_marks(a: &WalkerCoordinator, tick: u64) {
        let r = read(&a.file).unwrap();
        let op = r.operation.as_ref().unwrap();
        assert!(op.confirmed.as_ref() == Some(&checkpoint(op, tick)));
        for (region, expected) in [("A", tick), ("B", 17)] {
            let mark = &r.regions[region];
            assert_eq!((mark.started, mark.finished), (expected, expected));
        }
    }

    #[test]
    fn delayed_home_or_expiry_commits_the_mirror_once() {
        for budget in [RECEIPT_BUDGET, EXTENDED] {
            for delay in [Some(20), Some(40), Some(budget.as_millis() as u64), None] {
                with_unconfirmed_return(|a, b| {
                    let r = read(&a.file).unwrap();
                    let op = r.operation.as_ref().unwrap();
                    let mut elapsed = Duration::ZERO;
                    let mut saved = None;
                    let direct = confirm_with_poll(b, op, 17, op.confirmed.as_ref(), || {
                        || {
                            // One simulated millisecond between reads. At expiry
                            // A commits after the last read and before B takes the lock.
                            elapsed += Duration::from_millis(1);
                            if delay == Some(elapsed.as_millis() as u64) {
                                successor(a, Duration::ZERO);
                                saved = Some(std::fs::File::open(a.file.path()).unwrap());
                            }
                            elapsed < budget
                        }
                    })
                    .unwrap();
                    assert_eq!(direct, delay.is_none_or(|ms| Duration::from_millis(ms) > budget));
                    if let Some(file) = saved {
                        assert!(file.metadata().unwrap().is_file());
                        #[cfg(unix)]
                        {
                            use std::os::unix::fs::MetadataExt;
                            assert_eq!(file.metadata().unwrap().ino(), std::fs::metadata(a.file.path()).unwrap().ino());
                        }
                    } else {
                        assert_eq!(elapsed, budget);
                        check_marks(a, 17);
                        successor(a, Duration::ZERO);
                    }
                    check_marks(a, 18);
                });
            }
        }
    }

    #[test]
    #[ignore = "wall clock comparison on the filesystem selected by TMPDIR"]
    fn mirror_deadline_cost() {
        for round in 0..6 {
            for (mode, before, inside) in [("late", 40, 0), ("locked", 0, 40), ("sleeping", 0, 0)] {
                let mut budgets = [RECEIPT_BUDGET, EXTENDED];
                if round % 2 == 1 {
                    budgets.reverse();
                }
                for budget in budgets {
                    with_unconfirmed_return(|a, b| {
                        let r = read(&a.file).unwrap();
                        let op = r.operation.as_ref().unwrap();
                        let (signal, ready) = std::sync::mpsc::channel();
                        let (direct, elapsed) = std::thread::scope(|scope| {
                            scope.spawn(move || {
                                ready.recv().unwrap();
                                if mode != "sleeping" {
                                    std::thread::sleep(Duration::from_millis(before));
                                    successor(a, Duration::from_millis(inside));
                                }
                            });
                            let start = std::time::Instant::now();
                            let direct = confirm_with_poll(b, op, 17, op.confirmed.as_ref(), || {
                                let poll = poll_for(budget);
                                signal.send(()).unwrap();
                                poll
                            })
                            .unwrap();
                            (direct, start.elapsed())
                        });
                        if direct {
                            assert!(elapsed >= budget);
                        }
                        if mode == "sleeping" {
                            assert!(direct);
                            check_marks(a, 17);
                            successor(a, Duration::ZERO);
                        }
                        check_marks(a, 18);
                        println!(
                            "deadline round={round} mode={mode} budget_ms={} direct={direct} elapsed_us={}",
                            budget.as_millis(),
                            elapsed.as_micros()
                        );
                    });
                }
            }
        }
    }

    #[test]
    fn live_offer_binds_every_field_and_a_failed_owner_save_does_not_confirm_it() {
        with_unconfirmed_return(|a, b| {
            let r = read(&a.file).unwrap();
            let op = r.operation.as_ref().unwrap();
            let img = op.confirmed.as_ref().unwrap();
            let valid = receipt(op, b.generation, img);
            for offset in [
                0,
                valid.len() - 1,
                b"osage-walker-observed/1\0".len(),
                b"osage-walker-observed/1\0".len() + 8,
                b"osage-walker-observed/1\0".len() + 16,
                b"osage-walker-observed/1\0".len() + 24,
                b"osage-walker-observed/1\0".len() + 32,
            ] {
                let mut stale = valid.clone();
                stale[offset] ^= 1;
                b.write_lease(&stale).unwrap();
                assert!(!offered(a, &r, op, 17, true).unwrap());
            }
            b.write_lease(&valid).unwrap();
            assert!(offered(a, &r, op, 17, true).unwrap());
            assert!(!offered(a, &r, op, 18, true).unwrap());
            let baseline = std::fs::read(a.file.path()).unwrap();
            assert!(finish_home(a, 18, |_| Err(invalid("owner operation failed")), |_| panic!("failed save")).is_err());
            assert_eq!(std::fs::read(a.file.path()).unwrap(), baseline);
            b.lease.file().unlock().unwrap();
            assert!(!offered(a, &r, op, 17, true).unwrap(), "a dead peer's file cannot grant its mark");
            b.lease.file().try_lock().unwrap();
            finish_home(
                a,
                18,
                |r| {
                    assert_eq!(r.regions["B"].finished, 17);
                    Ok(())
                },
                |_| {},
            )
            .unwrap();
            assert_eq!(read(&a.file).unwrap().regions["B"].finished, 17);
            confirm_mirror(b, op, 17, Some(img)).unwrap();
        });
    }
}

#[cfg(all(test, unix))]
mod joint {
    use super::*;
    use crate::{handoff::tests::with_return_world, walk_steps::shadow};
    use sha2::{Digest, Sha256};
    use std::time::Instant;

    // Alternate normal ticks with controlled delays.
    const SCHEDULE: [&str; 6] = ["normal", "late", "normal", "locked", "normal", "sleeping"];

    fn replay(budget: Duration, round: Option<usize>) -> Vec<Image> {
        let (mut reference, base, _) = shadow::admitted_home();
        let mut images = vec![Image::from(&base)];
        with_return_world(|a, b, world| {
            let mut first = 1;
            for (i, mode) in SCHEDULE.into_iter().cycle().take(12).enumerate() {
                let tick = 17 + i as u64;
                let step = proto::Stroll { forward: if i % 4 < 2 { 1. } else { -1. }, ..Default::default() };
                let packet = proto::WalkSteps { first, steps: vec![step; if i == 0 { 4 } else { 2 }] };
                first += packet.steps.len() as u64;
                let expected = shadow::reference_step(&mut reference, &packet);
                assert_eq!((expected.applied, expected.pending.len()), (2 * (i as u64 + 1), 2));
                let prior = read(&b.file).unwrap();
                let op = prior.operation.as_ref().unwrap();
                assert!(op.confirmed.as_ref() == images.last());
                assert_eq!(prior.regions["B"].finished, tick - 2);
                let (signal, ready) = std::sync::mpsc::channel();
                let (direct, mirror, home) = std::thread::scope(|scope| {
                    let worker = scope.spawn(move || {
                        let start = Instant::now();
                        let direct = confirm_with_poll(b, op, tick - 1, op.confirmed.as_ref(), || {
                            let poll = poll_for(budget);
                            signal.send(start).unwrap();
                            poll
                        })
                        .unwrap();
                        (direct, start.elapsed())
                    });
                    let start = ready.recv().unwrap();
                    let run_home = || {
                        if mode == "late" {
                            std::thread::sleep(Duration::from_millis(40));
                        }
                        world.resource_mut::<Tick>().0 = tick;
                        a.update(|r| {
                            if mode == "locked" {
                                std::thread::sleep(Duration::from_millis(40));
                            }
                            seal(r.operation.as_mut().unwrap(), tick, vec![(packet, first - 1)], None)
                        })
                        .unwrap();
                        advance_observed(world, a, op, tick, |_| {}).unwrap();
                        start.elapsed()
                    };
                    if mode == "sleeping" {
                        let (direct, mirror) = worker.join().unwrap();
                        assert!(direct);
                        let before = read(&b.file).unwrap();
                        assert_eq!(before.regions["B"].finished, tick - 1);
                        assert!(before.operation.unwrap().confirmed.as_ref() == images.last());
                        (direct, mirror, run_home())
                    } else {
                        let home = run_home();
                        let (direct, mirror) = worker.join().unwrap();
                        (direct, mirror, home)
                    }
                });
                if direct {
                    assert!(mirror >= budget);
                }
                let done = read(&a.file).unwrap();
                for (name, t) in [("A", tick), ("B", tick - 1)] {
                    let m = &done.regions[name];
                    assert_eq!((m.started, m.finished), (t, t));
                }
                let operation = done.operation.unwrap();
                assert!(operation.batch.is_none());
                let image = operation.confirmed.unwrap();
                assert!(image == Image::from(&expected));
                if let Some(round) = round {
                    use std::fmt::Write;
                    let mut digest = String::with_capacity(64);
                    for byte in Sha256::digest(&image.data) {
                        write!(digest, "{byte:02x}").unwrap();
                    }
                    println!(
                        "joint round={round} budget_ms={} tick={tick} mode={mode} direct={direct} mirror_us={} home_us={} joint_us={} image={digest}",
                        budget.as_millis(),
                        mirror.as_micros(),
                        home.as_micros(),
                        mirror.max(home).as_micros(),
                    );
                }
                images.push(image);
            }
        });
        images
    }

    #[test]
    fn both_deadlines_preserve_the_entire_walk() {
        let baseline = replay(RECEIPT_BUDGET, None);
        assert!(baseline == replay(Duration::from_millis(50), None));
    }

    #[test]
    #[ignore = "paired successor and mirror completion times on the filesystem selected by TMPDIR"]
    fn joint_deadline_cost() {
        for round in 0..6 {
            let mut budgets = [RECEIPT_BUDGET, Duration::from_millis(50)];
            if round % 2 == 1 {
                budgets.reverse();
            }
            let [first, second] = budgets.map(|budget| replay(budget, Some(round)));
            assert!(first == second);
        }
    }
}
