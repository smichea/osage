// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context as _, Result, bail};
use osage_world_paris::contact::ContactStore;

pub(super) fn administer(command: &str, arguments: &[String]) -> Result<()> {
    match (command, arguments) {
        ("contact-pair", [journal, actor_a, region_a, actor_b, region_b, first]) => {
            ContactStore::pair(
                journal.into(),
                actor_a.parse().context("invalid first actor ID")?,
                region_a,
                actor_b.parse().context("invalid second actor ID")?,
                region_b,
                first.parse().context("invalid first tick")?,
            )?;
        }
        ("contact-status", [journal]) => println!("{}", ContactStore::status(journal.into())?),
        ("contact-pair", _) => {
            bail!("usage: paris-server contact-pair JOURNAL ACTOR_A REGION_A ACTOR_B REGION_B FIRST_TICK")
        }
        _ => bail!("usage: paris-server contact-status JOURNAL"),
    }
    Ok(())
}
