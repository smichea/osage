// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {checkEarlyDepthMotion} from '../../../../crates/osage-hologram/web/check-early-depth-motion.mjs';

function setupDepth(){
  const {scene,camera,r,motion}=window.passes,gl=r.getContext();
  const meshes=scene.getObjectsByProperty('isMesh',true);
  const road=meshes.find(m=>m.userData.name==='collider/road');
  const proxy=road.getObjectByName('Early depth');
  const riverMesh=meshes.find(m=>m.material.userData.seine);
  const river=riverMesh.material.userData.seine;
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(n=>n.castShadow);
  const pixels=[motion.bytes(),motion.bytes()], order=road.renderOrder;
  if(!proxy?.visible || order || !river.windowed || !sun)throw Error('Missing production pass');
  const modes=['normal','colour','depth'];
  function select(mode){
    road.renderOrder=mode==='colour'?-.5:order;
    proxy.material.visible=mode==='depth';
    river.dirty=true;
  }
  function frame(mode,eye,aim,dst,shadow){
    const render=r.render,buffer=r.renderBufferDirect;
    let mirror;
    const counts={main:0,mirror:0};
    select(mode);
    if(shadow)sun.shadow.needsUpdate=true;
    try{
      // Read the updated rectangle before the reflection restores the target.
      r.render=function(){
        const target=r.getRenderTarget();
        const result=render.apply(this,arguments);
        if(target){
          if(r.getRenderTarget()!==target || !gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) ||
              target!==r.properties.get(riverMesh.material).uniforms.seineMap.value.renderTarget)
            throw Error('Reflection target is no longer bound');
          const [x,y,w,h]=target.scissor.toArray();
          const data=new Float32Array(w*h*4);
          gl.readPixels(x,y,w,h,gl.RGBA,gl.FLOAT,data);
          mirror={box:[x,y,w,h],bytes:new Uint32Array(data.buffer)};
        }
        return result;
      };
      r.renderBufferDirect=function(c,s,g,mat,n){
        const pass=r.getRenderTarget()?'mirror':'main';
        if(n===proxy){
          if(mat!==proxy.material || mode!=='depth' || g!==road.geometry ||
              !proxy.visible || ++counts[pass]!==1)throw Error('Invalid depth draw');
        }
        if(n===road && mat===road.material && mode==='depth' && !counts[pass])
          throw Error('Missing early draw in '+pass);
        return buffer.apply(this,arguments);
      };
      const row=motion.draw('auto',eye,aim,dst);
      if(!!row.mirror!==!!mirror || !row.main || r.getRenderTarget())throw Error('Unexpected image');
      return {row,counts,mirror};
    }finally{
      r.render=render;
      r.renderBufferDirect=buffer;
    }
  }
  passes.depthView=async(label,eye,aim,preset,shadow)=>{
    if(document.querySelector('#visit-condition').value!==preset)passes.bank.preset(preset);
    const draws={};
    let colourPixels=0;
    try{
      const base=frame('normal',eye,aim,pixels[0],shadow);
      draws.normal=base.row;
      const colour=frame('colour',eye,aim,pixels[1],false);
      draws.colour=colour.row;
      for(let j=0;j<pixels[0].length;j+=4){
        for(let c=0;c<4;++c)if(pixels[0][j+c]!==pixels[1][j+c]){++colourPixels;break;}
      }
      const {row,counts,mirror}=frame('depth',eye,aim,pixels[1],shadow);
      draws.depth=row;
      const byte=pixels[0].findIndex((b,j)=>b!==pixels[1][j]);
      if(byte!==-1)throw Error('Changed display byte '+byte+' in '+label);
      if(!!base.mirror!==!!mirror || mirror && (base.mirror.box.some((v,i)=>v!==mirror.box[i]) ||
          base.mirror.bytes.some((b,i)=>b!==mirror.bytes[i])))throw Error('Changed reflection in '+label);
      return {label,draws,colourPixels,counts,box:mirror?.box,hash:await motion.hash(pixels[1])};
    }finally{select('depth');}
  };
  passes.timeDepth=(label,eye,aim)=>{
    const times={normal:[],colour:[],depth:[]},pixel=new Uint8Array(4);
    const visible=!!motion.draw('auto',eye,aim,pixels[0]).mirror;
    // Rotate all six orderings and exclude the first triplet and full readbacks.
    try{
      for(let i=0;i<7;++i)for(let j=0;j<3;++j){
        const mode=modes[(i+(i%2?2*j:j))%3];
        select(mode);
        const before=river.refreshes,start=performance.now();
        r.render(scene,camera);
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
        const ms=performance.now()-start;
        if(river.refreshes-before!==Number(visible))throw Error('Wrong timed reflection');
        if(i)times[mode].push(ms);
      }
    }finally{select('depth');}
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid timed frame');
    return {label,times};
  };
  return (road.geometry.index??road.geometry.attributes.position).count/3;
}

export async function measureDepth(tab,run,stations,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  if(run.height===720){
    run.manual=await tab.evaluate('('+checkEarlyDepthMotion+')()');
    console.log('Manual depth',run.manual);
    assert.deepEqual(run.manual,{exposed:64,missed:0});
  }
  run.triangles=await tab.evaluate('('+setupDepth+')()');
  assert.equal(run.triangles,292);
  const call=(name,args)=>tab.evaluate('passes.'+name+'(...'+JSON.stringify(args)+')');
  // Skipping stations can change the column detail inherited by the
  // next view, even with identical projection and camera transforms.
  const views=stations.map(({eye,aim},i)=>[i,eye,aim,'sun']);
  for(const [label,eye,aim,preset] of [...views,...poses]){
    const shadow=label==='return';
    const result=await call('depthView',[label,eye,aim,preset,shadow]);
    const {draws:{normal,depth},counts}=result;
    if(shadow){
      assert(normal.shadow?.calls);
      assert.deepEqual(depth.shadow,normal.shadow);
      assert.deepEqual(counts,{main:1,mirror:1});
    }
    for(const pass of ['main','mirror']){
      const ref=normal[pass];
      assert.deepEqual(depth[pass],ref && {...ref,calls:ref.calls+counts[pass],
        triangles:ref.triangles+run.triangles*counts[pass]});
    }
    run.views.push(result);
    if(typeof label==='string' || label%10===0)
      console.log(run.height,label,counts,'colour changed',result.colourPixels);
  }
  await tab.evaluate("passes.bank.preset('sun')");
  run.warm=[];
  for(const [label,eye,aim] of [views[0],...poses.slice(0,2)]){
    const row=await call('timeDepth',[label,eye,aim]);
    run.warm.push(row);
    console.log(run.height,'warm',label,Object.values(row.times).map(t=>t.toSorted((a,b)=>a-b).map(Math.round)));
  }
}
