// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Photographs a model of the asset manifest from every direction of a
//! [`Grid`], one picture per view, for the holographic textures experiment
//! (issue #7):
//!
//!     hologram-bake OUT [MODEL] [SIZE] [X,Y,Z,R]
//!
//! MODEL is a glTF file under the manifest's content (default: Poly
//! Haven's urban apartments facade), SIZE the pictures' side in pixels
//! (default 512), X,Y,Z,R the part of it framed — a sphere's centre and
//! radius, m (default: the whole model). Each view is orthographic — no perspective, the object
//! framed the same in every picture, so that a view differs from the next
//! only by the turn of the viewing angle — under one fixed sun, on a grey
//! ground colour, or on magenta with `HOLOGRAM_KEY=1` (drawn as nothing
//! by the hologram's shader). `HOLOGRAM_FRAME_ONLY=1` writes the framing
//! (`hologram.json`) and takes no view (see `tools/hologram-groups.py`). Without a window: the pictures are drawn off screen.

use std::{path::PathBuf, time::Duration};

use bevy::{
    app::ScheduleRunnerPlugin,
    asset::RenderAssetUsages,
    camera::{RenderTarget, ScalingMode, primitives::Aabb},
    prelude::*,
    render::{
        RenderPlugin,
        render_resource::{Extent3d, TextureDimension, TextureFormat, TextureUsages},
        view::screenshot::{Screenshot, save_to_disk},
    },
    window::ExitCondition,
    winit::WinitPlugin,
};
use bevy::{
    camera::visibility::RenderLayers,
    core_pipeline::tonemapping::{DebandDither, Tonemapping},
    render::view::Msaa,
};
use osage_hologram::{DepthMaterial, DepthPlugin, Framing, Grid, NormalMaterial, Scene};

const FACADE: &str = "polyhaven/modular_urban_apartments_facade/modular_urban_apartments_facade_1k.gltf";
/// Frames drawn at a view before it is photographed, and after the last
/// before the program ends (for the pictures to be written).
const SETTLE: u32 = 4;
const WIND_DOWN: u32 = 60;
/// The other three passes use layers 1..=3. Leave the pipeline warm-up
/// meshes at their default layer, outside all four photographs.
const COLOUR: usize = 4;

#[derive(Resource)]
struct Bake {
    out: PathBuf,
    size: u32,
    grid: Grid,
    path: Vec<(usize, usize)>,
    /// The view being photographed, and the frames it has been drawn.
    at: usize,
    frames: u32,
    /// The part framed: its centre and radius; the whole object's, once it
    /// has loaded, unless given.
    bounds: Option<(Vec3, f32)>,
    /// Whether the model has loaded and stands in place.
    loaded: bool,
    target: Handle<Image>,
    camera: Option<Entity>,
    /// The depth pictures: their target, camera and material (a twin of
    /// the model on its own layer, drawn by depth).
    depth_target: Handle<Image>,
    depth_camera: Option<Entity>,
    /// One depth material per material of the model (each cutting its
    /// leaves as the model's does), all told each view's direction.
    depth_materials: Vec<Handle<DepthMaterial>>,
    /// The pictures of the colour without light and of the normals, for a
    /// hologram lit where it is drawn: their targets and cameras (each a
    /// twin of the model on a layer of its own: 2 unlit, 3 by normals).
    albedo_target: Handle<Image>,
    albedo_camera: Option<Entity>,
    normal_target: Handle<Image>,
    normal_camera: Option<Entity>,
    /// The views' height to width: given (HOLOGRAM_ASPECT), or made to fit
    /// the object once measured (a scene's).
    aspect: f32,
    fit_aspect: bool,
    /// Where the hologram stands in its world (a scene's), for its framing file.
    stands: [f32; 7],
    /// The pictures' targets are made once the framing is known.
    targets_made: bool,
}

/// The scene to photograph, when given as a file (`HOLOGRAM_SCENE`).
#[derive(Resource)]
struct SceneFile(Option<Scene>);

