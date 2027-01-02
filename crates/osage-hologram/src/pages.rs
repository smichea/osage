// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Optional directional pages for fixed world-space plots. The main
//! thread ranks interest and installs complete pages. A single worker
//! reads and decodes one selected page while the player keeps control.

mod retained;
mod source;
#[cfg(test)]
mod tests;
mod warm;
mod window;

use std::{
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

use bevy::{
    camera::{
        primitives::{Frustum, Sphere},
        visibility::RenderLayers,
    },
    prelude::*,
    tasks::{IoTaskPool, Task, futures::check_ready},
};
use osage_hologram_stream::Block;

use crate::{HologramMaterial, material_of, stand_in, wood_phase::Stand};
use retained::Store;
use source::{Answer, Library, Work};
use window::Index;

/// Per-client limits shared across plots. Zero disables refinement.
/// The resident allowance covers the final three texture arrays of each
/// page. There is one separate decode slot, plus graphics upload staging.
#[derive(Resource, Clone, Copy)]
pub struct PageBudget {
    pub plots: usize,
    pub resident_bytes: usize,
    /// Encoded page data retained in system memory for return visits.
    pub retained_bytes: usize,
    /// Prefer the largest advertised width up to this value. A legacy
    /// source still passes the independent decode and residency checks.
    pub level_width: u32,
}

impl Default for PageBudget {
    fn default() -> Self {
        Self { plots: 4, resident_bytes: 256 << 20, retained_bytes: 48 << 20, level_width: 512 }
    }
}

/// A set of optional baked stand-ins. A streamed set reads its small
/// directory once, lazily, and shares it across all its plots.
#[derive(Clone)]
pub struct Collection(Library);

impl Collection {
    pub fn disk(folder: PathBuf) -> Self {
        Self(Library::Disk(folder))
    }

    pub fn streamed(address: String, folder: String) -> Self {
        Self(Library::Server { address, folder, names: default() })
    }

    /// Supply the cheap world-space bound of the original geometry so
    /// ranking needs no per-plot directory reads or server round trips.
    pub fn plot(&self, name: String, centre: Vec3, radius: f32, distance: f32) -> Paged {
        Paged {
            request: Arc::new(Plot { library: self.0.clone(), name, centre, radius, distance }),
            index: None,
            live: None,
            retry_after: 0.,
            failures: 0,
        }
    }
}

struct Plot {
    library: Library,
    name: String,
    centre: Vec3,
    radius: f32,
    distance: f32,
}

struct Live {
    camera: Entity,
    child: Entity,
    block: Block,
    allowance: usize,
}

/// Insert on a dedicated root, together with any scene lifetime marker.
/// Match cards to this entity with [`osage_props::WoodsCoverage`].
#[derive(Component)]
#[require(Transform, Visibility)]
#[component(on_discard = discard)]
pub struct Paged {
    request: Arc<Plot>,
    index: Option<Arc<Index>>,
    live: Option<Live>,
    retry_after: f64,
    failures: u8,
}

// A caller may explicitly remove or replace Paged on a retained root.
// Discard the previous representation even when the root stays alive.
fn discard(mut world: bevy::ecs::world::DeferredWorld, ctx: bevy::ecs::lifecycle::HookContext) {
    if let Some(child) = world.get::<Paged>(ctx.entity).and_then(Paged::child) {
        world.commands().entity(child).try_despawn();
    }
    world.commands().entity(ctx.entity).try_remove::<osage_props::WoodReady>();
}

// The colour, mask and normal fields do not distinguish solid trunks
// from foliage. Keep ordinary surface lighting for the mixed plot.
fn page_material(hologram: &crate::Hologram, images: crate::Stack) -> HologramMaterial {
    let mut material = material_of(hologram, images);
    material.extension.framing.z = 1.;
    material
}

impl Paged {
    pub(super) fn child(&self) -> Option<Entity> {
        self.live.as_ref().map(|s| s.child)
    }

    pub(super) fn name(&self) -> &str {
        &self.request.name
    }

    fn withdraw(&mut self, commands: &mut Commands) {
        if let Some(live) = self.live.take() {
            commands.entity(live.child).try_despawn();
        }
    }

    fn wanted(&self, eye: Vec3, allowance: usize) -> bool {
        self.index.as_ref().is_none_or(|index| {
            index.admit(eye, allowance).is_some_and(|block| {
                self.live.as_ref().is_none_or(|live| live.allowance != allowance || live.block != block)
            })
        })
    }

    /// Keep a matching resident view on the move. Do not begin a costly
    /// transfer simply to discard most of its texels before upload.
    fn useful(&self, eye: Vec3, allowance: usize, settled: bool) -> bool {
        self.index.as_ref().is_none_or(|index| {
            index.cost(eye, allowance).is_some_and(|(block, factor)| {
                settled
                    || factor == 1
                    || self.live.as_ref().is_some_and(|l| l.block == block && l.allowance <= allowance)
            })
        })
    }

    fn current(&self, camera: Entity, position: Vec3, allowance: usize) -> bool {
        self.live.as_ref().is_some_and(|live| {
            live.camera == camera
                && live.allowance <= allowance
                && self.index.as_ref().is_some_and(|index| index.admit(position, allowance) == Some(live.block))
        })
    }

    fn failed(&mut self, time: f64) {
        self.failures = self.failures.saturating_add(1);
        self.retry_after = time + (1u32 << self.failures.min(5)) as f64;
    }
}

struct Flight {
    entity: Entity,
    request: Arc<Plot>,
    block: Option<Block>,
    allowance: usize,
    cancelled: Arc<AtomicBool>,
    task: Task<(Store, anyhow::Result<Option<Answer>>)>,
}

impl Drop for Flight {
    fn drop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
    }
}

