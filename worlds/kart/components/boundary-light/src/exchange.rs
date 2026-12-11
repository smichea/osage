// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Directional samples requested along one camera path. Cross-region inputs come from the preceding turn.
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
    settled: u32,
}
#[derive(Default)]
struct Boundary(Vec<Sample>);
impl Boundary {
    fn push(&mut self, region: Option<u32>, transfer: Transfer) -> usize {
        let arrival = |id: usize| self.0[id].settled + u32::from(self.0[id].region != region);
        let settled = match &transfer {
            Transfer::Fixed(_) => 0,
            Transfer::Pass(id) => arrival(*id),
            Transfer::Diffuse { inputs, .. } => inputs.iter().copied().map(arrival).max().unwrap(),
        };
        let id = self.0.len();
        self.0.push(Sample { region, transfer, settled });
        id
    }

    fn compile(&mut self, forest: &Forest, ray: Ray, bounces: u32) -> (usize, f32) {
        let mut regions = Vec::new();
        let hit = forest.walk(&ray, true, |id| regions.push(id)).hit;
        let depth = hit.map_or(-1., |h| h.t);
        let mut source = if let Some(h) = hit {
            let reflector = regions.pop().expect("surface lies in a region");
            if bounces == 0 {
                self.push(Some(reflector), Transfer::Fixed(Vec3::ZERO))
            } else {
                let p = ray.point_at(h.t) + h.normal * 0.001;
                let inputs = std::array::from_fn(|i| {
                    self.compile(forest, Ray::new(p, diffuse_direction(h.normal, i)), bounces - 1).0
                });
                self.push(Some(reflector), Transfer::Diffuse { inputs, albedo: h.colour })
            }
        } else {
            self.push(None, Transfer::Fixed(sky(ray.dir)))
        };
        for region in regions.into_iter().rev() {
            source = self.push(Some(region), Transfer::Pass(source));
        }
        (source, depth)
    }

    fn turns(&self, output: usize, mut observe: impl FnMut(u32, Vec3)) -> Vec3 {
        let mut previous: Vec<_> = self
            .0
            .iter()
            .map(|s| match s.transfer {
                Transfer::Fixed(v) => v,
                _ => Vec3::ZERO,
            })
            .collect();
        let mut next = previous.clone();
        observe(0, previous[output]);
        for turn in 1..=self.0[output].settled {
            for (id, s) in self.0.iter().enumerate() {
                // Operators in the same volume share the current evaluation. Only a crossing costs a turn.
                // Dependency-first assembly makes each internal value available before its consumer.
                let incoming =
                    |source: usize| if self.0[source].region == s.region { next[source] } else { previous[source] };
                next[id] = if turn > s.settled {
                    previous[id]
                } else {
                    match &s.transfer {
                        Transfer::Fixed(v) => *v,
                        Transfer::Pass(source) => incoming(*source),
                        Transfer::Diffuse { inputs, albedo } => {
                            inputs.iter().map(|&source| incoming(source) * (*albedo) * 0.25).sum()
                        }
                    }
                };
            }
            std::mem::swap(&mut previous, &mut next);
            observe(turn, previous[output]);
        }
        previous[output]
    }
}

pub fn solve(forest: &Forest, ray: Ray, bounces: u32) -> ([f32; 4], u32) {
    let mut boundary = Boundary::default();
    let (output, depth) = boundary.compile(forest, ray, bounces);
    let light = boundary.turns(output, |_, _| {});
    (light.extend(depth).to_array(), boundary.0[output].settled)
}

// Independent steady-state comparison: global placement BVH and direct radiance recursion.
pub fn reference(forest: &Forest, ray: Ray, bounces: u32) -> [f32; 4] {
    let Some(hit) = forest.travel(&ray, false).hit else { return sky(ray.dir).extend(-1.).to_array() };
    let mut radiance = Vec3::ZERO;
    if bounces > 0 {
        let p = ray.point_at(hit.t) + hit.normal * 0.001;
        for i in 0..4 {
            let colour = reference(forest, Ray::new(p, diffuse_direction(hit.normal, i)), bounces - 1);
            radiance += Vec3::from_slice(&colour) * hit.colour * 0.25;
        }
    }
    radiance.extend(hit.t).to_array()
}

pub fn check(forest: &Forest, ray: Ray) -> f32 {
    let mut boundary = Boundary::default();
    let (output, _) = boundary.compile(forest, ray, 1);
    let analytic = trace(forest, ray, true, None);
    let mut worst = 0.0_f32;
    let steady = boundary.turns(output, |turn, colour| {
        worst = worst.max(colour.distance(Vec3::from_slice(&analytic.at(turn))));
    });
    worst.max(steady.distance(Vec3::from_slice(&analytic.at(u32::MAX))))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn two_local_reflections_share_one_turn_and_a_neighbour_waits() {
        let mut b = Boundary::default();
        let sky = b.push(None, Transfer::Fixed(Vec3::ONE));
        let floor = b.push(Some(4), Transfer::Diffuse { inputs: [sky; 4], albedo: Vec3::splat(0.5) });
        let wall = b.push(Some(4), Transfer::Diffuse { inputs: [floor; 4], albedo: Vec3::splat(0.5) });
        let viewer = b.push(Some(8), Transfer::Pass(wall));
        let mut seen = Vec::new();
        b.turns(viewer, |t, v| seen.push((t, v.x)));
        assert_eq!(seen, [(0, 0.), (1, 0.), (2, 0.25)]);
    }
}
