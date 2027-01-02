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
//! Beside a scatter, a [`Leaf`] lets light through the model's leaves, and
//! has its crown keep its density and its own shade as it draws away;
//! [`Pictures`] then have the model give way to a picture of itself where a
//! pixel shows many leaves. Both are made ready on other threads once the
//! model has loaded: until then it is counted among the [`Waiting`]. They are
//! those of the model as it was then, even if its file is loaded again.
//!
//! The app loads models through its asset server, whose root must be the
//! manifest's content (`osage_content::root`); [`poly_haven`] names a Poly
//! Haven model there.

use std::{
    collections::{HashMap, HashSet},
    ops::Range,
};

pub mod carpet;
mod coverage;
mod cutout;
pub mod impostor;
mod leaf;
pub mod lod;
mod pictures;
mod prepare;
mod shade;
mod sides;
mod spatial;
#[cfg(test)]
#[path = "../tests/support/mod.rs"]
mod support;

pub use carpet::Carpet;
pub use coverage::FilteredCutout;
pub use cutout::cutout_atlas;
pub use impostor::{WoodReady, WoodShadowBudget, Woods, WoodsCoverage, WoodsVariants};
pub use leaf::{Leaf, LeafLighting, LeafMaterial, LeafPlugin, LeafShading};
pub use pictures::{PictureMaterial, Pictures};
use prepare::{Foliage, Made, MaterialId, Workshop};
pub use spatial::SpatialBatches;

use bevy::{
    asset::{AssetPath, RecursiveDependencyLoadState, UntypedAssetId},
    camera::{
        primitives::{Aabb, MeshAabb},
        visibility::{NoAutoAabb, VisibilityRange},
    },
    gltf::{Gltf, GltfMaterial, GltfMesh, GltfNode},
    light::NotShadowCaster,
    pbr::gltf::standard_material_from_gltf_material,
    prelude::*,
};

pub struct PropsPlugin;

impl Plugin for PropsPlugin {
    fn build(&self, app: &mut App) {
        app.add_systems(
            PostUpdate,
            impostor::cover
                .after(bevy::camera::visibility::VisibilitySystems::VisibilityPropagate)
                .before(bevy::camera::visibility::VisibilitySystems::CheckVisibility),
        );
        app.init_resource::<Converted>()
            .init_resource::<Workshop>()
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
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Default)]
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
    /// Where each stands, which way and how large. A scale that differs from
    /// one axis to another stretches a mesh that the model turns along the
    /// mesh's own axes, not the model's: [`Pictures`] then show another shape.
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
/// foliage on slot 2 still thins. The final distance fade applies to all, and
/// [`Pictures`] replace the whole model. Missing indices are ignored.
/// Independent of [`Leaf`] and material overrides.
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

/// Whether a model will not be there: its own file, or one that it needs, is
/// lost or broken. Says which, and that the model is left out for it.
pub(crate) fn lost(server: &AssetServer, model: &Handle<Gltf>) -> bool {
    let state = server.recursive_dependency_load_state(model);
    if let RecursiveDependencyLoadState::Failed(error) = &state {
        warn!("{:?} is left out: {error}", server.get_path(model));
    }
    state.is_failed()
}

/// Scatters, carpets and woods whose model is still loading, and scatters
/// being made ready ([`Leaf`], [`Pictures`]). A benchmark waits for none
/// before it starts, so that it draws the same frames at every run.
#[derive(Resource, Default, Debug)]
pub struct Waiting(pub usize);

/// Which level of detail a placed mesh is: `index` of the `of` that show it
/// at its place, from near to far (0 the whole mesh; a picture that takes over
/// from it, the last). A world may treat the levels differently — trace its
/// light against one of them only, for example.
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
    levels: HashMap<AssetId<Mesh>, Levels>,
}

impl Converted {
    /// What was made of a model goes with it: what is still drawn holds its own.
    fn let_go(&mut self, sources: &Assets<GltfMaterial>, models: &Assets<Mesh>) {
        self.standard.retain(|id, _| sources.contains(*id));
        self.levels.retain(|id, _| models.contains(*id));
    }

    /// The material of a piece that is not lit as a leaf.
    fn standard(
        &mut self,
        asked: &Asked,
        piece: &Piece,
        materials: &mut Assets<StandardMaterial>,
    ) -> Handle<StandardMaterial> {
        let Some(handle) = &piece.material else { return Handle::default() };
        // A tinted, forced-opaque or ground-lit material is this
        // scatter's own: the shared one keeps the model's.
        let scatter = asked.scatter;
        if scatter.tint.is_some() || scatter.opaque || scatter.lit_as_ground {
            let mut material = asked.finished(piece);
            if scatter.lit_as_ground {
                material.double_sided = false;
                material.cull_mode = None;
            }
            return materials.add(material);
        }
        self.standard.entry(handle.id()).or_insert_with(|| materials.add(asked.finished(piece))).clone()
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
        let upright = models
            .get(&piece.mesh)
            .filter(|m| scatter.lit_as_ground && lod::sound(m))
            .map(|m| carpet::facing_up(m, piece.place));
        let mesh = upright.map_or_else(|| piece.mesh.clone(), |m| models.add(m));
        let Some(far) = scatter.within else { return vec![(mesh, None)] };
        if !scatter.lods || piece.kept(keep, slots) {
            return vec![(mesh, Some(fade(0.0, far)))];
        }
        let levels = self
            .levels
            .entry(mesh.id())
            .or_insert_with(|| {
                let none = Levels { meshes: [None, None], ends: LEVEL_ENDS };
                let sound = models.get(&mesh).filter(|mesh| lod::sound(mesh));
                let made = sound.map_or(none, |mesh| coarser(mesh, scatter.model.path()));
                made.map(|mesh| models.add(mesh))
            })
            .clone();
        let [near, middle] = levels.ends.map(|share| share * far);
        let [first, second] = levels.resolve(&mesh);
        vec![(mesh, Some(fade(0.0, near))), (first, Some(fade(near, middle))), (second, Some(fade(middle, far)))]
    }

    /// A piece drawn with one material on all its levels.
    fn stages(
        &mut self,
        asked: &Asked,
        piece: &Piece,
        material: ScatterMaterial,
        models: &mut Assets<Mesh>,
    ) -> Vec<Stage> {
        let levels = self.draw_levels(asked.scatter, piece, asked.slots, asked.keep, models);
        levels.into_iter().map(|(mesh, range)| Stage { mesh, material: material.clone(), range }).collect()
    }

    /// A variant drawn as the model has it.
    fn plain(
        &mut self,
        asked: &Asked,
        pieces: &[Piece],
        models: &mut Assets<Mesh>,
        materials: &mut Assets<StandardMaterial>,
    ) -> Variant {
        let look = |piece: &Piece| {
            let material = ScatterMaterial::Standard(self.standard(asked, piece, materials));
            ScatterLook { stages: self.stages(asked, piece, material, models), place: piece.place, solid: true }
        };
        Variant { looks: pieces.iter().map(look).collect(), portrait: None }
    }
}

/// The range a level is seen in, fading at both ends; from the eye on, where
/// it begins at zero.
fn fade(from: f32, to: f32) -> VisibilityRange {
    VisibilityRange { start_margin: from * 0.9..from, end_margin: to * 0.9..to, use_aabb: false }
}

#[derive(Clone)]
enum ScatterMaterial {
    Standard(Handle<StandardMaterial>),
    Leaf(Handle<LeafMaterial>),
    Picture(Handle<PictureMaterial>),
}

impl ScatterMaterial {
    fn id(&self) -> UntypedAssetId {
        match self {
            Self::Standard(material) => material.id().untyped(),
            Self::Leaf(material) => material.id().untyped(),
            Self::Picture(material) => material.id().untyped(),
        }
    }

    fn put(&self, entity: &mut EntityCommands) {
        match self {
            Self::Standard(material) => entity.insert(MeshMaterial3d(material.clone())),
            Self::Leaf(material) => entity.insert(MeshMaterial3d(material.clone())),
            Self::Picture(material) => entity.insert(MeshMaterial3d(material.clone())),
        };
    }
}

/// The two coarser meshes of a mesh, and where its first two levels end.
#[derive(Clone)]
struct Levels<M = Handle<Mesh>> {
    meshes: [Option<M>; 2],
    ends: [f32; 2],
}

impl<M> Levels<M> {
    fn map<N>(self, mut make: impl FnMut(M) -> N) -> Levels<N> {
        Levels { meshes: self.meshes.map(|mesh| mesh.map(&mut make)), ends: self.ends }
    }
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
/// Aggregates beside a [`Leaf`], little by little ([`lod::Thinning`]): the
/// share of the pieces, by area, that each coarser mesh has. The first takes
/// over where the first of [`THINNED_ENDS`] is, the others where their share
/// is what is left: from one to the next nothing changes on the screen. The
/// last share is the least left at any distance, but for a crown of few
/// pieces ([`shares`]); it makes a mesh about as light as the last of
/// [`KEPT`], which takes the long pieces and the short.
const SHARES: [f32; 4] = [0.4, 0.16, 0.064, 0.02];
const FADE: f32 = 0.25;

/// A mesh with its material, where the model puts it.
pub(crate) type Look = (Handle<Mesh>, Handle<StandardMaterial>, Transform);

/// A mesh of a model where the model puts it.
struct Piece {
    mesh: Handle<Mesh>,
    material: Option<Handle<GltfMaterial>>,
    place: Transform,
}

impl Piece {
    /// The model's material, not the shared one made of it, which the frame
    /// budget may have taken textures from.
    fn source<'a>(&self, sources: &'a Assets<GltfMaterial>) -> Option<&'a GltfMaterial> {
        self.material.as_ref().and_then(|material| sources.get(material))
    }

    /// Whether `keep` has its geometry stay whole.
    fn kept(&self, keep: Option<&KeepGeometry>, slots: &[Handle<GltfMaterial>]) -> bool {
        keep.zip(self.material.as_ref())
            .is_some_and(|(keep, material)| keep.0.iter().any(|&i| slots.get(i) == Some(material)))
    }

    /// Where its material is among the model's.
    fn slot(&self, slots: &[Handle<GltfMaterial>]) -> Option<usize> {
        slots.iter().position(|slot| self.material.as_ref() == Some(slot))
    }
}

