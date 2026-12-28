// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import {
  Box3, DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, InstancedMesh,
  MeshDepthMaterial, MeshDistanceMaterial, MeshStandardMaterial, RGBAFormat, RGBADepthPacking,
  Sphere, Vector3, type BufferGeometry, type Material, Matrix4, type SkinnedMesh, type WebGLRenderer,
} from "three";
import type { SkinClip } from "@osage/sdk";

/** Per-primitive limits. Use the context's maxTextureSize and a local byte budget. */
export interface SkinTextureLimits {
  maxTextureSize: number;
  maxBytes: number;
}

const identity = new Matrix4();

// Three's instance normal transform requires nonzero orthogonal columns.
// Check the representation that the vertex attribute will actually use.
function validTransform(matrix: Matrix4) {
  const e = matrix.elements;
  if (e[3] || e[7] || e[11] || e[15] !== 1 || !(matrix.determinant() > 0) ||
      !e.every((v) => Number.isFinite(Math.fround(v)))) return false;
  const length = (i: number) => e[i] ** 2 + e[i + 1] ** 2 + e[i + 2] ** 2;
  for (let i = 0; i < 12; i += 4) {
    const n = Math.fround(length(i));
    if (!(n > 0 && Number.isFinite(n))) return false;
    for (let j = 0; j < i; j += 4) {
      const dot = e[i] * e[j] + e[i + 1] * e[j + 1] + e[i + 2] * e[j + 2];
      if (dot * dot > 1e-12 * n * length(j)) return false;
    }
  }
  return true;
}

