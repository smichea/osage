// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! `paris-server`: the Paris world (D-136, D-137) and, beside it, its
//! server of light.
//!
//!     paris-server [--street DIR] [--light-listen ADDR] [--horizon SECONDS] [osage-server options]
//!
//! Regions can use `--entity-id-ledger PATH` or `--entity-id-source DESCRIPTOR`.
//! The ledger is bound to the visit world name (`osage-paris` by default).
//! See `worlds/ville-paris/visit/region-ids.md` for initialization and the two-region check.
//!
//! DIR holds what `tools/bistro/export.py`, `tools/bistro/cube-probes.py`
//! and `tools/bistro/tiles.py` made of the street (default:
//! `orca/bistro/out` under the asset manifest's content): its walk grid
//! (`walk.json`, `walk.bin`) and its light (`tiles/`, listed in
//! `tiles/index.json`): the probes inside its cubes, and the blocks'
//! surface tiles where those are not baked. The server of light listens on
//! ADDR (0.0.0.0:7883 unless told) and answers `/need?walker=ID` with the
//! probes and tiles of the cubes that walker can reach within the horizon
//! (2 s unless told), from where it is in the world and how fast it goes —
//! not from what its client says — then sends each at
//! `/h/KEY/{colour,depth,mask}.ivf` (and `meta.json`, where a probe
//! stands), or, for a probe packed as tiles (D-141),
//! `/h/KEY/tiles-{colour,depth,mask}.ivf`. Clients learn its port from the
//! world's `paris.world/1`.

mod bollard_link;
mod contact;
mod door_delivery;
mod regional_tag;
mod visit;
mod walker_handoff;

use std::{collections::HashSet, net::TcpListener, path::PathBuf, sync::Arc};

use anyhow::Context as _;
use osage_hologram_stream::http;
use osage_server::{Config, world::WorldModule};
use osage_world_paris::{
    ContactVisit, FixedParisWalk, ParisWorld, TICK_HZ, Walkers, contact::ContactStore, door::DoorStore,
    handoff::WalkerCoordinator, tiles, walk::Walk,
};

#[derive(Clone, Copy)]
enum VisitWalk {
    Realtime,
    Fixed {
        certify: bool,
        admission_hint: bool,
        evidence: bool,
        opening: bool,
        #[cfg(feature = "road-animation")]
        impacts: bool,
    },
}

fn run_visit(
    world: impl WorldModule,
    config: Config,
    args: Vec<String>,
    fixed: VisitWalk,
    handoff: Option<WalkerCoordinator>,
    contact: Option<ContactStore>,
) -> anyhow::Result<()> {
    if let VisitWalk::Fixed { admission_hint, opening, certify, evidence, .. } = fixed {
        for option in args.windows(2).filter(|pair| pair[0] == "--tick") {
            anyhow::ensure!(option[1].parse::<u32>()? == TICK_HZ, "--visit-fixed-walk requires a 30 Hz region");
        }
        let fixed_world = ContactVisit::new(
            FixedParisWalk(world).with_walk_feedback(admission_hint, opening, certify, evidence),
            contact,
        );
        if let Some(coordinator) = handoff {
            return osage_server::cli::run_with(coordinator.wrap(fixed_world), config, args);
        }
        osage_server::cli::run_with(fixed_world, config, args)
    } else {
        osage_server::cli::run_with(world, config, args)
    }
}

fn run_scoped_visit(
    world: impl WorldModule,
    config: Config,
    args: Vec<String>,
    fixed: VisitWalk,
    spatial: bool,
    handoff: Option<WalkerCoordinator>,
    contact: Option<ContactStore>,
) -> anyhow::Result<()> {
    if spatial {
        #[cfg(feature = "road-animation")]
        if matches!(fixed, VisitWalk::Fixed { impacts: true, .. }) {
            use osage_world_paris::road_vehicle::impact::animation::replica::ImpactVisit;
            return run_visit(
                ImpactVisit(osage_world_paris::SpatialParis(world)),
                config,
                args,
                fixed,
                handoff,
                contact,
            );
        }
        run_visit(osage_world_paris::SpatialParis(world), config, args, fixed, handoff, contact)
    } else {
        run_visit(world, config, args, fixed, handoff, contact)
    }
}

fn export_bollard_change(owner: PathBuf, output: PathBuf) -> anyhow::Result<()> {
    use std::io::Write;
    let (change, digest) = osage_world_paris::bollard::BollardStore::private_change(owner)?;
    let mut options = std::fs::File::options();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&output)?;
    file.write_all(&change)?;
    file.sync_all()?;
    std::fs::File::open(output.canonicalize()?.parent().context("missing export parent")?)?.sync_all()?;
    println!("{digest}");
    Ok(())
}

