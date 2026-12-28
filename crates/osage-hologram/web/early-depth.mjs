// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';

function eligible(mesh, renderer) {
  const m = mesh.material, g = mesh.geometry;
  return renderer.sortObjects && !renderer.capabilities.reversedDepthBuffer &&
    !renderer.capabilities.logarithmicDepthBuffer && !mesh.renderOrder &&
    !mesh.isSkinnedMesh && !mesh.isInstancedMesh && !mesh.isBatchedMesh &&
    g?.attributes?.position && !g.isInstancedBufferGeometry && !g.morphAttributes.position &&
    m?.isMeshStandardMaterial && m.visible && !m.precision && !m.transparent && !m.transmission &&
    !m.alphaTest && !m.alphaHash && !m.alphaToCoverage && !m.displacementMap &&
    !m.wireframe && !m.polygonOffset && !m.stencilWrite && !m.clippingPlanes?.length &&
    m.depthWrite && m.depthTest && m.depthFunc === T.LessEqualDepth && m.colorWrite &&
    (m.blending === T.NormalBlending || m.blending === T.NoBlending);
}

// For a caller-selected cheap, solid occluder. Its shader must retain the
// standard position, fragment coverage and depth. Update after material or
// geometry changes, before rendering either camera.
export function earlyDepth(source, renderer) {
  if (!source?.isMesh || !renderer?.isWebGLRenderer) return;
  const depth = new T.MeshBasicMaterial({
    colorWrite: false, polygonOffset: true, polygonOffsetUnits: 2,
    fog: false, toneMapped: false,
  });
  const proxy = new T.Mesh(source.geometry, depth);
  proxy.name = 'Early depth';
  proxy.visible = false;
  proxy.raycast = () => {};
  // Recursive copies retain the child slot. Only the original controller
  // can validate coverage, switch visibility and release this material.
  proxy.clone = () => new T.Object3D();
  // After the background (-1), before ordinary solids (0). Bias away
  // from the eye so the original colour draws still resolve depth ties.
  proxy.renderOrder = -.5;
  source.add(proxy);
  return {
    update(active) {
      proxy.visible = Boolean(active && eligible(source, renderer));
      if (!proxy.visible) return;
      proxy.geometry = source.geometry;
      // Manual world matrix updates can skip children. Leave normal
      // traversal enabled and keep each mesh's matrix independent.
      proxy.matrixWorld.copy(source.matrixWorld);
      proxy.layers.mask = source.layers.mask;
      proxy.frustumCulled = source.frustumCulled;
      if (depth.side !== source.material.side) {
        depth.side = source.material.side;
        depth.needsUpdate = true;
      }
    },
    dispose() {
      proxy.removeFromParent();
      depth.dispose();
    },
  };
}
