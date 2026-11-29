// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use anyhow::{Result, ensure};
use bevy::tasks::{IoTaskPool, Task, block_on, poll_once};
use bevy::{
    asset::{RenderAssetUsages, embedded_asset},
    light::NotShadowCaster,
    prelude::*,
    render::render_resource::{AsBindGroup, Extent3d, TextureDimension, TextureFormat},
    shader::ShaderRef,
    transform::TransformSystems,
};
use osage_kart_boundary_light::{CameraCells, Layout, storage::Encoding};
use osage_props::{Woods, WoodsVariants};
use std::{
    collections::HashSet,
    io::BufReader,
    path::{Path, PathBuf},
};

#[derive(serde::Deserialize)]
struct Header {
    version: u32,
    #[serde(default)]
    encoding: Encoding,
    track: String,
    chunks: Vec<[i32; 2]>,
    layout: Layout,
    forest_free_cell: bool,
}

struct Page {
    encoding: Encoding,
    dir: PathBuf,
    layout: Layout,
}

#[derive(Resource)]
pub(super) struct Field {
    pub track: String,
    pages: Vec<Page>,
    grid: CameraCells,
    resident: usize,
    loading: Option<(usize, Task<Result<Image>>)>,
    failed: Option<usize>,
    chunks: HashSet<[i32; 2]>,
    shell: Handle<Mesh>,
    material: Handle<Incoming>,
}
#[derive(Component)]
pub(super) struct CoveredCards;
#[derive(Component)]
struct Shell;

#[derive(Asset, AsBindGroup, TypePath, Clone, Debug)]
struct Incoming {
    #[uniform(0)]
    cell: Vec4,
    #[uniform(1)]
    samples: UVec4,
    #[texture(2, dimension = "2d_array", filterable = false)]
    radiance: Handle<Image>,
}
impl Material for Incoming {
    fn fragment_shader() -> ShaderRef {
        "embedded://kart_native/boundary_woods.wesl".into()
    }
    fn enable_prepass() -> bool {
        false
    }
    fn enable_shadows() -> bool {
        false
    }
    fn alpha_mode(&self) -> AlphaMode {
        AlphaMode::Blend
    }
}
pub(super) struct BoundaryPlugin {
    pub confine_camera: bool,
}
impl Plugin for BoundaryPlugin {
    fn build(&self, app: &mut App) {
        embedded_asset!(app, "boundary_woods.wesl");
        if self.confine_camera {
            app.add_systems(PostUpdate, confine_camera.before(TransformSystems::Propagate));
        }
        app.add_plugins(MaterialPlugin::<Incoming>::default()).add_systems(
            PostUpdate,
            switch
                .after(TransformSystems::Propagate)
                .before(bevy::camera::visibility::VisibilitySystems::VisibilityPropagate),
        );
    }
}

fn read_image(dir: &Path, layout: Layout, encoding: Encoding) -> Result<Image> {
    let width = layout.width()?;
    let mut data = Vec::new();
    data.try_reserve_exact(6 * width as usize * width as usize * 16)?;
    for face in 0..6 {
        let file = std::fs::File::open(dir.join(encoding.file(face)))?;
        encoding.append(layout, face, BufReader::new(file), &mut data)?;
    }
    Ok(Image::new(
        Extent3d { width, height: width, depth_or_array_layers: 6 },
        TextureDimension::D2,
        data,
        TextureFormat::Rgba32Float,
        RenderAssetUsages::RENDER_WORLD,
    ))
}

#[derive(serde::Deserialize)]
struct Route {
    version: u32,
    cells: Vec<String>,
}

pub(super) fn load(app: &mut App, dir: &Path) -> Result<()> {
    let dirs = if dir.join("track.json").is_file() {
        let route: Route = serde_json::from_slice(&std::fs::read(dir.join("track.json"))?)?;
        ensure!(route.version == 1 && !route.cells.is_empty(), "expected camera cells in track.json");
        route
            .cells
            .into_iter()
            .map(|name| {
                let mut parts = std::path::Path::new(&name).components();
                ensure!(
                    matches!(parts.next(), Some(std::path::Component::Normal(_))) && parts.next().is_none(),
                    "invalid cell directory"
                );
                Ok(dir.join(name))
            })
            .collect::<Result<Vec<_>>>()?
    } else {
        vec![dir.to_path_buf()]
    };
    let mut pages: Vec<Page> = Vec::new();
    let mut chunks = None;
    for path in dirs {
        let h: Header = serde_json::from_slice(&std::fs::read(path.join("field.json"))?)?;
        ensure!(
            matches!((h.version, h.encoding), (1, Encoding::Raw) | (2, Encoding::SkyMask))
                && h.track == "forest"
                && h.forest_free_cell
                && !h.chunks.is_empty(),
            "expected a clear Pinewood camera cell"
        );
        h.layout.width()?;
        let coverage: HashSet<_> = h.chunks.into_iter().collect();
        ensure!(
            chunks.get_or_insert_with(|| coverage.clone()) == &coverage,
            "inconsistent forest coverage between camera cells"
        );
        pages.push(Page { dir: path, layout: h.layout, encoding: h.encoding });
    }
    let grid = CameraCells::new(pages.iter().map(|p| p.layout.cell))?;
    info!(cells = pages.len(), "loaded Pinewood boundary-field headers");
    let first = &pages[0];
    let image = read_image(&first.dir, first.layout, first.encoding)?;
    let image = app.world_mut().resource_mut::<Assets<Image>>().add(image);
    let material = app.world_mut().resource_mut::<Assets<Incoming>>().add(incoming(first.layout, image));
    // A larger inward-facing shell keeps its geometry clear of the near clip plane at a cell boundary.
    let mut mesh = Mesh::from(Cuboid::from_length(3.));
    mesh.invert_winding().map_err(|e| anyhow::anyhow!("invalid shell winding: {e:?}"))?;
    let shell = app.world_mut().resource_mut::<Assets<Mesh>>().add(mesh);
    app.insert_resource(Field {
        track: "forest".into(),
        pages,
        grid,
        resident: 0,
        loading: None,
        failed: None,
        chunks: chunks.unwrap(),
        material,
        shell,
    });
    Ok(())
}

