// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {measureDisplay} from './check-reconstruction.mjs';

async function install(measure,modes){
  const T=await import('three');
  const {spatialFilter,spatialResolve}=await import('/crates/osage-hologram/web/spatial-resolve.mjs');
  const {turnHistory}=await import('/crates/osage-hologram/web/turn-resolve.mjs');
  const {scene,r,camera,motion}=window.passes,gl=r.getContext();
  const water=scene.getObjectsByProperty('isMesh',true).find(m=>m.material.userData.seine).material.userData.seine;
  const {width:W,height:H}=motion,full=motion.bytes(),pixels=motion.bytes(),integrated=motion.bytes();
  const filters=Object.fromEntries(modes.map(name=>[name,spatialFilter(name)]));
  const grids=new Map();
  const probe=spatialResolve(r,'linear'),pw=Math.floor(W*.65),ph=Math.floor(H*.65);
  const direct=new Uint8Array(4*pw*ph);
  let base;
  function expect(ok,why){if(!ok)throw Error(why);}
  function read(dst,w=W,h=H){
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    expect(!gl.isContextLost() && gl.getError()===gl.NO_ERROR,'Invalid turn readback');
  }
  const save=()=>r.domElement.toDataURL('image/png').split(',')[1];
  passes.prepareTurn=async (eye,aim,delta,step,capture)=>{
    if(!step){
      const q=aim.length===4?new T.Quaternion(...aim):
        new T.Quaternion().setFromRotationMatrix(new T.Matrix4().lookAt(
          new T.Vector3(...eye),new T.Vector3(...aim),camera.up));
      base=new T.Vector3(0,0,-1).applyQuaternion(q);
    }
    const target=base.clone().applyEuler(new T.Euler(...delta,0,'YXZ')).add(new T.Vector3(...eye));
    if(!step)motion.draw('auto',eye,target.toArray(),full);
    const ref=motion.draw('auto',eye,target.toArray(),full);
    const png=capture?save():undefined;
    // Sample 65% directly from the full-size pose, before 50% can
    // affect geometry selection. Do not advance either turn history.
    const copy=r.copyFramebufferToTexture;
    let copied=false;
    r.copyFramebufferToTexture=function(texture){
      expect(!copied && texture.image.width===pw && texture.image.height===ph,'Bad order probe');
      read(direct,pw,ph);
      copied=true;
      return copy.apply(this,arguments);
    };
    water.dirty=true;
    try{expect(probe.draw(scene,camera,.65) && copied,'Missing order probe');}
    finally{r.copyFramebufferToTexture=copy;}
    return {target:target.toArray(),mirror:!!ref.mirror,png,prior:await motion.hash(direct)};
  };
  passes.turn=async (step,scale,capture,mirror)=>{
    const w=Math.floor(W*scale),h=Math.floor(H*scale);
    if(!grids.has(scale))grids.set(scale,{resolve:spatialResolve(r,'turn'),history:turnHistory(),
      low:new Uint8Array(4*w*h)});
    const grid=grids.get(scale);
    const {resolve,history,low}=grid;
    if(!step){
      resolve.reset();
      history.reset();
      grid.preceding=undefined;
      grid.errors=measure(W,H,w,h,low,full,pixels);
    }
    const {preceding,errors}=grid;
    const images={};
    const before=water.refreshes,copy=r.copyFramebufferToTexture;
    let source,calls;
    r.copyFramebufferToTexture=function(texture){
      expect(!source && texture!==preceding && texture.image.width===w && texture.image.height===h,
        'Expected one new raw source on this grid');
      source=texture;
      calls=r.info.render.calls;
      read(low,w,h);
      return copy.apply(this,arguments);
    };
    water.dirty=true;
    const time=step*1000/60;
    try{expect(resolve.draw(scene,camera,scale,time),'Missing reduced draw');}
    finally{r.copyFramebufferToTexture=copy;}
    expect(source && r.info.render.calls===calls+1 && water.refreshes===before+Number(mirror),
      'Unexpected copy, display pass or mirror refresh');
    read(integrated);
    const maps=history.advance(scene,camera,time);
    expect(!!maps===!!step,'Unexpected turn rejection');
    const results={},hashes={},times={};
    // Rotate the order of the isolated passes. Timings include a blocking
    // read of one pixel. Exclude full readback, metrics and PNG encoding.
    for(let i=0;i<modes.length;i++){
      const name=modes[(step+i)%modes.length];
      const start=performance.now();
      filters[name].draw(r,source,preceding,maps);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      times[name]=performance.now()-start;
      read(pixels);
      if(name==='turn' || (!step && name==='adaptive'))
        expect(pixels.every((x,j)=>x===integrated[j]),'Integrated output differs from '+name);
      if(capture && (modes.includes('area') || ['adaptive','turn','hermite'].includes(name)))images[name]=save();
      results[name]=errors(name,true);
      hashes[name]=await motion.hash(pixels);
    }
    grid.preceding=source;
    return {results,hashes,times,raw:await motion.hash(low),
      reference:await motion.hash(full),images};
  };
  passes.endTurn=()=>{
    probe.dispose();
    for(const filter of Object.values(filters))filter.dispose();
    for(const grid of grids.values())grid.resolve.dispose();
    delete passes.turn;
    delete passes.prepareTurn;
    delete passes.endTurn;
  };
  return {W,H,samples:gl.getParameter(gl.SAMPLES)};
}

