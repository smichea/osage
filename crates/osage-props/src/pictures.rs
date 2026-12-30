// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Pictures: far enough, a tree is a picture of itself, from the side it is
//! seen from.
//!
//! A crown a hundred metres off covers a few dozen pixels, each of them
//! showing many leaves. What must stay is how much of the sky it hides and
//! how much light it sends, from any side and wherever the sun is. At load,
//! the model is drawn on the processor from [`SIDES`] sides
//! ([`sides`](crate::sides)). Each texel keeps what a pixel would see there:
//! the mean colour of the leaves, and the share of the texel they hide, as it
//! is, which averaged over texels is still the share hidden at any distance.
//! A small picture beside it tells how far the leaves stand, for three sides
//! to show the same crown between them.
//!
//! The light is told when it is drawn (pictures.wesl). Leaves turned every
//! way send, on the mean, a light that depends only on the angle between the
//! eye and the sun, known in closed form; how much of the sun gets to them,
//! the crown's own shade tells ([`shade`](crate::shade)), as it does for the
//! leaves of its meshes.
//!
//! Put a [`Pictures`] beside a [`Scatter`](crate::Scatter) seen up to a
//! distance: from [`Pictures::from`] on, each place is one square turned to
//! the eye. Meshes give way to it over a tenth of that distance: beside a
//! [`Leaf`](crate::Leaf), their leaves go one by one while it comes, and the
//! crown hides as much of the sky on the way (passing.wesl); else each pixel
//! shows one or the other. A picture is laid over what is behind it by the
//! share it hides, unless a camera blends each frame with those before
//! ([`settle`]). In a shadow map it is the model's picture from the sun.

use std::f32::consts::PI;

use bevy::{
    asset::{RenderAssetUsages, embedded_asset},
    image::{ImageAddressMode, ImageFilterMode, ImageSampler, ImageSamplerDescriptor},
    mesh::{Indices, MeshVertexBufferLayoutRef, PrimitiveTopology},
    pbr::{Material, MaterialPipeline, MaterialPipelineKey, MaterialPlugin},
    prelude::*,
    render::{
        camera::TemporalJitter,
        render_resource::{
            AsBindGroup, Extent3d, RenderPipelineDescriptor, ShaderType, SpecializedMeshPipelineError,
            TextureDimension, TextureFormat, TextureViewDescriptor, TextureViewDimension,
        },
    },
    shader::{ShaderDefVal, ShaderRef, load_shader_library},
};

use crate::{
    shade::{Crown, Shade},
    sides::{Camera, EMPTY, FINE, Model, SIDES, Seen, for_each},
};

/// Texels along a picture's side.
const SIDE: usize = 128;
/// A picture is drawn this many times finer, then averaged.
const FINER: usize = FINE / SIDE;
/// Sizes of each picture: the last is one texel.
const LEVELS: u32 = SIDE.ilog2() + 1;
/// The size at which it is kept how far off the leaves stand.
const DEPTHS: u32 = 2;

/// Says that the model of the [`Scatter`](crate::Scatter) beside it is drawn
/// as a picture of itself far off: a tree, a bush, whatever is made of parts
/// turned every way. One lit as the ground it grows from is not: a picture is
/// lit as leaves are. Read once, when the model is placed: spawn the two
/// together.
///
/// It takes a [`LeafPlugin`](crate::LeafPlugin) whose lighting is
/// [`Forward`](crate::LeafLighting::Forward), and a scatter that is seen from
/// more than 1.22 times as far as its pictures start, and further by as much
/// as a mesh of the model stands off the middle of its leaves: else the meshes
/// stay. Several plants in one file are one model, and one picture, unless the
/// scatter takes its [`Variants`](crate::Use::Variants).
///
/// Two things light meshes and not pictures: irradiance volumes, and, for a
/// camera without temporal anti-aliasing, the haze of Bevy's atmosphere
/// (its distance fog does). Such a camera also draws them one by one, from the
/// furthest to the nearest.
///
/// A place that stretches the model stretches its picture, but its leaves are
/// lit as they lie in the model: under a high sun, a tree half as high for its
/// width as it was made sends a quarter less light than its meshes.
#[derive(Component, Reflect, Debug, Clone, Copy, PartialEq)]
pub struct Pictures {
    /// From this distance on, metres, for a place as large as the model;
    /// `None` for the least at which a texel is no larger than a pixel of a
    /// view of so many `lines`.
    pub from: Option<f32>,
    /// How many lines the view has when the model is placed, 60° from the
    /// first to the last: those of a later size of the view do not count. Fewer
    /// of them bring pictures nearer: there a picture shows all that so few
    /// pixels can, and stays still where meshes shimmer.
    pub lines: f32,
}

impl Default for Pictures {
    fn default() -> Self {
        Self { from: None, lines: 1080.0 }
    }
}

impl Pictures {
    /// Where a model `size` metres tall or wide turns into its picture: never,
    /// if that is not a number.
    pub fn start(self, size: f32) -> f32 {
        // Half the lines see a tangent of 30°.
        let texel = size / (SIDE as f32 * (1.0 - 2.0 * EMPTY));
        self.from.unwrap_or(texel * self.lines / (2.0 * (PI / 6.0).tan())).clamp(0.0, f32::INFINITY)
    }
}

