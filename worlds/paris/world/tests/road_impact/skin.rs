// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Independent CPU skinning of the two installed Paris bodies.
use super::{BodyTransform, HumanMotion, Limbs, Root, human};
use bevy::prelude::*;
use std::{collections::HashMap, fs, path::Path};

struct Vertex {
    position: Vec3,
    joints: [u16; 4],
    weights: [f32; 4],
}

pub(super) struct Skin {
    motion: HumanMotion,
    bind: Vec<Transform>,
    parents: Vec<Option<usize>>,
    joints: Vec<(usize, Mat4)>,
    vertices: Vec<Vertex>,
    pelvis: usize,
    peak: f32,
    frames: usize,
}

impl Skin {
    pub(super) fn load(body: &str, library: &[u8]) -> Self {
        let file = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join(format!("../../../assets/quaternius/humans/Superhero_{body}_FullBody.gltf"));
        let model = fs::read(&file).unwrap();
        let data = fs::read(file.with_extension("bin")).unwrap();
        let motion = HumanMotion::load(&model, library, "Walk_Loop", &human::human()).unwrap();
        let doc = gltf::Gltf::from_slice(&model).unwrap();
        let ids: HashMap<_, _> = motion.names().enumerate().map(|(i, name)| (name, i)).collect();
        let pelvis = ids["pelvis"];
        let mut bind = vec![Transform::IDENTITY; ids.len()];
        let mut parents = vec![None; ids.len()];
        for node in doc.nodes() {
            let Some(&i) = ids.get(node.name().unwrap()) else { continue };
            bind[i] = Transform::from_matrix(Mat4::from_cols_array_2d(&node.transform().matrix()));
            for child in node.children() {
                if let Some(&j) = ids.get(child.name().unwrap()) {
                    assert!(j > i);
                    parents[j] = Some(i);
                }
            }
        }
        let skin = doc.skins().next().unwrap();
        let inverse = skin.reader(|_| Some(data.as_slice())).read_inverse_bind_matrices().unwrap();
        let joints = skin
            .joints()
            .zip(inverse)
            .map(|(node, m)| (ids[node.name().unwrap()], Mat4::from_cols_array_2d(&m)))
            .collect();
        let mut vertices = Vec::new();
        for mesh in doc.meshes() {
            for primitive in mesh.primitives() {
                let reader = primitive.reader(|_| Some(data.as_slice()));
                let coordinates = reader.read_positions().unwrap();
                let indices = reader.read_joints(0).unwrap().into_u16();
                let weights = reader.read_weights(0).unwrap().into_f32();
                for ((position, joints), weights) in coordinates.zip(indices).zip(weights) {
                    vertices.push(Vertex { position: position.into(), joints, weights });
                }
            }
        }
        assert!(vertices.len() > 8000);
        Self { motion, bind, parents, joints, vertices, pelvis, peak: 0., frames: 0 }
    }

    fn globals(&self, actor: Transform, locals: &[Transform]) -> Vec<Mat4> {
        let mut result = Vec::new();
        for (i, t) in locals.iter().enumerate() {
            let parent = self.parents[i].map_or_else(|| actor.to_matrix(), |p| result[p]);
            result.push(parent * t.to_matrix());
        }
        result
    }

    fn palette(&self, globals: &[Mat4]) -> Vec<Mat4> {
        self.joints.iter().map(|&(i, inverse)| globals[i] * inverse).collect()
    }

    pub(super) fn check(&mut self, root: &Root, limbs: &Limbs, solved: &[BodyTransform]) {
        let actor = Transform::from_xyz(2., 0.3, 4.).with_rotation(Quat::from_rotation_y(1.2));
        let expected = self.globals(Transform::IDENTITY, &self.motion.local_pose(solved).unwrap());
        let nearby = self.motion.display_pose(actor, &self.bind, root, Some(limbs)).unwrap();
        if self.frames == 0 {
            let mut gait = self.bind.clone();
            let mut fingers = Vec::new();
            for (i, name) in self.motion.names().enumerate() {
                if matches!(name, "middle_01_l" | "index_03_r" | "thumb_02_l") {
                    fingers.push(i);
                    gait[i].rotation *= Quat::from_rotation_x(0.7);
                    gait[i].translation += Vec3::X;
                } else if matches!(name, "hand_r" | "hand_l" | "Head") {
                    gait[i].rotation *= Quat::from_rotation_y(0.4);
                }
            }
            assert_eq!(fingers.len(), 3);
            let mut expected = nearby.clone();
            for i in fingers {
                expected[i].rotation = gait[i].rotation;
            }
            assert_eq!(self.motion.display_pose(actor, &gait, root, Some(limbs)).unwrap(), expected);
        }
        let distant = self.motion.display_pose(actor, &self.bind, root, None).unwrap();
        let mut stale = limbs.clone();
        stale.tick += 1;
        assert_eq!(self.motion.display_pose(actor, &self.bind, root, Some(&stale)).unwrap(), distant);
        let coarse = self.globals(actor, &distant);
        assert!(coarse[self.pelvis].abs_diff_eq(expected[self.pelvis], 0.00002));
        for (i, t) in distant.iter().enumerate().skip(1) {
            if i != self.pelvis {
                assert_eq!(*t, self.bind[i]);
            }
        }
        let exact = self.palette(&expected);
        let rendered = self.palette(&self.globals(actor, &nearby));
        for v in &self.vertices {
            let skin = |matrices: &[Mat4]| {
                v.joints
                    .iter()
                    .zip(v.weights)
                    .map(|(&j, w)| matrices[j as usize].transform_point3(v.position) * w)
                    .sum::<Vec3>()
            };
            let delta = skin(&exact).distance(skin(&rendered));
            assert!(delta.is_finite() && delta < 0.0015, "skin displacement {delta}");
            self.peak = self.peak.max(delta);
        }
        self.frames += 1;
    }

    pub(super) fn report(&self) {
        println!("{} vertices, {} frames, peak skin error {:.8} m", self.vertices.len(), self.frames, self.peak);
        assert!(self.frames > 150 && self.peak > 0.);
    }
}
