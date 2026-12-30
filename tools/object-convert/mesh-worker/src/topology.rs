// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Topology is measured after exact position welding. Raw corner IDs remain
//! significant on the boundary. Component IDs refer back to the source.
use super::Geometry;
use anyhow::{Result, ensure};
use crater::{
    Mesh,
    repair::{
        RepairResourceLimits, SelfContactKind, SelfIntersectionDiagnosisStatus, SelfIntersectionPolicy,
        diagnose_mesh_repair,
    },
};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashMap};

type Point = [u32; 3];
fn point(p: [f32; 3]) -> Point {
    p.map(|x| if x == 0.0 { 0 } else { x.to_bits() })
}
fn root(parent: &mut [usize], mut x: usize) -> usize {
    while x != parent[x] {
        parent[x] = parent[parent[x]];
        x = parent[x];
    }
    x
}

#[derive(Default, Debug, Serialize)]
pub struct Counts {
    pub pieces: usize,
    pub boundary_edges: usize,
    pub internal_crossings: usize,
    pub external_crossings: usize,
    pub coplanar_overlaps: usize,
    pub boundary_contacts: usize,
}

type Edge = ((Point, u32), (Point, u32));
pub struct Audit {
    pub counts: Counts,
    labels: Vec<Option<usize>>,
    boundary: BTreeSet<Edge>,
    euler: BTreeMap<usize, i64>,
    winding: BTreeMap<usize, bool>,
    contacts: BTreeMap<(usize, usize, bool), usize>,
}

impl Audit {
    // origin holds the original vertex represented by each compact vertex.
    pub fn inspect(g: &Geometry, source: Option<(&Self, &[u32])>) -> Result<Self> {
        g.check()?;
        let mut keys = HashMap::new();
        let mut vertices = Vec::new();
        let mut welded = vec![None; g.positions.len()];
        let mut triangles = Vec::new();
        for t in g.indices.as_chunks::<3>().0 {
            triangles.push(t.map(|i| {
                let p = g.positions[i as usize];
                let v = *keys.entry(point(p)).or_insert_with(|| {
                    let k = vertices.len() as u32;
                    vertices.push(p);
                    k
                });
                welded[i as usize] = Some(v as usize);
                v
            }));
        }
        let mut parent: Vec<_> = (0..vertices.len()).collect();
        for &[a, b, c] in &triangles {
            for other in [b, c] {
                let x = root(&mut parent, a as usize);
                let y = root(&mut parent, other as usize);
                parent[x.max(y)] = x.min(y);
            }
        }
        let owner = |id: u32| source.map_or(id, |(_, raw)| raw[id as usize]);
        let mut components = HashMap::new();
        for (i, v) in welded.iter().enumerate() {
            if let Some(v) = v {
                let k = root(&mut parent, *v);
                let label = match source {
                    None => k,
                    Some((s, _)) => {
                        s.labels[owner(i as u32) as usize].ok_or_else(|| anyhow::anyhow!("unused source vertex"))?
                    }
                };
                ensure!(components.insert(k, label).is_none_or(|old| old == label), "joined components");
            }
        }
        let mut euler = BTreeMap::new();
        for &k in components.values() {
            ensure!(euler.insert(k, 0_i64).is_none(), "split component");
        }
        let ids: Vec<_> = (0..vertices.len()).map(|i| components[&root(&mut parent, i)]).collect();
        let labels = welded.iter().map(|v| v.map(|i| ids[i])).collect();
        for id in &ids {
            *euler.get_mut(id).unwrap() += 1;
        }
        let mut edges = HashMap::new();
        let mut anchors = HashMap::new();
        let mut volume = BTreeMap::new();
        let mut groups = Vec::new();
        for (t, raw) in triangles.iter().zip(g.indices.as_chunks::<3>().0) {
            let k = ids[t[0] as usize];
            groups.push(k);
            // Signed volume for closed components only. Use a local origin.
            let origin = *anchors.entry(k).or_insert_with(|| g.position(raw[0]));
            let [u, v, w] = raw.map(|id| g.position(id) - origin);
            *volume.entry(k).or_insert(0.0_f64) += u.dot(v.cross(w));
            *euler.get_mut(&k).unwrap() += 1;
            for (i, j) in [(0, 1), (1, 2), (2, 0)] {
                let (a, b) = (t[i], t[j]);
                let entry = edges.entry((a.min(b), a.max(b))).or_insert_with(|| {
                    *euler.get_mut(&k).unwrap() -= 1;
                    let corner = |idx: usize| (point(vertices[t[idx] as usize]), owner(raw[idx]));
                    (0, (corner(i), corner(j)))
                });
                entry.0 += 1;
            }
        }
        for (&(a, _), &(uses, _)) in &edges {
            if uses == 1 {
                volume.remove(&ids[a as usize]);
            }
        }
        let winding = volume.into_iter().map(|(id, v)| (id, v.is_sign_negative())).collect();
        let boundary: BTreeSet<_> = edges.into_values().filter_map(|(n, e)| (n == 1).then_some(e)).collect();
        let mesh = Mesh::new(vertices, triangles)?;
        let d = diagnose_mesh_repair(&mesh, SelfIntersectionPolicy::Diagnose, RepairResourceLimits::default())?;
        let s = &d.self_intersections;
        ensure!(s.status == SelfIntersectionDiagnosisStatus::Complete, "incomplete intersection diagnosis");
        ensure!(d.exact_degenerate_triangles == 0 && d.duplicate_facets.is_empty(), "degenerate or duplicate face");
        ensure!(
            d.disconnected_vertex_fans == 0
                && d.topology.non_manifold_edges == 0
                && d.topology.orientation_conflicts == 0
                && d.open_boundary_trails == 0,
            "non-manifold or inconsistent winding"
        );
        let mut counts = Counts { pieces: euler.len(), boundary_edges: boundary.len(), ..Counts::default() };
        let mut contacts = BTreeMap::new();
        for hit in &s.contacts {
            let a = groups[hit.triangle_a as usize];
            let b = groups[hit.triangle_b as usize];
            match hit.kind {
                SelfContactKind::BoundaryOnlyContact => {
                    counts.boundary_contacts += 1;
                    continue;
                }
                SelfContactKind::CoplanarAreaOverlap => counts.coplanar_overlaps += 1,
                SelfContactKind::ProperCrossing if a == b => counts.internal_crossings += 1,
                SelfContactKind::ProperCrossing => counts.external_crossings += 1,
            }
            *contacts.entry((a.min(b), a.max(b), hit.kind == SelfContactKind::ProperCrossing)).or_default() += 1;
        }
        if let Some((before, _)) = source {
            ensure!(euler == before.euler, "component or Euler characteristic changed");
            ensure!(winding == before.winding, "closed component winding changed");
            ensure!(boundary == before.boundary, "directed boundary changed");
            ensure!(
                contacts.iter().all(|(k, n)| *n <= before.contacts.get(k).copied().unwrap_or(0)),
                "new or increased crossings or overlaps"
            );
        }
        Ok(Self { counts, labels, boundary, euler, winding, contacts })
    }
}
