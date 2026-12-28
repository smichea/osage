// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

async function setupSamples(moving=false){
  const {scene,camera,r,motion}=window.passes,gl=r.getContext();
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const water=meshes.find(m=>m.material.userData.seine);
  const state=water.material.userData.seine, filter=state.samples;
  const source=meshes.find(m=>m.userData.name==='visual/Cygnes-tree-0').geometry;
  const trees=new Set(meshes.filter(m=>m.geometry===source && !m.isInstancedMesh));
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(n=>n.castShadow);
  const pixels=[motion.bytes(),motion.bytes()];
  const modes=moving?['exact','fixed','motion']:['full','axes','both'];
  const axes={draw:(s,t,f)=>filter.draw(s,t,f,false)};
  if(!filter || !state.windowed || !sun)throw Error('Missing production pass');
  const options={full:null,axes,both:filter,motion:filter,repeat:filter};
  if(moving){
    // Each method needs its own history for the same sequence of eyes.
    const {sampleFilter}=await import('/crates/osage-hologram/web/sample-filter.mjs');
    options.exact=sampleFilter(source,[...trees]);
    options.fixed=sampleFilter(source,[...trees],'fixed');
    passes.releaseControls=()=>{options.exact.dispose();options.fixed.dispose();};
  }
  const select=mode=>{state.samples=options[mode];};
  function frame(mode,eye,aim,dst,shadow){
    const render=r.render,buffer=r.renderBufferDirect,hook=scene.onBeforeRender;
    const upload=gl.bufferSubData,allocate=gl.bufferData;
    const stats={trees:0,triangles:0,filtered:0,bytes:0,uploads:0};
    let mirror;
    select(mode);
    if(shadow)sun.shadow.needsUpdate=true;
    try{
      r.render=function(){
        const target=r.getRenderTarget();
        if(!target)return render.apply(this,arguments);
        const before=scene.onBeforeRender;
        scene.onBeforeRender=function(){
          const start=performance.now();
          before.apply(this,arguments);
          stats.selectMs=performance.now()-start;
        };
        try{
          const result=render.apply(this,arguments);
          if(r.getRenderTarget()!==target || !gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) ||
              target!==r.properties.get(water.material).uniforms.seineMap.value.renderTarget)
            throw Error('Missing reflection target');
          const [x,y,w,h]=stats.box=target.scissor.toArray();
          const data=new Float32Array(w*h*4);
          gl.readPixels(x,y,w,h,gl.RGBA,gl.FLOAT,data);
          mirror=new Uint32Array(data.buffer);
          return result;
        }finally{scene.onBeforeRender=before;}
      };
      r.renderBufferDirect=function(c,s,g,material,object){
        if(!trees.has(object))return buffer.apply(this,arguments);
        if(!r.getRenderTarget() || material.isMeshDepthMaterial){
          if(g!==source)throw Error('Filtered direct or shadow draw');
          return buffer.apply(this,arguments);
        }
        ++stats.trees;
        if(g!==source){
          if(mode==='full' || g.attributes.position!==source.attributes.position)
            throw Error('Unexpected mesh change');
          ++stats.filtered;
          gl.bufferData=function(target,array){
            if(array===g.index.array){++stats.uploads;stats.bytes+=array.byteLength;}
            return allocate.apply(this,arguments);
          };
          gl.bufferSubData=function(target,offset,array,start,count){
            if(array===g.index.array){++stats.uploads;stats.bytes+=(count??array.length)*array.BYTES_PER_ELEMENT;}
            return upload.apply(this,arguments);
          };
        }
        const start=r.info.render.triangles;
        try{
          const result=buffer.apply(this,arguments);
          stats.triangles+=r.info.render.triangles-start;
          return result;
        }finally{gl.bufferSubData=upload;gl.bufferData=allocate;}
      };
      const row=motion.draw('auto',eye,aim,dst);
      if(!row.main || !!mirror!==!!row.mirror || scene.onBeforeRender!==hook ||
          [...trees].some(tree=>tree.geometry!==source))throw Error('Pass leaked into another view');
      return {row,stats,mirror};
    }finally{
      r.render=render;
      r.renderBufferDirect=buffer;
      gl.bufferSubData=upload;
      gl.bufferData=allocate;
      state.samples=filter;
    }
  }

  passes.sampleView=async(label,eye,aim,preset)=>{
    if(document.querySelector('#visit-condition').value!==preset)passes.bank.preset(preset);
    const draws={},stats={},shadow=label==='return';
    const original=frame('full',eye,aim,pixels[0],shadow);
    draws.full=original.row;
    stats.full=original.stats;
    const tests=moving?(typeof label==='number'?['motion']:modes):['axes','both'];
    for(const mode of shadow?[...tests,'repeat']:tests){
      const {row,stats:info,mirror}=frame(mode,eye,aim,pixels[1],shadow);
      draws[mode]=row;
      stats[mode]=info;
      const byte=pixels[0].findIndex((b,j)=>b!==pixels[1][j]);
      if(byte!==-1)throw Error('Changed display byte '+byte+' in '+mode+' at '+label);
      if(!!original.mirror!==!!mirror || mirror && (info.box.some((v,i)=>v!==stats.full.box[i]) ||
          original.mirror.some((b,i)=>b!==mirror[i])))throw Error('Changed reflection in '+mode+' at '+label);
    }
    if(shadow){
      const count=state.refreshes;
      r.render(scene,camera);
      if(state.refreshes!==count || gl.getError()!==gl.NO_ERROR)throw Error('Expected cached reflection');
    }
    return {label,draws,stats,hash:await motion.hash(pixels[0])};
  };

  // Measure only the mirror draw and one blocking float read. Change the
  // eye every triplet, then compare the same view in all six orderings.
  passes.timeSamples=(label,eye,aim)=>{
    const times=Object.fromEntries(modes.map(m=>[m,[]])),pixel=new Float32Array(4);
    motion.draw('auto',eye,aim,pixels[0]);
    const target=r.properties.get(water.material).uniforms.seineMap.value.renderTarget;
    const origin=camera.position.clone();
    try{
      for(let i=0;i<13;++i){
        camera.position.x=origin.x+.01*(moving?i:i+1);
        camera.updateMatrixWorld();
        for(let j=0;j<3;++j){
          const mode=modes[(i+(i%2?2*j:j))%3];
          select(mode);
          const before=state.refreshes;
          state.dirty=true;
          const start=performance.now();
          water.material.onBeforeRender(r,scene,camera);
          r.setRenderTarget(target);
          gl.readPixels(320,48,1,1,gl.RGBA,gl.FLOAT,pixel);
          r.setRenderTarget(null);
          const ms=performance.now()-start;
          if(state.refreshes!==before+1)throw Error('Missing timed draw');
          if(i)times[mode].push(ms);
        }
      }
    }finally{
      state.samples=filter;
      state.dirty=true;
      camera.position.copy(origin);
      camera.updateMatrixWorld();
      r.setRenderTarget(null);
    }
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid timed frame');
    return {label,times};
  };
  return {vertices:source.attributes.position.count,triangles:source.index.count/3};
}

