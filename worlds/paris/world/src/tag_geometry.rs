// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Historical visibility for the Paris virtual tag game. Every pose in a query belongs to one region tick.

pub(crate) mod display;
mod regional;
pub use regional::RegionalTagHistory;

use crate::{
    Striding, WalkTick,
    checkpoint::{AfterWalk, WalkerProxy},
    tell, walk,
};
use bevy::{
    prelude::*,
    shape::{Aabb3d, RayCast3d},
};
use osage_world_module_api::{
    Discrete, EntityIds, Left, Owner, RegionSet, Replicated, Schema, Tick,
    osage_proto::{
        components::{Controller, ControllerKind},
        types,
    },
};
use serde::{Deserialize, Serialize};
use std::{collections::VecDeque, time::Duration};

const WINDOW: Duration = Duration::from_millis(200);
const RANGE: f32 = 100.;
const ORIGIN_TOLERANCE: f32 = 0.25;
// Also bound memory if many region updates run with a very small elapsed duration.
const MAX_FRAMES: usize = 64;

/// Optional visibility system for worlds offering the sporting action.
pub struct TagGeometry;

/// World action handlers read history after this set. Systems that move blockers run before it.
#[derive(SystemSet, Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct TagGeometrySet;

impl Plugin for TagGeometry {
    fn build(&self, app: &mut App) {
        WalkTick::after_substep(app, capture_simulated);
        app.init_resource::<Simulated>()
            .init_resource::<TagHistory>()
            .configure_sets(Update, TagGeometrySet.in_set(RegionSet::World).after(tell).after(AfterWalk))
            .add_systems(Update, capture.in_set(TagGeometrySet));
    }
}

