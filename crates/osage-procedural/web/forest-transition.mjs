// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Gate admission until departing geometry returns its slot. A level
// change passes through the always resident projection. There is no
// extra mesh allocation during a fade and no second worker queue.
export function forestTransition(pool, duration = 240) {
  if (!(Number.isFinite(duration) && duration > 0)) throw new RangeError('Bad fade duration');
  let previous, moving = false;
  function update(target, visible, now, instant = false) {
    if (!Number.isFinite(now)) throw new RangeError('Expected a finite frame timestamp');
    const step = previous === undefined ? 0 : Math.min(.25,Math.max(0,now-previous)/duration);
    previous = now;
    const retained = new Map(), field = new Set(visible);
    moving = false;
    let leaving = false;
    for (const [i,r] of pool.active) {
      if (!field.has(i)) continue;
      const wanted = target.get(i)===r.level;
      const current = r.coverage ?? 0;
      r.coverage = instant ? Number(wanted) :
        wanted ? Math.min(1,current+step) : Math.max(0,current-step);
      if (!wanted && !r.coverage) continue;
      if (!wanted) leaving = true;
      if (!wanted || r.coverage<1) moving = true;
      retained.set(i,r.level);
    }
    pool.reconcile(leaving ? retained : target);
  }
  function clear() {
    previous = undefined;
    moving = false;
    pool.clear();
  }
  return {update, clear, get moving(){return moving;}};
}

// An 8 by 8 ordered mask, repeated in framebuffer coordinates. Each
// threshold is at the centre of its interval. The projection and
// every fragment of the mesh must use exactly the same comparison.
export const coverageGLSL = `
float forestRank(vec2 pixel) {
  vec2 p=floor(pixel);
  float rank=0.;
  for(int k=0;k<3;k++){
    vec2 digit=mod(p,2.);
    rank=4.*rank+2.*abs(digit.x-digit.y)+digit.y;
    p=floor(p*.5);
  }
  return (rank+.5)/64.;
}`;

export function fadeMaterial(material, coverage) {
  material.onBeforeCompile = shader=>{
    shader.uniforms.treeCoverage = coverage;
    shader.fragmentShader = 'uniform float treeCoverage;\n' + coverageGLSL + '\n' +
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
        #include <clipping_planes_fragment>
        if (treeCoverage < 1. && forestRank(gl_FragCoord.xy) >= treeCoverage) discard;
      `);
  };
  material.customProgramCacheKey = ()=>'forest-coverage-1';
}

// Tilt one surface and blend both premultiplied samples across
// the interval. Use a constant value per placement, even on a slope.
export function topWeight(y) {
  const x = Math.max(0,Math.min(1,(y-.60)/.19));
  return x*x*(3-2*x);
}
