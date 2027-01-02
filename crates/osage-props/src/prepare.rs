// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! What is made of a model once it has loaded, for those who see it from
//! further off than close by: its coarser meshes ([`lod`](crate::lod)), its
//! crown's own shade ([`shade`](crate::shade)) and its pictures
//! ([`pictures`](crate::pictures)). For a tree of two million triangles that
//! is seconds of work. Other threads do it, from a copy of the model, while
//! the game goes on being drawn: one model after another, and once for all the
//! scatters that show it the same way. What they made comes back a little each
//! frame, for no frame to wait for all of it on its way to the graphics card.

use std::{
    collections::{HashMap, HashSet},
    sync::Arc,
};

use bevy::{
    asset::{AssetHandleProvider, AssetPath},
    gltf::{Gltf, GltfMaterial},
    mesh::VertexAttributeValues,
    platform::time::Instant,
    prelude::*,
    tasks::{Task, futures::check_ready},
};

use crate::{
    Asked, FADE, Leaf, Levels, Piece, SHARES, Use, Variant, lod,
    pictures::{Drawn, PictureMaterial},
    shade::{Crown, Shade},
    sides::{self, for_each, for_some_at_once, threads},
};

/// A model as a scatter shows it: what is made of it depends on no more.
#[derive(Clone, PartialEq, Eq, Hash)]
pub(crate) struct Wanted {
    model: AssetId<Gltf>,
    using: Use,
    tint: Option<[u32; 4]>,
    opaque: bool,
    /// Beside a [`Leaf`], and the slot it selects, if it does.
    leaf: Option<Option<usize>>,
    /// Seen in levels of detail, but for these slots
    /// ([`KeepGeometry`](crate::KeepGeometry)).
    levels: bool,
    kept: Vec<usize>,
    /// Beside a [`Pictures`](crate::Pictures).
    pictured: bool,
}

/// All that the meshes and the materials of a scatter depend on: those that
/// ask for the same share them.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Dress {
    wanted: Wanted,
    leaf: Option<Leaf>,
    shadows: bool,
    within: Option<u32>,
    from: Option<u32>,
    lines: u32,
}

impl Dress {
    fn of(asked: &Asked) -> Self {
        let pictured = asked.pictured.unwrap_or_default();
        Self {
            wanted: Wanted::of(asked),
            leaf: asked.leaf,
            shadows: asked.scatter.shadows,
            within: asked.scatter.within.map(f32::to_bits),
            from: pictured.from.map(f32::to_bits),
            lines: pictured.lines.to_bits(),
        }
    }
}

impl Wanted {
    fn of(asked: &Asked) -> Self {
        let scatter = asked.scatter;
        let levels = scatter.lods && scatter.within.is_some();
        let kept = |slot: &usize| asked.keep.is_some_and(|keep| keep.0.contains(slot));
        Self {
            model: scatter.model.id(),
            using: scatter.using,
            tint: scatter.tint.map(|tint| tint.to_linear().to_f32_array().map(f32::to_bits)),
            opaque: scatter.opaque,
            leaf: asked.leaf.map(Leaf::slot),
            levels,
            kept: (0..asked.slots.len()).filter(|slot| levels && kept(slot)).collect(),
            pictured: asked.pictured.is_some(),
        }
    }

    /// How a mesh is seen, whether it is `kept` whole: in levels of detail or
    /// not; and whether its leaves go one by one, further off or as a picture
    /// comes. Their vertices then know which they are of.
    fn seen(&self, kept: bool) -> (bool, bool) {
        let levels = self.levels && !kept;
        (levels, self.leaf.is_some() && (levels || self.pictured))
    }

    /// Whether the same is made of each mesh for another scatter: how they
    /// colour them does not count, but beside a leaf what is blended does not
    /// thin.
    fn same_meshes(&self, other: &Self) -> bool {
        let made = |wanted: &Self| (wanted.model, wanted.leaf.map(|_| wanted.opaque), wanted.seen(false));
        let kept = self.kept.is_empty() || self.seen(true) == other.seen(true);
        made(self) == made(other) && self.kept == other.kept && kept
    }
}

/// Bytes of meshes and images after which no more goes to the app in a frame,
/// on its way to the graphics card.
const A_FRAME: usize = 2 << 20;

pub(crate) type MaterialId = Option<AssetId<GltfMaterial>>;

/// A copy of a model, for other threads to read.
#[derive(Clone)]
struct Copy {
    /// Where it is from, to name it.
    path: Option<AssetPath<'static>>,
    meshes: HashMap<AssetId<Mesh>, Mesh>,
    /// Those of them that stay whole at any distance.
    kept: HashSet<AssetId<Mesh>>,
    /// Those whose coarser meshes the app has, from a scatter without a leaf.
    stepped: HashSet<AssetId<Mesh>>,
    /// Its materials as the scatter has them; whether each is of leaves.
    materials: HashMap<MaterialId, (StandardMaterial, bool)>,
    images: HashMap<AssetId<Image>, Image>,
    /// The meshes of each variant, with their materials and places.
    variants: Vec<Vec<(AssetId<Mesh>, MaterialId, Transform)>>,
}

