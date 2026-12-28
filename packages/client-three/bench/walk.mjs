// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// A shared fixture for the numerical comparison and the independent browser worker.
import { AnimationMixer, Matrix4, Vector3 } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { SkinClip } from "@osage/sdk";
import { bindJointPlayer } from "../../../worlds/ville-paris/visit/route/passer-pose.js";

export const intervals = 320;
export const tolerance = { T1: 0.01, T4: 0.002 };

export async function walk(bytes) {
  const { scene, animations } = await new GLTFLoader().parseAsync(bytes, "");
  const clip = animations.find((a) => a.name === "Walk_Loop");
  const meshes = [];
  scene.traverse((node) => { if (node.isSkinnedMesh) meshes.push(node); });
  const rig = meshes[0].skeleton;
  const bones = rig.bones;
  const identity = new Matrix4();
  const rest = rig.boneInverses.map((m) => new Vector3().setFromMatrixPosition(m.clone().invert()));
  const bounds = rest.map(({ x, y, z }) => [x, y, z, x, y, z]);
  let vertices = 0;
  for (const mesh of meshes) {
    if (!mesh.bindMatrix.equals(identity) || !mesh.bindMatrixInverse.equals(identity) ||
        mesh.skeleton.bones.some((b, i) => b !== bones[i] || !mesh.skeleton.boneInverses[i].equals(rig.boneInverses[i]))) {
      throw new Error("expected a common mesh-space binding");
    }
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    vertices += position.count;
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let a = 0; a < 4; ++a) {
        const w = skinWeight.getComponent(i, a);
        if (!w) continue;
        if (w < 0) throw new RangeError("negative weight");
        sum += w;
        const box = bounds[skinIndex.getComponent(i, a)];
        for (let k = 0; k < 3; k++) {
          const v = position.getComponent(i, k);
          box[k] = Math.min(box[k], v);
          box[k + 3] = Math.max(box[k + 3], v);
        }
      }
      if (!(Math.abs(1 - sum) < 1e-6)) throw new Error("unnormalized weights");
    }
  }
  const mixer = new AnimationMixer(scene);
  const action = mixer.clipAction(clip).play();
  action.paused = true;
  function palette() {
    scene.updateMatrixWorld(true);
    rig.update();
    return rig.boneMatrices;
  }
  function exact(phase) {
    action.time = phase * clip.duration;
    mixer.update(0);
    return palette();
  }
  function grid(n) {
    return Array.from({ length: n + 1 }, (_, i) => exact(i / n).slice());
  }

  // This optimistic full-rate control reuses one scratch hierarchy.
  // Each actor owns a separate phase. Read its matrices before advancing another.
  function player(phase) {
    const actor = bindJointPlayer(scene, [clip]);
    if (!actor) throw new Error("incompatible joint animation");
    return (dt) => {
      actor.advance(clip.name, phase, dt, 1);
      return palette();
    };
  }
  return { bones, meshes, vertices, rest, bounds, duration: clip.duration, exact, grid, player };
}

// Independent admissibility check. Form the residual by transforming each
// corner twice, in contrast to applying the difference of the matrices.
export function worstBox(exact, approx, bounds) {
  let worst = 0;
  for (let j = 0; j < bounds.length; j++) {
    const box = bounds[j], k = j * 16;
    for (let c = 0; c < 8; c++) {
      const x = box[c & 1 ? 3 : 0], y = box[c & 2 ? 4 : 1], z = box[c & 4 ? 5 : 2];
      let squared = 0;
      for (let a = k; a < k + 3; ++a) {
        const p = x * exact[a] + y * exact[a + 4] + z * exact[a + 8] + exact[a + 12];
        const q = x * approx[a] + y * approx[a + 4] + z * approx[a + 8] + approx[a + 12];
        squared += (p - q) ** 2;
      }
      worst = Math.max(worst, squared);
    }
  }
  return Math.sqrt(worst);
}

export function smallestUniform(rig, frames, limit) {
  const out = new Float32Array(frames[0].length);
  for (let count = 1; count <= intervals; count++) {
    const clip = SkinClip.uniform(rig.grid(count));
    if (frames.every((frame, i) => {
      clip.sample(i / intervals * count, out);
      return worstBox(frame, out, rig.bounds) <= limit;
    })) return clip;
  }
  throw new Error("uniform reference missed its own source grid");
}
