// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! A model seen from every side: drawn on the processor, at load, from each
//! of the [`SIDES`] sides that a far eye or the sun may be at. What is seen
//! first from a side is what the sun lights when it stands there
//! ([`shade`](crate::shade)), and what an eye sees from there
//! ([`pictures`](crate::pictures)).

use std::{
    borrow::Cow,
    f32::consts::{FRAC_PI_2, FRAC_PI_4},
    sync::OnceLock,
};

use bevy::{
    math::{Affine2, Affine3A, Mat3A, Vec3A},
    mesh::{PrimitiveTopology, UvChannel, VertexAttributeValues},
    prelude::*,
    render::render_resource::TextureFormat,
    tasks::{TaskPool, TaskPoolBuilder, available_parallelism},
};

/// Along each side of the square the directions are laid on: the middle one
/// looks from above, those round it from half way up, those of the border
/// from the horizon, evenly spread (Shirley and Chiu 1997).
pub const ACROSS: usize = 5;
/// The sides a model is seen from: 16 around the horizon, 8 half way up, 1
/// from above.
pub const SIDES: usize = ACROSS * ACROSS;
/// Pixels along each side of what is seen from there.
pub(crate) const FINE: usize = 512;
/// The share of them left empty on each side of the model.
pub(crate) const EMPTY: f32 = 1.0 / 64.0;

/// The direction towards the eye, or the sun, of `side`.
pub fn towards(side: usize) -> Vec3 {
    let middle = (ACROSS - 1) as f32 / 2.0;
    let at = Vec2::new((side % ACROSS) as f32, (side / ACROSS) as f32) - middle;
    // Square rings to round ones.
    let (ring, turn) = if at == Vec2::ZERO {
        (0.0, 0.0)
    } else if at.x.abs() >= at.y.abs() {
        (at.x, FRAC_PI_4 * at.y / at.x)
    } else {
        (at.y, FRAC_PI_2 - FRAC_PI_4 * at.x / at.y)
    };
    let (up, flat) = (FRAC_PI_2 * (1.0 - ring.abs() / middle)).sin_cos();
    Vec3::new(turn.cos() * ring.signum() * flat, up, turn.sin() * ring.signum() * flat)
}

/// Which way the right of a picture is, for an eye `towards` which it looks:
/// level. From above, as for the side at Z lifted up to there. The shader has
/// the same rule (pictures_from.wesl, `axes_of`): what [`towards`] gives there
/// is a hair off the vertical, which tells nothing.
fn right_of(towards: Vec3) -> Vec3 {
    if towards.y < 0.9999 { Vec3::Y.cross(towards).normalize() } else { Vec3::X }
}

/// The threads that get models ready beside the frames: a quarter of the
/// machine's. Not Bevy's own for such work: it makes its pipelines there, and
/// what waits for one behind seconds of ours would not be drawn meanwhile.
pub(crate) fn threads() -> &'static TaskPool {
    static THREADS: OnceLock<TaskPool> = OnceLock::new();
    THREADS.get_or_init(|| {
        let n = (available_parallelism() / 4).clamp(1, 4);
        TaskPoolBuilder::new().num_threads(n).thread_name("Props".into()).build()
    })
}

/// Runs `make` from 0 to `n` on [`threads`].
pub(crate) fn for_each<T: Send + 'static>(n: usize, make: impl Fn(usize) -> T + Sync) -> Vec<T> {
    let make = &make;
    threads().scope(|scope| {
        for i in 0..n {
            scope.spawn(async move { make(i) });
        }
    })
}

/// The same, a few of them at once: for a `make` that waits for threads
/// itself. A thread that waits begins what else there is to do, on top of
/// what waits: with hundreds to do its stack would overflow.
pub(crate) fn for_some_at_once<T: Send + 'static>(n: usize, make: impl Fn(usize) -> T + Sync) -> Vec<T> {
    const AT_ONCE: usize = 8;
    (0..n).step_by(AT_ONCE).flat_map(|from| for_each((n - from).min(AT_ONCE), |i| make(from + i))).collect()
}