/// How sheets turned every way mirror light, for the shader: their
/// roughness; the light one of them mirrors when it faces the eye; the square
/// of the angle by which the sun must stand off a sheet's edge, as the eye
/// does, for half the light it mirrors to get out, as under it one rough facet
/// hides the next; and how much nearer their relief brings that edge, for
/// `lean`, the mean square of the sine of the angle it leans by
/// (pictures.wesl, `mirrored`).
fn mirrors(Vec3 { x: roughness, y: facing, z: lean }: Vec3) -> Vec4 {
    Vec4::new(roughness, facing, (1.13 * roughness.max(0.089).powi(2)).powi(2), 0.32 * lean)
}

/// What of an even sky sheets mirror by the way they are turned: little from
/// most, much from those that the eye sees from their edge, which relief makes
/// more of. The mean over sheets turned every way, each counted by how much of
/// it is seen; and that of the same by how much more there are of them where
/// they lie flat, for the shader to tell the two together (pictures.wesl,
/// `slant`).
///
/// What each mirrors is Karis's fit (*Physically Based Shading on Mobile*,
/// 2014), which Bevy uses.
fn mirrors_sky(Vec3 { x: roughness, z: lean, .. }: Vec3) -> Vec2 {
    const N: usize = 64;
    let smooth = (1.0 - roughness).max(0.01);
    let of = |slant: f32| (smooth * smooth).min((-9.28 * slant).exp2());
    let (sin, cos) = (lean.sqrt().min(1.0), (1.0 - lean).max(0.0).sqrt());
    let share = |i: usize| (i as f32 + 0.5) / N as f32;
    let sum = (0..N * N).map(|i| {
        // Cosines `c` are as likely as `2c`; relief leans to all sides alike.
        let (c, turn) = (share(i % N).sqrt(), PI * share(i / N));
        Vec2::new(1.0, 1.5 * c * c - 0.5) * of((c * cos + (1.0 - c * c).sqrt() * sin * turn.cos()).max(0.0))
    });
    sum.sum::<Vec2>() / (N * N) as f32
}

/// What a texel of a picture shows, summed over its fine pixels.
#[derive(Clone, Copy, Default)]
struct Texel {
    colour: Vec3,
    /// Fine pixels where the model is.
    hidden: f32,
    /// Those of them where it is a leaf.
    leaves: f32,
    /// How far what is there stands from the middle, towards the eye.
    depth: f32,
}

impl Texel {
    fn add(&mut self, other: &Self) {
        self.colour += other.colour;
        self.hidden += other.hidden;
        self.leaves += other.leaves;
        self.depth += other.depth;
    }
}

/// One picture: the texels' colours and what they hide, at all its sizes;
/// and at one of them, how far off they stand and how much of them is leaves.
struct Picture {
    camera: Camera,
    colours: Vec<u8>,
    depths: Vec<u8>,
    /// Of its wood, then of its leaves: [`Point::surface`](crate::sides::Point::surface)
    /// summed over some of the fine pixels, and those pixels.
    surfaces: [Vec4; 2],
}

/// A model drawn from every side.
pub(crate) struct Drawn {
    pictures: Vec<Picture>,
    /// Where in the model stands what shows them.
    pub stands: Vec3,
    /// What the pictures turn about; how far the model goes from the upright
    /// line there, and above and below it.
    centre: Vec3,
    radius: f32,
    half: f32,
    /// See [`Model::lies`].
    lies: Vec2,
}

impl Drawn {
    pub fn of(model: &Model, sides: &[Seen], stands: Vec3) -> Self {
        let pictures = for_each(SIDES, |side| picture(model, &sides[side]));
        let Model { centre, radius, half, lies, .. } = *model;
        Self { pictures, stands, centre, radius, half, lies }
    }

    /// How tall or wide it is.
    pub fn size(&self) -> f32 {
        2.0 * self.radius.max(self.half)
    }

    /// The square a picture is shown on: its corners are those of a box
    /// around the model, for it to be drawn whenever some of the model may be
    /// seen; the shader turns them to the eye.
    pub fn square(&self) -> Mesh {
        let far = self.radius.hypot(self.half);
        let corners =
            [Vec3::new(-far, -far, -far), Vec3::new(far, -far, far), Vec3::new(far, far, -far), Vec3::splat(far)];
        let positions: Vec<[f32; 3]> = corners.iter().map(|p| (self.centre - self.stands + p).to_array()).collect();
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            // The shader has no use for them, but Bevy asks for them.
            .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, vec![[0.0f32, 1.0, 0.0]; 4])
            .with_inserted_attribute(Mesh::ATTRIBUTE_UV_0, vec![[-1.0f32, -1.0], [1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]])
            .with_inserted_indices(Indices::U16(vec![0, 1, 2, 0, 2, 3]))
    }
}

