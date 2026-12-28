// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{DoorPanel, Vec2};
use serde::Deserialize;
use std::sync::Arc;

#[derive(Deserialize)]
pub(super) struct Footprint {
    start: [f32; 2],
    width: f32,
    depth: f32,
    yaw_deg: f32,
}

#[derive(Clone, Debug)]
struct Barrier {
    panel: DoorPanel,
    centre: Vec2,
    reach: f32,
}

#[derive(Deserialize)]
pub(super) struct RaisedStrip {
    start: [f32; 2],
    end: [f32; 2],
    width: f32,
    base: f32,
    top: f32,
}

#[derive(Clone, Debug)]
struct Lip {
    start: Vec2,
    axis: Vec2,
    length: f32,
    width: f32,
    base: f32,
    top: f32,
}

impl Lip {
    fn parse(strip: RaisedStrip) -> Result<Self, String> {
        let start = Vec2::from(strip.start);
        let edge = Vec2::from(strip.end) - start;
        let length = edge.length();
        let height = strip.top - strip.base;
        if !length.is_finite()
            || length <= 0.
            || !strip.width.is_finite()
            || strip.width <= 0.
            || !(height > 0. && height <= super::STEP)
        {
            return Err("walk.json: invalid raised strip".into());
        }
        Ok(Self { start, axis: edge / length, length, width: strip.width, base: strip.base, top: strip.top })
    }
}

#[derive(Deserialize)]
pub(super) struct KerbEdge {
    start: [f32; 3],
    end: [f32; 3],
}

#[derive(Clone, Debug)]
struct Slope {
    start: Vec2,
    axis: Vec2,
    length: f32,
    height: f32,
    grade: f32,
    shift: f32,
}

impl Slope {
    fn parse(edge: KerbEdge) -> Result<Self, String> {
        let [x, height, z] = edge.start;
        let [a, top, b] = edge.end;
        let start = Vec2::new(x, z);
        let delta = Vec2::new(a, b) - start;
        let length = delta.length();
        let grade = (top - height) / length;
        if !length.is_finite() || length <= 0. || !grade.is_finite() || grade.abs() > 1. {
            return Err("walk.json: invalid sloping kerb edge".into());
        }
        Ok(Self { start, axis: delta / length, length, height, grade, shift: grade / grade.hypot(1.) })
    }

    fn contact(&self, p: Vec2, radius: f32) -> Option<f32> {
        let delta = p - self.start;
        let u = delta.dot(self.axis);
        let v = delta.dot(self.axis.perp());
        if v.abs() > radius || u < -radius || u > self.length + radius {
            return None;
        }
        // In the plane of the edge, the hemisphere has section radius sqrt(r²-v²).
        // Tangency gives the uphill offset. At an end, use point contact instead.
        let square = radius * radius - v * v;
        let t = (u + self.shift * square.sqrt()).clamp(0., self.length);
        let remaining = square - (u - t) * (u - t);
        (remaining >= 0.).then(|| self.height + self.grade * t + remaining.sqrt() - radius)
    }
}

#[derive(Clone, Debug, Default)]
pub(super) struct Street {
    barriers: Arc<[Barrier]>,
    lips: Arc<[Lip]>,
    slopes: Arc<[Slope]>,
    radius: f32,
}

impl Street {
    pub(super) fn parse(
        records: Vec<Footprint>,
        strips: Vec<RaisedStrip>,
        edges: Vec<KerbEdge>,
    ) -> Result<Self, String> {
        let mut barriers = Vec::new();
        for Footprint { start: [x, z], width, depth, yaw_deg } in records {
            // Fixed horizontal footprint. Keep both spines in the same plane.
            let panel = DoorPanel::new([x, 0., z], [width, 1., depth], yaw_deg, 0.)
                .ok_or("walk.json: invalid street barrier")?;
            barriers.push(Barrier { panel, centre: Vec2::new(x, z), reach: width + depth * 0.5 });
        }
        let lips = strips.into_iter().map(Lip::parse).collect::<Result<Vec<_>, _>>()?;
        Ok(Self {
            barriers: barriers.into(),
            lips: lips.into(),
            slopes: edges.into_iter().map(Slope::parse).collect::<Result<Vec<_>, _>>()?.into(),
            radius: osage_paris_walk_motion::bollard::PLAYER_RADIUS,
        })
    }

    pub(super) fn for_radius(&self, radius: f32) -> Self {
        Self { barriers: self.barriers.clone(), lips: self.lips.clone(), slopes: self.slopes.clone(), radius }
    }

