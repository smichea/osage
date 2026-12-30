// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Gate admission until departing geometry returns its slot. A level
// change passes through the always resident projection. There is no
// extra mesh allocation during a fade and no second worker queue.
export function forestTransition(pool, duration = 240, steps = 4) {
  if (!(Number.isFinite(duration) && duration > 0)) throw new RangeError('Bad fade duration');
  if (!Number.isInteger(steps) || steps<1 || steps>64) throw new RangeError('Bad coverage steps');
  let previous, moving = false;
  function update(target, visible, now, instant = false) {
    if (!Number.isFinite(now)) throw new RangeError('Expected a finite frame timestamp');
    const step = previous === undefined ? 0 : Math.min(1/steps,Math.max(0,now-previous)/duration);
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
  #ifdef STRATIFIED
    // Translate each tile independently. A bijection within the
    // tile preserves the exact number of ranks at each step.
    vec2 tile=floor(p/8.);
    vec2 shift=mod(vec2(3.*tile.x+tile.y*tile.y,4.*tile.y+tile.x*tile.x),8.);
    p=mod(p+shift,8.);
  #endif
  float rank=0.;
  for(int k=0;k<3;k++){
    vec2 digit=mod(p,2.);
    rank=4.*rank+2.*abs(digit.x-digit.y)+digit.y;
    p=floor(p*.5);
  }
  return (rank+.5)/64.;
}`;

export function fadeMaterial(material, coverage, stratified=false) {
  if (stratified) material.defines = {...material.defines,STRATIFIED:1};
  material.onBeforeCompile = shader=>{
    shader.uniforms.treeCoverage = coverage;
    shader.fragmentShader = 'uniform float treeCoverage;\n' + coverageGLSL + '\n' +
      shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
        #include <clipping_planes_fragment>
        if (treeCoverage < 1. && forestRank(gl_FragCoord.xy) >= treeCoverage) discard;
      `);
  };
  material.customProgramCacheKey = ()=>stratified ? 'forest-coverage-2' : 'forest-coverage-1';
}

// Tilt one surface and blend both premultiplied samples across
// the interval. Use a constant value per placement, even on a slope.
export function topWeight(y) {
  const x = Math.max(0,Math.min(1,(y-.60)/.19));
  return x*x*(3-2*x);
}
