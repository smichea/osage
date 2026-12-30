// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

//! Optional, offline-only worker for the static object converter.
//! One JSON job on stdin, one response on stdout. Errors never produce an asset.
mod quality;
mod topology;

use anyhow::{Context, Result, ensure};
use crater::{Mesh, MeshSimplifyOptions};
use glam::DVec3;
use quality::{Appearance, Reference};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::time::Instant;
use topology::{Audit, Counts};

#[derive(Clone, Debug, Deserialize, Serialize)]
struct Geometry {
    positions: Vec<[f32; 3]>,
    indices: Vec<u32>,
    // Colours are exact byte values. Other channels are glTF floats.
    attrs: BTreeMap<String, Vec<Vec<f32>>>,
}

impl Geometry {
    fn check(&self) -> Result<()> {
        let n = self.positions.len();
        ensure!(
            n > 0 && n <= u32::MAX as usize && self.positions.iter().flatten().all(|v| v.is_finite()),
            "invalid positions"
        );
        ensure!(
            !self.indices.is_empty()
                && self.indices.len().is_multiple_of(3)
                && self.indices.iter().all(|&i| (i as usize) < n),
            "invalid triangle indices"
        );
        ensure!(self.attrs.contains_key("NORMAL"), "missing normals");
        for (k, rows) in &self.attrs {
            let width = match k.as_str() {
                "NORMAL" => 3,
                "TANGENT" => 4,
                _ if k.starts_with("TEXCOORD_") => 2,
                _ if color(k) => 4,
                _ => anyhow::bail!("unsupported channel {k}"),
            };
            ensure!(
                rows.len() == n && rows.iter().all(|r| r.len() == width && r.iter().all(|v| v.is_finite())),
                "invalid {k}"
            );
            if color(k) {
                ensure!(
                    rows.iter().flatten().all(|v| (0.0..=255.0).contains(v) && v.fract() == 0.),
                    "bad vertex colour"
                );
            }
        }
        Ok(())
    }
    fn position(&self, i: u32) -> DVec3 {
        DVec3::from_array(self.positions[i as usize].map(f64::from))
    }
    fn vertex_bytes(&self) -> usize {
        self.positions.len()
            * (12 + self.attrs.iter().map(|(key, rows)| rows[0].len() * if color(key) { 1 } else { 4 }).sum::<usize>())
    }
    fn surface(&self) -> osage_objects::VisualSurface<'_> {
        osage_objects::VisualSurface { positions: &self.positions, indices: &self.indices }
    }

    fn crater(&self, mesh: &Mesh, target: usize) -> Result<Candidate> {
        let out = mesh.simplified(MeshSimplifyOptions::triangle_count(target))?;
        let mut attrs: BTreeMap<String, Vec<Vec<f32>>> = BTreeMap::new();
        let mut origin = Vec::new();
        for p in &out.report.vertex_provenance {
            ensure!(p.output_vertex as usize == origin.len(), "unexpected provenance order");
            origin.push(p.representative_source_vertex);
            for (key, rows) in &self.attrs {
                let mut v = vec![0.0_f64; rows[0].len()];
                for w in &p.contributions {
                    let row = &rows[w.source_vertex as usize];
                    for (dst, &x) in v.iter_mut().zip(row) {
                        *dst += w.weight * f64::from(x);
                    }
                }
                if key == "NORMAL" || key == "TANGENT" {
                    let mut dir = DVec3::new(v[0], v[1], v[2]);
                    if key == "TANGENT" {
                        let signs = &p.contributions;
                        ensure!(
                            signs.iter().all(|w| f64::from(rows[w.source_vertex as usize][3]) * v[3] > 0.),
                            "tangent seam"
                        );
                        v[3] = v[3].signum();
                        let normal = attrs["NORMAL"].last().unwrap();
                        let n = DVec3::new(normal[0] as f64, normal[1] as f64, normal[2] as f64);
                        dir -= n * dir.dot(n);
                    }
                    v[..3].copy_from_slice(&dir.try_normalize().context("cancelled direction")?.to_array());
                } else if color(key) {
                    for channel in &mut v {
                        *channel = channel.round().clamp(0., 255.);
                    }
                }
                attrs.entry(key.clone()).or_default().push(v.into_iter().map(|n| n as f32).collect());
            }
        }
        let indices = out.mesh.triangles().iter().flatten().copied().collect();
        let g = Self { positions: out.mesh.vertices().to_vec(), indices, attrs };
        ensure!(g.positions.len() == origin.len(), "incomplete vertex provenance");
        Ok(Candidate { g, origin, shared: false })
    }
}
fn color(name: &str) -> bool {
    name.starts_with("COLOR_") || name.starts_with("_OSAGE_SOURCE_COLOR_")
}