/// A mesh of a model, where the model puts it, and its material.
pub(crate) struct Part<'a> {
    pub mesh: &'a Mesh,
    pub place: Transform,
    pub material: &'a StandardMaterial,
    /// The material's textures, for colour, for roughness and for relief.
    pub colour: Option<&'a Image>,
    pub roughness: Option<&'a Image>,
    pub relief: Option<&'a Image>,
    /// Sheets, lit on both sides: leaves, and no wood.
    pub leaf: bool,
}

/// A part's vertices, moved to the model's frame, and its textures.
struct Sheet<'a> {
    corners: Vec<Vec3>,
    colours: Option<&'a [[f32; 4]]>,
    material: &'a StandardMaterial,
    colour: Option<Texture<'a>>,
    roughness: Option<Texture<'a>>,
    relief: Option<Texture<'a>>,
    /// Nothing is drawn where the colour's alpha is under this.
    cut: f32,
    leaf: bool,
}

/// An image, and where each vertex falls on it, in widths and heights.
struct Texture<'a> {
    texels: Cow<'a, [u8]>,
    width: usize,
    height: usize,
    uvs: &'a [[f32; 2]],
    /// Then how the material lays it.
    laid: Affine2,
}

/// Whether the processor can read an image: not one that is compressed for
/// graphics cards, nor one that only a card holds.
pub(crate) fn readable(image: &Image) -> bool {
    image.data.is_some() && image.get_color_at(0, 0).is_ok()
}

/// The texels of an image, of four bytes each: its `colours` in sRGB, or what
/// else it tells as it is.
fn texels(image: &Image, colours: bool) -> Option<Cow<'_, [u8]>> {
    let (width, height) = (image.width(), image.height());
    let plain = if colours { TextureFormat::Rgba8UnormSrgb } else { TextureFormat::Rgba8Unorm };
    if image.texture_descriptor.format == plain {
        let all = image.data.as_deref()?.get(..width as usize * height as usize * 4)?;
        return Some(Cow::Borrowed(all));
    }
    let mut all = Vec::with_capacity(width as usize * height as usize * 4);
    for (x, y) in (0..height).flat_map(|y| (0..width).map(move |x| (x, y))) {
        let colour = image.get_color_at(x, y).ok()?;
        all.extend(if colours { colour.to_srgba().to_u8_array() } else { colour.to_linear().to_u8_array() });
    }
    Some(Cow::Owned(all))
}

impl<'a> Texture<'a> {
    fn of(image: Option<&'a Image>, colours: bool, part: &Part<'a>, channel: &UvChannel) -> Option<Self> {
        let image = image?;
        let (width, height) = (image.width() as usize, image.height() as usize);
        let texels = texels(image, colours)?;
        let uvs = match channel {
            UvChannel::Uv0 => Mesh::ATTRIBUTE_UV_0,
            UvChannel::Uv1 => Mesh::ATTRIBUTE_UV_1,
        };
        let Some(VertexAttributeValues::Float32x2(uvs)) = part.mesh.attribute(uvs) else { return None };
        Some(Self { texels, width, height, uvs, laid: part.material.uv_transform })
    }

    fn at(&self, corners: [u32; 3], share: Vec3) -> &[u8] {
        let [a, b, c] = corners.map(|i| Vec2::from(self.uvs[i as usize]));
        let uv = self.laid.transform_point2(a * share.x + b * share.y + c * share.z);
        let uv = uv - uv.floor();
        let x = ((uv.x * self.width as f32) as usize).min(self.width - 1);
        let y = ((uv.y * self.height as f32) as usize).min(self.height - 1);
        &self.texels[(y * self.width + x) * 4..][..4]
    }
}

impl<'a> Sheet<'a> {
    /// `None` for a mesh without a place, or with a vertex nowhere.
    fn of(part: &Part<'a>) -> Option<Self> {
        let positions = part.mesh.attribute(Mesh::ATTRIBUTE_POSITION)?.as_float3()?;
        let colours = match part.mesh.attribute(Mesh::ATTRIBUTE_COLOR) {
            Some(VertexAttributeValues::Float32x4(colours)) => Some(colours.as_slice()),
            _ => None,
        };
        let material = part.material;
        let corners: Vec<Vec3> = positions.iter().map(|p| part.place.transform_point(Vec3::from(*p))).collect();
        if !corners.iter().all(|p| p.is_finite()) {
            return None;
        }
        Some(Self {
            corners,
            colours,
            material,
            colour: Texture::of(part.colour, true, part, &material.base_color_channel),
            roughness: Texture::of(part.roughness, false, part, &material.metallic_roughness_channel),
            relief: Texture::of(part.relief, false, part, &material.normal_map_channel),
            cut: match material.alpha_mode {
                AlphaMode::Opaque => 0.0,
                AlphaMode::Mask(cut) => cut,
                _ => 0.5,
            },
            leaf: part.leaf,
        })
    }

