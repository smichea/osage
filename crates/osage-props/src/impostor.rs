// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Woods: trees far off drawn as crossed cards, each card a picture of the
//! real model seen from its side. A modelled tree costs hundreds of
//! thousands of triangles near and thousands far; seen from more than a
//! hundred metres it covers a few dozen pixels, and a picture of it does as
//! well. At load, each variant of the model is drawn on the processor from
//! [`VIEWS`] directions around the vertical — its own textures, its own
//! leaves, darker inside the crown — into an atlas; each place then gets
//! [`VIEWS`] cards crossing on its trunk, each showing the view from its
//! side. By default one mesh holds the whole set. [`SpatialBatches`] can
//! split it at load for independent frustum culling with one shared atlas.
//!
//! For trees that are always far from the camera (woods off the circuit):
//! the cards never turn into models, so up close they show what they are.

use bevy::{
    asset::RenderAssetUsages,
    camera::visibility::{NoCpuCulling, RenderLayers, VisibilityRange},
    gltf::{Gltf, GltfMaterial, GltfMesh, GltfNode},
    image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor},
    light::NotShadowCaster,
    mesh::{Indices, PrimitiveTopology},
    pbr::gltf::standard_material_from_gltf_material,
    prelude::*,
    render::render_resource::TextureFormat,
};

use crate::{FilteredCutout, SpatialBatches, Use, pieces};

mod bake;
mod silhouette;
mod stands;

use bake::{Surface, draw};
pub use silhouette::WoodShadowBudget;
pub(crate) use stands::cover;
pub use stands::{WoodReady, WoodsCoverage};

/// Views of each tree, evenly spread around the vertical; one card each.
pub const VIEWS: usize = 3;
/// Side of one view in the atlas, pixels.
const SIDE: usize = 256;
/// Views are drawn this many times finer, then averaged: soft edges.
const FINER: usize = 2;

/// A model standing at many places, always far from the camera, drawn as
/// crossed cards. With [`SpatialBatches`] the drawable meshes may be
/// children of this entity. Transform and hide them through the parent.
/// Set any per-mesh components on the children. An explicit layer or
/// distance range at planting keeps the original single drawable.
/// Add [`FilteredCutout`] before planting to calibrate the lower mip
/// levels per picture for the material's fixed half-opacity test,
/// including a small opacity increase for overlapping cards.
#[derive(Component, Clone)]
pub struct Woods {
    pub model: Handle<Gltf>,
    pub using: Use,
    pub places: Vec<Transform>,
}

/// Original placement indices when a caller splits a wood across draw groups.
#[derive(Component)]
pub struct WoodsVariants(pub Vec<usize>);

/// Woods whose cards are made.
#[derive(Component)]
pub(crate) struct Planted;

/// One view of a model: its picture (linear colour and coverage, `SIDE`²,
/// rows from the top), and the card that shows it: its width and the
/// offset of its centre along the view's right, its foot and height.
#[derive(Clone, Debug)]
pub struct View {
    pub pixels: Vec<Vec4>,
    pub right: f32,
    pub foot: f32,
    pub size: f32,
}

/// The direction a view looks from, and its right, for view `k`.
pub fn axes(k: usize) -> (Vec3, Vec3) {
    let angle = k as f32 * std::f32::consts::PI / VIEWS as f32;
    let from = Vec3::new(angle.sin(), 0.0, angle.cos());
    let right = Vec3::new(angle.cos(), 0.0, -angle.sin());
    (from, right)
}

/// The same mask test applies to all materials in a set. Pack each
/// variant's views together in one row and share the resulting image.
fn atlas(views: &[Vec<View>], filtered: bool) -> Option<Image> {
    let tiles: Vec<_> = views.iter().flatten().map(|view| view.pixels.as_slice()).collect();
    let size = UVec2::splat(SIDE as u32);
    let mut image = crate::cutout_atlas(&tiles, size, VIEWS, 0.5)?;
    image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
        address_mode_u: ImageAddressMode::ClampToEdge,
        address_mode_v: ImageAddressMode::ClampToEdge,
        mag_filter: ImageFilterMode::Linear,
        min_filter: ImageFilterMode::Linear,
        mipmap_filter: ImageFilterMode::Linear,
        anisotropy_clamp: 4,
        ..default()
    });
    if filtered && !FilteredCutout.apply_overlapping(&mut image, size) {
        return None;
    }
    Some(image)
}

