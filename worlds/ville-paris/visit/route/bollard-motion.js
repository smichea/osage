// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The module is part of the application build. Visits provide only verified geometry and grid samples.
export async function loadBollardKernel(signal) {
  const response = await fetch('/route/bollard-motion.wasm',{signal,redirect:'error'});
  // Older hosts can serve the original bollard bundle without the shared solver.
  if (response.status === 404) return undefined;
  if (!response.ok) throw Error('Moteur de contact de la borne indisponible.');
  return WebAssembly.compile(await response.arrayBuffer());
}

export function createBollardMotion({module, spec, vertices, indices, floor}, road, radius) {
  const api = new WebAssembly.Instance(module,{}).exports;
  for (const [kind, data] of [road.positions, road.indices, vertices, indices].entries()) {
    const pointer = api.motion_buffer(kind,data.length);
    if (!pointer) throw Error('Maillage de mouvement incompatible.');
    const ArrayType = kind%2 === 0 ? Float32Array : Uint32Array;
    new ArrayType(api.memory.buffer,pointer,data.length).set(data);
  }
  if (!api.motion_prepare(...spec.anchor_m,...spec.detached_pivot_m,...spec.detached_rotation_xyzw)) {
    throw Error('Préparation des contacts de la borne impossible.');
  }
  const {cell,columns,rows,origin,heights} = floor;
  if (!Number.isFinite(cell) || cell<=0 || !Number.isSafeInteger(columns) || !Number.isSafeInteger(rows) ||
      columns<=0 || rows<=0 || heights.length!==columns*rows || !origin?.every(Number.isFinite) || origin.length!==2) {
    throw Error('Grille de marche incompatible.');
  }
  // Accept this fast path only over a continuously supported rectangle. Incomplete or stepped
  // footprints retain the ordinary full-scene sweep. The regional walker's grid radius is 0.20 m.
  function supported(ax,az,bx,bz) {
    const c0=Math.floor((Math.min(ax,bx)-.20-origin[0])/cell), c1=Math.floor((Math.max(ax,bx)+.20-origin[0])/cell);
    const r0=Math.floor((Math.min(az,bz)-.20-origin[1])/cell), r1=Math.floor((Math.max(az,bz)+.20-origin[1])/cell);
    if (c0<0 || c1>=columns || r0<0 || r1>=rows) return false;
    let lo=Infinity, hi=-Infinity;
    for(let r=r0; r<=r1; r++) for(let c=c0; c<=c1; c++) {
      const h=heights[r*columns+c]; lo=Math.min(lo,h); hi=Math.max(hi,h);
    }
    return hi-lo<=.4;
  }
  let active=false;
  return {
    select(detached) {
      active=detached!==undefined;
      if (active && !api.motion_detached(Number(detached))) throw Error('Révision de collision inconnue.');
    },
    step(from,dx,dz) {
      if (!active) return;
      const x=Math.fround(from.x+Math.fround(dx)), z=Math.fround(from.z+Math.fround(dz));
      const args=[from.x,from.y,from.z,x,from.y,z,radius];
      if (!api.motion_near(...args) || !supported(from.x,from.z,x,z)) return;
      const result=api.motion_step(...args);
      if (!result) throw Error('Pas de collision de la borne invalide.');
      const [px,py,pz]=new Float32Array(api.memory.buffer,result,3);
      return supported(from.x,from.z,px,pz) ? {x:px,y:py,z:pz} : undefined;
    }
  };
}