impl Copy {
    fn of(
        variants: &[Vec<Piece>],
        asked: &Asked,
        stepped: &HashMap<AssetId<Mesh>, Levels>,
        models: &Assets<Mesh>,
        images: &Assets<Image>,
    ) -> Self {
        let pieces = |kept: bool| {
            let pieces = variants.iter().flatten().filter(move |piece| asked.kept(piece) == kept);
            pieces.map(|piece| piece.mesh.id()).collect::<HashSet<_>>()
        };
        let mut copy = Self {
            path: asked.scatter.model.path().cloned(),
            meshes: HashMap::new(),
            kept: &pieces(true) - &pieces(false),
            stepped: stepped.keys().copied().collect(),
            materials: HashMap::new(),
            images: HashMap::new(),
            variants: Vec::with_capacity(variants.len()),
        };
        // The colours tell the crown's shade what they cut out; only pictures
        // ask how the leaves shine.
        let told = if asked.pictured.is_some() { 3 } else { 1 };
        for piece in variants.iter().flatten() {
            if let Some(mesh) = models.get(&piece.mesh) {
                copy.meshes.entry(piece.mesh.id()).or_insert_with(|| mesh.clone());
            }
            copy.materials.entry(piece.material.as_ref().map(Handle::id)).or_insert_with(|| {
                let own = asked.finished(piece);
                for texture in textures(&own).into_iter().take(told).flatten() {
                    if let Some(image) = images.get(texture) {
                        copy.images.entry(texture.id()).or_insert_with(|| image.clone());
                    }
                }
                // Beside no `Leaf`, those that stay blended are leaves too.
                let leaves = match asked.leaf {
                    Some(_) => asked.leaf(piece).is_some(),
                    None => asked.selected(Leaf::BROAD, piece),
                };
                (own, leaves)
            });
        }
        copy.variants = variants
            .iter()
            .map(|pieces| pieces.iter().map(|p| (p.mesh.id(), p.material.as_ref().map(Handle::id), p.place)).collect())
            .collect();
        copy
    }

    /// The meshes that some piece shows in a material that can be lit as
    /// leaves and their wood are or, for `false`, in one that cannot.
    fn shown_in(&self, lit: bool) -> HashSet<AssetId<Mesh>> {
        let pieces = self.variants.iter().flatten();
        let such = pieces.filter(|(_, material, _)| Leaf::supports(&self.materials[material].0) == lit);
        such.map(|(mesh, ..)| *mesh).collect()
    }

    /// The meshes of a variant, for the processor to draw them; `None` if it
    /// cannot read a texture that tells their colour and what it cuts out.
    fn parts(&self, variant: usize) -> Option<Vec<sides::Part<'_>>> {
        let mut parts = Vec::new();
        for (id, material, place) in &self.variants[variant] {
            let (material, leaf) = &self.materials[material];
            let [colour, roughness, relief] = textures(material).map(|texture| self.images.get(&texture?.id()));
            if material.base_color_texture.is_some() && !colour.is_some_and(sides::readable) {
                return None;
            }
            let Some(mesh) = self.meshes.get(id) else { continue };
            parts.push(sides::Part { mesh, place: *place, material, colour, roughness, relief, leaf: *leaf });
        }
        Some(parts)
    }
}

/// The textures of a material that tell how it looks from far off: its
/// colour, its roughness, its relief.
fn textures(material: &StandardMaterial) -> [Option<&Handle<Image>>; 3] {
    [&material.base_color_texture, &material.metallic_roughness_texture, &material.normal_map_texture]
        .map(Option::as_ref)
}

/// What thinning an aggregate takes.
#[derive(Clone)]
pub(crate) struct Foliage {
    /// The whole mesh, if not the model's own: a copy whose vertices know
    /// their piece.
    pub whole: Option<Handle<Mesh>>,
    /// The box its pieces' centres are told in: lowest corner, size.
    pub within: (Vec3, Vec3),
    pub thinning: lod::Thinning,
    /// Its coarser meshes, and the share of the pieces, by area, that each has.
    pub coarser: Vec<(Handle<Mesh>, f32)>,
}

/// What is made of a mesh of a model, by whether it is beside a [`Leaf`] and
/// whether it is seen in levels of detail.
#[derive(Clone, Default)]
pub(crate) struct OfMesh {
    /// Whether it is many small sheets.
    pub sheets: bool,
    /// What thinning it takes: `None` if it is no aggregate, or not beside a
    /// leaf, or if nothing shows it that can be lit as leaves are.
    pub foliage: Option<Foliage>,
    /// Its coarser meshes for what shows it in levels and does not thin.
    pub levels: Option<Levels>,
}

/// A variant of a model as it is seen from every side.
pub(crate) struct Seen {
    /// Its own shade: where it is told, and the image that tells it.
    pub crown: Crown,
    pub cells: Handle<Image>,
    pub picture: Option<Picture>,
}

/// A variant as a picture of itself: the square it is shown on, with what,
/// where that stands in the model, and how tall or wide the model is.
pub(crate) struct Picture {
    pub square: Handle<Mesh>,
    pub material: PictureMaterial,
    pub stands: Vec3,
    pub size: f32,
}

/// What is made of a model.
pub(crate) struct Made {
    pub meshes: HashMap<AssetId<Mesh>, OfMesh>,
    /// Of each variant; `None` if it shows nothing, or if only a graphics card
    /// can read its colours.
    pub variants: Vec<Option<Seen>>,
}

