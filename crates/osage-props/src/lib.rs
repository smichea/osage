// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Props: models of the asset manifest (glTF), each placed many times. A
//! [`Scatter`] is one model and the places it stands; once the model has
//! loaded, every place gets the model's meshes, each with its material
//! converted once and shared by all, so that Bevy draws each mesh of the set
//! in one batch. A scatter can be seen only up to a distance, fading out
//! before it, and can cast shadows or not: grass a hundred metres off costs
//! nothing, a tyre wall casts its shadow.
//!
//! A [`Carpet`] lays a model around the camera instead, cell by cell, and
//! moves with it: grass as seen up close. [`Woods`] draw a model always
//! seen from afar as crossed cards, pictures of it: forests.
//!
//! The app loads models through its asset server, whose root must be the
//! manifest's content (`osage_content::root`); [`poly_haven`] names a Poly
//! Haven model there.

use std::collections::HashMap;

pub mod carpet;
mod coverage;
mod cutout;
pub mod impostor;
mod leaf;
pub mod lod;
mod spatial;

pub use carpet::Carpet;
pub use coverage::FilteredCutout;
pub use cutout::cutout_atlas;
pub use impostor::{Woods, WoodsVariants};
pub use leaf::{Leaf, LeafLighting, LeafMaterial, LeafPlugin, LeafShading};
pub use spatial::SpatialBatches;

use bevy::{
    asset::UntypedAssetId,
    camera::visibility::VisibilityRange,
    gltf::{Gltf, GltfMaterial, GltfMesh, GltfNode},
    light::{NotShadowCaster, TransmittedShadowReceiver},
    pbr::gltf::standard_material_from_gltf_material,
    prelude::*,
};

pub struct PropsPlugin;

impl Plugin for PropsPlugin {
    fn build(&self, app: &mut App) {
        app.init_resource::<Converted>()
            .init_resource::<Waiting>()
            .add_systems(Update, (scatter, carpet::lay, impostor::plant, prewarm).chain())
            .add_systems(PostUpdate, carpet::follow.before(bevy::transform::TransformSystems::Propagate));
    }
}

/// Poly Haven model `id` of the asset manifest, at 1k textures.
pub fn poly_haven(server: &AssetServer, id: &str) -> Handle<Gltf> {
    server.load(format!("polyhaven/{id}/{id}_1k.gltf"))
}

/// How a model is used at each place.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub enum Use {
    /// The whole model.
    #[default]
    Whole,
    /// One of its variants: libraries such as Poly Haven lay several plants
    /// or rocks side by side in one model, each a top-level node. Place `i`
    /// takes variant `i` modulo their number, brought to the origin.
    Variants,
}

/// One model, standing at many places.
#[derive(Component, Clone)]
pub struct Scatter {
    pub model: Handle<Gltf>,
    pub places: Vec<Transform>,
    pub using: Use,
    /// Seen up to this distance, metres, fading out over its last tenth;
    /// `None`: at any distance.
    pub within: Option<f32>,
    pub shadows: bool,
    /// Coarser meshes further off ([`lod`]): the whole mesh near, a
    /// simplified one further, a coarse one beyond (foliage thinned, solid
    /// things clustered). For dense models seen far away: trees, bushes, rocks.
    /// Add [`KeepGeometry`] to preserve selected parts at every distance.
    pub lods: bool,
    /// A plain colour instead of the model's colour texture: for tiny
    /// things (tufts of grass) whose texture, an atlas on black, would
    /// darken as it shrinks.
    pub tint: Option<Color>,
    /// Drawn opaque whatever the model says: libraries mark leaves made of
    /// real geometry as blended, with textures that have no alpha; blended,
    /// they would be drawn without depth and overlap out of order.
    pub opaque: bool,
    /// Lit as the ground it grows from ([`Carpet::lit_as_ground`]): grass.
    pub lit_as_ground: bool,
}

/// Optional companion to [`Scatter`]. Keep the full geometry of primitives
/// using these zero-based material indices in the original glTF. For example,
/// `KeepGeometry(vec![0, 1])` can preserve a trunk and its branches while
/// foliage on slot 2 still thins. The final distance fade applies to all.
/// Missing indices are ignored. Independent of [`Leaf`] and material overrides.
#[derive(Component, Clone, Debug, Default)]
pub struct KeepGeometry(pub Vec<usize>);

/// The model's material as a standard material, its colour texture
/// replaced by `tint` if there is one, opaque if asked.
pub(crate) fn finish(source: &GltfMaterial, tint: Option<Color>, opaque: bool) -> StandardMaterial {
    let mut material = standard_material_from_gltf_material(source);
    if let Some(tint) = tint {
        material.base_color = tint;
        material.base_color_texture = None;
    }
    if opaque {
        material.alpha_mode = AlphaMode::Opaque;
        material.base_color = material.base_color.with_alpha(1.0);
    }
    material
}

