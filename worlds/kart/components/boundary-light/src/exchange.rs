// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Sparse boundary samples requested by one eye ray. Each local operator reads only the preceding turn.
use super::{diffuse_direction, forest::Forest, sky, trace};
use glam::Vec3;
use parry3d::query::Ray;

enum Transfer {
    Fixed(Vec3),
    Pass(usize),
    Diffuse { inputs: [usize; 4], albedo: Vec3 },
}
struct Sample {
    region: Option<u32>,
    transfer: Transfer,
}
struct Boundary(Vec<Sample>);
impl Boundary {
    fn push(&mut self, region: Option<u32>, transfer: Transfer) -> usize {
        let id = self.0.len();
        self.0.push(Sample { region, transfer });
        id
    }
    fn transmit(&mut self, regions: &[u32], mut source: usize) -> usize {
        for &region in regions.iter().rev() {
            debug_assert_ne!(self.0[source].region, Some(region));
            source = self.push(Some(region), Transfer::Pass(source));
        }
        source
    }
    fn tick(&self, previous: &[Vec3], next: &mut [Vec3]) {
        for (out, s) in next.iter_mut().zip(&self.0) {
            *out = match &s.transfer {
                Transfer::Fixed(v) => *v,
                Transfer::Pass(id) => previous[*id],
                Transfer::Diffuse { inputs, albedo } => inputs.iter().map(|id| previous[*id] * (*albedo) * 0.25).sum(),
            }
        }
    }
}

pub fn check(forest: &Forest, ray: Ray) -> f32 {
    let mut boundary = Boundary(Vec::new());
    let mut primary = Vec::new();
    let hit = forest.walk(&ray, true, |id| primary.push(id)).hit;
    let start = if let Some(h) = hit {
        let reflector = primary.pop().expect("surface lies in a region");
        let p = ray.point_at(h.t) + h.normal * 0.001;
        let inputs = std::array::from_fn(|i| {
            let direction = diffuse_direction(h.normal, i);
            let mut regions = Vec::new();
            let blocked = forest.walk(&Ray::new(p, direction), true, |id| regions.push(id)).hit.is_some();
            let source = boundary.push(None, Transfer::Fixed(if blocked { Vec3::ZERO } else { sky(direction) }));
            // Reflect and transmit through the same region in one local update.
            let start = usize::from(regions.first() == Some(&reflector));
            boundary.transmit(&regions[start..], source)
        });
        boundary.push(Some(reflector), Transfer::Diffuse { inputs, albedo: h.colour })
    } else {
        boundary.push(None, Transfer::Fixed(sky(ray.dir)))
    };
    let output = boundary.transmit(&primary, start);
    let analytic = trace(forest, ray, true, None);
    let mut prev: Vec<_> = boundary
        .0
        .iter()
        .map(|s| match s.transfer {
            Transfer::Fixed(v) => v,
            _ => Vec3::ZERO,
        })
        .collect();
    let mut next = prev.clone();
    let mut max_error = 0_f32;
    let last = analytic.arrivals.iter().map(|v| v.0).max().unwrap();
    for turn in 0..=last + 1 {
        max_error = max_error.max(prev[output].distance(Vec3::from_slice(&analytic.at(turn))));
        boundary.tick(&prev, &mut next);
        std::mem::swap(&mut prev, &mut next);
    }
    max_error
}