export async function measureSamples(tab,run,stations,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  run.source=await tab.evaluate('('+setupSamples+')()');
  assert.equal(run.source.triangles,20143);
  const call=(name,args)=>tab.evaluate('passes.'+name+'(...'+JSON.stringify(args)+')');
  const views=stations.map(({eye,aim},i)=>[i,eye,aim,'sun']);
  for(const [label,eye,aim,preset] of [...views,...poses]){
    const result=await call('sampleView',[label,eye,aim,preset]);
    const {draws,stats}=result;
    for(const [mode,row] of Object.entries(draws)){
      const info=stats[mode];
      assert.deepEqual(row.main,draws.full.main);
      assert.equal(info.trees,stats.full.trees);
      assert(stats.both.triangles<=stats.axes.triangles && stats.axes.triangles<=stats.full.triangles);
      if(row.mirror){
        assert(row.mirror.calls<=draws.full.mirror.calls);
        assert.equal(draws.full.mirror.triangles-row.mirror.triangles,stats.full.triangles-info.triangles);
      }
      if(label==='return'){
        assert(draws.full.shadow?.calls);
        assert.deepEqual(row.shadow,draws.full.shadow);
      }
    }
    if(label==='return'){
      assert.equal(stats.full.trees,14);
      assert(stats.both.triangles<=.4*stats.full.triangles);
      assert(stats.both.triangles<=.9*stats.axes.triangles);
      assert.equal(stats.repeat.filtered,14);
      assert.equal(stats.repeat.bytes,0);
      assert(stats.both.bytes>0);
    }
    run.views.push(result);
    if(typeof label==='string' || label%10===0)
      console.log(run.height,label,stats.full.triangles,stats.axes.triangles,stats.both.triangles,stats.both.bytes);
  }
  await tab.evaluate("passes.bank.preset('sun')");
  run.warm=[];
  for(const [label,eye,aim] of [poses[0],poses[1],views.at(-1)]){
    const row=await call('timeSamples',[label,eye,aim]);
    run.warm.push(row);
    console.log(run.height,'mirror',label,Object.values(row.times).map(t=>t.toSorted((a,b)=>a-b).map(Math.round)));
  }
}