/// Scatters whose model is still loading. A benchmark waits for none before
/// it starts, so that it draws the same frames at every run.
#[derive(Resource, Default, Debug)]
pub struct Waiting(pub usize);

/// Which level of detail a placed mesh is: `index` of `of` (0 the whole
/// mesh). A world may treat the levels differently — trace its light
/// against one of them only, for example.
#[derive(Component, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Level {
    pub index: u8,
    pub of: u8,
}

/// A scatter whose places have been given the model.
#[derive(Component)]
struct Scattered;

/// Frames a prewarming copy is drawn for.
const PREWARM: u32 = 90;

/// A copy of one mesh of a scatter, with its material and its kind of
/// visibility range, drawn just in front of the camera and far too small to
/// see for the first frames: the pipeline it needs is made at the start,
/// not when the first of its kind comes into range. Pipelines differ by
/// mesh layout, material and whether a range fades; a benchmark, which
/// makes each the frame it first needs it, stalled 0.75 s at the first
/// level of detail that came into range mid-lap (2026-11-11).
#[derive(Component)]
struct Prewarm(u32);

fn prewarm(
    mut commands: Commands,
    cameras: Query<&GlobalTransform, With<Camera3d>>,
    mut warming: Query<(Entity, &mut Prewarm, &mut Transform)>,
) {
    let Some(eye) = cameras.iter().next() else { return };
    let ahead = eye.translation() + eye.forward() * 2.0;
    for (entity, mut left, mut place) in &mut warming {
        if left.0 == 0 {
            commands.entity(entity).despawn();
            continue;
        }
        left.0 -= 1;
        place.translation = ahead;
    }
}

/// Materials shared by scatters of a model, and the coarser meshes made once per mesh.
#[derive(Resource, Default)]
struct Converted {
    standard: HashMap<AssetId<GltfMaterial>, Handle<StandardMaterial>>,
    leaves: HashMap<(AssetId<GltfMaterial>, Leaf, bool), Handle<LeafMaterial>>,
    levels: HashMap<AssetId<Mesh>, Levels>,
}

impl Converted {
    /// Select on the source material, before forced opacity hides its alpha mode.
    /// An explicit slot replaces the alpha test and never falls back to another slot.
    fn leaf(
        &mut self,
        scatter: &Scatter,
        leaf: Leaf,
        slots: &[Handle<GltfMaterial>],
        handle: &Handle<GltfMaterial>,
        sources: &Assets<GltfMaterial>,
        leaves: Option<&mut Assets<LeafMaterial>>,
    ) -> Option<Handle<LeafMaterial>> {
        if scatter.lit_as_ground {
            return None;
        }
        let leaves = leaves?;
        let source = sources.get(handle)?;
        let selected = match leaf.slot() {
            Some(index) => slots.get(index) == Some(handle),
            None => source.double_sided && matches!(source.alpha_mode, AlphaMode::Blend | AlphaMode::Mask(_)),
        };
        if !selected {
            return None;
        }
        let key = (handle.id(), leaf, scatter.opaque);
        if scatter.tint.is_none()
            && let Some(material) = self.leaves.get(&key)
        {
            return Some(material.clone());
        }
        // A shared standard material may already have lost its detail textures to the frame budget.
        let base = finish(source, scatter.tint, scatter.opaque);
        if !Leaf::supports(&base) {
            return None;
        }
        let material = leaves.add(leaf.material(base));
        if scatter.tint.is_none() {
            self.leaves.insert(key, material.clone());
        }
        Some(material)
    }

