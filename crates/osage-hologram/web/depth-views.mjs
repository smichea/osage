// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';

// A perspective capture faces its original eye. Keep that frame fixed
// when the observer turns. Its centre plane is at local z = 0, the
// original eye at (0, 0, distance), and positive z points towards it.
const vertexShader = `
  varying vec2 coord;
  void main() {
    coord = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
  }`;

const fragmentShader = `
  varying vec2 coord;
  uniform sampler2D radiance;
  uniform highp sampler2D distances;
  uniform vec3 eye;
  uniform float range, radius, width;
  uniform mat4 projectionMatrix;

  // Invert the capture's perspective depth. Never filter depth across
  // a silhouette. Background has no surface to correct.
  float heightAt(vec2 uv) {
    float z = texture2D(distances, uv).x;
    float near = range - radius, far = range + radius;
    return z == 1. ? 0. : range - near * far / (far - z * (far - near));
  }
  void main() {
    vec2 p = (coord - .5) * width;
    float h = heightAt(coord);
    vec2 uv = coord;
    #ifdef WARP
      // Move from the plane along today's viewing ray to the captured
      // surface, then project back into the original perspective view.
      vec2 q = p + (eye.xy - p) * (h / eye.z);
      uv = .5 + (q / width) * (range / (range - h));
      h = heightAt(uv);
    #endif
    vec4 c = textureGrad(radiance, uv, dFdx(coord), dFdy(coord));
    if (any(lessThan(uv, vec2(0.))) || any(greaterThan(uv, vec2(1.))) || c.a <= 0.) discard;
    #ifdef COVERAGE
      gl_FragColor = vec4(c.rgb / c.a, c.a);
    #else
      if (c.a < .5) discard;
      gl_FragColor = vec4(c.rgb / c.a, 1.);
    #endif
    #include <colorspace_fragment>
    #ifdef WARP
      // Along the same eye ray view-space distance scales linearly.
      float invZ = gl_FragCoord.w / (1. - h / eye.z);
      gl_FragDepth = .5 * (1. - projectionMatrix[2][2] + projectionMatrix[3][2] * invZ);
    #endif
  }`;

// Upper estimate of capture-plane parallax in nominal screen pixels.
// Unlike a dot product with the current forward vector, it cannot
// trigger a refresh just because the user turns their head.
export function viewDrift(eye, range, radius, width, pixelsPerUnit) {
  if (eye.z <= radius || range <= radius) return Infinity;
  const sideways = range * Math.hypot(eye.x, eye.y);
  const inward = Math.abs(range - eye.z) * width * Math.SQRT1_2;
  return pixelsPerUnit * radius * (sideways + inward) / ((range - radius) * eye.z);
}

// Eye and the camera's positive Z axis are in the capture frame.
// The perspective derivative has norm focal * distance / depth².
// Bound each term by the worst corner over the entire square. This
// covers spacing on the centre plane, not displaced surface error.
export function captureTexelSpan(eye, axis, width, texels, focal) {
  const h = width / 2;
  const depth = eye.dot(axis) - h * (Math.abs(axis.x) + Math.abs(axis.y));
  if (!(depth > 0)) return Infinity;
  const farthest = Math.hypot(Math.abs(eye.x) + h, Math.abs(eye.y) + h, eye.z);
  return width * focal * farthest / (texels * depth * depth);
}

function regularProjection(view) {
  const p = view.projectionMatrix.elements;
  if (!(p[0] > 0 && p[5] > 0 && p[11] === -1) ||
      p[1] || p[3] || p[4] || p[7] || p[12] || p[13] || p[15]) return false;
  // A non-uniformly scaled camera parent can introduce shear.
  const v = view.matrixWorldInverse.elements;
  for (let i = 0; i <= 8; i += 4) for (let j = i; j <= 8; j += 4) {
    const dot = v[i]*v[j] + v[i+1]*v[j+1] + v[i+2]*v[j+2];
    if (!(Math.abs(dot - (i === j ? 1 : 0)) < 1e-6)) return false;
  }
  return true;
}

function surface(warp, coverage) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      radiance: { value: null }, distances: { value: null }, eye: { value: new THREE.Vector3() },
      range: { value: 0 }, radius: { value: 0 }, width: { value: 0 },
    },
    defines: warp ? { WARP: 1 } : {},
    vertexShader, fragmentShader, toneMapped: false,
  });
  setCoverage(material, coverage);
  return material;
}

function setCoverage(material, coverage) {
  if (material.alphaToCoverage === coverage) return;
  material.alphaToCoverage = coverage;
  if (coverage) {
    // Let MSAA approximate fractional leaf coverage, while preserving
    // the opacity of the canvas underneath the covered samples.
    material.defines.COVERAGE = 1;
    material.blending = THREE.CustomBlending;
    material.blendSrc = material.blendDstAlpha = THREE.OneFactor;
    material.blendDst = material.blendSrcAlpha = THREE.ZeroFactor;
  } else {
    delete material.defines.COVERAGE;
    material.blending = THREE.NormalBlending;
  }
  material.needsUpdate = true;
}