fn main() -> anyhow::Result<()> {
    let mut args = std::env::args().skip(1);
    let out = PathBuf::from(anyhow::Context::with_context(args.next(), || "hologram-bake OUT [MODEL] [SIZE]")?);
    let model = args.next().filter(|m| !m.is_empty()).unwrap_or_else(|| FACADE.to_owned());
    let size: u32 =
        anyhow::Context::with_context(args.next().map_or(Ok(512), |s| s.parse::<u32>()), || "SIZE in pixels")?;
    let framed = match args.next() {
        Some(region) => {
            let n: Vec<f32> = region.split(',').map(str::parse).collect::<Result<_, _>>()?;
            let [x, y, z, r] = n[..] else { anyhow::bail!("X,Y,Z,R: a centre and a radius") };
            Some((Vec3::new(x, y, z), r))
        }
        None => None,
    };
    std::fs::create_dir_all(&out)?;
    let root = anyhow::Context::with_context(
        osage_content::root(),
        || "the asset manifest content is not here (OSAGE_ASSETS)",
    )?;
    // The grid, from the environment for experiments: HOLOGRAM_GRID =
    // "AZ_FROM,AZ_TO,AZ_STEP,EL_FROM,EL_TO,EL_STEP" (default: a facade's).
    let grid = match std::env::var("HOLOGRAM_GRID") {
        Ok(text) => {
            let n: Vec<f32> = text.split(',').map(str::parse).collect::<Result<_, _>>()?;
            let [a0, a1, a2, e0, e1, e2] = n[..] else { anyhow::bail!("HOLOGRAM_GRID takes six numbers") };
            Grid::new((a0, a1, a2), (e0, e1, e2))
        }
        Err(_) => Grid::facade(),
    };
    // A scene file: its models at their places, its own grid.
    let scene: Option<Scene> = match std::env::var("HOLOGRAM_SCENE") {
        Ok(file) => Some(serde_json::from_str(&std::fs::read_to_string(&file)?)?),
        Err(_) => None,
    };
    let grid = match &scene {
        Some(scene) => {
            let [a0, a1, a2, e0, e1, e2] = scene.grid;
            Grid::new((a0, a1, a2), (e0, e1, e2))
        }
        None => grid,
    };
    let given_aspect = std::env::var("HOLOGRAM_ASPECT").ok().and_then(|a| a.parse::<f32>().ok());
    let plugins = DefaultPlugins
        .build()
        .set(WindowPlugin { primary_window: None, exit_condition: ExitCondition::DontExit, ..default() })
        .set(RenderPlugin { synchronous_pipeline_compilation: true, ..default() })
        .set(AssetPlugin { file_path: root.to_string_lossy().into_owned(), ..default() })
        .disable::<WinitPlugin>();
    let exit = App::new()
        .add_plugins(plugins)
        .add_plugins(ScheduleRunnerPlugin::run_loop(Duration::ZERO))
        .add_plugins((osage_props::PropsPlugin, DepthPlugin))
        .insert_resource(Bake::new(out, size, grid, framed, given_aspect, scene.as_ref()))
        .insert_resource(SceneFile(scene))
        .insert_resource(ModelPath(model))
        .add_systems(Startup, setup)
        .add_systems(Update, photograph)
        // Scatter runs in Update, then transforms and bounds in PostUpdate.
        // The first photograph can use the twins on the following frame.
        .add_systems(Last, measure)
        .run();
    anyhow::ensure!(!exit.is_error(), "hologram-bake: incomplete scene");
    Ok(())
}

impl Bake {
    fn new(
        out: PathBuf,
        size: u32,
        grid: Grid,
        framed: Option<(Vec3, f32)>,
        given_aspect: Option<f32>,
        scene: Option<&Scene>,
    ) -> Self {
        Self {
            out,
            size,
            path: grid.path(),
            grid,
            at: 0,
            frames: 0,
            bounds: framed,
            loaded: false,
            target: Handle::default(),
            camera: None,
            depth_target: Handle::default(),
            depth_camera: None,
            depth_materials: Vec::new(),
            albedo_target: Handle::default(),
            albedo_camera: None,
            normal_target: Handle::default(),
            normal_camera: None,
            aspect: given_aspect.unwrap_or(1.0),
            fit_aspect: given_aspect.is_none() && scene.is_some(),
            stands: scene.map_or([0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0], |scene| scene.at),
            targets_made: false,
        }
    }
}

#[derive(Resource)]
struct ModelPath(String);