export async function measureTurnResolution(tab,run,poses,out,trees){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  const modes=trees?['linear','hermite','area','adaptive','turn']:['linear','hermite','adaptive','turnBlend',
    'turnNearest','turnRay','turnAxes','turnLimited','turnSignal','turn'];
  run.source=await tab.evaluate('('+install+')('+measureDisplay+','+JSON.stringify(modes)+')');
  assert.equal(run.source.H,run.height);
  assert(run.source.samples>0);
  // Radians, relative to each starting orientation. Include small, larger
  // and reversing turns, with and without vertical motion.
  const path=[[0,0],[0,.001],[0,.0036],[0,.0091],[.0014,.0143],[.0035,.0177],
    [.0067,.0161],[.0042,.0123],[.001,.008]];
  for(const [label,eye,aim] of [poses[0],poses[1]]){
    const grids=(trees?[.5,.65,.85]:[.5,.65]).map(scale=>({label,eye,aim,scale,frames:[]}));
    for(const [step,delta] of path.entries()){
      const capture=run.height===720 && (trees || step===4);
      const {target,mirror,png,prior}=await tab.evaluate('passes.prepareTurn(...'+
        JSON.stringify([eye,aim,delta,step,capture])+')');
      for(const {scale,frames} of grids){
        const args=[step,scale,capture,mirror];
        const {images,...row}=await tab.evaluate('passes.turn(...'+JSON.stringify(args)+')');
        if(scale===.65){
          assert.equal(row.raw,prior,'Grid order changed the input at '+label+' '+step);
          row.beforeHalf=prior;
        }
        if(capture)images.full=png;
        for(const [method,data] of Object.entries(images))
          await writeFile(join(out,[run.height,label,scale,step,method].join('-')+'.png'),Buffer.from(data,'base64'));
        for(const name of modes){
          assert(row.results[name].worst<=1,name);
          assert.equal(row.results[name].delta===null,!step);
        }
        if(!step)assert.equal(row.hashes.turn,row.hashes.adaptive);
        else assert.notEqual(row.hashes.turn,row.hashes.adaptive);
        frames.push({delta,target,...row});
      }
      for(const grid of grids.slice(1))
        assert.equal(grid.frames[step].reference,grids[0].frames[step].reference);
    }
    run.views.push(...grids);
    for(const {scale,frames} of grids){
      const sum=(m,k)=>frames.reduce((n,f)=>n+(f.results[m][k]??0),0);
      const ratio=(m,k)=>Math.sqrt(sum(m,k)/sum('adaptive',k)).toFixed(4);
      for(const k of ['energy','edgeEnergy','delta'])for(const m of ['adaptive','hermite'])
        assert(sum('turn',k)<sum(m,k),label+' '+scale+' '+k+' against '+m);
      if(trees){
        assert(sum('area','energy')<.97**2*sum('linear','energy'),label+' '+scale+' area RMS');
        for(const k of ['edgeEnergy','delta'])
          assert(sum('area',k)<sum('linear',k),label+' '+scale+' area '+k);
      }
      console.log(run.height,label,scale,modes.map(m=>m+' '+
        ['energy','edgeEnergy','delta'].map(k=>ratio(m,k)).join('/')).join(' '));
    }
  }
  await tab.evaluate('passes.endTurn()');
}
