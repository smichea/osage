// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Indexed visual levels for a closed, consistently oriented triangle surface.

use super::VisualSurface;
use glam::{DMat3, DVec3};
use std::{
    cmp::Ordering,
    collections::{BinaryHeap, HashMap},
};

impl VisualSurface<'_> {
    /// Prepare progressively smaller triangle lists using the original vertices.
    /// Each returned list indexes the same positions and vertex attributes.
    /// Use the original local coordinates for every level. Measure each result
    /// with [`Self::deviation`] before assigning a screen-space threshold.
    ///
    /// The nonempty triangle limits must be strictly decreasing, positive
    /// and below the source count. Return one list per met limit, stopping
    /// before the first unattainable limit. A collapse removes two faces,
    /// so consecutive limits can yield identical lists. A valid input with
    /// no feasible reduction returns an empty vector.
    ///
    /// Return `None` on invalid limits or surface. The source must have at
    /// most `u32::MAX` indices, finite referenced coordinates and positive
    /// triangle areas. At each position, after welding exact duplicates,
    /// the incident faces must form a single oriented cycle. Disconnected
    /// closed pieces are allowed. Use distinct indices at attribute seams.
    /// If supplied, `uv` must have one pair per position. Protect the winding
    /// of each surviving nondegenerate UV triangle.
    ///
    /// For offline preparation. Local orientation and topology checks
    /// cannot exclude intersections with distant parts of the surface.
    pub fn closed_levels(self, limits: &[usize], uv: Option<&[[f32; 2]]>) -> Option<Vec<Vec<u32>>> {
        if limits.first().is_none_or(|&b| b >= self.indices.len() / 3)
            || limits.last() == Some(&0)
            || limits.windows(2).any(|p| p[0] <= p[1])
        {
            return None;
        }
        Some(Surface::new(self, uv)?.reduce(limits))
    }
}

// Point indices come from the order of first use. A valid triangle list
// of at most u32::MAX indices cannot use this value for a welded point.
const NONE: u32 = u32::MAX;

#[derive(Clone, Copy)]
struct Corner {
    point: u32,
    raw: u32,
}

type Face = [Corner; 3];

// Rotate without changing winding. The caller follows an incident face.
fn around([a, b, c]: Face, point: u32) -> Face {
    if a.point == point {
        [a, b, c]
    } else if b.point == point {
        [b, c, a]
    } else {
        debug_assert_eq!(c.point, point);
        [c, a, b]
    }
}

fn normal(vertices: &[Vertex], face: Face) -> DVec3 {
    let [a, b, c] = face.map(|v| vertices[v.point as usize].position);
    (b - a).cross(c - a)
}

