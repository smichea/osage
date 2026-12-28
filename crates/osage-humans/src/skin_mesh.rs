// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

use crate::{PaletteError, skin_draws};
use bevy::{
    mesh::{
        Indices, PrimitiveTopology, VertexAttributeValues,
        skinning::{SkinnedMesh, SkinnedMeshInverseBindposes},
    },
    prelude::*,
};
use std::collections::HashMap;

type SourceKey = (AssetId<Mesh>, AssetId<SkinnedMeshInverseBindposes>, usize);
type PreparedPart = (Mesh, SkinnedMeshInverseBindposes, Vec<u16>);

struct Part {
    mesh: Handle<Mesh>,
    inverse: Handle<SkinnedMeshInverseBindposes>,
    slots: Vec<u16>,
}

/// Reuses prepared meshes and inverse poses across actors with the same immutable
/// source assets. Own one cache per asset library. Clear it on source replacement.
#[derive(Default)]
pub struct SkinMeshCache {
    parts: HashMap<SourceKey, Vec<Part>>,
}

impl SkinMeshCache {
    pub fn clear(&mut self) {
        self.parts.clear();
    }

    /// Bind one actor to the portable draw layout. The source rig remains intact.
    /// Small skins pass through unchanged. Larger skins require CPU-readable assets.
    pub fn bind(
        &mut self,
        mesh: &Handle<Mesh>,
        inverse: &Handle<SkinnedMeshInverseBindposes>,
        joints: &[Entity],
        meshes: &mut Assets<Mesh>,
        poses: &mut Assets<SkinnedMeshInverseBindposes>,
    ) -> Result<Vec<(Mesh3d, SkinnedMesh)>, PaletteError> {
        if joints.len() <= bevy::gltf::MAX_JOINTS {
            return Ok(vec![(
                Mesh3d(mesh.clone()),
                SkinnedMesh { inverse_bindposes: inverse.clone(), joints: joints.to_vec() },
            )]);
        }
        let key = (mesh.id(), inverse.id(), joints.len());
        let parts = match self.parts.entry(key) {
            std::collections::hash_map::Entry::Occupied(entry) => entry.into_mut(),
            std::collections::hash_map::Entry::Vacant(entry) => {
                let source = meshes.get(mesh).ok_or(PaletteError::InvalidLayout)?;
                let matrices = poses.get(inverse).ok_or(PaletteError::InvalidLayout)?;
                if matrices.len() != joints.len() {
                    return Err(PaletteError::InvalidLayout);
                }
                // Validate all draws before publishing any derived asset.
                let prepared = prepare(source, matrices)?;
                entry.insert(
                    prepared
                        .into_iter()
                        .map(|(mesh, inverse, slots)| Part {
                            mesh: meshes.add(mesh),
                            inverse: poses.add(inverse),
                            slots,
                        })
                        .collect(),
                )
            }
        };
        Ok(parts
            .iter()
            .map(|part| {
                (
                    Mesh3d(part.mesh.clone()),
                    SkinnedMesh {
                        inverse_bindposes: part.inverse.clone(),
                        joints: part.slots.iter().map(|&id| joints[id as usize]).collect(),
                    },
                )
            })
            .collect())
    }
}

