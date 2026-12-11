// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Historical visibility for the Paris virtual tag game. Every pose in a query belongs to one region tick.

use crate::{Striding, tell, walk};
use bevy::{
    prelude::*,
    shape::{Aabb3d, RayCast3d},
};
use osage_world_module_api::{Left, Owner, RegionSet, Replicated, Tick};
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
        app.init_resource::<TagHistory>()
            .configure_sets(Update, TagGeometrySet.in_set(RegionSet::World).after(tell))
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

struct Avatar {
    id: u64,
    session: u64,
    feet: Vec3,
}

#[derive(Clone, Copy)]
struct BoxPose {
    centre: Vec3,
    orientation: Quat,
    half_extents: Vec3,
}

impl BoxPose {
    fn from_transform(transform: &Transform, blocker: &TagBlocker) -> Option<Self> {
        let half_extents = blocker.half_extents * transform.scale.abs();
        (transform.translation.is_finite()
            && transform.rotation.is_finite()
            && transform.rotation.is_normalized()
            && half_extents.is_finite()
            && half_extents.min_element() > 0.)
            .then_some(Self { centre: transform.translation, orientation: transform.rotation, half_extents })
    }

    fn distance(&self, origin: Vec3, direction: Dir3) -> Option<f32> {
        let inverse = self.orientation.inverse();
        let ray = RayCast3d::new(inverse * (origin - self.centre), inverse * direction, RANGE);
        ray.aabb_intersection_at(&Aabb3d::new(Vec3::ZERO, self.half_extents))
    }
}

struct Frame {
    tick: u64,
    at: Duration,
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

fn capture(
    tick: Res<Tick>,
    time: Res<Time<Real>>,
    avatars: Query<(&Replicated, &Owner, &Transform), With<Striding>>,
    blockers: Query<(&Transform, &TagBlocker, Option<&Owner>)>,
    mut departures: MessageReader<Left>,
    mut history: ResMut<TagHistory>,
) {
    // The region removes orphaned entities later in its replication phase.
    let departed: Vec<_> = departures.read().map(|left| left.session).collect();
    let at = time.elapsed();
    while history.frames.front().is_some_and(|f| at.saturating_sub(f.at) > WINDOW || history.frames.len() >= MAX_FRAMES)
    {
        history.expired_through = history.frames.pop_front().map(|f| f.tick);
    }
    history.frames.push_back(Frame {
        tick: tick.0,
        at,
        avatars: avatars
            .iter()
            .filter(|(_, owner, _)| !departed.contains(&owner.0))
            .map(|(id, owner, t)| Avatar { id: id.0, session: owner.0, feet: t.translation })
            .collect(),
        blockers: blockers
            .iter()
            .filter(|(_, _, owner)| owner.is_none_or(|s| !departed.contains(&s.0)))
            .map(|(transform, blocker, _)| BoxPose::from_transform(transform, blocker))
            .collect(),
    });
}

impl TagHistory {
    pub fn resolve(
        &self,
        now: Duration,
        session: u64,
        actor: u64,
        view_tick: u64,
        claimed_origin: Vec3,
        direction: Vec3,
    ) -> Result<TagFocus, TagError> {
        if self.expired_through.is_some_and(|last| view_tick <= last) {
            return Err(TagError::Expired);
        }
        let frame = self.frames.iter().find(|f| f.tick == view_tick).ok_or(TagError::UnknownTick)?;
        if now.checked_sub(frame.at).ok_or(TagError::UnknownTick)? > WINDOW {
            return Err(TagError::Expired);
        }
        let owner = frame.avatars.iter().find(|a| a.id == actor && a.session == session).ok_or(TagError::Actor)?;
        let origin = owner.feet + Vec3::Y * walk::EYES;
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
        let nearest = frame
            .avatars
            .iter()
            .filter(|a| a.id != actor && a.feet.is_finite())
            .filter_map(|a| {
                let bounds = Aabb3d::new(a.feet + Vec3::Y * height, half);
                line.aabb_intersection_at(&bounds).map(|d| (d, a.id))
            })
            .min_by(|(d, a), (e, b)| d.total_cmp(e).then(a.cmp(b)));
        let limit = nearest.map_or(RANGE, |(distance, _)| distance);
        let blockers = frame.blockers.as_ref().ok_or(TagError::Geometry)?;
        if blockers.iter().any(|b| b.distance(origin, direction).is_some_and(|d| d <= limit)) {
            return Ok(TagFocus::Blocked);
        }
        Ok(nearest.map_or(TagFocus::Miss, |(_, id)| TagFocus::Avatar(id)))
    }
}

#[cfg(test)]
mod tests;