fn incoming(layout: Layout, radiance: Handle<Image>) -> Incoming {
    Incoming {
        cell: Vec3::from(layout.cell.min).extend(layout.cell.side),
        samples: UVec4::new(layout.positions, layout.directions, 0, 0),
        radiance,
    }
}

impl Field {
    pub(super) fn covers(&self, at: Vec2) -> bool {
        self.chunks.contains(&(at / crate::woods_holograms::CHUNK).floor().as_ivec2().to_array())
    }
    pub(super) fn shells(&self, cmd: &mut Commands) {
        cmd.spawn((
            crate::scene::Part,
            Shell,
            Mesh3d(self.shell.clone()),
            MeshMaterial3d(self.material.clone()),
            Self::shell_transform(self.pages[self.resident].layout),
            Visibility::Hidden,
            NotShadowCaster,
        ));
    }
    fn shell_transform(layout: Layout) -> Transform {
        Transform::from_translation(Vec3::from(layout.cell.min) + 0.5 * layout.cell.side)
            .with_scale(Vec3::splat(layout.cell.side))
    }

    pub(super) fn spawn(&self, cmd: &mut Commands, woods: Vec<Woods>) {
        for w in woods {
            let mut groups = [(Vec::new(), Vec::new()), (Vec::new(), Vec::new())];
            for (i, p) in w.places.into_iter().enumerate() {
                let (places, variants) = &mut groups[usize::from(self.covers(p.translation.xz()))];
                places.push(p);
                variants.push(i);
            }
            for (covered, (places, indices)) in groups.into_iter().enumerate() {
                if places.is_empty() {
                    continue;
                }
                let mut entity = cmd.spawn((
                    crate::scene::Part,
                    Woods { model: w.model.clone(), using: w.using, places },
                    WoodsVariants(indices),
                ));
                if covered == 1 {
                    entity.insert(CoveredCards);
                }
            }
        }
    }
}

type ChaseCamera<'w, 's> = Query<
    'w,
    's,
    (Entity, &'static Camera, &'static mut Transform),
    (With<osage_render::OsageCamera>, Without<ChildOf>),
>;
fn confine_camera(
    field: Res<Field>,
    course: Option<Res<crate::scene::Course>>,
    mut cameras: ChaseCamera,
    mut previous: Local<Option<(Entity, Vec3)>>,
) {
    if !course.is_some_and(|c| c.0.about.id == field.track) {
        *previous = None;
        return;
    }
    let mut active = cameras.iter_mut().filter(|(_, camera, _)| camera.is_active);
    if let Some((entity, _, mut transform)) = active.next()
        && active.next().is_none()
    {
        let start = previous.filter(|(id, _)| *id == entity).map(|(_, p)| p);
        let position = field.grid.confine(start, transform.translation);
        transform.translation = position;
        *previous = Some((entity, position));
    } else {
        *previous = None;
    }
}

type FieldObjects<'w, 's> =
    Query<'w, 's, (Option<&'static Shell>, &'static mut Visibility), Or<(With<Shell>, With<CoveredCards>)>>;

type FieldCameras<'w, 's> =
    Query<'w, 's, (&'static Camera, &'static GlobalTransform), (With<osage_render::OsageCamera>, Without<Shell>)>;