/// Saves a captured picture of numbers (a linear format Bevy's own saving
/// refuses) byte for byte: labelled sRGB only to be written, its bytes
/// unchanged.
fn save_numbers(path: PathBuf) -> impl FnMut(On<bevy::render::view::screenshot::ScreenshotCaptured>) {
    move |captured| {
        let mut image = captured.image.clone();
        image.texture_descriptor.format = TextureFormat::Rgba8UnormSrgb;
        match image.try_into_dynamic() {
            Ok(picture) => {
                if let Err(error) = picture.to_rgba8().save(&path) {
                    error!(?path, %error, "hologram-bake: cannot save a depth picture");
                }
            }
            Err(error) => error!(?path, %error, "hologram-bake: cannot read a depth picture"),
        }
    }
}

/// The pictures' ground: grey to measure compression, magenta to be keyed
/// out when the views are drawn.
fn background() -> Color {
    match std::env::var("HOLOGRAM_KEY").as_deref() {
        Ok("black") => Color::BLACK,
        Ok(_) => Color::srgb(1.0, 0.0, 1.0),
        Err(_) => Color::srgb(0.5, 0.5, 0.5),
    }
}

fn setup(mut commands: Commands, server: Res<AssetServer>, model: Res<ModelPath>, scene: Res<SceneFile>) {
    // A forest (HOLOGRAM_FOREST = "WIDTH,DEPTH,TREES,SEED"): the trees of
    // HOLOGRAM_TREES (glTF files, comma-separated) scattered over a plot
    // WIDTH wide along x (centred), DEPTH deep behind z 0, each turned and
    // sized by a seeded hash; else the one model at the origin.
    if let Some(scene) = &scene.0 {
        for model in &scene.models {
            let places = model
                .places
                .iter()
                .map(|[x, y, z, qx, qy, qz, qw, k]| {
                    Transform::from_xyz(*x, *y, *z)
                        .with_rotation(Quat::from_xyzw(*qx, *qy, *qz, *qw))
                        .with_scale(Vec3::splat(*k))
                })
                .collect();
            commands.spawn(osage_props::Scatter {
                model: server.load(model.path.clone()),
                places,
                using: if model.variants { osage_props::Use::Variants } else { osage_props::Use::Whole },
                within: None,
                shadows: true,
                lods: false,
                tint: None,
                opaque: true,
                lit_as_ground: false,
            });
        }
        info!(models = scene.models.len(), "hologram-bake: a scene");
    } else if let Ok(forest) = std::env::var("HOLOGRAM_FOREST") {
        let n: Vec<f32> = forest.split(',').filter_map(|v| v.parse().ok()).collect();
        let trees: Vec<String> =
            std::env::var("HOLOGRAM_TREES").unwrap_or_default().split(',').map(str::to_owned).collect();
        if let ([width, depth, count, seed], false) = (n.as_slice(), trees.is_empty()) {
            let (width, depth, count, seed) = (*width, *depth, *count, *seed);
            let places = osage_hologram::forest(width, depth, count as usize, seed as u64, trees.len());
            for (tree, places) in trees.iter().zip(places) {
                commands.spawn(osage_props::Scatter {
                    model: server.load(tree.clone()),
                    places,
                    using: osage_props::Use::Whole,
                    within: None,
                    shadows: true,
                    lods: false,
                    tint: None,
                    opaque: true,
                    lit_as_ground: false,
                });
            }
            info!(trees = count, kinds = trees.len(), "hologram-bake: a forest");
        }
    } else {
        commands.spawn(osage_props::Scatter {
            model: server.load(model.0.clone()),
            places: vec![Transform::IDENTITY],
            using: osage_props::Use::Whole,
            within: None,
            shadows: true,
            lods: false,
            tint: None,
            opaque: false,
            lit_as_ground: false,
        });
    }
    // One sun, high and to the left of the front, the same for every view:
    // the light is part of what is photographed.
    commands.spawn((
        // A forest has no shadow maps: redrawn per cascade, its hundreds
        // of millions of faces lost the integrated GPU.
        DirectionalLight {
            illuminance: 10_000.0,
            shadow_maps_enabled: std::env::var_os("HOLOGRAM_FOREST").is_none(),
            ..default()
        },
        Transform::from_xyz(-0.6, 1.0, 0.8).looking_at(Vec3::ZERO, Vec3::Y),
        RenderLayers::layer(COLOUR),
    ));
}

