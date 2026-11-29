// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Bake the track-facing side of Pinewood's static forest on all six faces of a camera cell.
mod exchange;
mod forest;
mod geometry;
mod group_bake;
mod pack;
mod pages;
mod route;
mod zone;

use anyhow::{Context, Result, ensure};
use glam::Vec3;
use osage_kart_boundary_light::storage::{Encoding, POSE_PATCH, PosePatchWriter, sky};
use osage_kart_boundary_light::{CameraCells, Cell, Layout, sample};
use parry3d::query::Ray;
use std::{io::BufWriter, path::Path, time::Instant};

const USAGE: &str = "kart-light-bake CHUNKS_DIR ASSETS_DIR NEW_OUTPUT_DIR CELL_MIN_X,Y,Z|@CELLS_JSON SIDE_M POSITIONS DIRECTIONS TRIANGLES_PER_REGION LOOK_X,Y,Z [--zone-replay ZONE_JSON | --zone-groups GROUP_LIST | --atlas-only] [--cache-triangles COUNT] [--tile-leaf-triangles COUNT] [--exchange-bounces 1|2|3]";
fn vector(s: &str) -> Result<Vec3> {
    let components = s.split(',').map(str::parse::<f32>).collect::<Result<Vec<_>, _>>()?;
    ensure!(components.len() == 3 && components.iter().all(|v| v.is_finite()), "expected finite X,Y,Z");
    Ok(Vec3::from_slice(&components))
}
// For static geometry, a transmitted sample gains one turn of delay per cell.
// Keep the four sky contributions separate: indirect paths can have different arrival turns.
struct Response {
    arrivals: [(u32, Vec3); 4],
    depth: f32,
    affected_groups: u32,
}
impl Response {
    fn at(&self, turn: u32) -> [f32; 4] {
        self.arrivals
            .iter()
            .filter(|(arrives, _)| *arrives <= turn)
            .map(|(_, rgb)| *rgb)
            .sum::<Vec3>()
            .extend(self.depth)
            .to_array()
    }
}
fn trace(forest: &forest::Forest, ray: Ray, regional: bool, zones: Option<(&[zone::Zone], u32)>) -> Response {
    let mut touched = 0;
    let mut travel = |ray: &Ray, sky_visibility: bool| {
        if let Some((groups, state)) = zones
            && groups.len() > 1
        {
            let (leg, bits) = zone::travel(forest, groups, state, ray, sky_visibility);
            touched |= bits;
            return leg;
        }
        let mut leg = forest.travel(ray, regional);
        if let Some(([zone], state)) = zones {
            let limit = leg.hit.map_or(f32::MAX, |h| h.t);
            if forest::segment(zone.bounds, ray, limit).is_some() {
                touched |= 1;
                if let Some(hit) = zone.hit(ray, state as usize, limit) {
                    leg.hit = Some(hit);
                }
            }
        }
        leg
    };
    let primary = travel(&ray, false);
    let mut response = Response { arrivals: [(0, Vec3::ZERO); 4], depth: -1., affected_groups: 0 };
    let Some(h) = primary.hit else {
        response.arrivals[0] = (primary.crossings, sky(ray.dir));
        response.affected_groups = touched;
        return response;
    };
    response.depth = h.t;
    let n = h.normal;
    let p = ray.point_at(h.t) + n * 0.001;
    for (i, arrival) in response.arrivals.iter_mut().enumerate() {
        let d = diffuse_direction(n, i);
        let source = travel(&Ray::new(p, d), true);
        if source.hit.is_none() {
            let same_cell = primary.last.is_some() && primary.last == source.first;
            let turns = primary.crossings + source.crossings - u32::from(same_cell);
            *arrival = (turns, h.colour * sky(d) * 0.25);
        }
    }
    response.affected_groups = touched;
    response
}

fn diffuse_direction(n: Vec3, i: usize) -> Vec3 {
    let (u, v) = n.any_orthonormal_pair();
    let r = ((i as f32 + 0.5) / 4.).sqrt();
    let (s, c) = (i as f32 * 2.3999631).sin_cos();
    u * (r * c) + v * (r * s) + n * (1. - r * r).sqrt()
}

