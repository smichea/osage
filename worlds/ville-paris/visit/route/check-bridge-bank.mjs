// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {surfaceTile} from '../../../../crates/osage-procedural/web/surface.mjs';
import {measureRelief} from '../../../../crates/osage-procedural/web/check-surface-relief.mjs';
import {measureMasonry} from '../../../../crates/osage-procedural/web/check-surface-masonry.mjs';
import {bankRecipe} from './river-masonry.mjs';

async function sample(eye,aim,sky) {
  const {scene,r,motion}=window.passes;
  const {bank,tower,source,material,landmark,preset}=passes.bank;
  const {bytes,hash,draw}=motion;
  preset(sky);
  const wall=bank.getObjectByName('River masonry'), grass=bank.geometry;
  if (!wall.visible || bank.material!==material || tower.material!==landmark ||
      material.map || landmark.map || grass===source) throw Error('Material isolation failed');
  const texture=wall.material, neutral=texture.clone();
  neutral.map=neutral.bumpMap=neutral.roughnessMap=null;
  neutral.color.setScalar(1);
  neutral.roughness=texture.roughnessMap ? texture.roughnessMap.mipmaps.at(-1).data[1]/255 : texture.roughness;
  const png={}, samples={}, images={};
  try {
    for (const mode of ['source','profile','texture','repeat']) {
      bank.geometry=mode==='source'?source:grass;
      wall.visible=mode!=='source';
      wall.material=mode==='profile'?neutral:texture;
      for(const light of scene.getObjectsByProperty('isDirectionalLight',true)) light.shadow.needsUpdate=true;
      const frame=images[mode]=bytes();
      samples[mode]=draw('auto',eye,aim,frame);
      if (mode!=='repeat') png[mode]=r.domElement.toDataURL('image/png').split(',')[1];
    }
  } finally {
    bank.geometry=grass;
    wall.visible=true;
    wall.material=texture;
    neutral.dispose();
  }
  function delta(a,b) {
    let count=0,over8=0,max=0;
    for (let i=0; i<a.length; i+=4) {
      const d=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
      if (a[i+3]!==b[i+3]) throw Error('Alpha changed');
      if (d) ++count;
      if (d>8) ++over8;
      max=Math.max(max,d);
    }
    return {count,over8,max};
  }
  for(const name in images) samples[name].hash=await hash(images[name]);
  return {png,samples,shape:delta(images.source,images.profile),
    pattern:delta(images.profile,images.texture),change:delta(images.source,images.texture)};
}