function texture(size) {
  const depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  depthTexture.magFilter = depthTexture.minFilter = THREE.NearestFilter;
  return new THREE.WebGLRenderTarget(size, size, {
    colorSpace: THREE.SRGBColorSpace, generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter, depthTexture,
  });
}

function eligible(mesh) {
  const m = mesh.material;
  return mesh.isMesh && mesh.parent && mesh.visible && !mesh.isInstancedMesh && !mesh.isSkinnedMesh &&
    !mesh.isBatchedMesh && !mesh.morphTargetInfluences && !mesh.castShadow && !mesh.receiveShadow &&
    m?.isMaterial && m.visible && !m.transparent && m.depthWrite && m.depthTest &&
    // The single-sample capture needs empty or opaque texels. Fractional
    // source alpha would brighten the colour when the proxy divides by it.
    !m.alphaToCoverage && !m.transmission && !m.displacementMap && !m.wireframe;
}

// Copying a light into the capture scene removes its ancestors.
function visibleInTree(light) {
  for (let node = light; node; node = node.parent) if (!node.visible) return false;
  return true;
}

/**
 * One main camera, static opaque sources, fixed world-space lights and
 * clear air. Owns source visibility until disposed. The caller supplies
 * no more than 16 objects and suspends the pass for mirrors and shadows.
 * Bind the destination before draw(). Other targets use the originals.
 * Camera layer changes are tracked. For edits to the fixed lights or
 * their ancestors call invalidate() first. Leave warp on except for
 * comparisons against the same colour image on a flat surface.
 * With a rigid, square-pixel perspective camera, reuseOnResize lets a
 * sufficiently sampled capture wait for a higher-resolution replacement.
 */
