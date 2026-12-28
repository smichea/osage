// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions


import {
  AmbientLight, Box3, Color, DepthTexture, DirectionalLight, DynamicDrawUsage, HemisphereLight,
  InstancedBufferAttribute, InstancedMesh, LinearFilter, Matrix4, MeshBasicMaterial, MeshStandardMaterial, NoColorSpace,
  OrthographicCamera, PlaneGeometry, Scene, SRGBColorSpace, Vector3, Vector4, WebGLRenderTarget,
  type SkinnedMesh, type WebGLRenderer,
} from "three";
import type { SkinClip } from "@osage/sdk";
import { installWindow } from "./skin-window.js";
import { captureSurface, shadeSurface } from "./skin-lighting.js";
import { SkinInstances } from "./skin-instances.js";

/** Camera looks down -Z. Headings are angles around +Y, in radians. */
export interface SkinSheet {
  headings: readonly number[];
  frames: number;
  /** Side of one square in texels, including a one-texel guard. */
  tile: number;
  /** Capture budget for pose textures, colour and depth, excluding driver overhead. */
  maxBytes: number;
  /** Sample front surface depth. Requires standard, forward WebGL depth. */
  surfaceDepth?: boolean;
  /** Trim transparent borders during drawing using per-pose vertex bounds. */
  trim?: boolean;
  /** Correct sampling after subpixel rounding. Defaults to the trim setting. */
  alignPixels?: boolean;
  /** Store base colour, normal, roughness and metalness for live scene lighting. */
  relight?: boolean;
  /** Unparented capture lights without shadows. Supply an empty list for relighting. */
  lights: readonly (AmbientLight | HemisphereLight | DirectionalLight)[];
}

function capture(renderer: WebGLRenderer, parts: readonly SkinnedMesh[], clip: SkinClip, sheet: SkinSheet) {
  const { tile, frames, headings, lights, maxBytes } = sheet;
  const count = frames * headings.length;
  const columns = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / columns);
  const maxTextureSize = renderer.capabilities.maxTextureSize;
  const width = columns * tile, height = rows * tile;
  // Four bytes each for base colour, depth and the optional surface.
  const targetBytes = width * height * (sheet.relight ? 12 : 8);
  if (sheet.relight && lights.length) throw new RangeError("relighting uses scene lights only");
  if (!parts.length || !Number.isSafeInteger(frames) || frames < 1 || !headings.length ||
      !headings.every(Number.isFinite) || !Number.isSafeInteger(tile) || tile < 4 ||
      !Number.isSafeInteger(maxBytes) || width > maxTextureSize || targetBytes > maxBytes) {
    throw new RangeError("invalid skin sheet or capture budget");
  }
  if (renderer.getRenderTarget() || renderer.xr.isPresenting) throw new Error("capture outside a render pass");
  if (sheet.surfaceDepth && (renderer.capabilities.logarithmicDepthBuffer || renderer.capabilities.reversedDepthBuffer)) {
    throw new Error("skin sheet requires standard forward depth");
  }
  const scene = new Scene();
  for (const light of lights) {
    if (!(light instanceof AmbientLight || light instanceof DirectionalLight || light instanceof HemisphereLight) ||
        light.parent || light.castShadow || (light instanceof DirectionalLight && light.target.parent)) {
      throw new Error("expected independent lights without shadows");
    }
    const copy = light.clone();
    if (copy instanceof DirectionalLight) scene.add(copy.target);
    scene.add(copy);
  }
  const batches: SkinInstances[] = [];
  const matrix = new Matrix4(), bounds = new Box3(), box = new Box3();
  const previous = renderer.getClearColor(new Color()), alpha = renderer.getClearAlpha();
  let bytes = targetBytes;
  let target: WebGLRenderTarget | undefined;
  try {
    for (const part of parts) {
      const batch = new SkinInstances(part, clip, count, { maxTextureSize, maxBytes: maxBytes - bytes });
      batches.push(batch);
      if (sheet.relight) captureSurface(batch.mesh.material);
      scene.add(batch.mesh);
      bytes += batch.textureBytes;
      for (const heading of headings) {
        box.copy(batch.mesh.geometry.boundingBox!).applyMatrix4(matrix.makeRotationY(heading));
        bounds.union(box);
      }
    }
    // A convex envelope of the retained poses bounds every linear blend.
    const center = bounds.getCenter(new Vector3()), size = bounds.getSize(new Vector3());
    const side = Math.max(size.x, size.y) * tile / (tile - 2);
    if (!Number.isFinite(side) || !Number.isFinite(size.z) || side <= 0) throw new RangeError("empty skin projection");
    const w = columns * side, h = rows * side;
    const eye = size.z / 2 + 1;
    const camera = new OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 0, 2 * eye);
    camera.position.z = eye;
    const windows = sheet.trim ? new Float32Array(count * 4) : undefined;
    for (let i = 0; i < count; ++i) {
      const x = (i % columns + 0.5) * side - w / 2 - center.x;
      const y = (Math.floor(i / columns) + 0.5) * side - h / 2 - center.y;
      matrix.makeRotationY(headings[Math.floor(i / frames)]).setPosition(x, y, -center.z);
      box.makeEmpty();
      for (const batch of batches) {
        batch.set(i, matrix, (i % frames) / frames * clip.lastTick);
        if (windows) batch.expandBounds(i, box);
      }
      if (windows) {
        // A bilinear tap reaches one texel from its centre. Also
        // account for subpixel rounding during rasterization.
        const margin = 1.25 / tile;
        const u = 0.5 - (x + center.x) / side, v = 0.5 - (y + center.y) / side;
        windows[i * 4] = Math.max(0, u + box.min.x / side - margin);
        windows[i * 4 + 1] = Math.max(0, v + box.min.y / side - margin);
        windows[i * 4 + 2] = Math.min(1, u + box.max.x / side + margin);
        windows[i * 4 + 3] = Math.min(1, v + box.max.y / side + margin);
      }
    }
    for (const batch of batches) batch.commit(count);
    target = new WebGLRenderTarget(width, height, {
      count: sheet.relight ? 2 : 1,
      minFilter: LinearFilter, magFilter: LinearFilter, colorSpace: SRGBColorSpace,
    });
    if (sheet.relight) target.textures[1].colorSpace = NoColorSpace;
    if (sheet.surfaceDepth) target.depthTexture = new DepthTexture(width, height);
    renderer.setRenderTarget(target);
    renderer.setClearColor(0, 0);
    renderer.clear();
    renderer.render(scene, camera);
    const depthOffset = sheet.surfaceDepth ? Math.max(Math.abs(bounds.min.z), Math.abs(bounds.max.z)) : 0;
    return { target, targetBytes, bytes, columns, rows, side, center, eye, windows, depthOffset };
  } catch (error) {
    target?.dispose();
    throw error;
  } finally {
    renderer.setRenderTarget(null);
    renderer.setClearColor(previous, alpha);
    for (const batch of batches) batch.dispose();
  }
}

