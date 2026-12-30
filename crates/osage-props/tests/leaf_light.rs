// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! D-1250. Set VK_DRIVER_FILES to the SwiftShader Vulkan ICD and run
//! `cargo test -p osage-props --test leaf_light -- --ignored --nocapture`.

#![cfg(not(target_arch = "wasm32"))]

mod support;

use std::f32::consts::{PI, TAU};

use bevy::{
    asset::RenderAssetUsages,
    camera::visibility::NoFrustumCulling,
    core_pipeline::prepass::{DepthPrepass, NormalPrepass},
    light::{
        CascadeShadowConfigBuilder, EnvironmentMapLight, IrradianceVolume, NotShadowCaster, NotShadowReceiver,
        TransmittedShadowReceiver,
    },
    mesh::{
        Indices, PrimitiveTopology, VertexAttributeValues,
        morph::{MeshMorphWeights, MorphAttributes},
        skinning::{SkinnedMesh, SkinnedMeshInverseBindposes},
    },
    pbr::{ContactShadows, Lightmap},
    post_process::motion_blur::MotionBlur,
    prelude::*,
    render::render_resource::{Extent3d, TextureDimension, TextureFormat, TextureViewDescriptor, TextureViewDimension},
};
use osage_props::{Leaf, LeafMaterial, LeafPlugin, lod};
use support::{at, eye, sees, shoot, shoot_moving, software_view};

// Each pair shows the same sheet facing the eye, then turned round.
// Rows are opaque, native transmission, broad leaf, needle and blocked broad leaf.
const CELL: u32 = 32;
const VARIANTS: [&str; 4] = ["tangents only", "flat normal map", "no tangents", "bright mask"];
const COLUMNS: usize = VARIANTS.len() * 2;
type Grid = [[Vec3; COLUMNS]; 5];

/// The colour of a pair's sheet: the last lets through only what it does not
/// reflect.
fn colour(pair: usize) -> Vec3 {
    if pair == 3 { Vec3::splat(0.8) } else { Vec3::new(0.10, 0.16, 0.05) }
}

