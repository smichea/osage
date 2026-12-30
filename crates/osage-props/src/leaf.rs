// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Leaves: light comes through them, and a crown keeps its density as it
//! draws away (D-1250).
//!
//! A leaf seen against the sun is not black: it lets through nearly as much
//! red and green as it reflects, though little blue, and a crown looked up
//! at is lit that way for the most part. A model's leaves come with the
//! material of a solid thing, which shows only the light on the eye's side.
//! Nor is a leaf black seen from its back in full sun, as Bevy 0.20 has it
//! when the mesh has tangents: it starts the shadow lookup on the wrong side
//! of the sheet, and the leaf shades itself (mended upstream since for a
//! mesh without a normal map, in its pull request 26770). A model's leaves
//! are one sheet, half of them turned away.
//!
//! [`LeafMaterial`] is the standard material with its two sides lit alike,
//! and with, added to it, the light that falls on the far side, multiplied
//! by the leaf's colour and by what the leaf lets through for what it
//! reflects.
//!
//! Put a [`Leaf`] beside a [`Scatter`](crate::Scatter), in an app with
//! [`LeafPlugin`]: the leaves it selects take this material. The choice is
//! made by the model's materials: stems in the same primitive as the leaves
//! are lit as leaves. Where the scatter has levels of detail, whatever the
//! model has of many small pieces, leaves and twigs, then thins little by
//! little ([`Thinning`]) instead of jumping from one level to the next; what
//! has fewer than 64, as a fern does, keeps the levels it had.
//!
//! Where shadow maps are too coarse to tell one leaf from the next, leaves
//! and wood alike take what the crown hides of the sun from the crown itself
//! (shade.rs).

use bevy::{
    asset::embedded_asset,
    gltf::GltfMaterial,
    material::OpaqueRendererMethod,
    mesh::MeshVertexBufferLayoutRef,
    pbr::{ExtendedMaterial, MaterialExtension, MaterialExtensionKey, MaterialExtensionPipeline},
    prelude::*,
    render::render_resource::{AsBindGroup, RenderPipelineDescriptor, ShaderType, SpecializedMeshPipelineError},
    shader::{ShaderDefVal, ShaderRef, load_shader_library},
};

use crate::{
    lod::{ATTRIBUTE_PIECE, Thinning},
    pictures::PicturesPlugin,
    shade::Crown,
};

/// Opt a [scatter](crate::Scatter) into two-sided leaf lighting at placement.
/// By default this selects two-sided source glTF masks and blends on a plant whose
/// other slots are solid. Use [`Self::on_material`] for opaque foliage or
/// a plant where only one slot should transmit. The drawn material must be
/// opaque or masked. A blended source therefore needs `Scatter::opaque`.
/// Keep the default material on mixed wood and leaf primitives.
#[derive(Component, Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub struct Leaf {
    needles: bool,
    slot: Option<usize>,
}

impl Leaf {
    /// Broad leaves, against the sun yellower than under it.
    pub const BROAD: Self = Self { needles: false, slot: None };
    /// A conifer's needles.
    pub const NEEDLE: Self = Self { needles: true, slot: None };

    /// Select just this index in the model's original glTF material list.
    pub fn on_material(self, index: usize) -> Self {
        Self { slot: Some(index), ..self }
    }

    /// Light let through over light reflected, for red, green and blue: 0
    /// is a solid thing, 1 a leaf as bright against the sun as under it.
    /// What is let through never exceeds what is not reflected.
    ///
    /// The mean spectra of 54 samples of deciduous trees, and of 18 of
    /// evergreens (Majasalmi and Bright 2019, figures 3b and 3a), seen by
    /// daylight.
    pub fn through(self) -> Vec3 {
        if self.needles { Vec3::new(0.56, 0.55, 0.36) } else { Vec3::new(0.93, 0.93, 0.13) }
    }

    pub(crate) fn slot(self) -> Option<usize> {
        self.slot
    }

    /// Whether the leaves are those that `handle` draws, of a model with the
    /// materials `slots`. Asked of the source material, before forced opacity
    /// hides its alpha mode. An explicit slot replaces the alpha test and
    /// never falls back to another slot.
    pub(crate) fn selects(
        self,
        slots: &[Handle<GltfMaterial>],
        handle: &Handle<GltfMaterial>,
        source: &GltfMaterial,
    ) -> bool {
        match self.slot {
            Some(index) => slots.get(index) == Some(handle),
            None => source.double_sided && matches!(source.alpha_mode, AlphaMode::Blend | AlphaMode::Mask(_)),
        }
    }

