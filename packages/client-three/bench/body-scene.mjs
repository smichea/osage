// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Inspect the same primitives either as separate Three.js skinned meshes
// or as one shared instance batch per primitive.
import * as T from "three";
import { MeshoptSimplifier } from "three/addons/libs/meshopt_simplifier.module.js";
import { SkinClip } from "@osage/sdk";
import { SkinInstances } from "../src/skin-instances.ts";
import { SkinImpostors } from "../src/skin-impostors.ts";
import { walk } from "./walk.mjs";

export async function bodies(canvas, preserveDrawingBuffer = false) {
  const renderer = new T.WebGLRenderer({ canvas, preserveDrawingBuffer, alpha: true });
  const gl = renderer.getContext();
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const adapter = ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
  if (!adapter?.includes("SwiftShader")) throw new Error("expected software rendering, got " + adapter);
  renderer.debug.onShaderError = (g, program, vs, fs) => {
    throw new Error([g.getProgramInfoLog(program), g.getShaderInfoLog(vs), g.getShaderInfoLog(fs)].join(" "));
  };
  const rig = await walk(await (await fetch("/walk.glb")).arrayBuffer());
  const clip = SkinClip.decode(new Uint8Array(await (await fetch("/walk.clip")).arrayBuffer()), rig.bones.length);
  const scene = new T.Scene();
  scene.add(new T.HemisphereLight(0xfff8ef, 0x9186ad, 1.8));
  const sun = new T.DirectionalLight(0xffefd4, 3.2);
  sun.position.set(3, 5, 2);
  scene.add(sun);
  const camera = new T.OrthographicCamera(-32, 32, 18, -18, 0.1, 200);
  camera.position.set(0, 0, 80);
  const limits = { maxTextureSize: renderer.capabilities.maxTextureSize, maxBytes: 32 * 1024 * 1024 };
  return { renderer, adapter, rig, clip, scene, camera, sun, limits };
}

export async function simplify(meshes, triangles = 1024) {
  await MeshoptSimplifier.ready;
  return meshes.map((mesh, i) => {
    const source = mesh.geometry;
    const target = new T.BufferGeometry();
    const [indices] = MeshoptSimplifier.simplify(
      Uint32Array.from(source.index.array), source.attributes.position.array, 3,
      (i === 0 ? triangles : triangles / 2) * 3, 1, ["Permissive", "Prune"],
    );
    const [map, size] = MeshoptSimplifier.compactMesh(indices);
    for (const [name, a] of Object.entries(source.attributes)) {
      const out = new a.array.constructor(size * a.itemSize);
      for (let v = 0; v < map.length; ++v) {
        if (map[v] >= size) continue;
        const start = v * a.itemSize;
        out.set(a.array.subarray(start, start + a.itemSize), map[v] * a.itemSize);
      }
      target.setAttribute(name, new T.BufferAttribute(out, a.itemSize, a.normalized));
    }
    target.setIndex(new T.BufferAttribute(indices, 1));
    const copy = mesh.clone(false);
    copy.geometry = target;
    return copy;
  });
}

// Share the skeleton across an actor's two primitives. Use the same
// compact matrix sampler, then the native Three.js bone texture path.
function individual(meshes, clip) {
  const binding = meshes[0].skeleton;
  const rig = new T.Skeleton(binding.bones, binding.boneInverses);
  let current = 0;
  rig.update = () => {
    clip.sample(current, rig.boneMatrices);
    if (rig.boneTexture) rig.boneTexture.needsUpdate = true;
  };
  const parts = meshes.map((m) => {
    const mesh = new T.SkinnedMesh(m.geometry, m.material);
    mesh.bindMode = T.DetachedBindMode;
    mesh.bind(rig, new T.Matrix4());
    mesh.matrixAutoUpdate = false;
    mesh.frustumCulled = false;
    mesh.boundingSphere = new T.Sphere(new T.Vector3(0, 1, 0), 2);
    return mesh;
  });
  return {
    parts,
    set(transform, tick) {
      current = tick;
      for (const part of parts) {
        part.matrix.copy(transform);
        part.matrixWorldNeedsUpdate = true;
      }
    },
    dispose() { rig.dispose(); },
  };
}

export function distant(view, capacity, frames = 64, headings = [1], tile = 128) {
  const lights = view.scene.children.filter((l) => l.isHemisphereLight || l.isDirectionalLight);
  const sheet = new SkinImpostors(view.renderer, view.rig.meshes, view.clip, capacity, {
    frames, headings, tile, lights: lights.map((l) => l.clone()), maxBytes: 32 * 1024 * 1024,
  });
  view.scene.add(sheet.mesh);
  return sheet;
}

export function crowd(view, meshes, mode, capacity, shadows = false) {
  const { clip, scene, limits } = view;
  const batches = [], people = [];
  if (mode === "batch") {
    for (const m of meshes) batches.push(new SkinInstances(m, clip, capacity, limits));
  } else {
    for (let i = 0; i < capacity; ++i) people.push(individual(meshes, clip));
  }
  const parts = [...batches.map((b) => b.mesh), ...people.flatMap((p) => p.parts)];
  for (const part of parts) {
    part.castShadow = shadows;
    part.receiveShadow = shadows;
    scene.add(part);
  }
  return {
    parts, textureBytes: batches.reduce((sum, b) => sum + b.textureBytes, 0),
    set(i, matrix, phase) {
      const tick = phase * clip.lastTick;
      if (people.length) people[i].set(matrix, tick);
      for (const b of batches) b.set(i, matrix, tick);
    },
    commit() { for (const b of batches) b.commit(capacity); },
    dispose() {
      for (const part of parts) part.removeFromParent();
      for (const b of batches) b.dispose();
      for (const p of people) p.dispose();
    },
  };
}