function bake(geometry: BufferGeometry, clip: SkinClip, { maxTextureSize, maxBytes }: SkinTextureLimits) {
  const { position, normal, tangent, skinIndex, skinWeight } = geometry.attributes;
  const count = position?.count;
  if (!count || position.itemSize !== 3 || normal?.count !== count || normal.itemSize !== 3 ||
      skinIndex?.count !== count || skinIndex.itemSize !== 4 || skinIndex.normalized ||
      skinWeight?.count !== count || skinWeight.itemSize !== 4 ||
      (tangent && (tangent.count !== count || tangent.itemSize !== 4)) ||
      Object.keys(geometry.morphAttributes).length || geometry.hasAttribute("osagePose")) {
    throw new Error("expected fixed positions, normals and four skin influences");
  }
  const stride = tangent ? 3 : 2;
  const texels = count * stride * clip.keyCount;
  const width = Math.ceil(Math.sqrt(texels));
  const height = Math.ceil(texels / width);
  const bytes = width * height * 16;
  if (!Number.isSafeInteger(maxTextureSize) || !Number.isSafeInteger(maxBytes) ||
      width > maxTextureSize || bytes > maxBytes || texels > 0x7fff_ffff || clip.keyCount - 1 > 2 ** 24) {
    throw new RangeError("skin texture exceeds renderer limits");
  }
  const index = geometry.index;
  if (index) {
    for (let i = 0; i < index.count; i++) {
      const v = index.getX(i);
      if (!Number.isInteger(v) || v < 0 || v >= count) throw new RangeError("invalid vertex index");
    }
  }
  for (let v = 0; v < count; ++v) {
    let sum = 0;
    for (let lane = 0; lane < 4; ++lane) {
      const joint = skinIndex.getComponent(v, lane), weight = skinWeight.getComponent(v, lane);
      if (!Number.isInteger(joint) || joint < 0 || joint >= clip.joints || weight < 0) {
        throw new RangeError("invalid skin influence");
      }
      sum += weight;
    }
    if (!(Math.abs(sum - 1) <= 1e-5)) throw new RangeError("unnormalized skin weights");
  }

  const values = new Float32Array(width * height * 4);
  const palette = new Float32Array(clip.joints * 16);
  const bounds = new Box3(), p = new Vector3();
  const inputs = tangent ? [position, normal, tangent] : [position, normal];
  let at = 0;
  for (let key = 0; key < clip.keyCount; ++key) {
    clip.sample(clip.keyTick(key), palette);
    for (let v = 0; v < count; ++v) {
      for (let slot = 0; slot < stride; ++slot) {
        const input = inputs[slot];
        const x = input.getX(v), y = input.getY(v), z = input.getZ(v);
        const w = slot === 0 ? 1 : 0;
        let a = 0, b = 0, c = 0;
        for (let lane = 0; lane < 4; ++lane) {
          const weight = skinWeight.getComponent(v, lane);
          if (!weight) continue;
          const i = skinIndex.getComponent(v, lane) * 16;
          a += weight * (x * palette[i] + y * palette[i + 4] + z * palette[i + 8] + w * palette[i + 12]);
          b += weight * (x * palette[i + 1] + y * palette[i + 5] + z * palette[i + 9] + w * palette[i + 13]);
          c += weight * (x * palette[i + 2] + y * palette[i + 6] + z * palette[i + 10] + w * palette[i + 14]);
        }
        // Normalize only after interpolating directions in the lighting shader.
        values[at] = a;
        values[at + 1] = b;
        values[at + 2] = c;
        if (!Number.isFinite(values[at] + values[at + 1] + values[at + 2])) {
          throw new RangeError("nonfinite skinned vertex");
        }
        if (w) bounds.expandByPoint(p.fromArray(values, at));
        at += 4;
      }
    }
  }
  const texture = new DataTexture(values, width, height, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  return { texture, values, bounds, stride, count, bytes };
}

type Atlas = ReturnType<typeof bake>;

// Keep the standard lighting, instance transforms and shadow passes. Only
// substitute the point and direction calculations for fixed skin weights.
function install(material: Material, atlas: Atlas) {
  const { count, stride, texture } = atlas;
  material.customProgramCacheKey = () => "osage-skin-v1";
  material.onBeforeCompile = (shader) => {
    shader.uniforms.osageAtlas = { value: texture };
    shader.uniforms.osageShape = { value: [count * stride, stride] };
    const replace = (chunk: string, code: string) => {
      const include = "#include <" + chunk + ">";
      if (!shader.vertexShader.includes(include)) throw new Error("missing Three.js shader chunk " + chunk);
      shader.vertexShader = shader.vertexShader.replace(include, code);
    };
    replace("skinning_pars_vertex", `
      uniform highp sampler2D osageAtlas;
      uniform ivec2 osageShape;
      attribute vec3 osagePose;

      vec3 osageRead(int index) {
        int width = textureSize(osageAtlas, 0).x;
        return texelFetch(osageAtlas, ivec2(index % width, index / width), 0).xyz;
      }

      vec3 osageVertex(int slot) {
        int at = gl_VertexID * osageShape.y + slot;
        vec3 a = osageRead(int(osagePose.x) * osageShape.x + at);
        vec3 b = osageRead(int(osagePose.y) * osageShape.x + at);
        return mix(a, b, osagePose.z);
      }
    `);
    replace("skinnormal_vertex", `
      objectNormal = osageVertex(1);
      #ifdef USE_TANGENT
        objectTangent = osageVertex(2);
      #endif
    `);
    replace("skinning_vertex", "transformed = osageVertex(0);");
  };
}

/**
 * One opaque fixed-bound primitive, drawn by a WebGL2 Three.js renderer.
 * Supply an identity-bound mesh and a clip matching its joint order.
 * Use ordinary affine transforms without reflection or shear.
 * Keep simulation, picking and live animation on the original actors.
 */
export class SkinInstances {
  readonly mesh: InstancedMesh<BufferGeometry, MeshStandardMaterial>;
  readonly textureBytes: number;
  readonly #clip: SkinClip;
  readonly #atlas: Atlas;
  readonly #pose: InstancedBufferAttribute;
  readonly #initialized: Uint8Array;
  #prefix = 0;
  #closed = false;

  constructor(source: SkinnedMesh, clip: SkinClip, capacity: number, limits: SkinTextureLimits) {
    if (!Number.isSafeInteger(capacity) || capacity <= 0 || source.skeleton.bones.length !== clip.joints ||
        !source.bindMatrix.equals(identity) || !source.bindMatrixInverse.equals(identity)) {
      throw new RangeError("invalid skin capacity or binding");
    }
    if (!(source.material instanceof MeshStandardMaterial) || source.material.transparent ||
        source.material.displacementMap || ("transmission" in source.material && source.material.transmission !== 0) ||
        source.material.onBeforeCompile !== MeshStandardMaterial.prototype.onBeforeCompile) {
      throw new Error("expected a standard opaque material without displacement or custom shaders");
    }
    const atlas = bake(source.geometry, clip, limits);
    this.#initialized = new Uint8Array(capacity);
    this.#clip = clip;
    this.#atlas = atlas;
    this.textureBytes = atlas.bytes;
    const geometry = source.geometry.clone();
    geometry.deleteAttribute("skinIndex");
    geometry.deleteAttribute("skinWeight");
    geometry.boundingBox = atlas.bounds;
    geometry.boundingSphere = atlas.bounds.getBoundingSphere(new Sphere());
    this.#pose = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    this.#pose.setUsage(DynamicDrawUsage);
    geometry.setAttribute("osagePose", this.#pose);
    const mesh = new InstancedMesh(geometry, source.material.clone(), capacity);
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.customDepthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
    mesh.customDistanceMaterial = new MeshDistanceMaterial();
    for (const material of [mesh.material, mesh.customDepthMaterial, mesh.customDistanceMaterial]) install(material, atlas);
    mesh.raycast = () => {};
    mesh.count = 0;
    this.mesh = mesh;
  }

  /** Request the position/normal atlas upload without publishing a pose. */
  preload(renderer: WebGLRenderer) {
    if (this.#closed) throw new Error("disposed skin instances");
    renderer.initTexture(this.#atlas.texture);
  }

  set(index: number, transform: Matrix4, tick: number) {
    if (this.#closed || !Number.isInteger(index) || index < 0 || index >= this.#pose.count ||
        !validTransform(transform)) {
      throw new RangeError("invalid skin instance");
    }
    this.#clip.writeBlend(tick, this.#pose.array as Float32Array, index * 3);
    this.mesh.setMatrixAt(index, transform);
    this.#initialized[index] = 1;
    while (this.#initialized[this.#prefix]) ++this.#prefix;
  }

  /** Expand a box by one submitted pose in batch space. Scans every
   * vertex in the CPU copy of the atlas. Intended for preparation. */
  expandBounds(index: number, box: Box3) {
    if (this.#closed || !Number.isInteger(index) || !this.#initialized[index]) {
      throw new RangeError("unavailable skin pose");
    }
    const { values, count, stride } = this.#atlas;
    const step = stride * 4, size = count * step;
    const left = this.#pose.getX(index) * size, right = this.#pose.getY(index) * size;
    const t = this.#pose.getZ(index);
    const root = new Matrix4(), point = new Vector3();
    this.mesh.getMatrixAt(index, root);
    for (let offset = 0; offset < size; offset += step) {
      const a = left + offset, b = right + offset;
      point.set(
        (1 - t) * values[a] + t * values[b],
        (1 - t) * values[a + 1] + t * values[b + 1],
        (1 - t) * values[a + 2] + t * values[b + 2],
      );
      box.expandByPoint(point.applyMatrix4(root));
    }
  }

  /** Publish a contiguous initialized prefix. Unchanged slots keep their previous pose. */
  commit(count: number) {
    if (this.#closed || !Number.isInteger(count) || count < 0 || count > this.#prefix) {
      throw new RangeError("invalid skin instance count");
    }
    this.mesh.count = count;
    this.#pose.needsUpdate = true;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.boundingBox = null;
    this.mesh.boundingSphere = null;
  }

  dispose() {
    if (this.#closed) return;
    this.#closed = true;
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
    this.mesh.customDepthMaterial?.dispose();
    this.mesh.customDistanceMaterial?.dispose();
    this.#atlas.texture.dispose();
  }
}