    /// Only automatic reductions are shared by mesh ID. The same source
    /// mesh can also appear on a protected material, even in this scatter.
    fn draw_levels(
        &mut self,
        scatter: &Scatter,
        piece: &Piece,
        slots: &[Handle<GltfMaterial>],
        keep: Option<&KeepGeometry>,
        models: &mut Assets<Mesh>,
    ) -> Vec<(Handle<Mesh>, Option<VisibilityRange>)> {
        let upright =
            models.get(&piece.mesh).filter(|_| scatter.lit_as_ground).map(|m| carpet::facing_up(m, piece.place));
        let mesh = upright.map_or_else(|| piece.mesh.clone(), |m| models.add(m));
        let Some(far) = scatter.within else { return vec![(mesh, None)] };
        let fade = |from: f32, to: f32| {
            Some(VisibilityRange { start_margin: from * 0.9..from, end_margin: to * 0.9..to, use_aabb: false })
        };
        let protected = keep
            .zip(piece.material.as_ref())
            .is_some_and(|(keep, material)| keep.0.iter().any(|&i| slots.get(i) == Some(material)));
        if !scatter.lods || protected {
            return vec![(mesh, fade(0.0, far))];
        }
        let levels = self
            .levels
            .entry(mesh.id())
            .or_insert_with(|| {
                let Some(source) = models.get(&mesh) else {
                    return Levels { meshes: [None, None], ends: LEVEL_ENDS };
                };
                let (made, ends) = if let Some(thinned) = lod::foliage_levels(source) {
                    (thinned, THINNED_ENDS)
                } else {
                    let size = lod::extent(source);
                    (COARSER.map(|share| lod::simplify(source, size * share)), LEVEL_ENDS)
                };
                let triangles = |mesh: Option<&Mesh>| mesh.and_then(Mesh::indices).map_or(0, |i| i.len() / 3);
                debug!(
                    "levels of detail of {:?}: {} {} {} triangles{}",
                    scatter.model.path(),
                    triangles(Some(source)),
                    triangles(made[0].as_ref()),
                    triangles(made[1].as_ref()),
                    if ends == THINNED_ENDS { ", thinned" } else { "" }
                );
                let [first, second] = made;
                Levels { meshes: [first.map(|m| models.add(m)), second.map(|m| models.add(m))], ends }
            })
            .clone();
        let [near, middle] = levels.ends.map(|share| share * far);
        let [first, second] = levels.resolve(&mesh);
        vec![(mesh, fade(0.0, near)), (first, fade(near, middle)), (second, fade(middle, far))]
    }
}

enum ScatterMaterial {
    Standard(Handle<StandardMaterial>),
    Leaf(Handle<LeafMaterial>),
}

impl ScatterMaterial {
    fn id(&self) -> UntypedAssetId {
        match self {
            Self::Standard(material) => material.id().untyped(),
            Self::Leaf(material) => material.id().untyped(),
        }
    }

    fn put(&self, entity: &mut EntityCommands) {
        match self {
            Self::Standard(material) => entity.insert(MeshMaterial3d(material.clone())),
            Self::Leaf(material) => entity.insert((MeshMaterial3d(material.clone()), TransmittedShadowReceiver)),
        };
    }
}

/// The two coarser meshes of a mesh, and where its first two levels end.
#[derive(Clone)]
struct Levels {
    meshes: [Option<Handle<Mesh>>; 2],
    ends: [f32; 2],
}

impl Levels {
    fn resolve(self, full: &Handle<Mesh>) -> [Handle<Mesh>; 2] {
        let [first, second] = self.meshes;
        let first = first.unwrap_or_else(|| full.clone());
        let second = second.unwrap_or_else(|| first.clone());
        [first, second]
    }
}

/// Solid things, by clustering: how much of the mesh's size each coarser
/// level merges, and where each level ends, as a share of the distance a
/// scatter is seen at.
const COARSER: [f32; 2] = [0.025, 0.06];
const LEVEL_ENDS: [f32; 2] = [0.15, 0.45];
/// Aggregates (needles, leaves), by thinning: the share of pieces each
/// coarser level keeps, and where each level ends. A needle is thinner than
/// a pixel a few metres off, so the full mesh is needed only close by.
const KEPT: [f32; 2] = [0.15, 0.03];
const THINNED_ENDS: [f32; 2] = [0.04, 0.15];

/// A mesh with its material, where the model puts it.
pub(crate) type Look = (Handle<Mesh>, Handle<StandardMaterial>, Transform);

/// Prepared once per primitive, shared by prewarming and every placement.
struct ScatterLook {
    levels: Vec<(Handle<Mesh>, Option<VisibilityRange>)>,
    material: ScatterMaterial,
    place: Transform,
}

/// A mesh of a model where the model puts it.
struct Piece {
    mesh: Handle<Mesh>,
    material: Option<Handle<GltfMaterial>>,
    place: Transform,
}

/// A node of a model: its place among its parent's, its children, its mesh.
struct Node<M> {
    place: Transform,
    children: Vec<usize>,
    mesh: Option<M>,
}