    pub(crate) fn supports(material: &StandardMaterial) -> bool {
        matches!(material.alpha_mode, AlphaMode::Opaque | AlphaMode::Mask(_))
            && !material.unlit
            && material.metallic == 0.0
            && material.diffuse_transmission == 0.0
            && material.specular_transmission == 0.0
            && material.clearcoat == 0.0
            && material.anisotropy_strength == 0.0
            && material.depth_map.is_none()
    }

    /// Build a forward material for an opaque or masked, lit dielectric
    /// sheet. Its far side looks for its own shadows: a mesh needs no
    /// [`TransmittedShadowReceiver`](bevy::light::TransmittedShadowReceiver).
    pub fn material(self, material: StandardMaterial) -> LeafMaterial {
        lit(self.through(), StandardMaterial { double_sided: true, cull_mode: None, ..material })
    }

    /// `material` for the wood that bears leaves: twigs thin as the leaves
    /// do, and all of it is in the crown's shade as they are, but stays solid
    /// and is seen from the sides it had.
    pub(crate) fn wood(material: StandardMaterial) -> LeafMaterial {
        lit(Vec3::ZERO, material)
    }
}

/// `material` with what it lets through. It is drawn forward, since the
/// deferred buffers have no room for a second lobe.
fn lit(through: Vec3, material: StandardMaterial) -> LeafMaterial {
    LeafMaterial {
        base: StandardMaterial {
            // The light let through is the extension's.
            diffuse_transmission: 0.0,
            thickness: 0.0,
            opaque_render_method: OpaqueRendererMethod::Forward,
            ..material
        },
        extension: LeafShading {
            through: through.extend(0.0),
            thinning: Law::new(Thinning::NONE, 1.0),
            crown: Crown::NONE,
            cells: None,
        },
    }
}

/// The standard material of a leaf, whose textures and uniform buffer it
/// shares, and the light that comes through it. It cannot be blended by
/// order-independent transparency.
pub type LeafMaterial = ExtendedMaterial<StandardMaterial, LeafShading>;

/// What a leaf's material has beside the standard one's.
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
pub struct LeafShading {
    /// [`Leaf::through`] (the fourth number is not used). In one buffer with
    /// what follows: the standard material and the view leave room for no more
    /// where a stage has eleven.
    #[uniform(100)]
    through: Vec4,
    #[uniform(100)]
    thinning: Law,
    #[uniform(100)]
    crown: Crown,
    /// What the crown hides of the sun from its own leaves.
    #[texture(101, dimension = "3d")]
    #[sampler(102)]
    cells: Option<Handle<Image>>,
}

#[cfg(test)]
impl LeafShading {
    /// Of the law it thins by: start, least, fade, and how much the mesh's
    /// pieces are grown already.
    pub(crate) fn law(&self) -> [f32; 4] {
        self.thinning.law.to_array()
    }
}

impl LeafShading {
    /// Has a mesh whose vertices tell their pieces ([`ATTRIBUTE_PIECE`],
    /// their centres in the box of lowest corner `low`), grown `grown` times
    /// already, thin by `thinning`.
    pub fn thin(&mut self, thinning: Thinning, (low, size): (Vec3, Vec3), grown: f32) {
        let law = Law::new(thinning, grown);
        self.thinning = Law { low: low.extend(law.low.w), size: size.extend(0.0), ..law };
    }

    /// Has the mesh, which the model puts at `place`, shaded by the model's
    /// `crown` where shadow maps are too coarse to tell its leaves apart.
    pub(crate) fn shade(&mut self, crown: Crown, cells: Handle<Image>, place: Transform) {
        (self.crown, self.cells) = (crown.from(place), Some(cells));
    }
}

/// [`Thinning`] for the shader (leaf_thinning.wesl).
#[derive(ShaderType, Reflect, Debug, Clone, Copy)]
struct Law {
    law: Vec4,
    low: Vec4,
    size: Vec4,
}

impl Law {
    fn new(Thinning { start, least, fade, growth }: Thinning, grown: f32) -> Self {
        Self { law: Vec4::new(start, least, fade, grown), low: Vec3::ZERO.extend(growth), size: Vec4::ONE }
    }
}

impl MaterialExtension for LeafShading {
    fn vertex_shader() -> ShaderRef {
        "embedded://osage_props/leaf.wesl".into()
    }

    fn fragment_shader() -> ShaderRef {
        "embedded://osage_props/leaf.wesl".into()
    }

    fn enable_oit() -> bool {
        // Bevy would turn blending off, for a pass that leaf.wesl does not write to.
        false
    }

    fn prepass_vertex_shader() -> ShaderRef {
        "embedded://osage_props/leaf_prepass.wesl".into()
    }