#[derive(Resource, Default)]
struct Reader {
    current: Option<Flight>,
    store: Store,
    width: u32,
    travel: Travel,
    pipelines: warm::Pipelines,
}

#[derive(Default)]
struct Travel {
    anchor: Option<(Entity, Vec3, Vec3, f64)>,
}

impl Travel {
    /// Compare with the anchor, so slow continuous movement accumulates
    /// even at a high frame rate. Ignore sub-pixel camera jitter.
    fn settled(&mut self, camera: Entity, position: Vec3, forward: Vec3, now: f64) -> bool {
        if let Some((id, from, direction, since)) = self.anchor
            && id == camera
            && from.distance_squared(position) < 0.2 * 0.2
            && direction.dot(forward) >= 0.99985
            && now >= since
        {
            return now - since >= 0.4;
        }
        self.anchor = Some((camera, position, forward, now));
        false
    }
}

/// Gate optional reads while the host has no meaningful viewpoint.
#[derive(SystemSet, Debug, Clone, PartialEq, Eq, Hash)]
pub struct Refine;

pub(super) fn install(app: &mut App) {
    app.init_resource::<Reader>()
        .init_resource::<PageBudget>()
        .add_systems(Update, (page.in_set(Refine), warm::retire));
}

type CameraView<'a> = (Entity, &'a Camera, &'a GlobalTransform, &'a Frustum, Option<&'a RenderLayers>);
struct Eye<'a> {
    entity: Entity,
    position: Vec3,
    frustum: &'a Frustum,
    forward: Vec3,
    settled: bool,
}

