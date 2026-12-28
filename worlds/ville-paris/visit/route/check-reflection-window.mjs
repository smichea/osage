// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {checkReflectionRounding} from '../../../../crates/osage-hologram/web/check-reflection-rounding.mjs';

async function observe(eye, aim, timed) {
  const {reflectionWindow}=await import('/crates/osage-hologram/web/reflection-window.mjs');
  const {scene, camera, r, motion} = window.passes, gl = r.getContext();
  const water = scene.getObjectsByProperty('isMesh', true).find(m => m.material.userData.seine);
  const state = water.material.userData.seine, original = r.render;
  if (!state.windowed || state.motion !== 'full') throw Error('Missing dry mirror');
  // Isolate the scissor even on an empty view. The receiver oracle checks
  // rejection of the entire pass before this hook.
  state.rejectEmpty = false;
  const w = 640, h = 360;
  const full = new Float32Array(w*h*4), limited = new Float32Array(full.length);
  const sentinel = new Float32Array([8, 0, 8, 1]);
  let target, box, capture, expectFull=false;
  r.render = function() {
    const t = r.getRenderTarget();
    if (!t) return original.apply(this, arguments);
    if (t.width !== w || t.height !== h || (target && target !== t)) throw Error('Unexpected mirror');
    target = t;
    const enabled = gl.isEnabled(gl.SCISSOR_TEST);
    box = enabled ? [...gl.getParameter(gl.SCISSOR_BOX)] : [0,0,w,h];
    if (enabled !== (state.windowed && !expectFull) || box.some((n,i) => n !== t.scissor.getComponent(i)) ||
        gl.getParameter(gl.VIEWPORT).some((n,i) => n !== [0,0,w,h][i])) throw Error('Invalid mirror scissor');
    original.apply(this, arguments);
    if(capture)gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,capture);
  };
  function poison() {
    r.setRenderTarget(target);
    gl.clearBufferfv(gl.COLOR, 0, sentinel);
    r.setRenderTarget(null);
  }
  function cached() {
    const dst = motion.bytes(), count = state.refreshes;
    state.time.value = .117;
    r.render(scene,camera);
    gl.readPixels(0,0,motion.width,motion.height,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    if (state.refreshes !== count) throw Error('Expected cached waves');
    return dst;
  }
  function sample(enabled) {
    state.windowed = enabled;
    state.time.value = 0;
    capture = enabled ? limited : full;
    const pixels = motion.bytes(), count = state.refreshes;
    const {main,mirror} = motion.draw('auto',eye,aim,pixels);
    if (state.refreshes !== count+1 || !mirror || gl.isEnabled(gl.SCISSOR_TEST) ||
        target.scissorTest || target.scissor.toArray().some((n,i) => n !== [0,0,w,h][i]))
      throw Error('Mirror state was not restored');
    return {main,mirror,pixels,later:cached()};
  }
  function delta(a,b) {
    let n=0;
    for(let i=0;i<a.length;i+=4)
      if (a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2] || a[i+3]!==b[i+3]) ++n;
    return n;
  }
  let a,b,consumed,region;
  try {
    a = sample(false);
    poison();
    b = sample(true);
    region = box;
    poison();
    consumed = delta(b.later,cached());
    if (timed) {
      // Neither transition marks the material dirty. Verify the cache guard
      // itself, independently of the preset change that normally forces it.
      const rain=r.properties.get(water.material).uniforms.rainStrength;
      const count=state.refreshes;
      capture=null;
      try {
        expectFull=true;
        rain.value=1;
        r.render(scene,camera);
        rain.value=0;
        state.dirty=true;
        expectFull=false;
        r.render(scene,camera);
        expectFull=true;
        state.motion='ray';
        r.render(scene,camera);
        if(state.refreshes!==count+3)throw Error('Unsafe mirror reuse');
      } finally {
        rain.value=0;
        state.motion='full';
      }
    }
  } finally {
    r.render = original;
    state.rejectEmpty = true;
    state.windowed = true;
    state.time.value = 0;
    state.dirty = true;
  }
  const [x,y,width,height] = region;
  let missed=0, overwritten=0;
  for(let i=0;i<limited.length;++i) {
    const u=(i>>2)%w, v=Math.floor(i/(4*w));
    if(u>=x && u<x+width && v>=y && v<y+height) missed += limited[i]!==full[i];
    else overwritten += limited[i]!==sentinel[i%4];
  }
  // For this upright lens the horizon is horizontal. Project the world
  // horizontal ray, expand by the same dry distortion and filter radius.
  const m=camera.matrixWorld.elements, p=camera.projectionMatrix.elements;
  if(Math.abs(m[1])>1e-8 || m[5]<=0 || p[9])throw Error('Expected upright camera');
  const slope=.625*Math.SQRT2, du=.085*slope, dv=.2*slope*(1+Math.hypot(m[4],m[6]));
  const horizon=Math.min(h,Math.ceil(h*(.5+.5*p[5]*m[9]/m[5]+dv))+2);
  const times=[[],[],[]], pixel = new Float32Array(4), micros=[];
  if (timed) {
    const draw=reflectionWindow(water), area=()=>target.scissor.z*target.scissor.w;
    for(let i=0;i<12;i++){
      const start=performance.now();
      let sum=0;
      for(let j=0;j<128;++j)sum+=draw(camera,target,du,dv,area);
      if(i>=2)micros.push(1000*(performance.now()-start)/128);
      if(sum!==128*width*height)throw Error('Different CPU bounds');
    }
  }
  // Cycle all six orders for full, finite and an ideal precomputed horizon.
  // Include selection, submission and a read fence in the real water hook.
  if(timed) {
    if(y+height>horizon)throw Error('Horizon does not contain the tested footprint');
    try {
      for(let i=0;i<19;++i) for(let j=0;j<3;++j) {
        const path=(i+(i%2?2*j:j))%3;
        state.windowed=path===1;
        state.dirty=true;
        const start=performance.now();
        if(path===2) {
          target.scissor.set(0,0,w,horizon);
          target.scissorTest=true;
        }
        water.material.onBeforeRender(r,scene,camera);
        if(path===2) {
          target.scissor.set(0,0,w,h);
          target.scissorTest=false;
        }
        r.setRenderTarget(target);
        gl.readPixels(320,48,1,1,gl.RGBA,gl.FLOAT,pixel);
        r.setRenderTarget(null);
        if(i)times[path].push(performance.now()-start);
      }
    } finally {
      target.scissor.set(0,0,w,h);
      target.scissorTest=false;
      state.windowed=true;
      state.dirty=true;
    }
  }
  if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid mirror read');
  return {box:region,horizon,micros,area:width*height/(w*h),missed,overwritten,consumed,times,
    changed:delta(a.pixels,b.pixels),cached:delta(a.later,b.later),waves:delta(a.pixels,a.later),
    main:[a.main,b.main],mirror:[a.mirror,b.mirror],hash:await motion.hash(b.pixels)};
}

