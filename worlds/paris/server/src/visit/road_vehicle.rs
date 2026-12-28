// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Context, Result, ensure};
use osage_world_paris::walk::TriangleMesh;
use osage_world_paris::{
    road_vehicle::{RoadSurface, RoadVehicle},
    road_visit::Driver,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};

#[derive(Deserialize)]
struct Course {
    version: u32,
    id: String,
    collider: String,
    spawn_xz: [f32; 2],
    forward_xz: [f32; 2],
    surface: RoadSurface,
    drive: Option<String>,
}
#[derive(Deserialize)]
struct Contact {
    #[serde(default)]
    scene_sha256: String,
    shapes: Vec<Shape>,
}
#[derive(Deserialize)]
struct Shape {
    name: String,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

pub(super) fn admit(course: &[u8], contact: &[u8], scene: &str) -> Result<Driver> {
    let course: Course = serde_json::from_slice(course)?;
    ensure!(
        course.version == 1 && !course.id.is_empty() && course.collider == "collider/road",
        "invalid road vehicle course"
    );
    let contact: Contact = serde_json::from_slice(contact)?;
    let mapped = contact.shapes.iter().any(|s| s.name.starts_with(BUILDING) || s.name == ARCH);
    let (vertices, indices) = contact.road((course.drive.is_some() || mapped).then_some(scene))?;
    if let Some(drive) = &course.drive {
        ensure!(drive == "grenelle-deck-100m/1", "unknown road vehicle drive");
        // Audited wheel-ray surface, in the local east/up/south frame. Other visit roles may differ.
        let mut hash = Sha256::new();
        for coord in vertices.iter().flatten() {
            hash.update(coord.to_le_bytes());
        }
        for index in indices.iter().flatten() {
            hash.update(index.to_le_bytes());
        }
        ensure!(
            vertices.len() == 876
                && indices.len() == 292
                && super::hex(&hash.finalize()) == "81e3486befe364750026c9d044d74a10a35e5d9a91d06a4209fd67f56920ee29",
            "100 m crossing requires the verified Grenelle road mesh"
        );
        // Station 2.75 and the legal orientation from TRONROUT0000002005284711, rounded to f32.
        ensure!(
            course.spawn_xz == [68.7266, 90.25832] && course.forward_xz == [-0.55370873, -0.83271044],
            "100 m crossing requires the verified Grenelle departure"
        );
    }
    let mut car = RoadVehicle::new(vertices, indices, course.spawn_xz, course.forward_xz, course.surface)
        .map_err(anyhow::Error::msg)?;
    let mut ids = std::collections::BTreeSet::new();
    for shape in &contact.shapes {
        if let Some(id) = shape.name.strip_prefix(BUILDING) {
            ensure!(
                !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()),
                "invalid building collider {}",
                shape.name
            );
        } else if shape.name != ARCH {
            continue;
        }
        ensure!(ids.insert(&shape.name), "repeated road obstacle {}", shape.name);
        let (points, faces) = shape.triangles()?;
        car = car.with_building(points, faces).map_err(anyhow::Error::msg).with_context(|| shape.name.clone())?;
    }
    let driver = Driver::new(course.id, car);
    Ok(if course.drive.is_some() { driver.with_deck_crossing() } else { driver })
}

const ARCH: &str = "collider/cygnes-arch";
const BUILDING: &str = "collider/BATIMENT";

impl Shape {
    fn triangles(&self) -> Result<TriangleMesh> {
        let (vertices, trailing_positions) = self.positions.as_chunks::<3>();
        let (indices, trailing_indices) = self.indices.as_chunks::<3>();
        ensure!(trailing_positions.is_empty() && trailing_indices.is_empty(), "incomplete triangle in {}", self.name);
        Ok((vertices.to_vec(), indices.to_vec()))
    }
}

impl Contact {
    fn road(&self, scene: Option<&str>) -> Result<TriangleMesh> {
        if let Some(scene) = scene {
            ensure!(!scene.is_empty() && self.scene_sha256 == scene, "road collider and visual scene differ");
        }
        let mut matches = self.shapes.iter().filter(|s| s.name == "collider/road");
        let road = matches.next().context("missing road surface")?;
        ensure!(matches.next().is_none(), "ambiguous road surface");
        road.triangles()
    }
}

pub(super) fn surface(contact: &[u8], scene: Option<&str>) -> Result<TriangleMesh> {
    serde_json::from_slice::<Contact>(contact)?.road(scene)
}

pub(super) fn passy(
    course: &[u8],
    contact: &[u8],
    scene: &str,
    ends: [[f32; 2]; 2],
    plan: osage_world_paris::road_visit::PassyPlan,
) -> Result<osage_world_paris::road_visit::PassyDrive> {
    let course: Course = serde_json::from_slice(course)?;
    let contact: Contact = serde_json::from_slice(contact)?;
    ensure!(
        course.version == 1
            && course.collider == "collider/road"
            && course.surface == RoadSurface::DryAsphalt
            && course.drive.is_none(),
        "unexpected Passy trial vehicle"
    );
    ensure!(!scene.is_empty() && contact.scene_sha256 == scene, "Passy collider and visual scene differ");
    let mut surfaces = contact.shapes.iter().filter(|s| s.name == "collider/passy-avenue");
    let road = surfaces.next().context("missing Passy surface")?;
    ensure!(surfaces.next().is_none(), "ambiguous Passy surface");
    osage_world_paris::road_visit::PassyDrive::new(course.id, ends, road.triangles()?, plan).map_err(anyhow::Error::msg)
}
