// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

#[path = "visit/bollard_mesh.rs"]
mod bollard_mesh;
#[path = "visit/road_vehicle.rs"]
mod road_vehicle;

use anyhow::{Context, Result, ensure};
use osage_world_paris::walk::{BollardCollision, DoorPanel, Walk};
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
    pub door_panel: Option<DoorPanel>,
    pub bollard: Option<Bollard>,
}

pub struct Bollard {
    pub collision: BollardCollision,
    pub anchor: [f32; 3],
    pub model: [u8; 32],
}

#[derive(Deserialize)]
struct BollardRecipe {
    version: u32,
    id: String,
    anchor_m: [f32; 3],
    model_sha256: String,
    detached_pivot_m: [f32; 3],
    detached_rotation_xyzw: [f32; 4],
    collider: String,
    contact_sha256: String,
}

#[derive(Deserialize)]
struct Door {
    id: String,
    hinge: [f32; 3],
}

#[derive(Deserialize)]
struct LeafDimensions {
    size: [f32; 3],
    frame_yaw_deg: f32,
    angle_deg: f32,
}

#[derive(Deserialize)]
struct PassageDoor {
    version: u32,
    door_id: String,
    door_sha256: String,
    source_contact_sha256: String,
    hinge_m: [f32; 3],
    closed_yaw_deg: f32,
    open_angle_deg: f32,
}

pub fn load(path: &Path) -> Result<Visit> {
    Ok(load_with_road(path, false)?.0)
}

pub fn load_with_road(path: &Path, enable: bool) -> Result<(Visit, Option<osage_world_paris::road_visit::Driver>)> {
    load_features(path, enable, false)
}

pub fn load_features(
    path: &Path,
    road_enabled: bool,
    bollard_enabled: bool,
) -> Result<(Visit, Option<osage_world_paris::road_visit::Driver>)> {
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
    let mut door_recipe = None;
    let mut dimensions = None;
    let mut passage_recipe = None;
    let mut bollard_recipe = None;
    let mut bollard_model = None;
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
    .chain(manifest.files.contains_key("doorAcoustics").then_some(("doorAcoustics", "json")))
    .chain(road_enabled.then_some(("roadVehicle", "json")))
    .chain(bollard_enabled.then_some(("bollard", "json")))
    .chain(bollard_enabled.then_some(("bollardModel", "glb")))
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
                if manifest.files.contains_key("doorAcoustics") {
                    dimensions = Some(serde_json::from_slice::<LeafDimensions>(&bytes)?);
                }
                door_recipe = Some(door);
            }
            "doorAcoustics" => passage_recipe = Some(serde_json::from_slice::<PassageDoor>(&bytes)?),
            "walkHeader" => header = String::from_utf8(bytes)?,
            "walkHeights" => heights = bytes,
            "roadVehicle" => road = bytes,
            "contact" if road_enabled || bollard_enabled => contact = bytes,
            "bollard" => bollard_recipe = Some(serde_json::from_slice::<BollardRecipe>(&bytes)?),
            "bollardModel" => bollard_model = Some((<[u8; 32]>::from(Sha256::digest(&bytes)), bytes)),
            _ => (),
        }
    }
    let walk = Walk::parse(&header, &heights).map_err(anyhow::Error::msg)?;
    ensure!(walk.holds([walk.start.x, walk.start.z].into()), "arrival is unsupported on the visit walk grid");
    let bollard = bollard_recipe
        .zip(bollard_model)
        .map(|(r, (model, bytes))| -> Result<_> {
            ensure!(
                r.version == 1
                    && r.id == osage_world_paris::bollard::ID
                    && r.collider == "collider/road"
                    && r.contact_sha256 == manifest.files["contact"].sha256
                    && r.model_sha256 == hex(&model)
                    && r.anchor_m.iter().all(|v| v.is_finite()),
                "invalid bollard recipe or model binding"
            );
            let road = road_vehicle::surface(&contact, Some(&manifest.files["visual"].sha256))?;
            let collision = BollardCollision::new(
                road,
                bollard_mesh::read(&bytes)?,
                r.anchor_m,
                r.detached_pivot_m,
                r.detached_rotation_xyzw,
            )
            .map_err(anyhow::Error::msg)?;
            Ok(Bollard { anchor: r.anchor_m, model, collision })
        })
        .transpose()?;
    let walk = if let Some(b) = &bollard { walk.with_bollard(b.collision.clone()) } else { walk };
    let driver =
        road_enabled.then(|| road_vehicle::admit(&road, &contact, &manifest.files["visual"].sha256)).transpose()?;
    let door = door_recipe.context("missing door")?;
    let door_panel = passage_recipe
        .map(|p| -> Result<DoorPanel> {
            let leaf = dimensions.context("missing passage door dimensions")?;
            ensure!(
                p.version == 1
                    && p.door_id == door.id
                    && p.door_sha256 == manifest.files["door"].sha256
                    && p.source_contact_sha256 == manifest.files["contact"].sha256
                    && p.hinge_m == door.hinge
                    && p.closed_yaw_deg == leaf.frame_yaw_deg
                    && p.open_angle_deg == leaf.angle_deg,
                "passage collision does not match the visit door geometry"
            );
            DoorPanel::new(door.hinge, leaf.size, p.closed_yaw_deg, p.open_angle_deg)
                .context("invalid passage door dimensions or pose")
        })
        .transpose()?;
    Ok((Visit { walk, digest: digest.into(), hinge: door.hinge, door_panel, bollard }, driver))
}