fn parallel<T: Send>(len: usize, f: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let workers = std::thread::available_parallelism().map_or(1, usize::from).min(8);
    let stride = len.div_ceil(workers);
    std::thread::scope(|scope| {
        let f = &f;
        (0..len)
            .step_by(stride)
            .map(|start| scope.spawn(move || (start..(start + stride).min(len)).map(f).collect::<Vec<_>>()))
            .collect::<Vec<_>>()
            .into_iter()
            .flat_map(|j| j.join().expect("bake worker"))
            .collect()
    })
}
fn save(path: &Path, w: u32, h: u32, pixels: &[Vec3]) -> Result<()> {
    let image = image::RgbImage::from_fn(w, h, |x, y| {
        image::Rgb(pixels[(y * w + x) as usize].to_array().map(|v| {
            let v = v.clamp(0., 1.);
            let s = if v <= 0.0031308 { 12.92 * v } else { 1.055 * v.powf(1. / 2.4) - 0.055 };
            (s * 255.).round() as u8
        }))
    });
    Ok(image.save(path)?)
}
fn main() -> Result<()> {
    let mut args = std::env::args().skip(1).collect::<Vec<_>>();
    if args.first().is_some_and(|arg| arg == "--tile-model") {
        return pack::run(&args[1..]);
    }
    if args.first().is_some_and(|arg| arg == "--track-cells") {
        return route::write(&args[1..]);
    }
    let take_option = |args: &mut Vec<String>, flag: &str| -> Result<Option<u64>> {
        let Some(index) = args.iter().position(|a| a == flag) else { return Ok(None) };
        let count = args.get(index + 1).with_context(|| format!("missing value for {flag}"))?.parse()?;
        args.drain(index..=index + 1);
        Ok(Some(count))
    };
    let cache_budget = take_option(&mut args, "--cache-triangles")?.unwrap_or(8_000_000);
    let tile_leaf_size = usize::try_from(take_option(&mut args, "--tile-leaf-triangles")?.unwrap_or(16))?;
    ensure!(tile_leaf_size > 0, "tile leaves must contain at least one triangle");
    let bounces = take_option(&mut args, "--exchange-bounces")?;
    let atlas_only = args.len() == 10 && args[9] == "--atlas-only";
    let zone_arg = args.len() == 11 && args[9] == "--zone-replay";
    let groups_arg = args.len() == 11 && args[9] == "--zone-groups";
    ensure!(args.len() == 9 || atlas_only || zone_arg || groups_arg, "{USAGE}");
    let zone = zone_arg.then(|| zone::Zone::load(Path::new(&args[10]))).transpose()?;
    let groups = groups_arg.then(|| group_bake::load(Path::new(&args[10]))).transpose()?;
    let mode = match (bounces, zone.as_ref(), groups.as_deref()) {
        (None, None, None) => BakeMode::Static { atlas_only },
        (None, Some(z), None) => BakeMode::Replay(z),
        (None, None, Some(g)) => BakeMode::Groups(g),
        (Some(n @ 1..=3), None, None) => BakeMode::Exchange { bounces: n as u32 },
        _ => anyhow::bail!("regional exchange accepts one to three diffuse bounces in a static field"),
    };
    let out = Path::new(&args[2]);
    ensure!(!out.exists(), "output already exists");
    let batch = args[3].strip_prefix('@');
    let mins: Vec<[f32; 3]> = match batch {
        Some(path) => serde_json::from_slice(&std::fs::read(path)?)?,
        None => vec![vector(&args[3])?.to_array()],
    };
    ensure!(!mins.is_empty(), "empty camera route");
    let layouts = mins
        .iter()
        .map(|&min| -> Result<Layout> {
            let layout = Layout {
                cell: Cell { min, side: args[4].parse()? },
                positions: args[5].parse()?,
                directions: args[6].parse()?,
            };
            layout.width()?;
            Ok(layout)
        })
        .collect::<Result<Vec<_>>>()?;
    CameraCells::new(layouts.iter().map(|l| l.cell))?;
    let look = vector(&args[8])?.try_normalize().context("zero look direction")?;
    ensure!(look.cross(Vec3::Y).length_squared() > 0., "look must not be vertical");
    let start = Instant::now();
    let forest =
        forest::Forest::load(Path::new(&args[0]), Path::new(&args[1]), args[7].parse()?, cache_budget, tile_leaf_size)?;
    let build = start.elapsed().as_secs_f64();
    let stats = forest.stats();
    eprintln!("Forest ready in {build:.2}s: {stats}");
    let parent = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    std::fs::create_dir_all(parent)?;
    let staging = tempfile::Builder::new().prefix(".kart-light-").tempdir_in(parent)?;
    let mut cells = Vec::new();
    for (id, &layout) in layouts.iter().enumerate() {
        let name = format!("cell-{id}");
        let dir = if batch.is_some() { staging.path().join(&name) } else { staging.path().to_owned() };
        std::fs::create_dir_all(&dir)?;
        bake_cell(&forest, layout, look, mode, &dir, build)?;
        cells.push(name);
    }
    if batch.is_some() {
        std::fs::write(
            staging.path().join("track.json"),
            serde_json::to_vec_pretty(&serde_json::json!({"version":1,"cells":cells}))?,
        )?;
    }
    std::fs::rename(staging.path(), out)?;
    Ok(())
}

