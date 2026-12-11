// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A backlogged mirror can offer its exact observed checkpoint on its existing
//! live lease. Home can then commit that acknowledgement and the successor
//! checkpoint in one ordinary journal transaction. The lease is never recovery state.
use super::*;

fn receipt(op: &Operation, generation: u64, image: &Image) -> Vec<u8> {
    let mut bytes = b"osage-walker-observed/1\0".to_vec();
    for word in [op.actor, op.epoch(), op.home_generation, generation, image.tick] {
        bytes.extend_from_slice(&word.to_le_bytes());
    }
    bytes.extend_from_slice(&image.data);
    bytes
}

fn peer_name(op: &Operation) -> &str {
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

// A mirror that is close to real time still persists its own mark immediately.
// The fast path requires an additional world tick already released on B, and
// falls back independently if no eligible home writer comes by within one interval.
pub(super) fn confirm_mirror(
    cfg: &WalkerCoordinator,
    op: &Operation,
    tick: u64,
    offer: Option<&Image>,
) -> io::Result<()> {
    if let Some(image) = offer {
        cfg.write_lease(&receipt(op, cfg.generation, image))?;
        let until = std::time::Instant::now() + Duration::from_millis(33);
        loop {
            cfg.check_running()?;
            let r = read(&cfg.file)?;
            if already_confirmed(cfg, &r, tick)? {
                match cfg.file.try_read_transaction() {
                    Ok(_guard) => {
                        // Rename precedes the writer's directory sync. Seal the name
                        // here too if the writer died in that interval.
                        cfg.file.sync_directory()?;
                        return Ok(());
                    }
                    Err(e) if e.kind() == io::ErrorKind::WouldBlock => (),
                    Err(e) => return Err(e),
                }
            }
            if std::time::Instant::now() >= until {
                break;
            }
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    cfg.update_if(|r| {
        if offer.is_some() && already_confirmed(cfg, r, tick)? {
            cfg.file.sync_directory()?;
            return Ok(((), false));
        }
        let mark = &r.regions[&cfg.region];
        if mark.started != mark.finished || mark.finished.checked_add(1) != Some(tick) {
            return Err(invalid("settled walker mirror missed or repeated a tick"));
        }
        record_peer_confirmation(cfg, r, tick)?;
        Ok(((), true))
    })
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
) -> io::Result<()> {
    let previous = tick - 1;
    loop {
        wait_checked(cfg, tick, |r, op| {
            Ok(r.regions[peer_name(op)].finished >= previous || offered(cfg, r, op, previous, false)?)
        })?;
        let mut revoked = false;
        let mut folded = false;
        let result = cfg.update(|r| {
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
            confirm(r)
        });
        if revoked {
            std::thread::sleep(Duration::from_millis(2));
            continue;
        }
        result?;
        if folded {
            tracing::debug!(target:"osage_walker_io",region=%cfg.region,observed_tick=previous, confirmed_tick=tick,
                "committed mirror receipt with home checkpoint");
        }
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::handoff::tests::with_unconfirmed_return;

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
            assert!(finish_home(a, 18, |_| Err(invalid("owner operation failed"))).is_err());
            assert_eq!(std::fs::read(a.file.path()).unwrap(), baseline);
            File::unlock(&b.lease).unwrap();
            assert!(!offered(a, &r, op, 17, true).unwrap(), "a dead peer's file cannot grant its mark");
            b.lease.try_lock().unwrap();
            finish_home(a, 18, |r| {
                assert_eq!(r.regions["B"].finished, 17);
                Ok(())
            })
            .unwrap();
            assert_eq!(read(&a.file).unwrap().regions["B"].finished, 17);
            confirm_mirror(b, op, 17, Some(img)).unwrap();
        });
    }
}