/// Every mesh of a model with the place it has in the model, by variant:
/// each node's place composed with those of the nodes above it. With
/// `apart`, each top-level node is a variant of its own, brought to the
/// origin (its offset dropped, its turn and scale kept); otherwise the
/// whole model is one.
fn flatten<M: Clone>(nodes: &[Node<M>], apart: bool) -> Vec<Vec<(M, Transform)>> {
    let mut child = vec![false; nodes.len()];
    for node in nodes {
        for &c in &node.children {
            if let Some(slot) = child.get_mut(c) {
                *slot = true;
            }
        }
    }
    // A cycle is not a model: never visit a node twice.
    let mut seen = vec![false; nodes.len()];
    let mut variants = Vec::new();
    for root in (0..nodes.len()).filter(|&i| !child[i]) {
        let mut meshes = Vec::new();
        let mut stack = vec![(root, Transform::IDENTITY)];
        while let Some((i, above)) = stack.pop() {
            if std::mem::replace(&mut seen[i], true) {
                continue;
            }
            let node = &nodes[i];
            let mut place = above * node.place;
            if apart && i == root {
                place.translation = Vec3::ZERO;
            }
            if let Some(mesh) = &node.mesh {
                meshes.push((mesh.clone(), place));
            }
            stack.extend(node.children.iter().filter(|&&c| c < nodes.len()).map(|&c| (c, place)));
        }
        if !meshes.is_empty() {
            variants.push(meshes);
        }
    }
    if !apart && !variants.is_empty() {
        variants = vec![variants.concat()];
    }
    variants
}

/// Gives a mesh without texture coordinates coordinates wrapped round its
/// vertical axis, a texel as tall as wide: a trunk's bark goes round it.
fn wrap_uvs(mesh: &mut Mesh) {
    if mesh.contains_attribute(Mesh::ATTRIBUTE_UV_0) {
        return;
    }
    let Some(positions) = mesh.attribute(Mesh::ATTRIBUTE_POSITION).and_then(|a| a.as_float3()) else { return };
    if positions.is_empty() {
        return;
    }
    let n = positions.len() as f32;
    let (cx, cz) = positions.iter().fold((0.0, 0.0), |(x, z), p| (x + p[0] / n, z + p[2] / n));
    let radius = positions.iter().map(|p| (p[0] - cx).hypot(p[2] - cz)).sum::<f32>() / n;
    let round = (std::f32::consts::TAU * radius).max(1e-3);
    let uvs: Vec<[f32; 2]> =
        positions.iter().map(|p| [(p[2] - cz).atan2(p[0] - cx) / std::f32::consts::TAU + 0.5, -p[1] / round]).collect();
    mesh.insert_attribute(Mesh::ATTRIBUTE_UV_0, uvs);
}

fn pieces(gltf: &Gltf, nodes: &Assets<GltfNode>, meshes: &Assets<GltfMesh>, using: Use) -> Option<Vec<Vec<Piece>>> {
    let index: HashMap<AssetId<GltfNode>, usize> = gltf.nodes.iter().enumerate().map(|(i, h)| (h.id(), i)).collect();
    let mut tree = Vec::with_capacity(gltf.nodes.len());
    for handle in &gltf.nodes {
        let node = nodes.get(handle)?;
        tree.push(Node {
            place: node.transform,
            children: node.children.iter().filter_map(|c| index.get(&c.id()).copied()).collect(),
            mesh: node.mesh.clone(),
        });
    }
    let mut variants = Vec::new();
    for variant in flatten(&tree, using == Use::Variants) {
        let mut pieces = Vec::new();
        for (mesh, place) in variant {
            for primitive in &meshes.get(&mesh)?.primitives {
                pieces.push(Piece { mesh: primitive.mesh.clone(), material: primitive.material.clone(), place });
            }
        }
        variants.push(pieces);
    }
    Some(variants)
}

type ScatterRequest<'a> = (Entity, &'a Scatter, Option<&'a Leaf>, Option<&'a KeepGeometry>);