fn variant(i: usize, views: &[Vec<View>], variants: Option<&WoodsVariants>) -> usize {
    variants.and_then(|v| v.0.get(i).copied()).unwrap_or(i) % views.len()
}

/// A card per view through the trunk, with normals leaning up and out on
/// both sides. A group selects original indices, including for variants.
fn cards(places: &[Transform], views: &[Vec<View>], variants: Option<&WoodsVariants>, group: Option<&[usize]>) -> Mesh {
    let count = group.map_or(places.len(), <[usize]>::len);
    let vertices = count * VIEWS * 8;
    let mut positions = Vec::with_capacity(vertices);
    let mut normals = Vec::with_capacity(vertices);
    let mut uvs = Vec::with_capacity(vertices);
    let mut indices = if group.is_some() && vertices <= u16::MAX as usize {
        Indices::U16(Vec::with_capacity(count * VIEWS * 12))
    } else {
        Indices::U32(Vec::with_capacity(count * VIEWS * 12))
    };
    let rows = views.len() as f32;
    for j in 0..count {
        let i = group.map_or(j, |g| g[j]);
        let place = &places[i];
        let row = variant(i, views, variants);
        for (k, view) in views[row].iter().enumerate() {
            let (from, right) = axes(k);
            let half = view.size / 2.0;
            let corner =
                |side: f32, up: f32| right * (view.right + side * half) + Vec3::Y * (view.foot + up * view.size);
            let (u0, u1) = (k as f32 / VIEWS as f32, (k + 1) as f32 / VIEWS as f32);
            let (v0, v1) = (row as f32 / rows, (row + 1) as f32 / rows);
            for facing in [1.0f32, -1.0] {
                let first = positions.len() as u32;
                for (side, up, u, v) in
                    [(-1.0, 0.0, u0, v1), (1.0, 0.0, u1, v1), (1.0, 1.0, u1, v0), (-1.0, 1.0, u0, v0)]
                {
                    let local = corner(side, up);
                    let out = (right * side * 0.6 + from * facing * 0.5 + Vec3::Y * (0.4 + 0.5 * up)).normalize();
                    positions.push(place.transform_point(local).to_array());
                    normals.push((place.rotation * out).to_array());
                    // Seen from behind, the picture is mirrored, as it would be.
                    uvs.push([u, v]);
                }
                // Counter-clockwise seen from the side it faces.
                indices.extend(if facing > 0.0 {
                    [first, first + 1, first + 2, first, first + 2, first + 3]
                } else {
                    [first, first + 2, first + 1, first, first + 3, first + 2]
                });
            }
        }
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, uvs)
        .with_inserted_indices(indices)
}

type WoodRequest<'a> = (
    Entity,
    &'a Woods,
    Option<&'a WoodsVariants>,
    Option<&'a SpatialBatches>,
    Has<RenderLayers>,
    Has<VisibilityRange>,
    Has<FilteredCutout>,
    Has<NoCpuCulling>,
    Option<&'a WoodsCoverage>,
);