fn main() -> anyhow::Result<()> {
    let mut door_follow: Option<(PathBuf, PathBuf)> = None;
    let mut door_events = false;
    let mut door_path: Option<PathBuf> = None;
    let mut door_region = None;
    let mut door_failover = false;
    let mut route_door_actions = false;
    let mut contact_region = None;
    let mut contact_store: Option<PathBuf> = None;
    let mut walker_region = None;
    let mut independent_peer = false;
    let mut fold_confirmations = false;
    let mut walker_store: Option<PathBuf> = None;
    let mut tick_file = None;
    let mut tick_argument = None;
    let mut ledger_path = None;
    let mut ledger_option = "--entity-id-ledger";
    let mut tag_history = None;
    let mut tag_region = None;
    let mut pair_tag_changes = false;
    let mut tick_group = false;
    let mut tag_peer = None;
    let mut tag_gate_region = None;
    let mut tag_course: Option<PathBuf> = None;
    let mut tag_store: Option<PathBuf> = None;
    let mut street: Option<PathBuf> = None;
    let mut light_listen = "0.0.0.0:7883".to_owned();
    let mut horizon = 2.0f32;
    let mut content_url = String::new();
    let mut automatic_residents = false;
    let mut resident_checkpoints = false;
    let mut buffered_residents = false;
    let mut resident_store = None;
    let mut patrol_tick = None;
    let mut certify = false;
    let mut spatial_interest = false;
    let mut fixed_walk = false;
    let mut admission_hint = false;
    let mut evidence = false;
    let mut opening = false;
    let mut passy = None;
    let mut road_vehicle = false;
    let mut impacts = false;
    let mut bollard_listen = None;
    let mut bollard_replay = None;
    let mut subscription = None;
    let mut publication: Option<PathBuf> = None;
    let mut follower: Option<(PathBuf, PathBuf)> = None;
    let mut bollard_store: Option<PathBuf> = None;
    let mut absolute_deadlines = false;
    let mut websocket_nodelay = false;
    let mut visit_manifest: Option<PathBuf> = None;
    let mut rest = Vec::new();
    let mut args = std::env::args().skip(1).peekable();
    if args.peek().is_some_and(|command| command == "export-bollard-change") {
        let [_, owner, output]: [String; 3] = args
            .collect::<Vec<_>>()
            .try_into()
            .map_err(|_| anyhow::anyhow!("usage: paris-server export-bollard-change OWNER PRIVATE_OUTPUT"))?;
        return export_bollard_change(owner.into(), output.into());
    }
    if args.peek().is_some_and(|command| matches!(command.as_str(), "contact-pair" | "contact-status")) {
        let command = args.next().expect("peeked contact command");
        return contact::administer(&command, &args.collect::<Vec<_>>());
    }
    if args.peek().is_some_and(|command| {
        matches!(command.as_str(), "transfer-walker" | "commit-walker" | "walker-transfer-status" | "walker-owner-at")
    }) {
        let command = args.next().expect("peeked walker command");
        return walker_handoff::administer(&command, &args.collect::<Vec<_>>());
    }
    if args.peek().is_some_and(|command| matches!(command.as_str(), "follow-door" | "project-door")) {
        let follow = args.next().expect("peeked door command") == "follow-door";
        return door_delivery::run(follow, &args.map(PathBuf::from).collect::<Vec<_>>());
    }
    if args.peek().is_some_and(|command| command == "transfer-door") {
        let [_, path, from, to, epoch]: [String; 5] = args
            .collect::<Vec<_>>()
            .try_into()
            .map_err(|_| anyhow::anyhow!("usage: paris-server transfer-door JOURNAL FROM TO EXPECTED_EPOCH"))?;
        let new_epoch =
            DoorStore::transfer(path.into(), &from, &to, epoch.parse().context("invalid door owner epoch")?)?;
        println!("{new_epoch}");
        return Ok(());
    }
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--visit-tag-history" => {
                anyhow::ensure!(tag_history.is_none(), "duplicate --visit-tag-history");
                tag_history = Some(PathBuf::from(args.next().context("--visit-tag-history needs a file")?));
            }
            "--visit-tag-tick-group" => tick_group = true,
            "--visit-tag-pair-writes" => pair_tag_changes = true,
            "--visit-tag-region" => {
                anyhow::ensure!(tag_region.is_none(), "duplicate --visit-tag-region");
                tag_region = Some(args.next().context("--visit-tag-region needs a name")?);
            }
            "--visit-tag-peer" => {
                anyhow::ensure!(tag_peer.is_none(), "duplicate --visit-tag-peer");
                tag_peer = Some(args.next().context("--visit-tag-peer needs a name")?);
            }
            "--visit-tag-gate-region" => {
                anyhow::ensure!(tag_gate_region.is_none(), "duplicate --visit-tag-gate-region");
                tag_gate_region = Some(args.next().context("--visit-tag-gate-region needs a name")?);
            }
            "--visit-tag-course" => tag_course = Some(args.next().context("--visit-tag-course needs a file")?.into()),
            "--visit-tag-store" => tag_store = Some(args.next().context("--visit-tag-store needs a file")?.into()),
            "--visit-door-events" => door_events = true,
            "--visit-door-follow" => {
                anyhow::ensure!(door_follow.is_none(), "duplicate --visit-door-follow");
                let path = args.next().context("--visit-door-follow needs a projection file")?;
                let binding = args.next().context("--visit-door-follow needs a stream file")?;
                door_follow = Some((path.into(), binding.into()));
            }
            "--visit-door-store" => door_path = Some(args.next().context("--visit-door-store needs a file")?.into()),
            "--entity-id-ledger" | "--entity-id-source" => {
                anyhow::ensure!(ledger_path.is_none(), "choose one entity ID ledger or source");
                if arg == "--entity-id-source" {
                    ledger_option = "--entity-id-source";
                }
                let value = args.next().context("entity ID ledger or source needs a path")?;
                ledger_path = Some(PathBuf::from(value));
            }
            "--visit-contact-region" => {
                anyhow::ensure!(contact_region.is_none(), "duplicate --visit-contact-region");
                contact_region = Some(args.next().context("--visit-contact-region needs a region name")?);
            }
            "--visit-contact-store" => {
                anyhow::ensure!(contact_store.is_none(), "duplicate --visit-contact-store");
                contact_store = Some(args.next().context("--visit-contact-store needs a journal path")?.into());
            }
            "--visit-walker-independent-peer" => independent_peer = true,
            "--visit-walker-fold-confirmations" => fold_confirmations = true,
            "--visit-walker-region" => {
                anyhow::ensure!(walker_region.is_none(), "duplicate --visit-walker-region");
                walker_region = Some(args.next().context("--visit-walker-region needs a logical region name")?);
            }
            "--visit-walker-store" => {
                anyhow::ensure!(walker_store.is_none(), "duplicate --visit-walker-store");
                walker_store = Some(args.next().context("--visit-walker-store needs a journal path")?.into());
            }
            "--region-tick-file" => {
                anyhow::ensure!(tick_file.is_none(), "duplicate --region-tick-file");
                let value = args.next().context("--region-tick-file needs a path")?;
                tick_file = Some(PathBuf::from(&value));
                tick_argument = Some(rest.len() + 1);
                rest.extend([arg, value]);
            }
            "--door-region" => {
                anyhow::ensure!(door_region.is_none(), "duplicate --door-region");
                door_region = Some(args.next().context("--door-region needs a logical region name")?);
            }
            "--visit-door-failover" => door_failover = true,
            "--visit-route-door-actions" => route_door_actions = true,
            "--street" => street = Some(args.next().context("--street needs a folder")?.into()),
            "--light-listen" => light_listen = args.next().context("--light-listen needs an address")?,
            "--horizon" => horizon = args.next().and_then(|h| h.parse().ok()).context("--horizon needs seconds")?,
            "--visit-fixed-walk" => fixed_walk = true,
            "--visit-private-opening" => opening = true,
            "--visit-stride-evidence" => evidence = true,
            "--visit-walk-admission-hint" => admission_hint = true,
            "--visit-passy-crossing" | "--visit-passy-convoy" | "--visit-passy-encounter" => {
                use osage_world_paris::road_visit::PassyPlan;
                anyhow::ensure!(passy.is_none(), "choose one Passy plan");
                passy = Some(match arg.as_str() {
                    "--visit-passy-encounter" => PassyPlan::Encounter,
                    "--visit-passy-convoy" => PassyPlan::Convoy,
                    _ => PassyPlan::Solo,
                });
            }
            "--visit-road-vehicle" => road_vehicle = true,
            "--visit-road-impacts" => impacts = true,
            "--visit-bollard-listen" => {
                anyhow::ensure!(bollard_listen.is_none(), "duplicate --visit-bollard-listen");
                bollard_listen = Some(args.next().context("--visit-bollard-listen needs an address")?.parse()?);
            }
            "--visit-bollard-subscribe" => {
                anyhow::ensure!(subscription.is_none(), "duplicate --visit-bollard-subscribe");
                let addr = args.next().context("--visit-bollard-subscribe needs an address")?.parse()?;
                let receipt = args.next().context("--visit-bollard-subscribe needs a local receipt")?;
                subscription = Some((addr, PathBuf::from(receipt)));
            }
            "--visit-bollard-publish" => {
                anyhow::ensure!(publication.is_none(), "duplicate --visit-bollard-publish");
                publication = Some(args.next().context("--visit-bollard-publish needs a file")?.into());
            }
            "--visit-bollard-follow" => {
                anyhow::ensure!(follower.is_none(), "duplicate --visit-bollard-follow");
                let source = args.next().context("--visit-bollard-follow needs the public file")?;
                let receipt = args.next().context("--visit-bollard-follow needs a local receipt")?;
                follower = Some((source.into(), receipt.into()));
            }
            "--visit-bollard-replay" => {
                anyhow::ensure!(bollard_replay.is_none(), "duplicate --visit-bollard-replay");
                let snapshot = args.next().context("--visit-bollard-replay needs the anchored snapshot")?;
                let change = args.next().context("--visit-bollard-replay needs the private change")?;
                let digest = args.next().context("--visit-bollard-replay needs the committed state digest")?;
                bollard_replay = Some((snapshot, change, digest));
            }
            "--visit-bollard-store" => {
                anyhow::ensure!(bollard_store.is_none(), "duplicate --visit-bollard-store");
                bollard_store = Some(args.next().context("--visit-bollard-store needs a file")?.into());
            }
            "--visit-websocket-nodelay" => websocket_nodelay = true,
            "--visit-absolute-deadlines" => absolute_deadlines = true,
            "--create-visit-residents" | "--visit-residents" => {
                anyhow::ensure!(resident_store.is_none(), "choose one resident store");
                let path = PathBuf::from(args.next().context("missing resident store path")?);
                resident_store = Some((path, arg == "--create-visit-residents"));
            }
            "--visit-resident-clock" => automatic_residents = true,
            "--visit-resident-checkpoints" | "--visit-resident-async" => {
                anyhow::ensure!(!resident_checkpoints, "choose one resident checkpoint mode");
                buffered_residents = arg == "--visit-resident-async";
                automatic_residents = true;
                resident_checkpoints = true;
            }
            "--visit-patrol-tick" => {
                patrol_tick = Some(args.next().context("--visit-patrol-tick needs elapsed ticks")?.parse::<u64>()?);
            }
            "--visit-certified-translations" => certify = true,
            "--visit-spatial-interest" => spatial_interest = true,
            "--visit-manifest" => visit_manifest = Some(args.next().context("--visit-manifest needs a file")?.into()),
            "--content-url" => content_url = args.next().context("--content-url needs a URL")?,
            _ => rest.push(arg),
        }
    }
    anyhow::ensure!(!evidence || spatial_interest, "--visit-stride-evidence requires --visit-spatial-interest");
    anyhow::ensure!(
        !(admission_hint || evidence)
            || (fixed_walk
                && visit_manifest.is_some()
                && walker_store.is_none()
                && walker_region.is_none()
                && tag_history.is_none()
                && !rest.iter().any(|arg| arg == "--region-at")),
        "{} requires a local --visit-manifest and --visit-fixed-walk without walker handoff or regional tag mirrors",
        if evidence { "--visit-stride-evidence" } else { "--visit-walk-admission-hint" }
    );
    anyhow::ensure!(
        !opening || (admission_hint && spatial_interest && door_path.is_some() && door_region.is_some()),
        "--visit-private-opening requires --visit-walk-admission-hint, --visit-spatial-interest and a regional door"
    );
    anyhow::ensure!(
        !impacts || cfg!(feature = "road-animation"),
        "--visit-road-impacts requires a server built with road-animation"
    );
    anyhow::ensure!(
        !impacts || (road_vehicle && spatial_interest),
        "--visit-road-impacts requires --visit-road-vehicle and --visit-spatial-interest"
    );
    anyhow::ensure!(
        !certify || (fixed_walk && spatial_interest && visit_manifest.is_some()),
        "--visit-certified-translations requires --visit-fixed-walk, --visit-spatial-interest and --visit-manifest"
    );
    let walk_mode = if fixed_walk {
        VisitWalk::Fixed {
            certify,
            admission_hint,
            evidence,
            opening,
            #[cfg(feature = "road-animation")]
            impacts,
        }
    } else {
        VisitWalk::Realtime
    };
    anyhow::ensure!(
        passy.is_none() || (fixed_walk && !road_vehicle && visit_manifest.is_some()),
        "Passy traffic requires --visit-fixed-walk and --visit-manifest without --visit-road-vehicle"
    );
    anyhow::ensure!(!road_vehicle || fixed_walk, "--visit-road-vehicle requires --visit-fixed-walk");
    anyhow::ensure!(
        !websocket_nodelay || visit_manifest.is_some(),
        "--visit-websocket-nodelay requires --visit-manifest"
    );
    anyhow::ensure!(!absolute_deadlines || fixed_walk, "--visit-absolute-deadlines requires --visit-fixed-walk");
    anyhow::ensure!(
        tag_course.is_some() == tag_store.is_some(),
        "tag requires both --visit-tag-course and --visit-tag-store"
    );
    anyhow::ensure!(tag_course.is_none() || visit_manifest.is_some(), "tag requires --visit-manifest");
    anyhow::ensure!(!(tick_group && pair_tag_changes), "choose one score grouping mode");
    anyhow::ensure!(
        !(pair_tag_changes || tick_group) || (tag_region.is_some() && tag_course.is_some()),
        "--visit-tag-pair-writes needs a regional sporting visit"
    );
    let regional_tag = regional_tag::RegionalTag::configured(
        tag_history,
        tag_region,
        tag_peer,
        tag_gate_region,
        ledger_path.as_deref(),
        tick_file.as_deref(),
    )?;
    if let Some(sport) = &regional_tag {
        anyhow::ensure!(
            tag_course.is_some() && fixed_walk && !rest.iter().any(|arg| arg == "--region-at"),
            "regional tag needs a local fixed-walk sporting visit"
        );
        anyhow::ensure!(
            walker_region.iter().chain(contact_region.iter()).all(|name| name == sport.region()),
            "tag, walker and contact must name the same local region"
        );
    }
    anyhow::ensure!(
        door_follow.is_none()
            || (visit_manifest.is_some()
                && door_path.is_none()
                && ledger_path.is_some()
                && !rest.iter().any(|arg| arg == "--region-at")),
        "--visit-door-follow requires a local mapped visit and entity ID ledger or source without --visit-door-store"
    );
    anyhow::ensure!(!door_failover || door_region.is_some(), "--visit-door-failover requires --door-region");
    anyhow::ensure!(!route_door_actions || door_region.is_some(), "--visit-route-door-actions requires --door-region");
    anyhow::ensure!(
        walker_region.is_some() == walker_store.is_some(),
        "walker handoff requires both --visit-walker-region and --visit-walker-store"
    );
    anyhow::ensure!(
        contact_region.is_some() == contact_store.is_some(),
        "regional contact requires both --visit-contact-region and --visit-contact-store"
    );
    if contact_store.is_some() {
        anyhow::ensure!(
            fixed_walk
                && visit_manifest.is_some()
                && ledger_path.is_some()
                && tick_file.is_some()
                && !rest.iter().any(|arg| arg == "--region-at"),
            "regional contact requires a local --visit-manifest, --visit-fixed-walk, an entity ID ledger or source and --region-tick-file"
        );
        if let Some(walker) = &walker_region {
            anyhow::ensure!(
                Some(walker) == contact_region.as_ref(),
                "contact and walker must name the same logical region"
            );
        }
    }
    anyhow::ensure!(
        !independent_peer || walker_store.is_some() && contact_store.is_none() && tag_course.is_none(),
        "--visit-walker-independent-peer requires a walker store and a visit without sporting or contact simulation"
    );
    anyhow::ensure!(
        !fold_confirmations || walker_store.is_some(),
        "--visit-walker-fold-confirmations requires a walker store"
    );
    if walker_store.is_some() {
        anyhow::ensure!(
            fixed_walk && visit_manifest.is_some(),
            "walker handoff requires --visit-fixed-walk and --visit-manifest"
        );
        anyhow::ensure!(
            ledger_path.is_some() && tick_file.is_some() && !rest.iter().any(|arg| arg == "--region-at"),
            "walker handoff requires --region-tick-file and an entity ID ledger or source on the local region"
        );
    }
    anyhow::ensure!(
        !door_events
            || (visit_manifest.is_some()
                && door_path.is_some()
                && ledger_path.is_some()
                && tick_file.is_some()
                && !rest.iter().any(|arg| arg == "--region-at")),
        "--visit-door-events requires a local visit door store, an ID ledger or source and --region-tick-file"
    );
    if door_region.is_some() {
        anyhow::ensure!(
            visit_manifest.is_some() && door_path.is_some(),
            "--door-region requires --visit-manifest and --visit-door-store"
        );
        anyhow::ensure!(
            ledger_path.is_some() && !rest.iter().any(|s| s == "--region-at"),
            "--door-region requires an entity ID ledger or source on the local region"
        );
    }
    anyhow::ensure!(
        publication.is_none() || bollard_store.is_some(),
        "--visit-bollard-publish requires --visit-bollard-store"
    );
    anyhow::ensure!(
        bollard_listen.is_none() || bollard_store.is_some(),
        "--visit-bollard-listen requires --visit-bollard-store"
    );
    anyhow::ensure!(
        bollard_replay.is_none() || bollard_store.is_some(),
        "--visit-bollard-replay requires --visit-bollard-store"
    );
    let roles =
        [bollard_store.is_some(), follower.is_some(), subscription.is_some()].into_iter().filter(|v| *v).count();
    anyhow::ensure!(roles <= 1, "choose one bollard owner, file follower or network subscriber");
    let has_bollard = roles == 1;
    anyhow::ensure!(
        !has_bollard || (visit_manifest.is_some() && ledger_path.is_some() && !rest.iter().any(|s| s == "--region-at")),
        "bollard owner or follower requires --visit-manifest and an entity ID ledger or source on the local region"
    );
    if let Some(path) = &mut ledger_path {
        if door_region.is_some() {
            *path = path.canonicalize().context("locating the shared door entity ID ledger")?;
        }
        rest.extend([ledger_option.to_owned(), path.to_str().context("invalid ledger path encoding")?.to_owned()]);
    }
    anyhow::ensure!(
        patrol_tick.is_none() || (visit_manifest.is_some() && !road_vehicle && passy.is_none()),
        "--visit-patrol-tick requires --visit-manifest without a vehicle or Passy crossing"
    );
    anyhow::ensure!(
        resident_store.is_none()
            || (visit_manifest.is_some()
                && ledger_path.is_some()
                && !road_vehicle
                && passy.is_none()
                && !rest.iter().any(|arg| arg == "--region-at")),
        "residents require a local mapped walk and a durable entity ID ledger or source"
    );
    anyhow::ensure!(
        !automatic_residents || (resident_store.is_some() && patrol_tick.is_none()),
        "--visit-resident-clock requires a resident store without --visit-patrol-tick"
    );
    anyhow::ensure!(
        !resident_checkpoints || (fixed_walk && tick_file.is_some()),
        "resident checkpoints require --visit-fixed-walk and --region-tick-file"
    );
    if let Some(path) = visit_manifest {
        anyhow::ensure!(street.is_none(), "--visit-manifest and --street select different scenes");
        let base = url::Url::parse(&content_url).context("--visit-manifest needs an absolute --content-url")?;
        anyhow::ensure!(
            matches!(base.scheme(), "http" | "https")
                && base.host_str().is_some()
                && base.path().ends_with('/')
                && base.query().is_none()
                && base.fragment().is_none(),
            "--content-url must be an HTTP(S) root ending in /"
        );
        let (visit, driver) = if let Some(plan) = passy {
            (visit::load_passy(&path, has_bollard, plan)?, None)
        } else if has_bollard {
            visit::load_features(&path, road_vehicle, true)?
        } else if road_vehicle {
            visit::load_with_road(&path, true)?
        } else {
            (visit::load(&path)?, None)
        };
        #[cfg(feature = "road-animation")]
        let driver = if impacts {
            use osage_world_paris::{human_profile, road_vehicle::impact::animation::HumanMotion};
            let root = osage_content::root()
                .context("--visit-road-impacts needs the installed Quaternius assets")?
                .join("quaternius");
            let read = |file: &str| {
                std::fs::read(root.join(file)).with_context(|| format!("reading {}", root.join(file).display()))
            };
            let model = read("humans/Superhero_Male_FullBody.gltf")?;
            let mut motion =
                HumanMotion::load(&model, &read("moves/UAL1_Standard.glb")?, "Walk_Loop", &human_profile::human())
                    .map_err(anyhow::Error::msg)?;
            let name = "Move_get_up_from_the_ground";
            let path = root.with_file_name("kinemiq").join(format!("{name}.glb"));
            if path.try_exists()? {
                motion.set_recovery(&model, &std::fs::read(&path)?, name).map_err(anyhow::Error::msg)?;
            }
            Some(driver.context("missing road vehicle for impact trial")?.with_patrol_impacts(motion))
        } else {
            driver
        };
        let bollard = if let Some(store) = bollard_store {
            let recipe = visit.bollard.as_ref().expect("required bollard admission");
            let owner = osage_world_paris::bollard::BollardStore::open(
                store,
                ledger_path.clone().expect("checked ledger"),
                visit.digest,
                recipe.model,
                recipe.anchor,
            )?
            .with_collision(recipe.collision.clone());
            let owner = match bollard_replay {
                Some((snapshot, change, digest)) => {
                    owner.with_replay(&std::fs::read(snapshot)?, &std::fs::read(change)?, &digest)?
                }
                None => owner,
            };
            let owner = match bollard_listen {
                Some(addr) => owner.with_snapshot_sink(bollard_link::listen(addr)?),
                None => owner,
            };
            Some(match publication {
                Some(path) => owner.with_publication(path)?,
                None => owner,
            })
        } else {
            None
        };
        let replica = if let Some((addr, receipt)) = subscription {
            let recipe = visit.bollard.as_ref().expect("required bollard admission");
            Some(osage_world_paris::bollard::Replica::subscribe(
                bollard_link::subscribe(addr)?,
                receipt,
                visit.digest,
                recipe.model,
                recipe.anchor,
                recipe.collision.clone(),
            )?)
        } else if let Some((source, receipt)) = follower {
            let recipe = visit.bollard.as_ref().expect("required bollard admission");
            Some(osage_world_paris::bollard::Replica::open(
                source,
                receipt,
                visit.digest,
                recipe.model,
                recipe.anchor,
                recipe.collision.clone(),
            )?)
        } else {
            None
        };
        let contact = match (contact_store, contact_region) {
            (Some(store), Some(region)) => Some(ContactStore::open(
                store,
                region,
                visit.digest,
                ledger_path.clone().expect("checked contact ledger"),
                tick_file.clone().expect("checked contact clock"),
            )?),
            _ => None,
        };
        use osage_world_paris::door::replica::{Replica as DoorReplica, ReplicaVisit};
        let following = if let Some((path, binding)) = door_follow {
            anyhow::ensure!(visit.door_panel.is_none(), "a logical door replica cannot drive physical collision");
            let stream = serde_json::from_slice(&std::fs::read(binding)?)?;
            Some(DoorReplica::open(path, stream, visit.digest)?)
        } else {
            None
        };
        let panel = visit.door_panel.filter(|_| door_path.is_some());
        if (panel.is_some() || automatic_residents || door_events)
            && let (Some(path), Some(index)) = (&mut tick_file, tick_argument)
        {
            // Both the region scheduler and action writer follow the same named
            // file when the operator atomically replaces it to release a tick.
            *path = path.canonicalize().context("resolve regional visit clock")?;
            rest[index] = path.to_str().context("regional clock path must be UTF-8")?.to_owned();
        }
        anyhow::ensure!(
            panel.is_none() || walker_region.is_none() || door_region.is_some(),
            "walker handoff with a moving passage door requires its shared --door-region journal"
        );
        let handoff = match (walker_store, walker_region) {
            (Some(store), Some(region)) => Some(
                WalkerCoordinator::open_with_panel(
                    store,
                    region,
                    visit.digest,
                    ledger_path.clone().expect("checked walker ledger"),
                    tick_file.clone().expect("checked walker clock"),
                    panel.and(door_path.clone()),
                )?
                .with_independent_peer(independent_peer)
                .with_folded_confirmations(fold_confirmations),
            ),
            _ => None,
        };
        let door = door_path
            .map(|path| match door_region {
                Some(region) => {
                    let door = DoorStore::open_region(
                        path,
                        region,
                        visit.digest,
                        ledger_path.clone().expect("checked shared ledger"),
                    )?;
                    let door = if door_events {
                        door.with_shared_events(tick_file.as_deref().expect("checked event clock"))?
                    } else {
                        door
                    };
                    let door = if door_failover { door.with_owner_failover()? } else { door };
                    if route_door_actions { door.with_action_relay() } else { Ok(door) }
                }
                None if door_events => {
                    DoorStore::open_events(path, visit.digest, tick_file.as_deref().expect("checked event clock"))
                }
                None => DoorStore::open(path),
            })
            .transpose()?;
        let door = door
            .map(|mut d| {
                if panel.is_some() {
                    d = d.with_panel_clock(tick_file.clone())?;
                }
                #[cfg(feature = "road-animation")]
                if impacts && let Some(bytes) = &visit.acoustics {
                    d = d.with_acoustics(bytes)?;
                }
                Ok::<_, std::io::Error>(d.at_hinge(visit.hinge))
            })
            .transpose()?;
        anyhow::ensure!(!opening || panel.is_some(), "--visit-private-opening requires a physical panel");
        let walk = match panel {
            Some(panel) => visit.walk.with_door(panel),
            None => visit.walk,
        };
        let walk = if let Some((store, create)) = resident_store {
            use osage_world_paris::ResidentClock;
            let clock = automatic_residents.then_some(match tick_file {
                Some(path) if buffered_residents => ResidentClock::Buffered(path),
                Some(path) if resident_checkpoints => ResidentClock::Checkpointed(path),
                Some(path) => ResidentClock::Region(path),
                None => ResidentClock::UnixNanos,
            });
            walk.with_resident_store(store, ledger_path.expect("checked resident ledger"), visit.digest, create, clock)?
        } else {
            walk
        };
        let world = ParisWorld {
            door,
            walk: Arc::new(walk.with_patrol_tick(patrol_tick.unwrap_or_default())),
            walkers: Walkers::default(),
            light_port: 0,
            horizon: 0.,
            manifest_sha256: Some(visit.digest),
        };
        let config = Config {
            world_name: "osage-paris".to_owned(),
            tick_hz: TICK_HZ,
            content_base_url: content_url,
            absolute_region_deadlines: absolute_deadlines,
            websocket_nodelay: websocket_nodelay || tag_course.is_some(),
            independent_pairing: pair_tag_changes.then_some(regional_tag::SCORE_PAIR),
            independent_tick_group: tick_group.then_some(regional_tag::SCORE_PAIR),
            projected_transform_source: regional_tag.as_ref().map(|_| "paris.tag_display/1"),
            ..Config::default()
        };
        if let (Some(course_path), Some(journal_path)) = (tag_course, tag_store) {
            use osage_world_paris::tag::{SportingParis, TagCourse, TagStore};
            use sha2::{Digest, Sha256};
            let bytes = std::fs::read(&course_path).with_context(|| format!("reading {}", course_path.display()))?;
            let mut course: TagCourse = serde_json::from_slice(&bytes)?;
            let digest = visit::hex(&visit.digest);
            course.validate(&digest).map_err(anyhow::Error::msg)?;
            let binding = format!("{digest}/{}", visit::hex(&Sha256::digest(&bytes)));
            let (store, history) = if let Some(regional) = regional_tag {
                let (score, history) = regional.open(journal_path, &binding, &mut course)?;
                (score, Some(history))
            } else {
                (TagStore::open(journal_path, binding)?, None)
            };
            return run_scoped_visit(
                ReplicaVisit::new(
                    osage_world_paris::bollard::BollardVisit::new(
                        osage_world_paris::road_visit::RoadVisit::new(
                            SportingParis::new(world, store, course)
                                .map_err(anyhow::Error::msg)?
                                .with_regional_history(history),
                            driver,
                        )
                        .with_passy(visit.passy),
                        bollard,
                    )?
                    .with_replica(replica)?,
                    following,
                )?,
                config,
                rest,
                walk_mode,
                spatial_interest,
                handoff,
                contact,
            );
        }
        return run_scoped_visit(
            ReplicaVisit::new(
                osage_world_paris::bollard::BollardVisit::new(
                    osage_world_paris::road_visit::RoadVisit::new(world, driver).with_passy(visit.passy),
                    bollard,
                )?
                .with_replica(replica)?,
                following,
            )?,
            config,
            rest,
            walk_mode,
            spatial_interest,
            handoff,
            contact,
        );
    }
    anyhow::ensure!(!fixed_walk, "--visit-fixed-walk requires --visit-manifest");
    anyhow::ensure!(!spatial_interest, "--visit-spatial-interest requires --visit-manifest");
    anyhow::ensure!(door_path.is_none(), "--visit-door-store requires --visit-manifest");
    let street = match street {
        Some(folder) => folder,
        None => osage_content::root().context("no asset content here: give --street")?.join("orca/bistro/out"),
    };
    let walk = Walk::parse(
        &std::fs::read_to_string(street.join("walk.json")).context("walk.json (tools/bistro/export.py)")?,
        &std::fs::read(street.join("walk.bin")).context("walk.bin")?,
    )
    .map_err(anyhow::Error::msg)?;
    let tiles_folder = street.join("tiles");
    let present: HashSet<String> = std::fs::read_to_string(tiles_folder.join("index.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<String>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .collect();
    eprintln!("paris: walk grid of {}, {} tiles of light", street.display(), present.len());
    let walkers = Walkers::default();
    let listener =
        TcpListener::bind(&light_listen).with_context(|| format!("the server of light on {light_listen}"))?;
    let port = listener.local_addr()?.port();
    let seen = walkers.clone();
    let need: Arc<http::Need> = Arc::new(move |query: &str| {
        let id = query.split('&').find_map(|kv| kv.strip_prefix("walker="))?.parse::<u64>().ok()?;
        let walker = *seen.0.lock().ok()?.get(&id)?;
        // The probes inside the cubes on the walker's way (D-137, D-139), or
        // their blocks' surface tiles where those are not baked (D-136):
        // what is on its way, and what is beside it (D-142).
        let needed = tiles::needed_light(walker.eyes, walker.velocity, horizon, |k| present.contains(k));
        serde_json::to_string(&needed).ok()
    });
    http::serve(listener, tiles_folder, need)?;
    eprintln!("paris: light on port {port}, {horizon} s ahead");
    let world =
        ParisWorld { door: None, walk: Arc::new(walk), walkers, light_port: port, horizon, manifest_sha256: None };
    let config = Config {
        world_name: "osage-paris".to_owned(),
        tick_hz: TICK_HZ,
        content_base_url: content_url,
        ..Config::default()
    };
    osage_server::cli::run_with(world, config, rest)
}