// An orthographic capture texel records signed displacement along
// the plane normal. Move on the current view ray by that displacement,
// so the point stays under the same screen pixel. The ray scale varies
// affinely across the plane since dot(-p, normal) is constant there.
function installDepth(shader: Parameters<MeshBasicMaterial["onBeforeCompile"]>[0], depth: DepthTexture,
  center: number, eye: number) {
  const project = "#include <project_vertex>";
  if (!shader.vertexShader.includes(project)) throw new Error("missing Three.js projection chunk");
  shader.uniforms.osageDepth = { value: depth };
  shader.uniforms.osageRange = { value: [center + eye, -2 * eye] };
  const shared = "varying highp vec4 osageClip;\n";
  shader.vertexShader = shared + shader.vertexShader.replace(project, project + `
    vec3 n = mat3(modelViewMatrix) * instanceMatrix[2].xyz;
    float dz = isOrthographic ? 1.0 / n.z : -mvPosition.z / dot(-mvPosition.xyz, n);
    osageClip = vec4(gl_Position.zw, projectionMatrix[2].zw * dz);
  `);
  shader.fragmentShader = shared + `
    uniform highp sampler2D osageDepth;
    uniform highp vec2 osageRange;
  ` + shader.fragmentShader.replace("#include <alphatest_fragment>", `
    #include <alphatest_fragment>
    // The alpha test uses a bilinear footprint. The nearest depth
    // texel can still lie just outside a covered edge.
    highp float raw = texture2D(osageDepth, vMapUv).r;
    highp float z = raw < 1.0 ? osageRange.x + osageRange.y * raw : 0.0;
    highp vec2 zw = osageClip.xy + osageClip.zw * z;
    if (zw.y <= 0.0 || abs(zw.x) > zw.y) discard;
    gl_FragDepth = 0.5 * (zw.x / zw.y + 1.0);
  `);
}

/**
 * Small actors under frozen or live light. Turn each upright card to face
 * the observer and supply the matching relative heading. Root depth
 * is the default. Surface depth uses the front of the captured pose.
 * Keep the batch transform at identity and the viewpoint outside the
 * actors. Recreate after context loss or a change to the capture.
 */
