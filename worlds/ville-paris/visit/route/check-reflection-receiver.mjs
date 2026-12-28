// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

async function setupReceiver(poses) {
  const T=await import('three');
  const {reflectionWindow}=await import('/crates/osage-hologram/web/reflection-window.mjs');
  const {r,camera,scene,motion}=window.passes, gl=r.getContext();
  const water=scene.getObjectsByProperty('isMesh',true).find(m=>m.material.userData.seine);
  const state=water.material.userData.seine;
  if(!state.windowed || !state.rejectEmpty || !water.frustumCulled)throw Error('Missing receiver test');
  const frames=poses.map(({eye,aim})=>{
    const c=camera.clone();
    c.position.fromArray(eye);
    c.quaternion.fromArray(aim);
    c.updateMatrixWorld();
    const matrix=new T.Matrix4().multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    return {c,frustum:new T.Frustum().setFromProjectionMatrix(matrix)};
  });
  const test=reflectionWindow(water), target=new T.WebGLRenderTarget(640,360);
  const nonempty=()=>!target.scissorTest || target.scissor.z>0;
  const scan=({c})=>test(c,target,.076,.25,nonempty);
  const hit=({frustum})=>test.intersectsFrustum(frustum);
  const box=water.geometry.boundingBox.clone().applyMatrix4(water.matrixWorld);
  const sphere=frames.map(({frustum})=>frustum.intersectsObject(water));
  const boxes=frames.map(({frustum})=>frustum.intersectsBox(box));
  const expected=frames.map(scan);
  const micros=[[],[]], count=expected.filter(Boolean).length;
  for(let i=0;i<14;++i)for(const path of [i%2,1-i%2]){
    const select=path?hit:scan;
    let visible=0;
    const start=performance.now();
    for(let j=0;j<8;++j)for(const frame of frames)visible+=select(frame);
    if(i>=2)micros[path].push(1000*(performance.now()-start)/(8*frames.length));
    if(visible!==count*8)throw Error('Bounds disagreement');
  }
  target.dispose();

  const pixels=[motion.bytes(),motion.bytes()];
  passes.receiver=async (i,reverse)=>{
    const {eye,aim}=poses[i], draws=[];
    try {
      for(const path of reverse?[1,0]:[0,1]){
        state.rejectEmpty=!!path;
        const before=state.refreshes, at=state.sampledAt, blend=state.sampledBlend;
        const row=draws[path]=motion.draw('auto',eye,aim,pixels[path]);
        const shouldDraw=!path || expected[i];
        if(!row.main || !!row.mirror!==shouldDraw || state.refreshes-before!==Number(shouldDraw) ||
            (!shouldDraw && (!state.dirty || at!==state.sampledAt || blend!==state.sampledBlend)) ||
            r.getRenderTarget() || gl.isEnabled(gl.SCISSOR_TEST))throw Error('Unexpected draw at '+i);
      }
    } finally {state.rejectEmpty=true;}
    for(let j=0;j<pixels[0].length;++j)if(pixels[0][j]!==pixels[1][j])
      throw Error('Different display byte '+j+' at station '+i);
    return {i,visible:expected[i],draws,hash:await motion.hash(pixels[1])};
  };

  // Isolate the same warmed scene, including the main view, and avoid
  // timing a full-frame copy. Alternate which path draws first.
  passes.timeReceiver=i=>{
    const {eye,aim}=poses[i], times=[[],[]], pixel=new Uint8Array(4);
    motion.draw('auto',eye,aim,pixels[0]);
    try {
      for(let j=0;j<9;++j)for(const path of [j%2,1-j%2]){
        state.rejectEmpty=!!path;
        state.dirty=true;
        const before=state.refreshes, start=performance.now();
        r.render(scene,camera);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        const ms=performance.now()-start;
        if(state.refreshes-before!==Number(!path || expected[i]))throw Error('Wrong timed path');
        if(j)times[path].push(ms);
      }
    } finally {state.rejectEmpty=true;}
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid timed frames');
    return {i,visible:expected[i],times};
  };

  // Same eye and clock on return. A forced refresh in motion.draw would
  // hide a stale cache. Use the renderer directly for the gap and return.
  passes.returnWater=()=>{
    const reach=poses[37];
    motion.draw('auto',reach.eye,reach.aim,pixels[0]);
    const before=state.refreshes, at=state.sampledAt;
    const mat=r.properties.get(water.material);
    const texture=mat.uniforms.seineMap.value;
    const reflection=texture.renderTarget;
    if(!reflection || !expected[37] || expected[0])throw Error('Invalid gap control');
    r.render(scene,frames[0].c);
    if(!state.dirty || state.refreshes!==before || at!==state.sampledAt)throw Error('Gap advanced sample');
    r.setRenderTarget(reflection);
    gl.clearBufferfv(gl.COLOR,0,new Float32Array([8,0,8,1]));
    r.setRenderTarget(null);
    r.render(scene,camera);
    gl.readPixels(0,0,motion.width,motion.height,gl.RGBA,gl.UNSIGNED_BYTE,pixels[1]);
    if(state.dirty || state.refreshes!==before+1 || pixels[0].some((b,j)=>b!==pixels[1][j]))
      throw Error('Stale reflection on return');
    r.render(scene,camera);
    if(state.refreshes!==before+1 || gl.getError()!==gl.NO_ERROR)throw Error('Repeat was not cached');
    return state.refreshes-before;
  };
  passes.returnPresets=()=>{
    const results={};
    for(const name of ['rain','night','night-rain','sunset','sun']){
      passes.bank.preset(name);
      results[name]=[state.motion,passes.returnWater()];
    }
    return results;
  };
  return {expected,sphere,boxes,micros,triangles:water.geometry.index.count/3};
}