fn picture(model: &Model, seen: &Seen) -> Picture {
    let mut texels = vec![Texel::default(); SIDE * SIDE];
    let mut surfaces = [Vec4::ZERO; 2];
    for y in 0..FINE {
        for x in 0..FINE {
            let Some(point) = model.at(seen, x, y) else { continue };
            // Of a whole model, some of its points tell the mean.
            if x % FINER == 0 && y % FINER == 0 {
                surfaces[usize::from(point.leaf)] += point.surface().extend(1.0);
            }
            texels[y / FINER * SIDE + x / FINER].add(&Texel {
                colour: model.colour(&point),
                hidden: 1.0,
                leaves: if point.leaf { 1.0 } else { 0.0 },
                depth: (point.place - model.centre).dot(seen.camera.towards),
            });
        }
    }
    // Each size: its texels' colours with the share they hide, how far off
    // they stand and how much of them is leaves.
    let mut sizes: Vec<Vec<(Vec4, Vec2)>> = Vec::new();
    for level in 0..LEVELS {
        if level > 0 {
            texels = halved(&texels, SIDE >> level);
        }
        let fine = (FINER * FINER) as f32 * 4f32.powi(level as i32);
        let told = |texel: &Texel| {
            let shown = texel.hidden.max(1.0);
            ((texel.colour / shown).extend(texel.hidden / fine), Vec2::new(texel.depth, texel.leaves) / shown)
        };
        sizes.push(texels.iter().map(told).collect());
    }
    // How far off nothing stands: as far as what is nearest to it, for an eye
    // that looks past it from another side to go on past it.
    let depths = beside(&sizes[DEPTHS as usize]);
    let byte = |v: f32| (v * 255.0).round().clamp(0.0, 255.0) as u8;
    // Each colour counts for what it hides, however a sampler mixes them.
    let colour =
        |(c, _): &(Vec4, Vec2)| Color::linear_rgba(c.x * c.w, c.y * c.w, c.z * c.w, c.w).to_srgba().to_u8_array();
    let depth = |d: &Vec2| [byte(d.x / model.far() * 0.5 + 0.5), byte(d.y)];
    Picture {
        camera: seen.camera,
        colours: sizes.iter().flatten().flat_map(colour).collect(),
        depths: depths.iter().flat_map(depth).collect(),
        surfaces,
    }
}

/// What texels tell besides their colours: those that hide nothing take it
/// from the others, each counted by what it hides over the fourth power of how
/// far it is (Shepard, *A two-dimensional interpolation function for
/// irregularly-spaced data*, 1968).
fn beside(texels: &[(Vec4, Vec2)]) -> Vec<Vec2> {
    let across = texels.len().isqrt();
    let at = |i: usize| Vec2::new((i % across) as f32, (i / across) as f32);
    let shown: Vec<_> =
        texels.iter().enumerate().filter(|(_, (c, _))| c.w > 0.0).map(|(i, (c, d))| (at(i), c.w, *d)).collect();
    let of = |(i, (c, d)): (usize, &(Vec4, Vec2))| {
        if c.w > 0.0 || shown.is_empty() {
            return *d;
        }
        let sum = shown
            .iter()
            .fold(Vec3::ZERO, |sum, (p, hides, d)| sum + d.extend(1.0) * (hides / p.distance_squared(at(i)).powi(2)));
        sum.truncate() / sum.z
    };
    texels.iter().enumerate().map(of).collect()
}

/// The same texels, four in one.
fn halved(texels: &[Texel], across: usize) -> Vec<Texel> {
    let of = |i: usize| {
        let mut sum = Texel::default();
        for (dx, dy) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            sum.add(&texels[(i / across * 2 + dy) * across * 2 + i % across * 2 + dx]);
        }
        sum
    };
    (0..across * across).map(of).collect()
}

/// What a model's pictures are shown with.
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
#[bind_group_data(Key)]
pub struct PictureMaterial {
    #[uniform(0)]
    told: Told,
    /// The share of each texel that is hidden, and its colour times that,
    /// linear once read.
    #[texture(1, dimension = "2d_array")]
    #[sampler(2)]
    colours: Handle<Image>,
    /// How far what is seen stands from the middle towards the eye of each
    /// picture, from as far behind to as far before it as the model goes; and
    /// how much of it is leaves.
    #[texture(3, dimension = "2d_array")]
    depths: Handle<Image>,
    /// What the crown hides of the sun from its own leaves.
    #[uniform(4)]
    crown: Crown,
    #[texture(5, dimension = "3d")]
    cells: Handle<Image>,
    /// Laid over what is behind by the share it hides; else drawn or not,
    /// pixel by pixel, for as large a share of them ([`settle`]).
    soft: bool,
    /// Comes while the leaves of the meshes go one by one (passing.wesl);
    /// else pixel by pixel, where Bevy leaves the meshes out.
    passes: bool,
}

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Key {
    soft: bool,
    passes: bool,
}

impl From<&PictureMaterial> for Key {
    fn from(material: &PictureMaterial) -> Self {
        Self { soft: material.soft, passes: material.passes }
    }
}

/// What pictures.wesl knows of a model.
#[derive(ShaderType, Reflect, Debug, Clone)]
struct Told {
    /// What the pictures turn about, from where they stand; how far the model
    /// goes from it aside.
    centre: Vec4,
    /// [`Leaf::through`](crate::Leaf::through); how far the model goes above
    /// and below the centre.
    through: Vec4,
    /// [`mirrors`] of its wood, and of its leaves.
    wood: Vec4,
    leaves: Vec4,
    /// Of both, [`mirrors_sky`], then [`Model::lies`].
    sky: Vec4,
    lies: Vec2,
    /// For each side, the way to the eye.
    towards: [Vec4; SIDES],
    /// The middle of its picture, from the centre, and half its width and height.
    frames: [Vec4; SIDES],
}

