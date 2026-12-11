// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

//! Export the kart crowd's actual seated and waving figures for a two-pose light-field replay.
use anyhow::{Context, Result, ensure};
use bevy::prelude::{Mesh, Transform, Vec3};
use osage_kart_crowd::{Pose, Stance, Wear};
use osage_procedural::{Batch, Paint, Shape};
use serde_json::json;
use std::{fs, path::Path};

fn model(dir: &Path, name: &str, pieces: &[(Wear, Shape)], seat_offsets: &[f32]) -> Result<usize> {
    let mut bytes = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut primitives = Vec::new();
    let mut materials = Vec::new();
    let mut faces = 0;
    for (part, shape) in pieces {
        let colour = match part {
            Wear::Shirt => [0.72, 0.04, 0.02],
            Wear::Trousers => [0.025, 0.06, 0.12],
            Wear::Skin => [0.64, 0.32, 0.16],
            Wear::Hair => [0.065, 0.03, 0.015],
            Wear::Shoes | Wear::Eyes => [0.025, 0.025, 0.025],
            Wear::Lips => [0.42, 0.14, 0.10],
        };
        let mut batch = Batch::default();
        for &z in seat_offsets {
            batch.add(shape, Transform::from_xyz(0., 0., z), Paint::plain(1., 1., 1.));
        }
        let mesh = batch.merged();
        let mut floats = |attribute| -> Result<usize> {
            let stream = mesh.attribute(attribute).and_then(|a| a.as_float3()).context("missing figure attribute")?;
            let (mut lo, mut hi) = (Vec3::splat(f32::INFINITY), Vec3::splat(f32::NEG_INFINITY));
            let offset = bytes.len();
            for v in stream {
                for f in v {
                    bytes.extend(f.to_le_bytes());
                }
                lo = lo.min((*v).into());
                hi = hi.max((*v).into());
            }
            let id = accessors.len();
            views.push(json!({"buffer":0,"byteOffset":offset,"byteLength":bytes.len()-offset}));
            accessors.push(json!({"bufferView":id,"componentType":5126,"count":stream.len(),"type":"VEC3","min":lo.to_array(),"max":hi.to_array()}));
            Ok(id)
        };
        let pos = floats(Mesh::ATTRIBUTE_POSITION)?;
        let norm = floats(Mesh::ATTRIBUTE_NORMAL)?;
        let indices = mesh.indices().context("missing figure indices")?;
        let off = bytes.len();
        for i in indices.iter() {
            bytes.extend(u32::try_from(i)?.to_le_bytes());
        }
        let id = accessors.len();
        views.push(json!({"buffer":0,"byteOffset":off,"byteLength":bytes.len()-off}));
        accessors.push(json!({"bufferView":id,"componentType":5125,"type":"SCALAR","count":indices.len()}));
        faces += indices.len() / 3;
        primitives.push(json!({"attributes":{"POSITION":pos,"NORMAL":norm},"indices":id,"material":materials.len()}));
        materials.push(json!({"pbrMetallicRoughness":{"baseColorFactor":[colour[0],colour[1],colour[2],1.]}}));
    }
    let bin = format!("{name}.bin");
    let gltf = json!({"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
        "buffers":[{"byteLength":bytes.len(),"uri":bin}],"bufferViews":views,"accessors":accessors,
        "meshes":[{"primitives":primitives}],"materials":materials});
    fs::write(dir.join(bin), bytes)?;
    fs::write(dir.join(format!("{name}.gltf")), serde_json::to_vec(&gltf)?)?;
    Ok(faces)
}