    /// Raise the foot just enough for the lower hemisphere to clear
    /// a finite strip. A strip cannot supply missing grid support.
    pub(super) fn support(&self, p: Vec2, floor: f32) -> f32 {
        let mut result = floor;
        for lip in self.lips.iter() {
            if floor < lip.base - 0.001 || result >= lip.top {
                continue;
            }
            let delta = p - lip.start;
            let u = delta.dot(lip.axis);
            if u < -self.radius || u > lip.length + self.radius {
                continue;
            }
            let v = delta.dot(-lip.axis.perp());
            let du = u - u.clamp(0., lip.length);
            let dv = v - v.clamp(0., lip.width);
            let square = self.radius * self.radius - du * du - dv * dv;
            if square >= 0. {
                result = result.max(lip.top + (square.sqrt() - self.radius));
            }
        }
        for slope in self.slopes.iter() {
            if let Some(y) = slope.contact(p, self.radius).filter(|y| *y <= floor + super::STEP) {
                result = result.max(y);
            }
        }
        result
    }

    pub(super) fn free(&self, p: Vec2) -> bool {
        self.barriers.iter().all(|b| {
            (p - b.centre).abs().max_element() > b.reach + self.radius
                || b.panel.allows_arrival(false, [p.x, 0., p.y], self.radius, 2. * self.radius)
        })
    }

    pub(super) fn clip(&self, from: Vec2, to: Vec2) -> Vec2 {
        self.sweep(from, to).0
    }

    pub(super) fn slide(&self, from: Vec2, wish: Vec2) -> Vec2 {
        let (stop, Some(panel)) = self.sweep(from, wish) else { return wish };
        let normal = Vec2::from(panel.footprint_normal(stop.x, stop.y));
        let rest = wish - stop;
        let inward = (-rest.dot(normal)).max(0.);
        let tangent = rest + normal * inward;
        if tangent.length_squared() < 1e-10 {
            return stop;
        }
        // The server publishes a single segment. Check both the tangent
        // and the chord so observers cannot cut through a second barrier.
        // Adding a tangent in world coordinates can round it into the
        // face. Spend at most the removed normal component on clearance.
        let roundoff = 2. * f32::EPSILON * stop.abs().max_element().max(1.);
        let end = self.clip(stop, stop + (tangent + normal * inward.min(roundoff)));
        self.clip(from, end)
    }

    fn sweep(&self, from: Vec2, mut to: Vec2) -> (Vec2, Option<&DoorPanel>) {
        let mut panel = None;
        let lo = from.min(to);
        let hi = from.max(to);
        for b in self.barriers.iter() {
            if (lo - b.centre).max(b.centre - hi).max_element() > b.reach + self.radius {
                continue;
            }
            let [x, _, z] =
                b.panel.constrain(false, [from.x, 0., from.y], [to.x, 0., to.y], self.radius, 2. * self.radius);
            let hit = Vec2::new(x, z);
            if hit != to {
                // Leave room for f32 rounding when the next stride starts at contact.
                panel = Some(&b.panel);
                to = hit.move_towards(from, 0.0001);
            }
        }
        (to, panel)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Vec2, Vec3, Vec3Swizzles, Walk};