export function depthViews(renderer, sources, lights, {
  minDistance = 0, maxDiameter = 144, maxDrift = 1, warp = true, reuseOnResize = false,
} = {}) {
  if (!Number.isFinite(minDistance) || minDistance < 0 ||
      !Number.isFinite(maxDiameter) || maxDiameter < 1 || maxDiameter > 160 ||
      !Number.isFinite(maxDrift) || maxDrift < 0 || typeof reuseOnResize !== 'boolean' || sources.length > 16 ||
      new Set(sources).size !== sources.length) throw new RangeError('invalid depth view budget');
  const stage = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const plane = new THREE.PlaneGeometry();
  const clip = new THREE.Matrix4(), frustum = new THREE.Frustum(), eye = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const clear = new THREE.Color();
  const copies = lights.map(light => {
    const copy = light.clone(false).clear();
    stage.add(copy);
    return copy;
  });
  const attributes = renderer.getContextAttributes();
  let lost = !attributes;
  const rows = [];
  let closed = false, captures = 0;
  for (const mesh of sources) {
    if (!eligible(mesh)) continue;
    mesh.updateWorldMatrix(true, false);
    const geometry = mesh.geometry;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const sphere = geometry.boundingSphere.clone().applyMatrix4(mesh.matrixWorld);
    if (!(sphere.radius > 0) || !Number.isFinite(sphere.radius)) continue;
    const proxy = new THREE.Mesh(plane, surface(warp, !!attributes?.antialias));
    proxy.name = 'depth-view/' + mesh.name;
    proxy.visible = proxy.matrixAutoUpdate = false;
    proxy.layers.mask = mesh.layers.mask;
    proxy.renderOrder = mesh.renderOrder;
    // Frustum membership is decided against the original sphere.
    proxy.frustumCulled = false;
    mesh.parent.add(proxy);
    const object = new THREE.Mesh(geometry, mesh.material);
    object.layers.mask = mesh.layers.mask;
    object.matrixAutoUpdate = false;
    object.matrix.copy(mesh.matrixWorld);
    rows.push({mesh, object, proxy, sphere, basis: new THREE.Matrix4(), valid: false});
  }

  function lightingChanged(row, mask) {
    if (row.lightMask === mask) return false;
    for (const light of lights) {
      const bits = light.layers.mask;
      if (!!(bits & row.lightMask) !== !!(bits & mask) && visibleInTree(light)) return true;
    }
    // Both masks select exactly the same lights for this image.
    row.lightMask = mask;
    return false;
  }

  function capture(row, distance, size) {
    const {sphere, object, proxy, basis} = row;
    const {center, radius} = sphere;
    row.valid = false;
    // The projected sphere fits inside its tangent cone, padded for filtering.
    const width = 2.08 * radius * distance / Math.sqrt(distance * distance - radius * radius);
    camera.near = distance - radius;
    camera.far = distance + radius;
    camera.fov = 2 * Math.atan(width / (2 * distance)) * THREE.MathUtils.RAD2DEG;
    camera.updateProjectionMatrix();
    camera.position.copy(eye);
    camera.lookAt(center);
    camera.updateMatrixWorld();
    basis.copy(camera.matrixWorld).setPosition(center);
    proxy.matrix.copy(proxy.parent.matrixWorld).invert().multiply(basis).scale(new THREE.Vector3(width, width, 1));
    proxy.matrixWorldNeedsUpdate = true;
    basis.invert();
    if (!row.target) row.target = texture(size);
    else if (size > row.target.width) row.target.setSize(size, size);
    for (const [i, light] of lights.entries()) {
      // Some light subclasses ignore the recursion flag in Three r187.
      // Never retain an attached bulb mesh or count a nested light twice.
      copies[i].copy(light, false).clear();
      copies[i].visible = visibleInTree(light);
      light.getWorldPosition(copies[i].position);
      if (light.target) {
        light.target.getWorldPosition(copies[i].target.position);
        copies[i].target.updateMatrixWorld();
      }
    }
    const alpha = renderer.getClearAlpha(), auto = renderer.autoClear;
    renderer.getClearColor(clear);
    stage.add(object);
    try {
      renderer.setRenderTarget(row.target);
      renderer.setClearColor(0, 0);
      renderer.autoClear = false;
      renderer.clear();
      renderer.render(stage, camera);
    } finally {
      stage.remove(object);
      renderer.setRenderTarget(null);
      renderer.setClearColor(clear, alpha);
      renderer.autoClear = auto;
    }
    const u = proxy.material.uniforms;
    u.radiance.value = row.target.texture;
    u.distances.value = row.target.depthTexture;
    u.range.value = distance;
    u.radius.value = radius;
    u.width.value = width;
    u.eye.value.set(0, 0, distance);
    row.lightMask = camera.layers.mask;
    row.valid = true;
    captures++;
  }

  function restore(row) {
    row.mesh.visible = true;
    row.proxy.visible = false;
  }

  function invalidate() {
    for (const row of rows) {
      row.valid = false;
      restore(row);
    }
  }

  function contextLost() {
    lost = true;
    invalidate();
  }

  function contextRestored() {
    invalidate();
    const current = renderer.getContextAttributes();
    lost = !current;
    if (current) for (const row of rows) setCoverage(row.proxy.material, !!current.antialias);
  }

  function draw(view, height) {
    if (closed) return;
    // If a capture throws, unchecked rows must expose their original mesh.
    rows.forEach(restore);
    if (lost || !view?.isPerspectiveCamera || !Number.isFinite(height) || height <= 0 ||
        renderer.getRenderTarget() || renderer.xr.isPresenting || view.isArrayCamera ||
        renderer.capabilities.logarithmicDepthBuffer || renderer.capabilities.reversedDepthBuffer ||
        renderer.toneMapping !== THREE.NoToneMapping || renderer.shadowMap.enabled) return;
    view.updateWorldMatrix(true, false);
    camera.layers.mask = view.layers.mask;
    eye.setFromMatrixPosition(view.matrixWorld);
    frustum.setFromProjectionMatrix(clip.multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse));
    const scale = height * view.projectionMatrix.elements[5] / 2;
    const v = view.matrixWorldInverse.elements;
    const canWait = reuseOnResize && regularProjection(view);
    let available = true, waiting;
    for (const row of rows) {
      const {mesh, sphere, proxy} = row;
      if (!view.layers.test(mesh.layers) || !frustum.intersectsSphere(sphere)) continue;
      const d = eye.distanceTo(sphere.center), r = sphere.radius;
      if (d <= Math.max(minDistance, 2 * r)) continue;
      const pixelsPerUnit = scale / (d - r), diameter = 2 * r * pixelsPerUnit;
      if (diameter > maxDiameter) continue;
      const size = diameter <= 64 ? 128 : 256;
      const u = proxy.material.uniforms;
      const local = u.eye.value.copy(eye).applyMatrix4(row.basis);
      const stale = !row.valid || lightingChanged(row, view.layers.mask) ||
        viewDrift(local, u.range.value, r, u.width.value, pixelsPerUnit) > maxDrift;
      if (stale || row.target.width < size) {
        if (!stale && canWait && captureTexelSpan(local,
          axis.set(v[2], v[6], v[10]).transformDirection(row.basis),
          u.width.value, row.target.width, scale) <= 1) {
          // A missing or expired view later in the list needs this slot first.
          waiting ??= row;
        } else {
          if (!available) continue;
          capture(row, d, size);
          available = false;
        }
      }
      proxy.visible = true;
      mesh.visible = false;
    }
    if (available && waiting) {
      // Capture resizes the target in place. On failure expose the mesh.
      restore(waiting);
      capture(waiting, eye.distanceTo(waiting.sphere.center), 256);
      waiting.proxy.visible = true;
      waiting.mesh.visible = false;
    }
  }

  function dispose() {
    if (closed) return;
    closed = true;
    renderer.domElement.removeEventListener('webglcontextlost', contextLost);
    renderer.domElement.removeEventListener('webglcontextrestored', contextRestored);
    for (const row of rows) {
      restore(row);
      row.proxy.removeFromParent();
      row.proxy.material.dispose();
      row.target?.dispose();
    }
    plane.dispose();
    rows.length = 0;
  }

  renderer.domElement.addEventListener('webglcontextlost', contextLost);
  renderer.domElement.addEventListener('webglcontextrestored', contextRestored);
  return {draw, invalidate, dispose, get captures() { return captures; }};
}
