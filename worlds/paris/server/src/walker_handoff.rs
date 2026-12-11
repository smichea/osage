// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context as _, Result, bail};
use osage_world_paris::handoff::WalkerCoordinator;

pub(super) fn administer(command: &str, arguments: &[String]) -> Result<()> {
    let try_read = matches!(command, "walker-owner-at" | "walker-transfer-status")
        && arguments.len() > 1
        && arguments.last().is_some_and(|s| s == "--try");
    let arguments = if try_read { &arguments[..arguments.len() - 1] } else { arguments };
    match (command, arguments) {
        ("transfer-walker", [journal, from, to, actor, principal, capture, epoch @ ..]) if epoch.len() <= 1 => {
            let actor = actor.parse().context("invalid actor ID")?;
            let capture = capture.parse().context("invalid capture tick")?;
            if let Some(epoch) = epoch.first() {
                WalkerCoordinator::request_at_epoch(
                    journal.into(),
                    from,
                    to,
                    actor,
                    principal,
                    capture,
                    epoch.parse().context("invalid owner epoch")?,
                )?;
            } else {
                WalkerCoordinator::request(journal.into(), from, to, actor, principal, capture)?;
            }
        }
        ("commit-walker", [journal, first, epoch @ ..]) if epoch.len() <= 1 => {
            let first = first.parse().context("invalid first target tick")?;
            let epoch = match epoch.first() {
                Some(expected) => WalkerCoordinator::commit_at_epoch(
                    journal.into(),
                    first,
                    expected.parse().context("invalid owner epoch")?,
                )?,
                None => WalkerCoordinator::commit(journal.into(), first)?,
            };
            println!("{epoch}");
        }
        ("walker-owner-at", [journal, actor, tick]) => {
            let actor = actor.parse().context("invalid actor ID")?;
            let tick = tick.parse().context("invalid region tick")?;
            let lookup = if try_read { WalkerCoordinator::try_owner_at } else { WalkerCoordinator::owner_at };
            println!("{}", lookup(journal.into(), actor, tick)?);
        }
        ("walker-owner-at", _) => bail!("usage: paris-server walker-owner-at JOURNAL ACTOR TICK [--try]"),
        ("walker-transfer-status", [journal]) => {
            let inspect = if try_read { WalkerCoordinator::try_status } else { WalkerCoordinator::status };
            println!("{}", inspect(journal.into())?);
        }
        ("transfer-walker", _) => {
            bail!("usage: paris-server transfer-walker JOURNAL FROM TO ACTOR PRINCIPAL CAPTURE_TICK [EXPECTED_EPOCH]")
        }
        ("commit-walker", _) => bail!("usage: paris-server commit-walker JOURNAL FIRST_TARGET_TICK [EXPECTED_EPOCH]"),
        _ => bail!("usage: paris-server walker-transfer-status JOURNAL [--try]"),
    }
    Ok(())
}