fn uv_area(uv: &[[f32; 2]], face: Face) -> f64 {
    let [a, b, c] = face.map(|v| uv[v.raw as usize].map(f64::from));
    (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
}

// Sum of squared distances to the original incident face planes.
// Store x'Ax + 2b'x + c in coordinates relative to the current endpoint.
// Moving the object far from the origin does not enlarge these terms.
#[derive(Clone, Copy)]
struct Quadric {
    a: DMat3,
    b: DVec3,
    c: f64,
    weight: f64,
}

impl Quadric {
    const EMPTY: Self = Self { a: DMat3::ZERO, b: DVec3::ZERO, c: 0., weight: 0. };

    fn plane(cross: DVec3) -> Self {
        let area = cross.length();
        let n = cross / area;
        let weight = area.sqrt();
        Self { a: DMat3::from_cols(n * n.x, n * n.y, n * n.z) * weight, weight, ..Self::EMPTY }
    }

    // The normalised matrix is the second moment of the face
    // normals. For two single planes this contrast is sin²(angle).
    fn contrast(&self, other: &Self) -> f64 {
        let d = self.a * self.weight.recip() - other.a * other.weight.recip();
        0.5 * (d.x_axis.length_squared() + d.y_axis.length_squared() + d.z_axis.length_squared())
    }

    fn translated(self, offset: DVec3) -> Self {
        let step = self.a * offset;
        let c = (self.c + offset.dot(self.b * 2. + step)).max(0.);
        Self { b: self.b + step, c, ..self }
    }

    fn absorb(&mut self, other: Self) {
        self.a += other.a;
        self.b += other.b;
        self.c += other.c;
        self.weight += other.weight;
    }
}

struct Vertex {
    position: DVec3,
    incident: Vec<u32>,
    cost: Quadric,
    changed: u32,
    target: u32,
    target_loss: f64,
}

impl Vertex {
    fn choose(&mut self, edge: Option<Edge>) {
        self.target = edge.map_or(NONE, |e| e.to);
        self.target_loss = edge.map_or(f64::INFINITY, |e| e.loss);
    }
}

#[derive(Clone, Copy)]
struct Edge {
    loss: f64,
    from: u32,
    to: u32,
    revision: u32,
}

impl Ord for Edge {
    // Smaller losses first, then stable point indices. Prefer a fresh
    // entry when a stale copy of the same edge remains in the queue.
    fn cmp(&self, rhs: &Self) -> Ordering {
        rhs.loss
            .total_cmp(&self.loss)
            .then_with(|| rhs.from.cmp(&self.from))
            .then_with(|| rhs.to.cmp(&self.to))
            .then_with(|| self.revision.cmp(&rhs.revision))
    }
}

impl PartialOrd for Edge {
    fn partial_cmp(&self, rhs: &Self) -> Option<Ordering> {
        Some(self.cmp(rhs))
    }
}

impl PartialEq for Edge {
    fn eq(&self, rhs: &Self) -> bool {
        self.cmp(rhs) == Ordering::Equal
    }
}

impl Eq for Edge {}

struct Surface<'a> {
    vertices: Vec<Vertex>,
    faces: Vec<Face>,
    original_normals: Vec<DVec3>,
    uv: Option<&'a [[f32; 2]]>,
    marks: Vec<u32>,
    revision: u32,
}

impl<'a> Surface<'a> {
    fn new(source: VisualSurface<'_>, uv: Option<&'a [[f32; 2]]>) -> Option<Self> {
        let VisualSurface { positions, indices } = source;
        if indices.is_empty()
            || !indices.len().is_multiple_of(3)
            || indices.len() > u32::MAX as usize
            || uv.is_some_and(|t| t.len() != positions.len())
        {
            return None;
        }
        let mut points = HashMap::new();
        let mut vertices = Vec::with_capacity(indices.len() / 6 + 2);
        let mut faces = Vec::with_capacity(indices.len() / 3);
        let mut original_normals = Vec::with_capacity(faces.capacity());

        for tri in indices.as_chunks::<3>().0 {
            let mut face = tri.map(|raw| Corner { point: NONE, raw });
            for corner in &mut face {
                let i = corner.raw as usize;
                let p = *positions.get(i)?;
                if !p.iter().all(|x| x.is_finite()) || uv.is_some_and(|t| !t[i].iter().all(|x| x.is_finite())) {
                    return None;
                }
                let key = p.map(|x| if x == 0. { 0 } else { x.to_bits() });
                corner.point = *points.entry(key).or_insert_with(|| {
                    let id = vertices.len() as u32;
                    vertices.push(Vertex {
                        position: DVec3::from_array(p.map(f64::from)),
                        incident: Vec::with_capacity(6),
                        cost: Quadric::EMPTY,
                        changed: 0,
                        target: NONE,
                        target_loss: f64::INFINITY,
                    });
                    id
                });
            }
            let n = normal(&vertices, face);
            if n == DVec3::ZERO {
                return None;
            }
            let plane = Quadric::plane(n);
            for corner in face {
                let v = &mut vertices[corner.point as usize];
                v.incident.push(faces.len() as u32);
                v.cost.absorb(plane);
            }
            original_normals.push(n);
            faces.push(face);
        }
        let mut marks = vec![NONE; vertices.len()];
        for (i, vertex) in vertices.iter().enumerate() {
            // Each neighbour occurs once as the next corner. Follow the
            // oriented links and erase them. A second fan at the same
            // position closes early and encounters an erased link.
            if vertex.incident.len() < 3 {
                return None;
            }
            let mut start = NONE;
            for &id in &vertex.incident {
                let [_, a, b] = around(faces[id as usize], i as u32);
                if marks[a.point as usize] != NONE {
                    return None;
                }
                marks[a.point as usize] = b.point;
                start = a.point;
            }
            let mut at = start;
            for _ in &vertex.incident {
                at = std::mem::replace(marks.get_mut(at as usize)?, NONE);
            }
            if at != start {
                return None;
            }
        }
        Some(Self { vertices, faces, original_normals, uv, marks, revision: 0 })
    }

