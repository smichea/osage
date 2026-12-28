// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use super::Skeleton;
use bevy::{app::AnimationSystems, prelude::*, transform::helper::TransformHelper};

/// Steer a human's legs along its travel while keeping its animated upper body facing the actor's heading.
#[derive(Component, Default, Debug, Clone, Copy, PartialEq)]
#[require(StridePose)]
pub struct StrideHeading(f32);

impl StrideHeading {
    /// Return the heading and signed ground speed of a forward clip for this world-space X/Z velocity.
    /// Within 15% of speed either side of perpendicular, keep the previous playback direction.
    pub fn from_velocity(body: Quat, velocity: Vec2, previous_pace: f32) -> (Self, f32) {
        let speed = velocity.length();
        if speed == 0. || !speed.is_finite() {
            return (Self::default(), 0.);
        }
        let local = body.inverse() * Vec3::new(velocity.x, 0., velocity.y);
        let backward = if local.z.abs() <= 0.15 * speed { previous_pace < 0. } else { local.z < 0. };
        let direction = if backward { -local } else { local };
        (Self(direction.x.atan2(direction.z)), if backward { -speed } else { speed })
    }
}

#[derive(Component, Default)]
pub(super) struct StridePose {
    pub(super) yaw: f32,
    saved: Option<[(Entity, Quat); 4]>,
}

#[derive(SystemSet, Debug, Hash, PartialEq, Eq, Clone)]
pub(super) struct SteerStride;

pub(super) fn install(app: &mut App) {
    app.add_systems(PostUpdate, restore.before(AnimationSystems))
        .add_systems(PostUpdate, steer.after(AnimationSystems).in_set(SteerStride).before(TransformSystems::Propagate));
}

fn restore(mut poses: Query<&mut StridePose>, mut joints: Query<&mut Transform>) {
    for mut pose in &mut poses {
        if let Some(saved) = pose.saved.take() {
            for (id, rot) in saved {
                if let Ok(mut joint) = joints.get_mut(id) {
                    joint.rotation = rot;
                }
            }
        }
    }
}

fn steer(
    mut actors: Query<(Entity, &Skeleton, Option<&StrideHeading>, &mut StridePose)>,
    parents: Query<&ChildOf>,
    mut transforms: ParamSet<(TransformHelper, Query<&mut Transform>)>,
    time: Res<Time>,
) {
    for (actor, rig, heading, mut pose) in &mut actors {
        let Some(heading) = heading else {
            pose.yaw = 0.;
            continue;
        };
        let limit = std::f32::consts::TAU * time.delta_secs();
        let yaw = pose.yaw + (heading.0 - pose.yaw).clamp(-limit, limit);
        pose.yaw = 0.;
        if yaw.abs() < 1e-5 {
            continue;
        }
        let [Some(&a), Some(&b), Some(&c)] = ["spine_01", "spine_02", "spine_03"].map(|name| rig.bones.get(name))
        else {
            continue;
        };
        let ids = [rig.armature, a, b, c];
        // Express the actor's up axis in each original parent frame before editing any rotations.
        let axes = {
            let helper = transforms.p0();
            let Ok(body) = helper.compute_global_transform(actor) else { continue };
            let up = body.rotation() * Vec3::Y;
            ids.map(|id| {
                let parent = parents.get(id).ok()?.parent();
                Some(helper.compute_global_transform(parent).ok()?.rotation().inverse() * up)
            })
        };
        let [Some(root), Some(first), Some(second), Some(third)] = axes else { continue };
        let mut joints = transforms.p1();
        let Ok(mut bones) = joints.get_many_mut(ids) else { continue };
        pose.saved = Some(std::array::from_fn(|i| (ids[i], bones[i].rotation)));
        // The three equal counter-rotations cancel the leg turn at the upper chest.
        for (joint, (axis, angle)) in
            bones.iter_mut().zip([(root, yaw), (first, -yaw / 3.), (second, -yaw / 3.), (third, -yaw / 3.)])
        {
            joint.rotation = Quat::from_axis_angle(axis.normalize(), angle) * joint.rotation;
        }
        pose.yaw = yaw;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::time::TimeUpdateStrategy;
    use std::time::Duration;

    #[test]
    fn side_steps_turn_the_lower_body_and_preserve_the_chest_even_under_a_rotated_parent() {
        let mut app = App::new();
        app.add_plugins((MinimalPlugins, TransformPlugin));
        install(&mut app);
        app.insert_resource(TimeUpdateStrategy::ManualDuration(Duration::from_millis(100)));
        let body = Quat::from_rotation_y(0.72);
        let ancestor = Quat::from_rotation_y(0.29);
        let parent = app.world_mut().spawn(Transform::from_rotation(ancestor)).id();
        let actor = app.world_mut().spawn((Transform::from_rotation(ancestor.inverse() * body), ChildOf(parent))).id();
        let mut child = |parent, rot| app.world_mut().spawn((Transform::from_rotation(rot), ChildOf(parent))).id();
        let arm = child(actor, Quat::from_rotation_x(0.17));
        let pelvis = child(arm, Quat::from_rotation_z(0.11));
        let first = child(pelvis, Quat::from_rotation_x(0.31));
        let second = child(first, Quat::from_rotation_z(-0.28));
        let chest = child(second, Quat::from_rotation_y(0.19));
        let bones = [("spine_01".into(), first), ("spine_02".into(), second), ("spine_03".into(), chest)].into();
        app.world_mut().entity_mut(actor).insert(Skeleton {
            armature: arm,
            bones,
            body: crate::Body::Man,
            playing: None,
        });
        app.update();
        let facing = |app: &App, e| app.world().get::<GlobalTransform>(e).unwrap().rotation();
        let original = [arm, first, second, chest].map(|e| facing(&app, e));
        let verify = |a: Quat, b: Quat| {
            for axis in [Vec3::X, Vec3::Y, Vec3::Z] {
                assert!((a * axis).distance(b * axis) < 2e-5, "observed {a:?}, expected {b:?}");
            }
        };
        for angle in [90_f32, -90., 45.] {
            let yaw = angle.to_radians();
            let travel = (body * Quat::from_rotation_y(yaw) * Vec3::Z).xz();
            let (heading, speed) = StrideHeading::from_velocity(body, travel, 1.);
            assert!((speed - 1.).abs() < 1e-6);
            app.world_mut().entity_mut(actor).insert(heading);
            for _ in 0..6 {
                app.update();
                verify(facing(&app, chest), original[3]);
            }
            for ((e, original), weight) in
                [arm, first, second, chest].into_iter().zip(original).zip([1., 2. / 3., 1. / 3., 0.])
            {
                verify(facing(&app, e), Quat::from_rotation_y(weight * yaw) * original);
            }
        }
        app.world_mut().entity_mut(actor).remove::<StrideHeading>();
        app.update();
        for (e, authored) in [arm, first, second, chest].into_iter().zip(original) {
            verify(facing(&app, e), authored);
        }
    }
}