    /// The colour of a point of a triangle, linear, with its alpha.
    fn colour_at(&self, corners: [u32; 3], share: Vec3, linear: &[f32; 256]) -> Vec4 {
        let mut colour = self.material.base_color.to_linear().to_vec4();
        if let Some(colours) = self.colours {
            let [a, b, c] = corners.map(|i| Vec4::from(colours[i as usize]));
            colour *= a * share.x + b * share.y + c * share.z;
        }
        if let Some(texture) = &self.colour {
            let texel = texture.at(corners, share);
            let [r, g, b] = [0, 1, 2].map(|c| linear[usize::from(texel[c])]);
            colour *= Vec4::new(r, g, b, f32::from(texel[3]) / 255.0);
        }
        colour
    }

    /// Its perceptual roughness there.
    fn roughness_at(&self, corners: [u32; 3], share: Vec3) -> f32 {
        let texel = self.roughness.as_ref().map_or(1.0, |texture| f32::from(texture.at(corners, share)[1]) / 255.0);
        self.material.perceptual_roughness * texel
    }

    /// The square of the sine of the angle by which its relief leans there.
    fn lean_at(&self, corners: [u32; 3], share: Vec3) -> f32 {
        let Some(relief) = &self.relief else { return 0.0 };
        let texel = relief.at(corners, share);
        let normal = Vec3::from_array([0, 1, 2].map(|c| f32::from(texel[c]) / 127.5 - 1.0));
        normal.xy().length_squared() / normal.length_squared().max(1e-3)
    }
}

/// The corners of the triangles of a mesh of `vertices`; none of one made of
/// lines or points.
fn triangles_of(mesh: &Mesh, vertices: usize) -> Vec<[u32; 3]> {
    let indices: Vec<u32> = match mesh.indices() {
        Some(indices) => indices.iter().map(|i| i as u32).collect(),
        None => (0..vertices as u32).collect(),
    };
    let mut triangles = match mesh.primitive_topology() {
        PrimitiveTopology::TriangleList => indices.as_chunks::<3>().0.to_vec(),
        // Every other one of a strip is turned round.
        PrimitiveTopology::TriangleStrip => {
            let turned = |(i, t): (usize, &[u32])| if i % 2 == 0 { [t[0], t[1], t[2]] } else { [t[1], t[0], t[2]] };
            indices.windows(3).enumerate().map(turned).collect()
        }
        _ => Vec::new(),
    };
    triangles.retain(|corners| corners.iter().all(|i| (*i as usize) < vertices));
    triangles
}

/// A model to be seen from every side, whole and textured.
pub(crate) struct Model<'a> {
    sheets: Vec<Sheet<'a>>,
    /// Which sheet, and its corners there.
    triangles: Vec<(u32, [u32; 3])>,
    /// The box around it.
    pub low: Vec3,
    pub high: Vec3,
    /// The middle of its leaves aside, half way up; how far it goes from the
    /// upright line there, and above and below it.
    pub centre: Vec3,
    pub radius: f32,
    pub half: f32,
    /// How much more of its wood, and of its leaves, lies flat than if it were
    /// turned every way: there is `1 + lies · P₂(n.y)` times as much of
    /// normal `n`, with the second of Legendre's polynomials.
    pub lies: Vec2,
    /// sRGB bytes to linear light.
    linear: [f32; 256],
}