    #[test]
    fn street_barrier_overrides_clear_cells_and_routes_around_the_post() {
        let header = r#"{"cell":0.25,"columns":24,"rows":24,"origin":[0,0],"start":[1,0,3],
            "street_barriers":[{"start":[3,3.1],"width":0.2,"depth":0.2,"yaw_deg":90}]}"#;
        let bytes = vec![0; 24 * 24 * 4];
        assert!(Walk::parse(&header.replace("0.2,", "-0.2,"), &bytes).is_err());
        let walk = Walk::parse(header, &bytes).unwrap();
        let start = Vec3::new(1., 0., 3.);
        let end = Vec2::new(5., 3.);
        assert!(!walk.holds(Vec2::splat(3.)));
        assert!(!walk.clear_segment(start.xz(), end));
        assert!(walk.route(start.xz(), end).unwrap().len() > 2);
        for (profile, stop) in [(&walk, 2.60), (&walk.for_radius(0.1), 2.80)] {
            let at = profile.slide(start, end - start.xz());
            assert!((at.x - stop).abs() < 0.001 && profile.holds(at.xz()));
            assert!(profile.slide(at, -Vec2::X).x < at.x);
        }
    }

    #[test]
    fn slide_stops_at_a_second_wall_and_cannot_turn_a_route_into_a_shortcut() {
        let header = r#"{"cell":0.25,"columns":32,"rows":32,"origin":[0,0],"start":[1,0,1],
            "street_barriers":[{"start":[3,6],"width":6,"depth":0.2,"yaw_deg":90},
                               {"start":[0,4],"width":6,"depth":0.2,"yaw_deg":0}]}"#;
        let walk = Walk::parse(header, &[0; 32 * 32 * 4]).unwrap();
        let start = Vec3::new(1., 0., 1.);
        let corner = walk.slide(start, Vec2::splat(4.));
        assert!(corner.xz().distance(Vec2::new(2.6, 3.6)) < 0.001);
        assert!(walk.clear_segment(start.xz(), corner.xz()));
        assert!(!walk.clear_segment(start.xz(), Vec2::splat(5.)));
        assert!(walk.slide(corner, Vec2::splat(0.02)).distance(corner) < 0.001);
    }

    #[test]
    fn both_directions_keep_the_tangent_of_an_oblique_wall() {
        let header = r#"{"cell":0.25,"columns":32,"rows":32,"origin":[0,0],"start":[3,0,3],
            "street_barriers":[{"start":[1,7],"width":8,"depth":0.2,"yaw_deg":45}]}"#;
        let walk = Walk::parse(header, &[0; 32 * 32 * 4]).unwrap();
        let normal = Vec2::ONE.normalize();
        for sign in [-1., 1.] {
            let along = normal.perp() * sign;
            let mut at = Vec3::new(3., 0., 3.);
            for _ in 0..100 {
                at = walk.slide(at, normal * 0.018 + along * 0.014);
                assert!(walk.holds(at.xz()));
            }
            assert!((at.xz().dot(along) - 1.4).abs() < 0.001);
            assert!(((Vec2::splat(4.) - at.xz()).dot(normal) - 0.4).abs() < 0.001);
        }
    }

    #[test]
    fn rounded_tangent_clears_the_eighth_passy_lamp() {
        // Preserve the actual world coordinates: translating this contact
        // close to the origin hides the rounding of the tangent endpoint.
        let header = r#"{"cell":0.25,"columns":32,"rows":32,"origin":[-38,-173],"start":[-33,0,-169],
            "street_barriers":[{"start":[-33.73416393091766,-168.61786840151802],
            "width":0.3219988899187882,"depth":0.3199999910023337,"yaw_deg":48.48320432642402}]}"#;
        let walk = Walk::parse(header, &[0; 32 * 32 * 4]).unwrap();
        let stride = super::super::Stride { forward: 1., heading: 2.868_014_6, ..Default::default() };
        let mut at = Vec3::new(-33.196_6, 0., -169.225_11);
        for _ in 0..60 {
            let next = walk.step(at, &stride, crate::walk_steps::DT);
            assert!(next.distance(at) <= super::super::WALK * crate::walk_steps::DT + 0.00002);
            assert!(walk.clear_segment(at.xz(), next.xz()));
            assert!(walk.holds(next.xz()));
            at = next;
        }
        assert!(at.z > -168.6);
    }

    #[test]
    fn sloping_kerb_needs_existing_support_within_step_range() {
        let header = r#"{"cell":0.25,"columns":24,"rows":24,"origin":[0,0],"start":[1,0,1],
        "kerb_edges":[{"start":[2,0,3],"end":[4,0.2,3]}]}"#;
        let mut bytes = vec![0; 24 * 24 * 4];
        let p = Vec2::new(3., 3.);
        let walk = Walk::parse(header, &bytes).unwrap();
        assert!((walk.ground(p).unwrap() - 0.101496).abs() < 0.00001);
        assert_eq!(walk.for_radius(0.1).ground(Vec2::new(3., 3.15)), Some(0.));
        let high = header.replace("2,0,3", "2,1,3").replace("4,0.2,3", "4,1.2,3");
        assert_eq!(Walk::parse(&high, &bytes).unwrap().ground(p), Some(0.));
        let offset = 4 * (12 * 24 + 12);
        bytes[offset..offset + 4].copy_from_slice(&f32::NAN.to_le_bytes());
        assert_eq!(Walk::parse(header, &bytes).unwrap().ground(p), None);
        for bad in ["2,0.2,3", "4,3,3"] {
            assert!(Walk::parse(&header.replace("4,0.2,3", bad), &bytes).is_err());
        }
    }

    #[test]
    fn sloping_kerb_matches_sampled_edge_in_both_directions() {
        for (start, end) in [([0., 0., 0.], [2., 0.2, 0.]), ([2., 0.2, 0.], [0., 0., 0.])] {
            let slope = super::Slope::parse(super::KerbEdge { start, end }).unwrap();
            for x in [-0.31, -0.1, 0., 0.9, 1.99, 2.1, 2.31] {
                for z in [0., 0.14, 0.29, 0.31] {
                    let p = Vec2::new(x, z);
                    let sampled = (0..=2000)
                        .filter_map(|i| {
                            let t = i as f32 * 0.001;
                            let q = 0.09 - (t - x) * (t - x) - z * z;
                            (q >= 0.).then(|| 0.1 * t + q.sqrt() - 0.3)
                        })
                        .reduce(f32::max);
                    match (slope.contact(p, 0.3), sampled) {
                        (None, None) => (),
                        (Some(a), Some(b)) => assert!((a - b).abs() < 0.00001),
                        values => panic!("{p:?}: {values:?}"),
                    }
                }
            }
        }
    }

    #[test]
    fn raised_strip_uses_the_lower_hemisphere_without_bridging_holes() {
        let header = r#"{"cell":0.25,"columns":24,"rows":24,"origin":[0,0],"start":[1,0,1],
        "raised_strips":[{"start":[2,3],"end":[4,3],"width":0.23,"base":0,"top":0.15}]}"#;
        let mut bytes = vec![0; 24 * 24 * 4];
        let walk = Walk::parse(header, &bytes).unwrap();
        let p = Vec2::new(3., 3.18);
        assert!((walk.ground(p).unwrap() - 0.09).abs() < 1e-5);
        assert_eq!(walk.for_radius(0.1).ground(p), Some(0.));
        assert_eq!(walk.ground(Vec2::new(3., 2.8)), Some(0.15));
        assert_eq!(walk.ground(Vec2::new(4.5, 2.8)), Some(0.));
        let offset = 4 * (12 * 24 + 12);
        bytes[offset..offset + 4].copy_from_slice(&f32::NAN.to_le_bytes());
        assert_eq!(Walk::parse(header, &bytes).unwrap().ground(p), None);
        for bad in [header.replace("4,3", "2,3"), header.replace("0.23", "0"), header.replace("0.15", "0.5")] {
            assert!(Walk::parse(&bad, &bytes).is_err());
        }
    }

    #[test]
    #[ignore = "set PASSY_MANIFEST to the cooked S6 visit with --slide"]
    fn passy_stops_match_browser() {
        let path = std::path::PathBuf::from(std::env::var_os("PASSY_MANIFEST").unwrap());
        let manifest: serde_json::Value = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let read = |role: &str| {
            std::fs::read(
                path.parent().unwrap().parent().unwrap().join(manifest["files"][role]["path"].as_str().unwrap()),
            )
            .unwrap()
        };
        let mut header: serde_json::Value = serde_json::from_slice(&read("walkHeader")).unwrap();
        let bytes = read("walkHeights");
        let guarded = Walk::parse(&header.to_string(), &bytes).unwrap();
        assert_eq!(header.as_object_mut().unwrap().remove("street_barriers").unwrap().as_array().unwrap().len(), 33);
        let grid = Walk::parse(&header.to_string(), &bytes).unwrap();
        // Last two route points and the mean of the eight lamp corners in check-passy-access.mjs.
        let shop = Vec2::new(-97.115_3, -112.51978);
        let dir = (shop - Vec2::new(-96.1604, -111.71311)).normalize();
        let post = Vec2::new(-83.484215, -124.58572);
        for (side, reference) in [(-1., Vec2::new(0.73639, 1.39298)), (1., Vec2::new(0.75232, 1.40635))] {
            let tangent = dir.perp() * side;
            let mut at = Vec3::new(shop.x, -0.492, shop.y);
            for _ in 0..100 {
                let stride = dir * 0.018 + tangent * 0.014;
                let next = guarded.slide(at, stride);
                assert!(guarded.clear_segment(at.xz(), next.xz()));
                assert!(at.xz().distance(next.xz()) <= stride.length() + 0.00002);
                at = next;
            }
            let delta = at.xz() - shop;
            println!("slide {side}: normal={} along={}", delta.dot(dir), delta.dot(tangent));
            let result = Vec2::new(delta.dot(dir), delta.dot(tangent));
            assert!(result.y > 1.35 && result.distance(reference) < 0.03);
        }
        for (name, start, browser) in [("wall", shop, 0.74184), ("lamp", post - 0.66 * dir, 0.19195)] {
            let travel = |walk: &Walk| {
                let mut at = Vec3::new(start.x, -0.492, start.y);
                for _ in 0..100 {
                    at = walk.slide(at, dir * 0.023);
                }
                assert!(walk.holds(at.xz()));
                (at.xz() - start).dot(dir)
            };
            let (before, after) = (travel(&grid), travel(&guarded));
            println!("{name}: grid={before:.5} guarded={after:.5} browser={browser:.5}");
            assert!((after - browser).abs() < 0.012 && (before - browser).abs() > 0.05);
        }
    }
}