    fn specialize(
        _: &MaterialExtensionPipeline,
        descriptor: &mut RenderPipelineDescriptor,
        layout: &MeshVertexBufferLayoutRef,
        _: MaterialExtensionKey<Self>,
    ) -> Result<(), SpecializedMeshPipelineError> {
        if let Some(fragment) = descriptor.fragment.as_mut() {
            let defs = &mut fragment.shader_defs;
            // Bevy 0.20.1 prepares an unmapped back normal only when both
            // defines are absent. Keep the vertex and fragment interfaces
            // in step, including the stock normal prepass and texture LOD.
            if !["VERTEX_UVS", "VERTEX_TANGENTS", "STANDARD_MATERIAL_NORMAL_MAP"]
                .iter()
                .all(|&key| defs.contains(&ShaderDefVal::from(key)))
            {
                let unused = ["VERTEX_TANGENTS", "VERTEX_TANGENTS_COMPRESSED", "STANDARD_MATERIAL_NORMAL_MAP"]
                    .map(ShaderDefVal::from);
                defs.retain(|d| !unused.contains(d));
                descriptor.vertex.shader_defs.retain(|d| !unused.contains(d));
            }
        }
        // Which piece a vertex is of, for it to thin.
        if layout.0.contains(ATTRIBUTE_PIECE)
            && let Some(vertices) = descriptor.vertex.buffers.first_mut()
        {
            let piece = layout.0.get_layout(&[ATTRIBUTE_PIECE.at_shader_location(8)])?;
            vertices.attributes.extend(piece.attributes);
            descriptor.vertex.shader_defs.push("LEAF_PIECES".into());
            if let Some(fragment) = &mut descriptor.fragment {
                fragment.shader_defs.push("LEAF_PIECES".into());
            }
        }
        Ok(())
    }
}

/// Material path at scatter placement. A renderer that needs plain
/// materials for ray queries sets [`Self::Standard`] before placement.
/// Installing [`LeafPlugin`] preserves that choice in either order.
#[derive(Resource, Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum LeafLighting {
    #[default]
    Forward,
    Standard,
}

/// Registers [`LeafMaterial`] and [`PictureMaterial`](crate::PictureMaterial)
/// for forward raster rendering. Without this plugin scatters keep their
/// standard materials and their meshes, even with a [`Leaf`] or
/// [`Pictures`](crate::Pictures).
pub struct LeafPlugin;

impl Plugin for LeafPlugin {
    fn build(&self, app: &mut App) {
        if app.is_plugin_added::<Self>() {
            return;
        }
        app.init_resource::<LeafLighting>();
        load_shader_library!(app, "leaf_light.wesl");
        load_shader_library!(app, "leaf_thinning.wesl");
        load_shader_library!(app, "passing.wesl");
        load_shader_library!(app, "leaf_shade.wesl");
        load_shader_library!(app, "posed.wesl");
        embedded_asset!(app, "leaf.wesl");
        embedded_asset!(app, "leaf_prepass.wesl");
        if !app.is_plugin_added::<MaterialPlugin<LeafMaterial>>() {
            app.add_plugins(MaterialPlugin::<LeafMaterial>::default());
        }
        app.add_plugins(PicturesPlugin);
    }

    fn is_unique(&self) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn broad_leaves_and_needles_keep_a_single_sheet_with_the_original_mask() {
        for leaf in [Leaf::BROAD, Leaf::NEEDLE] {
            let source = StandardMaterial {
                alpha_mode: AlphaMode::Mask(0.47),
                base_color: Color::linear_rgba(0.32, 0.7, 0.11, 0.6),
                ..default()
            };
            assert!(Leaf::supports(&source));
            let base = leaf.material(source.clone()).base;
            assert_eq!(base.alpha_mode, source.alpha_mode);
            assert_eq!(base.base_color, source.base_color);
            assert!(base.double_sided && base.cull_mode.is_none());
            assert_eq!([base.diffuse_transmission, base.thickness], [0.; 2], "its light is not told twice");
            let through = leaf.on_material(3).through();
            assert!(through.min_element() > 0.0 && through.max_element() < 1.0 && through.z < through.y, "{through}");
        }
    }

    #[test]
    fn incompatible_surfaces_keep_their_own_light() {
        for material in [
            StandardMaterial { alpha_mode: AlphaMode::Blend, ..default() },
            StandardMaterial { unlit: true, ..default() },
            StandardMaterial { metallic: 1.0, ..default() },
            StandardMaterial { diffuse_transmission: 0.2, ..default() },
            StandardMaterial { specular_transmission: 0.5, ..default() },
            StandardMaterial { clearcoat: 0.5, ..default() },
            StandardMaterial { anisotropy_strength: 0.5, ..default() },
            StandardMaterial { depth_map: Some(default()), ..default() },
        ] {
            assert!(!Leaf::supports(&material));
        }
    }
}