impl PictureMaterial {
    /// The pictures of `drawn`, whose leaves let nothing through; `cells`: the
    /// image of its `shade`; `add` keeps the others.
    pub(crate) fn new(
        drawn: &Drawn,
        (shade, cells): (&Shade, Handle<Image>),
        mut add: impl FnMut(Image) -> Handle<Image>,
    ) -> Self {
        let mut stack = |format: TextureFormat, side: usize, levels: u32, of: fn(&Picture) -> &Vec<u8>| {
            let size = Extent3d { width: side as u32, height: side as u32, depth_or_array_layers: SIDES as u32 };
            let mut image = Image::new_uninit(size, TextureDimension::D2, format, RenderAssetUsages::RENDER_WORLD);
            image.data = Some(drawn.pictures.iter().flat_map(|picture| of(picture).iter().copied()).collect());
            image.texture_descriptor.mip_level_count = levels;
            image.texture_view_descriptor =
                Some(TextureViewDescriptor { dimension: Some(TextureViewDimension::D2Array), ..default() });
            image.sampler = ImageSampler::Descriptor(ImageSamplerDescriptor {
                address_mode_u: ImageAddressMode::ClampToEdge,
                address_mode_v: ImageAddressMode::ClampToEdge,
                mag_filter: ImageFilterMode::Linear,
                min_filter: ImageFilterMode::Linear,
                mipmap_filter: ImageFilterMode::Linear,
                ..default()
            });
            add(image)
        };
        let colours = stack(TextureFormat::Rgba8UnormSrgb, SIDE, LEVELS, |picture| &picture.colours);
        let depths = stack(TextureFormat::Rg8Unorm, SIDE >> DEPTHS, 1, |picture| &picture.depths);
        let centre = drawn.centre;
        let [wood, leaves] = [0, 1].map(|kind| {
            let sum: Vec4 = drawn.pictures.iter().map(|picture| picture.surfaces[kind]).sum();
            sum.truncate() / sum.w.max(1.0)
        });
        let told = Told {
            centre: (centre - drawn.stands).extend(drawn.radius),
            through: Vec3::ZERO.extend(drawn.half),
            wood: mirrors(wood),
            leaves: mirrors(leaves),
            sky: Vec4::from((mirrors_sky(wood), mirrors_sky(leaves))),
            lies: drawn.lies,
            towards: std::array::from_fn(|side| drawn.pictures[side].camera.towards.extend(0.0)),
            frames: std::array::from_fn(|side| {
                let camera = &drawn.pictures[side].camera;
                let middle = camera.middle - Vec2::new(centre.dot(camera.right), centre.dot(camera.up));
                Vec4::new(middle.x, middle.y, camera.half.x, camera.half.y)
            }),
        };
        let crown = Crown::of(shade).from(Transform::from_translation(drawn.stands));
        Self { told, colours, depths, crown, cells, soft: true, passes: false }
    }

    /// The same whose leaves let `through` out for what they reflect. It
    /// `passes` where the meshes before it have leaves that go one by one, and
    /// `casts` a shadow or not.
    pub(crate) fn after(&self, through: Vec3, passes: bool, casts: bool) -> Self {
        let mut material = Self { passes, crown: self.crown.cast(casts), ..self.clone() };
        material.told.through = through.extend(material.told.through.w);
        material
    }
}

impl Material for PictureMaterial {
    fn vertex_shader() -> ShaderRef {
        "embedded://osage_props/pictures.wesl".into()
    }

    fn fragment_shader() -> ShaderRef {
        "embedded://osage_props/pictures.wesl".into()
    }

    fn prepass_vertex_shader() -> ShaderRef {
        "embedded://osage_props/pictures_prepass.wesl".into()
    }

    fn prepass_fragment_shader() -> ShaderRef {
        "embedded://osage_props/pictures_prepass.wesl".into()
    }

    fn alpha_mode(&self) -> AlphaMode {
        if self.soft { AlphaMode::Premultiplied } else { AlphaMode::Mask(0.5) }
    }

    fn enable_oit() -> bool {
        // Bevy would turn blending off, for a pass that pictures.wesl does not write to.
        false
    }

    fn specialize(
        _: &MaterialPipeline,
        descriptor: &mut RenderPipelineDescriptor,
        _: &MeshVertexBufferLayoutRef,
        key: MaterialPipelineKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        // A square has no back, and a place may be a mirror image.
        descriptor.primitive.cull_mode = None;
        let has = |defs: &[ShaderDefVal], def: &'static str| defs.contains(&def.into());
        let mut told: Vec<ShaderDefVal> = Vec::new();
        if key.bind_group_data.soft {
            told.push("SOFT".into());
        }
        if key.bind_group_data.passes {
            told.push("PASSES".into());
        }
        let defs = &descriptor.vertex.shader_defs;
        // A shadow map, or else the pass before a camera's picture: that one
        // may keep more than depths, and Bevy does not tell its projection.
        let camera = ["VIEW_PROJECTION_NONSTANDARD", "NORMAL_PREPASS", "MOTION_VECTOR_PREPASS", "DEFERRED_PREPASS"];
        if has(defs, "PREPASS_PIPELINE") && !camera.iter().any(|def| has(defs, def)) {
            told.push("CASTS".into());
            // Bevy leaves ranges out of shadow maps, but binds them there.
            if !has(defs, "VISIBILITY_RANGE_DITHER") {
                told.push("VISIBILITY_RANGE_DITHER".into());
            }
        }
        descriptor.vertex.shader_defs.extend(told.iter().cloned());
        if let Some(fragment) = &mut descriptor.fragment {
            fragment.shader_defs.extend(told);
        }
        Ok(())
    }
}

/// Registers [`PictureMaterial`].
pub(crate) struct PicturesPlugin;