/// The assets made with it, until the app holds them.
#[derive(Default)]
struct Stock {
    meshes: Vec<(Handle<Mesh>, Mesh)>,
    images: Vec<(Handle<Image>, Image)>,
    /// For each mesh of the model that thins, [`lod::ATTRIBUTE_PIECE`].
    pieces: Vec<(AssetId<Mesh>, VertexAttributeValues)>,
}

impl Stock {
    fn append(&mut self, mut other: Self) {
        self.meshes.append(&mut other.meshes);
        self.images.append(&mut other.images);
        self.pieces.append(&mut other.pieces);
    }

    fn mesh(&mut self, shelves: &Shelves, mesh: Mesh) -> Handle<Mesh> {
        let handle: Handle<Mesh> = shelves.meshes.reserve_handle().typed();
        self.meshes.push((handle.clone(), mesh));
        handle
    }

    fn image(&mut self, shelves: &Shelves, image: Image) -> Handle<Image> {
        let handle: Handle<Image> = shelves.images.reserve_handle().typed();
        self.images.push((handle.clone(), image));
        handle
    }

    /// Gives one mesh to the app or, once it has them all, one image, and
    /// tells its bytes; `None` if nothing is left.
    ///
    /// The model's own mesh takes its pieces, unless something is `drawn` with
    /// it already: its vertices would no longer be laid out as those pipelines
    /// have them, and it would not show until there are others. A copy then
    /// has the pieces.
    fn give(
        &mut self,
        made: &mut Made,
        models: &mut Assets<Mesh>,
        images: &mut Assets<Image>,
        drawn: impl Fn(AssetId<Mesh>) -> bool,
    ) -> Option<usize> {
        let bytes = |mesh: &Mesh| mesh.get_vertex_buffer_size() + mesh.get_index_buffer_bytes().map_or(0, <[u8]>::len);
        if let Some((id, told)) = self.pieces.pop() {
            let size = models.get(id).map_or(0, bytes);
            // Not to a mesh that has changed since: it is drawn as it is.
            let same = |mesh: &&Mesh| mesh.attribute(Mesh::ATTRIBUTE_POSITION).map(|p| p.len()) == Some(told.len());
            let bare = models.get(id).filter(same).filter(|mesh| !mesh.contains_attribute(lod::ATTRIBUTE_PIECE));
            if let Some(copy) = bare.filter(|_| drawn(id)).cloned() {
                let copy = models.add(copy.with_inserted_attribute(lod::ATTRIBUTE_PIECE, told));
                if let Some(foliage) = made.meshes.get_mut(&id).and_then(|of| of.foliage.as_mut()) {
                    foliage.whole = Some(copy);
                }
            } else if bare.is_some()
                && let Some(mut mesh) = models.get_mut(id)
            {
                mesh.insert_attribute(lod::ATTRIBUTE_PIECE, told);
            }
            return Some(size);
        }
        if let Some((handle, mesh)) = self.meshes.pop() {
            let size = bytes(&mesh);
            let _ = models.insert(&handle, mesh);
            return Some(size);
        }
        let (handle, image) = self.images.pop()?;
        let size = image.data.as_ref().map_or(0, Vec::len);
        let _ = images.insert(&handle, image);
        Some(size)
    }
}

/// Gives handles to assets that the app does not hold yet.
struct Shelves {
    meshes: AssetHandleProvider,
    images: AssetHandleProvider,
}

/// What is made of models, and of which one now.
#[derive(Resource, Default)]
pub(crate) struct Workshop {
    now: Option<(Wanted, Task<(Made, Stock)>)>,
    /// Made, and on its way to the app.
    coming: Option<(Wanted, Made, Stock)>,
    /// Whether something came this frame: the next model waits for another.
    came: bool,
    made: HashMap<Wanted, Arc<Made>>,
    /// The models as they are placed, with their materials.
    dressed: HashMap<Dress, Arc<Vec<Variant>>>,
}

#[cfg(test)]
impl Workshop {
    pub fn is_empty(&self) -> bool {
        self.now.is_none() && self.coming.is_none() && self.made.is_empty() && self.dressed.is_empty()
    }
}

impl Workshop {
    /// Takes some of what is ready, and lets go of what was made of models
    /// that are no more. `stands`: whether the app has a model still;
    /// `drawn`: whether something is, with a mesh.
    pub fn collect(
        &mut self,
        stands: impl Fn(AssetId<Gltf>) -> bool,
        models: &mut Assets<Mesh>,
        images: &mut Assets<Image>,
        drawn: impl Fn(AssetId<Mesh>) -> bool,
    ) {
        self.made.retain(|wanted, _| stands(wanted.model));
        self.dressed.retain(|dress, _| stands(dress.wanted.model));
        self.coming.take_if(|(wanted, ..)| !stands(wanted.model));
        // Of a model that is no more too, for the next not to be made beside it:
        // work that has begun goes on, whoever waits for it.
        if let Some((wanted, task)) = &mut self.now
            && let Some((made, stock)) = check_ready(task)
        {
            self.coming = stands(wanted.model).then(|| (wanted.clone(), made, stock));
            self.now = None;
        }
        self.came = self.coming.is_some();
        let mut room = A_FRAME;
        while let Some((_, made, stock)) = &mut self.coming {
            match stock.give(made, models, images, &drawn) {
                Some(bytes) if bytes < room => room -= bytes,
                Some(_) => break,
                None => {
                    if let Some((wanted, made, _)) = self.coming.take() {
                        self.made.insert(wanted, Arc::new(made));
                    }
                }
            }
        }
    }

