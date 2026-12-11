// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! The browser and native pilot share one door at a fixed location in the built-in sector.

use anyhow::{Context, Result, ensure};

use serde::{Deserialize, Serialize};
use std::time::Duration;

mod network;
mod window;
pub(crate) use network::start;

#[derive(Deserialize)]
struct Door {
    id: String,
    hinge: [f32; 3],
    parts: Vec<DoorPart>,
    angle_deg: f32,
    eye: [f32; 3],
    target: [f32; 3],
}

#[derive(Deserialize)]
struct DoorPart {
    leaf: bool,
    size: [f32; 3],
    center: [f32; 3],
    rgb: [u8; 3],
}

fn door() -> Result<Door> {
    Ok(serde_json::from_str(include_str!("../visit/door.json"))?)
}

#[derive(Deserialize, Serialize, PartialEq, Eq)]
struct State {
    id: String,
    open: bool,
    revision: u64,
}

struct Server {
    base: String,
    agent: ureq::Agent,
}

impl Server {
    fn new(url: &str) -> Result<Self> {
        let uri: ureq::http::Uri = Context::context(url.parse(), "invalid visit URL")?;
        ensure!(
            matches!(uri.scheme_str(), Some("http" | "https"))
                && uri.host().is_some()
                && uri.query().is_none()
                && !url.contains('#'),
            "use the HTTP(S) base URL of the visit server"
        );
        let agent = ureq::Agent::config_builder().timeout_global(Some(Duration::from_secs(3))).build().into();
        Ok(Self { base: url.trim_end_matches('/').to_owned(), agent })
    }

    fn state(&self, id: &str, desired: Option<bool>) -> Result<State> {
        let mut response = if let Some(open) = desired {
            let bytes = serde_json::to_vec(&serde_json::json!({ "open": open }))?;
            self.agent
                .post(format!("{}/door", self.base))
                .header("Content-Type", "application/json")
                .send(bytes.as_slice())?
        } else {
            self.agent.get(format!("{}/state", self.base)).call()?
        };
        let bytes = response.body_mut().with_config().limit(4096).read_to_vec()?;
        let state: State = serde_json::from_slice(&bytes)?;
        ensure!(state.id == id, "server returned a different door");
        Ok(state)
    }
}

pub(crate) fn state_cli(mut args: impl Iterator<Item = String>) -> Result<()> {
    let url = Context::context(args.next(), "--visit-state requires the base URL of the visit")?;
    let desired = match args.next().as_deref() {
        None => None,
        Some("open") => Some(true),
        Some("close") => Some(false),
        _ => anyhow::bail!("expected open or close"),
    };
    ensure!(args.next().is_none(), "unexpected visit-state argument");
    println!("{}", serde_json::to_string(&Server::new(&url)?.state(&door()?.id, desired)?)?);
    Ok(())
}