#[allow(clippy::too_many_arguments)]
fn scatter(
    mut commands: Commands,
    scatters: Query<ScatterRequest<'_>, Without<Scattered>>,
    gltfs: Res<Assets<Gltf>>,
    nodes: Res<Assets<GltfNode>>,
    meshes: Res<Assets<GltfMesh>>,
    mut models: ResMut<Assets<Mesh>>,
    gltf_materials: Res<Assets<GltfMaterial>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    leaves: Option<ResMut<Assets<LeafMaterial>>>,
    lighting: Option<Res<LeafLighting>>,
    mut converted: ResMut<Converted>,
    mut waiting: ResMut<Waiting>,
    server: Res<AssetServer>,
) {
    let mut leaves = leaves.filter(|_| lighting.as_deref() == Some(&LeafLighting::Forward));
    waiting.0 = 0;
    for (entity, scatter, leaf, keep) in &scatters {
        // Placed once whole, textures and all: nothing appears white first.
        if server.load_state(&scatter.model).is_failed() {
            warn!("a model did not load: {:?}", server.get_path(&scatter.model));
            commands.entity(entity).insert(Scattered);
            continue;
        }
        if !server.is_loaded_with_dependencies(&scatter.model) {
            waiting.0 += 1;
            continue;
        }
        let Some(gltf) = gltfs.get(&scatter.model) else { continue };
        let Some(variants) = pieces(gltf, &nodes, &meshes, scatter.using) else { continue };
        // A textured piece without texture coordinates (a trunk of Poly
        // Haven's fir_tree_01) would be drawn in the texture's absence,
        // white: it is given coordinates wrapped round its height.
        for piece in variants.iter().flatten() {
            let textured = piece
                .material
                .as_ref()
                .and_then(|m| gltf_materials.get(m))
                .is_some_and(|m| m.base_color_texture.is_some());
            if let (true, Some(mut mesh)) = (textured, models.get_mut(&piece.mesh)) {
                wrap_uvs(&mut mesh);
            }
        }
        let mut material = |piece: &Piece, converted: &mut Converted| -> ScatterMaterial {
            let Some(handle) = &piece.material else { return ScatterMaterial::Standard(Handle::default()) };
            if let Some(&leaf) = leaf
                && let Some(material) =
                    converted.leaf(scatter, leaf, &gltf.materials, handle, &gltf_materials, leaves.as_deref_mut())
            {
                return ScatterMaterial::Leaf(material);
            }
            // A tinted, forced-opaque or ground-lit material is this
            // scatter's own: the shared one keeps the model's.
            if scatter.tint.is_some() || scatter.opaque || scatter.lit_as_ground {
                let source = gltf_materials.get(handle).cloned().unwrap_or_default();
                let mut material = finish(&source, scatter.tint, scatter.opaque);
                if scatter.lit_as_ground {
                    material.double_sided = false;
                    material.cull_mode = None;
                }
                return ScatterMaterial::Standard(materials.add(material));
            }
            let standard = converted.standard.entry(handle.id()).or_insert_with(|| {
                let source = gltf_materials.get(handle).cloned().unwrap_or_default();
                materials.add(finish(&source, scatter.tint, false))
            });
            ScatterMaterial::Standard(standard.clone())
        };
        let looks: Vec<Vec<ScatterLook>> = variants
            .iter()
            .map(|pieces| {
                pieces
                    .iter()
                    .map(|p| ScatterLook {
                        levels: converted.draw_levels(scatter, p, &gltf.materials, keep, &mut models),
                        material: material(p, &mut converted),
                        place: p.place,
                    })
                    .collect()
            })
            .collect();
        place_scatter(&mut commands, entity, scatter, &looks);
    }
}

