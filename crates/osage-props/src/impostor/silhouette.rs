// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Depth-only geometry for the three tree masks at grazing sun angles.
//! Leave camera sampling and its atlas alone. Each strip is an opaque,
//! two-sided rectangle on the original card.

use super::*;

/// Optional position and index payload limit per covered [`Woods`].
/// At planting, approximate its cutout shadows within this additional
/// storage allowance. An absent or inadequate budget keeps alpha testing.
#[derive(Resource, Clone, Copy)]
pub struct WoodShadowBudget {
    pub bytes_per_wood: usize,
}

#[derive(Component)]
pub(crate) struct CastOnly;

const QUAD_BYTES: usize = 4 * 3 * size_of::<f32>() + 6 * size_of::<u32>();
const MAX_STRIPS: usize = 32;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Strip {
    x: [usize; 2],
    y: [usize; 2],
}

struct Shape {
    side: usize,
    strips: Vec<Strip>,
}

/// Half-open runs of the same width and position in consecutive rows
/// share one strip. Rows in the input run from top to bottom.
fn partition(mask: &[bool], side: usize, budget: usize) -> Option<Vec<Strip>> {
    let mut strips: Vec<Strip> = Vec::new();
    for (y, row) in mask.chunks_exact(side).enumerate() {
        let mut end = 0;
        while let Some(gap) = row[end..].iter().position(|&set| set) {
            let start = end + gap;
            end = start + row[start..].iter().take_while(|&&set| set).count();
            let x = [start, end];
            if let Some(run) = strips.iter_mut().find(|s| s.y[1] == y && s.x == x) {
                run.y[1] += 1;
            } else {
                if strips.len() == budget {
                    return None;
                }
                strips.push(Strip { x, y: [y, y + 1] });
            }
        }
    }
    Some(strips)
}

// Equal filtered coverages can span a whole tile. Resolve ties by
// dispersed Bayer rank so that clipping the sorted list does not move
// all the foliage to one end of the image. All grid sides are powers of two.
fn rank(cell: usize, side: usize) -> usize {
    let (x, y) = (cell % side, cell / side);
    (0..side.trailing_zeros()).fold(0, |r, bit| {
        let a = (x >> bit) & 1;
        let b = (y >> bit) & 1;
        4 * r + 2 * (a ^ b) + b
    })
}

fn shape(view: &View, budget: usize) -> Option<Shape> {
    if view.pixels.len() != SIDE * SIDE || budget == 0 {
        return None;
    }
    // Match the area of the supersampled input to within half a
    // coarse cell. Among masks of this area, the highest averages
    // minimise the squared difference from the source.
    let mut total = 0.;
    for p in &view.pixels {
        if !p.w.is_finite() {
            return None;
        }
        total += f64::from(p.w.clamp(0., 1.));
    }
    for side in [64, 32, 16, 8] {
        let step = SIDE / side;
        let count = (total / (step * step) as f64).round() as usize;
        if count == 0 {
            return None;
        }
        let mut scores = vec![0_f32; side * side];
        for (y, row) in view.pixels.as_chunks::<SIDE>().0.iter().enumerate() {
            for (x, p) in row.iter().enumerate() {
                scores[(y / step) * side + x / step] += p.w.clamp(0., 1.);
            }
        }
        let mut order: Vec<_> = (0..scores.len()).collect();
        order
            .sort_unstable_by(|&a, &b| scores[b].total_cmp(&scores[a]).then_with(|| rank(a, side).cmp(&rank(b, side))));
        let mut mask = vec![false; order.len()];
        for &i in &order[..count] {
            mask[i] = true;
        }
        if let Some(strips) = partition(&mask, side, budget) {
            return Some(Shape { side, strips });
        }
    }
    None
}

pub(super) struct Silhouettes {
    variants: Vec<Vec<Shape>>,
    pub material: Handle<StandardMaterial>,
}

impl Silhouettes {
    pub fn prepare(
        budget: WoodShadowBudget,
        count: usize,
        views: &[Vec<View>],
        materials: &mut Assets<StandardMaterial>,
    ) -> Option<Self> {
        let planes = count.checked_mul(VIEWS)?;
        let limit = budget.bytes_per_wood.checked_div(planes.checked_mul(QUAD_BYTES)?)?.min(MAX_STRIPS);
        if views.is_empty()
            || views.iter().any(|row| row.len() != VIEWS)
            || planes.checked_mul(limit * 4)? > u32::MAX as usize
        {
            return None;
        }
        let variants: Vec<Vec<_>> = views
            .iter()
            .map(|row| row.iter().map(|v| shape(v, limit)).collect::<Option<Vec<_>>>())
            .collect::<Option<_>>()?;
        debug!(count, limit, "woods with opaque shadow strips");
        let material = materials.add(StandardMaterial { unlit: true, cull_mode: None, ..default() });
        Some(Self { variants, material })
    }

    pub fn mesh(
        &self,
        places: &[Transform],
        views: &[Vec<View>],
        variants: Option<&WoodsVariants>,
        ids: &[usize],
    ) -> Mesh {
        let mut positions = Vec::new();
        let mut indices = Vec::new();
        for &i in ids {
            let row = variant(i, views, variants);
            let place = &places[i];
            for (k, shape) in self.variants[row].iter().enumerate() {
                let (_, right) = axes(k);
                let view = &views[row][k];
                let unit = view.size / shape.side as f32;
                let corner = |x: usize, y: usize| {
                    let along = view.right - 0.5 * view.size + x as f32 * unit;
                    let height = view.foot + (shape.side - y) as f32 * unit;
                    place.transform_point(right * along + Vec3::Y * height).to_array()
                };
                for &Strip { x: [l, r], y: [t, b] } in &shape.strips {
                    let n = positions.len() as u32;
                    positions.extend([corner(l, b), corner(r, b), corner(r, t), corner(l, t)]);
                    indices.extend([n, n + 1, n + 2, n, n + 2, n + 3]);
                }
            }
        }
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::RENDER_WORLD)
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            .with_inserted_indices(Indices::U32(indices))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::camera::visibility::VisibilityClass;
    use bevy::ecs::system::RunSystemOnce;
    use std::any::TypeId;