/// A scatter whose model has loaded, with what stands beside it.
struct Asked<'a> {
    scatter: &'a Scatter,
    leaf: Option<Leaf>,
    keep: Option<&'a KeepGeometry>,
    pictured: Option<Pictures>,
    /// The model's materials in its own order, and what they are.
    slots: &'a [Handle<GltfMaterial>],
    sources: &'a Assets<GltfMaterial>,
}

impl<'a> Asked<'a> {
    /// `forward`: whether the app lights leaves ([`LeafPlugin`], [`LeafLighting`]).
    fn new(
        scatter: &'a Scatter,
        (leaf, keep, pictured): Beside<'a>,
        forward: bool,
        slots: &'a [Handle<GltfMaterial>],
        sources: &'a Assets<GltfMaterial>,
    ) -> Self {
        if scatter.lit_as_ground && (leaf.is_some() || pictured.is_some()) {
            warn_once!("neither a Leaf nor pictures for what is lit as the ground: {:?}", scatter.model.path());
        }
        // Blades lit as the ground have its normals, not their own.
        let own = forward && !scatter.lit_as_ground;
        let (leaf, pictured) = (leaf.filter(|_| own).copied(), pictured.filter(|_| own).copied());
        Self { scatter, leaf, keep, pictured, slots, sources }
    }

    /// Whether the geometry of a piece stays whole at any distance.
    fn kept(&self, piece: &Piece) -> bool {
        piece.kept(self.keep, self.slots)
    }

    /// The material of a piece as this scatter has it.
    fn finished(&self, piece: &Piece) -> StandardMaterial {
        let source = piece.source(self.sources).cloned().unwrap_or_default();
        finish(&source, self.scatter.tint, self.scatter.opaque)
    }

    /// Whether a piece is made of the leaves that `leaf` selects.
    fn selected(&self, leaf: Leaf, piece: &Piece) -> bool {
        let source = piece.source(self.sources).zip(piece.material.as_ref());
        source.is_some_and(|(source, handle)| leaf.selects(self.slots, handle, source))
    }

    /// The material of a piece that is lit as a leaf.
    fn leaf(&self, piece: &Piece) -> Option<LeafMaterial> {
        let leaf = self.leaf.filter(|leaf| self.selected(*leaf, piece))?;
        let own = self.finished(piece);
        Leaf::supports(&own).then(|| leaf.material(own))
    }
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

/// Leaves out the meshes that Bevy cannot draw by themselves: at joints that
/// no skeleton moves it stops the app, and at morph targets that nothing
/// weighs, the pass that draws them.
fn still(mut variants: Vec<Vec<Piece>>, models: &Assets<Mesh>) -> Vec<Vec<Piece>> {
    let moves = |mesh: &Mesh| {
        mesh.try_contains_attribute(Mesh::ATTRIBUTE_JOINT_INDEX).unwrap_or(false)
            || mesh.try_has_morph_targets().unwrap_or(false)
    };
    for pieces in &mut variants {
        pieces.retain(|piece| {
            let moves = models.get(&piece.mesh).is_some_and(moves);
            if moves {
                warn_once!("what a skeleton or morph targets move is left out of a model that is placed many times");
            }
            !moves
        });
    }
    variants.retain(|pieces| !pieces.is_empty());
    variants
}

type ScatterRequest<'a> = (Entity, &'a Scatter, Beside<'a>);
/// What may stand beside a scatter.
type Beside<'a> = (Option<&'a Leaf>, Option<&'a KeepGeometry>, Option<&'a Pictures>);
/// What an app that lights leaves has ([`LeafPlugin`]).
type Foliages<'w> = (
    Option<ResMut<'w, Assets<LeafMaterial>>>,
    Option<ResMut<'w, Assets<PictureMaterial>>>,
    Option<Res<'w, LeafLighting>>,
);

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
    (leaves, shown, lighting): Foliages,
    mut images: ResMut<Assets<Image>>,
    mut converted: ResMut<Converted>,
    mut workshop: ResMut<Workshop>,
    mut waiting: ResMut<Waiting>,
    drawn: Query<&Mesh3d>,
    server: Res<AssetServer>,
) {
    let mut lit = leaves.zip(shown).filter(|_| lighting.as_deref() == Some(&LeafLighting::Forward));
    let is_drawn = |mesh| drawn.iter().any(|drawn| drawn.id() == mesh);
    workshop.collect(|model| gltfs.contains(model), &mut models, &mut images, is_drawn);
    converted.let_go(&gltf_materials, &models);
    waiting.0 = 0;
    let mut scatters: Vec<_> = scatters.iter().collect();
    // Those that nothing is made for first: the coarser meshes that they get at
    // once serve the others too.
    scatters.sort_by_key(|(_, _, (leaf, _, pictures))| leaf.is_some() || pictures.is_some());
    for (entity, scatter, beside) in scatters {
        // Placed once whole, textures and all: nothing appears white first.
        if lost(&server, &scatter.model) {
            commands.entity(entity).insert(Scattered);
            continue;
        }
        if !server.is_loaded_with_dependencies(&scatter.model) {
            waiting.0 += 1;
            continue;
        }
        let Some(gltf) = gltfs.get(&scatter.model) else { continue };
        let Some(variants) = pieces(gltf, &nodes, &meshes, scatter.using) else { continue };
        let variants = still(variants, &models);
        // A textured piece without texture coordinates (a trunk of Poly
        // Haven's fir_tree_01) would be drawn in the texture's absence,
        // white: it is given coordinates wrapped round its height.
        for piece in variants.iter().flatten() {
            let textured = piece.source(&gltf_materials).is_some_and(|m| m.base_color_texture.is_some());
            let bare = |mesh: &Mesh| matches!(mesh.try_contains_attribute(Mesh::ATTRIBUTE_UV_0), Ok(false));
            if textured
                && models.get(&piece.mesh).is_some_and(bare)
                && let Some(mut mesh) = models.get_mut(&piece.mesh)
            {
                wrap_uvs(&mut mesh);
            }
        }
        let asked = Asked::new(scatter, beside, lit.is_some(), &gltf.materials, &gltf_materials);
        let (Some((leaves, shown)), true) = (&mut lit, asked.leaf.is_some() || asked.pictured.is_some()) else {
            let plain: Vec<_> =
                variants.iter().map(|pieces| converted.plain(&asked, pieces, &mut models, &mut materials)).collect();
            place_scatter(&mut commands, entity, scatter, &plain, &models);
            continue;
        };
        let Some(made) = workshop.of(&variants, &asked, &converted.levels, &models, &images) else {
            waiting.0 += 1;
            continue;
        };
        let dressed = workshop.dressed(&asked, || {
            let stores = Stores { models: &mut models, materials: &mut materials, leaves, shown };
            asked.dress(&variants, &made, &mut converted, stores)
        });
        place_scatter(&mut commands, entity, scatter, &dressed, &models);
    }
}

/// One mesh of a scatter as drawn from one distance to the next.
#[derive(Clone)]
struct Stage {
    mesh: Handle<Mesh>,
    material: ScatterMaterial,
    range: Option<VisibilityRange>,
}

/// Prepared once per primitive, shared by prewarming and every placement.
struct ScatterLook {
    /// From near to far.
    stages: Vec<Stage>,
    place: Transform,
    /// Its pieces do not go one by one: a trunk, or a few large leaves.
    solid: bool,
}

/// A variant of a scatter's model, ready to be placed.
struct Variant {
    looks: Vec<ScatterLook>,
    portrait: Option<Portrait>,
}

/// A variant of a scatter's model as a picture of itself.
struct Portrait {
    stage: Stage,
    /// Where it stands in the model.
    stands: Vec3,
    /// Shown from this distance on, for a place as large as the model.
    from: f32,
    /// Whether leaves of the meshes go one by one while it comes.
    passes: bool,
}

impl Portrait {
    /// Where the meshes give way to it, little by little, at a place `size`
    /// times as large as the model; `None` if that is about as far as the
    /// scatter is seen, `far`, or further.
    fn over(&self, size: f32, far: Option<f32>) -> Option<Range<f32>> {
        let from = self.from * size;
        let over = from..from * 1.1;
        (over.end < far.map_or(f32::INFINITY, |far| far * 0.9)).then_some(over)
    }

    /// How far at most a mesh of the model stands from it, at such a place: a
    /// little more, for what [`size_of`] takes away.
    fn aside(&self, size: f32, look: &ScatterLook) -> f32 {
        1.05 * size * look.place.translation.distance(self.stands)
    }
}