export class SkinImpostors {
  readonly mesh: InstancedMesh<PlaneGeometry, MeshBasicMaterial | MeshStandardMaterial>;
  readonly captureBytes: number;
  readonly targetBytes: number;
  /** Maximum absolute depth displacement along a card normal, before rounding. */
  readonly depthOffset: number;
  readonly #frames: number;
  readonly #headings: number;
  readonly #columns: number;
  readonly #target: WebGLRenderTarget;
  readonly #cell: InstancedBufferAttribute;
  readonly #windows?: Float32Array;
  readonly #window?: InstancedBufferAttribute;
  readonly #matrix = new Matrix4();
  #next = 0;
  #closed = false;

  constructor(renderer: WebGLRenderer, parts: readonly SkinnedMesh[], clip: SkinClip, capacity: number, sheet: SkinSheet) {
    if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("invalid capacity");
    this.#cell = new InstancedBufferAttribute(new Float32Array(2 * capacity), 2);
    this.#cell.setUsage(DynamicDrawUsage);
    const { target, targetBytes, bytes, columns, rows, side, center, eye, windows, depthOffset } =
      capture(renderer, parts, clip, sheet);
    this.#target = target;
    this.#columns = columns;
    this.#headings = sheet.headings.length;
    this.#frames = sheet.frames;
    this.captureBytes = bytes;
    this.targetBytes = targetBytes;
    this.depthOffset = depthOffset;
    const geometry = new PlaneGeometry(side, side).translate(center.x, center.y, 0);
    geometry.setAttribute("osageCell", this.#cell);
    if (windows) {
      this.#windows = windows;
      this.#window = new InstancedBufferAttribute(new Float32Array(4 * capacity), 4);
      this.#window.setUsage(DynamicDrawUsage);
      geometry.setAttribute("osageWindow", this.#window);
    }
    const viewport = (sheet.alignPixels ?? sheet.trim) ? new Vector4() : undefined;
    const tile = sheet.tile;
    const surface = target.textures[1];
    const params = { map: target.texture, alphaTest: 0.5 };
    const material = surface ? new MeshStandardMaterial(params) : new MeshBasicMaterial(params);
    material.customProgramCacheKey = () => `osage-impostor-v3-${!!target.depthTexture}-${!!windows}-${!!viewport}`;
    material.onBeforeCompile = (shader) => {
      shader.uniforms.osageGrid = { value: [columns, rows] };
      // The target has opaque colour over transparent black. The
      // interpolated colour includes edge coverage. Remove it once.
      const test = "#include <alphatest_fragment>";
      if (!shader.fragmentShader.includes(test)) throw new Error("missing Three.js alpha test");
      shader.fragmentShader = shader.fragmentShader.replace(test,
        test + "\nfloat osageCoverage = diffuseColor.a; diffuseColor.rgb /= osageCoverage; diffuseColor.a = 1.0;");
      if (surface) shadeSurface(shader, surface);
      if (target.depthTexture) installDepth(shader, target.depthTexture, center.z, eye);
      installWindow(shader, side, tile, !!windows, viewport);
    };
    this.mesh = new InstancedMesh(geometry, material, capacity);
    if (viewport) this.mesh.onBeforeRender = (r) => { r.getCurrentViewport(viewport); };
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.raycast = () => {};
    this.mesh.count = 0;
  }

  /** Append a root, relative heading index, elapsed cycles and card yaw in radians. */
  push(x: number, y: number, z: number, heading: number, phase: number, yaw = 0) {
    if (this.#closed || this.#next === this.#cell.count || !Number.isInteger(heading) ||
        heading < 0 || heading >= this.#headings || !Number.isFinite(phase) || !Number.isFinite(yaw) ||
        !Number.isFinite(Math.fround(x)) || !Number.isFinite(Math.fround(y)) || !Number.isFinite(Math.fround(z))) {
      throw new RangeError("invalid skin impostor");
    }
    const frame = Math.round((phase - Math.floor(phase)) * this.#frames) % this.#frames;
    const at = heading * this.#frames + frame;
    this.#cell.setXY(this.#next, at % this.#columns, Math.floor(at / this.#columns));
    if (this.#window && this.#windows) {
      const w = this.#windows, i = at * 4;
      this.#window.setXYZW(this.#next, w[i], w[i + 1], w[i + 2], w[i + 3]);
    }
    this.mesh.setMatrixAt(this.#next++, this.#matrix.makeRotationY(yaw).setPosition(x, y, z));
  }

  /** Publish the new list and begin the next one empty. */
  commit() {
    if (this.#closed) throw new Error("disposed skin sheet");
    this.mesh.count = this.#next;
    this.#next = 0;
    this.#cell.needsUpdate = true;
    if (this.#window) this.#window.needsUpdate = true;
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
    this.#target.dispose();
  }
}