    fn rectangle(left: f32) -> View {
        let mut pixels = vec![Vec4::ZERO; SIDE * SIDE];
        for row in pixels.as_chunks_mut::<SIDE>().0.iter_mut().take(SIDE / 2) {
            row[SIDE / 4..3 * SIDE / 4].fill(Vec4::ONE);
        }
        View { pixels, right: left, foot: 2., size: 4. }
    }

    #[test]
    fn contiguous_runs_keep_the_gap_and_end_at_the_image_border() {
        let mask =
            [true, false, true, true, true, false, true, true, true, false, false, false, true, false, false, false];
        let strips = partition(&mask, 4, 2).unwrap();
        assert_eq!(strips, [Strip { x: [0, 1], y: [0, 4] }, Strip { x: [2, 4], y: [0, 2] }]);
        assert!(partition(&mask, 4, 1).is_none());
    }

    #[test]
    fn strips_keep_filtered_area_within_half_a_cell_and_have_a_hard_limit() {
        let mut view = rectangle(0.);
        let a = shape(&view, 1).unwrap();
        assert_eq!(a.strips, [Strip { x: [16, 48], y: [0, 32] }]);
        for (i, p) in view.pixels.iter_mut().enumerate() {
            p.w = if (i % SIDE / 4 + i / SIDE / 4).is_multiple_of(2) { 0.75 } else { 0. };
        }
        let s = shape(&view, MAX_STRIPS).unwrap();
        assert!(s.strips.len() <= MAX_STRIPS && s.side < 64);
        let area: usize = s.strips.iter().map(|r| (r.y[1] - r.y[0]) * (r.x[1] - r.x[0])).sum();
        assert!((area as f32 - 0.375 * (s.side * s.side) as f32).abs() <= 0.5);
        let mut quadrants = [0; 4];
        for &Strip { x: [l, r], y: [t, b] } in &s.strips {
            for y in t..b {
                for x in l..r {
                    quadrants[2 * (2 * y / s.side) + 2 * x / s.side] += 1;
                }
            }
        }
        assert_eq!(quadrants, [area / 4; 4]);
        view.pixels.fill(Vec4::ZERO);
        assert!(shape(&view, MAX_STRIPS).is_none());
        view.pixels[0].w = f32::NAN;
        assert!(shape(&view, MAX_STRIPS).is_none());
    }

    #[test]
    fn depth_uses_the_original_variant_and_its_foot_and_never_enters_the_camera() {
        let mut app = App::new();
        app.add_plugins(bevy::camera::visibility::VisibilityPlugin);
        let world = app.world_mut();
        let mut meshes = Assets::<Mesh>::default();
        let mut materials = Assets::<StandardMaterial>::default();
        let views = vec![vec![rectangle(0.); VIEWS], vec![rectangle(2.); VIEWS]];
        let places = [Transform::from_xyz(10., 1., 0.).with_scale(Vec3::splat(2.))];
        let limit = WoodShadowBudget { bytes_per_wood: VIEWS * QUAD_BYTES };
        let short = WoodShadowBudget { bytes_per_wood: limit.bytes_per_wood - 1 };
        assert!(Silhouettes::prepare(short, 1, &views, &mut materials).is_none());
        let cast = Silhouettes::prepare(limit, 1, &views, &mut materials).unwrap();
        assert!(materials.get(&cast.material).unwrap().cull_mode.is_none());
        let variants = WoodsVariants(vec![1]);
        let mesh = cast.mesh(&places, &views, Some(&variants), &[0]);
        assert_eq!(mesh.count_vertices(), VIEWS * 4);
        assert_eq!(mesh.indices().unwrap().len(), VIEWS * 6);
        let p = mesh.attribute(Mesh::ATTRIBUTE_POSITION).unwrap().as_float3().unwrap();
        assert_eq!(p[0], [12., 9., 0.]);
        assert_eq!(p[2], [16., 13., 0.]);
        let root = world.spawn(Visibility::Inherited).id();
        let coverage = WoodsCoverage { replacements: vec![], shadows: true };
        stands::attach_covered(
            world.commands().entity(root),
            &mut meshes,
            Handle::default(),
            &places,
            &views,
            Some(&variants),
            None,
            &coverage,
            true,
            Some(&cast),
        );
        world.flush();
        for id in world.get::<Children>(root).unwrap().iter() {
            assert!(world.get::<VisibilityClass>(id).unwrap().0.contains(&TypeId::of::<Mesh3d>()));
        }
        world.run_system_once(cover).unwrap();
        let children = world.get::<Children>(root).unwrap();
        assert_eq!(children.len(), 2);
        for id in children.iter() {
            let hidden = world.get::<CastOnly>(id).is_some();
            let classes = world.get::<VisibilityClass>(id).unwrap();
            assert_ne!(classes.0.contains(&TypeId::of::<Mesh3d>()), hidden);
            assert_ne!(world.get::<NotShadowCaster>(id).is_some(), hidden);
        }
    }
}