/// The pictures' targets, at the views' size (made once the framing is known).
fn make_targets(bake: &mut Bake, images: &mut Assets<Image>) {
    let size = Extent3d {
        width: bake.size,
        height: (bake.size as f32 * bake.aspect).round().max(8.0) as u32,
        depth_or_array_layers: 1,
    };
    // The colour and the albedo are colours (sRGB); depth and normals numbers.
    bake.target = images.add(target_like(size, TextureFormat::Rgba8UnormSrgb));
    bake.depth_target = images.add(target_like(size, TextureFormat::Rgba8Unorm));
    bake.albedo_target = images.add(target_like(size, TextureFormat::Rgba8UnormSrgb));
    bake.normal_target = images.add(target_like(size, TextureFormat::Rgba8Unorm));
    bake.targets_made = true;
}

fn target_like(size: Extent3d, format: TextureFormat) -> Image {
    let mut image = Image::new_fill(size, TextureDimension::D2, &[0, 0, 0, 255], format, RenderAssetUsages::default());
    image.texture_descriptor.usage |= TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_SRC;
    image
}

/// Once the model is in place: its centre and the radius of the sphere
/// round it, from its meshes' boxes.
#[allow(clippy::type_complexity, clippy::too_many_arguments)]
fn measure(
    mut commands: Commands,
    mut bake: ResMut<Bake>,
    waiting: Res<osage_props::Waiting>,
    scatters: Query<(&osage_props::Scatter, Option<&Children>)>,
    drawn: Query<
        (Entity, &Aabb, &GlobalTransform, &Mesh3d, &MeshMaterial3d<StandardMaterial>),
        With<osage_props::Level>,
    >,
    mut exit: MessageWriter<AppExit>,
    mut depth_materials: ResMut<Assets<DepthMaterial>>,
    mut standard: ResMut<Assets<StandardMaterial>>,
    mut normal_materials: ResMut<Assets<NormalMaterial>>,
    mut images: ResMut<Assets<Image>>,
) {
    if bake.loaded || waiting.0 > 0 {
        return;
    }
    // Waiting also drops to zero on a failed asset. Require every
    // nonempty scatter to have its placed parts, even for an explicit
    // crop. Every part must supply both its box and its material.
    for (scatter, children) in &scatters {
        if !scatter.places.is_empty()
            && children
                .is_none_or(|parts| parts.len() < scatter.places.len() || parts.iter().any(|id| !drawn.contains(id)))
        {
            error!(model = ?scatter.model.path(), "hologram-bake: missing parts");
            exit.write(AppExit::error());
            return;
        }
    }
    if drawn.is_empty() || drawn.iter().any(|(.., material)| !standard.contains(material.id())) {
        error!("hologram-bake: no geometry or missing material");
        exit.write(AppExit::error());
        return;
    }
    bake.loaded = true;
    // The model's twin, drawn by depth, on its own layer.

    let mut unlit = std::collections::HashMap::new();
    // Per material of the model: its depth and normal twins, cutting leaves
    // out of their cards by its texture's alpha, as the model does.
    let mut twins: std::collections::HashMap<_, (Handle<DepthMaterial>, Handle<NormalMaterial>)> = Default::default();
    for (entity, _, at, mesh, material) in &drawn {
        commands.entity(entity).insert(RenderLayers::layer(COLOUR));
        let place = at.compute_transform();
        let (depth, normals) = twins
            .entry(material.0.id())
            .or_insert_with(|| {
                let source = standard.get(&material.0).cloned().unwrap_or_default();
                let cutoff = match source.alpha_mode {
                    AlphaMode::Mask(cutoff) => cutoff,
                    AlphaMode::Blend | AlphaMode::Premultiplied | AlphaMode::AlphaToCoverage => 0.5,
                    _ => 0.0,
                };
                let (texture, cut) = match &source.base_color_texture {
                    Some(texture) if cutoff > 0.0 => (Some(texture.clone()), Vec4::new(cutoff, 0.0, 0.0, 0.0)),
                    _ => (None, Vec4::ZERO),
                };
                let depth = depth_materials.add(DepthMaterial { cut_texture: texture.clone(), cut, ..default() });
                bake.depth_materials.push(depth.clone());
                (depth, normal_materials.add(NormalMaterial { cut_texture: texture, cut }))
            })
            .clone();
        commands.spawn((mesh.clone(), MeshMaterial3d(depth), place, RenderLayers::layer(1)));
        // Its own colour, without light: the material made unlit.
        let flat = unlit
            .entry(material.0.id())
            .or_insert_with(|| {
                let mut copy = standard.get(&material.0).cloned().unwrap_or_default();
                copy.unlit = true;
                standard.add(copy)
            })
            .clone();
        commands.spawn((mesh.clone(), MeshMaterial3d(flat), place, RenderLayers::layer(2)));
        commands.spawn((mesh.clone(), MeshMaterial3d(normals), place, RenderLayers::layer(3)));
    }
    if bake.bounds.is_some() {
        make_targets(&mut bake, &mut images);
        return;
    }
    let (mut low, mut high) = (Vec3::MAX, Vec3::MIN);
    for (_, aabb, at, ..) in &drawn {
        for corner in 0..8 {
            let c = Vec3::from(aabb.center);
            let h = Vec3::from(aabb.half_extents);
            let sign = Vec3::new(
                if corner & 1 == 0 { -1.0 } else { 1.0 },
                if corner & 2 == 0 { -1.0 } else { 1.0 },
                if corner & 4 == 0 { -1.0 } else { 1.0 },
            );
            let p = at.transform_point(c + h * sign);
            (low, high) = (low.min(p), high.max(p));
        }
    }
    let centre = (low + high) / 2.0;
    let radius = (high - low).length() / 2.0;
    info!(?low, ?high, radius, "hologram-bake: the model's bounds");
    bake.bounds = Some((centre, radius));
    // A scene's views fitted to it: its height, and how much of its depth
    // shows from the highest view, plus a margin.
    if bake.fit_aspect {
        let highest = bake.grid.elevations.iter().fold(0f32, |a, e| a.max(e.abs())).to_radians();
        let half_height = (high.y - low.y) / 2.0;
        let half_depth = (high - low).with_y(0.0).length() / 2.0;
        bake.aspect = ((half_height * highest.cos() + half_depth * highest.sin()) / radius * 1.1).clamp(0.15, 1.0);
        info!(aspect = bake.aspect, "hologram-bake: the views fitted");
    }
    make_targets(&mut bake, &mut images);
}