/// How large a place is, for the distances where its meshes change: by eighths
/// of an octave, at most 4.5 % from what it is. Bevy keeps each range it meets
/// for as long as the app runs, has room for 65 535, and shows those that come
/// next wrong.
fn size_of(place: &Transform) -> f32 {
    const STEPS: f32 = 8.0;
    ((place.scale.abs().max_element().log2() * STEPS).round() / STEPS).exp2()
}

/// What a piece of a model is beside a [`Leaf`].
struct Kind {
    /// Lit as leaves are, or as the wood that bears them.
    lit: Option<LeafMaterial>,
    /// What thinning it takes; `None` if it is no aggregate.
    foliage: Option<Foliage>,
}

/// Where the app keeps what is drawn.
struct Stores<'a> {
    models: &'a mut Assets<Mesh>,
    materials: &'a mut Assets<StandardMaterial>,
    leaves: &'a mut Assets<LeafMaterial>,
    shown: &'a mut Assets<PictureMaterial>,
}

impl Asked<'_> {
    /// What each piece of each variant is.
    fn kinds(&self, variants: &[Vec<Piece>], made: &Made) -> Vec<Vec<Kind>> {
        let bears = variants.iter().flatten().any(|piece| self.leaf(piece).is_some());
        let kind = |piece: &Piece| {
            let foliage = made.meshes.get(&piece.mesh.id()).and_then(|of| of.foliage.clone());
            // Twigs thin as the leaves do, and a trunk stands in their shade.
            let wood = || {
                let own = self.leaf.is_some() && (bears || foliage.is_some());
                own.then(|| self.finished(piece)).filter(Leaf::supports).map(Leaf::wood)
            };
            let lit = self.leaf(piece).or_else(wood);
            let foliage = foliage.filter(|_| lit.is_some());
            Kind { lit, foliage }
        };
        if let Some(leaf) = self.leaf.filter(|_| !bears) {
            let path = self.scatter.model.path();
            let slot = |of: &dyn Fn(&Piece) -> bool| {
                variants.iter().flatten().filter(|piece| of(piece)).find_map(|piece| piece.slot(self.slots))
            };
            let sheets = |piece: &Piece| made.meshes.get(&piece.mesh.id()).is_some_and(|of| of.sheets);
            if let Some(slot) = slot(&|piece| self.selected(leaf, piece)) {
                warn!(
                    "a Leaf cannot light material {slot} of {path:?}: it takes an opaque or a masked one, which \
                     `Scatter::opaque` makes of a blend, that is lit and has no metal, coat, anisotropy, \
                     transmission or depth map"
                );
            } else if let Some(slot) = slot(&sheets) {
                warn!(
                    "a Leaf selects no leaves of {path:?}, whose material {slot} looks like some: \
                     `Leaf::on_material` takes it"
                );
            } else {
                warn!(
                    "a Leaf selects nothing of {path:?}: `Leaf::on_material` takes the material it names, which \
                     some mesh must have, or else a Leaf takes the two-sided masks and blends"
                );
            }
        }
        variants.iter().map(|pieces| pieces.iter().map(kind).collect()).collect()
    }

    /// The model beside its [`Leaf`] or [`Pictures`], with what was `made` of it.
    fn dress(
        &self,
        variants: &[Vec<Piece>],
        made: &Made,
        converted: &mut Converted,
        mut stores: Stores,
    ) -> Vec<Variant> {
        let missing = made.variants.iter().filter(|seen| seen.is_none()).count();
        if missing > 0 {
            let (path, all) = (self.scatter.model.path(), made.variants.len());
            warn!(
                "{missing} of the {all} variants of {path:?} have neither pictures nor a shade of their own: \
                 the processor can read no mesh of them, or not a colour texture (lost, compressed, or given away \
                 to the graphics card)"
            );
        }
        // The coarser meshes of what does not thin are there already.
        for (id, of) in &made.meshes {
            if let Some(levels) = &of.levels {
                converted.levels.entry(*id).or_insert_with(|| levels.clone());
            }
        }
        // The same for all that show a mesh, unless the model shades it where
        // it stands.
        let mut known: HashMap<(AssetId<Mesh>, MaterialId), Vec<Stage>> = HashMap::new();
        let mut dressed = Vec::with_capacity(variants.len());
        for (n, (pieces, kinds)) in variants.iter().zip(self.kinds(variants, made)).enumerate() {
            let seen = made.variants.get(n).and_then(Option::as_ref);
            let picture = self.pictured.zip(seen.and_then(|seen| seen.picture.as_ref()));
            let portrait = picture.map(|(pictured, picture)| {
                let passes = kinds.iter().any(|kind| kind.foliage.is_some());
                let through = self.leaf.map_or(Vec3::ZERO, Leaf::through);
                let material = picture.material.after(through, passes, self.scatter.shadows);
                let material = ScatterMaterial::Picture(stores.shown.add(material));
                let from = pictured.start(picture.size);
                debug!("pictures of {:?} from {from:.1} m on", self.scatter.model.path());
                let stage = Stage { mesh: picture.square.clone(), material, range: None };
                Portrait { stage, stands: picture.stands, from, passes }
            });
            let looks = pieces.iter().zip(kinds).map(|(piece, Kind { mut lit, foliage })| {
                let shaded = lit.as_mut().zip(seen).map(|(lit, seen)| {
                    lit.extension.shade(seen.crown.cast(self.scatter.shadows), seen.cells.clone(), piece.place);
                });
                let key = (piece.mesh.id(), piece.material.as_ref().map(Handle::id));
                let stages = match known.get(&key).filter(|_| shaded.is_none()) {
                    Some(stages) => stages.clone(),
                    None => {
                        let stages = match lit {
                            Some(lit) => self.lit(piece, lit, foliage.as_ref(), converted, &mut stores),
                            None => {
                                let material = converted.standard(self, piece, stores.materials);
                                converted.stages(self, piece, ScatterMaterial::Standard(material), stores.models)
                            }
                        };
                        if shaded.is_none() {
                            known.insert(key, stages.clone());
                        }
                        stages
                    }
                };
                ScatterLook { stages, place: piece.place, solid: foliage.is_none() }
            });
            dressed.push(Variant { looks: looks.collect(), portrait });
        }
        dressed
    }

    /// A piece `lit` as leaves and their wood are, from near to far.
    fn lit(
        &self,
        piece: &Piece,
        mut lit: LeafMaterial,
        foliage: Option<&Foliage>,
        converted: &mut Converted,
        Stores { models, leaves, .. }: &mut Stores,
    ) -> Vec<Stage> {
        let Some(foliage) = foliage else {
            return converted.stages(self, piece, ScatterMaterial::Leaf(leaves.add(lit)), models);
        };
        if let Some(far) = self.scatter.within.filter(|_| self.scatter.lods && !self.kept(piece)) {
            return thinned_stages(&piece.mesh, foliage, &lit, far, leaves);
        }
        // Whole up to where it ends; but its leaves go one by one while a
        // picture comes, and may do for another scatter of the model.
        lit.extension.thin(foliage.thinning, foliage.within, 1.0);
        let mesh = foliage.whole.as_ref().unwrap_or(&piece.mesh).clone();
        vec![Stage {
            mesh,
            material: ScatterMaterial::Leaf(leaves.add(lit)),
            range: self.scatter.within.map(|far| fade(0.0, far)),
        }]
    }
}

/// The box around each mesh that some variants are drawn with, which Bevy
/// otherwise looks for in all of its vertices again for each place.
fn boxes(variants: &[Variant], models: &Assets<Mesh>) -> HashMap<AssetId<Mesh>, Aabb> {
    let meshes = variants.iter().flat_map(|Variant { looks, portrait }| {
        let stages = looks.iter().flat_map(|look| &look.stages);
        stages.chain(portrait.iter().map(|portrait| &portrait.stage)).map(|stage| stage.mesh.id())
    });
    let meshes: HashSet<_> = meshes.collect();
    meshes.into_iter().filter_map(|id| Some((id, models.get(id)?.get_aabb()?))).collect()
}