export async function measureMotion(tab,run,stations,poses){
  const {Quaternion,Vector3}=await import('three');
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  run.source=await tab.evaluate('('+setupSamples+')(true)');
  assert.equal(run.source.triangles,20143);
  const call=(name,args)=>tab.evaluate('passes.'+name+'(...'+JSON.stringify(args)+')');
  async function check(label,eye,aim,preset='sun'){
    const result=await call('sampleView',[label,eye,aim,preset]);
    const {draws,stats}=result;
    for(const [mode,row] of Object.entries(draws)){
      assert.deepEqual(row.main,draws.full.main);
      assert.equal(stats[mode].trees,stats.full.trees);
      assert.equal(!!row.mirror,!!draws.full.mirror);
      if(row.mirror){
        assert(row.mirror.calls<=draws.full.mirror.calls);
        assert.equal(draws.full.mirror.triangles-row.mirror.triangles,
          stats.full.triangles-stats[mode].triangles);
      }
      if(label==='return'){
        assert(draws.full.shadow?.calls);
        assert.deepEqual(row.shadow,draws.full.shadow);
      }
    }
    return result;
  }

  // First replay the recorded jumps in order. Then take the same small
  // steps with independent index buffers for the three selection methods.
  for(const [i,{eye,aim}] of stations.entries()){
    const entry=await check(i,eye,aim);
    run.views.push(entry);
    if(i%10===0)console.log(run.height,'station',i,entry.stats.motion.triangles);
  }
  run.steps=[];
  for(const [label,eye,aim] of poses.slice(0,2)){
    const initial=await check(label,eye,aim);
    if(label==='return'){
      assert.equal(initial.stats.repeat.filtered,14);
      assert.equal(initial.stats.repeat.bytes,0);
    }
    const step=i=>[eye[0]+i*.01,eye[1],eye[2]];
    const walk=[];
    for(let i=1;i<=13;++i)walk.push(await check(label+'-'+i,step(i),aim));
    assert.equal(new Set(walk.map(v=>v.hash)).size,13);
    const uploads=walk.map(v=>v.stats.motion.uploads);
    if(label==='return'){
      assert(walk.every(v=>v.stats.exact.uploads===14));
      assert.equal(uploads[0],14);
      assert(Math.max(...uploads.slice(1))<=4);
      assert(walk.every(v=>v.stats.motion.filtered===14));
    }
    const reverse=[];
    for(let i=12;i>=8;--i)reverse.push(await check(label+'-back-'+i,step(i),aim));
    run.steps.push({label,initial,walk,reverse});
    console.log(run.height,label,'uploads',uploads.join(','));
  }
  run.turns=[];
  const [,eye,aim]=poses[0];
  for(const yaw of [0,.0001,.0002,.0003,.0004,-.5,.5,0]){
    const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw)
      .multiply(new Quaternion(...aim));
    run.turns.push(await check('turn-'+yaw,eye,q.toArray()));
  }
  run.sunset=await check('sunset',eye,aim,'sunset');
  await tab.evaluate("passes.bank.preset('sun')");
  run.warm=[];
  for(const args of [poses[0].slice(0,3),poses[1].slice(0,3),[57,stations.at(-1).eye,stations.at(-1).aim]]){
    const row=await call('timeSamples',args);
    run.warm.push(row);
    console.log(run.height,'mirror',args[0],Object.values(row.times).map(t=>t.toSorted((a,b)=>a-b).map(Math.round)));
  }
  await tab.evaluate('passes.releaseControls()');
}
