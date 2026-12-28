// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Generate a single tessellated surface with distinct positions in every tile and shared index topology.
#[path = "tiled_surface/check.rs"]
mod check;

use anyhow::{Context, Result, ensure};
use serde_json::json;
use std::{fs, path::Path};

fn height(x: u32, z: u32) -> f32 {
    let hash = (x.wrapping_mul(2654435761) ^ z.wrapping_mul(2246822519)).wrapping_mul(3266489917);
    -6. + ((hash >> 24) as f32 / 255.) * 0.02
}

fn main() -> Result<()> {
    let mut args: Vec<_> = std::env::args().skip(1).collect();
    let verify = args.first().is_some_and(|a| a == "--check");
    if verify {
        args.remove(0);
    }
    ensure!(args.len() == 4, "tiled_surface NEW_DIR COLUMNS ROWS QUADS_PER_TILE_SIDE");
    let out = Path::new(&args[0]);
    let cols: u32 = args[1].parse()?;
    let rows: u32 = args[2].parse()?;
    let side: u32 = args[3].parse()?;
    ensure!(cols > 0 && rows > 0 && (1..=1024).contains(&side), "invalid grid dimensions");
    ensure!(cols.checked_mul(side).is_some() && rows.checked_mul(side).is_some(), "coordinate overflow");
    if verify {
        return check::run(out, cols, rows, side);
    }
    ensure!(!out.exists(), "output already exists");
    let parent = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let temp = tempfile::Builder::new().prefix(".kart-surface-").tempdir_in(parent)?;
    let dir = temp.path();
    let vertices = (side + 1).pow(2);
    let mut indices = Vec::new();
    for z in 0..side {
        for x in 0..side {
            let a = z * (side + 1) + x;
            for i in [a, a + side + 1, a + 1, a + 1, a + side + 1, a + side + 2] {
                indices.extend(i.to_le_bytes());
            }
        }
    }
    fs::write(dir.join("topology.bin"), &indices)?;
    let mut tiles = Vec::new();
    let spacing = 16. / side as f32;
    let mut positions = Vec::with_capacity(vertices as usize * 12);
    for row in 0..rows {
        for col in 0..cols {
            let id = format!("{col}-{row}");
            positions.clear();
            for z in 0..=side {
                for x in 0..=side {
                    for v in [x as f32 * spacing, height(col * side + x, row * side + z), z as f32 * spacing] {
                        positions.extend(v.to_le_bytes());
                    }
                }
            }
            fs::write(dir.join(format!("{id}.bin")), &positions)?;
            let offset = [col as f32 * 16., 0., row as f32 * 16.];
            let header = json!({
                "asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0,"translation":offset}],
                "buffers":[{"byteLength":positions.len(),"uri":format!("{id}.bin")},{"byteLength":indices.len(),"uri":"topology.bin"}],
                "bufferViews":[{"buffer":0,"byteLength":positions.len()},{"buffer":1,"byteLength":indices.len()}],
                "accessors":[{"bufferView":0,"componentType":5126,"count":vertices,"type":"VEC3","min":[0.,-6.,0.],"max":[16.,-5.98,16.]},
                             {"bufferView":1,"componentType":5125,"count":indices.len()/4,"type":"SCALAR"}],
                "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1,"material":0}]}],
                "materials":[{"pbrMetallicRoughness":{"baseColorFactor":[0.28,0.6,0.18,1.]}}]
            });
            let name = format!("{id}.gltf");
            fs::write(dir.join(&name), serde_json::to_vec(&header)?)?;
            tiles.push(name);
        }
    }
    fs::write(dir.join("surface.tiles.json"), serde_json::to_vec(&json!({"version":1,"variants":[tiles]}))?)?;
    fs::create_dir(dir.join("chunk"))?;
    fs::write(dir.join("chunks.txt"), "chunk\n")?;
    let scene = json!({"at":[0,0,0,0,0,0,1],"models":[{"path":"surface.tiles.json","variants":false,"places":[[0,0,0,0,0,0,1,1]]}]});
    fs::write(dir.join("chunk/scene.json"), serde_json::to_vec(&scene)?)?;
    fs::rename(dir, out).context("publish generated surface")?;
    println!(
        "{} unique triangles across {} tiles",
        u64::from(cols) * u64::from(rows) * 2 * u64::from(side).pow(2),
        tiles.len()
    );
    Ok(())
}
