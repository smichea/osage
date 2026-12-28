// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

use bevy::{
    asset::{AssetEventSystems, embedded_asset},
    image::ImageSampler,
    prelude::*,
    render::{RenderApp, render_resource::AsBindGroup},
    shader::ShaderRef,
};

use super::{LeftOut, Picture, Technique};

/// Reconstruct the scene beneath the native-size UI using pixel overlap
/// and limited slopes (D-1278). Add alongside [`crate::OsageRenderPlugin`].
///
/// The filter needs four inner texels and four filtered neighbours per
/// enlarged pixel. It has no history or extra render target. Without this
/// plugin, or with [`Technique::Upscaling`] left out, the scene uses Bevy's
/// ordinary image node.
pub struct AreaUpscalingPlugin;

impl Plugin for AreaUpscalingPlugin {
    fn build(&self, app: &mut App) {
        if app.get_sub_app(RenderApp).is_none() {
            return;
        }
        embedded_asset!(app, "area.wesl");
        app.add_plugins(UiMaterialPlugin::<AreaMaterial>::default())
            .add_systems(PostUpdate, present.before(AssetEventSystems));
    }
}

/// Only the presentation node created by the resolution plugin.
#[derive(Component)]
pub(super) struct SceneImage;

#[derive(Asset, AsBindGroup, Clone, TypePath)]
struct AreaMaterial {
    #[texture(0)]
    #[sampler(1)]
    source: Handle<Image>,
}

impl UiMaterial for AreaMaterial {
    fn fragment_shader() -> ShaderRef {
        "embedded://osage_render/resolution/area.wesl".into()
    }
}

fn present(
    mut commands: Commands,
    picture: Res<Picture>,
    left_out: Res<LeftOut>,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<AreaMaterial>>,
    screen: Single<(Entity, Option<&MaterialNode<AreaMaterial>>), With<SceneImage>>,
) {
    let (entity, node) = *screen;
    let disabled = left_out.0.contains(&Technique::Upscaling);
    if !picture.is_changed() && node.is_none() == disabled {
        return;
    }
    if disabled {
        if node.is_some() {
            if let Some(mut image) = images.get_mut(&picture.image) {
                image.sampler = ImageSampler::Default;
            }
            commands
                .entity(entity)
                .remove::<MaterialNode<AreaMaterial>>()
                .insert(ImageNode::new(picture.image.clone()));
        }
        return;
    }
    if let Some(mut image) = images.get_mut(&picture.image) {
        // The four outer samples interpolate across one axis even when
        // the application uses nearest-neighbour sampling elsewhere.
        image.sampler = ImageSampler::linear();
    }
    let source = picture.image.clone();
    if let Some(mut material) = node.and_then(|m| materials.get_mut(&m.0)) {
        // Resizing replaces the texture behind the same handle. Invalidate
        // the material's old bind group in the same asset update.
        material.source = source;
    } else {
        let material = materials.add(AreaMaterial { source });
        commands.entity(entity).remove::<ImageNode>().insert(MaterialNode(material));
    }
}