#[derive(Deserialize)]
struct Policy {
    targets: Vec<usize>,
    max_m: f64,
    max_mask: f64,
    max_rmse: f64,
}
#[derive(Deserialize)]
struct Other {
    method: String,
    target: usize,
    indices: Vec<u32>,
}

#[derive(Deserialize)]
struct Assembly {
    candidate: Geometry,
    origin: Vec<u32>,
}

#[derive(Deserialize)]
struct Job {
    assembly: Option<Assembly>,
    source: Geometry,
    appearance: Option<Appearance>,
    policy: Option<Policy>,
    #[serde(default)]
    meshopt: Vec<Other>,
}
#[derive(Serialize, Default)]
struct Trial {
    method: String,
    target: usize,
    triangles: Option<usize>,
    vertex_bytes: Option<usize>,
    index_bytes: Option<usize>,
    added_bytes: Option<usize>,
    audit: Option<Counts>,
    lower_m: Option<f64>,
    upper_m: Option<f64>,
    image: Option<quality::Error>,
    rejection: Option<String>,
    elapsed_us: u128,
}
struct Candidate {
    g: Geometry,
    origin: Vec<u32>,
    shared: bool,
}

#[derive(Serialize)]
struct Selection {
    method: String,
    indices: Vec<u32>,
    // New vertex storage is necessary for placements away from the endpoints.
    vertices: Option<Geometry>,
    origin: Option<Vec<u32>>,
    upper_m: f64,
}
#[derive(Serialize)]
struct Response {
    assembly_rejection: Option<String>,
    source: Counts,
    triangles: usize,
    source_bytes: usize,
    trials: Vec<Trial>,
    selected: Option<Selection>,
}

struct Comparison<'a> {
    source: &'a Geometry,
    audit: &'a Audit,
    policy: &'a Policy,
    images: Reference,
    trials: Vec<Trial>,
    best: Option<(usize, Candidate)>,
}

impl Comparison<'_> {
    fn check(&self, c: &Candidate, t: &mut Trial) -> Result<()> {
        let g = &c.g;
        g.check()?;
        let faces = g.indices.len() / 3;
        let bytes = g.indices.len() * 4;
        t.triangles = Some(faces);
        t.index_bytes = Some(bytes);
        t.vertex_bytes = Some(g.vertex_bytes());
        t.added_bytes = Some(bytes + if c.shared { 0 } else { g.vertex_bytes() });
        ensure!(faces <= t.target, "triangle budget not reached");
        let d = Audit::inspect(g, Some((self.audit, &c.origin)))?;
        t.audit = Some(d.counts);
        let tolerance = (self.policy.max_m / 4.).min(0.00025);
        let dev =
            self.source.surface().deviation(g.surface(), tolerance, 262144).context("surface measurement failed")?;
        t.lower_m = Some(dev.lower_m);
        t.upper_m = Some(dev.upper_m);
        let image = self.images.compare(g)?;
        let visible = image.mask <= self.policy.max_mask && image.rmse <= self.policy.max_rmse;
        t.image = Some(image);
        ensure!(dev.upper_m - dev.lower_m <= tolerance + 1e-12, "unresolved surface bound");
        ensure!(dev.upper_m <= self.policy.max_m, "surface limit");
        ensure!(visible, "image limit");
        Ok(())
    }
    fn trial(&mut self, method: &str, target: usize, generate: impl FnOnce() -> Result<Candidate>) {
        let now = Instant::now();
        let mut t = Trial { method: method.into(), target, ..Default::default() };
        match generate().and_then(|c| {
            self.check(&c, &mut t)?;
            Ok(c)
        }) {
            Err(e) => t.rejection = Some(e.to_string()),
            Ok(c) => {
                // Stable ties favour fewer new bytes, then smaller certified error.
                let rank = |r: &Trial| (r.triangles, r.added_bytes, r.upper_m);
                if self.best.as_ref().is_none_or(|(i, _)| rank(&t) < rank(&self.trials[*i])) {
                    self.best = Some((self.trials.len(), c));
                }
            }
        }
        t.elapsed_us = now.elapsed().as_micros();
        self.trials.push(t);
    }
}

