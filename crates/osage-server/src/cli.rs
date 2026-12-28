// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Command line of a world server, shared by every world's binary:
//! `[--listen ADDR] [--webtransport ADDR|off] [--certificate PEM --private-key PEM]
//!   [--tick HZ] [--world NAME] [--source-url URL]
//!   [--issuers FILE.json] [--trust-dev-issuer] [--sanction PER_WORLD_ID]… [--max-agents N]
//!   [--region-only ADDR | --region-at ADDR] [--entity-id-ledger PATH | --entity-id-source PATH] [--region-tick-file PATH]`
//!
//! `--create-entity-id-ledger PATH LEGACY_THROUGH BLOCK_SIZE` initializes a
//! new ledger for `--world NAME` and exits.
//! `--serve-entity-id-ledger PATH ADDR` serves the ledger on loopback.
//! Give each worker a copy of the announced JSON with `--entity-id-source PATH`.
//! Add `--entity-id-prefetch` to prepare one block during the final quarter.
//!
//! WebSocket on `--listen` (default 127.0.0.1:7878), WebTransport on
//! `--webtransport` (default 127.0.0.1:7879, UDP) with the given certificate,
//! or a self-signed one for development.
//!
//! The gateway and the region run in one process unless told otherwise
//! (D-037): `--region-only ADDR` runs the region alone and waits for its
//! gateway on `ADDR` (TCP); `--region-at ADDR` runs the gateway alone, linked
//! to the region at `ADDR`. The link is not authenticated (D-038): keep it on
//! a private network.

use std::{
    net::{TcpListener, TcpStream},
    num::NonZeroU64,
    path::PathBuf,
};

use anyhow::{Context, Result, bail};
use tracing_subscriber::EnvFilter;

use crate::{Config, WebTransportConfig, link::network, world::WorldModule};

/// Serves `world` with `config` changed by the command line, until the
/// process ends.
pub fn run(world: impl WorldModule, config: Config) -> Result<()> {
    run_with(world, config, std::env::args().skip(1))
}