/// Opaque virtual game volume. Its root Transform gives its centre, rotation and scale in the region.
#[derive(Component, Clone, Copy)]
pub struct TagBlocker {
    pub half_extents: Vec3,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TagFocus {
    Avatar(u64),
    Blocked,
    Miss,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TagError {
    Expired,
    UnknownTick,
    Actor,
    Origin,
    Direction,
    Geometry,
}

impl TagError {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Expired => "view tick expired",
            Self::UnknownTick => "view tick unavailable",
            Self::Actor => "no owned avatar at view tick",
            Self::Origin => "origin outside historic avatar",
            Self::Direction => "expected a finite unit direction",
            Self::Geometry => "historic course geometry unavailable",
        }
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Avatar {
    id: u64,
    #[serde(skip)]
    session: Option<u64>,
    principal: Option<String>,
    feet: [f32; 3],
    #[serde(default)]
    visual: Option<display::AvatarVisual>,
}

#[derive(Clone, Copy, PartialEq, Serialize, Deserialize)]
struct BoxPose {
    centre: [f32; 3],
    orientation: [f32; 4],
    half_extents: [f32; 3],
    #[serde(default)]
    visual: Option<display::GateVisual>,
}

impl BoxPose {
    fn from_transform(transform: &Transform, blocker: &TagBlocker, id: Option<&Replicated>) -> Option<Self> {
        let half_extents = blocker.half_extents * transform.scale.abs();
        (transform.translation.is_finite()
            && transform.rotation.is_finite()
            && transform.rotation.is_normalized()
            && half_extents.is_finite()
            && half_extents.min_element() > 0.)
            .then_some(Self {
                centre: transform.translation.to_array(),
                orientation: transform.rotation.to_array(),
                half_extents: half_extents.to_array(),
                visual: id.map(|id| display::GateVisual {
                    id: id.0,
                    scale: transform.scale.to_array(),
                    bounds: blocker.half_extents.to_array(),
                }),
            })
    }

    fn distance(&self, origin: Vec3, direction: Dir3) -> Option<f32> {
        let inverse = Quat::from_array(self.orientation).inverse();
        let ray = RayCast3d::new(inverse * (origin - Vec3::from(self.centre)), inverse * direction, RANGE);
        ray.aabb_intersection_at(&Aabb3d::new(Vec3::ZERO, Vec3::from(self.half_extents)))
    }
}

struct Frame {
    tick: u64,
    at: Duration,
    geometry: Geometry,
}

#[derive(Clone, PartialEq, Serialize, Deserialize)]
struct Geometry {
    avatars: Vec<Avatar>,
    blockers: Option<Vec<BoxPose>>,
}

/// A short ring of player-owned avatar poses and registered virtual game volumes.
/// Index by the original region tick; never substitute the latest pose for a missing tick.
#[derive(Resource, Default)]
pub struct TagHistory {
    frames: VecDeque<Frame>,
    expired_through: Option<u64>,
}

type WalkerPose<'w> = (&'w Replicated, Option<&'w Owner>, &'w Transform, Option<&'w Discrete>, Has<WalkerProxy>);

#[derive(bevy::ecs::system::SystemParam)]
struct GeometrySources<'w, 's> {
    avatars: Query<'w, 's, WalkerPose<'static>, With<Striding>>,
    blockers:
        Query<'w, 's, (&'static Transform, &'static TagBlocker, Option<&'static Owner>, Option<&'static Replicated>)>,
    ids: Option<Res<'w, EntityIds>>,
    schema: Option<Res<'w, Schema>>,
    clock: Option<Res<'w, WalkTick>>,
}

impl GeometrySources<'_, '_> {
    fn poses(&self, regional: bool) -> Vec<Avatar> {
        let controller = self.schema.as_ref().filter(|_| regional).and_then(|s| s.id(types::CONTROLLER));
        let walker = self.schema.as_ref().filter(|_| regional).and_then(|s| s.id(crate::types::WALKER));
        let mut avatars: Vec<_> = self
            .avatars
            .iter()
            .filter_map(|(id, owner, pose, discrete, proxy)| {
                if regional && proxy {
                    return None;
                }
                let principal = controller
                    .and_then(|c| discrete?.get::<Controller>(c))
                    .filter(|c| matches!(c.kind(), ControllerKind::Human | ControllerKind::Agent))
                    .map(|c| c.per_world_id)
                    .filter(|p| !p.is_empty());
                if (regional && principal.is_none()) || (!regional && owner.is_none()) {
                    return None;
                }
                let visual = walker.and_then(|ty| discrete?.get::<crate::proto::Walker>(ty)).and_then(|w| {
                    (!w.passer_by && pose.rotation.is_normalized() && pose.scale.is_finite()).then_some(
                        display::AvatarVisual {
                            look: w.look,
                            orientation: pose.rotation.to_array(),
                            scale: pose.scale.to_array(),
                        },
                    )
                });
                Some(Avatar {
                    id: id.0,
                    session: owner.map(|o| o.0),
                    principal,
                    feet: pose.translation.to_array(),
                    visual,
                })
            })
            .collect();
        avatars.sort_unstable_by_key(|a| a.id);

        avatars
    }
}

#[derive(Resource, Default)]
struct Simulated {
    tick: Option<u64>,
    avatars: Vec<Avatar>,
}

// A handed-off simulator freezes after confirming a tick. Its transform must
// be copied while the real movement schedule still distinguishes it from a replica.
fn capture_simulated(
    tick: Res<Tick>,
    sources: GeometrySources,
    regional: Option<Res<RegionalTagHistory>>,
    mut simulated: ResMut<Simulated>,
) {
    if regional.is_some() && sources.clock.as_ref().is_some_and(|c| c.substeps == 1) {
        simulated.avatars = sources.poses(true);
        simulated.tick = Some(tick.0);
    }
}

fn capture(
    tick: Res<Tick>,
    time: Res<Time<Real>>,
    sources: GeometrySources,
    mut departures: MessageReader<Left>,
    regional: Option<Res<RegionalTagHistory>>,
    mut history: ResMut<TagHistory>,
    mut simulated: ResMut<Simulated>,
) {
    let begin = tracing::enabled!(target: "osage_update_stages", tracing::Level::TRACE).then(crate::tag::timing::now);
    // The region removes orphaned entities later in its replication phase.
    let departed: Vec<_> = departures.read().map(|left| left.session).collect();
    let at = time.elapsed();
    while history.frames.front().is_some_and(|f| at.saturating_sub(f.at) > WINDOW || history.frames.len() >= MAX_FRAMES)
    {
        let frame = history.frames.pop_front().expect("front checked");
        tracing::trace!(target:"osage_tag_timing", stage="evict", frame_tick=frame.tick, tick=tick.0,
            frame_ns=%frame.at.as_nanos(), now_ns=%at.as_nanos(),
            over_window=at.saturating_sub(frame.at)>WINDOW, at_capacity=history.frames.len()+1>=MAX_FRAMES);
        history.expired_through = Some(frame.tick);
    }
    let mut avatars = if regional.is_some() && sources.clock.is_some() {
        assert_eq!(simulated.tick.take(), Some(tick.0), "regional fixed tag sample did not run for this tick");
        std::mem::take(&mut simulated.avatars)
    } else {
        sources.poses(regional.is_some())
    };
    avatars.retain(|a| a.session.is_none_or(|s| !departed.contains(&s)));
    let geometry = Geometry {
        avatars,
        blockers: sources
            .blockers
            .iter()
            .filter(|(_, _, owner, _)| owner.is_none_or(|s| !departed.contains(&s.0)))
            .map(|(transform, blocker, _, id)| BoxPose::from_transform(transform, blocker, id))
            .collect(),
    };
    if let Some(regional) = regional {
        let (namespace, _) = sources
            .ids
            .as_ref()
            .and_then(|ids| ids.recovery_namespace())
            .expect("regional tag requires a shared ID ledger");
        let record_us = begin.map(|_| crate::tag::timing::now());
        regional.record(tick.0, namespace, &geometry).expect("publish regional tag geometry");
        if let Some(begin_us) = begin {
            tracing::trace!(target: "osage_update_stages", stage = "history", tick = tick.0,
                begin_us, record_us, end_us = crate::tag::timing::now());
        }
    }
    tracing::trace!(target:"osage_tag_timing", stage="capture", unix_us=crate::tag::timing::now(),
        frame_tick=tick.0, frame_ns=%at.as_nanos(), window_ns=%WINDOW.as_nanos());
    history.frames.push_back(Frame { tick: tick.0, at, geometry });
}

impl TagHistory {
    fn frame(&self, now: Duration, view_tick: u64) -> Result<&Frame, TagError> {
        if self.expired_through.is_some_and(|last| view_tick <= last) {
            return Err(TagError::Expired);
        }
        let frame = self.frames.iter().find(|f| f.tick == view_tick).ok_or(TagError::UnknownTick)?;
        if now.checked_sub(frame.at).ok_or(TagError::UnknownTick)? > WINDOW {
            return Err(TagError::Expired);
        }
        Ok(frame)
    }

    pub fn resolve(
        &self,
        now: Duration,
        session: u64,
        actor: u64,
        view_tick: u64,
        claimed_origin: Vec3,
        direction: Vec3,
    ) -> Result<TagFocus, TagError> {
        let frame = self.frame(now, view_tick)?;
        tracing::trace!(target:"osage_tag_timing", stage="geometry", mode="local", geometry_tick=frame.tick);
        let owner = frame
            .geometry
            .avatars
            .iter()
            .find(|a| a.id == actor && a.session == Some(session))
            .ok_or(TagError::Actor)?;
        frame.geometry.focus(owner, claimed_origin, direction)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn resolve_regional(
        &self,
        regional: &RegionalTagHistory,
        now: Duration,
        principal: &str,
        actor: u64,
        view_tick: u64,
        claimed_origin: Vec3,
        direction: Vec3,
    ) -> Result<(TagFocus, Option<String>), TagError> {
        self.frame(now, view_tick)?;
        let geometry = regional.assemble(view_tick)?;
        tracing::trace!(target:"osage_tag_timing", stage="geometry", mode="regional", geometry_tick=view_tick);
        let owner = geometry
            .avatars
            .iter()
            .find(|a| a.id == actor && a.principal.as_deref() == Some(principal))
            .ok_or(TagError::Actor)?;
        let focus = geometry.focus(owner, claimed_origin, direction)?;
        let target = match focus {
            TagFocus::Avatar(id) => geometry.avatars.iter().find(|a| a.id == id).and_then(|a| a.principal.clone()),
            _ => None,
        };
        Ok((focus, target))
    }
}

impl Geometry {
    fn focus(&self, owner: &Avatar, claimed_origin: Vec3, direction: Vec3) -> Result<TagFocus, TagError> {
        let origin = Vec3::from(owner.feet) + Vec3::Y * walk::EYES;
        if !claimed_origin.is_finite() || !origin.is_finite() || origin.distance(claimed_origin) > ORIGIN_TOLERANCE {
            return Err(TagError::Origin);
        }
        let (direction, length) = Dir3::new_and_length(direction).map_err(|_| TagError::Direction)?;
        if (length - 1.).abs() > 0.001 {
            return Err(TagError::Direction);
        }

        let line = RayCast3d::new(origin, direction, RANGE);
        let height = (walk::EYES + walk::RADIUS) * 0.5;
        let half = Vec3::new(walk::RADIUS, height, walk::RADIUS);
        let nearest = self
            .avatars
            .iter()
            .filter(|a| a.id != owner.id && Vec3::from(a.feet).is_finite())
            .filter_map(|a| {
                let bounds = Aabb3d::new(Vec3::from(a.feet) + Vec3::Y * height, half);
                line.aabb_intersection_at(&bounds).map(|d| (d, a.id))
            })
            .min_by(|(d, a), (e, b)| d.total_cmp(e).then(a.cmp(b)));
        let limit = nearest.map_or(RANGE, |(distance, _)| distance);
        let blockers = self.blockers.as_ref().ok_or(TagError::Geometry)?;
        if blockers.iter().any(|b| b.distance(origin, direction).is_some_and(|d| d <= limit)) {
            return Ok(TagFocus::Blocked);
        }
        Ok(nearest.map_or(TagFocus::Miss, |(_, id)| TagFocus::Avatar(id)))
    }
}

#[cfg(test)]
mod tests;
