// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Measure the solved skeleton and a fixed material point from the rendered shoe during a stance.
use bevy::{mesh::skinning::SkinnedMesh, prelude::*};
use osage_humans::{FootCyclePhase, FootStance, Human, Skeleton, SoleSkin};
use serde_json::json;
use std::collections::HashMap;

#[derive(Resource)]
pub struct PasserTrace(pub crate::walk_trace::WalkTrace);

#[derive(Default)]
pub(crate) struct TraceState {
    frame: u64,
    contacts: HashMap<(Entity, usize), usize>,
}

type SolvedPasser<'a> = (
    Entity,
    &'a Human,
    &'a Skeleton,
    &'a GlobalTransform,
    &'a Children,
    Option<&'a FootStance>,
    Option<&'a FootCyclePhase>,
);

pub fn record(
    trace: Res<PasserTrace>,
    mut state: Local<TraceState>,
    actors: Query<SolvedPasser>,
    joints: Query<&GlobalTransform>,
    skins: Query<&SoleSkin>,
    meshes: Query<&ViewVisibility, With<SkinnedMesh>>,
    camera: Query<(&Camera, &GlobalTransform), With<osage_render::OsageCamera>>,
) {
    state.frame += 1;
    let Ok((camera, view)) = camera.single() else { return };
    let Some(rect) = camera.logical_viewport_rect() else { return };
    let stamp = crate::walk_trace::now();
    state.contacts.retain(|(actor, _), _| actors.contains(*actor));
    for (actor, human, skeleton, root, children, stance, phase) in &actors {
        let body_visible = children.iter().any(|part| meshes.get(part).is_ok_and(|v| v.get()));
        for (side, names) in [["thigh_l", "calf_l", "foot_l", "ball_l"], ["thigh_r", "calf_r", "foot_r", "ball_r"]]
            .into_iter()
            .enumerate()
        {
            let [Some(upper), Some(lower), Some(ankle), Some(toe)] = names.map(|n| skeleton.bones.get(n).copied())
            else {
                continue;
            };
            let Ok(pose) = joints.get_many([upper, lower, ankle, toe]) else { continue };
            let transforms = pose.map(|t| *t);
            let ball = transforms[3].translation();
            let visible = body_visible && camera.world_to_viewport(view, ball).is_ok_and(|p| rect.contains(p));
            let key = (actor, side);
            let planted = stance.is_some_and(|s| s.is_planted(side)) && phase.is_some();
            let mut vertex = None;
            let mut point = None;
            if planted && let Ok(skin) = skins.get(ankle) {
                // Select a sole vertex at touchdown, then retain its index throughout the contact.
                let points: Vec<_> = skin.posed_vertices(transforms, Vec3::ZERO).collect();
                let i = *state.contacts.entry(key).or_insert_with(|| {
                    let lowest = points.iter().map(|p| p.y).fold(f32::INFINITY, f32::min);
                    points
                        .iter()
                        .enumerate()
                        .filter(|(_, p)| p.y <= lowest + 0.005)
                        .min_by(|(_, a), (_, b)| {
                            a.xz().distance_squared(ball.xz()).total_cmp(&b.xz().distance_squared(ball.xz()))
                        })
                        .expect("bound sole has at least one vertex")
                        .0
                });
                vertex = Some(i);
                point = points.get(i).map(|p| p.to_array());
            } else {
                state.contacts.remove(&key);
            }
            trace.0.row(
                json!({"frame":state.frame,"time_us":stamp,"actor":actor.to_bits(),"side":side,"gait":human.act.0,
                "planted":planted,"visible":visible,"planned":phase.is_some(),"root":root.translation().to_array(),
                "ball":ball.to_array(),"vertex":vertex,"shoe":point}),
            );
        }
    }
}