export async function measureReceiver(tab,run,poses) {
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  run.bounds=await tab.evaluate('('+setupReceiver+')('+JSON.stringify(poses)+')');
  const {expected,sphere,boxes,triangles}=run.bounds;
  const rejected=expected.flatMap((v,i)=>v?[]:[i]);
  assert.deepEqual(rejected,[0,1,2,3,4,5,6,7,8]);
  assert(sphere.every(Boolean) && boxes.every(Boolean));
  run.returnRefreshes=await tab.evaluate('passes.returnWater()');
  console.log(run.height,'empty',rejected,'refresh on return',run.returnRefreshes);
  for(let i=0;i<poses.length;++i){
    const row=await tab.evaluate('passes.receiver('+i+','+Boolean(i%2)+')');
    const [old,next]=row.draws;
    if(row.visible){
      assert.deepEqual(next.main,old.main);
      assert.deepEqual(next.mirror,old.mirror);
    }else{
      assert.equal(old.main.calls-next.main.calls,1);
      assert.equal(old.main.triangles-next.main.triangles,triangles);
      assert.equal(next.mirror,undefined);
    }
    run.views.push(row);
    if(!row.visible || i%10===9 || i===poses.length-1)
      console.log(run.height,i,old.mirror.calls,old.mirror.triangles,next.mirror?.calls??0,old.ms,next.ms);
  }
  run.warm=[];
  for(const i of [0,37]){
    const row=await tab.evaluate('passes.timeReceiver('+i+')');
    run.warm.push(row);
    console.log(run.height,'warm',i,row.times.map(t=>{
      const sorted=t.toSorted((a,b)=>a-b);
      return (sorted[3]+sorted[4])/2;
    }));
  }
  if(run.height===720){
    run.presets=await tab.evaluate('passes.returnPresets()');
    assert.deepEqual(run.presets,{rain:['rain',1],night:['ray',1],'night-rain':['ray',1],
      sunset:['full',1],sun:['full',1]});
  }
}