impl<'a> Model<'a> {
    /// `None` if there is nothing to see.
    pub fn of(parts: &[Part<'a>]) -> Option<Self> {
        let (mut sheets, mut triangles) = (Vec::new(), Vec::new());
        for part in parts {
            let Some(sheet) = Sheet::of(part) else { continue };
            let own = sheets.len() as u32;
            triangles.extend(triangles_of(part.mesh, sheet.corners.len()).into_iter().map(|corners| (own, corners)));
            sheets.push(sheet);
        }
        // Their area, and its middle; of wood, then of leaves, their area and
        // how flat it lies.
        const MANY: usize = 1 << 16;
        let sums = for_each(triangles.len().div_ceil(MANY), |i| {
            let (mut middle, mut flat) = (Vec4::ZERO, [Vec2::ZERO; 2]);
            for (sheet, corners) in triangles[i * MANY..].iter().take(MANY) {
                let sheet: &Sheet = &sheets[*sheet as usize];
                let [a, b, c] = corners.map(|i| sheet.corners[i as usize]);
                let normal = (b - a).cross(c - a);
                let own = normal.length();
                middle += ((a + b + c) / 3.0).extend(1.0) * own;
                if own > 0.0 {
                    flat[usize::from(sheet.leaf)] += Vec2::new(own, own * (1.5 * (normal.y / own).powi(2) - 0.5));
                }
            }
            (middle, flat)
        });
        let middle: Vec4 = sums.iter().map(|(middle, _)| *middle).sum();
        let flat = [0, 1].map(|kind| sums.iter().map(|(_, flat)| flat[kind]).sum::<Vec2>());
        if middle.w <= 0.0 {
            return None;
        }
        let points = || sheets.iter().flat_map(|sheet| &sheet.corners);
        let (low, high) = points().fold((Vec3::MAX, Vec3::MIN), |(low, high), p| (low.min(*p), high.max(*p)));
        let half = (high.y - low.y) / 2.0;
        let centre = (middle.truncate() / middle.w).with_y(low.y + half);
        let radius = points().map(|p| p.xz().distance_squared(centre.xz())).fold(0.0, f32::max).sqrt();
        // The mean of a polynomial, over its mean square: what it counts for.
        let lies = Vec2::from_array(flat.map(|sum| if sum.x > 0.0 { 5.0 * sum.y / sum.x } else { 0.0 }));
        let linear = std::array::from_fn(|v| Color::srgb_u8(v as u8, 0, 0).to_linear().red);
        Some(Self { sheets, triangles, low, high, centre, radius, half, lies, linear })
    }

    /// How far it goes from its centre.
    pub fn far(&self) -> f32 {
        self.radius.hypot(self.half)
    }

    /// What is seen first from every side.
    pub fn seen(&self) -> Vec<Seen> {
        // Two sides of the horizon across from one another are drawn at once.
        let level = |side: usize| towards(side).y < 1e-6;
        let across = |side: usize| SIDES - 1 - side;
        let some: Vec<usize> = (0..SIDES).filter(|side| !level(*side) || *side < across(*side)).collect();
        let drawn = for_each(some.len(), |i| {
            let from = towards(some[i]);
            if level(some[i]) { Vec::from(self.seen_from::<2>(from)) } else { Vec::from(self.seen_from::<1>(from)) }
        });
        let mut all: Vec<(usize, Seen)> = some
            .into_iter()
            .zip(drawn)
            .flat_map(|(side, seen)| [side, across(side)].into_iter().zip(seen).collect::<Vec<_>>())
            .collect();
        all.sort_by_key(|(side, _)| *side);
        all.into_iter().map(|(_, seen)| seen).collect()
    }

    /// What is seen first from `towards` and, if `N` is 2, from across: the
    /// same triangles, mirrored and in the opposite order.
    pub fn seen_from<const N: usize>(&self, towards: Vec3) -> [Seen; N] {
        let camera = Camera::new(towards, self.sheets.iter().flat_map(|sheet| &sheet.corners));
        let mut seen: [Seen; N] = std::array::from_fn(|n| Seen {
            camera: if n == 0 { camera } else { camera.across() },
            depth: vec![f32::MIN; FINE * FINE],
            first: vec![NOTHING; FINE * FINE],
        });
        for (t, (sheet, corners)) in self.triangles.iter().enumerate() {
            let sheet = &self.sheets[*sheet as usize];
            let at = corners.map(|i| camera.seen(sheet.corners[i as usize]));
            let (low, high) = (at[0].min(at[1]).min(at[2]), at[0].max(at[1]).max(at[2]));
            // The pixels whose middle is in its box: most often none. The
            // model is inside the picture: no number here is negative.
            let (from, to) = ((low + 0.5).as_ivec3(), (high + 0.5).as_ivec3());
            if from.x >= to.x || from.y >= to.y {
                continue;
            }
            for y in from.y as usize..(to.y as usize).min(FINE) {
                for x in from.x as usize..(to.x as usize).min(FINE) {
                    let slots = [y * FINE + x, y * FINE + FINE - 1 - x];
                    if (0..N).all(|n| [high.z, -low.z][n] <= seen[n].depth[slots[n]]) {
                        continue;
                    }
                    let share = shares(at, Vec2::new(x as f32 + 0.5, y as f32 + 0.5));
                    let inside = share.min_element() >= 0.0;
                    if !inside {
                        continue;
                    }
                    let z = share.dot(Vec3::new(at[0].z, at[1].z, at[2].z));
                    let first: [bool; N] = std::array::from_fn(|n| [z, -z][n] > seen[n].depth[slots[n]]);
                    if !first.contains(&true)
                        || (sheet.cut > 0.0 && sheet.colour_at(*corners, share, &self.linear).w < sheet.cut)
                    {
                        continue;
                    }
                    for n in (0..N).filter(|n| first[*n]) {
                        (seen[n].depth[slots[n]], seen[n].first[slots[n]]) = ([z, -z][n], t as u32);
                    }
                }
            }
        }
        seen
    }

    /// The middle of one triangle in `each`, and its normal, as long as twice
    /// its area; whether it is a leaf's.
    pub fn triangles(&self, each: usize) -> impl Iterator<Item = (Vec3, Vec3, bool)> {
        self.triangles.iter().step_by(each).map(|(sheet, corners)| {
            let sheet = &self.sheets[*sheet as usize];
            let [a, b, c] = corners.map(|i| sheet.corners[i as usize]);
            ((a + b + c) / 3.0, (b - a).cross(c - a), sheet.leaf)
        })
    }

    pub fn count(&self) -> usize {
        self.triangles.len()
    }

    /// What `seen` shows at a pixel, if anything.
    pub fn at(&self, seen: &Seen, x: usize, y: usize) -> Option<Point<'_>> {
        let first = seen.first[y * FINE + x];
        let (sheet, corners) = self.triangles.get(first as usize)?;
        let sheet = &self.sheets[*sheet as usize];
        let at = corners.map(|i| sheet.corners[i as usize]);
        let share = shares(at.map(|p| seen.camera.seen(p)), Vec2::new(x as f32 + 0.5, y as f32 + 0.5));
        Some(Point {
            place: at[0] * share.x + at[1] * share.y + at[2] * share.z,
            normal: (at[1] - at[0]).cross(at[2] - at[0]).normalize_or_zero(),
            leaf: sheet.leaf,
            sheet,
            corners: *corners,
            share,
        })
    }