fn process(job: Job) -> Result<Response> {
    let s = &job.source;
    let audit = Audit::inspect(s, None)?;
    ensure!(audit.counts.internal_crossings == 0, "source has {} internal crossings", audit.counts.internal_crossings);
    let assembly_rejection = if let Some(extra) = job.assembly {
        ensure!(
            extra.origin.len() == extra.candidate.positions.len()
                && extra.origin.iter().all(|&i| (i as usize) < s.positions.len()),
            "invalid assembly provenance"
        );
        Audit::inspect(&extra.candidate, Some((&audit, &extra.origin))).err().map(|e| e.to_string())
    } else {
        None
    };
    let triangles = s.indices.len() / 3;
    let source_bytes = s.vertex_bytes() + 4 * s.indices.len();
    let mut trials = vec![];
    let mut selected = None;
    if let Some(policy) = job.policy {
        ensure!(
            policy.max_m.is_finite()
                && policy.max_m > 0.
                && (0.0..=1.).contains(&policy.max_rmse)
                && (0.0..=1.).contains(&policy.max_mask),
            "invalid limits"
        );
        ensure!(
            policy.targets.iter().all(|&v| v > 0 && v < triangles) && policy.targets.windows(2).all(|p| p[0] > p[1]),
            "invalid targets"
        );
        if !policy.targets.is_empty() {
            let mut cmp = Comparison {
                source: s,
                audit: &audit,
                policy: &policy,
                images: Reference::new(s, job.appearance.context("missing material")?)?,
                trials: vec![],
                best: None,
            };
            let mesh = Mesh::new(s.positions.clone(), s.indices.as_chunks::<3>().0.to_vec())?;
            let uv = s.attrs.get("TEXCOORD_0").map(|rows| rows.iter().map(|v| [v[0], v[1]]).collect::<Vec<_>>());
            let indexed = |indices| Candidate {
                g: Geometry { indices, ..s.clone() },
                origin: (0..s.positions.len() as u32).collect(),
                shared: true,
            };
            for &target in &policy.targets {
                cmp.trial("osage", target, || {
                    let mut levels = s
                        .surface()
                        .closed_levels(&[target], uv.as_deref())
                        .context("requires a closed oriented surface")?;
                    Ok(indexed(levels.pop().context("triangle budget not reached")?))
                });
                cmp.trial("crater", target, || s.crater(&mesh, target));
                for name in ["meshoptimizer", "meshoptimizer-position"] {
                    let other = job
                        .meshopt
                        .iter()
                        .find(|m| m.method == name && m.target == target)
                        .context("incomplete meshoptimizer comparison")?;
                    cmp.trial(name, target, || Ok(indexed(other.indices.clone())));
                }
            }
            trials = cmp.trials;
            if let Some((i, mut c)) = cmp.best {
                selected = Some(Selection {
                    method: trials[i].method.clone(),
                    indices: std::mem::take(&mut c.g.indices),
                    vertices: (!c.shared).then_some(c.g),
                    origin: (!c.shared).then_some(c.origin),
                    upper_m: trials[i].upper_m.unwrap(),
                });
            }
        }
    }
    Ok(Response { assembly_rejection, source: audit.counts, triangles, source_bytes, trials, selected })
}
fn main() -> Result<()> {
    let job = serde_json::from_reader(std::io::stdin().lock())?;
    serde_json::to_writer(std::io::stdout().lock(), &process(job)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn mesh(positions: Vec<[f32; 3]>, indices: Vec<u32>) -> Geometry {
        Geometry {
            attrs: BTreeMap::from([("NORMAL".to_string(), vec![vec![0., 0., 1.]; positions.len()])]),
            positions,
            indices,
        }
    }
    fn square() -> Geometry {
        mesh(vec![[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]], vec![0, 1, 2, 0, 2, 3])
    }
    fn material() -> Appearance {
        Appearance { texture: None, uv: "TEXCOORD_0".into(), factor: [1.; 4], double_sided: true, cutoff: None }
    }
    #[test]
    fn rejects_invalid_source() {
        let mut g = square();
        g.indices[0] = 10;
        assert!(Audit::inspect(&g, None).is_err());
        g.indices = vec![0, 1, 2, 0, 1, 2];
        assert!(Audit::inspect(&g, None).is_err());
        g.indices = vec![0, 1, 2, 0, 3, 2];
        assert!(Audit::inspect(&g, None).is_err());
        g.indices = vec![0, 1, 1];
        assert!(Audit::inspect(&g, None).is_err());
    }
    #[test]
    fn welds_seams_but_retains_raw_boundary_ids() {
        let mut g =
            mesh(vec![[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.], [-0., 0., 0.]], vec![0, 1, 2, 4, 2, 3]);
        let audit = Audit::inspect(&g, None).unwrap();
        assert_eq!((audit.counts.boundary_edges, audit.counts.pieces), (4, 1));
        g.indices[3] = 0;
        assert!(Audit::inspect(&g, Some((&audit, &[0, 1, 2, 3, 4]))).is_err());
    }
    #[test]
    fn separates_crossings_between_components() {
        let g = mesh(
            vec![[0., 0., 0.], [6., 0., 0.], [0., 6., 0.], [1., 1., -1.], [1., 1., 1.], [3., 3., 1.]],
            vec![0, 1, 2, 3, 4, 5],
        );
        let audit = Audit::inspect(&g, None).unwrap();
        assert_eq!((audit.counts.external_crossings, audit.counts.internal_crossings), (1, 0));
    }
    #[test]
    fn independent_image_and_geometry_checks() {
        let src = square();
        let image = Reference::new(&src, material()).unwrap();
        let error = image.compare(&src).unwrap();
        assert_eq!((error.mask, error.rmse), (0., 0.));
        let mut g = src.clone();
        g.attrs.insert("COLOR_0".into(), vec![vec![0., 0., 0., 255.]; 4]);
        let shaded = image.compare(&g).unwrap();
        assert_eq!(shaded.mask, 0.);
        assert!(shaded.rmse > 0.1);
        g.indices.truncate(3);
        assert!(image.compare(&g).unwrap().mask > 0.3);
    }
    #[test]
    fn rejects_image_only_regression() {
        let src = square();
        let audit = Audit::inspect(&src, None).unwrap();
        let policy = Policy { targets: vec![2], max_m: 0.01, max_rmse: 0.01, max_mask: 0.01 };
        let mut cmp = Comparison {
            source: &src,
            audit: &audit,
            policy: &policy,
            images: Reference::new(&src, material()).unwrap(),
            trials: vec![],
            best: None,
        };
        let mut changed = src.clone();
        changed.attrs.insert("COLOR_0".into(), vec![vec![0., 0., 0., 255.]; 4]);
        cmp.trial("changed", 2, || Ok(Candidate { g: changed, origin: vec![0, 1, 2, 3], shared: false }));
        assert_eq!(cmp.trials[0].rejection.as_deref(), Some("image limit"));
        assert!(cmp.best.is_none());
    }

    #[test]
    fn rejects_reversed_solid() {
        let mut solid = mesh(
            vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.], [0., 0., 1.]],
            vec![0, 2, 1, 0, 1, 3, 1, 2, 3, 0, 3, 2],
        );
        let audit = Audit::inspect(&solid, None).unwrap();
        solid.indices.reverse();
        assert!(Audit::inspect(&solid, Some((&audit, &[0, 1, 2, 3]))).err().unwrap().to_string().contains("winding"));
    }

    #[test]
    fn catches_contact_after_reassembling_materials() {
        let mut g = mesh(
            vec![
                [-1., -1., 0.],
                [1., -1., 0.],
                [1., 1., 0.],
                [-1., 1., 0.],
                [0., 0., 0.],
                [0.1, -0.2, 0.5],
                [0.9, -0.2, 0.5],
                [0.5, 0.2, 0.5],
            ],
            vec![0, 1, 4, 1, 2, 4, 2, 3, 4, 3, 0, 4, 5, 6, 7],
        );
        let audit = Audit::inspect(&g, None).unwrap();
        assert_eq!(audit.counts.external_crossings, 0);
        g.positions[4][2] = 1.;
        let bad = Audit::inspect(&g, Some((&audit, &[0, 1, 2, 3, 4, 5, 6, 7])));
        assert!(bad.err().unwrap().to_string().contains("crossings"));
    }
}