fn switch(
    mut field: ResMut<Field>,
    cameras: FieldCameras,
    mut shells: Query<(&mut Transform, &mut GlobalTransform), With<Shell>>,
    mut objects: FieldObjects,
    mut images: ResMut<Assets<Image>>,
    mut materials: ResMut<Assets<Incoming>>,
) {
    let mut active = cameras.iter().filter(|(cam, _)| cam.is_active);
    let wanted =
        active.next().and_then(|(_, p)| field.grid.locate(p.translation())).filter(|_| active.next().is_none());
    if let Some((id, task)) = field.loading.as_mut()
        && let Some(result) = block_on(poll_once(task))
    {
        let id = *id;
        field.loading = None;
        if wanted == Some(id) {
            match result {
                Ok(image) => {
                    if let Some(mut material) = materials.get_mut(&field.material) {
                        *material = incoming(field.pages[id].layout, images.add(image));
                        field.resident = id;
                        debug!(cell = id, "camera boundary field resident");
                        let transform = Field::shell_transform(field.pages[id].layout);
                        for (mut local, mut global) in &mut shells {
                            *local = transform;
                            // Camera propagation already ran this frame. Culling needs the new root now.
                            *global = GlobalTransform::from(transform);
                        }
                    }
                }
                Err(err) => {
                    warn!("could not load boundary cell {id}: {err}");
                    field.failed = Some(id);
                }
            }
        }
    }
    if wanted != field.failed {
        field.failed = None;
    }
    if let Some(id) = wanted
        && field.resident != id
        && field.failed != Some(id)
        && field.loading.is_none()
    {
        let page = &field.pages[id];
        let dir = page.dir.clone();
        let layout = page.layout;
        let encoding = page.encoding;
        field.loading = Some((id, IoTaskPool::get().spawn(async move { read_image(&dir, layout, encoding) })));
    }
    let visible = wanted.filter(|id| *id == field.resident);
    for (shell, mut current) in &mut objects {
        let show = match shell {
            Some(_) => visible.is_some(),
            None => visible.is_none(),
        };
        current.set_if_neq(if show { Visibility::Inherited } else { Visibility::Hidden });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use osage_kart_boundary_light::Cell;

    #[test]
    fn page_crossing_switches_shell_and_split_screen_restores_the_cards() {
        let mut app = App::new();
        app.add_plugins(MinimalPlugins)
            .init_resource::<Assets<Incoming>>()
            .init_resource::<Assets<Image>>()
            .add_systems(Update, switch);
        let layout = |x| Layout { cell: Cell { min: [x, 0., 0.], side: 9. }, positions: 2, directions: 2 };
        let layouts = [layout(0.), layout(9.)];
        let pages =
            layouts.iter().map(|&layout| Page { layout, encoding: Encoding::SkyMask, dir: PathBuf::new() }).collect();
        let grid = CameraCells::new(layouts.map(|l| l.cell)).unwrap();
        let material = app.world_mut().resource_mut::<Assets<Incoming>>().add(incoming(layouts[0], Handle::default()));
        app.insert_resource(Field {
            track: "forest".into(),
            pages,
            grid,
            resident: 0,
            loading: None,
            failed: None,
            chunks: HashSet::new(),
            shell: Handle::default(),
            material: material.clone(),
        });
        let shell =
            app.world_mut().spawn((Shell, Transform::default(), GlobalTransform::default(), Visibility::Hidden)).id();
        let cards = app.world_mut().spawn((CoveredCards, Visibility::Inherited)).id();
        let camera = app
            .world_mut()
            .spawn((osage_render::OsageCamera, Camera::default(), GlobalTransform::from_translation(Vec3::ONE)))
            .id();
        app.update();
        assert_eq!(app.world().get::<Visibility>(cards), Some(&Visibility::Hidden));
        assert_eq!(app.world().get::<Visibility>(shell), Some(&Visibility::Inherited));

        app.world_mut().entity_mut(camera).insert(GlobalTransform::from_translation(Vec3::new(9., 1., 1.)));
        // Model a delayed disk read. While it is pending only the original cards may be drawn.
        let (send, receive) = std::sync::mpsc::channel();
        app.world_mut().resource_mut::<Field>().loading = Some((
            1,
            IoTaskPool::get().spawn(async move {
                receive.recv().unwrap();
                Ok(Image::default())
            }),
        ));
        app.update();
        assert_eq!(app.world().get::<Visibility>(cards), Some(&Visibility::Inherited));
        assert_eq!(app.world().get::<Visibility>(shell), Some(&Visibility::Hidden));
        send.send(()).unwrap();
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while app.world().resource::<Field>().resident != 1 {
            assert!(std::time::Instant::now() < deadline, "page did not become resident");
            app.update();
            std::thread::yield_now();
        }
        assert_eq!(app.world().get::<Visibility>(shell), Some(&Visibility::Inherited));
        let center = app.world().get::<GlobalTransform>(shell).unwrap().translation();
        assert_eq!(center, Vec3::new(13.5, 4.5, 4.5));
        assert_eq!(app.world().resource::<Assets<Incoming>>().get(&material).unwrap().cell.x, 9.);
        app.world_mut().spawn((osage_render::OsageCamera, Camera::default(), GlobalTransform::default()));
        app.update();
        assert_eq!(app.world().get::<Visibility>(cards), Some(&Visibility::Inherited));
        assert_eq!(app.world().get::<Visibility>(shell), Some(&Visibility::Hidden));
    }
}