fn main() -> Result<()> {
    let arg = std::env::args_os().nth(1).context("spectator_light_zone NEW_DIRECTORY")?;
    let out = Path::new(&arg);
    ensure!(!out.exists(), "output already exists");
    let parent = out.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
    let staging = tempfile::Builder::new().prefix(".kart-zone-").tempdir_in(parent)?;
    let dir = staging.path();
    let calm = model(dir, "seated", osage_kart_crowd::seated(Pose::HandsOnKnees), &[0.])?;
    let cheer = model(dir, "waving", osage_kart_crowd::standing(Stance::Waving), &[0.])?;
    // Tile-sized stand section. Local +X faces the track. The seat is 45 cm above the tier.
    let tier = Shape::block(Vec3::new(-3., -0.2, -4.), Vec3::new(3., 0., 4.));
    model(dir, "tier", &[(Wear::Shoes, tier)], &[0.])?;
    let pose = |x: f32, y: f32| [x, y, 0., 0., 0., 0., 1., 1.];
    fs::create_dir(dir.join("chunk"))?;
    fs::write(dir.join("chunks.txt"), "chunk\n")?;
    fs::write(
        dir.join("chunk/scene.json"),
        serde_json::to_vec(&json!({"at":[0,0,0,0,0,0,1],
        "models":[{"path":"tier.gltf","variants":false,"places":[pose(-6.,0.)]}]}))?,
    )?;
    let poses = [pose(-4.5, 0.45), pose(-4.3, 0.)];
    fs::write(
        dir.join("zone.json"),
        serde_json::to_vec(&json!({"model":"seated.gltf","second_model":"waving.gltf","kart_trigger_m":8.,
        "min":[-5.5,-0.2,-1.],"max":[-3.1,2.5,1.],"poses":poses}))?,
    )?;
    // The second seat is farther along the stand and responds to karts at a shorter range.
    fs::write(
        dir.join("rear.json"),
        serde_json::to_vec(&json!({
            "model":"seated.gltf","second_model":"waving.gltf","kart_trigger_m":5.,
            "min":[-6.6,-0.2,-0.4],"max":[-4.2,2.5,1.6],
            "poses":[[-5.6,0.45,0.6,0.,0.,0.,1.,1.],[-5.4,0.,0.6,0.,0.,0.,1.,1.]]
        }))?,
    )?;
    fs::write(dir.join("groups.json"), serde_json::to_vec(&json!({"groups":["zone.json","rear.json"]}))?)?;
    // Four stepped rows. A section of three spectators shares one reaction and one pose bit.
    model(dir, "section-seated", osage_kart_crowd::seated(Pose::HandsOnKnees), &[-0.8, 0., 0.8])?;
    model(dir, "section-waving", osage_kart_crowd::standing(Stance::Waving), &[-0.8, 0., 0.8])?;
    let step = Shape::block(Vec3::new(-0.55, -0.4, -9.8), Vec3::new(0.55, 0., 9.8));
    model(dir, "step", &[(Wear::Shoes, step)], &[0.])?;
    let stand = dir.join("stand");
    fs::create_dir_all(stand.join("chunk"))?;
    fs::write(stand.join("chunks.txt"), "chunk\n")?;
    let mut names = Vec::new();
    let mut steps = Vec::new();
    for row in 0..4 {
        let x = -4.5 - 1.1 * row as f32;
        let y = 0.4 * row as f32;
        steps.push(pose(x, y));
        for section in 0..8 {
            let z = (section as f32 - 3.5) * 2.4;
            let name = format!("section-{row}-{section}.json");
            fs::write(
                dir.join(&name),
                serde_json::to_vec(&json!({
                    "model":"section-seated.gltf", "second_model":"section-waving.gltf",
                    "min":[x-1.,y-0.2,z-1.8], "max":[x+1.4,y+2.5,z+1.8], "kart_trigger_m":8.,
                    "poses":[[x,y+0.45,z,0.,0.,0.,1.,1.],[x+0.2,y,z,0.,0.,0.,1.,1.]]
                }))?,
            )?;
            names.push(name);
        }
    }
    fs::write(dir.join("stand-groups.json"), serde_json::to_vec(&json!({"groups":names}))?)?;
    fs::write(
        stand.join("chunk/scene.json"),
        serde_json::to_vec(&json!({
            "at":[0,0,0,0,0,0,1],"models":[{"path":"step.gltf","variants":false,"places":steps}]
        }))?,
    )?;
    fs::rename(dir, out)?;
    println!("seated {calm} triangles, waving {cheer} triangles");
    Ok(())
}
