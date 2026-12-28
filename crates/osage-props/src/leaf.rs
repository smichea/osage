// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Leaves: light comes through them, and a crown keeps its density as it
//! draws away.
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
//! Put a [`Leaf`] beside a [`Scatter`](crate::Scatter): the model's leaves,
//! needles and blades take this material. They are the meshes that their
//! texture cuts out (a glTF `MASK` or `BLEND` material), and those made of
//! many small sheets ([`lod::sheets`](crate::lod::sheets)). Trunks and
//! branches are neither: nothing comes through them. The choice is made mesh
//! by mesh: stems in the same mesh as the leaves are lit as leaves. Where the
//! scatter has levels of detail, leaves and twigs made of many pieces then
//! thin little by little ([`Thinning`]) instead of jumping from one level to
//! the next; a fern or a small bush, of a few pieces, keeps the levels it had.
//!
//! Where shadow maps are too coarse to tell one leaf from the next, leaves
//! and wood alike take what the crown hides of the sun from the crown itself
//! (shade.rs).

use bevy::{
    asset::embedded_asset,
    material::OpaqueRendererMethod,
    mesh::MeshVertexBufferLayoutRef,
    pbr::{ExtendedMaterial, MaterialExtension, MaterialExtensionKey, MaterialExtensionPipeline},
    prelude::*,
    render::render_resource::{AsBindGroup, RenderPipelineDescriptor, ShaderType, SpecializedMeshPipelineError},
    shader::{ShaderRef, load_shader_library},
};

use crate::{
    lod::{ATTRIBUTE_PIECE, Thinning},
    shade::Crown,
};

/// The standard material of a leaf, and the light that comes through it.
/// It cannot be blended by order-independent transparency.
pub type LeafMaterial = ExtendedMaterial<StandardMaterial, LeafShading>;

/// Says that the leaves of the [`Scatter`](crate::Scatter) beside it let
/// light through. One lit as the ground it grows from is left as it is. Read
/// once, when the model is placed: spawn the two together.
#[derive(Component, Reflect, Debug, Clone, Copy, PartialEq)]
pub struct Leaf {
    /// Light let through over light reflected, for red, green and blue: 0
    /// is a solid thing, 1 a leaf as bright against the sun as under it.
    /// What is let through never exceeds what is not reflected.
    pub through: Vec3,
}

impl Leaf {
    /// A broad leaf, against the sun yellower than under it: the mean
    /// spectra of 54 samples of deciduous trees (Majasalmi and Bright 2019,
    /// figure 3b) seen by daylight.
    pub const BROAD: Self = Self { through: Vec3::new(0.93, 0.93, 0.13) };
    /// A conifer's needles (the same, figure 3a: 18 samples of evergreens).
    pub const NEEDLE: Self = Self { through: Vec3::new(0.56, 0.55, 0.36) };

    /// `material` as a leaf's: seen from both sides, drawn forward, since
    /// the deferred buffers have no room for a second lobe.
    pub fn material(self, material: StandardMaterial) -> LeafMaterial {
        LeafMaterial {
            base: StandardMaterial {
                double_sided: true,
                cull_mode: None,
                // The light let through is the extension's.
                diffuse_transmission: 0.0,
                opaque_render_method: OpaqueRendererMethod::Forward,
                ..material
            },
            extension: LeafShading {
                through: self.through.extend(0.0),
                thinning: Law::new(Thinning::NONE, 1.0),
                crown: Crown::NONE,
                cells: None,
            },
        }
    }

    /// `material` for the wood that bears leaves: twigs thin as the leaves
    /// do, and all of it is in the crown's shade as they are, but stays solid
    /// and is seen from the sides it had.
    pub(crate) fn wood(material: StandardMaterial) -> LeafMaterial {
        let (double_sided, cull_mode) = (material.double_sided, material.cull_mode);
        let mut wood = Self { through: Vec3::ZERO }.material(material);
        (wood.base.double_sided, wood.base.cull_mode) = (double_sided, cull_mode);
        wood
    }
}

impl Default for Leaf {
    fn default() -> Self {
        Self::BROAD
    }
}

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

/// Registers [`LeafMaterial`].
pub(crate) struct LeafPlugin;

impl Plugin for LeafPlugin {
    fn build(&self, app: &mut App) {
        load_shader_library!(app, "leaf_light.wesl");
        load_shader_library!(app, "leaf_thinning.wesl");
        load_shader_library!(app, "passing.wesl");
        load_shader_library!(app, "leaf_shade.wesl");
        embedded_asset!(app, "leaf.wesl");
        embedded_asset!(app, "leaf_prepass.wesl");
        app.add_plugins(MaterialPlugin::<LeafMaterial>::default());
    }
}