fn sheets(world: &mut World) -> Entity {
    // Sampled diffuse value .8, as `colour` says.
    let bright = world.resource_mut::<Assets<Image>>().add(Image::new(
        Extent3d { width: 8, height: 1, depth_or_array_layers: 1 },
        TextureDimension::D2,
        [0, 0, 255, 255, 255, 255, 0, 0].into_iter().flat_map(|a| [204, 204, 204, a]).collect(),
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    let flat = world.resource_mut::<Assets<Image>>().add(Image::new_fill(
        Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
        TextureDimension::D2,
        &[128, 128, 255, 255],
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    let square = Rectangle::new(0.8, 0.8).mesh().build();
    let mut meshes = world.resource_mut::<Assets<Mesh>>();
    let tangents = meshes.add(square.clone().with_generated_tangents().unwrap());
    let plain = meshes.add(square);
    let blocker = meshes.add(Cuboid::new(COLUMNS as f32 + 1., 0.8, 0.08));
    for (pair, (mesh, normal_map_texture)) in
        [(&tangents, None), (&tangents, Some(flat)), (&plain, None), (&tangents, None)].into_iter().enumerate()
    {
        let masked = pair == 3;
        let rgb = if masked { Vec3::ONE } else { colour(pair) };
        let base = StandardMaterial {
            base_color: Color::linear_rgb(rgb.x, rgb.y, rgb.z),
            base_color_texture: masked.then(|| bright.clone()),
            alpha_mode: if masked { AlphaMode::Mask(0.5) } else { AlphaMode::Opaque },
            normal_map_texture,
            perceptual_roughness: 1.,
            reflectance: 0.,
            double_sided: true,
            cull_mode: None,
            ..default()
        };
        let mut materials = world.resource_mut::<Assets<StandardMaterial>>();
        let opaque = materials.add(base.clone());
        // Bevy partitions the supplied colour between reflection and transmission.
        // Keep the original reflected RGB and add 75% of it to the opposite lobe.
        let native = materials.add(StandardMaterial {
            base_color: Color::linear_rgb(rgb.x * 1.75, rgb.y * 1.75, rgb.z * 1.75),
            diffuse_transmission: 0.75 / 1.75,
            ..base.clone()
        });
        let mut leaves = world.resource_mut::<Assets<LeafMaterial>>();
        let broad = leaves.add(Leaf::BROAD.material(base.clone()));
        let needle = leaves.add(Leaf::NEEDLE.material(base));
        for side in 0..2 {
            let x = (pair * 2 + side) as f32 - (COLUMNS - 1) as f32 * 0.5;
            let turn = Quat::from_rotation_y(side as f32 * PI);
            let sheet = |y| (Mesh3d(mesh.clone()), Transform::from_xyz(x, y, 0.).with_rotation(turn));
            world.spawn((sheet(2.), MeshMaterial3d(opaque.clone())));
            world.spawn((sheet(1.), MeshMaterial3d(native.clone()), TransmittedShadowReceiver));
            for (y, material) in [(0., &broad), (-1., &needle), (-2., &broad)] {
                world.spawn((sheet(y), MeshMaterial3d(material.clone())));
            }
        }
    }
    // One metre behind the last row, centred along the ray to the back light.
    let solid = world.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial::default());
    world.spawn((Mesh3d(blocker), MeshMaterial3d(solid), Transform::from_xyz(0.2, -1.7, -1.))).id()
}

/// A sun with shadow maps.
fn sun(world: &mut World) -> Entity {
    let cascades = CascadeShadowConfigBuilder {
        num_cascades: 2,
        first_cascade_far_bound: 12.,
        maximum_distance: 80.,
        ..default()
    };
    world
        .spawn((DirectionalLight { illuminance: 100_000., shadow_maps_enabled: true, ..default() }, cascades.build()))
        .id()
}

/// How many pixels of `part` of a picture are not as in another, by more than
/// a fiftieth of their light.
fn differ(a: &Image, b: &Image, part: URect) -> usize {
    let pixels = (part.min.y..part.max.y).flat_map(|y| (part.min.x..part.max.x).map(move |x| (x, y)));
    pixels
        .filter(|&(x, y)| {
            let (a, b) = (at(a, x, y), at(b, x, y));
            !a.abs_diff_eq(b, 0.02 * a.max_element())
        })
        .count()
}

fn capture(app: &mut App, target: &Handle<Image>, light: Entity, position: Vec3) -> Grid {
    *app.world_mut().get_mut::<Transform>(light).unwrap() =
        Transform::from_translation(position).looking_at(Vec3::ZERO, Vec3::Y);
    let image = shoot(app, target);
    // Inside the rectangle but outside the opaque part of its mask.
    // The blocker behind the last row would also show through it.
    for col in COLUMNS as u32 - 2..COLUMNS as u32 {
        for row in 0..4 {
            for x in [6, 25] {
                let hole = at(&image, col * CELL + x, row * CELL + CELL / 2);
                assert_eq!(hole, Vec3::ZERO, "mask filled at ({col}, {row})");
            }
        }
    }
    // The central 8 × 8 pixels of each sheet.
    std::array::from_fn(|row| {
        std::array::from_fn(|col| {
            let inside = (12..20).flat_map(|y| (12..20).map(move |x| (x, y)));
            inside.map(|(x, y)| at(&image, col as u32 * CELL + x, row as u32 * CELL + y)).sum::<Vec3>() / 64.
        })
    })
}

fn check(front: Grid, back: Grid, metres: f32, prepass: bool) {
    for (pair, variant) in VARIANTS.iter().enumerate() {
        let i = pair * 2;
        let case = format!("{metres} m, normal prepass {prepass}, {variant}");
        for (row, label) in ["opaque", "Bevy", "broad", "needle", "blocked"].iter().enumerate() {
            println!("{case}, {label}: front {:.5?}, back {:.5?}", &front[row][i..i + 2], &back[row][i..i + 2]);
        }
        // Red, green and blue each.
        let near = |a: Vec3, b: Vec3, by: f32| a.abs_diff_eq(b, by);
        let reference = front[0][i];
        let dark = back[0][i].max_element() < reference.min_element() * 0.02;
        assert!(reference.min_element() > 0.03 && dark, "{case}: missing opaque control");
        assert!(near(front[1][i] / reference, Vec3::ONE, 0.02), "{case}: native reflection");
        assert!(near(back[1][i] / reference, Vec3::splat(0.75), 0.03), "{case}: native transmission");
        for (row, leaf) in [(2, Leaf::BROAD), (3, Leaf::NEEDLE)] {
            // No more than what the sheet does not reflect.
            let ratio = leaf.through().min((Vec3::ONE - colour(pair)) / colour(pair));
            for light in [&front, &back] {
                assert!(near(light[row][i + 1] / light[row][i], Vec3::ONE, 0.02), "{case}: winding, row {row}");
            }
            for col in i..i + 2 {
                assert!(near(front[row][col] / reference, Vec3::ONE, 0.02), "{case}: reflection, row {row}");
                assert!(near(back[row][col] / front[row][col], ratio, 0.03), "{case}: ratio, row {row}");
            }
        }
        for col in i..i + 2 {
            assert!(near(front[4][col] / reference, Vec3::ONE, 0.02), "{case}: blocked sheet missing");
            let leaked = back[4][col].max_element() > back[2][col].max_element() * 0.02;
            assert!(!leaked, "{case}: light leaked through blocker");
        }
    }
}

#[test]
#[ignore = "requires the SwiftShader Vulkan CPU ICD"]
fn foliage_keeps_both_faces_lit_and_receives_transmitted_shadows() {
    let mut app = software_view(App::new(), LeafPlugin);
    let world = app.world_mut();
    let blocker = sheets(world);
    let (target, eye) = eye(world, UVec2::new(COLUMNS as u32, 5) * CELL, 6., 2.5);
    let sun = sun(world);
    for prepass in [false, true] {
        if prepass {
            app.world_mut().entity_mut(eye).insert((NormalPrepass, DepthPrepass));
        }
        for metres in [6.0_f32, 40.] {
            app.world_mut().entity_mut(eye).insert((Transform::from_xyz(0., 0., metres), sees(metres, 2.5)));
            let front = capture(&mut app, &target, sun, Vec3::new(0.2, 0.3, 1.));
            let back = capture(&mut app, &target, sun, Vec3::new(0.2, 0.3, -1.));
            check(front, back, metres, prepass);
        }
    }
    // A lamp alone behind the sheets. Compare the same pixels with the
    // blocker present and removed, so a black sheet cannot pass by accident.
    app.world_mut().despawn(sun);
    let lamp = app
        .world_mut()
        .spawn(PointLight { intensity: 25_000_000., range: 20., shadow_maps_enabled: true, ..default() })
        .id();
    let position = Vec3::new(0., -1., -4.);
    let blocked = capture(&mut app, &target, lamp, position);
    app.world_mut().despawn(blocker);
    let clear = capture(&mut app, &target, lamp, position);
    println!("Lamp, blocked {:.5?}, clear {:.5?}", blocked[4], clear[4]);
    for column in 0..COLUMNS {
        let [clear, blocked] = [clear, blocked].map(|light| light[4][column].max_element());
        assert!(clear > 0.005, "no transmitted lamp light at column {column}");
        assert!(blocked < clear * 0.02, "unshadowed lamp at column {column}");
    }
}

/// Texels of 0 to 1, in what a shader reads by direction or by place.
fn grey(size: Extent3d, cube: bool, texels: &[u8]) -> Image {
    let dimension = if cube { TextureDimension::D2 } else { TextureDimension::D3 };
    let told = texels.iter().flat_map(|&v| [v, v, v, 255]).collect();
    let mut image = Image::new(size, dimension, told, TextureFormat::Rgba8Unorm, RenderAssetUsages::RENDER_WORLD);
    if cube {
        let dimension = Some(TextureViewDimension::Cube);
        image.texture_view_descriptor = Some(TextureViewDescriptor { dimension, ..default() });
    }
    image
}

/// A leaf adds lights up by itself, not as Bevy does for its own material.
#[test]
#[ignore = "requires the SwiftShader Vulkan CPU ICD"]
fn a_leaf_takes_each_light_as_any_sheet_and_from_both_sides() {
    const SIZE: u32 = 96;
    let mut app = software_view(App::new(), LeafPlugin);
    let world = app.world_mut();
    let (target, eye) = eye(world, UVec2::splat(SIZE), 6., 0.5);
    let mut images = world.resource_mut::<Assets<Image>>();
    let pixel = Extent3d { width: 1, height: 1, depth_or_array_layers: 1 };
    // A relief, and how much of the sky it leaves.
    let [bumps, open] = [[190, 128, 238, 255], [160, 0, 0, 255]].map(|texel| {
        let (dimension, usage) = (TextureDimension::D2, RenderAssetUsages::RENDER_WORLD);
        images.add(Image::new_fill(pixel, dimension, &texel, TextureFormat::Rgba8Unorm, usage))
    });
    let baked = images.add(Image::new(
        Extent3d { width: 2, ..pixel },
        TextureDimension::D2,
        vec![255, 128, 64, 255, 32, 64, 128, 255],
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    // From the eye's side alone, then from all around. Cube maps count Z the
    // other way; probes have what comes from +X, -X, +Y, -Y, +Z, -Z.
    let mut around = |lit: [u8; 6]| {
        let [right, left, up, down, near, far] = lit;
        let sky = grey(Extent3d { depth_or_array_layers: 6, ..pixel }, true, &[right, left, up, down, far, near]);
        let probe = Extent3d { width: 1, height: 2, depth_or_array_layers: 3 };
        [sky, grey(probe, false, &lit)].map(|image| images.add(image))
    };
    let (before, everywhere) = (around([0, 0, 0, 0, 255, 0]), around([255; 6]));
    let sky = |map: &Handle<Image>| EnvironmentMapLight {
        diffuse_map: map.clone(),
        specular_map: map.clone(),
        intensity: 9_000.,
        ..default()
    };
    let probe = |voxels: &Handle<Image>| {
        let volume = IrradianceVolume { voxels: voxels.clone(), intensity: 9_000., ..default() };
        (volume, Transform::from_scale(Vec3::splat(4.)))
    };

    // A sheet that shines, not facing the eye, with a bar just before it.
    let mut sheet = Rectangle::new(0.8, 0.8).mesh().build().with_generated_tangents().unwrap();
    let uvs = sheet.attribute(Mesh::ATTRIBUTE_UV_0).unwrap().clone();
    sheet.insert_attribute(Mesh::ATTRIBUTE_UV_1, uvs);
    let mut meshes = world.resource_mut::<Assets<Mesh>>();
    let (sheet, bar) = (meshes.add(sheet), meshes.add(Cuboid::new(0.1, 0.5, 0.05)));
    let base = StandardMaterial {
        base_color: Color::linear_rgb(0.10, 0.16, 0.05),
        normal_map_texture: Some(bumps),
        occlusion_texture: Some(open),
        perceptual_roughness: 0.4,
        reflectance: 0.7,
        lightmap_exposure: 9_000.,
        double_sided: true,
        cull_mode: None,
        ..default()
    };
    let dull = StandardMaterial { perceptual_roughness: 1., reflectance: 0., ..base.clone() };
    // Bevy's own transmission, of three quarters of what is reflected.
    let native = world.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial {
        base_color: Color::linear_rgb(0.10 * 1.75, 0.16 * 1.75, 0.05 * 1.75),
        diffuse_transmission: 0.75 / 1.75,
        ..dull.clone()
    });
    let looks = [base, dull].map(|base| {
        let leaf = world.resource_mut::<Assets<LeafMaterial>>().add(Leaf::BROAD.material(base.clone()));
        (world.resource_mut::<Assets<StandardMaterial>>().add(base), leaf)
    });
    let solid = world.resource_mut::<Assets<StandardMaterial>>().add(StandardMaterial::default());
    world.spawn((Mesh3d(bar), MeshMaterial3d(solid), Transform::from_xyz(0.1, 0., 0.12)));
    let sheet = world.spawn((Mesh3d(sheet), Transform::IDENTITY)).id();
    // The picture of the sheet in the standard material, then in the leaf's.
    let both = |app: &mut App, (standard, leaf): &(Handle<StandardMaterial>, Handle<LeafMaterial>)| {
        let mut entity = app.world_mut().entity_mut(sheet);
        entity.remove::<MeshMaterial3d<LeafMaterial>>().insert(MeshMaterial3d(standard.clone()));
        let expected = shoot(app, &target);
        let mut entity = app.world_mut().entity_mut(sheet);
        entity.remove::<MeshMaterial3d<StandardMaterial>>().insert(MeshMaterial3d(leaf.clone()));
        [expected, shoot(app, &target)]
    };
    let pixels = || (0..SIZE).flat_map(|y| (0..SIZE).map(move |x| (x, y)));
    let all = URect::from_corners(UVec2::ZERO, UVec2::splat(SIZE));

    let mut place = Transform::from_xyz(0.8, 1.2, 4.).looking_at(Vec3::ZERO, Vec3::Y);
    let lamp = PointLight { intensity: 25_000_000., range: 20., shadow_maps_enabled: true, ..default() };
    let spot = SpotLight { intensity: 25_000_000., range: 20., shadow_maps_enabled: true, ..default() };
    let mut untouched = Vec::new();
    for contact in [false, true] {
        if contact {
            app.world_mut().entity_mut(eye).insert(ContactShadows::default());
        }
        for light in ["sun", "lamp", "spot", "baked", "probe", "sky"] {
            let world = app.world_mut();
            let shines = match light {
                "sun" => {
                    let sun = sun(world);
                    world.get_mut::<DirectionalLight>(sun).unwrap().contact_shadows_enabled = contact;
                    world.entity_mut(sun).insert(place).id()
                }
                "lamp" => world.spawn((PointLight { contact_shadows_enabled: contact, ..lamp }, place)).id(),
                "spot" => world.spawn((SpotLight { contact_shadows_enabled: contact, ..spot }, place)).id(),
                "baked" => {
                    let uv_rect = Rect::new(0., 0., 1., 1.);
                    let baked = Lightmap { image: baked.clone(), uv_rect, bicubic_sampling: false };
                    world.entity_mut(sheet).insert(baked);
                    world.spawn_empty().id()
                }
                "probe" => world.spawn(probe(&before[1])).id(),
                _ => world.entity_mut(eye).insert(sky(&before[0])).id(),
            };
            let [expected, drawn] = both(&mut app, &looks[0]);
            let most = pixels().map(|(x, y)| at(&expected, x, y).max_element()).fold(0., f32::max);
            let off = pixels().map(|(x, y)| (at(&expected, x, y) - at(&drawn, x, y)).abs().max_element());
            let off = off.fold(0., f32::max);
            println!("{light}, contact shadows {contact}: {off:.6} off, of {most:.4}");
            assert!(most > 0.02, "no light from the {light}");
            assert!(off < 0.004 * most, "the {light} lights a leaf {off} off");
            // The bar's shadow gains what a shadow map leaves out beside it.
            if ["sun", "lamp", "spot"].contains(&light) {
                untouched.push(expected);
                if contact {
                    let touched = differ(&untouched[untouched.len() - 4], &untouched[untouched.len() - 1], all);
                    println!("{light}: {touched} pixels in contact shadow");
                    assert!(touched > 50, "no contact shadow from the {light}");
                }
            }
            let world = app.world_mut();
            world.entity_mut(sheet).remove::<Lightmap>();
            if shines == eye {
                world.entity_mut(eye).remove::<EnvironmentMapLight>();
            } else {
                world.despawn(shines);
            }
        }
    }
    // Left of the bar.
    let (x, y) = (SIZE / 5, SIZE / 2);
    // From behind alone.
    place = Transform::from_xyz(0.8, 1.2, -4.).looking_at(Vec3::ZERO, Vec3::Y);
    for light in ["sun", "lamp", "spot"] {
        let world = app.world_mut();
        let shines = match light {
            "sun" => {
                let sun = sun(world);
                world.entity_mut(sun).insert(place).id()
            }
            "lamp" => world.spawn((lamp, place)).id(),
            _ => world.spawn((spot, place)).id(),
        };
        let [expected, drawn] = both(&mut app, &(native.clone(), looks[1].1.clone()));
        let ratio = at(&drawn, x, y) / at(&expected, x, y);
        println!("{light} from behind: {ratio:.4} of three quarters");
        assert!(at(&expected, x, y).min_element() > 0.01, "nothing through from the {light}");
        assert!(ratio.abs_diff_eq(Leaf::BROAD.through() / 0.75, 0.01), "{light}: {ratio}");
        app.world_mut().despawn(shines);
    }
    // As bright from behind: the leaf lets some of it through, and shows it
    // beside what it reflects.
    for light in ["probe", "sky"] {
        let world = app.world_mut();
        let shines = match light {
            "probe" => world.spawn(probe(&everywhere[1])).id(),
            _ => world.entity_mut(eye).insert(sky(&everywhere[0])).id(),
        };
        let [expected, drawn] = both(&mut app, &looks[1]);
        let ratio = at(&drawn, x, y) / at(&expected, x, y);
        println!("{light} all around: {ratio:.4}");
        assert!(ratio.abs_diff_eq(Vec3::ONE + Leaf::BROAD.through(), 0.01), "{light}: {ratio}");
        if shines != eye {
            app.world_mut().despawn(shines);
        }
    }
}

/// The leaf's vertex programs repeat what Bevy's keep to themselves.
#[test]
#[ignore = "requires the SwiftShader Vulkan CPU ICD"]
fn a_leaf_is_moved_by_a_skeleton_and_by_morph_targets_as_any_mesh() {
    const SIZE: u32 = 96;
    let mut app = software_view(App::new(), LeafPlugin);
    let world = app.world_mut();
    let (target, eye) = eye(world, UVec2::new(4, 1) * SIZE, 6., 0.5);
    let sun = sun(world);
    *world.get_mut::<Transform>(sun).unwrap() = Transform::from_xyz(0.6, 0.3, 1.).looking_at(Vec3::ZERO, Vec3::Y);
    // Tilted, for the tangents to matter.
    let bumps = world.resource_mut::<Assets<Image>>().add(Image::new_fill(
        Extent3d { width: 1, height: 1, depth_or_array_layers: 1 },
        TextureDimension::D2,
        &[190, 128, 238, 255],
        TextureFormat::Rgba8Unorm,
        RenderAssetUsages::RENDER_WORLD,
    ));
    let base = StandardMaterial {
        base_color: Color::linear_rgb(0.10, 0.16, 0.05),
        normal_map_texture: Some(bumps),
        perceptual_roughness: 1.,
        reflectance: 0.,
        double_sided: true,
        cull_mode: None,
        ..default()
    };
    let leaf = world.resource_mut::<Assets<LeafMaterial>>().add(Leaf::BROAD.material(base.clone()));
    let mut materials = world.resource_mut::<Assets<StandardMaterial>>();
    let (standard, wall) = (materials.add(base), materials.add(Color::WHITE));
    let mut meshes = world.resource_mut::<Assets<Mesh>>();
    let behind = meshes.add(Rectangle::new(6., 2.));
    // The skeleton turns the upper edge, the first two corners, and pushes it
    // aside; the target pushes and turns it too.
    let sheet = Rectangle::new(0.5, 0.5).mesh().build().with_generated_tangents().unwrap();
    let push = MorphAttributes::new(Vec3::new(0.3, 0.1, 0.1), Vec3::X, Vec3::NEG_Z);
    let meshes: Vec<(Handle<Mesh>, bool, bool)> = [(false, false), (true, false), (false, true), (true, true)]
        .into_iter()
        .map(|(skeleton, morph)| {
            let mut mesh = sheet.clone();
            if skeleton {
                let (upper, lower) = ([0., 1., 0., 0.], [1., 0., 0., 0.]);
                mesh.insert_attribute(
                    Mesh::ATTRIBUTE_JOINT_INDEX,
                    VertexAttributeValues::Uint16x4(vec![[0, 1, 0, 0]; 4]),
                );
                mesh.insert_attribute(Mesh::ATTRIBUTE_JOINT_WEIGHT, vec![upper, upper, lower, lower]);
            }
            if morph {
                mesh.set_morph_targets(vec![push, push, default(), default()]);
            }
            (meshes.add(mesh), skeleton, morph)
        })
        .collect();
    world.spawn((Mesh3d(behind), MeshMaterial3d(wall), Transform::from_xyz(0., 0., -0.2)));
    let bind = world
        .resource_mut::<Assets<SkinnedMeshInverseBindposes>>()
        .add(SkinnedMeshInverseBindposes::from(vec![Mat4::IDENTITY; 2]));
    // Where each stands in the end; and what moves it.
    let (mut sheets, mut moves) = (Vec::new(), Vec::new());
    for (i, (mesh, skeleton, morph)) in meshes.into_iter().enumerate() {
        let stands = Transform::from_xyz(i as f32 - 1.5, 0., 0.);
        let sheet = world.spawn((Mesh3d(mesh), stands, NoFrustumCulling)).id();
        if skeleton {
            let turned = Transform::from_xyz(-0.15, 0., 0.05).with_rotation(Quat::from_rotation_y(0.7));
            let joints = [stands, stands * turned].map(|pose| (world.spawn(pose).id(), pose));
            moves.extend(joints);
            let joints = joints.map(|(joint, _)| joint).to_vec();
            world.entity_mut(sheet).insert(SkinnedMesh { inverse_bindposes: bind.clone(), joints });
        }
        if morph {
            world.entity_mut(sheet).insert(MeshMorphWeights::Value { weights: vec![0.5] });
        }
        sheets.push(sheet);
        moves.push((sheet, stands));
    }
    let step = |world: &mut World, to_come: u32| {
        let by = to_come as f32;
        for (moved, stands) in &moves {
            *world.get_mut::<Transform>(*moved).unwrap() = Transform::from_xyz(-0.03 * by, 0.02 * by, 0.) * *stands;
        }
        for sheet in &sheets {
            if let Some(mut weights) = world.get_mut::<MeshMorphWeights>(*sheet) {
                *weights = MeshMorphWeights::Value { weights: vec![0.5 - 0.1 * by] };
            }
        }
    };
    let mut still = None;
    for passes in ["the picture alone", "depth and normals before it", "blurred as it moves"] {
        match passes {
            "depth and normals before it" => _ = app.world_mut().entity_mut(eye).insert((DepthPrepass, NormalPrepass)),
            "blurred as it moves" => {
                app.world_mut().entity_mut(eye).insert(MotionBlur { shutter_angle: 1., samples: 4 });
            }
            _ => (),
        }
        for sheet in &sheets {
            let mut sheet = app.world_mut().entity_mut(*sheet);
            sheet.remove::<MeshMaterial3d<LeafMaterial>>().insert(MeshMaterial3d(standard.clone()));
        }
        let expected = shoot_moving(&mut app, &target, step);
        for sheet in &sheets {
            let mut sheet = app.world_mut().entity_mut(*sheet);
            sheet.remove::<MeshMaterial3d<StandardMaterial>>().insert(MeshMaterial3d(leaf.clone()));
        }
        let drawn = shoot_moving(&mut app, &target, step);
        // Each sheet with its shadow on the wall.
        let cell = |i: u32| URect::new(i * SIZE, 0, (i + 1) * SIZE, SIZE);
        let few = (SIZE * SIZE / 50) as usize;
        let still = still.get_or_insert_with(|| expected.clone());
        for i in 0..4 {
            let (off, blurred) = (differ(&expected, &drawn, cell(i)), differ(still, &expected, cell(i)));
            println!("{passes}, sheet {i}: {off} pixels off, {blurred} blurred");
            assert_eq!(off, 0, "{passes}: the leaf of sheet {i} is not where the standard material's is");
            assert!(blurred > few || passes != "blurred as it moves", "sheet {i} does not move");
        }
        // Each is posed another way.
        let light = |i: u32, x: u32, y: u32| at(&expected, i * SIZE + x, y);
        for (i, j) in [(0, 1), (0, 2), (0, 3), (1, 2), (1, 3), (2, 3)] {
            let pixels = (0..SIZE).flat_map(|y| (0..SIZE).map(move |x| (x, y)));
            let other = pixels.filter(|&(x, y)| !light(i, x, y).abs_diff_eq(light(j, x, y), 0.02)).count();
            assert!(other > few, "{i} and {j} look the same");
        }
    }
}

/// A crown two metres wide of leaves turned every way, each a sheet of its own.
fn leaves() -> Mesh {
    let at = |i: u32, by: f32| (i as f32 * by).fract();
    let (mut positions, mut normals, mut indices) = (Vec::new(), Vec::new(), Vec::new());
    for i in 0..400 {
        let middle = Vec3::new(at(i, 0.819_173), at(i, 0.671_044), at(i, 0.549_700)) * 2. - 1.;
        let turned = Quat::from_euler(EulerRot::XYZ, at(i, 0.618_034) * TAU, at(i, 0.414_214) * TAU, 0.);
        for corner in [Vec2::NEG_ONE, Vec2::new(1., -1.), Vec2::ONE, Vec2::new(-1., 1.)] {
            positions.push((middle + turned * (corner * 0.06).extend(0.)).to_array());
            normals.push((turned * Vec3::Z).to_array());
        }
        indices.extend([0, 1, 2, 0, 2, 3].map(|corner| 4 * i + corner));
    }
    Mesh::new(PrimitiveTopology::TriangleList, RenderAssetUsages::default())
        .with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, positions)
        .with_inserted_attribute(Mesh::ATTRIBUTE_NORMAL, normals)
        .with_inserted_indices(Indices::U32(indices))
}

/// The shader's law of thinning, beside meshes whose leaves have the size that
/// [`lod::Thinning`] tells: on the screen, in a shadow map, in the passes
/// before the picture, and from one frame to the next.
#[test]
#[ignore = "requires the SwiftShader Vulkan CPU ICD"]
fn a_crown_thins_as_it_is_told_in_every_pass() {
    const SIZE: u32 = 192;
    const FAR: f32 = 6.;
    let mut app = software_view(App::new(), LeafPlugin);
    let world = app.world_mut();
    let (target, eye) = eye(world, UVec2::splat(SIZE), FAR, 1.4);
    let sun = sun(world);
    *world.get_mut::<Transform>(sun).unwrap() = Transform::from_xyz(1., 0.6, 1.5).looking_at(Vec3::ZERO, Vec3::Y);
    let mesh = leaves();
    let crown = lod::Crown::of(&mesh).expect("an aggregate");
    let thinning = lod::Thinning { start: FAR * 0.3_f32.sqrt(), least: 0.02, fade: 0.25, growth: 0.9 };
    let share = thinning.share(FAR);
    // Each leaf as large as the law has it.
    let told = crown.told();
    let VertexAttributeValues::Unorm16x4(pieces) = &told else { panic!("four of 16 bits") };
    let positions = mesh.attribute(Mesh::ATTRIBUTE_POSITION).and_then(|p| p.as_float3()).unwrap();
    let thinned: Vec<[f32; 3]> = positions
        .iter()
        .zip(pieces)
        .map(|(p, piece)| {
            let [x, y, z, rank] = piece.map(|v| f32::from(v) / f32::from(u16::MAX));
            let centre = crown.low + Vec3::new(x, y, z) * crown.size;
            (centre + (Vec3::from(*p) - centre) * thinning.grown(rank, share)).to_array()
        })
        .collect();
    let thinned = mesh.clone().with_inserted_attribute(Mesh::ATTRIBUTE_POSITION, thinned);
    let grown = thinning.others(0.4);
    let coarser = crown.level(&mesh, 0.4, grown).expect("some leaves left");

    let base = StandardMaterial {
        base_color: Color::linear_rgb(0.3, 0.6, 0.2),
        perceptual_roughness: 1.,
        reflectance: 0.,
        ..default()
    };
    let mut look = |mesh: Mesh, grown: Option<f32>| {
        let mut material = Leaf::BROAD.material(base.clone());
        if let Some(grown) = grown {
            material.extension.thin(thinning, (crown.low, crown.size), grown);
        }
        let material = world.resource_mut::<Assets<LeafMaterial>>().add(material);
        (Mesh3d(world.resource_mut::<Assets<Mesh>>().add(mesh)), MeshMaterial3d(material))
    };
    let whole = look(mesh.clone(), None);
    let expected = look(thinned, None);
    let told = [
        ("the whole mesh", look(mesh.with_inserted_attribute(lod::ATTRIBUTE_PIECE, told.clone()), Some(1.))),
        ("a coarser mesh", look(coarser, Some(grown))),
    ];
    let wall = world.resource_mut::<Assets<Mesh>>().add(Rectangle::new(8., 8.));
    let white = world.resource_mut::<Assets<StandardMaterial>>().add(Color::WHITE);
    world.spawn((Mesh3d(wall), MeshMaterial3d(white), Transform::from_xyz(0., 0., -1.5), NotShadowCaster));
    // Lit without shadows, for a leaf that has grown to be as bright.
    let tree = world.spawn((Transform::IDENTITY, NotShadowReceiver)).id();
    let step = |world: &mut World, to_come: u32| {
        *world.get_mut::<Transform>(tree).unwrap() = Transform::from_xyz(-0.05 * to_come as f32, 0., 0.);
    };
    let drawn = |app: &mut App, look: &(Mesh3d, MeshMaterial3d<LeafMaterial>)| {
        app.world_mut().entity_mut(tree).insert(look.clone());
        shoot_moving(app, &target, step)
    };
    let all = URect::from_corners(UVec2::ZERO, UVec2::splat(SIZE));
    let few = (SIZE * SIZE / 200) as usize;
    let mut still = None;
    for passes in ["the picture alone", "depth before it", "blurred as it moves"] {
        match passes {
            "depth before it" => _ = app.world_mut().entity_mut(eye).insert(DepthPrepass),
            "blurred as it moves" => {
                app.world_mut().entity_mut(eye).insert(MotionBlur { shutter_angle: 1., samples: 4 });
            }
            _ => (),
        }
        let [before, after] = [&whole, &expected].map(|look| drawn(&mut app, look));
        let still = still.get_or_insert_with(|| after.clone());
        let (thinned, blurred) = (differ(&before, &after, all), differ(still, &after, all));
        println!("{passes}: {thinned} pixels change as the crown thins, {blurred} as it moves");
        assert!(thinned > 10 * few, "the crown does not thin");
        assert!((blurred > 10 * few) == (passes == "blurred as it moves"), "{passes}: {blurred} blurred");
        for (which, look) in &told {
            let off = differ(&after, &drawn(&mut app, look), all);
            println!("{passes}, {which}: {off} pixels off of {}", SIZE * SIZE);
            assert!(off < few, "{passes}, {which}: {off} pixels are not as told");
        }
    }
}