    /// The colour of a point, linear.
    pub fn colour(&self, point: &Point) -> Vec3 {
        point.sheet.colour_at(point.corners, point.share, &self.linear).truncate()
    }
}

/// A point of a model that is seen from some side.
pub(crate) struct Point<'a> {
    pub place: Vec3,
    pub normal: Vec3,
    pub leaf: bool,
    sheet: &'a Sheet<'a>,
    corners: [u32; 3],
    share: Vec3,
}

impl Point<'_> {
    /// Its perceptual roughness; the light it mirrors when it faces the eye,
    /// the mean of the three colours; the square of the sine of the angle by
    /// which its relief leans.
    pub fn surface(&self) -> Vec3 {
        let Self { sheet, corners, share, .. } = self;
        // Bevy squares the tint of what is mirrored too.
        let mirrors = sheet.material.specular_tint.to_linear().to_vec3() * sheet.material.reflectance;
        Vec3::new(
            sheet.roughness_at(*corners, *share),
            0.16 * mirrors.length_squared() / 3.0,
            sheet.lean_at(*corners, *share),
        )
    }
}

/// How a side is seen: from far off, along `towards`.
#[derive(Clone, Copy)]
pub(crate) struct Camera {
    pub right: Vec3,
    pub up: Vec3,
    pub towards: Vec3,
    /// The middle of the picture along `right` and `up`, from the model's
    /// origin, and half its width and height.
    pub middle: Vec2,
    pub half: Vec2,
    /// To pixels from the picture's top left corner, and metres towards the eye.
    pixels: Affine3A,
}

