// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A sound takes one dominant path through the passages in the current visit.
use super::{DVec3, DoorPath, Face, Passage, Volume};
use std::collections::BTreeMap;

#[path = "../../../../../../../ville-paris/src/object/rooms/path.rs"]
mod path;

impl Volume {
    fn has_opening(&self, opening: &path::Opening) -> bool {
        let corners = opening.corners.map(|p| self.local(p));
        let eps = 1e-6 * opening.radius.max(1.);
        corners.iter().all(|p| p.cmpge(self.min - eps).all() && p.cmple(self.max + eps).all())
            && (0..3).any(|axis| {
                [self.min[axis], self.max[axis]]
                    .iter()
                    .any(|wall| corners.iter().all(|p| (p[axis] - wall).abs() <= eps))
            })
    }
}

struct Edge {
    cells: [Volume; 2],
    aperture: Face,
    opening: path::Opening,
    leaf: Option<(Face, [f64; 3])>,
}

impl Edge {
    fn new(cells: [Volume; 2], aperture: Face, corners: &[f64]) -> Option<Self> {
        let opening = path::Opening::new(std::array::from_fn(|i| DVec3::from_slice(&corners[3 * i..]))).ok()?;
        if !cells.iter().all(|room| room.has_opening(&opening)) {
            return None;
        }
        // Both boxes must face the aperture from opposite sides.
        let sides = cells.each_ref().map(|room| {
            let d = (room.min + room.max) * 0.5 - room.local(aperture.a);
            DVec3::new(room.cos * d.x + room.sin * d.z, d.y, room.cos * d.z - room.sin * d.x).dot(aperture.normal)
        });
        (sides[0] * sides[1] < 0.).then_some(Self { cells, aperture, opening, leaf: None })
    }

    fn filter(&self, energy: &mut [f64; 3], points: &[DVec3]) {
        let Some((panel, transmission)) = &self.leaf else { return };
        if points.windows(2).any(|s| panel.crosses(s[0], s[1])) {
            for (band, fraction) in energy.iter_mut().zip(transmission) {
                *band *= fraction;
            }
        }
    }
}

#[derive(Default)]
pub struct PassageGraph {
    edges: BTreeMap<(u64, bool), Edge>,
}

/// The vector points toward the last opening and encodes the whole travel
/// distance, so SpeakerPath applies delay and distance attenuation once.
#[derive(Debug)]
pub struct SoundRoute {
    pub relative: DVec3,
    pub energy: [f64; 3],
    pub doors: Vec<u64>,
    pub complete: bool,
}

impl SoundRoute {
    fn score(&self) -> f64 {
        self.energy.iter().sum::<f64>() / self.relative.length_squared().max(1.)
    }
}

impl PassageGraph {
    pub fn remove(&mut self, entity: u64) {
        self.edges.remove(&(entity, false));
        self.edges.remove(&(entity, true));
    }

    pub fn is_empty(&self) -> bool {
        self.edges.is_empty()
    }

    /// Invalid replacements also withdraw the old pose.
    pub fn replace(&mut self, entity: u64, passage: &Passage, open: bool) -> Option<()> {
        self.remove(entity);
        let door = DoorPath::new(passage)?;
        let mut edge = Edge::new(door.cells, door.aperture, &passage.aperture_m)?;
        let [closed, opened] = door.panels;
        edge.leaf = Some((if open { opened } else { closed }, door.transmission));
        if let Some(exit) = &passage.exit {
            let room = Volume::new(exit.room.as_ref()?)?;
            if room == edge.cells[0] {
                return None;
            }
            let opening = Edge::new([edge.cells[1].clone(), room], Face::new(&exit.aperture_m)?, &exit.aperture_m)?;
            self.edges.insert((entity, true), opening);
        }
        self.edges.insert((entity, false), edge);
        Some(())
    }

    fn cell(&self, point: DVec3) -> Option<&Volume> {
        self.edges.values().flat_map(|edge| &edge.cells).find(|room| room.contains(point))
    }