/// [`run`] with the arguments given (the program's name left out): for a
/// world's binary that takes options of its own and passes the rest on.
pub fn run_with(
    world: impl WorldModule,
    mut config: Config,
    arguments: impl IntoIterator<Item = String>,
) -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")))
        .init();

    let mut listen = "127.0.0.1:7878".to_owned();
    let (mut webtransport, mut certificate, mut private_key) = ("127.0.0.1:7879".to_owned(), None, None);
    let (mut region_only, mut region_at) = (None, None);
    let mut initialize_ids = None;
    let mut entity_id_ledger = None;
    let mut remote_ids = false;
    let mut prefetch_ids = false;
    let mut serve_ids = None;
    let mut args = arguments.into_iter();
    while let Some(flag) = args.next() {
        let mut value = || args.next().with_context(|| format!("{flag} needs a value"));
        match flag.as_str() {
            "--listen" => listen = value()?,
            "--webtransport" => webtransport = value()?,
            "--certificate" => certificate = Some(value()?.into()),
            "--private-key" => private_key = Some(value()?.into()),
            "--tick" => config.tick_hz = value()?.parse().context("--tick")?,
            "--world" => config.world_name = value()?,
            "--source-url" => config.source_url = value()?,
            "--issuers" => {
                let path = value()?;
                let file = std::fs::read_to_string(&path).with_context(|| format!("reading {path}"))?;
                config.trusted_issuers.extend(serde_json::from_str::<Vec<_>>(&file).context("--issuers")?);
            }
            "--trust-dev-issuer" => {
                tracing::warn!("trusting the INSECURE development issuer: never do this in a real world");
                config.trusted_issuers.push(osage_credentials::TestIssuer::insecure_dev().trusted());
            }
            "--sanction" => {
                config.sanctioned.insert(value()?);
            }
            "--max-agents" => config.max_agents_per_human = value()?.parse().context("--max-agents")?,
            "--region-tick-file" => config.region_tick_file = Some(PathBuf::from(value()?)),
            "--entity-id-ledger" | "--entity-id-source" => {
                if entity_id_ledger.is_some() {
                    bail!("choose one entity ID ledger or source");
                }
                remote_ids = flag == "--entity-id-source";
                entity_id_ledger = Some(PathBuf::from(value()?));
            }
            "--entity-id-prefetch" => prefetch_ids = true,
            "--serve-entity-id-ledger" => {
                if serve_ids.is_some() {
                    bail!("duplicate --serve-entity-id-ledger");
                }
                serve_ids = Some((PathBuf::from(value()?), value()?.parse()?));
            }
            "--create-entity-id-ledger" => {
                let file = PathBuf::from(value()?);
                let through = value()?.parse::<u64>().context("expected historical entity ID ceiling")?;
                let span = value()?.parse::<NonZeroU64>().context("expected a positive ID range size")?;
                initialize_ids = Some((file, through, span));
            }
            "--region-only" => region_only = Some(value()?),
            "--region-at" => region_at = Some(value()?),
            _ => bail!("unknown argument {flag}"),
        }
    }

    if prefetch_ids && !remote_ids {
        bail!("--entity-id-prefetch requires --entity-id-source");
    }
    if let Some((file, address)) = serve_ids {
        if entity_id_ledger.is_some()
            || initialize_ids.is_some()
            || config.region_tick_file.is_some()
            || region_only.is_some()
            || region_at.is_some()
        {
            bail!("serving an ID ledger is a separate operation");
        }
        crate::entity_ids::service::serve(file, config.world_name, address)?;
        return Ok(());
    }
    if let Some((file, through, span)) = initialize_ids {
        if entity_id_ledger.is_some()
            || config.region_tick_file.is_some()
            || region_only.is_some()
            || region_at.is_some()
        {
            bail!("creating an ID ledger is a separate operation from starting a region or gateway");
        }
        crate::entity_ids::initialize(&file, &config.world_name, through, span)?;
        return Ok(());
    }
    if region_at.is_some() && entity_id_ledger.is_some() {
        bail!("--entity-id-ledger or --entity-id-source belongs on the region process");
    }
    if let Some(path) = &config.region_tick_file {
        if region_at.is_some() {
            bail!("--region-tick-file belongs on the region process");
        }
        // Also check a standalone region before it begins waiting for its gateway.
        crate::shared_tick::read(path)?;
    }
    if webtransport != "off" {
        let address = webtransport.parse().context("--webtransport takes ADDRESS:PORT or off")?;
        let certificate = match (certificate, private_key) {
            (Some(chain), Some(key)) => Some((chain, key)),
            (None, None) => None,
            _ => bail!("--certificate and --private-key go together"),
        };
        config.webtransport = Some(WebTransportConfig { address, certificate });
    }
    let allocate = || match entity_id_ledger {
        Some(path) if prefetch_ids => crate::entity_ids::service::prefetching_allocator(&path, &config.world_name)
            .with_context(|| format!("opening prefetching entity ID source {}", path.display())),
        Some(path) if remote_ids => crate::entity_ids::service::allocator(&path, &config.world_name)
            .with_context(|| format!("opening entity ID source {}", path.display())),
        Some(path) => crate::entity_ids::allocator(path.clone(), config.world_name.clone())
            .with_context(|| format!("opening entity ID ledger {}", path.display())),
        None => Ok(crate::world::EntityIds::default()),
    };
    match (region_only, region_at) {
        (Some(_), Some(_)) => bail!("--region-only and --region-at exclude each other"),
        (Some(address), None) => {
            let links = TcpListener::bind(&address).with_context(|| format!("binding {address}"))?;
            let ids = allocate()?;
            tracing::info!(%address, "region waiting for its gateway");
            let (stream, gateway) = links.accept()?;
            tracing::info!(%gateway, "gateway linked");
            crate::run_configured_region(network::region_end(stream)?, &config, world, ids)
        }
        (None, Some(address)) => {
            let stream = TcpStream::connect(&address).with_context(|| format!("reaching the region at {address}"))?;
            tracing::info!(%address, "linked to the region");
            let listener = TcpListener::bind(&listen).with_context(|| format!("binding {listen}"))?;
            let gateway = crate::spawn_gateway(listener, config, network::gateway_end(stream)?)?;
            gateway.join().map_err(|_| anyhow::anyhow!("the gateway panicked"))
        }
        (None, None) => {
            let listener = TcpListener::bind(&listen).with_context(|| format!("binding {listen}"))?;
            let ids = allocate()?;
            crate::serve_with_entity_ids(listener, config, world, ids)
        }
    }
}
