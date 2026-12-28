// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Conservatively cover the drivable strip and the camera's allowed displacement from it.
use anyhow::{Result, ensure};
use glam::Vec2;
use std::collections::BTreeSet;

// Squared distance of a track segment to a horizontal cube footprint. A crossing has distance zero.
// For disjoint convex polygons/segments the nearest pair contains a vertex of one of them.
fn distance_to_square(a: Vec2, b: Vec2, min: Vec2, side: f32) -> f32 {
    let max = min + side;
    let ab = b - a;
    let mut t0 = 0.0f32;
    let mut t1 = 1.0f32;
    for axis in 0..2 {
        if ab[axis] == 0. {
            if a[axis] < min[axis] || a[axis] > max[axis] {
                t1 = -1.;
                break;
            }
        } else {
            let t = (min[axis] - a[axis]) / ab[axis];
            let u = (max[axis] - a[axis]) / ab[axis];
            t0 = t0.max(t.min(u));
            t1 = t1.min(t.max(u));
        }
    }
    if t0 <= t1 {
        return 0.;
    }
    let mut best = a.distance_squared(a.clamp(min, max)).min(b.distance_squared(b.clamp(min, max)));
    for c in [min, max, Vec2::new(min.x, max.y), Vec2::new(max.x, min.y)] {
        let t = ((c - a).dot(ab) / ab.length_squared().max(f32::MIN_POSITIVE)).clamp(0., 1.);
        best = best.min(c.distance_squared(a + t * ab));
    }
    best
}

fn minima(side: f32, low: f32, high: f32, margin: f32) -> Result<Vec<[f32; 3]>> {
    ensure!(
        [side, low, high, margin].iter().all(|x| x.is_finite()) && side > 0. && margin >= 0. && high >= low,
        "invalid camera envelope"
    );
    let (track, _) = osage_kart_tracks::by_id("forest").expect("built-in Pinewood").build();
    let width = track.half_width + track.verge + osage_kart_physics::BARRIER + margin;
    let points = track.points();
    let heights = track.heights();
    let below = track.crests().iter().map(|c| c.height.min(0.)).sum::<f32>();
    let above = track.crests().iter().map(|c| c.height.max(0.)).sum::<f32>();
    let key = |m: f32| -> Result<i32> {
        let q = (f64::from(m) / f64::from(side)).floor();
        ensure!(q.abs() < f64::from(1 << 23), "cube index exceeds f32 placement precision");
        Ok(q as i32)
    };
    let mut cells = BTreeSet::new();
    for (i, &a) in points.iter().enumerate() {
        let j = (i + 1) % points.len();
        let b = points[j];
        let ha = heights.get(i).copied().unwrap_or(0.);
        let hb = heights.get(j).copied().unwrap_or(0.);
        // Protect the whole segment between control samples, both shoulders and the highest possible crest.
        for x in key(a[0].min(b[0]) - width)?..=key(a[0].max(b[0]) + width)? {
            for z in key(a[1].min(b[1]) - width)?..=key(a[1].max(b[1]) + width)? {
                if distance_to_square(a.into(), b.into(), Vec2::new(x as f32, z as f32) * side, side) > width * width {
                    continue;
                }
                for y in key(ha.min(hb) + below + low)?..=key(ha.max(hb) + above + high)? {
                    cells.insert([x, y, z]);
                }
            }
        }
    }
    Ok(cells.into_iter().map(|key| key.map(|k| k as f32 * side)).collect())
}

pub fn write(args: &[String]) -> Result<()> {
    ensure!(
        args.len() == 4,
        "kart-light-bake --track-cells SIDE_M MIN_EYE_HEIGHT MAX_EYE_HEIGHT HORIZONTAL_CAMERA_MARGIN"
    );
    let cells = minima(args[0].parse()?, args[1].parse()?, args[2].parse()?, args[3].parse()?)?;
    eprintln!("{} Pinewood camera cells", cells.len());
    serde_json::to_writer(std::io::stdout().lock(), &cells)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_kart_boundary_light::{CameraCells, Cell};
    #[test]
    fn full_pinewood_lap_stays_in_the_corridor() {
        let cells = minima(9., 1., 5., 3.).unwrap();
        let grid = CameraCells::new(cells.iter().map(|&min| Cell { min, side: 9. })).unwrap();
        let (track, _) = osage_kart_tracks::by_id("forest").unwrap().build();
        let points = track.points();
        for (i, a) in points.iter().enumerate() {
            let a = glam::Vec2::from(*a);
            let b = glam::Vec2::from(points[(i + 1) % points.len()]);
            let lateral =
                (b - a).normalize().perp() * (track.half_width + track.verge + osage_kart_physics::BARRIER + 3.);
            for t in [0., 0.25, 0.5, 0.75, 1.] {
                for shift in [-lateral, lateral, glam::Vec2::ZERO] {
                    let p = a.lerp(b, t) + shift;
                    for y in [1., 5., 6.] {
                        assert!(grid.locate(glam::Vec3::new(p.x, y, p.y)).is_some());
                    }
                }
            }
        }
    }
}