fn score(plot: &Paged, eye: &Eye, now: f64, allowance: usize) -> Option<f32> {
    let p = &plot.request;
    let d = p.centre - eye.position;
    let distance = d.length();
    if !(p.radius.is_finite() && p.radius > 0. && distance.is_finite() && distance < p.distance)
        || !p.library.listed(&p.name)
        || (plot.live.is_none() && plot.retry_after > now)
        || !eye.frustum.intersects_sphere(&Sphere { center: p.centre.into(), radius: p.radius }, true)
        || !plot.useful(eye.position, allowance, eye.settled)
    {
        return None;
    }
    // Prefer large, central plots. A small retention margin limits
    // thrashing when two plots have essentially the same projected size.
    let facing = d.normalize_or_zero().dot(eye.forward);
    Some((distance / p.radius) * (1.5 - 0.5 * facing) * if plot.live.is_some() { 0.88 } else { 1. })
}

#[allow(clippy::too_many_arguments)]
fn page(
    mut commands: Commands,
    time: Res<Time<Real>>,
    budget: Res<PageBudget>,
    mut reader: ResMut<Reader>,
    cameras: Query<CameraView, With<Camera3d>>,
    mut plots: Query<(Entity, &mut Paged)>,
    mut images: ResMut<Assets<Image>>,
    mut meshes: ResMut<Assets<Mesh>>,
    mut materials: ResMut<Assets<HologramMaterial>>,
) {
    if plots.is_empty() && reader.current.is_none() {
        reader.store.trim(0);
        reader.travel.anchor = None;
        return;
    }
    if reader.width != budget.level_width {
        // An index describes one encoding. Never mix it, its compressed
        // cache or an outstanding response with another encoding.
        if let Some(flight) = &reader.current {
            flight.cancelled.store(true, Ordering::Release);
        }
        for (_, mut plot) in &mut plots {
            if matches!(&plot.request.library, Library::Server { .. }) {
                plot.withdraw(&mut commands);
                plot.index = None;
                plot.retry_after = 0.;
                plot.failures = 0;
            }
        }
        reader.width = budget.level_width;
    }
    reader.store.trim(budget.retained_bytes);
    let now = time.elapsed_secs_f64();
    // Cards currently have one camera-visible flag. If multiple world
    // cameras disagree about the page, keep the base for all of them.
    let mut views = cameras.iter().filter(|(_, c, _, _, layers)| {
        c.is_active && layers.is_none_or(|mask| mask.intersects(&RenderLayers::default()))
    });
    let eye = views.next().filter(|_| views.next().is_none()).map(|(entity, _, at, frustum, _)| Eye {
        entity,
        position: at.translation(),
        frustum,
        forward: *at.forward(),
        settled: reader.travel.settled(entity, at.translation(), *at.forward(), now),
    });
    if eye.is_none() {
        reader.travel.anchor = None;
    }
    let allowance = budget.resident_bytes.checked_div(budget.plots).unwrap_or(0);
    let mut interest = Vec::new();
    if let Some(eye) = &eye
        && allowance > 0
    {
        for (entity, plot) in &plots {
            if let Some(rank) = score(plot, eye, now, allowance) {
                interest.push((entity, rank));
            }
        }
        interest.sort_unstable_by(|(a, x), (b, y)| x.total_cmp(y).then(a.cmp(b)));
        interest.truncate(budget.plots);
    }

    for (entity, mut plot) in &mut plots {
        if plot.live.is_some()
            && (eye.as_ref().is_none_or(|v| !plot.current(v.entity, v.position, allowance))
                || !interest.iter().any(|(e, _)| *e == entity))
        {
            plot.withdraw(&mut commands);
        }
    }

    if let Some(active) = reader.current.as_mut() {
        let entity = active.entity;
        let still_wanted = eye.as_ref().is_some_and(|view| {
            active.allowance == allowance
                && interest.iter().any(|(e, _)| *e == entity)
                && plots.get(entity).is_ok_and(|(_, plot)| {
                    Arc::ptr_eq(&plot.request, &active.request)
                        && active.block == plot.index.as_ref().and_then(|i| i.admit(view.position, allowance))
                })
        });
        if !still_wanted {
            active.cancelled.store(true, Ordering::Release);
        }
        let Some((mut store, result)) = check_ready(&mut active.task) else { return };
        if still_wanted
            && !active.cancelled.load(Ordering::Acquire)
            && let Some(eye) = &eye
            && let Ok((_, mut plot)) = plots.get_mut(entity)
        {
            match result {
                Ok(Some(Answer::Indexed(index))) => {
                    reader.pipelines.prepare(
                        commands.entity(entity),
                        &index,
                        allowance,
                        &mut images,
                        &mut meshes,
                        &mut materials,
                    );
                    plot.index = Some(index);
                    plot.failures = 0;
                }
                Ok(Some(Answer::Ready(pictures))) => {
                    let pictures = *pictures;
                    if pictures.index.select(eye.position) == Some(pictures.block) {
                        let [colour, depth, normal] = pictures.arrays;
                        let resident = [&colour, &depth, &normal]
                            .iter()
                            .map(|p| p.data.as_ref().map_or(0, Vec::len))
                            .sum::<usize>();
                        let frame = &pictures.index.frame;
                        let mut hologram = frame.hologram(plot.name());
                        hologram.grid = pictures.grid;
                        let stack = (images.add(colour), images.add(depth), images.add(normal));
                        let mut material = page_material(&hologram, stack);
                        let transform = frame.transform();
                        let at = GlobalTransform::from(transform);
                        let (c, s) = crate::footprint::turn(&at);
                        material.extension.frame = at.transform_point(hologram.centre).extend(hologram.radius);
                        material.extension.turn = Vec4::new(c, s, 0., 0.);
                        let (mesh, centre) = stand_in(&hologram, &mut meshes);
                        plot.withdraw(&mut commands);
                        commands.entity(entity).insert(transform);
                        let child = commands.spawn((
                            ChildOf(entity),
                            Stand(eye.entity),
                            Mesh3d(mesh),
                            MeshMaterial3d(materials.add(material)),
                            Transform::from_translation(centre),
                            bevy::light::NotShadowCaster,
                        ));
                        let child = child.id();
                        plot.live = Some(Live { child, camera: eye.entity, block: pictures.block, allowance });
                        plot.failures = 0;
                        plot.retry_after = 0.;
                        info!(
                            plot = plot.name(),
                            views = hologram.grid.len(),
                            bytes = pictures.bytes,
                            resident,
                            "directional page prepared"
                        );
                    }
                }
                Ok(None) => {}
                Err(error) => {
                    warn!(plot=plot.name(),%error,"keeping the simple representation");
                    plot.failed(now);
                }
            }
        }
        store.trim(budget.retained_bytes);
        reader.store = store;
        reader.current = None;
    }

    let Some(eye) = eye else { return };
    // Uncovered plots take precedence over refreshing a neighbour.
    for refresh in [false, true] {
        for &(entity, _) in &interest {
            let Ok((_, plot)) = plots.get(entity) else { continue };
            if plot.live.is_some() != refresh
                || (refresh && !eye.settled)
                || plot.retry_after > now
                // An index may have arrived since the ranking pass.
                || !plot.useful(eye.position, allowance, eye.settled)
                || !plot.wanted(eye.position, allowance)
                || !plot.request.library.listed(plot.name())
            {
                continue;
            }
            let request = plot.request.clone();
            let old = plot.index.clone();
            let input = request.clone();
            let position = eye.position;
            let block = old.as_ref().and_then(|index| index.admit(position, allowance));
            let cancelled = Arc::new(AtomicBool::new(false));
            let mut work = Work {
                cancelled: cancelled.clone(),
                store: std::mem::take(&mut reader.store),
                retained: budget.retained_bytes,
                level_width: budget.level_width,
            };
            let task = IoTaskPool::get().spawn(async move {
                let result = input.library.read(&input.name, position, old, allowance, &mut work);
                (work.store, result)
            });
            reader.current = Some(Flight { entity, request, allowance, block, cancelled, task });
            return;
        }
    }
}
