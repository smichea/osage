// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Replay completed observations, independently of wall time or GPU speed.
// Keep the comparison with the crowd client outside the WebGL module.
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {motionBudget} from '../crates/osage-hologram/web/motion-resolution.mjs';

// Use the original TypeScript controller. Resolve its local ESM imports
// as TypeScript only while loading the client source tree.
const dir=new URL('../packages/client-three/src/',import.meta.url);
const loader=registerHooks({
  resolve(specifier,context,next){
    if(context.parentURL?.startsWith(dir.href) && specifier.startsWith('./') && specifier.endsWith('.js'))
      return next(specifier.slice(0,-3)+'.ts',context);
    return next(specifier,context);
  },
});
const {CrowdBudget}=await import(new URL('skin-crowd.ts',dir)).finally(()=>loader.deregister());

const target=1000/60,counts={meshes:0,full:0,pinned:0,impostors:0};
const controls=()=>({fixed:{scale:.65,observe(){}},
  crowd:new CrowdBudget(target,0,[1,.65,.5]),moving:motionBudget(target)});

function compare(control,frames,cost){
  const transitions=[],times=[];
  let reduced=0;
  for(let i=1;i<=frames;i++){
    const scale=control.scale,ms=cost(scale,i);
    if(scale<1)reduced++;
    times.push(ms);
    control.observe(ms,counts);
    if(control.scale!==scale)transitions.push([i,control.scale]);
  }
  times.sort((a,b)=>a-b);
  return {transitions,reduced,over:times.filter(v=>v>target).length,
    p95:+times[Math.ceil(frames*.95)-1].toFixed(4),last:control.scale};
}

for(const [name,n,cost] of [
  ['pixels',120,s=>2+35*s*s+(s<1 ? .8 : 0)],
  ['fixed',75,s=>18+s*s+(s<1 ? 1 : 0)],
  ['constant',360,()=>19],
  ['fast',120,s=>2+4*s*s+(s<1 ? .8 : 0)],
  ['spikes',120,(_,i)=>i%12===0?50:5],
  ['steepFloor',360,s=>s===1?32:s===.65?19:7],
  ['steepMiddle',360,s=>s===1?19:s===.65?5:3],
  ['burstPair',360+4*324,(s,i)=>{
    const phase=(i-1)%81;
    return 2+(phase<3 || (phase>=18 && phase<26)?23:7)*s*s;
  }],
]){
  const report={};
  for(const [key,control] of Object.entries(controls())){
    const result=report[key]=compare(control,n,cost);
    if(name==='pixels')result.recovery=compare(control,120,s=>2+4*s*s+(s<1 ? .8 : 0));
  }
  console.log(name,JSON.stringify(report));
  const {moving,crowd,fixed}=report;
  if(name==='pixels'){
    assert(moving.over<crowd.over && moving.over<fixed.over && moving.last===.5);
    assert(moving.p95<Math.min(crowd.p95,fixed.p95));
    assert.equal(moving.recovery.last,1);
    assert.equal(crowd.recovery.last,1);
    assert(moving.recovery.reduced<crowd.recovery.reduced);
  }else if(name==='burstPair'){
    // Include four repeats of the joint period of the D-1188 controller
    // and the load after 360 observations. A short run can hide a drift.
    assert(moving.over<=21+4*15);
    assert(moving.reduced<=1105);
  }else if(name==='steepFloor' || name==='steepMiddle'){
    // Both costs are low enough to predict a safe rise by area alone.
    // Rendering at the larger grid actually exceeds the deadline.
    assert.equal(moving.last,name==='steepFloor'?.5:.65);
    assert(moving.over<=n*.05 && moving.p95<=target);
    assert(moving.transitions.length<=10);
  }else if(name==='fixed' || name==='constant'){
    assert.equal(moving.last,1);
    assert(moving.reduced<crowd.reduced);
    if(name==='constant')assert(moving.reduced<50);
  }else assert.equal(moving.reduced,0);
}