#[allow(clippy::too_many_arguments)]
pub(crate) fn plant(
    mut commands: Commands,
    woods: Query<WoodRequest, Without<Planted>>,
    server: Res<AssetServer>,
    gltfs: Res<Assets<Gltf>>,
    nodes: Res<Assets<GltfNode>>,
    gltf_meshes: Res<Assets<GltfMesh>>,
    gltf_materials: Res<Assets<GltfMaterial>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut waiting: ResMut<crate::Waiting>,
    shadow_budget: Option<Res<WoodShadowBudget>>,
) {
    for (entity, wood, place_variants, budget, layered, ranged, filtered, unculled, coverage) in &woods {
        if crate::lost(&server, &wood.model) {
            commands.entity(entity).insert(Planted);
            continue;
        }
        if !server.is_loaded_with_dependencies(&wood.model) {
            waiting.0 += 1;
            continue;
        }
        let Some(variants) = gltfs.get(&wood.model).and_then(|gltf| pieces(gltf, &nodes, &gltf_meshes, wood.using))
        else {
            continue;
        };
        let views: Vec<Vec<View>> = variants
            .iter()
            .map(|variant| {
                let mut surfaces = Vec::with_capacity(variant.len());
                for piece in variant {
                    let Some(mesh) = meshes.get(&piece.mesh) else { continue };
                    let source =
                        piece.material.as_ref().and_then(|m| gltf_materials.get(m)).cloned().unwrap_or_default();
                    let standard = standard_material_from_gltf_material(&source);
                    let texture = standard.base_color_texture.as_ref().and_then(|h| images.get(h)).and_then(|image| {
                        let readable = matches!(
                            image.texture_descriptor.format,
                            TextureFormat::Rgba8UnormSrgb | TextureFormat::Rgba8Unorm
                        );
                        let (w, h) = (image.width() as usize, image.height() as usize);
                        if !readable || w == 0 || h == 0 {
                            return None;
                        }
                        let len = w.checked_mul(h)?.checked_mul(4)?;
                        Some((image.data.as_ref()?.get(..len)?, w, h))
                    });
                    // An opaque material ignores both texture and vertex alpha.
                    let cut = match standard.alpha_mode {
                        AlphaMode::Mask(cut) => cut,
                        AlphaMode::Opaque => 0.0,
                        _ => 0.5,
                    };
                    let factor = Vec4::from(standard.base_color.to_linear().to_f32_array());
                    if let Some(surface) = Surface::new(mesh, piece.place, factor, texture, cut) {
                        surfaces.push(surface);
                    }
                }
                (0..VIEWS).map(|k| draw(&surfaces, k)).collect()
            })
            .collect();
        let Some(atlas) = atlas(&views, filtered) else {
            warn!("no usable views for {:?}", server.get_path(&wood.model));
            commands.entity(entity).insert(Planted);
            continue;
        };
        let atlas = images.add(atlas);
        let material = materials.add(StandardMaterial {
            base_color_texture: Some(atlas),
            alpha_mode: AlphaMode::Mask(0.5),
            perceptual_roughness: 0.95,
            reflectance: 0.2,
            ..default()
        });
        debug!("woods of {:?}: {} trees as cards", server.get_path(&wood.model), wood.places.len());
        // Layers and per-mesh ranges are not inherited from a parent.
        let batches = budget.copied().filter(|_| !layered && !ranged);
        let root = commands.entity(entity);
        match coverage {
            Some(coverage) => {
                let supported = !layered && !ranged && !unculled;
                let silhouettes =
                    shadow_budget.as_deref().filter(|_| supported && coverage.shadows).and_then(|limit| {
                        silhouette::Silhouettes::prepare(*limit, wood.places.len(), &views, &mut materials)
                    });
                stands::attach_covered(
                    root,
                    &mut meshes,
                    material,
                    &wood.places,
                    &views,
                    place_variants,
                    batches,
                    coverage,
                    supported,
                    silhouettes.as_ref(),
                );
            }
            None => attach(root, &mut meshes, material, &wood.places, &views, place_variants, batches),
        }
    }
}