export async function measureWindow(tab,run,poses) {
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  if(run.height===720){
    run.rounding=await tab.evaluate('('+checkReflectionRounding+')()');
    console.log('Reflection rounding',run.rounding);
    assert.equal(run.rounding.current.covered,run.rounding.control.covered);
    assert.equal(run.rounding.current.missed,0);
  }
  for (const [label,eye,aim] of [poses[0],poses[2],
    ['shore',[137,-3.18,-144],[147,-.37,-152]],
    ['joint',[144.7,-2.36,-149.25],[146.89,-2.46,-148.13]],
    ['reach',[-59.25,.514,-91.03],[507,99,-286]]]) {
    const row=await tab.evaluate('('+observe+')(...'+JSON.stringify([eye,aim,label==='reach'])+')');
    run.views.push({label,eye,aim,...row});
    console.log(run.mode,label,row.box,row.changed,row.cached,row.missed,row.overwritten,row.consumed,row.waves);
    assert.deepEqual(row.main[0],row.main[1]);
    assert.deepEqual(row.mirror[0],row.mirror[1]);
    assert.equal(row.changed+row.cached+row.missed+row.overwritten,0);
    if(label==='reach') {
      assert(row.area<.75 && row.consumed>0 && row.waves>0);
      console.log(run.mode,'full, finite, horizon (ms)',row.times.map(t=>{
        const sorted=t.toSorted((a,b)=>a-b);
        return (sorted[8]+sorted[9])/2;
      }));
    }
  }
}
