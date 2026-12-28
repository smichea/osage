// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Direct transmission through acoustic surfaces between a contact and its receiver.
use crate::{object::Crossing, scene::Sector};
use osage_paris_soundscape::{scene::Scene, space::Vec3, ways::Face};
pub(super) use osage_paris_voices::transmission::Transmission;
use serde::Serialize;

#[derive(Clone, Copy)]
pub(super) struct Geometry<'a> {
    pub object: Option<&'a crate::object::AcousticGeometry>,
    pub colliders: &'a [osage_dynamics::StaticMesh],
    pub bundled_bridge: bool,
}

impl<'a> From<&'a Sector> for Geometry<'a> {
    fn from(sector: &'a Sector) -> Self {
        Self {
            object: sector.object.as_ref().map(|o| &o.sound),
            colliders: &sector.colliders,
            bundled_bridge: sector.bundled_bridge,
        }
    }
}

#[derive(Serialize)]
pub(super) struct DirectPath {
    pub(super) crossings: Vec<Crossing>,
    candidates_tested: usize,
    pub(super) transmission_energy: [f64; 3],
}

impl DirectPath {
    pub(super) fn trace(sector: Geometry, bridge: &Scene, start: Vec3, end: Vec3, seconds: f64) -> Self {
        Self::trace_leg(sector, bridge, start, end, seconds, [None, None])
    }

    pub(super) fn trace_leg(
        sector: Geometry,
        bridge: &Scene,
        start: Vec3,
        end: Vec3,
        seconds: f64,
        ends: [Option<&crate::object::ExteriorWedge>; 2],
    ) -> Self {
        let (crossings, candidates_tested) = if let Some(object) = sector.object {
            object.sound_crossings(
                sector.colliders,
                start.array().map(|x| x as f32),
                end.array().map(|x| x as f32),
                ends,
            )
        } else if sector.bundled_bridge {
            let mut found = Vec::new();
            let mut tested = 0;
            for (index, surface) in bridge.surfaces.iter().enumerate().filter(|(_, s)| s.occludes) {
                let Some(material) = surface.acoustic else { continue };
                let face = Face::new(bridge.corners(index, seconds), material, surface.reflects, true);
                tested += 1;
                if let Some(point) = face.crossed(start, end) {
                    let distance_m = start.distance(point);
                    if distance_m >= 0.0001 && point.distance(end) >= 0.0001 {
                        found.push(Crossing {
                            shells: None,
                            id: surface.id.clone(),
                            owner_path: bridge.tree.path(surface.node).into_iter().map(str::to_owned).collect(),
                            material: None,
                            transmission: Some(material.transmission),
                            distance_m,
                        });
                    }
                }
            }
            found.sort_by(|a, b| {
                a.distance_m
                    .total_cmp(&b.distance_m)
                    .then_with(|| a.owner_path.cmp(&b.owner_path))
                    .then_with(|| a.id.cmp(&b.id))
            });
            (found, tested)
        } else {
            (Vec::new(), 0)
        };
        let mut transmission_energy = [1.; 3];
        for material in crossings.iter().filter_map(|c| c.transmission) {
            for (energy, fraction) in transmission_energy.iter_mut().zip(material) {
                *energy *= fraction;
            }
        }
        Self { crossings, candidates_tested, transmission_energy }
    }
}
