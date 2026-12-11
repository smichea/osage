// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#[path = "visit/road_vehicle.rs"]
mod road_vehicle;

use anyhow::{Context, Result, ensure};
use osage_world_paris::walk::Walk;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, fs, path::Path};

#[derive(Deserialize)]
struct File {
    path: String,
    sha256: String,
    bytes: u64,
}

#[derive(Deserialize)]
struct Manifest {
    version: u32,
    scene: String,
    files: HashMap<String, File>,
}

pub(super) fn hex(digest: &[u8]) -> String {
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub struct Visit {
    pub walk: Walk,
    pub digest: [u8; 32],
    pub hinge: [f32; 3],
}

#[derive(Deserialize)]
struct Door {
    id: String,
    hinge: [f32; 3],
}

pub fn load(path: &Path) -> Result<Visit> {
    Ok(load_with_road(path, false)?.0)
}

pub fn load_with_road(path: &Path, enable: bool) -> Result<(Visit, Option<osage_world_paris::road_visit::Driver>)> {
    let manifest = fs::read(path).with_context(|| format!("reading {}", path.display()))?;
    let digest = Sha256::digest(&manifest);
    let name = format!("{}.json", hex(&digest));
    ensure!(path.file_name().and_then(|n| n.to_str()) == Some(&name), "manifest filename differs from its digest");
    let folder = path.parent().context("missing manifest directory")?;
    ensure!(folder.ends_with("manifests"), "expected manifests/<digest>.json");
    let root = folder.parent().context("missing bundle directory")?;
    let manifest: Manifest = serde_json::from_slice(&manifest)?;
    ensure!(manifest.version == 1 && manifest.scene == "grenelle-ground", "unsupported visit manifest");
    let mut header = String::new();
    let mut heights = Vec::new();
    let mut hinge = None;
    let mut road = Vec::new();
    let mut contact = Vec::new();
    for (role, extension) in [
        ("route", "json"),
        ("contact", "json"),
        ("visual", "glb"),
        ("door", "json"),
        ("walkHeader", "json"),
        ("walkHeights", "bin"),
    ]
    .into_iter()
    .chain(enable.then_some(("roadVehicle", "json")))
    {
        let file = manifest.files.get(role).with_context(|| format!("manifest missing {role}"))?;
        ensure!(
            file.sha256.len() == 64
                && file.sha256.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
                && file.path == format!("objects/{}.{extension}", file.sha256),
            "invalid immutable path for {role}"
        );
        let bytes = fs::read(root.join(&file.path)).with_context(|| format!("reading {role}"))?;
        ensure!(
            bytes.len() as u64 == file.bytes && hex(&Sha256::digest(&bytes)) == file.sha256,
            "{role} bytes differ from manifest"
        );
        match role {
            "door" => {
                let door: Door = serde_json::from_slice(&bytes)?;
                ensure!(door.id == "grenelle-door" && door.hinge.iter().all(|v| v.is_finite()), "invalid visit door");
                hinge = Some(door.hinge);
            }
            "walkHeader" => header = String::from_utf8(bytes)?,
            "walkHeights" => heights = bytes,
            "roadVehicle" => road = bytes,
            "contact" if enable => contact = bytes,
            _ => (),
        }
    }
    let walk = Walk::parse(&header, &heights).map_err(anyhow::Error::msg)?;
    ensure!(walk.holds([walk.start.x, walk.start.z].into()), "arrival is unsupported on the visit walk grid");
    let driver = enable.then(|| road_vehicle::admit(&road, &contact)).transpose()?;
    Ok((Visit { walk, digest: digest.into(), hinge: hinge.context("missing door")? }, driver))
}