    fn vertex(&self, point: u32) -> &Vertex {
        &self.vertices[point as usize]
    }

    fn edge(&self, from: u32, to: u32) -> Edge {
        let u = self.vertex(from);
        let v = self.vertex(to);
        let delta = v.position - u.position;
        let total = u.cost.translated(delta).c + v.cost.c;
        // Favour short edges on a flat patch. Protect changes of
        // direction at the scale of this edge (research/33).
        let length2 = delta.length_squared();
        let loss =
            total / (u.cost.weight + v.cost.weight) + 0.0001 * length2 + 0.3 * u.cost.contrast(&v.cost) * length2;
        Edge { from, to, loss, revision: self.revision }
    }

    fn best(&self, from: u32, after: Option<Edge>) -> Option<Edge> {
        let incident = &self.vertex(from).incident;
        if after.is_some() {
            // The edge has only two sides. After a rejection, avoid
            // retrying the entire fan when no edge can carry all the
            // source indices. A local change will revisit this point.
            let mut corners = incident.iter().map(|&id| around(self.faces[id as usize], from)[0].raw);
            let first = corners.next()?;
            if let Some(second) = corners.find(|&i| i != first)
                && corners.any(|i| i != first && i != second)
            {
                return None;
            }
        }
        incident
            .iter()
            .map(|&id| {
                let [_, b, _] = around(self.faces[id as usize], from);
                self.edge(from, b.point)
            })
            .filter(|e| after.is_none_or(|last| last.loss < e.loss || (last.loss == e.loss && last.to < e.to)))
            .max()
    }

    fn schedule(&mut self, from: u32, queue: &mut BinaryHeap<Edge>, next: Option<Edge>) {
        self.vertices[from as usize].choose(next);
        if let Some(edge) = next {
            queue.push(edge);
        }
    }

    fn rebuild(&mut self, queue: &mut BinaryHeap<Edge>) {
        let mut edges = std::mem::take(queue).into_vec();
        edges.clear();
        for i in 0..self.vertices.len() {
            let best = self.best(i as u32, None);
            self.vertices[i].choose(best);
            if let Some(edge) = best {
                edges.push(edge);
            }
        }
        *queue = BinaryHeap::from(edges);
    }

    // Only the two neighbours opposite this edge may be common to
    // both endpoints. A shared edge in the two links would also join
    // those neighbours. In closed, single-cycle fans that requires
    // both endpoints to have degree three (the tetrahedron case).
    fn validate(&mut self, from: u32, to: u32) -> Option<[(u32, Corner); 2]> {
        let u = &self.vertices[from as usize];
        let v = &self.vertices[to as usize];
        if u.incident.len() == 3 && v.incident.len() == 3 {
            return None;
        }
        let mut sides = [(NONE, Corner { point: NONE, raw: NONE }); 2];
        for &id in &u.incident {
            let [x, a, b] = around(self.faces[id as usize], from);
            // Old marks are harmless. Two adjacent points stay adjacent
            // until one is removed, and point indices are never reused.
            self.marks[a.point as usize] = from;
            if a.point == to {
                sides[0] = (x.raw, a);
            }
            if b.point == to {
                sides[1] = (x.raw, b);
            }
        }
        let [(a, p), (b, q)] = sides;
        debug_assert_eq!((p.point, q.point), (to, to));
        // A split must map to a split, with one destination per side.
        if (a == b) != (p.raw == q.raw) {
            return None;
        }
        let mut common = 0;
        for &id in &v.incident {
            let [_, next, _] = around(self.faces[id as usize], to);
            if self.marks[next.point as usize] == from {
                common += 1;
                if common > 2 {
                    return None;
                }
            }
        }
        debug_assert_eq!(common, 2);
        for &id in &u.incident {
            let face = self.faces[id as usize];
            let [x, r, s] = around(face, from);
            if r.point == to || s.point == to {
                continue;
            }
            let dest = if x.raw == a {
                p
            } else if x.raw == b {
                q
            } else {
                return None;
            };
            let after = [dest, r, s];
            let n = normal(&self.vertices, after);
            if n.dot(normal(&self.vertices, face)) <= 0. || n.dot(self.original_normals[id as usize]) <= 0. {
                return None;
            }
            if let Some(uv) = self.uv {
                let before = uv_area(uv, face);
                if before != 0. && before * uv_area(uv, after) <= 0. {
                    return None;
                }
            }
        }
        Some(sides)
    }

