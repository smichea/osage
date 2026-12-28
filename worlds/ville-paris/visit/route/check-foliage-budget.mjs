// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {checkFoliageHeadings} from '../../../../crates/osage-hologram/web/check-foliage-headings.mjs';
import {checkFoliageLevels} from '../../../../crates/osage-hologram/web/check-foliage-levels.mjs';

async function budgetComparison(light,poses,timeBakes,levels){
  const {cygnesSites}=await import('/route/conditions.js');
  const {crownInput}=await import('/route/cygnes-cards.js');
  const {directionalAtlas}=await import('/crates/osage-hologram/web/directional-atlas.mjs');
  const {foliageViews,foliageBudget,prepareFoliage,prepareFoliageBatch}=
    await import('/crates/osage-hologram/web/foliage-views.mjs');
  const {r,scene,motion,bank}=window.passes;
  const actual=scene.getObjectByName('Foliage views'),ground=actual.parent;
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(n=>n.castShadow);
  const model=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes-tree-0');
  const input=crownInput(model.geometry),{roots,start}=cygnesSites(ground,model.geometry);
  const maxTextureBytes=light?262144:1048576;
  const pool=foliageBudget({maxTextureBytes}),slot=pool.reserve(input);
  const before=pool.usage(),expected=directionalAtlas(input,true,slot.layout);
  slot.settle();
  const after=pool.usage();
  slot.release();
  const reference=foliageViews(roots.map(row=>row.matrix),directionalAtlas(input),
    {base:ground,keep:start,tint:[.38,.72]});
  reference.mesh.renderOrder=actual.renderOrder;
  ground.add(reference.mesh);
  const pixels=motion.bytes(),original=motion.bytes(),views=[];
  const reduced=light && motion.bytes();
  let probe;
  function compare(a,b){
    let changed=0,over16=0,max=0;
    for(let i=0;i<a.length;i+=4){
      if(a[i+3]!==255 || b[i+3]!==255)throw Error('Unexpected canvas alpha');
      const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      if(delta)changed++;
      if(delta>16)over16++;
      max=Math.max(max,delta);
    }
    return {changed,over16,max};
  }
  const jobMs={full:[],box:[],direct:[]},series=[];
  try{
    for(const [label,eye,aim,condition] of poses){
      if(document.querySelector('#visit-condition').value!==condition)bank.preset(condition);
      const passes={};
      for(const [name,mesh,dst] of [['reference',reference.mesh,original],['selected',actual,pixels]]){
        actual.visible=mesh===actual;
        reference.mesh.visible=!actual.visible;
        sun.shadow.needsUpdate=true;
        // A reflection can be submitted after the tree in the main view.
        // Inspect coverage during each draw, before another pass changes it.
        const submit=r.renderBufferDirect,seen={main:0,mirror:0};
        r.renderBufferDirect=function(camera,scene,geometry,material,object){
          const result=submit.apply(this,arguments);
          if(object===mesh){
            const pass=r.getRenderTarget()?'mirror':'main';
            const enabled=r.properties.get(material).uniforms.foliageSamples.value;
            if(enabled!==(pass==='main'))throw Error('Incorrect coverage for '+pass);
            seen[pass]++;
          }
          return result;
        };
        try{passes[name]=motion.draw('auto',eye,aim,dst);}
        finally{r.renderBufferDirect=submit;}
        if(seen.main!==1 || seen.mirror!==1)throw Error('Missing foliage draw');
        const {foliageImages}=r.properties.get(mesh.material).uniforms;
        if(!foliageImages.value.generateMipmaps)throw Error('Missing mips');
        if(mesh===actual){
          const {width,height,depth,data}=foliageImages.value.image;
          if(width!==expected.size || height!==expected.size || depth!==expected.layers ||
             data.length!==expected.rgba.length || data.some((c,i)=>c!==expected.rgba[i]))
            throw Error('Worker returned a different layout or base image');
        }
      }
      // A stable redraw must not require another shadow update.
      const hash=await motion.hash(pixels);
      const stable=motion.draw('auto',eye,aim,pixels);
      if(stable.shadow || await motion.hash(pixels)!==hash)throw Error('Unstable selected foliage');
      const view={label,passes,...compare(pixels,original),hash,reference:await motion.hash(original)};
      if(light){
        probe??=levels(r,reference.mesh,actual);
        actual.visible=false;
        reference.mesh.visible=true;
        probe.withoutFine(()=>motion.draw('auto',eye,aim,reduced));
        view.omitted=compare(original,reduced);
        view.filter=compare(reduced,pixels);
        motion.draw('auto',eye,aim,reduced);
        if(await motion.hash(reduced)!==view.reference)throw Error('Base level did not restore');
      }
      views.push(view);
    }
    if(timeBakes){
      const abort=new AbortController(),settings={full:{},box:{size:64,filter:'box'},direct:{size:64}};
      // Rotate the order of whole jobs, including thread startup and transfers.
      for(let i=-1;i<9;i++)for(let j=0;j<3;j++){
        const key=Object.keys(settings)[(i+j+3)%3],startTime=performance.now();
        await new Promise((resolve,reject)=>prepareFoliage(input,abort.signal,resolve,settings[key],
          ()=>reject(Error('Failed timed preparation'))));
        if(i>=0)jobMs[key].push(performance.now()-startTime);
      }
      // Prepare four different source meshes, retaining the completed
      // batches until the last worker has finished. No scene attachment.
      const inputs=[1,.94,1.08,.85].map(scale=>({...input,
        positions:input.positions.map((v,i)=>i%3===1?v*scale:v)}));
      const shared=foliageBudget({maxTextureBytes:1024**2,maxCpuBytes:3*1024**2});
      const later=shared.plan(inputs),batches=[];
      try{
        for(const [i,source] of inputs.entries()){
          const installed=await prepareFoliageBatch(source,[roots[i].matrix],abort.signal,shared,
            batch=>{batches.push(batch);},{later:later[i]});
          if(!installed)throw Error('Missing serial grant');
          series.push(shared.usage());
        }
      }finally{
        for(const batch of batches)batch.dispose();
      }
      series.push(shared.usage());
    }
  }finally{
    actual.visible=true;
    reference.dispose();
    bank.preset('day');
  }
  if(actual.parent || ground.layers.mask!==1 || sun.shadow.camera.layers.mask!==1)
    throw Error('Budgeted group did not retire');
  return {maxTextureBytes,before,after,layout:slot.layout,views,jobMs,series,mipError:probe?.mipError};
}