/// Each view in turn: the camera put there, a few frames drawn, a picture.
fn photograph(
    mut commands: Commands,
    mut bake: ResMut<Bake>,
    mut exit: MessageWriter<AppExit>,
    mut depth_materials: ResMut<Assets<DepthMaterial>>,
    mut cameras: Query<&mut Camera>,
) {
    let Some((centre, radius)) = bake.bounds.filter(|_| bake.loaded && bake.targets_made) else { return };
    // HOLOGRAM_FRAME_ONLY: the framing written, no view taken — for a scene
    // too heavy to draw at once, baked in groups framed alike.
    if std::env::var_os("HOLOGRAM_FRAME_ONLY").is_some() {
        bake.at = bake.at.max(bake.path.len());
    }
    if bake.at >= bake.path.len() {
        bake.frames += 1;
        // The last pictures are still being read back from the GPU when the
        // last view is taken: on a fast card the wind-down ended before the
        // last one was written, and the bake left without it.
        let written = bake.path.last().is_none_or(|&(row, column)| {
            std::env::var_os("HOLOGRAM_FRAME_ONLY").is_some()
                || [
                    Grid::name(row, column),
                    Grid::depth_name(row, column),
                    Grid::albedo_name(row, column),
                    Grid::normal_name(row, column),
                ]
                .iter()
                .all(|file| std::fs::metadata(bake.out.join(file)).is_ok_and(|m| m.len() > 0))
        });
        if !written {
            bake.frames = 0;
        }
        if bake.frames > WIND_DOWN {
            // The framing, for whoever draws the views.
            let grid = &bake.grid;
            let step = |v: &[f32]| if v.len() > 1 { v[1] - v[0] } else { 1.0 };
            let framing = Framing {
                centre: centre.to_array(),
                radius,
                aspect: bake.aspect,
                grid: [
                    grid.azimuths[0],
                    *grid.azimuths.last().unwrap_or(&0.0),
                    step(&grid.azimuths),
                    grid.elevations[0],
                    *grid.elevations.last().unwrap_or(&0.0),
                    step(&grid.elevations),
                ],
                at: bake.stands,
            };
            if let Ok(text) = serde_json::to_string_pretty(&framing) {
                let _ = std::fs::write(bake.out.join(Framing::FILE), text);
            }
            info!(views = bake.path.len(), out = ?bake.out, "hologram-bake: done");
            exit.write(AppExit::Success);
        }
        return;
    }
    let (row, column) = bake.path[bake.at];
    let [x, y, z] = Grid::direction(bake.grid.azimuths[column], bake.grid.elevations[row]);
    let place = Transform::from_translation(centre + Vec3::new(x, y, z) * radius * 3.0).looking_at(centre, Vec3::Y);
    for handle in bake.depth_materials.clone() {
        if let Some(mut material) = depth_materials.get_mut(&handle) {
            material.frame = centre.extend(radius);
            material.back = Vec4::new(x, y, z, 0.0);
        }
    }
    let projection = OrthographicProjection {
        scaling_mode: ScalingMode::Fixed { width: radius * 2.0, height: radius * 2.0 * bake.aspect },
        ..OrthographicProjection::default_3d()
    };
    match bake.depth_camera {
        None => {
            let camera = commands
                .spawn((
                    Camera3d::default(),
                    Camera { order: 1, clear_color: ClearColorConfig::Custom(Color::BLACK), ..default() },
                    RenderTarget::Image(bake.depth_target.clone().into()),
                    Projection::Orthographic(projection.clone()),
                    Tonemapping::None,
                    DebandDither::Disabled,
                    Msaa::Off,
                    RenderLayers::layer(1),
                    place,
                ))
                .id();
            bake.depth_camera = Some(camera);
        }
        Some(camera) if bake.frames == 0 => {
            commands.entity(camera).insert(place);
        }
        Some(_) => {}
    }
    // The albedo's camera: no tone mapping (the colour as it is), the
    // background magenta; the normals': numbers, black ground.
    for (layer, which) in [(2usize, 0usize), (3, 1)] {
        let existing = if which == 0 { bake.albedo_camera } else { bake.normal_camera };
        match existing {
            None => {
                let (target, clear) = if which == 0 {
                    (bake.albedo_target.clone(), background())
                } else {
                    (bake.normal_target.clone(), Color::BLACK)
                };
                let camera = commands
                    .spawn((
                        Camera3d::default(),
                        Camera { order: 1 + layer as isize, clear_color: ClearColorConfig::Custom(clear), ..default() },
                        RenderTarget::Image(target.into()),
                        Projection::Orthographic(projection.clone()),
                        Tonemapping::None,
                        DebandDither::Disabled,
                        RenderLayers::layer(layer),
                        place,
                    ))
                    .id();
                if which == 0 {
                    bake.albedo_camera = Some(camera);
                } else {
                    bake.normal_camera = Some(camera);
                }
            }
            Some(camera) if bake.frames == 0 => {
                commands.entity(camera).insert(place);
            }
            Some(_) => {}
        }
    }
    match bake.camera {
        None => {
            let camera = commands
                .spawn((
                    Camera3d::default(),
                    Camera { clear_color: ClearColorConfig::Custom(background()), ..default() },
                    RenderTarget::Image(bake.target.clone().into()),
                    RenderLayers::layer(COLOUR),
                    Projection::Orthographic(projection),
                    place,
                ))
                .id();
            bake.camera = Some(camera);
        }
        Some(camera) if bake.frames == 0 => {
            commands.entity(camera).insert(place);
        }
        Some(_) => {}
    }
    // One picture at a time: each camera draws alone for SETTLE frames and
    // is photographed on its last — a heavy model drawn by four cameras in
    // one frame lost the GPU.
    let pass = (bake.frames / SETTLE) as usize;
    let order = [bake.camera, bake.depth_camera, bake.albedo_camera, bake.normal_camera];
    for (k, camera) in order.iter().enumerate() {
        if let Some(mut settings) = camera.and_then(|c| cameras.get_mut(c).ok()) {
            settings.is_active = k == pass;
        }
    }
    bake.frames += 1;
    if bake.frames.is_multiple_of(SETTLE) {
        let (target, file, numbers) = match pass {
            0 => (bake.target.clone(), Grid::name(row, column), false),
            1 => (bake.depth_target.clone(), Grid::depth_name(row, column), true),
            2 => (bake.albedo_target.clone(), Grid::albedo_name(row, column), false),
            _ => (bake.normal_target.clone(), Grid::normal_name(row, column), true),
        };
        let path = bake.out.join(file);
        if numbers {
            commands.spawn(Screenshot::image(target)).observe(save_numbers(path));
        } else {
            commands.spawn(Screenshot::image(target)).observe(save_to_disk(path));
        }
        if pass == 3 {
            bake.at += 1;
            bake.frames = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene() -> (App, Entity, Entity) {
        let mut app = App::new();
        app.add_plugins(TransformPlugin)
            .init_resource::<Assets<DepthMaterial>>()
            .init_resource::<Assets<NormalMaterial>>()
            .init_resource::<Assets<StandardMaterial>>()
            .init_resource::<Assets<Image>>()
            .insert_resource(osage_props::Waiting(1))
            .insert_resource(Bake::new(PathBuf::new(), 8, Grid::facade(), None, None, None))
            .add_systems(Last, measure);
        let world = app.world_mut();
        let mut model = |x| {
            world
                .spawn((
                    Transform::from_xyz(x, 1., 40.),
                    osage_props::Scatter {
                        model: Handle::default(),
                        places: vec![Transform::from_xyz(1., 0., 0.)],
                        using: osage_props::Use::Whole,
                        within: None,
                        shadows: true,
                        lods: false,
                        tint: None,
                        opaque: true,
                        lit_as_ground: false,
                    },
                ))
                .id()
        };
        let first = model(9.);
        let last = model(19.);
        // A pipeline warm-up has the same mesh and material components
        // as a real placement. Even its tiny box would expand this plot.
        let mut materials = world.resource_mut::<Assets<StandardMaterial>>();
        let material = materials.add(StandardMaterial::default());
        let warm = world
            .spawn((
                Mesh3d::default(),
                MeshMaterial3d(material.clone()),
                Transform::from_scale(Vec3::splat(1e-4)),
                Aabb::from_min_max(Vec3::NEG_ONE, Vec3::ONE),
            ))
            .id();
        world.spawn((
            ChildOf(first),
            osage_props::Level { index: 0, of: 1 },
            Transform::from_xyz(1., 0., 0.),
            Mesh3d::default(),
            MeshMaterial3d(material),
            Aabb::from_min_max(Vec3::NEG_ONE, Vec3::ONE),
        ));
        (app, last, warm)
    }

    #[test]
    fn last_model_and_its_parent_transform_reach_every_pass_without_warmups() {
        let (mut app, last, warm) = scene();
        app.update();
        assert!(!app.world().resource::<Bake>().loaded);
        assert!(app.should_exit().is_none());
        app.add_systems(
            Update,
            move |mut commands: Commands,
                  mut waiting: ResMut<osage_props::Waiting>,
                  mut materials: ResMut<Assets<StandardMaterial>>| {
                if waiting.0 > 0 {
                    waiting.0 = 0;
                    commands.spawn((
                        ChildOf(last),
                        osage_props::Level { index: 0, of: 1 },
                        Transform::from_xyz(1., 0., 0.),
                        Mesh3d::default(),
                        MeshMaterial3d(materials.add(StandardMaterial::default())),
                        Aabb::from_min_max(Vec3::NEG_ONE, Vec3::ONE),
                    ));
                }
            },
        );
        app.update();
        assert!(app.should_exit().is_none());
        let bake = app.world().resource::<Bake>();
        assert!(bake.loaded && bake.targets_made);
        assert_eq!(bake.bounds, Some((Vec3::new(15., 1., 40.), 38f32.sqrt())));
        assert!(app.world().get::<RenderLayers>(warm).is_none());
        app.update();
        let world = app.world_mut();
        for layer in 1..=COLOUR {
            let mut meshes = world.query::<(&GlobalTransform, &RenderLayers)>();
            let mut positions: Vec<_> = meshes
                .iter(world)
                .filter(|(_, layers)| layers.intersects(&RenderLayers::layer(layer)))
                .map(|(at, _)| at.translation().x)
                .collect();
            positions.sort_by(f32::total_cmp);
            assert_eq!(positions, [10., 20.]);
        }
    }

    #[test]
    fn a_lost_model_does_not_silently_bake_a_partial_scene_even_in_a_crop() {
        let (mut app, _, _) = scene();
        app.world_mut().resource_mut::<osage_props::Waiting>().0 = 0;
        app.world_mut().resource_mut::<Bake>().bounds = Some((Vec3::ZERO, 100.));
        app.update();
        assert!(app.should_exit().is_some_and(|exit| exit.is_error()));
        assert!(!app.world().resource::<Bake>().targets_made);
    }
}