fn attach(
    mut root: EntityCommands,
    meshes: &mut Assets<Mesh>,
    material: Handle<StandardMaterial>,
    places: &[Transform],
    views: &[Vec<View>],
    variants: Option<&WoodsVariants>,
    batches: Option<SpatialBatches>,
) {
    let mut drawable = |group: Option<&[usize]>| {
        let mesh = meshes.add(cards(places, views, variants, group));
        (Mesh3d(mesh), MeshMaterial3d(material.clone()), NotShadowCaster)
    };
    root.insert(Planted).insert_if_new((Transform::IDENTITY, Visibility::Inherited));
    if let Some(budget) = batches.filter(|b| b.limit(places.len()) > 1) {
        let anchors: Vec<_> = places.iter().map(|p| p.translation).collect();
        let groups = budget.groups(&anchors);
        if groups.len() > 1 {
            root.with_children(|parent| {
                for group in groups {
                    parent.spawn(drawable(Some(&group)));
                }
            });
            return;
        }
    }
    root.insert(drawable(None));
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::mesh::VertexAttributeValues;

    /// A cone of `count` small square leaves around the vertical, green.
    fn tree_view(count: usize, k: usize) -> View {
        let mut positions = Vec::new();
        for n in 0..count {
            let t = n as f32 / count as f32;
            let (angle, height) = (t * 97.0, 1.0 + 4.0 * t);
            let radius = 1.5 * (1.0 - t);
            let at = Vec3::new(angle.cos() * radius, height, angle.sin() * radius);
            let (a, b, c, d) = (at, at + Vec3::X * 0.3, at + Vec3::new(0.3, 0.3, 0.0), at + Vec3::Y * 0.3);
            positions.extend([a, b, c, a, c, d].map(|v| v.to_array()));
        }
        // The trunk.
        positions.extend([[-0.1, 0., 0.], [0.1, 0., 0.], [0., 1.2, 0.]]);
        let mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions);
        let green = Vec4::new(0.1, 0.3, 0.05, 1.0);
        draw(&[Surface::new(&mesh, Transform::IDENTITY, green, None, 0.5).unwrap()], k)
    }

    fn patch() -> Mesh {
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vec![[1., 1., 0.], [0., 0., 0.], [0., 1., 0.]])
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, vec![[0.75, 0.25]; 3])
            .with_inserted_indices(Indices::U16(vec![2, 0, 1]))
    }

    #[test]
    fn a_card_interpolates_indexed_vertex_tint_in_linear_light() {
        let mesh = patch()
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, vec![[0., 1., 0., 1.], [0., 0., 1., 1.], [1., 0., 0., 1.]]);
        let factor = Vec4::new(0.25, 1.0, 0.5, 1.0);
        let layer =
            Surface::new(&mesh, Transform::IDENTITY, factor, Some((&[0, 0, 0, 255, 255, 128, 255, 255], 2, 1)), 0.0)
                .unwrap();
        let view = draw(&[layer], 0);
        // The four samples of an interior pixel average to its centre.
        let (x, y) = (63, 31);
        let u = (x as f32 + 0.5) / SIDE as f32;
        let v = (y as f32 + 0.5) / SIDE as f32;
        let green = Color::srgb_u8(0, 128, 0).to_linear().green;
        let expected = Vec4::new(0.25 * (1.0 - u - v), green * u, 0.5 * v, 1.0);
        assert!(view.pixels[y * SIDE + x].abs_diff_eq(expected, 1e-6));
    }

    #[test]
    fn vertex_alpha_joins_the_mask_before_writing_depth() {
        let back = patch();
        let front = patch()
            .with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, vec![[0., 1., 0., 1.], [0., 1., 0., 0.], [0., 1., 0., 0.]]);
        let place = Transform::from_translation(Vec3::Z);
        let layers = [
            Surface::new(&front, place, Vec4::new(1.0, 1.0, 1.0, 0.5), Some((&[255, 255, 255, 128], 1, 1)), 0.2)
                .unwrap(),
            Surface::new(&back, Transform::IDENTITY, Vec4::new(1., 0., 0., 1.), None, 0.0).unwrap(),
        ];
        let view = draw(&layers, 0);
        // At x = 0.65 the product fails even though each pair would pass.
        assert!(view.pixels[166].abs_diff_eq(Vec4::new(0.55, 0., 0., 1.), 1e-6));
        assert_eq!(view.pixels[224], Vec4::new(0., 1., 0., 1.));
        let opaque = draw(&[Surface::new(&front, place, Vec4::ONE, None, 0.0).unwrap()], 0);
        assert_eq!(opaque.pixels[0], Vec4::new(0., 1., 0., 1.));
    }

    #[test]
    fn absent_and_white_vertex_tints_match() {
        let plain = patch();
        let white = patch().with_inserted_attribute(Mesh::ATTRIBUTE_COLOR, vec![[1.0; 4]; 3]);
        let view = |mesh: &Mesh| draw(&[Surface::new(mesh, Transform::IDENTITY, Vec4::ONE, None, 0.0).unwrap()], 0);
        assert_eq!(view(&plain).pixels, view(&white).pixels);
    }

    #[test]
    fn a_view_is_fitted_to_the_tree_and_covers_it() {
        let view = tree_view(400, 0);
        assert!((view.foot - 0.0).abs() < 1e-3, "foot at the ground: {}", view.foot);
        assert!((view.size - 5.3).abs() < 0.05, "fitted to its height: {}", view.size);
        let covered = view.pixels.iter().filter(|p| p.w >= 0.5).count() as f32 / view.pixels.len() as f32;
        assert!((0.08..0.6).contains(&covered), "a crown, not a square nor nothing: {covered}");
        // The bottom row holds the trunk only, where the axis falls: the
        // picture is centred on the tree's box, not on its trunk.
        let axis = (SIDE as f32 / 2.0 - view.right * SIDE as f32 / view.size) as usize;
        let bottom: Vec<usize> = (0..SIDE).filter(|x| view.pixels[(SIDE - 1) * SIDE + x].w > 0.5).collect();
        assert!(!bottom.is_empty() && bottom.iter().all(|x| x.abs_diff(axis) < 8), "{bottom:?} around {axis}");
    }

    #[test]
    fn the_atlas_keeps_its_coverage_as_it_shrinks() {
        let views: Vec<Vec<View>> = vec![(0..VIEWS).map(|k| tree_view(400, k)).collect()];
        let image = atlas(&views, false).unwrap();
        let data = image.data.as_ref().unwrap();
        let (w, h) = (VIEWS * SIDE, SIDE);
        let top = data[..w * h * 4].chunks(4).filter(|p| p[3] >= 128).count() as f32 / (w * h) as f32;
        // The level of a quarter of the size.
        let offset = (w * h + (w / 2) * (h / 2)) * 4;
        let quarter = &data[offset..offset + (w / 4) * (h / 4) * 4];
        let small = quarter.chunks(4).filter(|p| p[3] >= 128).count() as f32 / ((w / 4) * (h / 4)) as f32;
        assert!((small - top).abs() < 0.04, "coverage {top} at the top, {small} at a quarter");
        assert!(image.texture_descriptor.mip_level_count > 8);
    }

    #[test]
    fn cards_cross_on_the_trunk_at_each_place() {
        let views: Vec<Vec<View>> = vec![(0..VIEWS).map(|k| tree_view(100, k)).collect()];
        let places =
            [Transform::from_xyz(10.0, 2.0, -5.0), Transform::from_xyz(-3.0, 0.0, 7.0).with_scale(Vec3::splat(2.0))];
        let mesh = cards(&places, &views, None, None);
        let Some(VertexAttributeValues::Float32x3(p)) = mesh.attribute(Mesh::ATTRIBUTE_POSITION) else { panic!() };
        assert_eq!(p.len(), places.len() * VIEWS * 2 * 4, "two sides of a card per view");
        assert_eq!(mesh.indices().unwrap().len(), places.len() * VIEWS * 2 * 6);
        // Every card of the first place stands on its foot and reaches the tree's top.
        let first = &p[..VIEWS * 8];
        let (low, high) = first.iter().fold((f32::MAX, f32::MIN), |(l, h), v| (l.min(v[1]), h.max(v[1])));
        assert!((low - 2.0).abs() < 1e-3 && (high - (2.0 + views[0][0].size)).abs() < 1e-3);
        // The second, twice as big.
        let second = &p[VIEWS * 8..];
        let high = second.iter().map(|v| v[1]).fold(f32::MIN, f32::max);
        assert!((high - 2.0 * views[0][0].size).abs() < 1e-3);
    }

    fn card_rows() -> Vec<Vec<View>> {
        (0..3)
            .map(|row| {
                (0..VIEWS)
                    .map(|k| View {
                        pixels: Vec::new(),
                        right: k as f32 * 0.1,
                        foot: row as f32 * 0.2,
                        size: 2.0 + row as f32,
                    })
                    .collect()
            })
            .collect()
    }

    #[test]
    fn grouping_preserves_original_variants_vertices_and_winding() {
        let views = card_rows();
        let places = [0., 400., 2., 401., 399., 1.].map(|x| {
            Transform::from_xyz(x, 2., -1.)
                .with_rotation(Quat::from_rotation_y(0.7))
                .with_scale(Vec3::new(0.8, 1.6, 1.3))
        });
        let groups = SpatialBatches { target_size: 1, max_groups: 2 }.groups(&places.map(|p| p.translation));
        assert_eq!(groups, [vec![0, 2, 5], vec![1, 3, 4]]);
        // A shorter explicit mapping also exercises the original-index fallback.
        let remap = WoodsVariants(vec![42, 17, 1, 8]);
        for variants in [None, Some(&remap)] {
            let all = cards(&places, &views, variants, None);
            assert!(matches!(all.indices(), Some(Indices::U32(_))));
            let original: Vec<_> = all.indices().unwrap().iter().collect();
            for group in &groups {
                let part = cards(&places, &views, variants, Some(group));
                assert!(matches!(part.indices(), Some(Indices::U16(_))));
                for attr in [Mesh::ATTRIBUTE_POSITION, Mesh::ATTRIBUTE_NORMAL, Mesh::ATTRIBUTE_UV_0] {
                    let before = all.attribute(attr).unwrap().get_bytes();
                    let after = part.attribute(attr).unwrap().get_bytes();
                    let stride = before.len() / places.len();
                    assert_eq!(after.len(), stride * group.len());
                    for (&id, bytes) in group.iter().zip(after.chunks_exact(stride)) {
                        assert_eq!(bytes, &before[id * stride..(id + 1) * stride]);
                    }
                }
                let remapped = part.indices().unwrap().iter().map(|i| {
                    let vertices = VIEWS * 8;
                    group[i / vertices] * vertices + i % vertices
                });
                let per_place = VIEWS * 12;
                let expected = group.iter().flat_map(|&i| original[i * per_place..(i + 1) * per_place].iter().copied());
                assert!(remapped.eq(expected));
            }
        }
    }

    #[test]
    fn one_large_group_can_still_require_wide_indices() {
        let n = u16::MAX as usize / (VIEWS * 8);
        let places = vec![Transform::IDENTITY; n + 1];
        let ids: Vec<_> = (0..places.len()).collect();
        let views = card_rows();
        let packed = cards(&places, &views, None, Some(&ids[..n]));
        assert!(matches!(packed.indices(), Some(Indices::U16(_))));
        let wide = cards(&places, &views, None, Some(&ids));
        assert!(matches!(wide.indices(), Some(Indices::U32(_))));
        assert_eq!(wide.indices().unwrap().iter().max(), Some(wide.count_vertices() - 1));
    }

    #[test]
    fn one_parent_controls_the_shared_material_and_lifetime_of_all_groups() {
        let mut world = World::new();
        let mut meshes = Assets::default();
        let places = [Vec3::ZERO, Vec3::X, Vec3::Z * 100.].map(Transform::from_translation);
        let views = card_rows();
        let material = Handle::default();
        let budget = SpatialBatches { target_size: 1, max_groups: 2 };
        let transform = Transform::from_xyz(8., 7., 6.);
        for batches in [None, Some(budget)] {
            let root = world.spawn((transform, Visibility::Hidden)).id();
            attach(world.commands().entity(root), &mut meshes, material.clone(), &places, &views, None, batches);
            world.flush();
            assert!(world.get::<Planted>(root).is_some());
            assert_eq!(world.get::<Transform>(root), Some(&transform));
            assert_eq!(world.get::<Visibility>(root), Some(&Visibility::Hidden));
            let drawables = match batches {
                None => {
                    assert!(world.get::<Children>(root).is_none());
                    vec![root]
                }
                Some(_) => {
                    assert!(world.get::<Mesh3d>(root).is_none());
                    let children = world.get::<Children>(root).unwrap();
                    assert_eq!(children.len(), 2);
                    children.iter().collect()
                }
            };
            for &e in &drawables {
                assert!(world.get::<NotShadowCaster>(e).is_some());
                assert!(world.get::<Mesh3d>(e).is_some());
                assert_eq!(world.get::<MeshMaterial3d<StandardMaterial>>(e).unwrap().id(), material.id());
            }
            world.despawn(root);
            assert!(drawables.iter().all(|&e| world.get_entity(e).is_err()));
        }
    }
}