    /// What is made of a model of these `variants`; `None` while it is not,
    /// or its turn has not come. `stepped`: the coarser meshes that the app has.
    pub fn of(
        &mut self,
        variants: &[Vec<Piece>],
        asked: &Asked,
        stepped: &HashMap<AssetId<Mesh>, Levels>,
        models: &Assets<Mesh>,
        images: &Assets<Image>,
    ) -> Option<Arc<Made>> {
        let wanted = Wanted::of(asked);
        if let Some(made) = self.made.get(&wanted) {
            return Some(made.clone());
        }
        if self.now.is_none() && !self.came {
            let copy = Copy::of(variants, asked, stepped, models, images);
            let shelves = Shelves { meshes: models.get_handle_provider(), images: images.get_handle_provider() };
            let known = self.made.iter().filter(|(other, _)| other.same_meshes(&wanted));
            let known = known.flat_map(|(_, made)| made.meshes.clone()).collect();
            let what = wanted.clone();
            let task = threads().spawn(async move { make(copy, &what, known, &shelves) });
            self.now = Some((wanted, task));
        }
        None
    }

    /// The model as other scatters show it that ask for the same, or else as
    /// `dress` has it.
    pub fn dressed(&mut self, asked: &Asked, dress: impl FnOnce() -> Vec<Variant>) -> Arc<Vec<Variant>> {
        self.dressed.entry(Dress::of(asked)).or_insert_with(|| Arc::new(dress())).clone()
    }
}

/// `known`: what was made of the same meshes for another scatter.
fn make(mut copy: Copy, wanted: &Wanted, known: HashMap<AssetId<Mesh>, OfMesh>, shelves: &Shelves) -> (Made, Stock) {
    let start = Instant::now();
    let given = copy.meshes.len();
    copy.meshes.retain(|_, mesh| lod::sound(mesh));
    if copy.meshes.len() < given || !copy.meshes.values().all(lod::placed) {
        warn!(
            "the shade and any pictures of {:?} lack some of its meshes: these have corners or attributes for \
             vertices they do not have, a vertex that is nowhere or compressed positions, or were given away to \
             the graphics card",
            copy.path
        );
    }
    let copy = copy;
    let ids: Vec<AssetId<Mesh>> = copy.meshes.keys().copied().filter(|id| !known.contains_key(id)).collect();
    // Only what a leaf lights thins.
    let crowns = for_each(ids.len(), |i| wanted.leaf.and_then(|_| lod::Crown::of(&copy.meshes[&ids[i]])));
    let mut meshes = known;
    for (id, crown) in ids.iter().zip(&crowns) {
        let sheets = crown.as_ref().is_some_and(|crown| crown.sheets);
        meshes.insert(*id, OfMesh { sheets, ..default() });
    }
    let told = start.elapsed();
    let (lit, plain) = (copy.shown_in(true), copy.shown_in(false));

    // The coarser meshes, and beside them each variant seen from every side.
    enum Done {
        Mesh(Option<Foliage>, Option<Levels>),
        Variant(Box<Option<Seen>>),
    }
    let done = for_some_at_once(ids.len() + copy.variants.len(), |i| {
        let mut stock = Stock::default();
        let done = match ids.get(i) {
            Some(id) => {
                let thins = wanted.leaf.is_some() && lit.contains(id);
                let (mesh, crown) = (&copy.meshes[id], crowns[i].as_ref().filter(|_| thins));
                let (levels, one_by_one) = wanted.seen(copy.kept.contains(id));
                let foliage = crown.map(|crown| foliage(mesh, crown, levels, shelves, &mut stock));
                if let Some(crown) = crown.filter(|_| one_by_one) {
                    stock.pieces.push((*id, crown.told()));
                }
                let levels = levels && !copy.stepped.contains(id);
                let levels = (levels && (foliage.is_none() || plain.contains(id)))
                    .then(|| crate::coarser(mesh, copy.path.as_ref()).map(|mesh| stock.mesh(shelves, mesh)));
                Done::Mesh(foliage, levels)
            }
            None => {
                let parts = copy.parts(i - ids.len());
                let seen = parts.and_then(|parts| seen(&parts, wanted.pictured, shelves, &mut stock));
                Done::Variant(Box::new(seen))
            }
        };
        (done, stock)
    });
    let mut stock = Stock::default();
    let mut variants = Vec::new();
    for (i, (done, own)) in done.into_iter().enumerate() {
        stock.append(own);
        match done {
            Done::Mesh(foliage, levels) => {
                let of = meshes.entry(ids[i]).or_default();
                (of.foliage, of.levels) = (foliage, levels);
            }
            Done::Variant(seen) => variants.push(*seen),
        }
    }
    debug!("{:?}: {} variants made in {:?}, pieces told in {told:?}", copy.path, variants.len(), start.elapsed());
    (Made { meshes, variants }, stock)
}