export async function measureFoliageBudget(tab,out,run,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible && passes.scene.getObjectByName('Foliage views')?.visible");
  const selected=poses.filter(p=>['return','outward','sunset'].includes(p[0]));
  const light=run.mode==='light',args=[light,selected,light && run.height===720];
  if(light && run.height===720){
    const headings=run.headings=await tab.evaluate('('+checkFoliageHeadings+')()');
    console.log('Foliage headings',headings);
    assert.equal(headings.frames,400);
    assert.equal(headings.checks,7200);
    assert(headings.worst<=3);
  }
  const result=await tab.evaluate('('+budgetComparison+')(...'+JSON.stringify(args)+','+checkFoliageLevels+')');
  await writeFile(join(out,run.mode+'-'+run.height+'-budget.json'),JSON.stringify(result));
  const {layout,before,after,views}=result;
  assert.equal(views.length,3);
  assert.equal(layout.size,light?64:128);
  assert.equal(layout.filter,light?'box':'direct');
  assert.equal(layout.layers,12);
  if(light){
    // Regression limit for the software renderer used by this test.
    // WebGL does not mandate one particular mip generation filter.
    assert.equal(result.mipError.length,7);
    assert(result.mipError.every(e=>Number.isInteger(e) && e>=0 && e<=1));
  }
  assert.equal(after.textureBytes,light?262128:1048560);
  assert.equal(after.cpuBytes,layout.baseBytes);
  assert(before.cpuBytes>after.cpuBytes && before.textureBytes===after.textureBytes);
  if(args[2])assert.deepEqual(result.series,[1,2,3,4,0].map(n=>({cpuBytes:196608*n,textureBytes:262128*n})));
  for(const {label,passes,changed,over16,max,hash,reference,filter,omitted} of views){
    for(const name of ['main','mirror','shadow']){
      assert(passes.selected[name].calls>0);
      assert.equal(passes.reference[name].calls,passes.selected[name].calls);
      assert.equal(passes.reference[name].triangles,passes.selected[name].triangles);
    }
    if(!light)assert.equal(hash,reference);
    if(light){
      assert.equal(filter.over16,0);
      if(run.height===720)assert.equal(omitted.changed,0);
    }
    console.log(run.mode,run.height,label,changed,over16,max);
  }
  run.budget=result;
}