#[derive(Clone, Copy)]
enum BakeMode<'a> {
    Static { atlas_only: bool },
    Replay(&'a zone::Zone),
    Groups(&'a [zone::Zone]),
    Exchange { bounces: u32 },
}
fn bake_cell(
    forest: &forest::Forest,
    layout: Layout,
    look: Vec3,
    mode: BakeMode<'_>,
    dir: &Path,
    build: f64,
) -> Result<()> {
    if let BakeMode::Groups(groups) = mode {
        return group_bake::bake(forest, layout, groups, dir, build);
    }
    let zone = match mode {
        BakeMode::Replay(z) => Some(z),
        _ => None,
    };
    let atlas_only = matches!(mode, BakeMode::Exchange { .. } | BakeMode::Static { atlas_only: true });
    let width = layout.width()?;
    let right = look.cross(Vec3::Y).normalize();
    let up = right.cross(look);
    let stats = forest.stats();
    let atlas_start = Instant::now();
    let mut faces = Vec::new();
    let mut packed_bytes = 0usize;
    let mut patch = zone
        .map(|_| -> Result<_> {
            PosePatchWriter::new(BufWriter::new(std::fs::File::create(dir.join(POSE_PATCH))?), 6 * width * width)
        })
        .transpose()?;
    let mut touched_samples = 0usize;
    let mut changed_samples = 0usize;
    let mut indirect_changes = 0usize;
    let mut refresh_seconds = 0.;
    let mut validation_seconds = 0.;
    let mut max_turns = 0;
    for face in 0..6 {
        let first = parallel((width * width) as usize, |i| {
            let (p, d) = layout.ray(face, i as u32 % width, i as u32 / width);
            let ray = Ray::new(p, d);
            if let BakeMode::Exchange { bounces } = mode {
                let (rgba, turns) = exchange::solve(forest, ray, bounces);
                (rgba, false, turns)
            } else {
                let result = trace(forest, ray, true, zone.map(|z| (std::slice::from_ref(z), 0)));
                (result.at(u32::MAX), result.affected_groups != 0, 0)
            }
        });
        forest.cache.check()?;
        max_turns = max_turns.max(first.iter().map(|r| r.2).max().unwrap_or(0));
        let mut pixels: Vec<_> = first.iter().map(|r| r.0).collect();
        if let Some(z) = zone {
            let dirty: Vec<_> = first.iter().enumerate().filter_map(|(i, r)| r.1.then_some(i)).collect();
            touched_samples += dirty.len();
            let t = Instant::now();
            let ray = |i: usize| {
                let (p, d) = layout.ray(face, i as u32 % width, i as u32 / width);
                Ray::new(p, d)
            };
            if !dirty.is_empty() {
                let updates = parallel(dirty.len(), |k| {
                    trace(forest, ray(dirty[k]), true, Some((std::slice::from_ref(z), 1))).at(u32::MAX)
                });
                for (i, updated) in dirty.into_iter().zip(updates) {
                    let old = pixels[i];
                    if updated.map(f32::to_bits) != old.map(f32::to_bits) {
                        patch.as_mut().unwrap().change(face as u32 * width * width + i as u32, old, updated)?;
                        changed_samples += 1;
                        indirect_changes += usize::from(updated[3] == old[3] && old[3] >= 0.);
                    }
                    pixels[i] = updated;
                }
            }
            refresh_seconds += t.elapsed().as_secs_f64();
            let t = Instant::now();
            let reference = parallel(pixels.len(), |i| {
                trace(forest, ray(i), true, Some((std::slice::from_ref(z), 1))).at(u32::MAX)
            });
            ensure!(reference == pixels, "selective update differs from full bake on face {face}");
            validation_seconds += t.elapsed().as_secs_f64();
        }
        let file = BufWriter::new(std::fs::File::create(dir.join(Encoding::SkyMask.file(face)))?);
        packed_bytes += Encoding::write_sky_mask(file, &pixels)?;
        if !atlas_only {
            faces.push(pixels);
        }
    }
    if let Some(p) = patch {
        p.finish()?;
    }
    let bake = atlas_start.elapsed().as_secs_f64();
    let mut report = serde_json::json!({
        "version":2,"encoding":Encoding::SkyMask,"face_bytes":packed_bytes,"track":"forest", "chunks":forest.chunks,"forest_free_cell":forest.forest_free(layout.cell),
        "layout":layout,"forest":stats,"build_seconds":build,"bake_seconds":bake
    });
    if let BakeMode::Exchange { bounces } = mode {
        let mut colour_error = 0_f32;
        let mut depth_error = 0_f32;
        for i in 0..128 {
            let (p, d) = layout.ray(i % 6, (i as u32 * 127 + 41) % width, (i as u32 * 61 + 17) % width);
            let ray = Ray::new(p, d);
            let reference = exchange::reference(forest, ray, bounces);
            let (regional, _) = exchange::solve(forest, ray, bounces);
            colour_error = colour_error.max(Vec3::from_slice(&reference).distance(Vec3::from_slice(&regional)));
            ensure!((reference[3] < 0.) == (regional[3] < 0.), "regional exchange hit differs from global reference");
            depth_error = depth_error.max((reference[3] - regional[3]).abs());
        }
        ensure!(
            colour_error < 1e-5 && depth_error < 0.001,
            "regional exchange differs from reference: RGB {colour_error}, depth {depth_error}"
        );
        report["regional_exchange"] = serde_json::json!({"diffuse_bounces":bounces,"max_turns":max_turns,
            "reference_probes":128,"max_rgb_distance":colour_error,"max_depth_error_m":depth_error});
    }
    forest.cache.check()?;
    report["geometry_cache"] = forest.cache.stats();
    if atlas_only {
        std::fs::write(dir.join("field.json"), serde_json::to_vec_pretty(&report)?)?;
        return Ok(());
    }
    let (w, h) = (192, 108);
    // An off-centre eye exercises both axes of the face-position lookup, not just the angular tiles.
    let eye = Vec3::from(layout.cell.min) + Vec3::new(0.39, 0.61, 0.47) * layout.cell.side;
    let rows = parallel((w * h) as usize, |i| {
        let (x, y) = (i as u32 % w, i as u32 / w);
        let d = (look
            + right * ((2. * (x as f32 + 0.5) / w as f32 - 1.) * w as f32 / h as f32 * 0.57735)
            + up * ((1. - 2. * (y as f32 + 0.5) / h as f32) * 0.57735))
            .normalize();
        let (_, _, t) = layout.cell.exit(eye, d).unwrap();
        let reference =
            trace(forest, Ray::new(eye + d * t, d), false, zone.map(|z| (std::slice::from_ref(z), 1))).at(u32::MAX);
        let regional = trace(forest, Ray::new(eye + d * t, d), true, zone.map(|z| (std::slice::from_ref(z), 1)));
        let cached = sample(layout, eye, d, |f, x, y| Vec3::from_slice(&faces[f][(y * width + x) as usize])).unwrap();
        (reference, regional, cached)
    });
    let mut err = 0.;
    let mut worst = 0.0f32;
    let mut depth_error = 0.0f32;
    let mut mismatches = 0;
    let mut hits = 0;
    let turns = [0, 1, 2, 4, 8, 16, 32, 64];
    let mut turn_errors = [0_f64; 8];
    let mut max_turns = 0;
    for (r, s, c) in &rows {
        let linear = Vec3::from_slice(r);
        for (i, turn) in turns.iter().enumerate() {
            turn_errors[i] += f64::from(linear.distance_squared(Vec3::from_slice(&s.at(*turn))))
        }
        max_turns = max_turns.max(s.arrivals.iter().map(|v| v.0).max().unwrap());
        let s = s.at(u32::MAX);
        worst = worst.max(linear.distance(Vec3::from_slice(&s)));
        mismatches += usize::from((r[3] < 0.) != (s[3] < 0.));
        if r[3] >= 0. {
            hits += 1;
            depth_error = depth_error.max((r[3] - s[3]).abs())
        }
        err += f64::from(linear.distance_squared(*c));
    }
    save(&dir.join("reference.png"), w, h, &rows.iter().map(|r| Vec3::from_slice(&r.0)).collect::<Vec<_>>())?;
    save(&dir.join("reconstructed.png"), w, h, &rows.iter().map(|r| r.2).collect::<Vec<_>>())?;
    let measurements = serde_json::json!({
        "reference_rays":rows.len(), "reference_settled_turn":max_turns, "turns":turns,
        "turn_linear_rgb_rmse":turn_errors.map(|e|(e/(3.*rows.len() as f64)).sqrt()),
        "reference_forest_hits":hits, "reference_eye":eye.to_array(), "look":look.to_array(),
        "partition_hit_mismatches":mismatches, "partition_max_depth_error_m":depth_error,
        "partition_max_linear_rgb_distance":worst, "atlas_linear_rgb_rmse":(err/(3.*rows.len() as f64)).sqrt()
    });
    report.as_object_mut().unwrap().extend(measurements.as_object().unwrap().clone());
    if zone.is_none() {
        // An independent previous/next boundary buffer verifies the shortcut used by the dense static bake.
        let mut peak = 0_f32;
        let probes = 128;
        for i in 0..probes {
            let face = i % 6;
            let (p, d) = layout.ray(face, ((i * 127 + 41) as u32) % width, ((i * 61 + 17) as u32) % width);
            let ray = Ray::new(p, d);
            peak = peak.max(exchange::check(forest, ray));
        }
        ensure!(peak < 1e-5, "regional exchange disagrees with direct propagation by {peak}");
        report["exchange_probes"] = probes.into();
        report["exchange_max_linear_rgb_distance"] = peak.into();
    }
    if let Some(z) = zone {
        report["zone_replay"] = serde_json::json!({"pose_patch":POSE_PATCH,"stored_pose":1,"kart_trigger_m":z.kart_trigger_m,"min":z.bounds.mins.to_array(),"max":z.bounds.maxs.to_array(),"total_samples":6*width*width,"affected_samples":touched_samples,"changed_samples":changed_samples,"colour_changes_at_unchanged_depth":indirect_changes,"refresh_seconds":refresh_seconds,"full_pose_bake_seconds":validation_seconds,"full_pose_mismatches":0});
        // The replay combines a moving mesh with the forest after traversing its regions. Its turn delays
        // do not describe interactions with the moving mesh. Only steady-state comparison applies.
        for k in ["reference_settled_turn", "turns", "turn_linear_rgb_rmse"] {
            report.as_object_mut().unwrap().remove(k);
        }
        let lo = Vec3::from(layout.cell.min);
        let hi = lo + layout.cell.side;
        if z.bounds.mins.cmple(hi).all() && z.bounds.maxs.cmpge(lo).all() {
            report["forest_free_cell"] = false.into();
        }
    }
    forest.cache.check()?;
    report["geometry_cache"] = forest.cache.stats();
    std::fs::write(dir.join("field.json"), serde_json::to_vec_pretty(&report)?)?;
    eprintln!("Baked {width} x {width} texels per face in {bake:.2}s");
    Ok(())
}