/// What thinning an aggregate little by little takes and, if `levels` are
/// wanted, its coarser meshes.
fn foliage(whole: &Mesh, crown: &lod::Crown, levels: bool, shelves: &Shelves, stock: &mut Stock) -> Foliage {
    let least = crown.least.max(SHARES[SHARES.len() - 1]);
    let mut thinning = lod::Thinning { least, fade: FADE, ..lod::Thinning::NONE };
    let mut coarser = Vec::new();
    if levels {
        thinning.growth = crown.growth(whole, thinning);
        let shares = crate::shares(least);
        let made =
            for_each(shares.len(), |i| Some((crown.level(whole, shares[i], thinning.others(shares[i]))?, shares[i])));
        let made: Vec<_> = made.into_iter().map_while(|level| level).collect();
        let triangles = |mesh: &Mesh| mesh.indices().map_or(0, |i| i.len() / 3);
        debug!(
            "thinned little by little: {} then {:?} triangles, growing by the area lost to the power {:.2}",
            triangles(whole),
            made.iter().map(|(mesh, _)| triangles(mesh)).collect::<Vec<_>>(),
            thinning.growth
        );
        for (mesh, share) in made {
            coarser.push((stock.mesh(shelves, mesh), share));
        }
    }
    Foliage { whole: None, within: (crown.low, crown.size), thinning, coarser }
}

/// Where a picture of the model stands: where its leaves do, on the mean, or
/// all of it if it has none. One gives way to the other by how far each stands
/// from the eye, which Bevy tells from the origin of a mesh. A part that is
/// nowhere, as under a node without a size, is in no picture.
fn stands(parts: &[sides::Part]) -> Vec3 {
    let leaves = parts.iter().any(|part| part.leaf);
    let own = |part: &sides::Part| part.place.translation.extend(1.0) * part.mesh.count_vertices() as f32;
    let counts = |part: &&sides::Part| part.leaf == leaves && part.place.is_finite();
    let sum: Vec4 = parts.iter().filter(counts).map(own).sum();
    sum.truncate() / sum.w.max(1.0)
}

/// A variant seen from every side: how far the sun gets into it, and its
/// pictures for those who see it from far off.
fn seen(parts: &[sides::Part], pictured: bool, shelves: &Shelves, stock: &mut Stock) -> Option<Seen> {
    let start = Instant::now();
    let model = sides::Model::of(parts)?;
    let moved = start.elapsed();
    let sides = model.seen();
    let viewed = start.elapsed();
    let shade = Shade::of(&model, &sides);
    let shaded = start.elapsed();
    let cells = stock.image(shelves, shade.image());
    let picture = pictured.then(|| {
        let drawn = Drawn::of(&model, &sides, stands(parts));
        let material = PictureMaterial::new(&drawn, (&shade, cells.clone()), |image| stock.image(shelves, image));
        Picture { square: stock.mesh(shelves, drawn.square()), material, stands: drawn.stands, size: drawn.size() }
    });
    debug!(
        "the hot spot ends at {:.0}°; {} triangles moved in {moved:?}, seen from every side in {:?}, shade in {:?}, pictures in {:?}",
        shade.width.to_degrees(),
        model.count(),
        viewed - moved,
        shaded - viewed,
        start.elapsed() - shaded
    );
    Some(Seen { crown: Crown::of(&shade), cells, picture })
}

#[cfg(test)]
pub(crate) mod tests {
    use std::hint::black_box;

    use bevy::{
        asset::RenderAssetUsages,
        mesh::Indices,
        mesh::PrimitiveTopology,
        render::render_resource::{Extent3d, TextureDimension, TextureFormat},
    };

    use crate::{Pictures, Scatter};

    use super::*;

    /// `n` leaves in a crown, each a sheet of its own.
    pub fn leaves(n: u32) -> Mesh {
        let at = |i: u32, seed: u32| (i + 1).wrapping_mul(seed).reverse_bits() as f32 / 2f32.powi(32) - 0.5;
        let corners = [Vec3::ZERO, Vec3::X, Vec3::new(1.0, 0.0, 1.0), Vec3::Z].map(|corner| corner * 0.1);
        let positions: Vec<[f32; 3]> = (0..n)
            .flat_map(|i| {
                let middle = Vec3::new(at(i, 3), at(i, 5) + 3.0, at(i, 7)) * 2.0;
                corners.map(|corner| (middle + corner).to_array())
            })
            .collect();
        let indices = (0..n).flat_map(|i| [0, 1, 2, 0, 2, 3].map(|corner| 4 * i + corner)).collect();
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            .with_inserted_indices(Indices::U32(indices))
    }

    const WANTED: Wanted = Wanted {
        model: AssetId::Uuid { uuid: AssetId::<Gltf>::DEFAULT_UUID },
        using: Use::Whole,
        tint: None,
        opaque: true,
        leaf: Some(None),
        levels: true,
        kept: Vec::new(),
        pictured: true,
    };

    /// A model of a variant made of these meshes, and of one without any.
    fn copy_of<const N: usize>(models: &mut Assets<Mesh>, meshes: [Mesh; N]) -> ([AssetId<Mesh>; N], Copy) {
        let ids = meshes.clone().map(|mesh| models.add(mesh).id());
        let copy = Copy {
            path: None,
            meshes: ids.into_iter().zip(meshes).collect(),
            kept: HashSet::new(),
            stepped: HashSet::new(),
            materials: HashMap::from([(None, (StandardMaterial::default(), false))]),
            images: HashMap::new(),
            variants: vec![ids.map(|id| (id, None, Transform::IDENTITY)).to_vec(), Vec::new()],
        };
        (ids, copy)
    }