fn prepare(mesh: &Mesh, inverse: &[Mat4]) -> Result<Vec<PreparedPart>, PaletteError> {
    let bad = PaletteError::InvalidLayout;
    if mesh.primitive_topology() != PrimitiveTopology::TriangleList {
        return Err(bad);
    }
    let Ok(VertexAttributeValues::Uint16x4(joints)) = mesh.try_attribute(Mesh::ATTRIBUTE_JOINT_INDEX) else {
        return Err(bad);
    };
    let Ok(VertexAttributeValues::Float32x4(weights)) = mesh.try_attribute(Mesh::ATTRIBUTE_JOINT_WEIGHT) else {
        return Err(bad);
    };
    let count = joints.len();
    if count == 0 || mesh.attributes().any(|(_, v)| v.len() != count) {
        return Err(bad);
    }
    let targets = match mesh.try_has_morph_targets() {
        Ok(true) => mesh.try_morph_targets().map_err(|_| PaletteError::InvalidLayout)?.as_slice(),
        Ok(false) => &[],
        Err(_) => return Err(bad),
    };
    if !targets.len().is_multiple_of(count) {
        return Err(bad);
    }
    let ids: Vec<u32> = match mesh.try_indices_option() {
        Ok(Some(indices)) => indices.iter().map(|i| i as u32).collect(),
        Ok(None) => (0..u32::try_from(count).map_err(|_| PaletteError::InvalidLayout)?).collect(),
        Err(_) => return Err(bad),
    };
    let (triangles, rest) = ids.as_chunks::<3>();
    if triangles.is_empty() || !rest.is_empty() {
        return Err(bad);
    }
    let draws = skin_draws(inverse.len(), bevy::gltf::MAX_JOINTS, joints, weights, triangles)?;
    let mut parts = Vec::with_capacity(draws.len());
    for draw in draws {
        let mut part = mesh.clone();
        if !targets.is_empty() {
            let mut deltas = Vec::with_capacity(targets.len() / count * draw.vertices.len());
            for target in targets.chunks_exact(count) {
                deltas.extend(draw.vertices.iter().map(|&v| target[v as usize]));
            }
            part.set_morph_targets(deltas);
        }
        // Gather each referenced vertex once across every attribute format.
        part.insert_indices(Indices::U32(draw.vertices));
        part.duplicate_vertices();
        part.insert_attribute(Mesh::ATTRIBUTE_JOINT_INDEX, VertexAttributeValues::Uint16x4(draw.joint_indices));
        part.insert_indices(Indices::U32(draw.triangles.into_flattened()));
        part.compress_indices();
        part.generate_skinned_mesh_bounds().map_err(|_| PaletteError::InvalidLayout)?;
        let matrices: Vec<_> = draw.joints.iter().map(|&i| inverse[i as usize]).collect();
        parts.push((part, matrices.into(), draw.joints));
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bevy::mesh::morph::MorphAttributes;

    fn body() -> Mesh {
        let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, default());
        let positions: Vec<_> = (0..128).map(|i| [i as f32, 0., 1.]).collect();
        mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, positions);
        mesh.insert_attribute(
            Mesh::ATTRIBUTE_JOINT_INDEX,
            VertexAttributeValues::Uint16x4((0..128).map(|i| [4 * i, 4 * i + 1, 4 * i + 2, 4 * i + 3]).collect()),
        );
        mesh.insert_attribute(Mesh::ATTRIBUTE_JOINT_WEIGHT, vec![[0.25f32; 4]; 128]);
        mesh.insert_indices(Indices::U16((0..126).flat_map(|i| [i, i + 1, i + 2]).collect()));
        mesh.set_morph_targets(
            (0..256).map(|i| MorphAttributes { position: Vec3::X * i as f32, ..default() }).collect(),
        );
        mesh.set_morph_target_names(vec!["A".into(), "B".into()]);
        mesh
    }

    #[test]
    fn large_actors_share_meshes_and_bind_poses_but_keep_their_own_bones() {
        let mut world = World::new();
        let mut poses = Assets::default();
        let mut meshes = Assets::default();
        let mesh = meshes.add(body());
        let matrices: Vec<_> = (0..512).map(|i| Mat4::from_translation(Vec3::Y * i as f32)).collect();
        let inverse = poses.add(SkinnedMeshInverseBindposes::from(matrices.clone()));
        let mut cache = SkinMeshCache::default();
        let mut actors = Vec::new();
        for _ in 0..2 {
            let joints: Vec<_> = (0..512).map(|_| world.spawn_empty().id()).collect();
            let parts = cache.bind(&mesh, &inverse, &joints, &mut meshes, &mut poses).unwrap();
            assert_eq!(parts.len(), 3);
            let mut triangles = Vec::new();
            for (handle, binding) in &parts {
                let part = meshes.get(&handle.0).unwrap();
                assert!(matches!(part.indices(), Some(Indices::U16(_))));
                let local = poses.get(&binding.inverse_bindposes).unwrap();
                assert!(local.len() <= 256);
                assert_eq!(local.len(), binding.joints.len());
                let Some(VertexAttributeValues::Float32x3(p)) = part.attribute(Mesh::ATTRIBUTE_POSITION) else {
                    panic!()
                };
                let Some(VertexAttributeValues::Uint16x4(ids)) = part.attribute(Mesh::ATTRIBUTE_JOINT_INDEX) else {
                    panic!()
                };
                let targets = part.get_morph_targets().unwrap();
                assert_eq!(targets.len(), 2 * p.len());
                assert_eq!(part.morph_target_names().unwrap(), ["A", "B"]);
                assert_eq!(part.skinned_mesh_bounds().unwrap().iter().count(), local.len());
                for (v, position) in p.iter().enumerate() {
                    let source = position[0] as usize;
                    for k in 0..4 {
                        let slot = ids[v][k] as usize;
                        assert_eq!(binding.joints[slot], joints[4 * source + k]);
                        assert_eq!(local[slot], matrices[4 * source + k]);
                    }
                    for t in 0..2 {
                        assert_eq!(targets[t * p.len() + v].position.x, (t * 128 + source) as f32);
                    }
                }
                triangles.extend(part.indices().unwrap().iter().map(|i| p[i][0] as u16));
            }
            assert_eq!(triangles, (0..126).flat_map(|i| [i, i + 1, i + 2]).collect::<Vec<_>>());
            let parent = world.spawn_empty().id();
            let material = Handle::<StandardMaterial>::default();
            crate::attach_skin(&mut world.commands(), parent, material.clone(), Ok(parts.clone()));
            world.flush();
            let children = world.get::<Children>(parent).unwrap();
            assert_eq!(children.len(), parts.len());
            for (child, (mesh, binding)) in children.iter().zip(&parts) {
                let entity = world.entity(child);
                assert_eq!(entity.get::<Mesh3d>().unwrap().0, mesh.0);
                assert_eq!(entity.get::<SkinnedMesh>().unwrap().joints, binding.joints);
                assert_eq!(entity.get::<MeshMaterial3d<StandardMaterial>>().unwrap().0, material);
            }
            actors.push(parts);
        }
        assert_eq!((meshes.len(), poses.len()), (4, 4));
        for (a, b) in actors[0].iter().zip(&actors[1]) {
            assert_eq!(a.0.0, b.0.0);
            assert_eq!(a.1.inverse_bindposes, b.1.inverse_bindposes);
            assert_ne!(a.1.joints, b.1.joints);
        }
    }

    #[test]
    fn nonindexed_sparse_mesh_keeps_high_joint_and_zero_weight_lanes_safe() {
        let mut mesh = Mesh::new(PrimitiveTopology::TriangleList, default());
        mesh.insert_attribute(Mesh::ATTRIBUTE_POSITION, vec![[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]]);
        mesh.insert_attribute(Mesh::ATTRIBUTE_JOINT_INDEX, VertexAttributeValues::Uint16x4(vec![[341, 340, 2, 1]; 3]));
        mesh.insert_attribute(Mesh::ATTRIBUTE_JOINT_WEIGHT, vec![[1., 0., 0., 0.]; 3]);
        let mut parts = prepare(&mesh, &[Mat4::IDENTITY; 342]).unwrap();
        assert_eq!(parts.len(), 1);
        let (part, matrices, slots) = parts.pop().unwrap();
        assert_eq!(slots, [341]);
        assert_eq!(matrices.len(), 1);
        let Some(VertexAttributeValues::Uint16x4(ids)) = part.attribute(Mesh::ATTRIBUTE_JOINT_INDEX) else { panic!() };
        assert_eq!(ids, &[[0; 4]; 3]);
        assert_eq!(part.indices().unwrap().iter().collect::<Vec<_>>(), [0, 1, 2]);
    }

    #[test]
    fn malformed_mesh_publishes_nothing_and_small_rigs_pass_through() {
        let mut poses = Assets::default();
        let mut meshes = Assets::default();
        let mut invalid = body();
        invalid.set_morph_targets(vec![MorphAttributes::default()]);
        let mesh = meshes.add(invalid);
        let inverse = poses.add(SkinnedMeshInverseBindposes::from(vec![Mat4::IDENTITY; 512]));
        let mut cache = SkinMeshCache::default();
        let joints = vec![Entity::PLACEHOLDER; 512];
        assert!(cache.bind(&mesh, &inverse, &joints, &mut meshes, &mut poses).is_err());
        assert_eq!((meshes.len(), poses.len()), (1, 1));
        let mut small = body();
        small.insert_attribute(Mesh::ATTRIBUTE_JOINT_INDEX, VertexAttributeValues::Uint16x4(vec![[0, 1, 2, 255]; 128]));
        let mesh = meshes.add(small);
        let inverse = poses.add(SkinnedMeshInverseBindposes::from(vec![Mat4::IDENTITY; 256]));
        let parts = cache.bind(&mesh, &inverse, &joints[..256], &mut meshes, &mut poses).unwrap();
        assert_eq!(parts[0].0.0, mesh);
        assert_eq!(parts[0].1.inverse_bindposes, inverse);
        assert_eq!(parts[0].1.joints.len(), 256);
    }
}