// Isolate the actual mesh and camera pair. Include the CPU projection
// and warmed program selection, without the changing sky and traffic.
async function timeWall(eye,aim) {
  const T=await import('three');
  const {bankRecipe,bankBounds,bankProfile}=await import('/route/river-masonry.mjs');
  const {surfaceCellView}=await import('/crates/osage-procedural/web/surface-view.mjs');
  const {useMasonryColour}=await import('/crates/osage-procedural/web/surface-masonry.mjs');
  const {usePairedChannels}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {finish}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
  const {r,motion,scene:original}=window.passes,{bank,source}=passes.bank;
  const wall=bank.getObjectByName('River masonry'),{geometry,material}=wall;
  const water=original.getObjectsByProperty('isMesh',true)
    .find(m=>m.userData.name==='water/SURF_EAU0000000000144775');
  const profile=bankProfile(source,bank.worldToLocal(water.getWorldPosition(new T.Vector3())).y);
  const bounds=bankBounds(profile);
  profile.grass.dispose();
  profile.wall.dispose();
  const viewport=new T.Vector4(),before=material.onBeforeRender;
  let main,mirror,reflection;
  try {
    material.onBeforeRender=function(renderer,scene,camera,shape,object,group) {
      before.call(this,renderer,scene,camera,shape,object,group);
      if(renderer.getRenderTarget()) {
        mirror=camera.clone();
        reflection=renderer.getRenderTarget();
        renderer.getCurrentViewport(viewport);
      } else main=camera.clone();
    };
    motion.draw('auto',eye,aim,motion.bytes());
  } finally {material.onBeforeRender=before;}
  if(!main || !mirror)throw Error('Missing bank view');
  const {z:w,w:h}=viewport;
  if(reflection.texture.type!==T.HalfFloatType || reflection.samples)
    throw Error('Unsupported reflection readback');
  const target=reflection.clone();
  const scene=new T.Scene(),mesh=new T.Mesh(geometry,null);
  mesh.matrixAutoUpdate=false;
  mesh.matrix.copy(wall.matrixWorld);
  scene.background=new T.Color(0);
  scene.add(mesh,new T.HemisphereLight(0xf1f8ff,0xd3c5b5,2));
  const gl=r.getContext(),pixel=new Uint8Array(4);
  const options=[undefined,{geometry,bounds,switchPixels:0},{geometry,bounds}];
  const paths=options.map(option=>{
    const m=material.clone();
    useMasonryColour(m,bankRecipe,option);
    if(m.bumpMap) {
      usePairedChannels(m);
      useMetricRelief(m,finish(bankRecipe).reliefMetres,'paired');
    }
    return m;
  });
  const times=paths.map(()=>[]),hashes=[];
  function pair(m,capture) {
    mesh.material=m;
    r.setRenderTarget(target);
    r.render(scene,mirror);
    if(capture)gl.readPixels(0,0,w,h,gl.RGBA,gl.FLOAT,capture.reflected);
    r.setRenderTarget(null);
    r.render(scene,main);
    if(capture)gl.readPixels(0,0,motion.width,motion.height,gl.RGBA,gl.UNSIGNED_BYTE,capture.direct);
  }
  try {
    for(const m of paths) {
      pair(m);
      pair(m);
      const capture={direct:motion.bytes(),reflected:new Float32Array(w*h*4)};
      pair(m,capture);
      const pairHashes=[];
      for(const pixels of Object.values(capture)) {
        if(!pixels.some((v,i)=>i%4!==3 && v))throw Error('Empty bank view');
        pairHashes.push(await motion.hash(pixels));
      }
      hashes.push(pairHashes);
    }
    const versions=paths.map(m=>m.version);
    for(let i=0;i<12;i++)for(let j=0;j<3;j++) {
      const index=(i+(i%2?2*j:j))%3;
      const start=performance.now();
      for(let k=0;k<4;k++)pair(paths[index]);
      gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
      times[index].push((performance.now()-start)/4);
    }
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid bank timings');
    // Measure the extra CPU work independently of shader selection
    // and rasterisation. Keep the viewport of the actual reflection.
    const project=surfaceCellView(geometry,8,bounds);
    const work={maxStep:1.5},projectionMicros=[[],[]];
    r.setRenderTarget(target);
    for(let i=0;i<14;i++)for(const path of [i%2,1-i%2]) {
      const start=performance.now();
      let sum=0;
      for(let j=0;j<256;j++)sum+=project(r,mirror,mesh,path?work:undefined);
      if(i>=2)projectionMicros[path].push(1000*(performance.now()-start)/256);
      if(!(sum>0 && sum<=256*1.5))throw Error('Missing distant projection');
    }
    if(!(work.area>0 && work.area<16384))throw Error('Unexpected reflection area');
    return {times,hashes,projectionMicros,changes:paths.map((m,i)=>m.version-versions[i])};
  } finally {
    r.setRenderTarget(null);
    target.dispose();
    for(const m of paths)m.dispose();
  }
}

// Inspect nine finishes under identical lights. Read back the entire
// panel so each worker bake can also be compared with the Node recipe.
async function board(size) {
  const T=await import('three');
  const {bakeSurface,surfaceMaps,usePairedChannels}=await import('/crates/osage-procedural/web/surface-maps.mjs');
  const {finish}=await import('/crates/osage-procedural/web/surface-recipes.mjs');
  const {useMetricRelief}=await import('/crates/osage-procedural/web/surface-relief.mjs');
  const {r,motion}=passes;
  const scene=new T.Scene(), camera=new T.OrthographicCamera(-3,3,1.6875,-1.6875,.1,10);
  camera.position.z=2;
  scene.background=new T.Color(0x14191c);
  const sun=new T.DirectionalLight(0xfffaf2,2.35);
  sun.position.set(-2,3,4);
  scene.add(sun,new T.HemisphereLight(0xf5f8ff,0xd3cfc5,1.24));
  const entries=[], resources=[];
  try {
    for(const [j,material] of ['limestone','oak','enamel'].entries()) {
      for(const [i,[room,surface]] of [[127,0],[127,1],[128,0]].entries()) {
        const recipe={version:1,room,surface,material};
        const tile=await bakeSurface(recipe,size);
        const maps=surfaceMaps(tile,1,size===512);
        const shape=new T.PlaneGeometry(1.946,1.07);
        // Keep the material's aspect ratio. Centre the short dimension.
        const factor=1.946/1.07*tile.metres[1]/tile.metres[0];
        const attr=shape.attributes.uv;
        for(let v=0; v<attr.count; v++) attr.setX(v,.5+(attr.getX(v)-.5)*factor);
        const shader=new T.MeshStandardMaterial({map:maps.map,bumpMap:maps.relief,
          bumpScale:.007,roughnessMap:maps.relief,roughness:maps.relief?1:tile.levels.at(-1).relief[1]/255});
        if(maps.relief) {
          usePairedChannels(shader);
          useMetricRelief(shader,finish(recipe).reliefMetres,'paired');
        }
        const panel=new T.Mesh(shape,shader);
        panel.position.set((i-1)*2,(1-j)*1.125,0);
        scene.add(panel);
        resources.push(maps,shader,shape);
        const {colour,relief}=tile.levels[0];
        entries.push({recipe,colour:await motion.hash(colour),relief:await motion.hash(relief)});
      }
    }
    r.render(scene,camera);
    const png=r.domElement.toDataURL('image/png').split(',')[1];
    return {entries,png};
  } finally {
    for(const resource of resources) resource.dispose();
  }
}