    fn collapse(&mut self, from: u32, to: u32, sides: [(u32, Corner); 2], queue: &mut BinaryHeap<Edge>) {
        let u = &mut self.vertices[from as usize];
        let incident = std::mem::take(&mut u.incident);
        u.choose(None);
        let old = u.position;
        let cost = u.cost;
        self.revision += 1;
        let v = &mut self.vertices[to as usize];
        v.changed = self.revision;
        v.cost.absorb(cost.translated(v.position - old));
        for id in incident {
            let face = &mut self.faces[id as usize];
            let [x, a, b] = around(*face, from);
            if a.point == to || b.point == to {
                for k in [a.point, b.point] {
                    let ids = &mut self.vertices[k as usize].incident;
                    ids.swap_remove(ids.iter().position(|&i| i == id).unwrap());
                }
                face[0].point = NONE;
            } else {
                let dest = if x.raw == sides[0].0 { sides[0].1 } else { sides[1].1 };
                *face.iter_mut().find(|k| k.point == from).unwrap() = dest;
                self.vertices[to as usize].incident.push(id);
            }
        }
        // Only edges touching the surviving endpoint have new costs.
        // Revisit its neighbours if the old choice disappeared, changed
        // cost or now loses to the new edge. Check legality when popped.
        self.schedule(to, queue, self.best(to, None));
        for j in 0..self.vertex(to).incident.len() {
            let id = self.vertex(to).incident[j];
            let [_, x, _] = around(self.faces[id as usize], to);
            let k = x.point;
            let old = self.vertex(k).target;
            if old == from || old == to || old == NONE {
                self.schedule(k, queue, self.best(k, None));
            } else {
                let next = self.edge(k, to);
                let prior = self.vertex(k).target_loss;
                if next.loss < prior || (next.loss == prior && to < old) {
                    self.schedule(k, queue, Some(next));
                }
            }
        }
    }

    fn reduce(mut self, limits: &[usize]) -> Vec<Vec<u32>> {
        let mut queue = BinaryHeap::with_capacity(self.faces.len());
        self.rebuild(&mut queue);
        let mut result = Vec::new();
        let mut live = self.faces.len();
        let mut last_rebuild = live;
        for &budget in limits {
            while live > budget {
                // Compact stale entries. Also retry previously rejected
                // edges once the neighbourhood has changed. An exhausted
                // queue after a full pass means no legal edge remains.
                if queue.is_empty() || queue.len() > live * 2 {
                    if last_rebuild == live {
                        return result;
                    }
                    self.rebuild(&mut queue);
                    last_rebuild = live;
                }
                let edge = queue.pop().unwrap();
                let Edge { from, to, revision, .. } = edge;
                if self.vertex(from).target != to
                    || self.vertex(from).changed > revision
                    || self.vertex(to).changed > revision
                {
                    continue;
                }
                if let Some(sides) = self.validate(from, to) {
                    self.collapse(from, to, sides, &mut queue);
                    live -= 2;
                } else {
                    self.schedule(from, &mut queue, self.best(from, Some(edge)));
                }
            }
            let mut out = Vec::with_capacity(3 * live);
            for &face in &self.faces {
                if face[0].point != NONE {
                    out.extend(face.map(|x| x.raw));
                }
            }
            debug_assert_eq!(out.len(), live * 3);
            result.push(out);
        }
        result
    }
}

#[cfg(test)]
mod tests;