fn place_scatter(commands: &mut Commands, entity: Entity, scatter: &Scatter, looks: &[Vec<ScatterLook>]) {
    // One prewarming copy of each mesh at each level, with its material.
    let mut warmed = std::collections::HashSet::new();
    for ScatterLook { levels, material, .. } in looks.iter().flatten() {
        for (mesh, range) in levels {
            if !warmed.insert((mesh.id(), material.id(), range.is_some())) {
                continue;
            }
            let mut copy = commands.spawn((
                Prewarm(PREWARM),
                Mesh3d(mesh.clone()),
                Transform::from_scale(Vec3::splat(1e-4)),
                Visibility::Inherited,
            ));
            material.put(&mut copy);
            if range.is_some() {
                // A range that fades, as the copy's model's does, that the camera is within.
                copy.insert(VisibilityRange { start_margin: 0.0..0.0, end_margin: 1.0e5..1.0e6, use_aabb: false });
            }
            if !scatter.shadows {
                copy.insert(NotShadowCaster);
            }
        }
    }
    let mut scattered = commands.entity(entity);
    scattered.insert((Scattered, Transform::IDENTITY, Visibility::Inherited));
    if looks.is_empty() {
        return;
    }
    scattered.with_children(|parent| {
        for (i, place) in scatter.places.iter().enumerate() {
            for ScatterLook { levels, material, place: inside } in &looks[i % looks.len()] {
                for (level, (mesh, range)) in levels.iter().enumerate() {
                    let mut child = parent.spawn((
                        Mesh3d(mesh.clone()),
                        *place * *inside,
                        Level { index: level as u8, of: levels.len() as u8 },
                    ));
                    material.put(&mut child);
                    if let Some(range) = range {
                        child.insert(range.clone());
                    }
                    if !scatter.shadows {
                        child.insert(NotShadowCaster);
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tree() -> Scatter {
        Scatter {
            model: Handle::default(),
            places: vec![Transform::IDENTITY],
            using: Use::Variants,
            within: Some(500.0),
            shadows: true,
            lods: true,
            tint: None,
            opaque: false,
            lit_as_ground: false,
        }
    }

    #[test]
    fn protected_and_thinned_primitives_share_a_mesh_in_either_order() {
        use bevy::asset::RenderAssetUsages;
        use bevy::mesh::{Indices, PrimitiveTopology};

        // Disconnected pieces that would all qualify for aggregate thinning.
        let positions: Vec<_> = (0..256)
            .flat_map(|i| {
                let x = i as f32;
                [[x, 0.0, 0.0], [x + 0.1, 0.0, 0.0], [x, 0.1, 0.0]]
            })
            .collect();
        let aggregate = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_indices(Indices::U32((0..768).collect()))
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions);
        let mut sources = Assets::<GltfMaterial>::default();
        let slots = [(); 3].map(|_| sources.add(GltfMaterial::default()));
        let mut materials = Assets::<StandardMaterial>::default();
        let [wood, leaves] = [(); 2].map(|_| materials.add(StandardMaterial::default()));
        let scatter = tree();
        let keep = KeepGeometry(vec![0, 1, 99]);
        for order in [[1usize, 2], [2, 1]] {
            let mut models = Assets::default();
            let full = models.add(aggregate.clone());
            let mut converted = Converted::default();
            let mut looks = Vec::new();
            for slot in order {
                let piece =
                    Piece { mesh: full.clone(), material: Some(slots[slot].clone()), place: Transform::IDENTITY };
                let levels = converted.draw_levels(&scatter, &piece, &slots, Some(&keep), &mut models);
                let material = if slot == 1 { &wood } else { &leaves };
                looks.push(ScatterLook {
                    levels,
                    material: ScatterMaterial::Standard(material.clone()),
                    place: piece.place,
                });
                if slot == 1 && looks.len() == 1 {
                    assert!(converted.levels.is_empty());
                    assert_eq!(models.len(), 1);
                }
            }
            assert_eq!(converted.levels.len(), 1);
            assert_eq!(models.len(), 3);

            let mut world = World::new();
            let entity = world.spawn_empty().id();
            place_scatter(&mut world.commands(), entity, &scatter, &[looks]);
            world.flush();
            let mut warm = [0; 2];
            let mut placed = [0; 2];
            let mut query = world.query::<(
                &Mesh3d,
                &MeshMaterial3d<StandardMaterial>,
                &VisibilityRange,
                Option<&Level>,
                Has<Prewarm>,
            )>();
            for (mesh, material, range, level, warming) in query.iter(&world) {
                let foliage = usize::from(material.0 == leaves);
                if foliage == 0 {
                    assert_eq!(material.0, wood);
                    assert_eq!(mesh.0, full);
                }
                if warming {
                    warm[foliage] += 1;
                    continue;
                }
                placed[foliage] += 1;
                let level = *level.unwrap();
                if foliage == 0 {
                    assert_eq!(level, Level { index: 0, of: 1 });
                    assert_eq!(range.start_margin, 0.0..0.0);
                    assert_eq!(range.end_margin, 450.0..500.0);
                } else {
                    assert_eq!(level.of, 3);
                    let i = level.index as usize;
                    assert_eq!(range.end_margin.end, [20.0, 75.0, 500.0][i]);
                    let triangles = models.get(&mesh.0).unwrap().indices().unwrap().len() / 3;
                    assert_eq!(triangles, [256, 42, 8][i]);
                }
            }
            assert_eq!(warm, [1, 3]);
            assert_eq!(placed, [1, 3]);
        }
    }

    #[test]
    fn only_a_matching_source_slot_overrides_automatic_levels() {
        let mut sources = Assets::<GltfMaterial>::default();
        let slots = [sources.add(GltfMaterial::default())];
        let mut piece = Piece { mesh: Handle::default(), material: Some(slots[0].clone()), place: Transform::IDENTITY };
        let mut models = Assets::default();
        let mut converted = Converted::default();
        let mut scatter = tree();
        let keep = KeepGeometry(vec![0, 42]);
        assert_eq!(converted.draw_levels(&scatter, &piece, &slots, Some(&keep), &mut models).len(), 1);
        assert_eq!(converted.draw_levels(&scatter, &piece, &slots, None, &mut models).len(), 3);
        piece.material = None;
        assert_eq!(converted.draw_levels(&scatter, &piece, &slots, Some(&keep), &mut models).len(), 3);
        scatter.lods = false;
        assert_eq!(converted.draw_levels(&scatter, &piece, &slots, None, &mut models).len(), 1);
        scatter.lods = true;
        scatter.within = None;
        let unlimited = converted.draw_levels(&scatter, &piece, &slots, None, &mut models);
        assert_eq!(unlimited.len(), 1);
        assert!(unlimited[0].1.is_none());
    }

    #[test]
    fn leaf_selection_uses_original_slots_and_checks_the_finished_material() {
        let mut sources = Assets::<GltfMaterial>::default();
        let slots = [
            sources.add(GltfMaterial::default()),
            sources.add(GltfMaterial { double_sided: true, alpha_mode: AlphaMode::Blend, ..default() }),
            sources.add(GltfMaterial { double_sided: true, alpha_mode: AlphaMode::Mask(0.35), ..default() }),
            sources.add(GltfMaterial { unlit: true, ..default() }),
            sources.add(GltfMaterial { alpha_mode: AlphaMode::Mask(0.35), ..default() }),
        ];
        let mut leaves = Assets::default();
        let mut converted = Converted::default();
        let mut select = |scatter: &Scatter, leaf, index: usize| {
            converted.leaf(scatter, leaf, &slots, &slots[index], &sources, Some(&mut leaves))
        };
        let mut tree = tree();
        let broad = Leaf::BROAD;
        assert!(select(&tree, broad, 0).is_none(), "wood");
        assert!(select(&tree, broad, 1).is_none(), "still blended");
        let mask = select(&tree, broad, 2).expect("a cutout");
        assert!(select(&tree, broad.on_material(0), 0).is_some(), "an explicitly marked opaque leaf");
        assert!(select(&tree, broad.on_material(0), 2).is_none(), "no second slot");
        assert!(select(&tree, broad.on_material(5), 2).is_none(), "no fallback for a bad slot");
        assert!(select(&tree, broad, 4).is_none(), "preserve culling on single-sided masks");
        assert!(select(&tree, broad.on_material(3), 3).is_none(), "unlit");
        tree.opaque = true;
        assert!(select(&tree, broad, 0).is_none(), "wood stays solid");
        assert!(select(&tree, broad, 1).is_some(), "the original blend identifies the leaves");
        let solid = select(&tree, broad, 2).unwrap();
        assert_ne!(solid, mask);
        tree.lit_as_ground = true;
        assert!(select(&tree, broad.on_material(2), 2).is_none());
        assert_eq!(leaves.get(&mask).unwrap().base.alpha_mode, AlphaMode::Mask(0.35));
        assert_eq!(leaves.get(&solid).unwrap().base.alpha_mode, AlphaMode::Opaque);
    }

    #[test]
    fn leaves_share_handles_and_keep_the_original_detail_for_late_loading() {
        let mut sources = Assets::<GltfMaterial>::default();
        let mut images = Assets::<Image>::default();
        let normal = images.add(Image::default());
        let source = sources.add(GltfMaterial {
            alpha_mode: AlphaMode::Mask(0.5),
            double_sided: true,
            normal_map_texture: Some(normal.clone()),
            ..default()
        });
        let mut leaves = Assets::default();
        let mut converted = Converted::default();
        // The frame budget already removed detail from the shared standard material.
        let mut standard = Assets::<StandardMaterial>::default();
        converted.standard.insert(source.id(), standard.add(StandardMaterial::default()));
        let tree = tree();
        let slots = std::slice::from_ref(&source);
        let mut make = |leaf, assets: Option<&mut Assets<LeafMaterial>>| {
            converted.leaf(&tree, leaf, slots, &source, &sources, assets)
        };
        let broad = make(Leaf::BROAD, Some(&mut leaves)).unwrap();
        assert_eq!(make(Leaf::BROAD, Some(&mut leaves)), Some(broad.clone()));
        assert!(make(Leaf::BROAD, None).is_none(), "no leaf plugin even with a cached material");
        assert_ne!(make(Leaf::NEEDLE, Some(&mut leaves)).unwrap(), broad);
        assert_eq!(leaves.len(), 2);
        assert_eq!(leaves.get(&broad).unwrap().base.normal_map_texture.as_ref(), Some(&normal));
    }

    #[test]
    fn only_a_leaf_receives_transmitted_shadows() {
        let mut world = World::new();
        let leaf = ScatterMaterial::Leaf(Handle::default());
        let wood = ScatterMaterial::Standard(Handle::default());
        assert_ne!(leaf.id(), wood.id(), "prewarming distinguishes both material types");
        let [blade, trunk] = [leaf, wood].map(|material| {
            let mut commands = world.commands();
            let mut entity = commands.spawn_empty();
            material.put(&mut entity);
            entity.id()
        });
        world.flush();
        assert!(world.get::<MeshMaterial3d<LeafMaterial>>(blade).is_some());
        assert!(world.get::<TransmittedShadowReceiver>(blade).is_some());
        assert!(world.get::<MeshMaterial3d<StandardMaterial>>(blade).is_none());
        assert!(world.get::<MeshMaterial3d<StandardMaterial>>(trunk).is_some());
        assert!(world.get::<TransmittedShadowReceiver>(trunk).is_none());
    }

    #[test]
    fn a_mesh_without_coordinates_is_wrapped() {
        use bevy::asset::RenderAssetUsages;
        use bevy::mesh::PrimitiveTopology;
        let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default());
        mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, vec![[1.0, 0.0, 0.0], [-1.0, 2.0, 0.0], [0.0, 1.0, 1.0]]);
        wrap_uvs(&mut mesh);
        let uvs = mesh.attribute(Mesh::ATTRIBUTE_UV_0).expect("wrapped");
        assert_eq!(uvs.len(), 3);
    }

    fn node(place: Transform, children: Vec<usize>, mesh: Option<&'static str>) -> Node<&'static str> {
        Node { place, children, mesh }
    }

    #[test]
    fn a_mesh_takes_the_places_of_the_nodes_above_it() {
        let up = Transform::from_xyz(0.0, 2.0, 0.0);
        let right = Transform::from_xyz(1.0, 0.0, 0.0);
        // A root with a mesh and a child with a mesh; the child listed first.
        let tree = [node(right, vec![], Some("wheel")), node(up, vec![0], Some("body"))];
        let mut flat = flatten(&tree, false).concat();
        flat.sort_by_key(|(mesh, _)| *mesh);
        assert_eq!(flat.len(), 2);
        assert_eq!(flat[0].0, "body");
        assert_eq!(flat[0].1.translation, Vec3::new(0.0, 2.0, 0.0));
        assert_eq!(flat[1].0, "wheel");
        assert_eq!(flat[1].1.translation, Vec3::new(1.0, 2.0, 0.0), "the child under its parent");
    }

    #[test]
    fn nodes_without_meshes_still_place_their_children() {
        let tree = [
            node(Transform::from_scale(Vec3::splat(2.0)), vec![1], None),
            node(Transform::from_xyz(1.0, 0.0, 0.0), vec![], Some("leaf")),
        ];
        let flat = flatten(&tree, false).concat();
        assert_eq!(flat.len(), 1);
        assert_eq!(flat[0].1.translation, Vec3::new(2.0, 0.0, 0.0), "moved in its parent's scale");
    }

    #[test]
    fn a_broken_model_does_not_loop_or_reach_outside() {
        let tree = [node(Transform::IDENTITY, vec![1, 7], Some("a")), node(Transform::IDENTITY, vec![0], Some("b"))];
        // Each is the other's child: no root, nothing to draw, and no endless walk.
        assert!(flatten(&tree, false).is_empty());
        let rooted = [node(Transform::IDENTITY, vec![1, 9], Some("a")), node(Transform::IDENTITY, vec![1], Some("b"))];
        assert_eq!(flatten(&rooted, false).concat().len(), 2, "a self-loop and an index out of range are ignored");
    }

    #[test]
    fn variants_laid_side_by_side_each_come_to_the_origin() {
        // Three plants a metre apart, the last turned a quarter round, with a leaf of its own.
        let turned =
            Transform::from_xyz(2.0, 0.0, 0.0).with_rotation(Quat::from_rotation_y(std::f32::consts::FRAC_PI_2));
        let tree = [
            node(Transform::IDENTITY, vec![], Some("a")),
            node(Transform::from_xyz(1.0, 0.0, 0.0), vec![], Some("b")),
            node(turned, vec![3], Some("c")),
            node(Transform::from_xyz(0.0, 0.0, 1.0), vec![], Some("c-leaf")),
        ];
        let variants = flatten(&tree, true);
        assert_eq!(variants.len(), 3);
        for variant in &variants {
            let root = variant.iter().find(|(m, _)| m.len() == 1).unwrap();
            assert!(root.1.translation.length() < 1e-5, "{variant:?}");
        }
        let c = variants.iter().find(|v| v.iter().any(|(m, _)| *m == "c")).unwrap();
        let leaf = c.iter().find(|(m, _)| *m == "c-leaf").unwrap().1.translation;
        assert!(leaf.distance(Vec3::new(1.0, 0.0, 0.0)) < 1e-5, "the leaf turns with its plant, at its origin: {leaf}");
        assert_eq!(flatten(&tree, false).len(), 1, "whole: one variant of everything");
    }
}