impl Plugin for PicturesPlugin {
    fn build(&self, app: &mut App) {
        load_shader_library!(app, "pictures_from.wesl");
        embedded_asset!(app, "pictures.wesl");
        embedded_asset!(app, "pictures_prepass.wesl");
        app.add_plugins(MaterialPlugin::<PictureMaterial>::default()).add_systems(Update, settle.after(crate::scatter));
    }
}

/// Has every picture laid over what is behind it by the share it hides; or,
/// as soon as one camera at work blends each frame with those before it, for
/// which Bevy jitters it, drawn or not pixel by pixel in all of them: such a
/// camera must know how all it sees moves, which nothing blended tells it. An
/// app that stops blending takes the [`TemporalJitter`] away too, which stays
/// when only what brought it goes.
fn settle(
    cameras: Query<(&bevy::camera::Camera, Has<TemporalJitter>), With<Camera3d>>,
    mut shown: ResMut<Assets<PictureMaterial>>,
) {
    let soft = !cameras.iter().any(|(camera, blends)| camera.is_active && blends);
    let others: Vec<_> = shown.iter().filter(|(_, material)| material.soft != soft).map(|(id, _)| id).collect();
    for id in others {
        if let Some(mut material) = shown.get_mut(id) {
            material.soft = soft;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::f32::consts::TAU;

    use super::*;
    use crate::FADE;
    use crate::lod::Thinning;
    use crate::sides::{
        tests::{green, part, sheet, side_at},
        towards,
    };

    /// Directions evenly spread over the half of the sphere around `v`, each
    /// counted by its cosine: how leaves turned every way are seen from there.
    fn leaves(v: Vec3) -> impl Iterator<Item = Vec3> {
        const N: usize = 40_000;
        let (a, b) = v.any_orthonormal_pair();
        (0..N).map(move |i| {
            let (cos, turn) = (((i as f32 + 0.5) / N as f32).sqrt(), i as f32 * 2.399_963_1);
            let flat = (1.0 - cos * cos).sqrt();
            v * cos + a * (turn.cos() * flat) + b * (turn.sin() * flat)
        })
    }

    /// Of leaves of which `counts` tells how many are turned each way.
    fn mean(v: Vec3, counts: impl Fn(Vec3) -> f32, of: impl Fn(Vec3) -> f32) -> f32 {
        let (sum, n) = leaves(v).fold((0.0, 0.0), |(sum, n), leaf| {
            let counts = f64::from(counts(leaf));
            (sum + f64::from(of(leaf)) * counts, n + counts)
        });
        (sum / n) as f32
    }

    /// A sun `degrees` away from the eye at Z.
    fn sun(degrees: f32) -> Vec3 {
        let (sin, cos) = degrees.to_radians().sin_cos();
        Vec3::new(sin, 0.0, cos)
    }

    /// As in pictures.wesl, `lit` and `lie`.
    fn lit(v: Vec3, l: Vec3, up: Vec3, lies: f32) -> f32 {
        let cos = v.dot(l).clamp(-1.0, 1.0);
        let (rest, sin) = (PI - cos.acos(), (1.0 - cos * cos).max(0.0).sqrt());
        let (even, turned) = (sin + rest * cos, 0.2 * (rest + sin * cos));
        let along = up.dot(v + l).powi(2) / (2.0 + 2.0 * cos).max(1e-5);
        let across = v.cross(l).dot(up).powi(2) / (sin * sin).max(1e-5);
        let flat = even / 15.0 * (1.0 - 3.0 * across) + turned * (2.0 * along + across - 1.0);
        2.0 / (3.0 * PI) * (even + 1.5 * lies * flat).max(0.0) / (1.0 + 0.25 * lies * (1.5 * v.dot(up).powi(2) - 0.5))
    }

    fn lie(n: Vec3, up: Vec3, lies: f32) -> f32 {
        1.0 + lies * (1.5 * n.dot(up).powi(2) - 0.5)
    }

    #[test]
    fn the_light_of_sheets_that_lie_flat_or_stand_is_their_mean() {
        for up in [Vec3::Y, Vec3::Z, Vec3::new(0.6, 0.48, 0.64), Vec3::new(-0.8, 0.0, 0.6)] {
            for lies in [0.0f32, 0.888, -0.655, 1.9] {
                for degrees in [0.0f32, 30.0, 90.0, 140.0, 180.0] {
                    let l = sun(degrees);
                    let mean = mean(Vec3::Z, |n| lie(n, up, lies), |n| n.dot(l).max(0.0));
                    let told = lit(Vec3::Z, l, up, lies);
                    assert!((mean - told).abs() < 2e-3, "{up}, {lies}, {degrees}°: {told} for {mean}");
                }
            }
        }
    }

    #[test]
    fn what_leaves_turned_every_way_mirror_is_their_mean() {
        // As in pictures.wesl, `mirrored`, against the lobe that Bevy gives a
        // leaf: GGX, Smith's height-correlated masking, Schlick's Fresnel.
        const FACING: f32 = 0.04;
        for (roughness, lean) in [(0.35f32, 0.0f32), (0.46, 0.0), (0.8, 0.0), (0.46, 0.25), (0.7, 0.25), (0.46, 0.35)] {
            let a = roughness * roughness;
            let [_, _, hides, relief] = mirrors(Vec3::new(roughness, FACING, lean * lean)).to_array();
            for degrees in [0.0f32, 60.0, 110.0, 130.0, 150.0, 165.0, 172.0] {
                let (l, off) = (sun(degrees), (PI - degrees.to_radians()) / 2.0);
                let h = (l + Vec3::Z).normalize();
                let fresnel = FACING + (1.0 - FACING) * (1.0 - l.dot(h)).powi(5);
                let lobe = |n: Vec3| {
                    let (nv, nl, nh) = (n.z.max(1e-4), n.dot(l), n.dot(h).min(1.0));
                    if nl <= 0.0 {
                        return 0.0;
                    }
                    let k = a / (1.0 - nh * nh + nh * nh * a * a);
                    let masked =
                        nl * ((nv - a * a * nv) * nv + a * a).sqrt() + nv * ((nl - a * a * nl) * nl + a * a).sqrt();
                    k * k * 0.5 / masked * nl
                };
                // Each leaf's relief leans to all sides, here more and there
                // less: `lean` is the root of its mean square.
                let leaning = |n: Vec3| {
                    let (a, b) = n.any_orthonormal_pair();
                    let normals = (0..24).map(|i| {
                        let (sin, cos) = (i as f32 * TAU / 24.0).sin_cos();
                        let lean = lean * ((i % 3) as f32).sqrt();
                        n * (1.0 - lean * lean).sqrt() + (a * cos + b * sin) * lean
                    });
                    normals.map(lobe).sum::<f32>() / 24.0
                };
                let edge = off * off + relief;
                let told = 0.25 * edge / (edge + hides);
                let mean = mean(Vec3::Z, |_| 1.0, leaning);
                assert!((told - mean).abs() * fresnel < 0.008, "{roughness}, {lean}, {degrees}°: {told} for {mean}");
            }
        }
    }

    #[test]
    fn leaves_that_lie_flat_or_stand_mirror_an_even_sky_as_their_mean() {
        for (roughness, lean) in [(0.2f32, 0.0f32), (0.46, 0.0), (0.8, 0.0), (0.46, 0.3)] {
            let smooth = 1.0 - roughness;
            let leaning = |n: Vec3| {
                let turned = (0..12).map(|i| (i as f32 + 0.5) * TAU / 12.0);
                let slants = turned.map(|turn| {
                    n.z * (1.0 - lean * lean).sqrt() + (1.0 - n.z * n.z).max(0.0).sqrt() * lean * turn.cos()
                });
                slants.map(|c| (smooth * smooth).min((-9.28 * c.max(0.0)).exp2())).sum::<f32>() / 12.0
            };
            let sky = mirrors_sky(Vec3::new(roughness, 0.04, lean * lean));
            for up in [Vec3::Y, Vec3::new(0.0, 0.8, 0.6), Vec3::Z] {
                for lies in [0.0f32, 0.888, -0.655] {
                    // As in pictures.wesl, `slant`.
                    let flat = lies * (1.5 * up.z * up.z - 0.5);
                    let told = (sky.x + flat * sky.y) / (1.0 + 0.25 * flat);
                    let mean = mean(Vec3::Z, |n| lie(n, up, lies), leaning);
                    assert!((told / mean - 1.0).abs() < 0.02, "{roughness}, {lean}, {up}, {lies}: {told} for {mean}");
                }
            }
        }
    }

    /// As in pictures_from.wesl.
    fn so_far(hidden: f32, there: f32) -> f32 {
        let crossed = hidden.min(0.98);
        hidden * (1.0 - (1.0 - crossed).powf(there)) / crossed.max(0.004)
    }

    /// As in leaf_thinning.wesl: the share at which a piece has this much of
    /// its area left on average.
    fn share_for(mean: f32) -> f32 {
        if mean <= 1.0 - 0.5 * FADE {
            return mean / (1.0 - 0.5 * FADE);
        }
        let half = 1.0 - FADE * mean;
        (half - (FADE * (1.0 - mean).max(0.0) * (half + 1.0 - FADE)).sqrt()) / (1.0 - FADE).powi(2)
    }

    #[test]
    fn a_share_is_found_by_the_area_it_leaves() {
        let thinning = Thinning { fade: FADE, ..Thinning::NONE };
        for share in [0.01, 0.3, 0.99, 1.0, 1.05, 1.2, 1.0 / (1.0 - FADE)] {
            let found = share_for(thinning.mean(share));
            assert!((found / share - 1.0).abs() < 1e-3, "{found} for {share}");
        }
    }

    #[test]
    fn a_crown_hides_as_much_while_its_picture_comes() {
        // Of each pixel of a square, what leaves `side` pixels wide, square
        // too and strewn at random, hide of it, when thinning has left them
        // this `share`. They go one by one, as in leaf_thinning.wesl.
        const PIXELS: usize = 64;
        const RAYS: usize = 8;
        let thinning = Thinning { fade: FADE, ..Thinning::NONE };
        let hides = |count: usize, side: f32, seed: u32, share: f32, gone: f32| {
            let mut stopped = vec![false; (PIXELS * RAYS).pow(2)];
            let mut state = seed;
            let mut chance = || {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state as f32 / 2f32.powi(32) * (PIXELS * RAYS) as f32
            };
            let last = ((1.0 - gone) / FADE).min(1.0);
            let kept =
                if gone > 0.0 { share_for(thinning.mean(share) * (1.0 - gone)) } else { share.min(1.0 / (1.0 - FADE)) };
            for i in 0..count {
                let rank = (i as f32 + 0.5) / count as f32;
                let left = ((kept - rank) / (kept * FADE).max(1e-6)).clamp(0.0, last);
                let middle = Vec2::new(chance(), chance());
                let half = 0.5 * side * left.sqrt() * RAYS as f32;
                let to = |v: f32| (v.round() as usize).min(PIXELS * RAYS);
                for y in to((middle.y - half).max(0.0))..to(middle.y + half) {
                    stopped[y * PIXELS * RAYS..][to((middle.x - half).max(0.0))..to(middle.x + half)].fill(true);
                }
            }
            let of = |pixel: usize| {
                let (x, y) = (pixel % PIXELS * RAYS, pixel / PIXELS * RAYS);
                let rays = (0..RAYS * RAYS).filter(|r| stopped[(y + r / RAYS) * PIXELS * RAYS + x + r % RAYS]);
                rays.count() as f32 / (RAYS * RAYS) as f32
            };
            (0..PIXELS * PIXELS).map(of).collect::<Vec<f32>>()
        };
        let mean = |hidden: &[f32]| hidden.iter().sum::<f32>() / hidden.len() as f32;
        // Crowns thinned before, about to be, or whole up to their picture.
        for (count, side, share) in [(1200, 1.5f32, 0.6), (1600, 2.0, 1.1), (700, 1.5, 9.0), (3600, 1.5, 9.0)] {
            // Meshes show few of the leaves far off, and larger; the picture
            // shows them all.
            let picture = hides(count * 16, side / 4.0, 1, share, 0.0);
            for gone in [0.0f32, 0.1, 0.25, 0.5, 0.75, 0.9, 1.0] {
                let left = hides(count, side, 2, share, gone);
                let both = left.iter().zip(&picture).map(|(left, all)| 1.0 - (1.0 - left) * (1.0 - so_far(*all, gone)));
                let (both, all) = (mean(&both.collect::<Vec<f32>>()), mean(&picture));
                assert!(
                    (both / all - 1.0).abs() < 0.05,
                    "{share} left, {gone} gone: {both} of the pixels are hidden, {all} before"
                );
            }
        }
        assert!([0.0, 0.3, 0.99, 1.0].iter().all(|h| (so_far(*h, 1.0) - h).abs() < 1e-3 && so_far(*h, 0.0) == 0.0));
    }

    #[test]
    fn a_picture_hides_as_much_as_the_model() {
        let (mesh, green) = (sheet(Vec3::new(3.0, 2.0, 1.0), Vec3::Z, 1.0), green());
        let model = Model::of(&[part(&mesh, &green, true)]).unwrap();
        let drawn = Drawn::of(&model, &model.seen(), Vec3::ZERO);
        for (v, area) in [(Vec3::Z, 1.0), (Vec3::new(1.0, 0.0, 1.0), 0.5f32.sqrt())] {
            let picture = &drawn.pictures[side_at(v)];
            let whole = 4.0 * picture.camera.half.element_product();
            let mut texels = picture.colours.as_chunks::<4>().0;
            for level in 0..LEVELS {
                let (size, coarser) = texels.split_at((SIDE >> level).pow(2));
                let hidden = size.iter().map(|t| f32::from(t[3]) / 255.0).sum::<f32>() / size.len() as f32 * whole;
                assert!((hidden / area - 1.0).abs() < 0.03, "{v} at size {level}: {hidden} for {area}");
                texels = coarser;
            }
            assert!(texels.is_empty());
        }
    }

    /// As in pictures_from.wesl, `axes_of`.
    fn axes_of(towards: Vec3) -> (Vec3, Vec3) {
        let right = if towards.y < 0.9999 { Vec3::Y.cross(towards).normalize() } else { Vec3::X };
        (right, towards.cross(right))
    }

    /// As in pictures_from.wesl, `read_at` then `on_leaves`: how much a
    /// picture hides of what the eye at `v` sees at `q` from the centre.
    fn read_from(drawn: &Drawn, side: usize, v: Vec3, q: Vec3) -> f32 {
        let Picture { camera, colours, depths, .. } = &drawn.pictures[side];
        let far = drawn.radius.hypot(drawn.half);
        let across = SIDE >> DEPTHS;
        // Read between four texels, as a sampler does.
        let read = |across: usize, at: Vec2, of: &dyn Fn(usize) -> u8| {
            let at = (at * across as f32 - 0.5).clamp(Vec2::ZERO, Vec2::splat(across as f32 - 1.0));
            let first = at.floor().min(Vec2::splat(across as f32 - 2.0));
            let (i, within) = (first.y as usize * across + first.x as usize, at - first);
            let row = |i: usize| f32::from(of(i)).lerp(f32::from(of(i + 1)), within.x);
            row(i).lerp(row(i + across), within.y) / 255.0
        };
        let ray = v / v.dot(camera.towards);
        let (right, up) = axes_of(camera.towards);
        let middle = camera.middle - Vec2::new(drawn.centre.dot(camera.right), drawn.centre.dot(camera.up));
        let place = |before: f32| {
            let p = q + ray * (before - q.dot(camera.towards));
            let on = Vec2::new(p.dot(right), p.dot(up)) - middle;
            on / camera.half * Vec2::new(0.5, -0.5) + 0.5
        };
        let (mut at, mut before, mut last) = (place(0.0), 0.0, f32::INFINITY);
        for _ in 0..3 {
            let step = (read(across, at, &|i| depths[i * 2]) * 2.0 - 1.0) * far - before;
            before += step / (1.0 + (-step / last).clamp(0.0, 1.0));
            last = step;
            let from = std::mem::replace(&mut at, place(before));
            if at.distance(from) < 1.0 / SIDE as f32 {
                break;
            }
        }
        let inside = at.min_element() >= 0.0 && at.max_element() <= 1.0;
        if inside { read(SIDE, at, &|i| colours[i * 4 + 3]) } else { 0.0 }
    }

    #[test]
    fn a_tree_seen_from_between_its_sides_has_one_trunk() {
        // The trunk is not under the middle of the leaves; the eye is half as
        // high up as a side, and further round.
        let trunk = Mesh::from(Cuboid::new(0.12, 2.0, 0.12)).translated_by(Vec3::new(0.4, -1.0, 0.3));
        let crown: Vec<Mesh> = leaves(Vec3::Y)
            .step_by(100)
            .enumerate()
            .map(|(i, n)| sheet((n - Vec3::Y * 0.5) * (0.5 + (i % 7) as f32 / 12.0) + Vec3::Y, n.zxy(), 0.15))
            .collect();
        let green = green();
        let mut parts = vec![part(&trunk, &green, false)];
        parts.extend(crown.iter().map(|leaf| part(leaf, &green, true)));
        let model = Model::of(&parts).unwrap();
        let drawn = Drawn::of(&model, &model.seen(), Vec3::ZERO);
        for v in [Vec3::new(-0.35, 0.42, 0.85), Vec3::new(0.5, 0.42, -0.75), Vec3::new(0.2, 0.5, 0.8)] {
            let v = v.normalize();
            let [seen] = model.seen_from::<1>(v);
            let camera = seen.camera;
            for side in (0..SIDES).filter(|side| towards(*side).dot(v) > 0.88) {
                // What the trunk covers, and what is told wrong of it.
                let (mut off, mut all) = (0.0, 0.0);
                for i in 0..SIDE * SIDE {
                    let at = Vec2::new((i % SIDE) as f32 + 0.5, (i / SIDE) as f32 + 0.5) / SIDE as f32 * 2.0 - 1.0;
                    let on = camera.middle + at * Vec2::new(1.0, -1.0) * camera.half;
                    let place = camera.right * on.x + camera.up * on.y;
                    let q = place - v * place.dot(v) - (drawn.centre - v * drawn.centre.dot(v));
                    if on.y / v.xz().length() > -0.9 {
                        continue;
                    }
                    let fine = |f: usize| (i % SIDE * FINER + f % FINER, i / SIDE * FINER + f / FINER);
                    let there = (0..FINER * FINER).map(fine).filter(|(x, y)| model.at(&seen, *x, *y).is_some());
                    let held = there.count() as f32 / (FINER * FINER) as f32;
                    off += (read_from(&drawn, side, v, q) - held).abs();
                    all += held;
                }
                assert!(off < 0.4 * all, "from {v}, by side {side}: {off} of a trunk's {all} are elsewhere");
            }
        }
    }

    #[test]
    fn each_side_shows_the_model_where_it_stands() {
        // Longer than wide, and with a branch to one side.
        let (hedge, branch) = (Cuboid::new(3.0, 0.5, 0.4), Cuboid::new(0.3, 0.3, 1.5));
        let hedge = Mesh::from(hedge).translated_by(Vec3::new(0.8, 1.0, 0.1));
        let branch = Mesh::from(branch).translated_by(Vec3::new(1.5, 1.4, 1.0));
        let green = green();
        let model = Model::of(&[part(&hedge, &green, true), part(&branch, &green, true)]).unwrap();
        let sides = model.seen();
        let drawn = Drawn::of(&model, &sides, Vec3::ZERO);
        for (side, seen) in sides.iter().enumerate() {
            let (camera, v) = (seen.camera, towards(side));
            let (mut off, mut all) = (0.0, 0.0);
            for i in 0..SIDE * SIDE {
                let (x, y) = (i % SIDE, i / SIDE);
                let at = (Vec2::new(x as f32 + 0.5, y as f32 + 0.5) / SIDE as f32 - 0.5) * Vec2::new(2.0, -2.0);
                let on = camera.middle + at * camera.half;
                let place = camera.right * on.x + camera.up * on.y;
                let q = place - v * place.dot(v) - (drawn.centre - v * drawn.centre.dot(v));
                let held = f32::from(model.at(seen, x * FINER + FINER / 2, y * FINER + FINER / 2).is_some());
                off += (read_from(&drawn, side, v, q) - held).abs();
                all += held;
            }
            assert!(off < 0.05 * all, "side {side}: {off} of {all} are elsewhere");
        }
    }

    #[test]
    fn a_trunk_is_no_leaf() {
        // Leaves above, wood under them.
        let (leaf, wood) = (sheet(Vec3::Y * 2.0, Vec3::Z, 2.0), sheet(Vec3::ZERO, Vec3::Z, 2.0));
        let green = green();
        let model = Model::of(&[part(&leaf, &green, true), part(&wood, &green, false)]).unwrap();
        let drawn = Drawn::of(&model, &model.seen(), Vec3::ZERO);
        let depths = &drawn.pictures[side_at(Vec3::Z)].depths;
        let across = SIDE >> DEPTHS;
        let at = |y: usize| depths[(y * across + across / 2) * 2 + 1];
        assert_eq!([at(across / 4), at(across * 3 / 4)], [255, 0]);
    }
}
