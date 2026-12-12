// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Result, ensure};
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
    let (vertices, indices) = surface(contact, course.drive.as_ref().map(|_| scene))?;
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
    let car = RoadVehicle::new(vertices, indices, course.spawn_xz, course.forward_xz, course.surface)
        .map_err(anyhow::Error::msg)?;
    let driver = Driver::new(course.id, car);
    Ok(if course.drive.is_some() { driver.with_deck_crossing() } else { driver })
}

pub(super) fn surface(contact: &[u8], scene: Option<&str>) -> Result<osage_world_paris::walk::TriangleMesh> {
    let contact: Contact = serde_json::from_slice(contact)?;
    if let Some(scene) = scene {
        ensure!(contact.scene_sha256 == scene, "road collider and visual scene differ");
    }
    let mut matches = contact.shapes.into_iter().filter(|s| s.name == "collider/road");
    let road = matches.next().ok_or_else(|| anyhow::anyhow!("missing road surface"))?;
    ensure!(matches.next().is_none(), "ambiguous road surface");
    let (vertices, trailing_positions) = road.positions.as_chunks::<3>();
    let (indices, trailing_indices) = road.indices.as_chunks::<3>();
    ensure!(trailing_positions.is_empty() && trailing_indices.is_empty(), "incomplete road triangle");
    Ok((vertices.to_vec(), indices.to_vec()))
}