fn place_scatter(
    commands: &mut Commands,
    entity: Entity,
    scatter: &Scatter,
    variants: &[Variant],
    models: &Assets<Mesh>,
) {
    let boxes = boxes(variants, models);
    let mut scattered = commands.entity(entity);
    scattered.insert((Scattered, Transform::IDENTITY, Visibility::Inherited));
    if variants.is_empty() {
        return;
    }
    // One of each that needs a pipeline of its own: a mesh, with its
    // material, seen without a range, up to one, or fading in or out.
    let (mut warmed, mut warm) = (HashSet::new(), Vec::new());
    scattered.with_children(|parent| {
        let mut put = |stage: Stage, at: Transform, level: Level| {
            let fades = stage.range.as_ref().map(|range| !range.is_abrupt());
            if warmed.insert((stage.mesh.id(), stage.material.id(), fades)) {
                warm.push((stage.clone(), fades));
            }
            stage.put(&mut parent.spawn((at, level)), scatter.shadows, &boxes);
        };
        for (i, place) in scatter.places.iter().enumerate() {
            let Variant { looks, portrait } = &variants[i % variants.len()];
            // Where its picture takes over, if it has one and is seen that far.
            let size = size_of(place);
            let portrait = portrait.as_ref().and_then(|portrait| {
                let aside = looks.iter().map(|look| portrait.aside(size, look)).fold(0.0, f32::max);
                Some((portrait, portrait.over(size, scatter.within.map(|far| far - aside))?))
            });
            let mut most = 0;
            for look in looks {
                let over = portrait.as_ref().map(|(portrait, over)| {
                    // A mesh that stands aside is nearer to the eye than the
                    // picture by as much at most, or further: it gives way
                    // that much later, never before the picture is there.
                    let late = portrait.aside(size, look);
                    let (start, end) = (over.start + late, over.end + late);
                    // Beside leaves that go one by one, what does not stays
                    // until the picture is all there, and then gives way to it.
                    match look.solid && portrait.passes {
                        true => end..end + 0.5 * (end - start),
                        false => start..end,
                    }
                });
                let stages = until(&look.stages, over.as_ref());
                most = most.max(stages.len());
                let of = stages.len() + usize::from(portrait.is_some());
                for (index, stage) in stages.into_iter().enumerate() {
                    put(stage, *place * look.place, Level { index: index as u8, of: of as u8 });
                }
            }
            if let Some((Portrait { stage, stands, .. }, over)) = portrait {
                let end_margin = scatter.within.map_or(f32::MAX..f32::MAX, |far| far * 0.9..far);
                let range = Some(VisibilityRange { start_margin: over, end_margin, use_aabb: false });
                let at = *place * Transform::from_translation(*stands);
                put(Stage { range, ..stage.clone() }, at, Level { index: most as u8, of: most as u8 + 1 });
            }
        }
    });
    for (mut stage, fades) in warm {
        // A range of the same kind, that the camera is within.
        stage.range = fades.map(|fades| VisibilityRange {
            start_margin: 0.0..0.0,
            end_margin: if fades { 1.0e5..1.0e6 } else { 1.0e6..1.0e6 },
            use_aabb: false,
        });
        let far_too_small = Transform::from_scale(Vec3::splat(1e-4));
        stage.put(&mut commands.spawn((Prewarm(PREWARM), far_too_small)), scatter.shadows, &boxes);
    }
}

impl Stage {
    /// Has an entity show it; `boxes`: those around the meshes.
    fn put(self, on: &mut EntityCommands, shadows: bool, boxes: &HashMap<AssetId<Mesh>, Aabb>) {
        if let Some(own) = boxes.get(&self.mesh.id()) {
            on.insert((*own, NoAutoAabb));
        }
        on.insert(Mesh3d(self.mesh));
        self.material.put(on);
        if let Some(range) = self.range {
            on.insert(range);
        }
        if !shadows {
            on.insert(NotShadowCaster);
        }
    }
}

/// Those of a mesh's stages that are seen at a place where something else
/// takes `over`: the last of them gives way to it.
fn until(stages: &[Stage], over: Option<&Range<f32>>) -> Vec<Stage> {
    let Some(over) = over else { return stages.to_vec() };
    if over.is_empty() {
        return Vec::new();
    }
    let seen = |stage: &Stage| {
        let always = VisibilityRange { start_margin: 0.0..0.0, end_margin: f32::MAX..f32::MAX, use_aabb: false };
        let mut range = stage.range.clone().unwrap_or(always);
        // One that would still be coming then does not come.
        if range.start_margin.end > over.start {
            return None;
        }
        if range.end_margin.end > over.start {
            range.end_margin = over.clone();
        }
        Some(Stage { range: Some(range), ..stage.clone() })
    };
    stages.iter().filter_map(seen).collect()
}

/// The two coarser levels of a mesh, thinned or simplified.
fn coarser(source: &Mesh, path: Option<&AssetPath>) -> Levels<Mesh> {
    let (meshes, ends) = if let Some(thinned) = lod::foliage_levels(source) {
        (thinned, THINNED_ENDS)
    } else {
        let size = lod::extent(source);
        (COARSER.map(|share| lod::simplify(source, size * share)), LEVEL_ENDS)
    };
    let triangles = |mesh: Option<&Mesh>| mesh.and_then(Mesh::indices).map_or(0, |i| i.len() / 3);
    debug!(
        "levels of detail of {path:?}: {} {} {} triangles{}",
        triangles(Some(source)),
        triangles(meshes[0].as_ref()),
        triangles(meshes[1].as_ref()),
        if ends == THINNED_ENDS { ", thinned" } else { "" }
    );
    Levels { meshes, ends }
}

/// The share that each coarser mesh has of a crown that keeps `least` of its
/// pieces at any distance: those of [`SHARES`] that are well above, then that.
fn shares(least: f32) -> Vec<f32> {
    SHARES.into_iter().filter(|share| 0.7 * share > least).chain([least]).collect()
}

