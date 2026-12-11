// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {WebGPURenderer, IndirectStorageBufferAttribute} from '/three/build/three.webgpu.js';

// The mapped district contains static, single-material glTF primitives. Keep
// instancing, material groups and custom draw ranges on three.js's direct path.
function prepareIndirect(root) {
  const eligible = new Set(), skip = new Set();
  root.traverse(node => {
    const g = node.geometry;
    if (!g) return;
    if (!node.isMesh || node.isInstancedMesh || node.isSkinnedMesh || node.isBatchedMesh ||
        Array.isArray(node.material) || node.material.wireframe || g.isInstancedBufferGeometry ||
        g.groups.length || g.drawRange.start !== 0 || g.drawRange.count !== Infinity) {
      skip.add(g);
    } else {
      eligible.add(g);
    }
  });
  for (const g of eligible) {
    if (skip.has(g) || g.indirect) continue;
    const vertices = g.index ?? g.getAttribute('position');
    if (!vertices?.count) continue;
    const args = g.index ? [vertices.count, 1, 0, 0, 0] : [vertices.count, 1, 0, 0];
    const command = new IndirectStorageBufferAttribute(new Uint32Array(args), args.length);
    g.setIndirect(command);
    g.addEventListener('dispose', () => command.dispose());
  }
}

export async function webGPUView(canvas, indirect) {
  let device;
  try {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return {reason:'Aucun adaptateur WebGPU.'};
    device = await adapter.requestDevice();
  } catch (error) {
    return {reason:error.message};
  }
  // A canvas can bind only one context type. Keep the original for WebGL2
  // until both device creation and the WebGPU renderer have succeeded.
  const surface = canvas.cloneNode(false);
  const renderer = new WebGPURenderer({canvas:surface, device, antialias:true});
  try {
    await renderer.init();
    if (!renderer.backend.isWebGPUBackend) throw Error('Échec de l’initialisation de WebGPU.');
  } catch (error) {
    try { await renderer.dispose(); } finally { device.destroy(); }
    return {reason:error.message};
  }
  return {renderer, surface, lost:device.lost, prepare:indirect ? prepareIndirect : undefined,
    dispose:() => renderer.dispose().finally(() => device.destroy())};
}
