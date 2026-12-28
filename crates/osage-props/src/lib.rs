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
//! model has loaded: until then it is counted among the [`Waiting`].
//!
//! The app loads models through its asset server, whose root must be the
//! manifest's content (`osage_content::root`); [`poly_haven`] names a Poly
//! Haven model there.

use std::{
    collections::{HashMap, HashSet},
    ops::Range,
};

mod bake;
pub mod carpet;
pub mod impostor;
pub mod leaf;
pub mod lod;
pub mod pictures;
mod shade;
mod sides;

use bake::Foliage;
pub use carpet::Carpet;
pub use impostor::{Woods, WoodsVariants};
pub use leaf::{Leaf, LeafMaterial};
pub use pictures::{PictureMaterial, Pictures};

use bevy::{
    asset::UntypedAssetId,
    camera::visibility::VisibilityRange,
    gltf::{Gltf, GltfMaterial, GltfMesh, GltfNode},
    light::NotShadowCaster,
    pbr::gltf::standard_material_from_gltf_material,
    prelude::*,
};

pub struct PropsPlugin;

impl Plugin for PropsPlugin {
    fn build(&self, app: &mut App) {
        app.add_plugins((leaf::LeafPlugin, pictures::PicturesPlugin))
            .init_resource::<Converted>()
            .init_resource::<bake::Bakery>()
            .init_resource::<Waiting>()
            .add_systems(Update, (scatter, pictures::settle, carpet::lay, impostor::plant, prewarm).chain())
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
    pub places: Vec<Transform>,
    pub using: Use,
    /// Seen up to this distance, metres, fading out over its last tenth;
    /// `None`: at any distance.
    pub within: Option<f32>,
    pub shadows: bool,
    /// Coarser meshes further off ([`lod`]): the whole mesh near, a
    /// simplified one further, a coarse one beyond (foliage thinned, solid
    /// things clustered). For dense models seen far away: trees, bushes, rocks.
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

/// The standard material made of each glTF material, made once; the
/// coarser meshes made of each mesh for scatters without a [`Leaf`] or
/// [`Pictures`], made once.
#[derive(Resource, Default)]
struct Converted(HashMap<AssetId<GltfMaterial>, Handle<StandardMaterial>>, HashMap<AssetId<Mesh>, Levels>);

/// The material a mesh of a scatter is drawn with.
#[derive(Clone)]
enum Skin {
    Plain(Handle<StandardMaterial>),
    Leaf(Handle<LeafMaterial>),
    Picture(Handle<PictureMaterial>),
}

impl Skin {
    fn id(&self) -> UntypedAssetId {
        match self {
            Self::Plain(material) => material.id().untyped(),
            Self::Leaf(material) => material.id().untyped(),
            Self::Picture(material) => material.id().untyped(),
        }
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
/// last share is the least left at any distance; it makes a mesh about as
/// light as the last of [`KEPT`], which takes the long pieces and the short.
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
    fn source<'a>(&self, materials: &'a Assets<GltfMaterial>) -> Option<&'a GltfMaterial> {
        self.material.as_ref().and_then(|material| materials.get(material))
    }

    /// Whether its texture cuts leaves out of it.
    fn cuts_out(&self, materials: &Assets<GltfMaterial>) -> bool {
        self.source(materials).is_some_and(|source| source.alpha_mode != AlphaMode::Opaque)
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

#[allow(clippy::too_many_arguments, clippy::type_complexity)]
fn scatter(
    mut commands: Commands,
    scatters: Query<(Entity, &Scatter, Option<&Leaf>, Option<&Pictures>), Without<Scattered>>,
    gltfs: Res<Assets<Gltf>>,
    nodes: Res<Assets<GltfNode>>,
    meshes: Res<Assets<GltfMesh>>,
    mut models: ResMut<Assets<Mesh>>,
    gltf_materials: Res<Assets<GltfMaterial>>,
    mut materials: ResMut<Assets<StandardMaterial>>,
    mut leaves: ResMut<Assets<LeafMaterial>>,
    mut shown: ResMut<Assets<PictureMaterial>>,
    mut images: ResMut<Assets<Image>>,
    mut converted: ResMut<Converted>,
    mut bakery: ResMut<bake::Bakery>,
    mut waiting: ResMut<Waiting>,
    drawn: Query<&Mesh3d>,
    server: Res<AssetServer>,
) {
    bakery.collect(&gltfs, &mut models, &mut images, |mesh| drawn.iter().any(|drawn| drawn.id() == mesh));
    // What was made of a model goes with it: those still drawn hold their own.
    converted.0.retain(|id, _| gltf_materials.contains(*id));
    converted.1.retain(|id, _| models.contains(*id));
    waiting.0 = 0;
    for (entity, scatter, leaf, pictured) in &scatters {
        // Placed once whole, textures and all: nothing appears white first.
        if server.recursive_dependency_load_state(&scatter.model).is_failed() {
            warn!("a model did not load: {:?}", server.get_path(&scatter.model));
            commands.entity(entity).insert(Scattered);
            continue;
        }
        if !server.is_loaded_with_dependencies(&scatter.model) {
            waiting.0 += 1;
            continue;
        }
        let Some(variants) = gltfs.get(&scatter.model).and_then(|gltf| pieces(gltf, &nodes, &meshes, scatter.using))
        else {
            continue;
        };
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
            // Nothing that is drawn changes: no need to send it again.
            if let Some(mesh) = models.get_mut_untracked(&piece.mesh) {
                bake::boxed(mesh);
            }
        }
        // Blades lit as the ground have its normals, not their own.
        let leaf = leaf.filter(|_| !scatter.lit_as_ground);
        if pictured.is_some() && scatter.lit_as_ground {
            warn_once!("no pictures of what is lit as the ground: {:?}", server.get_path(&scatter.model));
        }
        let pictured = pictured.filter(|_| !scatter.lit_as_ground);
        let made = if leaf.is_some() || pictured.is_some() {
            let wanted = bake::Wanted::new(scatter, leaf.is_some(), pictured.is_some());
            let made = bakery.of(wanted, &variants, scatter, (&models, &gltf_materials, &images));
            if made.is_none() {
                waiting.0 += 1;
                continue;
            }
            made
        } else {
            None
        };
        let far = scatter.within;
        // The range a level is seen in, fading at both ends; from the eye on.
        let fade = |from: f32, to: f32| VisibilityRange {
            start_margin: from * 0.9..from,
            end_margin: to * 0.9..to,
            use_aabb: false,
        };
        let near = |to: f32| VisibilityRange { start_margin: 0.0..0.0, ..fade(0.0, to) };
        let mut material = |piece: &Piece| -> Handle<StandardMaterial> {
            let Some(handle) = &piece.material else { return Handle::default() };
            // A tinted, forced-opaque or ground-lit material is this
            // scatter's own: the shared one keeps the model's.
            if scatter.tint.is_some() || scatter.opaque || scatter.lit_as_ground {
                let source = gltf_materials.get(handle).cloned().unwrap_or_default();
                let mut material = finish(&source, scatter.tint, scatter.opaque);
                if scatter.lit_as_ground {
                    material.double_sided = false;
                    material.cull_mode = None;
                }
                return materials.add(material);
            }
            converted
                .0
                .entry(handle.id())
                .or_insert_with(|| {
                    let source = gltf_materials.get(handle).cloned().unwrap_or_default();
                    materials.add(finish(&source, scatter.tint, false))
                })
                .clone()
        };
        let looks: Vec<Vec<Look>> = variants
            .iter()
            .map(|pieces| {
                pieces
                    .iter()
                    .map(|p| {
                        let upright = models
                            .get(&p.mesh)
                            .filter(|m| scatter.lit_as_ground && lod::sound(m))
                            .map(|m| carpet::facing_up(m, p.place));
                        let mesh = upright.map_or_else(|| p.mesh.clone(), |m| models.add(m));
                        (mesh, material(p), p.place)
                    })
                    .collect()
            })
            .collect();
        // Each mesh with its material: how it thins, and is lit.
        let mut kinds: HashMap<(AssetId<Mesh>, AssetId<StandardMaterial>), Kind> = HashMap::new();
        let levels = scatter.lods && far.is_some();
        let mut leaves_seen = false;
        let of_piece = |piece: &Piece| {
            finish(&piece.source(&gltf_materials).cloned().unwrap_or_default(), scatter.tint, scatter.opaque)
        };
        for (piece, (mesh, own, _)) in variants.iter().flatten().zip(looks.iter().flatten()) {
            let kind = kinds.entry((mesh.id(), own.id())).or_default();
            let Some(bake::OfMesh { sheets, foliage, .. }) =
                made.as_ref().and_then(|made| made.meshes.get(&piece.mesh.id()))
            else {
                continue;
            };
            // Leaves are cut out by their texture, or are many small sheets.
            let sheets = *sheets || piece.cuts_out(&gltf_materials);
            leaves_seen |= sheets;
            kind.solid = !sheets && foliage.is_none();
            kind.foliage.clone_from(foliage);
            kind.lit = leaf
                .filter(|_| sheets || foliage.is_some())
                .map(|leaf| if sheets { leaf.material(of_piece(piece)) } else { Leaf::wood(of_piece(piece)) });
        }
        if leaf.is_some() && !leaves_seen {
            warn!("a Leaf stands beside a model without leaves: {:?}", server.get_path(&scatter.model));
        }
        if made.as_ref().is_some_and(|made| made.variants.iter().any(Option::is_none)) {
            warn!(
                "no picture of all of a model, nor a shade of its own: is a texture compressed? {:?}",
                server.get_path(&scatter.model)
            );
        }
        // A trunk stands in the shade of its crown as its leaves do.
        for (piece, (mesh, own, _)) in variants.iter().flatten().zip(looks.iter().flatten()) {
            let kind = kinds.entry((mesh.id(), own.id())).or_default();
            if leaf.is_some() && leaves_seen && kind.solid {
                kind.lit = Some(Leaf::wood(of_piece(piece)));
            }
        }
        // Each variant seen from every side: how far the sun gets into it,
        // and its picture for those who see it from far off.
        let seen = |variant: usize| made.as_ref().and_then(|made| made.variants.get(variant)?.as_ref());
        let portraits: Vec<Option<Portrait>> = looks
            .iter()
            .enumerate()
            .map(|(variant, looks)| {
                let (pictured, picture) = pictured.zip(seen(variant)?.picture.as_ref())?;
                let from = pictured.start(picture.size);
                debug!("pictures of {:?} from {from:.1} m on", server.get_path(&scatter.model));
                let by_pieces = |(mesh, own, _): &Look| {
                    let kind = &kinds[&(mesh.id(), own.id())];
                    kind.foliage.is_some() && kind.lit.is_some()
                };
                let passes = looks.iter().any(by_pieces);
                let material = picture.material.after(leaf.map_or(Vec3::ZERO, |leaf| leaf.through), passes);
                let skin = Skin::Picture(shown.add(material));
                let stage = Stage { mesh: picture.square.clone(), skin, range: None };
                Some(Portrait { stage, from, passes })
            })
            .collect();
        // Each mesh of each variant as drawn from near to far: made once for
        // all that show it, unless the model shades it where it stands.
        let mut known: HashMap<(AssetId<Mesh>, AssetId<StandardMaterial>), Vec<Stage>> = HashMap::new();
        let mut stages: Vec<Vec<Vec<Stage>>> = Vec::new();
        for (n, looks) in looks.iter().enumerate() {
            let mut variant = Vec::new();
            for (mesh, own, place) in looks {
                let key = (mesh.id(), own.id());
                if let Some(known) = known.get(&key) {
                    variant.push(known.clone());
                    continue;
                }
                let Kind { foliage, lit, .. } = kinds[&key].clone();
                let shaded = lit.is_some() && seen(n).is_some();
                let lit = lit.map(|mut lit| {
                    if let Some(seen) = seen(n) {
                        lit.extension.shade(seen.crown, seen.cells.clone(), *place);
                    }
                    lit
                });
                let own_stages = match (lit, foliage, far) {
                    (Some(lit), Some(foliage), Some(far)) if levels => {
                        thinned_stages(mesh, &foliage, &lit, far, &mut leaves)
                    }
                    (lit, foliage, far) => {
                        // Another scatter of the model may have its leaves go
                        // one by one: they are told where each stands here too.
                        let whole = foliage.as_ref().and_then(|foliage| foliage.whole.as_ref()).unwrap_or(mesh);
                        let skin = lit.map_or_else(
                            || Skin::Plain(own.clone()),
                            |mut lit| {
                                if let Some(Foliage { thinning, within, .. }) = &foliage {
                                    lit.extension.thin(*thinning, *within, 1.0);
                                }
                                Skin::Leaf(leaves.add(lit))
                            },
                        );
                        match far {
                            Some(far) if scatter.lods => {
                                let ready = made.as_ref().and_then(|made| made.meshes.get(&mesh.id())?.levels.clone());
                                let levels = ready.unwrap_or_else(|| {
                                    let of = converted.1.entry(mesh.id()).or_insert_with(|| {
                                        let none = Levels { meshes: [None, None], ends: LEVEL_ENDS };
                                        let sound = models.get(mesh).filter(|mesh| lod::sound(mesh));
                                        sound.map_or(none, coarser).map(|mut mesh| {
                                            bake::boxed(&mut mesh);
                                            models.add(mesh)
                                        })
                                    });
                                    of.clone()
                                });
                                let ends = levels.ends.map(|end| far * end);
                                let [first, second] = levels.resolve(mesh);
                                vec![
                                    Stage { mesh: mesh.clone(), skin: skin.clone(), range: Some(near(ends[0])) },
                                    Stage { mesh: first, skin: skin.clone(), range: Some(fade(ends[0], ends[1])) },
                                    Stage { mesh: second, skin, range: Some(fade(ends[1], far)) },
                                ]
                            }
                            _ => vec![Stage { mesh: whole.clone(), skin, range: far.map(near) }],
                        }
                    }
                };
                if !shaded {
                    known.insert(key, own_stages.clone());
                }
                variant.push(own_stages);
            }
            stages.push(variant);
        }
        let mut scattered = commands.entity(entity);
        scattered.insert((Scattered, Transform::IDENTITY, Visibility::Inherited));
        if looks.is_empty() {
            continue;
        }
        // One of each that needs a pipeline of its own: a mesh, with its
        // material, seen without a range, up to one, or fading in or out.
        let (mut warmed, mut warm) = (HashSet::new(), Vec::new());
        scattered.with_children(|parent| {
            let mut put = |stage: Stage, at: Transform, index: usize, of: usize| {
                let fades = stage.range.as_ref().map(|range| !range.is_abrupt());
                if warmed.insert((stage.mesh.id(), stage.skin.id(), fades)) {
                    warm.push((stage.clone(), fades));
                }
                let level = Level { index: index as u8, of: of as u8 };
                stage.put(&mut parent.spawn((at, level)), scatter.shadows);
            };
            for (i, place) in scatter.places.iter().enumerate() {
                let variant = i % looks.len();
                let size = place.scale.abs().max_element();
                // Where its picture takes over, if it has one and is seen that far.
                let portrait = portraits[variant].as_ref();
                let portrait = portrait.and_then(|portrait| Some((portrait, portrait.over(size, far)?)));
                let mut most = 0;
                for ((mesh, own, inside), stages) in looks[variant].iter().zip(&stages[variant]) {
                    // Beside leaves that go one by one, a trunk stays until
                    // the picture is all there, and then gives way to it.
                    let solid = kinds[&(mesh.id(), own.id())].solid;
                    let over = portrait.as_ref().map(|(portrait, over)| match solid && portrait.passes {
                        true => over.end..over.end + 0.5 * (over.end - over.start),
                        false => over.clone(),
                    });
                    let stages = until(stages, over.as_ref());
                    most = most.max(stages.len());
                    let of = stages.len() + usize::from(portrait.is_some());
                    for (index, stage) in stages.into_iter().enumerate() {
                        put(stage, *place * *inside, index, of);
                    }
                }
                if let Some((Portrait { stage, .. }, over)) = portrait {
                    let end_margin = far.map_or(f32::MAX..f32::MAX, |far| far * 0.9..far);
                    let range = Some(VisibilityRange { start_margin: over, end_margin, use_aabb: false });
                    put(Stage { range, ..stage.clone() }, *place, most, most + 1);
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
            stage.put(&mut commands.spawn((Prewarm(PREWARM), far_too_small)), scatter.shadows);
        }
    }
}

/// What a mesh of a scatter is, with its material.
#[derive(Clone, Default)]
struct Kind {
    /// What thinning it takes; `None` if it is no aggregate.
    foliage: Option<Foliage>,
    /// Lit as leaves are, or as the twigs that bear them.
    lit: Option<LeafMaterial>,
    /// Neither leaves nor twigs: a trunk.
    solid: bool,
}

/// One mesh of a scatter as drawn from one distance to the next.
#[derive(Clone)]
struct Stage {
    mesh: Handle<Mesh>,
    skin: Skin,
    range: Option<VisibilityRange>,
}

impl Stage {
    /// Has an entity show it.
    fn put(self, on: &mut EntityCommands, shadows: bool) {
        on.insert(Mesh3d(self.mesh));
        match self.skin {
            Skin::Plain(material) => on.insert(MeshMaterial3d(material)),
            Skin::Leaf(material) => on.insert(MeshMaterial3d(material)),
            Skin::Picture(material) => on.insert(MeshMaterial3d(material)),
        };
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

/// A variant of a scatter's model as a picture of itself.
struct Portrait {
    stage: Stage,
    /// Shown from this distance on, for a place as large as the model.
    from: f32,
    /// Whether leaves of the meshes go one by one while it comes.
    passes: bool,
}

impl Portrait {
    /// Where the meshes give way to it, little by little, at a place `size`
    /// times as large as the model; `None` if that is about as far as the
    /// scatter is seen, `far`, or further.
    ///
    /// Sizes count by eighths of an octave, at most 4.5 % from what they are:
    /// Bevy keeps each range it meets for as long as the app runs, has room
    /// for 65 535, and shows those that come next wrong.
    fn over(&self, size: f32, far: Option<f32>) -> Option<Range<f32>> {
        const STEPS: f32 = 8.0;
        let from = self.from * ((size.log2() * STEPS).round() / STEPS).exp2();
        let over = from..from * 1.1;
        far.is_none_or(|far| over.end <= far * 0.9).then_some(over)
    }
}

/// The two coarser levels of a mesh, thinned or simplified.
fn coarser(source: &Mesh) -> Levels<Mesh> {
    let (meshes, ends) = if let Some(thinned) = lod::foliage_levels(source) {
        (thinned, THINNED_ENDS)
    } else {
        let size = lod::extent(source);
        (COARSER.map(|share| lod::simplify(source, size * share)), LEVEL_ENDS)
    };
    let triangles = |mesh: Option<&Mesh>| mesh.and_then(Mesh::indices).map_or(0, |i| i.len() / 3);
    debug!(
        "levels of detail: {} {} {} triangles{}",
        triangles(Some(source)),
        triangles(meshes[0].as_ref()),
        triangles(meshes[1].as_ref()),
        if ends == THINNED_ENDS { ", thinned" } else { "" }
    );
    Levels { meshes, ends }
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
    let thinning = lod::Thinning { start: far * THINNED_ENDS[0] * SHARES[0].sqrt(), ..foliage.thinning };
    let whole = [(foliage.whole.as_ref().unwrap_or(mesh).clone(), 1.0)];
    let mut stages: Vec<Stage> = whole
        .iter()
        .chain(&foliage.coarser)
        .map(|(mesh, grown)| {
            let mut own = own.clone();
            own.extension.thin(thinning, foliage.within, *grown);
            Stage { mesh: mesh.clone(), skin: Skin::Leaf(leaves.add(own)), range: None }
        })
        .collect();
    // From one to the next at once: they show the same there. The last
    // fades out where the scatter ends.
    let last = foliage.coarser.len();
    let mut from = 0.0;
    for (i, stage) in stages.iter_mut().enumerate() {
        let to = if i == last { far } else { thinning.distance(SHARES[i]) };
        let end_margin = if i == last { to * 0.9..to } else { to..to };
        stage.range = Some(VisibilityRange { start_margin: from..from, end_margin, use_aabb: false });
        from = to;
    }
    stages
}

#[cfg(test)]
mod tests {
    use super::*;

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
        let coarser = SHARES.map(|share| (Handle::default(), law.others(share))).to_vec();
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
            let Skin::Leaf(material) = &stage.skin else { panic!("a leaf's material") };
            let [start, least, fade, grown] = leaves.get(material).expect("made").extension.law();
            assert_eq!([start, least, fade], [law.start, law.least, law.fade]);
            // The whole mesh has its own size; the others that of the
            // pieces where they take over, for the shader not to grow them twice.
            let here = if i == 0 { 1.0 } else { law.others(law.share(ranges[i].start_margin.start)) };
            assert!((grown - here).abs() < 1e-3, "mesh {i}: {grown} for {here}");
        }
    }

    /// Seen from the end of the range before to `to`, fading over its last tenth.
    fn faded(from: f32, to: f32) -> Stage {
        let start_margin = from * 0.9..from;
        let range = VisibilityRange { start_margin, end_margin: to * 0.9..to, use_aabb: false };
        Stage { mesh: Handle::default(), skin: Skin::Plain(Handle::default()), range: Some(range) }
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
        let portrait = Portrait { stage: faded(0.0, 1.0), from: 80.0, passes: true };
        let mut ranges = Vec::new();
        for i in 0..2000 {
            let size = 0.5 * 4f32.powf(i as f32 / 1999.0);
            let over = portrait.over(size, None).expect("without end");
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

    /// An app that draws nothing, and one tree of a model that it reads from
    /// memory; run until the tree is placed.
    fn placed(model: &str) -> (App, Entity) {
        use bevy::asset::io::{
            AssetSourceBuilder, AssetSourceId,
            memory::{Dir, MemoryAssetReader},
        };
        let files = Dir::default();
        files.insert_asset_text(std::path::Path::new("tree.gltf"), model);
        let reader = move || Box::new(MemoryAssetReader { root: files.clone() }) as _;
        let mut app = App::new();
        app.register_asset_source(AssetSourceId::Default, AssetSourceBuilder::new(reader))
            .add_plugins((MinimalPlugins, AssetPlugin::default(), ImagePlugin::default(), bevy::mesh::MeshPlugin))
            .init_asset::<Shader>()
            .init_asset::<StandardMaterial>()
            .add_plugins((bevy::gltf::GltfPlugin::default(), PropsPlugin));
        app.finish();
        app.cleanup();
        let none = bevy::image::CompressedImageFormats::NONE;
        app.register_asset_loader(bevy::image::ImageLoader::new(none));
        let scatter = Scatter {
            model: app.world().resource::<AssetServer>().load("tree.gltf"),
            places: vec![Transform::IDENTITY],
            using: Use::Whole,
            within: None,
            shadows: false,
            lods: false,
            tint: None,
            opaque: false,
            lit_as_ground: false,
        };
        let tree = app.world_mut().spawn(scatter).id();
        run(&mut app, |world| world.get::<Scattered>(tree).is_some());
        (app, tree)
    }

    /// Runs an app until something is so, for a few seconds at most.
    fn run(app: &mut App, until: impl Fn(&World) -> bool) {
        for _ in 0..5000 {
            app.update();
            if until(app.world()) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(1));
        }
        panic!("it is waited for still");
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
        assert_eq!(app.world().resource::<Converted>().0.len(), 1);
        app.world_mut().despawn(tree);
        run(&mut app, |world| world.resource::<Converted>().0.is_empty());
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
