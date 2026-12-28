// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Prepare indexed skinned triangles for a bounded matrix table per draw.

use std::collections::HashMap;

/// One contiguous group of triangles. Gather all vertex attributes (including
/// weights and morph deltas) by `vertices`, replacing only the joint indices.
/// Gather inverse bind matrices and both animation frames by `joints`.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct SkinDraw {
    /// Local matrix slot to source skeleton index.
    pub joints: Vec<u16>,
    /// Local vertex to source vertex.
    pub vertices: Vec<u32>,
    /// Local joint slots per local vertex. Zero-weight lanes address slot zero.
    pub joint_indices: Vec<[u16; 4]>,
    /// Local vertex indices, preserving triangle order and winding.
    pub triangles: Vec<[u32; 3]>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum PaletteError {
    InvalidLayout,
    InvalidVertex(u32),
    InvalidInfluences(u32),
    TriangleTooWide { triangle: usize, required: usize },
}

/// Split only when the next triangle exceeds the device's matrix budget.
/// This changes neither the skeleton nor the number of influences per vertex.
/// Supply normalized weights and the source skin's joint count.
pub fn skin_draws(
    joint_count: usize,
    budget: usize,
    indices: &[[u16; 4]],
    weights: &[[f32; 4]],
    triangles: &[[u32; 3]],
) -> Result<Vec<SkinDraw>, PaletteError> {
    if indices.len() != weights.len() || joint_count == 0 || joint_count > 65536 || budget == 0 {
        return Err(PaletteError::InvalidLayout);
    }
    let mut draws = Vec::new();
    let mut draw = SkinDraw::default();
    let mut slots = HashMap::new();
    let mut vertices = HashMap::new();
    for (face, triangle) in triangles.iter().enumerate() {
        let mut active = [0; 12];
        let mut count = 0;
        for &vertex in triangle {
            let v = vertex as usize;
            let Some(row) = indices.get(v) else { return Err(PaletteError::InvalidVertex(vertex)) };
            let w = weights[v];
            if !w.iter().all(|x| (0.0..=1.0).contains(x)) || (w.iter().sum::<f32>() - 1.0).abs() > 1e-5 {
                return Err(PaletteError::InvalidInfluences(vertex));
            }
            for (&id, weight) in row.iter().zip(w) {
                if usize::from(id) >= joint_count {
                    return Err(PaletteError::InvalidInfluences(vertex));
                }
                if weight > 0.0 && !active[..count].contains(&id) {
                    active[count] = id;
                    count += 1;
                }
            }
        }
        let needed = &active[..count];
        if count > budget {
            return Err(PaletteError::TriangleTooWide { triangle: face, required: count });
        }
        let extra = needed.iter().filter(|&&id| !slots.contains_key(&id)).count();
        if slots.len() + extra > budget {
            draws.push(std::mem::take(&mut draw));
            slots.clear();
            vertices.clear();
        }
        for &id in needed {
            slots.entry(id).or_insert_with(|| {
                draw.joints.push(id);
                (draw.joints.len() - 1) as u16
            });
        }
        let local = triangle.map(|vertex| {
            *vertices.entry(vertex).or_insert_with(|| {
                let v = vertex as usize;
                let local = std::array::from_fn(|i| if weights[v][i] == 0.0 { 0 } else { slots[&indices[v][i]] });
                draw.vertices.push(vertex);
                draw.joint_indices.push(local);
                (draw.vertices.len() - 1) as u32
            })
        });
        draw.triangles.push(local);
    }
    if !draw.triangles.is_empty() {
        draws.push(draw);
    }
    Ok(draws)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn both_matrix_budgets_preserve_two_frames_of_a_512_joint_rig() {
        let indices: Vec<_> = (0..128u16).map(|v| [4 * v, 4 * v + 1, 4 * v + 2, 4 * v + 3]).collect();
        let weights = vec![[0.125, 0.25, 0.125, 0.5]; 128];
        let triangles: Vec<_> = (0..126).map(|i| [i, i + 1, i + 2]).collect();
        for budget in [256, 512] {
            let draws = skin_draws(512, budget, &indices, &weights, &triangles).unwrap();
            assert_eq!(draws.len(), if budget == 256 { 3 } else { 1 });
            assert_eq!(draws.iter().map(|d| d.vertices.len()).sum::<usize>(), if budget == 256 { 132 } else { 128 });
            let mut original = triangles.iter();
            for draw in draws {
                assert!(draw.joints.len() <= budget);
                for triangle in draw.triangles {
                    assert_eq!(triangle.map(|v| draw.vertices[v as usize]), *original.next().unwrap());
                }
                for (i, &v) in draw.vertices.iter().enumerate() {
                    let source = v as usize;
                    let mapped = draw.joint_indices[i].map(|slot| draw.joints[usize::from(slot)]);
                    assert_eq!(mapped, indices[source]);
                    for frame in [0.0, 1.0] {
                        let blend = |ids: [u16; 4]| {
                            ids.into_iter().zip(weights[source]).map(|(id, w)| (f32::from(id) + frame) * w).sum::<f32>()
                        };
                        assert_eq!(blend(mapped), blend(indices[source]));
                    }
                }
            }
        }
        let disjoint: Vec<_> = triangles.into_iter().filter(|t| t[0] / 64 == t[2] / 64).collect();
        assert_eq!(skin_draws(512, 256, &indices, &weights, &disjoint).unwrap().len(), 2);
    }

    #[test]
    fn sparse_high_joint_ids_need_only_the_active_slots() {
        let rows = [[341, 2, 340, 0], [1, 0, 0, 0], [341, 0, 0, 0]];
        let weights = [[1., 0., 0., 0.]; 3];
        let draws = skin_draws(342, 2, &rows, &weights, &[[0, 1, 2]]).unwrap();
        assert_eq!(draws[0].joints, [341, 1]);
        assert_eq!(draws[0].joint_indices, [[0; 4], [1, 0, 0, 0], [0; 4]]);
        assert_eq!(
            skin_draws(342, 1, &rows, &weights, &[[0, 1, 2]]),
            Err(PaletteError::TriangleTooWide { triangle: 0, required: 2 })
        );
        assert_eq!(skin_draws(341, 2, &rows, &weights, &[[0, 1, 2]]), Err(PaletteError::InvalidInfluences(0)));
        assert_eq!(skin_draws(342, 2, &rows, &weights, &[[0, 1, 3]]), Err(PaletteError::InvalidVertex(3)));
        for bad in [f32::NAN, -1., 0.5] {
            assert_eq!(
                skin_draws(342, 2, &rows, &[[bad, 0., 0., 0.]; 3], &[[0, 1, 2]]),
                Err(PaletteError::InvalidInfluences(0))
            );
        }
    }
}