impl Camera {
    fn new<'a>(towards: Vec3, points: impl Iterator<Item = &'a Vec3>) -> Self {
        let right = right_of(towards);
        let up = towards.cross(right);
        let turn = Mat3A::from_cols(right.into(), up.into(), towards.into()).transpose();
        let (low, high) = points.fold((Vec3A::MAX, Vec3A::MIN), |(low, high), p| {
            let p = turn * Vec3A::from(*p);
            (low.min(p), high.max(p))
        });
        let middle = (low + high).truncate() / 2.0;
        let half = ((high - low).truncate() / 2.0).max(Vec2::splat(1e-3)) / (1.0 - 2.0 * EMPTY);
        let scale = FINE as f32 / 2.0 / half;
        let pixels = Affine3A::from_translation(Vec3::new(
            FINE as f32 / 2.0 - middle.x * scale.x,
            FINE as f32 / 2.0 + middle.y * scale.y,
            0.0,
        )) * Affine3A::from_scale(Vec3::new(scale.x, -scale.y, 1.0))
            * Affine3A::from_mat3(turn.into());
        Self { right, up, towards, middle, half, pixels }
    }

    /// The same from the other side of the model.
    fn across(self) -> Self {
        let mirrored = Affine3A::from_scale(Vec3::new(-1.0, 1.0, -1.0));
        Self {
            right: -self.right,
            up: self.up,
            towards: -self.towards,
            middle: self.middle * Vec2::new(-1.0, 1.0),
            half: self.half,
            pixels: Affine3A::from_translation(Vec3::X * FINE as f32) * mirrored * self.pixels,
        }
    }

    /// Where a point falls in the picture, in pixels from its top left
    /// corner, and how far it stands towards the eye.
    fn seen(&self, p: Vec3) -> Vec3A {
        self.pixels.transform_point3a(p.into())
    }
}

/// What a side sees first at each pixel.
pub(crate) struct Seen {
    pub camera: Camera,
    depth: Vec<f32>,
    /// A triangle, or [`NOTHING`].
    first: Vec<u32>,
}

const NOTHING: u32 = u32::MAX;

/// A triangle's share of each of its corners at `p`, all of them positive inside it.
fn shares([a, b, c]: [Vec3A; 3], p: Vec2) -> Vec3 {
    let [a, b, c] = [a, b, c].map(|v| v.truncate());
    let area = (b - a).perp_dot(c - a);
    Vec3::new((b - p).perp_dot(c - p), (c - p).perp_dot(a - p), (a - p).perp_dot(b - p)) / area
}