    #[test]
    fn what_is_made_of_a_tree_can_be_shown() {
        let (mut models, mut images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
        let (ids, copy) = copy_of(&mut models, [leaves(400), Mesh::from(Cuboid::new(0.2, 5.0, 0.2))]);
        let shelves = Shelves { meshes: models.get_handle_provider(), images: images.get_handle_provider() };
        let (mut made, mut stock) = make(copy.clone(), &WANTED, HashMap::new(), &shelves);
        let [crown, trunk] = ids.map(|id| made.meshes[&id].clone());
        let coarser = crown.foliage.expect("the crown thins").coarser;
        assert!(crown.sheets && crown.levels.is_none() && coarser.len() == 3);
        assert!(!trunk.sheets && trunk.foliage.is_none(), "a trunk stays whole");
        assert!(trunk.levels.is_some(), "but is simpler far off");
        let picture = made.variants[0].as_ref().and_then(|seen| seen.picture.as_ref()).expect("a picture");
        assert!(picture.size > 5.0, "as tall as the tree: {}", picture.size);
        let square = picture.square.clone();
        assert!(made.variants[1].is_none(), "a variant without a mesh shows nothing");
        assert!(models.get(&square).is_none(), "nothing before the app has it");
        let (mut held, to_come) = (models.len(), stock.meshes.len());
        while let Some(size) = stock.give(&mut made, &mut models, &mut images, |_| false) {
            let now = models.len() + images.len();
            assert!(size > 0 && now <= held + 1, "one at a time, and how large it is");
            assert!(images.is_empty() || stock.meshes.is_empty(), "the meshes first");
            held = now;
        }
        assert_eq!(models.len(), ids.len() + to_come);
        assert!(models.get(&square).is_some());
        assert!(coarser.iter().all(|(mesh, share)| models.get(mesh).is_some() && *share < 1.0));
        assert!(images.get(&made.variants[0].as_ref().unwrap().cells).is_some());
        assert_eq!(images.len(), 3, "the crown's shade, its colours, how far off they stand");
        let told = |id: AssetId<Mesh>| models.get(id).is_some_and(|mesh| mesh.contains_attribute(lod::ATTRIBUTE_PIECE));
        assert_eq!(ids.map(told), [true, false], "the crown's vertices know their leaf");
        // Another tint: the same meshes, other pictures.
        let known = made.meshes.clone();
        let (again, stock) = make(copy.clone(), &WANTED, known, &shelves);
        assert_eq!((stock.meshes.len(), stock.pieces.len()), (1, 0), "the square of its pictures");
        let first = |made: &Made| made.meshes[&ids[0]].foliage.as_ref().map(|foliage| foliage.coarser[0].0.id());
        assert_eq!(first(&again), first(&made));
        // After a scatter without a leaf, whose trunk goes in the same steps.
        let copy = Copy { stepped: HashSet::from(ids), ..copy };
        let of = make(copy, &WANTED, HashMap::new(), &shelves).0.meshes;
        assert!(ids.iter().all(|id| of[id].levels.is_none()) && of[&ids[0]].foliage.is_some());
    }

    #[test]
    fn a_small_crown_never_comes_down_to_a_few_leaves() {
        let (mut models, mut images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
        let shelves = Shelves { meshes: models.get_handle_provider(), images: images.get_handle_provider() };
        // Of so many leaves, those left in each coarser mesh.
        let crowns = [(70, vec![24]), (100, vec![40, 24]), (400, vec![160, 64, 24]), (3200, vec![1280, 512, 205, 64])];
        for (n, left) in crowns {
            let ([id], copy) = copy_of(&mut models, [leaves(n)]);
            let (mut made, mut stock) = make(copy, &WANTED, HashMap::new(), &shelves);
            while stock.give(&mut made, &mut models, &mut images, |_| false).is_some() {}
            let foliage = made.meshes[&id].foliage.clone().expect("it thins");
            let held = |mesh| models.get(mesh).and_then(Mesh::indices).map_or(0, |i| i.len() / 6);
            let held: Vec<usize> = foliage.coarser.iter().map(|(mesh, _)| held(mesh)).collect();
            assert!(
                held.len() == left.len() && held.iter().zip(&left).all(|(a, b)| a.abs_diff(*b) < 4),
                "{n}: {held:?}"
            );
            // As many at any distance, and the last mesh is made for them.
            let (_, last) = foliage.coarser[left.len() - 1];
            assert_eq!(foliage.thinning.least, last);
            assert!(foliage.coarser.windows(2).all(|two| two[1].1 < 0.7 * two[0].1), "each well under the one before");
        }
    }

    #[test]
    fn a_picture_stands_where_the_leaves_do() {
        let (crown, trunk) = (leaves(8), Mesh::from(Cuboid::new(0.2, 5.0, 0.2)));
        let material = StandardMaterial::default();
        let part = |mesh, x: f32, leaf| {
            let place = Transform::from_xyz(x, 0.0, 0.0);
            sides::Part { mesh, place, material: &material, colour: None, roughness: None, relief: None, leaf }
        };
        let of = |parts: &[sides::Part]| stands(parts).x;
        assert_eq!(of(&[part(&crown, 0.5, true), part(&trunk, 0.0, false)]), 0.5);
        assert_eq!(of(&[part(&crown, 1.0, true), part(&crown, 2.0, true)]), 1.5, "between two plants");
        assert_eq!(of(&[part(&trunk, 0.25, false)]), 0.25, "a trunk alone");
        assert_eq!(of(&[part(&crown, 1.0, true), part(&crown, f32::NAN, true)]), 1.0, "one is nowhere");
        assert_eq!(of(&[]), 0.0);
    }

    #[test]
    fn a_mesh_shown_in_two_materials_is_made_ready_for_both() {
        let (mut models, images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
        let ([id], mut copy) = copy_of(&mut models, [leaves(400)]);
        let glass = AssetId::<GltfMaterial>::Uuid { uuid: AssetId::<GltfMaterial>::DEFAULT_UUID };
        let blended = StandardMaterial { alpha_mode: AlphaMode::Blend, ..default() };
        copy.materials.insert(Some(glass), (blended, false));
        let shelves = Shelves { meshes: models.get_handle_provider(), images: images.get_handle_provider() };
        let mut made = |shown: &[MaterialId]| {
            copy.variants = vec![shown.iter().map(|material| (id, *material, Transform::IDENTITY)).collect()];
            let of = make(copy.clone(), &WANTED, HashMap::new(), &shelves).0.meshes[&id].clone();
            (of.foliage.is_some(), of.levels.is_some())
        };
        assert_eq!(made(&[None]), (true, false), "leaves");
        assert_eq!(made(&[Some(glass)]), (false, true), "what cannot be lit as leaves");
        assert_eq!(made(&[None, Some(glass)]), (true, true));
    }

    #[test]
    fn a_broken_mesh_stops_nothing() {
        let (mut models, images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
        let beyond = leaves(8).with_inserted_indices(Indices::U32(vec![0, 1, 5000]));
        let short = leaves(8).with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, vec![[0.0f32; 2]; 3]);
        let mut nowhere = leaves(400);
        let Some(VertexAttributeValues::Float32x3(positions)) = nowhere.attribute_mut(Mesh::ATTRIBUTE_POSITION) else {
            panic!("a mesh has positions")
        };
        positions[0][0] = f32::NAN;
        let (ids, copy) = copy_of(&mut models, [beyond, short, nowhere, leaves(400)]);
        let shelves = Shelves { meshes: models.get_handle_provider(), images: images.get_handle_provider() };
        let (made, _) = make(copy, &WANTED, HashMap::new(), &shelves);
        assert_eq!(ids.map(|id| made.meshes.contains_key(&id)), [false, false, true, true]);
        assert!(made.meshes[&ids[2]].foliage.is_none(), "what stands nowhere does not thin");
        let size = |made: &Made| {
            let seen = made.variants[0].as_ref().expect("a model that is seen from every side");
            seen.picture.as_ref().expect("a picture of the rest of the model").size
        };
        let (_, alone) = copy_of(&mut models, [leaves(400)]);
        let alone = make(alone, &WANTED, HashMap::new(), &shelves).0;
        assert!((size(&made) - size(&alone)).abs() < 1e-3, "{} for {}", size(&made), size(&alone));
    }

    #[test]
    fn a_mesh_that_is_drawn_stays_as_it_is() {
        let (mut models, mut images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
        let ids = [8, 8, 9].map(|n| models.add(leaves(n)).id());
        let pieces = |id| (id, VertexAttributeValues::Unorm16x4(vec![[0; 4]; 32]));
        let foliage = Foliage {
            whole: None,
            within: (Vec3::ZERO, Vec3::ONE),
            thinning: lod::Thinning::NONE,
            coarser: Vec::new(),
        };
        let of = OfMesh { sheets: true, foliage: Some(foliage), levels: None };
        let mut made = Made { meshes: ids.map(|id| (id, of.clone())).into(), variants: Vec::new() };
        // The last has been loaded again since, with another leaf.
        let mut stock = Stock { pieces: ids.map(pieces).to_vec(), ..default() };
        while stock.give(&mut made, &mut models, &mut images, |id| id == ids[0]).is_some() {}
        let told = |id: AssetId<Mesh>| models.get(id).is_some_and(|mesh| mesh.contains_attribute(lod::ATTRIBUTE_PIECE));
        assert_eq!(ids.map(told), [false, true, false], "the pieces go to the one that nothing shows");
        let whole = ids.map(|id| made.meshes[&id].foliage.as_ref().and_then(|foliage| foliage.whole.clone()));
        assert!(whole[0].as_ref().is_some_and(|copy| told(copy.id())), "and to a copy of the other");
        assert!(whole[1].is_none() && whole[2].is_none());
    }

    /// One mesh and one material, shared by all the pieces of two variants.
    struct SharedTree {
        models: Assets<Mesh>,
        images: Assets<Image>,
        sources: Assets<GltfMaterial>,
        material: Handle<GltfMaterial>,
        mesh: AssetId<Mesh>,
        colour: AssetId<Image>,
        normal: AssetId<Image>,
        variants: Vec<Vec<Piece>>,
        scatter: Scatter,
        leaf: Leaf,
        pictures: Pictures,
    }

    impl SharedTree {
        fn new(sheets: u32, texture_side: u32, pieces: usize) -> Self {
            let (mut models, mut images) = (Assets::<Mesh>::default(), Assets::<Image>::default());
            let mut sources = Assets::<GltfMaterial>::default();
            let mesh = leaves(sheets);
            let vertices = mesh.count_vertices();
            let mesh = models.add(
                mesh.with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, vec![[0.0f32, 1.0, 0.0]; vertices])
                    .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, vec![[0.0f32; 2]; vertices])
                    .with_inserted_attribute(Mesh::ATTRIBUTE_TANGENT, vec![[1.0f32, 0.0, 0.0, 1.0]; vertices]),
            );
            let size = Extent3d { width: texture_side, height: texture_side, depth_or_array_layers: 1 };
            let mut texture = || {
                images.add(Image::new_fill(
                    size,
                    TextureDimension::D2,
                    &[128, 128, 255, 255],
                    TextureFormat::Rgba8Unorm,
                    RenderAssetUsages::default(),
                ))
            };
            let (colour, normal) = (texture(), texture());
            let material = sources.add(GltfMaterial {
                base_color_texture: Some(colour.clone()),
                normal_map_texture: Some(normal.clone()),
                metallic: 0.0,
                alpha_mode: AlphaMode::Mask(0.5),
                double_sided: true,
                ..default()
            });
            let piece = |i: usize| Piece {
                mesh: mesh.clone(),
                material: Some(material.clone()),
                place: Transform::from_xyz(i as f32, 0.0, 0.0),
            };
            let variants: Vec<Vec<Piece>> = (0..2).map(|_| (0..pieces).map(piece).collect()).collect();
            let scatter = Scatter {
                model: Handle::default(),
                places: vec![Transform::IDENTITY],
                using: Use::Variants,
                within: Some(500.0),
                shadows: true,
                lods: true,
                tint: None,
                opaque: false,
                lit_as_ground: false,
            };
            Self {
                mesh: mesh.id(),
                colour: colour.id(),
                normal: normal.id(),
                models,
                images,
                sources,
                material,
                variants,
                scatter,
                leaf: Leaf::BROAD,
                pictures: Pictures::default(),
            }
        }

        fn asked(&self) -> Asked<'_> {
            let beside = (Some(&self.leaf), None, Some(&self.pictures));
            Asked::new(&self.scatter, beside, true, std::slice::from_ref(&self.material), &self.sources)
        }
    }

    #[test]
    fn repeated_pieces_share_mesh_and_image_entries() {
        let tree = SharedTree::new(8, 4, 3);
        let copy = Copy::of(&tree.variants, &tree.asked(), &HashMap::new(), &tree.models, &tree.images);

        assert_eq!((copy.meshes.len(), copy.materials.len(), copy.images.len()), (1, 1, 2));
        assert_eq!(copy.variants.iter().map(Vec::len).collect::<Vec<_>>(), [3, 3]);
        for (copied, original) in copy.variants.iter().flatten().zip(tree.variants.iter().flatten()) {
            assert_eq!(*copied, (tree.mesh, Some(tree.material.id()), original.place));
        }

        let mut leaves_only = tree.asked();
        leaves_only.pictured = None;
        let leaves = Copy::of(&tree.variants, &leaves_only, &HashMap::new(), &tree.models, &tree.images);
        assert_eq!(leaves.images.len(), 1);
        assert!(leaves.images.contains_key(&tree.colour));

        let (original, copied) = (tree.models.get(tree.mesh).unwrap(), &copy.meshes[&tree.mesh]);
        let positions = |mesh: &Mesh| {
            mesh.attribute(Mesh::ATTRIBUTE_POSITION).and_then(VertexAttributeValues::as_float3).unwrap().to_vec()
        };
        assert_eq!(positions(copied), positions(original));
        let indices = |mesh: &Mesh| mesh.indices().unwrap().iter().collect::<Vec<_>>();
        assert_eq!(indices(copied), indices(original));
        for id in [tree.colour, tree.normal] {
            let (original, copied) = (tree.images.get(id).unwrap(), &copy.images[&id]);
            assert_eq!(copied.data, original.data);
        }
    }

    #[test]
    #[ignore = "measurement: run alone, in release, with --nocapture"]
    fn shared_tree_copy_cost() {
        const SAMPLES: usize = 5;
        // Two million triangles and two 1K textures without mips.
        let tree = SharedTree::new(1_000_000, 1024, 32);
        let (asked, stepped) = (tree.asked(), HashMap::new());
        let mut times = [std::time::Duration::ZERO; SAMPLES];
        for (sample, time) in times.iter_mut().enumerate() {
            let start = Instant::now();
            let copy = black_box(Copy::of(
                black_box(tree.variants.as_slice()),
                black_box(&asked),
                black_box(&stepped),
                black_box(&tree.models),
                black_box(&tree.images),
            ));
            *time = start.elapsed();

            assert_eq!((copy.meshes.len(), copy.images.len()), (1, 2));
            let mesh = &copy.meshes[&tree.mesh];
            let bytes = mesh.get_vertex_buffer_size()
                + mesh.get_index_buffer_bytes().map_or(0, <[u8]>::len)
                + copy.images.values().map(|image| image.data.as_ref().map_or(0, Vec::len)).sum::<usize>();
            println!("sample {sample}: {:?}, {bytes} payload bytes", *time);
            // One copy alive at a time; its release is not timed.
            drop(copy);
        }
        times.sort_unstable();
        println!("min {:?}, median {:?}, max {:?}", times[0], times[SAMPLES / 2], times[SAMPLES - 1]);
    }
}