export async function measureBank(tab,out,run) {
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible");
  const size=run.mode==='full'?512:128;
  const tile=surfaceTile(bankRecipe,size);
  const maps=await tab.evaluate(`(async()=>{
    const wall=passes.bank.bank.getObjectByName('River masonry');
    const {map,bumpMap,roughnessMap}=wall.material;
    const key=wall.material.customProgramCacheKey();
    if(!key.includes('-osage-masonry-colour-'))throw Error('Missing masonry colour');
    if(bumpMap && !key.endsWith('-paired'))throw Error('Missing paired filter');
    if(bumpMap!==roughnessMap)throw Error('Non-shared scalar channels');
    return Promise.all([map,bumpMap].filter(Boolean).map(async m=>({
      bytes:m.mipmaps.reduce((s,l)=>s+l.data.byteLength,0),
      hashes:await Promise.all(m.mipmaps.map(l=>passes.motion.hash(l.data)))
    })));
  })()`);
  const hash=v=>createHash('sha256').update(v).digest('hex');
  assert.equal(maps.length,size===512?2:1);
  for(const [i,map] of maps.entries())
    assert.deepEqual(map.hashes,tile.levels.map(l=>hash(i?l.relief:l.colour)));
  run.maps=maps;
  for (const [label,eye,aim,sky] of [
    ['joint',[144.7,-2.36,-149.25],[146.89,-2.46,-148.13],'sun'],
    ['shore',[137,-3.18,-144],[147,-.37,-152],'sunset'],
    ['reach',[-59.25,.514,-91.03],[507,99,-286],'sun'],
  ]) {
    const {png,...row}=await tab.evaluate('('+sample+')(...'+JSON.stringify([eye,aim,sky])+')');
    for (const [key,data] of Object.entries(png))
      await writeFile(join(out,[run.mode,label,key].join('-')+'.png'),Buffer.from(data,'base64'));
    run.views.push({label,eye,aim,sky,...row});
    const {source,profile,texture,repeat}=row.samples;
    console.log(run.mode,label,source.main.calls,texture.main.calls,row.shape,row.pattern,row.change);
    assert.equal(texture.hash,repeat.hash);
    assert.equal(texture.main.calls,profile.main.calls);
    assert.equal(texture.main.calls,source.main.calls+1);
    assert(texture.main.triangles-source.main.triangles+52<4686);
    assert(row.change.count>0);
    if (label==='joint') assert(row.pattern.over8>100);
  }
  const {eye,aim}=run.views.find(v=>v.label==='reach');
  const cost=await tab.evaluate('('+timeWall+')(...'+JSON.stringify([eye,aim])+')');
  run.cost=cost;
  await writeFile(join(out,run.mode+'-wall.json'),JSON.stringify(cost));
  assert.deepEqual(cost.hashes[1],cost.hashes[0]);
  assert.deepEqual(cost.hashes[2],cost.hashes[0]);
  assert.deepEqual(cost.changes,[0,96,0]);
  console.log(run.mode,'wall pair median ms',cost.times.map(values=>{
    const sorted=values.toSorted((a,b)=>a-b);
    return (sorted[5]+sorted[6])/2;
  }));
  await tab.evaluate(`(()=>{
    const {bank,preset,source,material,tower,landmark}=passes.bank;
    const mesh=bank.getObjectByName('River masonry');
    for (const name of ['rain','night','night-rain','sunset','sun','day']) {
      preset(name);
      const active=name==='sun'||name==='sunset';
      if (active!==mesh.visible || active===(bank.geometry===source) || bank.material!==material ||
          (!name.includes('night') && tower.material!==landmark)) throw Error('Restoration failed '+name);
    }
  })()`);
  const {entries,png}=await tab.evaluate('('+board+')('+size+')');
  for (const entry of entries) {
    const level=surfaceTile(entry.recipe,size).levels[0];
    assert.equal(entry.colour,hash(level.colour));
    assert.equal(entry.relief,hash(level.relief));
  }
  run.finishes=entries;
  await writeFile(join(out,run.mode+'-surfaces.png'),Buffer.from(png,'base64'));
  if(size===512)await measureRelief(tab,out,run);
  await measureMasonry(tab,out,run,size);
}
