// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Override the existing dressed skeleton only for the current rendered frame.
use super::{
    Replica,
    recovery::{RecoveryPose, details},
};
use bevy::prelude::*;
use osage_humans::{Body, Human, PlantStance, Skeleton};
use osage_world_paris::{
    human_profile,
    road_vehicle::impact::animation::{
        HumanMotion,
        replica::{ROOT, Root},
    },
};
use std::collections::HashMap;

#[derive(Resource, Default)]
struct Saved(Vec<(Entity, Transform)>);

#[derive(Resource, Default)]
struct Bindings(HashMap<Body, HumanMotion>);

pub(super) fn install(app: &mut App) {
    app.init_resource::<Saved>()
        .init_resource::<Bindings>()
        .add_systems(Startup, bind)
        .add_systems(First, restore)
        .add_systems(
            PostUpdate,
            pose.after(bevy::app::AnimationSystems).after(PlantStance).before(TransformSystems::Propagate),
        );
}

fn restore(mut saved: ResMut<Saved>, mut bones: Query<&mut Transform>) {
    for (entity, local) in saved.0.drain(..) {
        if let Ok(mut t) = bones.get_mut(entity) {
            *t = local;
        }
    }
}

fn bind(mut bindings: ResMut<Bindings>) {
    let Some(root) = osage_content::root().filter(|path| osage_humans::installed(path)) else { return };
    let root = root.join("quaternius");
    let library = match std::fs::read(root.join("moves/UAL1_Standard.glb")) {
        Ok(bytes) => bytes,
        Err(error) => {
            warn!("cannot read Paris motion library: {error}");
            return;
        }
    };
    let rig = human_profile::human();
    for (body, file) in
        [(Body::Man, "humans/Superhero_Male_FullBody.gltf"), (Body::Woman, "humans/Superhero_Female_FullBody.gltf")]
    {
        match std::fs::read(root.join(file))
            .map_err(|e| e.to_string())
            .and_then(|bytes| HumanMotion::load(&bytes, &library, "Walk_Loop", &rig))
        {
            Ok(motion) => {
                bindings.0.insert(body, motion);
            }
            Err(error) => warn!("cannot bind Paris physical walker {body:?}: {error}"),
        }
    }
}

fn pose(
    replica: Res<Replica>,
    actors: Query<(&Human, &Skeleton, &Transform)>,
    mut bones: Query<&mut Transform, Without<Human>>,
    bindings: Res<Bindings>,
    mut saved: ResMut<Saved>,
    mut history: Local<HashMap<Entity, RecoveryPose>>,
) {
    // Drop actors that disappeared, changed identity or lost their rig.
    let mut previous = std::mem::take(&mut *history);
    let Some(world) = &replica.world else { return };
    if world.types().id(ROOT).is_none() {
        return;
    }
    let packets = details(world);
    for (&id, &entity) in &replica.people {
        let Some(root) = world.get::<Root>(id, ROOT).filter(|r| r.walker == id) else { continue };
        let Ok((human, skeleton, parent)) = actors.get(entity) else { continue };
        let Some(motion) = bindings.0.get(&human.body) else { continue };
        let Some(nodes) = motion
            .names()
            .map(|name| if name == "Armature" { Some(skeleton.armature) } else { skeleton.bones.get(name).copied() })
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        let Ok(animated) = nodes.iter().map(|&e| bones.get(e).copied()).collect::<Result<Vec<_>, _>>() else {
            continue;
        };
        let mut state = previous.remove(&entity).unwrap_or_default();
        let Ok(pose) = state.display(motion, *parent, &animated, root, &packets) else { continue };
        if state.has_pair() {
            history.insert(entity, state);
        }
        for ((e, local), next) in nodes.into_iter().zip(animated).zip(pose) {
            if local != next {
                saved.0.push((e, local));
                *bones.get_mut(e).unwrap() = next;
            }
        }
    }
}
