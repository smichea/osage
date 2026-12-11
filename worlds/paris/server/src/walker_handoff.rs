// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context as _, Result, bail};
use osage_world_paris::handoff::WalkerCoordinator;

pub(super) fn administer(command: &str, arguments: &[String]) -> Result<()> {
    match (command, arguments) {
        ("transfer-walker", [journal, from, to, actor, principal, capture]) => {
            WalkerCoordinator::request(
                journal.into(),
                from,
                to,
                actor.parse().context("invalid actor ID")?,
                principal,
                capture.parse().context("invalid capture tick")?,
            )?;
        }
        ("commit-walker", [journal, first]) => {
            let epoch = WalkerCoordinator::commit(journal.into(), first.parse().context("invalid first target tick")?)?;
            println!("{epoch}");
        }
        ("walker-transfer-status", [journal]) => {
            println!("{}", WalkerCoordinator::status(journal.into())?);
        }
        ("transfer-walker", _) => {
            bail!("usage: paris-server transfer-walker JOURNAL FROM TO ACTOR PRINCIPAL CAPTURE_TICK")
        }
        ("commit-walker", _) => bail!("usage: paris-server commit-walker JOURNAL FIRST_TARGET_TICK"),
        _ => bail!("usage: paris-server walker-transfer-status JOURNAL"),
    }
    Ok(())
}
