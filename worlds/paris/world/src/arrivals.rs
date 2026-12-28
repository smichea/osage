// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::{
    Grid, Ids, Striding, core,
    passers::{BodyGrid, Patrol},
    proto,
    walk::{EYES, RADIUS, Walk},
};
use bevy::prelude::*;
use osage_world_module_api::{Discrete, EntityIds, Joined, Left, Owner, SessionKind, builtin, osage_proto::v0::Role};
use std::collections::VecDeque;

#[derive(Default)]
pub(super) struct Entrance {
    waiting: VecDeque<Joined>,
    // Built only if a session's original spiral and the start itself are occupied.
    ground: Option<Vec<Vec3>>,
}

impl Entrance {
    fn place(&mut self, walk: &Walk, session: u64, occupied: &[(Vec3, f32)]) -> Option<Vec3> {
        let free = |at: Vec3| {
            walk.clear_of_door(at)
                && occupied.iter().all(|(p, r)| {
                    (p.y - at.y).abs() >= EYES || p.xz().distance_squared(at.xz()) >= (RADIUS + r).powi(2)
                })
        };
        let supported = |xz: Vec2| {
            if !walk.holds(xz) {
                return None;
            }
            Some(Vec3::new(xz.x, walk.ground(xz)?, xz.y))
        };
        for k in 0..16 {
            let angle = (session as f64 + f64::from(k)) * 2.399_963;
            let offset = Vec2::new(angle.cos() as f32, angle.sin() as f32) * (0.8 + 0.2 * k as f32);
            if let Some(at) = supported(walk.start.xz() + offset).filter(|&at| free(at)) {
                return Some(at);
            }
        }
        if let Some(start) = supported(walk.start.xz()).filter(|&at| free(at)) {
            return Some(start);
        }
        let ground = self.ground.get_or_insert_with(|| {
            let mut cells: Vec<_> =
                walk.places_near(walk.start.xz(), 3.8).filter_map(|at| supported(at.xz())).collect();
            cells.sort_by(|a, b| a.distance_squared(walk.start).total_cmp(&b.distance_squared(walk.start)));
            cells
        });
        ground.iter().copied().find(|&at| free(at))
    }
}

type People = Or<(With<Striding>, With<Patrol>)>;

pub(super) fn admit(
    mut commands: Commands,
    mut entity_ids: ResMut<EntityIds>,
    ids: Res<Ids>,
    (grid, door, sporting): (Res<Grid>, Option<Res<crate::door::DoorStore>>, Option<Res<crate::tag::TagStore>>),
    (mut joined, mut left): (MessageReader<Joined>, MessageReader<Left>),
    people: Query<(&Transform, Option<&BodyGrid>), People>,
    mut entrance: Local<Entrance>,
) {
    let standalone = door.is_none() && sporting.is_none();
    entrance.waiting.extend(
        joined.read().filter(|j| j.role == Role::Player || (j.kind == SessionKind::Agent && standalone)).cloned(),
    );
    for departure in left.read() {
        entrance.waiting.retain(|j| j.session != departure.session);
    }
    if entrance.waiting.is_empty() {
        return;
    }
    let mut occupied: Vec<_> =
        people.iter().map(|(t, body)| (t.translation, body.map_or(RADIUS, |b| b.0.radius))).collect();
    while let Some(j) = entrance.waiting.front() {
        let session = j.session;
        let Some(at) = entrance.place(&grid.0, session, &occupied) else { break };
        let joined = entrance.waiting.pop_front().unwrap();
        let discrete = Discrete::default()
            .with(ids.content_ref, &builtin(core::BUILTIN_AVATAR))
            .with(ids.controller, &joined.controller)
            .with(ids.walker, &proto::Walker { look: session, passer_by: false, collision_radius_m: None });
        commands.spawn((
            entity_ids.next_id(),
            Transform::from_translation(at),
            discrete,
            Owner(session),
            Striding::default(),
        ));
        occupied.push((at, RADIUS));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::walk::{DoorPanel, PanelPose};

    #[test]
    fn arrival_rechecks_the_current_leaf_even_for_cached_ground() {
        let grid = Walk::new(0.5, 28, 28, Vec2::splat(-7.), vec![0.; 28 * 28], Vec3::ZERO);
        let mut entrance = Entrance::default();
        let first = entrance.place(&grid, 3, &[]).unwrap();
        let hinge = first - Vec3::X;
        let panel = DoorPanel::new(hinge.to_array(), [2., 2.7, 0.045], 0., -90.).unwrap();
        let walk = grid.with_door(panel);
        let swung = hinge + Vec3::Z;
        assert_ne!(entrance.place(&walk, 3, &[]), Some(first));
        assert!(walk.clear_of_door(swung));
        walk.set_door_open(true);
        assert_eq!(entrance.place(&walk, 3, &[]), Some(first));
        assert!(!walk.clear_of_door(swung));
        walk.set_panel_pose(PanelPose::Uncertain);
        assert!(!walk.clear_of_door(first) && !walk.clear_of_door(swung));

        // Only the fallback cell is supported. A later opening frees it
        // without rebuilding the static candidate list.
        let single = Walk::new(1., 1, 1, Vec2::splat(-0.5), vec![0.], Vec3::new(2.8, 0., 0.))
            .with_door(DoorPanel::new([-1., 0., 0.], [2., 2.7, 0.045], 0., -90.).unwrap());
        let mut waiting = Entrance::default();
        assert_eq!(waiting.place(&single, 1, &[]), None);
        assert_eq!(waiting.ground.as_deref(), Some([Vec3::ZERO].as_slice()));
        single.set_door_open(true);
        assert_eq!(waiting.place(&single, 1, &[]), Some(Vec3::ZERO));
    }
}