impl Seen {
    /// Whether light from this side gets to a point of the model.
    pub fn reaches(&self, p: Vec3) -> bool {
        let at = self.camera.seen(p);
        let (x, y) = ((at.x as i32 as usize).min(FINE - 1), (at.y as i32 as usize).min(FINE - 1));
        // A leaf seen at a slant changes depth from one pixel to the next:
        // it hides only what is two of them behind it.
        let slack = 4.0 * self.camera.half.max_element() / FINE as f32;
        at.z >= self.depth[y * FINE + x] - slack
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use bevy::{asset::RenderAssetUsages, mesh::Indices, mesh::PrimitiveTopology};

    use super::*;

    /// A flat square around `middle`, facing `normal`.
    pub fn sheet(middle: Vec3, normal: Vec3, side: f32) -> Mesh {
        let (a, b) = normal.any_orthonormal_pair();
        let (a, b) = (a * side, b * side);
        let corners = [(-0.5, -0.5), (0.5, -0.5), (0.5, 0.5), (-0.5, 0.5)];
        let positions: Vec<[f32; 3]> = corners.iter().map(|(x, y)| (middle + a * *x + b * *y).to_array()).collect();
        Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
            .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
            .with_inserted_indices(Indices::U32(vec![0, 1, 2, 0, 2, 3]))
    }

    pub fn part<'a>(mesh: &'a Mesh, material: &'a StandardMaterial, leaf: bool) -> Part<'a> {
        Part { mesh, place: Transform::IDENTITY, material, colour: None, roughness: None, relief: None, leaf }
    }

    pub fn green() -> StandardMaterial {
        StandardMaterial::from_color(LinearRgba::rgb(0.2, 0.4, 0.1))
    }

    /// The side nearest to a direction.
    pub fn side_at(v: Vec3) -> usize {
        (0..SIDES).max_by(|a, b| towards(*a).dot(v).total_cmp(&towards(*b).dot(v))).unwrap()
    }

    #[test]
    fn sides_are_spread_over_the_sky() {
        let all: Vec<Vec3> = (0..SIDES).map(towards).collect();
        assert!(all.iter().all(|v| v.is_normalized() && v.y >= -1e-6));
        assert!((all[side_at(Vec3::Y)] - Vec3::Y).length() < 1e-6);
        let level = |y: f32| all.iter().filter(|v| (v.y - y).abs() < 1e-5).count();
        assert_eq!([level(0.0), level(0.5f32.sqrt()), level(1.0)], [16, 8, 1]);
        for v in all.iter().filter(|v| v.y < 0.1) {
            let nearest = all.iter().filter(|o| o.y < 0.1 && *o != v).map(|o| o.angle_between(*v));
            assert!((nearest.fold(f32::MAX, f32::min).to_degrees() - 22.5).abs() < 0.01);
        }
    }

    #[test]
    fn what_waits_for_threads_is_not_begun_by_the_hundred_on_one_stack() {
        use std::{
            cell::Cell,
            sync::atomic::{AtomicUsize, Ordering},
        };
        thread_local!(static WAITING: Cell<usize> = const { Cell::new(0) });
        let most = AtomicUsize::new(0);
        let all = for_some_at_once(300, |i| {
            WAITING.set(WAITING.get() + 1);
            most.fetch_max(WAITING.get(), Ordering::Relaxed);
            let own = for_each(4, |j| i + j);
            WAITING.set(WAITING.get() - 1);
            own[0]
        });
        assert_eq!(all, (0..300).collect::<Vec<_>>());
        assert!((1..=8).contains(&most.into_inner()));
    }

    #[test]
    fn a_strip_is_the_triangles_it_is_made_of() {
        let positions = vec![[0.0f32, 0.0, 0.0], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 1.0, 0.0]];
        let mesh = |topology| {
            Mesh::new(topology, RenderAssetUsages::default())
                .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions.clone())
        };
        assert_eq!(triangles_of(&mesh(PrimitiveTopology::TriangleStrip), 4), [[0, 1, 2], [2, 1, 3]]);
        assert_eq!(triangles_of(&mesh(PrimitiveTopology::TriangleList), 4), [[0, 1, 2]]);
        assert!(triangles_of(&mesh(PrimitiveTopology::LineList), 4).is_empty());
        let broken = mesh(PrimitiveTopology::TriangleList).with_inserted_indices(Indices::U32(vec![0, 1, 9]));
        assert!(triangles_of(&broken, 4).is_empty(), "no corner out of its vertices");
    }

    #[test]
    fn a_leaf_mirrors_what_its_material_says() {
        let mesh = sheet(Vec3::ZERO, Vec3::Z, 1.0);
        // As it is by default; and as two conifers of the library have it.
        for (reflectance, tint, mirrors) in [(0.5, 1.0, 0.04), (0.0224, 1.0, 8.03e-5), (0.5, 0.0237, 2.25e-5)] {
            let specular_tint = Color::linear_rgb(tint, tint, tint);
            let material = StandardMaterial { reflectance, specular_tint, ..green() };
            let model = Model::of(&[part(&mesh, &material, true)]).unwrap();
            let [seen] = model.seen_from(Vec3::Z);
            let told = model.at(&seen, FINE / 2, FINE / 2).unwrap().surface().y;
            assert!((told / mirrors - 1.0).abs() < 0.01, "{told} for {mirrors}");
        }
    }

    #[test]
    fn a_texture_of_any_depth_is_read_and_a_compressed_one_is_not() {
        use bevy::render::render_resource::{Extent3d, TextureDimension};
        let image = |format, texel: &[u8]| {
            let size = Extent3d { width: 1, height: 1, depth_or_array_layers: 1 };
            Image::new_fill(size, TextureDimension::D2, texel, format, RenderAssetUsages::default())
        };
        let plain = image(TextureFormat::Rgba8UnormSrgb, &[200, 100, 50, 255]);
        assert_eq!(texels(&plain, true).as_deref(), Some(&[200, 100, 50, 255][..]));
        // Half the light, on 16 bits: as Bevy shows it.
        let deep = image(TextureFormat::Rgba16Unorm, &[0, 128, 0, 128, 0, 128, 255, 255]);
        assert!(readable(&deep));
        assert_eq!(texels(&deep, true).as_deref(), Some(&[188, 188, 188, 255][..]));
        assert_eq!(texels(&deep, false).as_deref(), Some(&[128, 128, 128, 255][..]));
        let mut kept = plain.clone();
        kept.texture_descriptor.format = TextureFormat::Bc7RgbaUnormSrgb;
        assert!(!readable(&kept));
        let gone = Image { data: None, ..plain };
        assert!(!readable(&gone));
    }

    #[test]
    fn what_stands_before_hides_what_is_behind() {
        let (leaf, wall) = (sheet(Vec3::Z, Vec3::Z, 1.0), sheet(Vec3::ZERO, Vec3::Z, 10.0));
        let (green, stone) = (green(), StandardMaterial::from_color(LinearRgba::rgb(0.5, 0.5, 0.5)));
        let model = Model::of(&[part(&leaf, &green, true), part(&wall, &stone, false)]).unwrap();
        let seen = model.seen();
        let from = |v: Vec3| &seen[side_at(v)];
        assert!(from(Vec3::Z).reaches(Vec3::Z), "the leaf, seen by itself");
        assert!(!from(Vec3::Z).reaches(Vec3::ZERO), "the wall behind it");
        assert!(from(Vec3::Z).reaches(Vec3::new(2.0, 0.0, 0.0)), "the wall beside it");
        assert!(!from(-Vec3::Z).reaches(Vec3::Z), "the leaf behind the wall");
        let middle = model.at(from(Vec3::Z), FINE / 2, FINE / 2).expect("the leaf");
        assert!(middle.leaf && middle.place.distance(Vec3::Z) < 0.05 && middle.normal.z.abs() > 0.99);
        assert!((model.colour(&middle) - Vec3::new(0.2, 0.4, 0.1)).length() < 1e-5);
        assert!(model.at(from(Vec3::Z), 0, 0).is_none(), "nothing at the edge");
    }

    #[test]
    fn a_side_drawn_with_the_one_across_is_the_one_drawn_alone() {
        // Sheets turned every way, many of them before others.
        let sheets: Vec<Mesh> = (0..60u32)
            .map(|i| {
                let at = |seed: u32| i.wrapping_mul(seed).reverse_bits() as f32 / 2f32.powi(32) - 0.5;
                let normal = Vec3::new(at(3), at(5), at(7)).normalize_or(Vec3::Y);
                sheet(Vec3::new(at(11) * 3.0, at(13) * 4.0, at(17) * 2.0), normal, 0.8)
            })
            .collect();
        let green = green();
        let model = Model::of(&sheets.iter().map(|sheet| part(sheet, &green, true)).collect::<Vec<_>>()).unwrap();
        let all = model.seen();
        assert_eq!(all.len(), SIDES);
        for (side, seen) in all.iter().enumerate() {
            assert!(seen.camera.towards.distance(towards(side)) < 1e-5, "side {side} is where it should be");
            let [alone] = model.seen_from::<1>(towards(side));
            let shown = alone.first.iter().filter(|first| **first != NOTHING).count();
            let other = alone.first.iter().zip(&seen.first).filter(|(a, b)| a != b).count();
            // A pixel's middle may fall on either side of an edge.
            assert!(shown > 10_000 && other * 500 < shown, "side {side}: {other} pixels of {shown} differ");
        }
    }

    #[test]
    fn leaves_that_lie_flat_are_told_from_those_that_stand() {
        let green = green();
        let lies = |normal: Vec3| {
            let mesh = sheet(Vec3::ZERO, normal, 1.0);
            Model::of(&[part(&mesh, &green, true)]).unwrap().lies
        };
        assert!((lies(Vec3::Y) - Vec2::new(0.0, 5.0)).length() < 1e-4);
        assert!((lies(Vec3::X) - Vec2::new(0.0, -2.5)).length() < 1e-4);
    }
}
