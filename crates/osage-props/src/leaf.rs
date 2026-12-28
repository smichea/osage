// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Translucent foliage on the existing meshes and visibility ranges (D-1250).

use bevy::{
    asset::embedded_asset,
    material::OpaqueRendererMethod,
    mesh::MeshVertexBufferLayoutRef,
    pbr::{ExtendedMaterial, MaterialExtension, MaterialExtensionKey, MaterialExtensionPipeline},
    prelude::*,
    render::render_resource::{AsBindGroup, RenderPipelineDescriptor, SpecializedMeshPipelineError},
    shader::{ShaderDefVal, ShaderRef},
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
    /// Broad leaves. Mean visible transmission / reflection of 0.06 / 0.08.
    pub const BROAD: Self = Self { needles: false, slot: None };
    /// Needles. Mean visible transmission / reflection of 0.04 / 0.08.
    pub const NEEDLE: Self = Self { needles: true, slot: None };

    /// Select just this index in the model's original glTF material list.
    pub fn on_material(self, index: usize) -> Self {
        Self { slot: Some(index), ..self }
    }

    pub(crate) fn slot(self) -> Option<usize> {
        self.slot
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
    /// sheet. On a standalone mesh add [`bevy::light::TransmittedShadowReceiver`]
    /// to receive shadows on the far side too. Scatters do this automatically.
    pub fn material(self, material: StandardMaterial) -> LeafMaterial {
        // Bevy wants a fraction of the total diffuse colour. The fragment
        // raises the total after texture sampling to preserve the front.
        let ratio = if self.needles { 0.5 } else { 0.75 };
        LeafMaterial {
            base: StandardMaterial {
                double_sided: true,
                cull_mode: None,
                diffuse_transmission: ratio / (1.0 + ratio),
                thickness: 0.0,
                opaque_render_method: OpaqueRendererMethod::Forward,
                ..material
            },
            extension: LeafShading {},
        }
    }
}

/// A leaf shares the standard material's textures and uniform buffer.
pub type LeafMaterial = ExtendedMaterial<StandardMaterial, LeafShading>;

/// Correct the two shadow origins and the diffuse budget in the fragment.
#[derive(Asset, AsBindGroup, Reflect, Debug, Clone)]
pub struct LeafShading {}

impl MaterialExtension for LeafShading {
    fn fragment_shader() -> ShaderRef {
        "embedded://osage_props/leaf.wesl".into()
    }

    fn specialize(
        _: &MaterialExtensionPipeline,
        descriptor: &mut RenderPipelineDescriptor,
        _: &MeshVertexBufferLayoutRef,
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

/// Registers [`LeafMaterial`] for forward raster rendering. Without this
/// plugin scatters keep their standard materials, even with a [`Leaf`].
pub struct LeafPlugin;

impl Plugin for LeafPlugin {
    fn build(&self, app: &mut App) {
        if app.is_plugin_added::<Self>() {
            return;
        }
        app.init_resource::<LeafLighting>();
        embedded_asset!(app, "leaf.wesl");
        if !app.is_plugin_added::<MaterialPlugin<LeafMaterial>>() {
            app.add_plugins(MaterialPlugin::<LeafMaterial>::default());
        }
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
        for (leaf, expected) in [(Leaf::BROAD, 3.0 / 7.0), (Leaf::NEEDLE, 1.0 / 3.0)] {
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
            assert_eq!(base.diffuse_transmission, expected);
            assert_eq!(base.thickness, 0.);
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
