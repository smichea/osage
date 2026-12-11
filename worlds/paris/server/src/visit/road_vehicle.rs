// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Result, ensure};
use osage_world_paris::{
    road_vehicle::{RoadSurface, RoadVehicle},
    road_visit::Driver,
};
use serde::Deserialize;

#[derive(Deserialize)]
struct Course {
    version: u32,
    id: String,
    collider: String,
    spawn_xz: [f32; 2],
    forward_xz: [f32; 2],
    surface: RoadSurface,
}
#[derive(Deserialize)]
struct Contact {
    shapes: Vec<Shape>,
}
#[derive(Deserialize)]
struct Shape {
    name: String,
    positions: Vec<f32>,
    indices: Vec<u32>,
}

pub(super) fn admit(course: &[u8], contact: &[u8]) -> Result<Driver> {
    let course: Course = serde_json::from_slice(course)?;
    ensure!(
        course.version == 1 && !course.id.is_empty() && course.collider == "collider/road",
        "invalid road vehicle course"
    );
    let contact: Contact = serde_json::from_slice(contact)?;
    let mut matches = contact.shapes.into_iter().filter(|s| s.name == course.collider);
    let road = matches.next().ok_or_else(|| anyhow::anyhow!("missing road surface"))?;
    ensure!(matches.next().is_none(), "ambiguous road surface");
    ensure!(road.positions.len().is_multiple_of(3) && road.indices.len().is_multiple_of(3), "incomplete road triangle");
    let vertices = road.positions.chunks_exact(3).map(|p| [p[0], p[1], p[2]]).collect();
    let indices = road.indices.chunks_exact(3).map(|i| [i[0], i[1], i[2]]).collect();
    let car = RoadVehicle::new(vertices, indices, course.spawn_xz, course.forward_xz, course.surface)
        .map_err(anyhow::Error::msg)?;
    Ok(Driver::new(course.id, car))
}