/// An aggregate seen as far as `far`, thinned little by little: each mesh
/// has the pieces left where it takes over, and goes where the next has all
/// that are left.
fn thinned_stages(
    mesh: &Handle<Mesh>,
    foliage: &Foliage,
    own: &LeafMaterial,
    far: f32,
    leaves: &mut Assets<LeafMaterial>,
) -> Vec<Stage> {
    let start = (far * THINNED_ENDS[0] * SHARES[0].sqrt()).min(lod::Thinning::NONE.start);
    let thinning = lod::Thinning { start, ..foliage.thinning };
    let coarser = foliage.coarser.iter().map(|(mesh, share)| (mesh, thinning.others(*share)));
    let mut stages: Vec<Stage> = std::iter::once((foliage.whole.as_ref().unwrap_or(mesh), 1.0))
        .chain(coarser)
        .map(|(mesh, grown)| {
            let mut own = own.clone();
            own.extension.thin(thinning, foliage.within, grown);
            Stage { mesh: mesh.clone(), material: ScatterMaterial::Leaf(leaves.add(own)), range: None }
        })
        .collect();
    // From one to the next at once: they show the same there. The last
    // fades out where the scatter ends.
    let mut from = 0.0;
    for (i, stage) in stages.iter_mut().enumerate() {
        let next = foliage.coarser.get(i).map(|(_, share)| thinning.distance(*share));
        let to = next.unwrap_or(far);
        let end_margin = if next.is_none() { to * 0.9..to } else { to..to };
        stage.range = Some(VisibilityRange { start_margin: from..from, end_margin, use_aabb: false });
        from = to;
    }
    stages
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::prepare::tests::leaves;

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
                let asked = Asked::new(&scatter, (None, Some(&keep), None), false, &slots, &sources);
                let material = if slot == 1 { &wood } else { &leaves };
                let material = ScatterMaterial::Standard(material.clone());
                let stages = converted.stages(&asked, &piece, material, &mut models);
                looks.push(ScatterLook { stages, place: piece.place, solid: true });
                if slot == 1 && looks.len() == 1 {
                    assert!(converted.levels.is_empty());
                    assert_eq!(models.len(), 1);
                }
            }
            assert_eq!(converted.levels.len(), 1);
            assert_eq!(models.len(), 3);

            let mut world = World::new();
            let entity = world.spawn_empty().id();
            place_scatter(&mut world.commands(), entity, &scatter, &[Variant { looks, portrait: None }], &models);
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
        let select = |scatter: &Scatter, leaf: Leaf, index: usize| {
            let piece =
                Piece { mesh: Handle::default(), material: Some(slots[index].clone()), place: Transform::IDENTITY };
            Asked::new(scatter, (Some(&leaf), None, None), true, &slots, &sources).leaf(&piece)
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
        tree.lit_as_ground = true;
        assert!(select(&tree, broad.on_material(2), 2).is_none());
        assert_eq!(mask.base.alpha_mode, AlphaMode::Mask(0.35));
        assert_eq!(solid.base.alpha_mode, AlphaMode::Opaque);
    }

    #[test]
    fn leaves_keep_the_original_detail_for_late_loading() {
        let mut sources = Assets::<GltfMaterial>::default();
        let mut images = Assets::<Image>::default();
        let normal = images.add(Image::default());
        let source = sources.add(GltfMaterial {
            alpha_mode: AlphaMode::Mask(0.5),
            double_sided: true,
            normal_map_texture: Some(normal.clone()),
            ..default()
        });
        // The frame budget already removed detail from the shared standard material.
        let mut standard = Assets::<StandardMaterial>::default();
        let stripped = standard.add(StandardMaterial::default());
        let mut converted = Converted::default();
        converted.standard.insert(source.id(), stripped.clone());
        let tree = tree();
        let piece = Piece { mesh: Handle::default(), material: Some(source.clone()), place: Transform::IDENTITY };
        let slots = std::slice::from_ref(&source);
        let asked = |forward| Asked::new(&tree, (Some(&Leaf::BROAD), None, None), forward, slots, &sources);
        assert!(asked(false).leaf(&piece).is_none(), "no leaf plugin");
        let leaf = asked(true).leaf(&piece).expect("a leaf");
        assert_eq!(leaf.base.normal_map_texture.as_ref(), Some(&normal));
        assert_eq!(converted.standard(&asked(true), &piece, &mut standard), stripped);
    }

    /// A tree of a trunk, on the first slot, and of leaves, on the second.
    struct Grove {
        models: Assets<Mesh>,
        images: Assets<Image>,
        sources: Assets<GltfMaterial>,
        slots: [Handle<GltfMaterial>; 2],
        scatter: Scatter,
        variants: Vec<Vec<Piece>>,
        materials: Assets<StandardMaterial>,
        leaves: Assets<LeafMaterial>,
        shown: Assets<PictureMaterial>,
        workshop: Workshop,
        converted: Converted,
    }

    impl Grove {
        fn new() -> Self {
            let (mut models, mut sources) = (Assets::default(), Assets::<GltfMaterial>::default());
            let blended = GltfMaterial { double_sided: true, alpha_mode: AlphaMode::Blend, ..default() };
            let slots = [GltfMaterial::default(), blended].map(|source| sources.add(source));
            let meshes = [Mesh::from(Cuboid::new(0.2, 5.0, 0.2)), leaves(400)];
            let pieces = meshes.into_iter().zip(&slots).map(|(mesh, slot)| Piece {
                mesh: models.add(mesh),
                material: Some(slot.clone()),
                place: Transform::IDENTITY,
            });
            let variants = vec![pieces.collect()];
            Self {
                models,
                images: default(),
                sources,
                slots,
                scatter: Scatter { using: Use::Whole, opaque: true, ..tree() },
                variants,
                materials: default(),
                leaves: default(),
                shown: default(),
                workshop: default(),
                converted: default(),
            }
        }

        /// As the system does, waiting for what other threads make: seconds of
        /// work where nothing is optimised, more where they are busy.
        fn dress(&mut self, beside: Beside) -> std::sync::Arc<Vec<Variant>> {
            let Self { models, images, sources, slots, scatter, variants, workshop, converted, .. } = self;
            let asked = Asked::new(scatter, beside, true, slots, sources);
            let start = std::time::Instant::now();
            while start.elapsed() < WAIT {
                workshop.collect(|_| true, models, images, |_| false);
                if let Some(made) = workshop.of(variants, &asked, &converted.levels, models, images) {
                    let (materials, leaves, shown) = (&mut self.materials, &mut self.leaves, &mut self.shown);
                    return workshop.dressed(&asked, || {
                        asked.dress(variants, &made, converted, Stores { models, materials, leaves, shown })
                    });
                }
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            panic!("the model is still waited for");
        }
    }

    /// The meshes of the crown of 400 leaves, of which 32 stay at any
    /// distance: the last of [`SHARES`] would leave eight.
    const STAGES: usize = 1 + 3;

    fn is_leaf(stage: &Stage) -> bool {
        matches!(stage.material, ScatterMaterial::Leaf(_))
    }

    #[test]
    fn scatters_that_ask_for_the_same_share_what_they_are_drawn_with() {
        let mut grove = Grove::new();
        let broad = grove.dress((Some(&Leaf::BROAD), None, None));
        let [trunk, crown] = &broad[0].looks[..] else { panic!("two meshes") };
        assert_eq!((trunk.stages.len(), crown.stages.len()), (3, STAGES));
        assert!(trunk.solid && !crown.solid);
        assert!(trunk.stages.iter().chain(&crown.stages).all(is_leaf), "the trunk stands in the crown's shade");
        let made = (grove.leaves.len(), grove.models.len());
        grove.scatter.places = vec![Transform::from_xyz(9.0, 0.0, 0.0)];
        assert!(std::sync::Arc::ptr_eq(&broad, &grove.dress((Some(&Leaf::BROAD), None, None))), "wherever they stand");
        assert_eq!((grove.leaves.len(), grove.models.len()), made);
        let another = |other: &[Variant]| {
            let stages = &other[0].looks[1].stages;
            assert_ne!(stages[0].material.id(), crown.stages[0].material.id());
            assert_eq!(stages[1].mesh, crown.stages[1].mesh, "the same meshes, another light");
        };
        another(&grove.dress((Some(&Leaf::NEEDLE), None, None)));
        grove.scatter.shadows = false;
        another(&grove.dress((Some(&Leaf::BROAD), None, None)));
        assert_eq!(grove.models.len(), made.1);
    }

    #[test]
    fn what_is_kept_whole_beside_a_leaf_only_gives_way_to_a_picture() {
        let mut grove = Grove::new();
        let keep = KeepGeometry(vec![0, 1, 7]);
        let kept = grove.dress((Some(&Leaf::BROAD), Some(&keep), None));
        for (look, piece) in kept[0].looks.iter().zip(&grove.variants[0]) {
            let [stage] = &look.stages[..] else { panic!("one mesh at any distance") };
            assert!(is_leaf(stage) && stage.mesh == piece.mesh);
            assert_eq!(stage.range.as_ref().map(|range| range.end_margin.clone()), Some(450.0..500.0));
        }
        assert_eq!(grove.models.len(), 2, "nothing is made that nothing shows");
        let told = |grove: &Grove| {
            let crown = grove.models.get(&grove.variants[0][1].mesh).expect("the crown");
            crown.contains_attribute(lod::ATTRIBUTE_PIECE)
        };
        assert!(!told(&grove));
        let pictured = grove.dress((Some(&Leaf::BROAD), Some(&keep), Some(&Pictures::default())));
        assert!(pictured[0].portrait.as_ref().is_some_and(|portrait| portrait.passes));
        assert!(pictured[0].looks.iter().all(|look| look.stages.len() == 1));
        assert!(told(&grove), "its leaves go one by one while the picture comes");
        // Another slot is not kept.
        let keep = KeepGeometry(vec![0]);
        let thinned = grove.dress((Some(&Leaf::BROAD), Some(&keep), None));
        assert_eq!(thinned[0].looks.iter().map(|look| look.stages.len()).collect::<Vec<_>>(), [1, STAGES]);
    }

    #[test]
    fn a_few_leaves_beside_a_crown_stay_until_its_picture_is_there() {
        let mut grove = Grove::new();
        let (mesh, material) = (grove.models.add(leaves(20)), Some(grove.slots[1].clone()));
        grove.variants[0].push(Piece { mesh, material, place: Transform::IDENTITY });
        let tree = grove.dress((Some(&Leaf::BROAD), None, Some(&Pictures::default())));
        assert!(tree[0].portrait.as_ref().is_some_and(|portrait| portrait.passes));
        let looks = &tree[0].looks;
        assert!(looks.iter().flat_map(|look| &look.stages).all(is_leaf));
        assert_eq!([0, 1, 2].map(|i| looks[i].solid), [true, false, true], "trunk, crown, a few leaves");
    }

    #[test]
    fn what_a_leaf_cannot_light_keeps_its_steps() {
        let mut grove = Grove::new();
        // Blended, as the model has them.
        grove.scatter.opaque = false;
        let blended = grove.dress((Some(&Leaf::BROAD), None, None));
        let [trunk, crown] = &blended[0].looks[..] else { panic!("two meshes") };
        assert_eq!([trunk, crown].map(|look| look.stages.len()), [3, 3]);
        assert!(!trunk.stages.iter().chain(&crown.stages).any(is_leaf));
        assert_eq!(grove.models.len(), 2 + 3, "their coarser meshes, of which a box has one, and no others");
        // The same model beside it, opaque: its leaves thin one by one.
        grove.scatter.opaque = true;
        let lit = grove.dress((Some(&Leaf::BROAD), None, None));
        assert_eq!(lit[0].looks[1].stages.len(), STAGES);
        assert!(lit[0].looks[1].stages.iter().all(is_leaf));
    }

    #[test]
    fn pictures_need_no_leaf() {
        let mut grove = Grove::new();
        let pictured = grove.dress((None, None, Some(&Pictures::default())));
        let portrait = pictured[0].portrait.as_ref().expect("a picture");
        assert!(!portrait.passes && matches!(portrait.stage.material, ScatterMaterial::Picture(_)));
        assert!(pictured[0].looks.iter().all(|look| look.stages.len() == 3 && !look.stages.iter().any(is_leaf)));
        assert_eq!(grove.leaves.len(), 0);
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

    #[test]
    fn a_coarser_mesh_takes_over_where_its_pieces_are_those_left() {
        const FAR: f32 = 500.0;
        let law = lod::Thinning {
            start: FAR * THINNED_ENDS[0] * SHARES[0].sqrt(),
            least: SHARES[SHARES.len() - 1],
            fade: FADE,
            growth: 0.9,
        };
        let coarser = shares(law.least).into_iter().map(|share| (Handle::default(), share)).collect();
        let thinning = lod::Thinning { start: 0.0, ..law };
        let foliage = Foliage { whole: None, within: (Vec3::ZERO, Vec3::ONE), thinning, coarser };
        let mut leaves = Assets::default();
        let own = Leaf::BROAD.material(StandardMaterial::default());
        let stages = thinned_stages(&Handle::default(), &foliage, &own, FAR, &mut leaves);
        let ranges: Vec<_> = stages.iter().map(|stage| stage.range.clone().expect("seen up to a distance")).collect();
        assert_eq!(ranges.len(), 1 + SHARES.len());
        assert_eq!(ranges[0].start_margin, 0.0..0.0, "from the eye on");
        assert_eq!(ranges[SHARES.len()].end_margin, FAR * 0.9..FAR, "to where the scatter ends");
        for (finer, coarser) in ranges.iter().zip(&ranges[1..]) {
            assert_eq!(finer.end_margin, coarser.start_margin, "one or the other");
            assert!(finer.end_margin.is_empty(), "at once");
        }
        assert!((ranges[0].end_margin.end - FAR * THINNED_ENDS[0]).abs() < 1e-3, "the first where it always was");
        for (i, stage) in stages.iter().enumerate() {
            let ScatterMaterial::Leaf(material) = &stage.material else { panic!("a leaf's material") };
            let [start, least, fade, grown] = leaves.get(material).expect("made").extension.law();
            assert_eq!([start, least, fade], [law.start, law.least, law.fade]);
            // The whole mesh has its own size; the others that of the
            // pieces where they take over, for the shader not to grow them twice.
            let here = if i == 0 { 1.0 } else { law.others(law.share(ranges[i].start_margin.start)) };
            assert!((grown - here).abs() < 1e-3, "mesh {i}: {grown} for {here}");
        }
        // As far as there are numbers: the shader squares the start over how far
        // the eye is, a millimetre at least, and doubles that.
        for far in [f32::MAX, f32::INFINITY] {
            let stages = thinned_stages(&Handle::default(), &foliage, &own, far, &mut leaves);
            let ScatterMaterial::Leaf(material) = &stages[0].material else { panic!("a leaf's material") };
            let [start, ..] = leaves.get(material).expect("made").extension.law();
            assert!((2.0 * (start / 1e-3).powi(2)).is_finite(), "{far}: {start}");
        }
    }

    /// Seen from the end of the range before to `to`, fading over its last tenth.
    fn faded(from: f32, to: f32) -> Stage {
        let start_margin = from * 0.9..from;
        let range = VisibilityRange { start_margin, end_margin: to * 0.9..to, use_aabb: false };
        Stage { mesh: Handle::default(), material: ScatterMaterial::Standard(Handle::default()), range: Some(range) }
    }

    #[test]
    fn the_last_stage_before_a_picture_gives_way_to_it() {
        let stages = [faded(0.0, 20.0), faded(20.0, 60.0), faded(60.0, 200.0)];
        let ends = |over: Range<f32>| -> Vec<Range<f32>> {
            until(&stages, Some(&over)).into_iter().map(|stage| stage.range.expect("a range").end_margin).collect()
        };
        assert_eq!(ends(100.0..110.0), [18.0..20.0, 54.0..60.0, 100.0..110.0]);
        assert_eq!(ends(40.0..44.0), [18.0..20.0, 40.0..44.0]);
        // Where two stages give way to one another, the first goes on.
        assert_eq!(ends(57.0..63.0), [18.0..20.0, 57.0..63.0]);
        assert_eq!(ends(10.0..11.0), [10.0..11.0]);
        assert_eq!(ends(0.0..0.0), [], "a picture from the eye on");
        let always = Stage { range: None, ..stages[0].clone() };
        let range = until(&[always], Some(&(40.0..44.0)))[0].range.clone().expect("a range");
        assert_eq!((range.start_margin, range.end_margin), (0.0..0.0, 40.0..44.0));
        assert!(until(&stages, None).iter().zip(&stages).all(|(seen, stage)| seen.range == stage.range));
    }

    #[test]
    fn places_of_many_sizes_share_a_few_ranges() {
        let from = |from: f32| Portrait { stage: faded(0.0, 1.0), stands: Vec3::ZERO, from, passes: true };
        let portrait = from(80.0);
        let mut ranges = Vec::new();
        for i in 0..2000 {
            let size = 0.5 * 4f32.powf(i as f32 / 1999.0);
            let place = Transform::from_scale(Vec3::new(size, -size, 0.0));
            let over = portrait.over(size_of(&place), None).expect("without end");
            assert!((over.start / (80.0 * size)).log2().abs() < 0.0626, "{size}: {over:?}");
            assert!((over.end / over.start - 1.1).abs() < 1e-5);
            if !ranges.contains(&over) {
                ranges.push(over);
            }
        }
        assert!(ranges.len() <= 17, "{}", ranges.len());
        // Seen no further than about there: the meshes stay.
        assert!(portrait.over(1.0, Some(100.0)).is_some());
        assert!(portrait.over(1.0, Some(97.0)).is_none());
        for (never, far) in
            [f32::INFINITY, f32::NAN, f32::MAX].into_iter().flat_map(|v| [(v, None), (v, Some(f32::INFINITY))])
        {
            let start = Pictures { from: Some(never), ..default() }.start(10.0);
            assert!(from(start).over(1.0, far).is_none(), "the meshes stay");
        }
        assert_eq!(Pictures { from: Some(-5.0), ..default() }.start(10.0), 0.0, "from the eye on");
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

    /// An app whose files are a model and its buffer, `tree.bin`.
    fn from_memory(model: &str, buffer: Vec<u8>) -> App {
        use bevy::asset::io::{
            AssetSourceBuilder, AssetSourceId,
            memory::{Dir, MemoryAssetReader},
        };
        let files = Dir::default();
        files.insert_asset_text(std::path::Path::new("tree.gltf"), model);
        files.insert_asset(std::path::Path::new("tree.bin"), buffer);
        let reader = move || Box::new(MemoryAssetReader { root: files.clone() }) as _;
        let mut app = App::new();
        app.register_asset_source(AssetSourceId::Default, AssetSourceBuilder::new(reader));
        app
    }

    /// The model of [`from_memory`], at one place.
    fn one(app: &App) -> Scatter {
        Scatter {
            model: app.world().resource::<AssetServer>().load("tree.gltf"),
            places: vec![Transform::IDENTITY],
            using: Use::Whole,
            within: None,
            shadows: false,
            lods: false,
            tint: None,
            opaque: false,
            lit_as_ground: false,
        }
    }

    /// An app that draws nothing, and one tree with what stands `beside` it.
    fn planted(model: &str, buffer: Vec<u8>, beside: impl Bundle) -> (App, Entity) {
        let mut app = from_memory(model, buffer);
        app.add_plugins((MinimalPlugins, AssetPlugin::default(), ImagePlugin::default(), bevy::mesh::MeshPlugin))
            .init_asset::<Shader>()
            .init_asset::<StandardMaterial>()
            .add_plugins((bevy::gltf::GltfPlugin::default(), PropsPlugin, LeafPlugin));
        app.finish();
        app.cleanup();
        let none = bevy::image::CompressedImageFormats::NONE;
        app.register_asset_loader(bevy::image::ImageLoader::new(none));
        let tree = (one(&app), beside);
        let tree = app.world_mut().spawn(tree).id();
        // The copies that get pipelines ready go once an eye has had them.
        app.world_mut().spawn(Camera3d::default());
        (app, tree)
    }

    /// The same, run until the tree is placed.
    fn placed(model: &str) -> (App, Entity) {
        let (mut app, tree) = planted(model, Vec::new(), ());
        run(&mut app, |world| world.get::<Scattered>(tree).is_some());
        (app, tree)
    }

    /// As long as a busy machine takes to make a model ready, and longer.
    const WAIT: std::time::Duration = std::time::Duration::from_secs(300);

    /// Runs an app until something is so.
    fn run(app: &mut App, until: impl Fn(&World) -> bool) {
        let start = std::time::Instant::now();
        while start.elapsed() < WAIT {
            app.update();
            if until(app.world()) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        panic!("it is waited for still");
    }

    /// How many pictures are placed, but for the copies that get pipelines ready.
    fn shown(app: &mut App) -> usize {
        let world = app.world_mut();
        world.query_filtered::<(), (With<MeshMaterial3d<PictureMaterial>>, With<Level>)>().iter(world).count()
    }

    /// The file and the buffer of a model of meshes, each with its place and the
    /// text of its material.
    fn file_of(parts: &[(Mesh, Vec3, String)]) -> (String, Vec<u8>) {
        let (mut buffer, mut views, mut accessors) = (Vec::new(), Vec::new(), Vec::new());
        let mut add = |bytes: Vec<u8>, count: usize, kind: &str| {
            let (at, size) = (buffer.len(), bytes.len());
            views.push(format!(r#"{{"buffer": 0, "byteOffset": {at}, "byteLength": {size}}}"#));
            accessors.push(format!(r#"{{"bufferView": {}, "count": {count}, {kind}}}"#, accessors.len()));
            buffer.extend(bytes);
            accessors.len() - 1
        };
        let bytes = |all: &[[f32; 3]]| all.as_flattened().iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>();
        let (mut meshes, mut nodes, mut materials) = (Vec::new(), Vec::new(), Vec::new());
        for (i, (mesh, Vec3 { x, y, z }, material)) in parts.iter().enumerate() {
            let corners: Vec<u32> = mesh.indices().unwrap().iter().map(|i| i as u32).collect();
            let indices = corners.iter().flat_map(|i| i.to_le_bytes()).collect();
            let indices = add(indices, corners.len(), r#""componentType": 5125, "type": "SCALAR""#);
            let mut attributes = Vec::new();
            for (name, attribute) in [("POSITION", Mesh::ATTRIBUTE_POSITION), ("NORMAL", Mesh::ATTRIBUTE_NORMAL)] {
                let Some(told) = mesh.attribute(attribute).and_then(|told| told.as_float3()) else { continue };
                let kind = r#""componentType": 5126, "type": "VEC3", "min": [-9, -9, -9], "max": [9, 9, 9]"#;
                attributes.push(format!(r#""{name}": {}"#, add(bytes(told), told.len(), kind)));
            }
            let attributes = attributes.join(", ");
            meshes.push(format!(
                r#"{{"primitives": [{{"attributes": {{{attributes}}}, "indices": {indices}, "material": {i}}}]}}"#
            ));
            nodes.push(format!(r#"{{"mesh": {i}, "translation": [{x}, {y}, {z}]}}"#));
            materials.push(material.clone());
        }
        let size = buffer.len();
        let [views, accessors, meshes, nodes, materials] =
            [views, accessors, meshes, nodes, materials].map(|all| all.join(", "));
        let file = format!(
            r#"{{"asset": {{"version": "2.0"}}, "meshes": [{meshes}], "accessors": [{accessors}],
            "bufferViews": [{views}], "buffers": [{{"byteLength": {size}, "uri": "tree.bin"}}],
            "nodes": [{nodes}], "materials": [{materials}]}}"#
        );
        (file, buffer)
    }

    #[test]
    fn a_tree_is_waited_for_until_it_can_give_way_to_its_picture() {
        // A trunk, and a crown that hangs half a metre aside.
        let dull = r#"{"pbrMetallicRoughness": {"metallicFactor": 0}}"#.to_string();
        let leaf = r#"{"pbrMetallicRoughness": {"metallicFactor": 0}, "doubleSided": true, "alphaMode": "MASK"}"#;
        let (file, buffer) = file_of(&[
            (Cuboid::new(0.2, 5.0, 0.2).into(), Vec3::ZERO, dull),
            (leaves(400), Vec3::X * 0.5, leaf.to_string()),
        ]);
        let pictures = Pictures { from: Some(30.0), ..default() };
        let (mut app, tree) = planted(&file, buffer, (Leaf::BROAD, pictures));
        let mut scatter = app.world_mut().get_mut::<Scatter>(tree).expect("the tree");
        (scatter.within, scatter.lods) = (Some(500.0), true);
        run(&mut app, |world| {
            let placed = world.get::<Scattered>(tree).is_some();
            assert_eq!(world.resource::<Waiting>().0, usize::from(!placed), "waited for until it is there");
            placed
        });
        let mut last: [Option<(VisibilityRange, Level)>; 3] = default();
        let mut drawn = app.world_mut().query::<(
            &VisibilityRange,
            &Level,
            &Transform,
            &Aabb,
            Has<MeshMaterial3d<PictureMaterial>>,
            Has<MeshMaterial3d<LeafMaterial>>,
        )>();
        for (range, level, place, own, picture, leaf) in drawn.iter(app.world()) {
            assert_ne!(picture, leaf);
            assert!(own.half_extents.min_element() > 0.0);
            // The trunk stands at the place, the crown and the picture aside.
            let aside = usize::from(place.translation.x != 0.0);
            let kind = if picture { 2 } else { aside };
            assert_eq!(place.translation, Vec3::new(0.5 * aside as f32, 0.0, 0.0));
            assert!(level.index < level.of);
            if last[kind].as_ref().is_none_or(|(_, seen)| seen.index < level.index) {
                last[kind] = Some((range.clone(), *level));
            }
        }
        let [trunk, crown, picture] = last.map(|last| last.expect("there"));
        assert_eq!(crown.0.end_margin, 30.0..33.0, "its leaves go one by one");
        assert_eq!(picture.0.start_margin, crown.0.end_margin, "while the picture comes");
        assert_eq!(picture.0.end_margin, 450.0..500.0);
        let Range { start, end } = trunk.0.end_margin;
        assert!(start > 33.5 && start < 33.6 && end == start + 1.5, "once it is there from wherever the eye is");
        for (_, level) in [&trunk, &crown] {
            assert_eq!(level.index + 2, level.of, "the last before the picture");
        }
        assert_eq!(picture.1.index + 1, picture.1.of);

        app.world_mut().despawn(tree);
        run(&mut app, |world| {
            let left =
                world.resource::<Assets<PictureMaterial>>().len() + world.resource::<Assets<LeafMaterial>>().len();
            left + world.resource::<Converted>().levels.len() == 0
        });
        assert!(app.world().resource::<Workshop>().is_empty(), "what was made of it goes with it");
    }

    /// Coloured knobs on a black ball of the size of a crown: each is where the
    /// meshes have it, and as large, for an eye as near as pictures start, at the
    /// height of a walker and on hills, that sees none of the sides the pictures
    /// are from.
    #[test]
    #[ignore = "requires the SwiftShader Vulkan CPU ICD"]
    fn a_picture_shows_each_part_where_the_meshes_do() {
        const SIZE: u32 = 256;
        const MIDDLE: Vec3 = Vec3::new(0.0, 2.5, 0.0);
        // The way that is so many degrees up and round.
        let way =
            |up: f32, round: f32| Quat::from_euler(EulerRot::YXZ, round.to_radians(), -up.to_radians(), 0.0) * Vec3::Z;
        let colours =
            [Vec3::X, Vec3::Y, Vec3::Z, Vec3::new(1.0, 1.0, 0.0), Vec3::new(0.0, 1.0, 1.0), Vec3::new(1.0, 0.0, 1.0)];
        let mut n = 0.0;
        let knobs = colours.map(|colour| {
            n += 1.0;
            (way(60.0 - n * 9.0, n * 137.5), colour)
        });
        let ball = |radius: f32, place: Vec3, Vec3 { x, y, z }: Vec3| {
            let material = format!(
                r#"{{"pbrMetallicRoughness": {{"metallicFactor": 0, "baseColorFactor": [{x}, {y}, {z}, 1]}}}}"#
            );
            (Sphere::new(radius).mesh().ico(8).unwrap(), place, material)
        };
        let parts = knobs.map(|(way, colour)| ball(0.2, MIDDLE + way * 2.0, colour));
        let parts: Vec<_> = parts.into_iter().chain([ball(2.0, MIDDLE, Vec3::ZERO)]).collect();
        let (file, buffer) = file_of(&parts);
        let gltf = bevy::gltf::GltfPlugin::default();
        let mut app = support::software_view(from_memory(&file, buffer), (gltf, PropsPlugin, LeafPlugin));
        app.insert_resource(GlobalAmbientLight { brightness: 20_000.0, ..default() });
        let (target, eye) = support::eye(app.world_mut(), UVec2::splat(SIZE), FAR, 2.6);
        // Where the light of a colour is in the middle, and how much there is.
        let found = |image: &Image, colour: Vec3| -> (Vec2, f32) {
            let pixels = (0..SIZE).flat_map(|y| (0..SIZE).map(move |x| (x, y)));
            let own = pixels.map(|(x, y)| {
                let light = support::at(image, x, y);
                let near = light.normalize_or_zero().dot(colour.normalize()) > 0.97;
                Vec3::new(x as f32, y as f32, 1.0) * if near { light.length() } else { 0.0 }
            });
            let sum: Vec3 = own.sum();
            (sum.xy() / sum.z, sum.z)
        };
        // How far up and round the eye is; 4 m are 124 texels.
        const FAR: f32 = 40.0;
        const TEXEL: f32 = 0.035;
        let views = [(3.0, 11.0), (25.0, 100.0), (25.0, 191.0), (35.0, 281.0), (60.0, 30.0), (70.0, 200.0)];
        let mut drawn = |pictures: bool| {
            let tree = Scatter { within: Some(500.0), ..one(&app) };
            let tree = app.world_mut().spawn(tree).id();
            if pictures {
                app.world_mut().entity_mut(tree).insert(Pictures { from: Some(0.0), ..default() });
            }
            run(&mut app, |world| world.get::<Scattered>(tree).is_some());
            assert_eq!(shown(&mut app), usize::from(pictures));
            let images = views.map(|(up, round): (f32, f32)| {
                let place = Transform::from_translation(MIDDLE + way(up, round) * FAR).looking_at(MIDDLE, Vec3::Y);
                app.world_mut().entity_mut(eye).insert(place);
                support::shoot(&mut app, &target)
            });
            app.world_mut().despawn(tree);
            images
        };
        let [meshes, pictures] = [false, true].map(&mut drawn);
        let mut off = Vec::new();
        for ((up, round), (meshes, pictures)) in views.into_iter().zip(meshes.iter().zip(&pictures)) {
            // Those that the eye sees well.
            for (knob, colour) in knobs.into_iter().filter(|(knob, _)| knob.dot(way(up, round)) > 0.65) {
                let [mesh, picture] = [meshes, pictures].map(|image| found(image, colour));
                let (own, light) = (mesh.0.distance(picture.0) * 5.2 / SIZE as f32 / TEXEL, picture.1 / mesh.1);
                println!(
                    "{up}° up, turned {round}°, the knob at {knob:.2}: {own:.2} texels off, {light:.3} of its light"
                );
                assert!(mesh.1 > 1.0 && (0.65..1.15).contains(&light), "{light} of the knob's light");
                off.push(own);
            }
        }
        let mean = off.iter().sum::<f32>() / off.len() as f32;
        println!("{mean:.2} texels off on the mean of {}", off.len());
        assert!(off.len() > 10 && mean < 0.5, "{mean}");
        assert!(off.iter().all(|off| *off < 2.0), "{off:?}");
    }

    /// The eye looks along the rays, away from the sun or at it, and sees a crown
    /// aside that a cascade of the shadow map starts or ends in: its meshes and
    /// its picture are as bright as without that map, which cannot tell leaves
    /// apart so far off, and dark when a hill is before the sun.
    #[test]
    #[ignore = "requires the SwiftShader Vulkan CPU ICD"]
    fn a_crown_keeps_its_own_shade_where_a_cascade_starts_or_ends() {
        use bevy::{
            camera::{ShadowLodOrigin, visibility::RenderLayers},
            light::{CascadeShadowConfigBuilder, DirectionalLightShadowMap},
        };

        const SIZE: u32 = 512;
        // From 32 to 40 m the second takes the place of the first.
        let cascades = CascadeShadowConfigBuilder {
            num_cascades: 2,
            first_cascade_far_bound: 40.0,
            maximum_distance: 80.0,
            overlap_proportion: 0.2,
            ..default()
        };
        let leaf = r#"{"pbrMetallicRoughness": {"metallicFactor": 0, "baseColorFactor": [0.2, 0.4, 0.1, 1]},
            "doubleSided": true, "alphaMode": "MASK"}"#;
        let even = crate::shade::tests::ball(3000, 2.0, 0.12);
        // Most of its leaves are far from the middle of its box.
        let mut lopsided = even.clone();
        lopsided.merge(&crate::sides::tests::sheet(Vec3::Z * 5.0, Vec3::Z, 2.0)).expect("the same attributes");
        let away = [32.0, 32.5, 33.0, 33.5, 34.0].map(|deep| (deep, Vec3::Z));
        let towards = [38.5, 39.5, 41.0, 78.0, 79.0, 80.0, 81.3].map(|deep| (deep, Vec3::NEG_Z));
        let both = [&away[..], &towards].concat();
        /// A crown, and how it is seen.
        struct Way<'a> {
            name: &'a str,
            crown: &'a Mesh,
            /// From where on the picture stands, and whether it is what the eye sees.
            from: f32,
            picture: bool,
            casts: bool,
            /// How far aside it is, for a metre before the eye; how far before
            /// it, and where the sun is.
            aside: f32,
            at: &'a [(f32, Vec3)],
            /// How much of the light may be missing or too much.
            off: f32,
        }
        let leaves = Way {
            name: "leaves",
            crown: &even,
            from: 400.0,
            picture: false,
            casts: true,
            aside: 0.73,
            at: &both,
            off: 0.05,
        };
        let picture = Way { name: "a picture", from: 0.0, picture: true, off: 0.01, ..leaves };
        let ways = [
            // Where the first cascade gives way to the second, then where that ends.
            Way { name: "a picture that comes near by", from: 40.0, off: 0.05, ..picture },
            Way { name: "a picture that comes far off", from: 96.0, off: 0.05, ..picture },
            Way { name: "a picture that comes, without a shadow", from: 40.0, casts: false, ..picture },
            Way { name: "a lopsided picture", crown: &lopsided, ..picture },
            Way { name: "leaves that cast no shadow", casts: false, off: 0.01, ..leaves },
            Way { name: "leaves near the rays", aside: 0.07, at: &away, ..leaves },
            picture,
            leaves,
        ];
        let mut wrong = Vec::new();
        for Way { name, crown, from, picture, casts, aside, at, off } in ways {
            let (file, buffer) = file_of(&[(crown.clone(), Vec3::ZERO, leaf.to_string())]);
            let gltf = bevy::gltf::GltfPlugin::default();
            let mut app = support::software_view(from_memory(&file, buffer), (gltf, PropsPlugin, LeafPlugin));
            let (target, eye) = support::eye(app.world_mut(), UVec2::splat(SIZE), 1.0, 1.0);
            app.world_mut().entity_mut(eye).insert(ShadowLodOrigin);
            let tree = Scatter { within: Some(500.0), shadows: casts, ..one(&app) };
            let tree = app.world_mut().spawn((tree, Leaf::BROAD, Pictures { from: Some(from), ..default() })).id();
            run(&mut app, |world| world.get::<Scattered>(tree).is_some());
            assert_eq!(shown(&mut app), 1);
            let world = app.world_mut();
            // What the eye does not see still casts its shadow.
            let mut unseen = world.query_filtered::<(Entity, Has<MeshMaterial3d<PictureMaterial>>), With<Level>>();
            let unseen: Vec<_> = unseen.iter(world).filter(|(_, is)| *is != picture).map(|(part, _)| part).collect();
            for part in unseen {
                world.entity_mut(part).insert(RenderLayers::layer(1));
            }
            world.insert_resource(DirectionalLightShadowMap { size: 1024 });
            let sun = DirectionalLight { illuminance: 100_000.0, ..default() };
            let sun = world.spawn((sun, cascades.build(), RenderLayers::from_layers(&[0, 1]))).id();
            let hill = world.resource_mut::<Assets<Mesh>>().add(Cuboid::new(16.0, 16.0, 1.0));
            let solid = world.resource_mut::<Assets<StandardMaterial>>().add(Color::BLACK);
            let hill = world.spawn((Mesh3d(hill), MeshMaterial3d(solid))).id();
            // The light of what the eye sees, `deep` before it.
            let mut light = |deep: f32, l: Vec3, maps: bool, shaded: bool| {
                let mut sun = app.world_mut().entity_mut(sun);
                sun.insert(Transform::IDENTITY.looking_to(-l, Vec3::Y));
                sun.get_mut::<DirectionalLight>().expect("the sun").shadow_maps_enabled = maps;
                let seen = if shaded { Visibility::Visible } else { Visibility::Hidden };
                app.world_mut().entity_mut(hill).insert((Transform::from_translation(l * 90.0), seen));
                app.world_mut().entity_mut(eye).insert(Transform::from_xyz(-aside * deep, 0.0, deep));
                let image = support::shoot(&mut app, &target);
                let pixels = (0..SIZE).flat_map(|y| (0..SIZE).map(move |x| (x, y)));
                pixels.map(|(x, y)| support::at(&image, x, y).element_sum()).sum::<f32>()
            };
            // The meshes are still there, and their picture is already.
            let coming = |deep: f32| (from..from * 1.1).contains(&(deep * (1.0 + aside * aside).sqrt()));
            let there = |(deep, _): &(f32, Vec3)| !picture || from == 0.0 || coming(*deep);
            for (deep, l) in at.iter().copied().filter(there) {
                let (own, with) = (light(deep, l, false, false), light(deep, l, true, false));
                let told =
                    format!("{name} {deep} m off, sun at {l}: {:.4} of the {own:.1} without shadow maps", with / own);
                println!("{told}");
                if own < 0.2 || (with / own - 1.0).abs() > off {
                    wrong.push(told);
                }
            }
            for (deep, l) in away.into_iter().filter(there) {
                let shaded = light(deep, l, true, true) / light(deep, l, true, false);
                let told = format!("{name} {deep} m off: a hill behind the eye leaves {shaded:.4}");
                println!("{told}");
                if shaded > 0.04 {
                    wrong.push(told);
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:#?}");
    }

    #[test]
    fn a_model_without_one_of_its_textures_is_not_waited_for() {
        let (app, tree) = placed(
            r#"{"asset": {"version": "2.0"}, "images": [{"uri": "lost.jpg"}], "textures": [{"source": 0}],
            "materials": [{"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}]}"#,
        );
        let model = &app.world().get::<Scatter>(tree).expect("the scatter").model;
        assert!(app.world().resource::<AssetServer>().load_state(model).is_loaded(), "its own file is there");
        assert_eq!(app.world().resource::<Waiting>().0, 0);
    }

    #[test]
    fn what_is_made_of_a_model_goes_with_it() {
        let (mut app, tree) = placed(
            r#"{"asset": {"version": "2.0"}, "materials": [{}], "nodes": [{"mesh": 0}],
            "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "material": 0}]}],
            "accessors": [{"bufferView": 0, "componentType": 5126, "count": 3, "type": "VEC3",
                "min": [0, 0, 0], "max": [1, 1, 0]}],
            "bufferViews": [{"buffer": 0, "byteLength": 36}], "buffers": [{"byteLength": 36, "uri":
                "data:application/octet-stream;base64,AAAAAAAAAAAAAAAAAACAPwAAAAAAAAAAAAAAAAAAgD8AAAAA"}]}"#,
        );
        assert_eq!(app.world().resource::<Converted>().standard.len(), 1);
        app.world_mut().despawn(tree);
        run(&mut app, |world| world.resource::<Converted>().standard.is_empty());
    }

    #[test]
    fn what_only_an_animation_can_draw_is_left_out() {
        use bevy::{
            asset::RenderAssetUsages,
            mesh::{PrimitiveTopology, VertexAttributeValues, morph::MorphAttributes},
        };
        let rock = Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, vec![[0.0; 3]; 3]);
        let joints = VertexAttributeValues::Uint16x4(vec![[0; 4]; 3]);
        let animal = rock.clone().with_inserted_attribute(Mesh::ATTRIBUTE_JOINT_INDEX, joints);
        let face = rock.clone().with_morph_targets(vec![MorphAttributes::default(); 3]);
        let mut models = Assets::<Mesh>::default();
        let mut piece =
            |mesh: &Mesh| Piece { mesh: models.add(mesh.clone()), material: None, place: Transform::IDENTITY };
        let variants = vec![vec![piece(&animal)], vec![piece(&rock), piece(&face)], vec![piece(&face)]];
        let left = variants[1][0].mesh.clone();
        let still = still(variants, &models);
        assert_eq!(still.iter().map(Vec::len).collect::<Vec<_>>(), [1], "and no variant without a mesh");
        assert_eq!(still[0][0].mesh, left);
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