    pub fn route(&self, source: DVec3, eye: DVec3) -> SoundRoute {
        let direct = SoundRoute { relative: source - eye, energy: [1.; 3], doors: Vec::new(), complete: true };
        if self.edges.len() == 1 {
            let (&(id, _), edge) = self.edges.first_key_value().unwrap();
            let mut energy = [1.; 3];
            let room = |p| edge.cells.iter().position(|v| v.contains(p));
            if let (Some(a), Some(b)) = (room(source), room(eye))
                && a != b
                && edge.aperture.crosses(source, eye)
            {
                edge.filter(&mut energy, &[source, eye]);
            }
            return SoundRoute { energy, doors: if energy == [1.; 3] { vec![] } else { vec![id] }, ..direct };
        }
        // Both directions solve in the same order, including ties and the
        // search budget. Reverse only the returned bearing and door list.
        let reverse = source.to_array() > eye.to_array();
        let (start, end) = if reverse { (eye, source) } else { (source, eye) };
        let (Some(a), Some(b)) = (self.cell(start), self.cell(end)) else { return direct };
        if a == b {
            return direct;
        }
        let mut search = Search {
            graph: self,
            start,
            end,
            target: b,
            reverse,
            remaining: 64,
            rooms: vec![a],
            steps: vec![],
            best: None,
        };
        search.visit(a);
        let mut result = search.best.unwrap_or(direct);
        result.complete &= search.remaining > 0;
        result
    }
}

struct Search<'a> {
    graph: &'a PassageGraph,
    start: DVec3,
    end: DVec3,
    target: &'a Volume,
    reverse: bool,
    remaining: usize,
    rooms: Vec<&'a Volume>,
    steps: Vec<(u64, &'a Edge)>,
    best: Option<SoundRoute>,
}

impl<'a> Search<'a> {
    fn visit(&mut self, current: &'a Volume) {
        if self.remaining == 0 {
            return;
        }
        self.remaining -= 1;
        if current == self.target {
            self.evaluate();
            return;
        }
        for (&(id, _), edge) in &self.graph.edges {
            if self.remaining == 0 {
                break;
            }
            let [a, b] = &edge.cells;
            let next = if current == a {
                b
            } else if current == b {
                a
            } else {
                continue;
            };
            if self.rooms.contains(&next) {
                continue;
            }
            self.steps.push((id, edge));
            self.rooms.push(next);
            self.visit(next);
            self.rooms.pop();
            self.steps.pop();
        }
    }

    fn straight(&self) -> bool {
        let mut previous = 0.;
        for (_, edge) in &self.steps {
            let Some(t) = edge.aperture.crossing(self.start, self.end) else { return false };
            if t < previous {
                return false;
            }
            previous = t;
        }
        true
    }

    fn evaluate(&mut self) {
        let straight = self.straight();
        let mut doors: Vec<_> = self.steps.iter().filter_map(|&(id, edge)| edge.leaf.as_ref().map(|_| id)).collect();
        if self.reverse {
            doors.reverse()
        }
        let mut energy = [1.; 3];
        let (relative, complete) = if straight {
            for (_, edge) in &self.steps {
                edge.filter(&mut energy, &[self.start, self.end]);
            }
            let delta = self.start - self.end;
            (if self.reverse { -delta } else { delta }, true)
        } else {
            let openings: Vec<_> = self.steps.iter().map(|(_, edge)| &edge.opening).collect();
            let path = path::shortest(self.start, self.end, &openings);
            let mut points = Vec::with_capacity(openings.len() + 2);
            points.push(self.start);
            points.extend(path.crossings);
            points.push(self.end);
            for ((_, edge), segment) in self.steps.iter().zip(points.windows(3)) {
                edge.filter(&mut energy, segment);
            }
            if self.reverse {
                points.reverse()
            }
            let (&eye, rest) = points.split_last().unwrap();
            let ray = rest.iter().rev().map(|p| *p - eye).find(|v| v.length_squared() > 1e-16).unwrap_or_default();
            (ray.normalize_or_zero() * path.length, path.length - path.lower <= 1e-4)
        };
        let result = SoundRoute { relative, energy, doors, complete };
        if self.best.as_ref().is_none_or(|old| result.score() > old.score()) {
            self.best = Some(result);
        }
    }
}
