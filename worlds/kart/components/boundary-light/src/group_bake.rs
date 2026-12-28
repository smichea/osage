// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Follow only pose choices that can change a requested path, including newly revealed lighting paths.
use super::{Response, forest::Forest, geometry::relative, parallel, trace, zone::Zone};
use anyhow::{Context, Result, ensure};
use glam::Vec3;
use osage_kart_boundary_light::{
    Layout,
    groups::{Decision, GROUP_FILE, GroupWriter},
    storage::Encoding,
};
use parry3d::query::Ray;
use serde::Deserialize;
use serde_json::json;
use std::{
    fs::{self, File},
    io::BufWriter,
    path::Path,
    time::Instant,
};

#[derive(Deserialize)]
struct List {
    groups: Vec<String>,
}
pub fn load(file: &Path) -> Result<Vec<Zone>> {
    let list: List = serde_json::from_reader(File::open(file)?)?;
    ensure!((1..=32).contains(&list.groups.len()), "a group mask has one to 32 bits");
    let base = file.parent().context("group list folder")?;
    let mut meshes = std::collections::HashMap::new();
    list.groups
        .iter()
        .map(|name| {
            let zone = Zone::load_shared(&base.join(relative(name)?), &mut meshes)?;
            ensure!(zone.kart_trigger_m.is_some(), "group {name} needs a kart trigger");
            Ok(zone)
        })
        .collect()
}

fn decisions(
    observe: &impl Fn(u32) -> Response,
    state: u32,
    fixed: u32,
    response: Response,
    traces: &mut u64,
) -> Decision {
    let unknown = response.affected_groups & !fixed;
    if unknown == 0 {
        return Decision::Value(response.at(u32::MAX).map(f32::to_bits));
    }
    let group = unknown.trailing_zeros();
    let bit = 1 << group;
    let calm = decisions(observe, state, fixed | bit, response, traces);
    let alternative = observe(state | bit);
    *traces += 1;
    let raised = decisions(observe, state | bit, fixed | bit, alternative, traces);
    Decision::choose(group, calm, raised)
}

pub fn bake(forest: &Forest, layout: Layout, groups: &[Zone], dir: &Path, build: f64) -> Result<()> {
    let width = layout.width()?;
    let count = width * width;
    let start = Instant::now();
    let mut writer =
        GroupWriter::new(BufWriter::new(File::create(dir.join(GROUP_FILE))?), 6 * count, groups.len() as u32)?;
    let mut changed = 0;
    let mut traces = 0u64;
    let mut bytes = 0;
    for face in 0..6 {
        let mut base = Vec::with_capacity(count as usize);
        for offset in (0..count).step_by(4096) {
            let batch = parallel((count - offset).min(4096) as usize, |j| {
                let i = offset + j as u32;
                let (p, d) = layout.ray(face, i % width, i / width);
                let ray = Ray::new(p, d);
                let observe = |state| trace(forest, ray, true, Some((groups, state)));
                let initial = observe(0);
                let pixel = initial.at(u32::MAX);
                let mut queries = 1;
                let tree = decisions(&observe, 0, 0, initial, &mut queries);
                (pixel, tree, queries)
            });
            for (pixel, tree, queries) in batch {
                if matches!(tree, Decision::Choose { .. }) {
                    writer.append(face as u32 * count + base.len() as u32, &tree)?;
                    changed += 1;
                }
                base.push(pixel);
                traces += queries;
            }
            forest.cache.check()?;
        }
        bytes +=
            Encoding::write_sky_mask(BufWriter::new(File::create(dir.join(Encoding::SkyMask.file(face)))?), &base)?;
    }
    writer.finish()?;
    let lo = Vec3::from(layout.cell.min);
    let hi = lo + layout.cell.side;
    let clear = forest.forest_free(layout.cell)
        && !groups.iter().any(|z| z.bounds.mins.cmple(hi).all() && z.bounds.maxs.cmpge(lo).all());
    forest.cache.check()?;
    let triggers: Vec<_> = groups
        .iter()
        .map(|zone| {
            json!({
                "min": zone.bounds.mins.to_array(),
                "max": zone.bounds.maxs.to_array(),
                "kart_trigger_m": zone.kart_trigger_m
            })
        })
        .collect();
    let report = json!({
        "version": 3, "encoding": Encoding::SkyMask, "face_bytes": bytes,
        "track": "forest", "chunks": forest.chunks, "forest_free_cell": clear, "layout": layout,
        "forest": forest.stats(), "geometry_cache": forest.cache.stats(),
        "build_seconds": build, "bake_seconds": start.elapsed().as_secs_f64(),
        "zone_groups": {
            "triggers": triggers, "records": changed, "traces": traces,
            "decision_bytes": fs::metadata(dir.join(GROUP_FILE))?.len()
        }
    });
    fs::write(dir.join("field.json"), serde_json::to_vec_pretty(&report)?)?;
    Ok(())
}
