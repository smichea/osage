// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

function staticMesh(mesh) {
  return mesh?.isMesh && !mesh.isSkinnedMesh && !mesh.isInstancedMesh && !mesh.isBatchedMesh &&
    !mesh.morphTargetInfluences && mesh.material?.isMeshStandardMaterial &&
    !mesh.material.transparent && !mesh.material.alphaTest && !mesh.material.displacementMap;
}

// Only the copies of the world-space triangles are transferred. Preserve
// indexed order, including missing spans and the mesh's active draw range.
export function staticTriangles(meshes) {
  const ranges = [];
  let count = 0;
  for (const mesh of new Set(meshes)) {
    if (!staticMesh(mesh)) throw new TypeError('Expected an opaque static mesh');
    const {index, attributes: {position}, drawRange} = mesh.geometry;
    const start = drawRange.start;
    const end = Math.min(index?.count ?? position.count, start + drawRange.count);
    if (start < 0 || start >= end || (end-start)%3 || count+end-start > 300000)
      throw new RangeError('Unsupported triangle range');
    count += end-start;
    ranges.push({index, position, start, end, mesh});
  }
  const out = new Float64Array(3*count), point = new THREE.Vector3();
  let at = 0;
  for (const {index, position, start, end, mesh} of ranges) {
    mesh.updateWorldMatrix(true, false);
    const reversed = mesh.matrixWorld.determinant() < 0;
    for (let i = start; i < end; i++) {
      const j = reversed ? i+2-2*((i-start)%3) : i;
      point.fromBufferAttribute(position, index ? index.getX(j) : j)
        .applyMatrix4(mesh.matrixWorld).toArray(out, at);
      at += 3;
    }
  }
  return out;
}

const hemi = 'getHemisphereLightIrradiance( hemisphereLights[ i ], geometryNormal )';
const varying = 'varying vec3 osageSkyUV;\n';
function shaded(source, uniforms) {
  const material = source.clone();
  const key = source.customProgramCacheKey();
  material.customProgramCacheKey = () => key + '-osage-sky-v1';
  material.onBeforeCompile = function(shader, renderer) {
    source.onBeforeCompile.call(this, shader, renderer);
    const vertex = '#include <project_vertex>';
    // A previous hook can already have expanded the lighting chunk.
    const frag = shader.fragmentShader.replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin);
    if (!shader.vertexShader.includes(vertex) || !frag.includes(hemi)) return;
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = varying + `
      uniform vec3 osageSkyU, osageSkyV;
    ` + shader.vertexShader.replace(vertex, `
      #include <project_vertex>
      vec3 skyPoint = vec3((modelMatrix*vec4(transformed,1.)).xz,1.);
      vec3 skyNormal = normalize(transformedNormal * mat3(viewMatrix));
      osageSkyUV = vec3(dot(osageSkyU, skyPoint), dot(osageSkyV, skyPoint), skyNormal.y);
    `);
    shader.fragmentShader = varying + `
      uniform sampler2D osageSkyMap;
      uniform float osageSkyStrength;
      float osageSkyVisibility(){
        vec2 uv = osageSkyUV.xy;
        float up = step(.9, osageSkyUV.z);
        vec2 within = step(vec2(0.), uv) * step(uv, vec2(1.));
        float visibility = texture2D(osageSkyMap, uv).r;
        return mix(1., visibility, up * within.x * within.y * osageSkyStrength);
      }
    ` + frag.replace(hemi, '(' + hemi + ' * osageSkyVisibility())');
  };
  return material;
}

// Layer over the material selected for the present pass. Restore before
// changing selections. Do not retain a mesh that another owner has replaced.
export function skyLayer(meshes, field) {
  const {pixels, columns, rows, u, v} = field;
  const map = new THREE.DataTexture(pixels, columns, rows, THREE.RedFormat);
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const uniforms = {
    osageSkyMap: {value: map}, osageSkyStrength: {value: 1},
    osageSkyU: {value: new THREE.Vector3(...u)}, osageSkyV: {value: new THREE.Vector3(...v)},
  };
  // Three.js sorts opaque draws by material identity. Allocate the
  // alternatives in source order so that coplanar receivers keep the
  // same depth ties, even when enrolled in reverse order.
  const ordered = [...meshes].sort((a,b) => a.material.id - b.material.id);
  const variants = new Map(), active = new Map();
  let disposed = false, previous, elapsed = 0;
  function restore() {
    for (const [mesh, source] of active) {
      if (mesh.material === variants.get(source)) mesh.material = source;
    }
    active.clear();
  }
  return {
    // Call once per frame before all passes. Keep long presentation gaps
    // from turning late worker completion into a sudden lighting change.
    advance(now, reduced) {
      if (disposed || elapsed === 300) return false;
      const delta = Math.min(50, Math.max(0, now - (previous ?? now)));
      previous = now;
      elapsed = reduced ? 300 : Math.min(300, elapsed + delta);
      uniforms.osageSkyStrength.value = elapsed / 300;
      return elapsed === 300;
    },
    apply() {
      if (disposed) return;
      for (const mesh of ordered) {
        if (active.has(mesh) || !staticMesh(mesh)) continue;
        const source = mesh.material;
        if (!variants.has(source)) variants.set(source, shaded(source, uniforms));
        active.set(mesh, source);
        mesh.material = variants.get(source);
      }
    },
    restore,
    dispose() {
      if (disposed) return;
      disposed = true;
      restore();
      for (const material of variants.values()) material.dispose();
      variants.clear();
      map.dispose();
    },
  };
}

export function prepareSky({receivers, blockers, surfaces = receivers, axis, columns, rows, samples, supports}, signal) {
  if (signal.aborted || !receivers.length || !blockers.length || !THREE.ShaderChunk.lights_fragment_begin.includes(hemi))
    return Promise.resolve(null);
  return new Promise(resolve => {
    let worker, settled = false;
    function finish(layer) {
      if (settled) return;
      settled = true;
      worker?.terminate();
      signal.removeEventListener('abort', abort);
      resolve(layer);
    }
    function abort() { finish(null); }
    try {
      worker = new Worker(new URL('./sky-worker.mjs', import.meta.url), {type: 'module'});
      signal.addEventListener('abort', abort, {once: true});
      worker.onmessage = ({data}) => {
        if (settled) return;
        if (signal.aborted || !data) return abort();
        const layer = skyLayer(surfaces, data);
        signal.addEventListener('abort', () => layer.dispose(), {once: true});
        finish(layer);
      };
      worker.onerror = worker.onmessageerror = abort;
      const floor = staticTriangles(receivers), solid = staticTriangles(blockers);
      const data = {receivers: floor, blockers: solid, axis, columns, rows, samples};
      // Clone only the footprint views, never transfer their owner's buffers.
      if (supports !== undefined) {
        if (!Array.isArray(supports) || supports.length > 4096) throw new RangeError('Invalid supports');
        data.supports = supports.map(loop => {
          if (!(loop instanceof Float64Array) || loop.length > 258) throw new RangeError('Invalid prism');
          return new Float64Array(loop);
        });
      }
      worker.postMessage(data, [floor.buffer, solid.buffer]);
    } catch { abort(); }
  });
}
