// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import * as T from 'three';
import {finishRoad,visitConditions} from './conditions.js';

globalThis.matchMedia=()=>({matches:true});
let closed=0;
globalThis.createImageBitmap=async(blob,options)=>{
  assert.equal(options.colorSpaceConversion,'none');
  assert.equal(options.imageOrientation,'flipY');
  return {width:1024,height:1024,close:()=>closed++};
};
const stop=new AbortController(),select=new EventTarget();
const root=new T.Group(),scene=new T.Scene();
const conditions=visitConditions(scene,{shapes:[]},'day',select,stop.signal);
const geometry=new T.PlaneGeometry(4,4).rotateX(-Math.PI/2);
const material=new T.MeshStandardMaterial();
const deck=new T.Mesh(geometry,material),neighbour=deck.clone();
deck.userData.name='collider/road';
deck.position.set(6,3,-2);
root.add(deck,neighbour);
const renderer={capabilities:{getMaxAnisotropy:()=>16}};
const apply=has=>finishRoad({has,file:async()=>new ArrayBuffer(1)},root,renderer,stop.signal);
await apply(()=>false);
assert.equal(deck.material,material);
await assert.rejects(apply(name=>name==='roadArm'),/incomplet/);
await assert.rejects(apply(name=>name.startsWith('road')||name==='walkNormal'),/trottoir incomplet/);
await assert.rejects(apply(name=>name.startsWith('walk')),/chaussée incomplet/);
await apply(()=>true);
assert.equal(neighbour.geometry,geometry);
assert.equal(neighbour.material,material);
assert.deepEqual([...deck.geometry.attributes.uv.array].map(v=>v+0),[1,1,2,1,1,0,2,0]);
const dry=deck.material;
assert.equal(dry.map.colorSpace,T.SRGBColorSpace);
for(const data of [dry.normalMap,dry.roughnessMap]){
  assert.equal(data.colorSpace,T.NoColorSpace);
  assert.equal(data.anisotropy,8);
}
conditions.visual(root);
function weather(name){
  select.value=name;
  select.dispatchEvent(new Event('change'));
}
for(const preset of ['rain','day','night-rain']){
  weather(preset);
  assert.equal(deck.material.roughness,preset==='day'?1:.28);
  for(const name of ['map','normalMap','roughnessMap'])assert.equal(deck.material[name],dry[name]);
}
let disposed=0;
dry.addEventListener('dispose',()=>disposed++);
stop.abort();
assert.equal(disposed,1);
assert.equal(closed,3);
assert.equal(deck.geometry,geometry);
assert.equal(deck.material,material);
console.log('Road finish checked through wet and dry changes and teardown.');

// Optional real JPEG decode and shader probe on a two-metre square of
// the pinned carriageway. Hide drops only for the surface comparison.
async function probe(pin){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {finishRoad,visitConditions}=await import('/route/conditions.js');
  const stop=new AbortController(),select=new EventTarget();
  const content=await openContent(location.origin+'/',pin,stop.signal);
  const spec=await content.json('roadVehicle'),contact=await content.json('contact');
  const {scene:root}=await new GLTFLoader().parseAsync(await content.file('visual'),'');
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.1,30);
  const [x,z]=spec.spawn_xz;
  camera.position.set(x,10,z);
  camera.up.set(0,0,-1);
  camera.lookAt(x,0,z);
  const renderer=new T.WebGLRenderer();
  renderer.setSize(256,256);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  const visit=visitConditions(scene,contact,'day',select,stop.signal,renderer);
  scene.add(root);
  function sample(capture){
    renderer.render(scene,camera);
    const rgba=new Uint8Array(256*256*4);
    gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    capture?.(rgba);
    let sum=0,square=0;
    for(let i=0;i<rgba.length;i+=4){
      const value=rgba[i+1];
      sum+=value;
      square+=value*value;
    }
    const mean=sum/65536;
    return {mean,spread:Math.sqrt(square/65536-mean*mean),calls:renderer.info.render.calls};
  }
  const road=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name===spec.collider);
  const route=await content.json('route');
  const strips=[],crossings=[];
  function compareStrips(solar=false){
    if(!road.material.customProgramCacheKey().endsWith('-bridge-walk-v2'))return;
    const [u,v]=route.bridge_direction_xz,[ox,oz]=route.bridge_end_xz;
    const pos=camera.position.clone(),q=camera.quaternion.clone();
    const axis=renderer.properties.get(road.material).uniforms.deckAxis.value;
    const saved=axis.clone();
    for(const side of solar?[]:[-11,8.46,11]){
      camera.position.set(ox+side*v-150*u,3,oz-side*u-150*v);
      camera.lookAt(camera.position.x,0,camera.position.z);
      let before,after;
      sample(); // Refresh the rain reflection after each camera move.
      axis.set(0,0,0);
      const plain=sample(data=>before=data);
      const triangles=renderer.info.render.triangles;
      axis.copy(saved);
      const dressed=sample(data=>after=data);
      if(plain.calls!==dressed.calls || triangles!==renderer.info.render.triangles)
        throw Error(JSON.stringify({side,plain,dressed,triangles,after:renderer.info.render.triangles}));
      let changed=0;
      for(let i=0;i<before.length;i+=4)if(Math.abs(before[i]-after[i])>5)changed++;
      strips.push({side,changed});
    }
    const anchor=renderer.properties.get(road.material).uniforms.deckCrossing.value;
    const keep=anchor.clone();
    camera.up.set(u,0,v);
    camera.position.set(ox-123.13*u,1.5,oz-123.13*v);
    camera.lookAt(camera.position.x,0,camera.position.z);
    Object.assign(camera,{left:-12,right:12,top:3,bottom:-3});
    camera.updateProjectionMatrix();
    sample();
    let before,after;
    anchor.set(0,0,20);
    const plain=sample(data=>before=data);
    const triangles=renderer.info.render.triangles;
    anchor.copy(keep);
    const dressed=sample(data=>after=data);
    if(plain.calls!==dressed.calls || triangles!==renderer.info.render.triangles)
      throw Error('Crossing changed submissions');
    let outside=0,painted=0,gaps=0;
    const stripes=new Set();
    for(let y=0;y<256;y++)for(let x=0;x<256;x++){
      const side=Math.abs((x+.5-128)*24/256),along=(y+.5-128)*6/256;
      const i=4*(256*y+x),change=after[i]-before[i];
      if(Math.abs(change)<=5)continue;
      if(side>=10 || Math.abs(along)>1.82)outside++;
      if(side%.9<.16 || side%.9>.74)gaps++;
      if(change>5 && Math.abs(along+.35)<.1){
        painted++;
        stripes.add(Math.floor((x+.5-128)*24/256/.9));
      }
    }
    crossings.push({preset:select.value,outside,painted,gaps,stripes:stripes.size});
    Object.assign(camera,{left:-1,right:1,top:1,bottom:-1});
    camera.updateProjectionMatrix();
    camera.up.set(0,0,-1);
    camera.position.copy(pos);
    camera.quaternion.copy(q);
  }
  const flat=sample();
  await finishRoad(content,root,renderer,stop.signal);
  const finished=sample();
  const bank=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Eiffel-bank');
  visit.visual(root);
  let planting,plantingFreed=0,atlas,atlasFreed=0;
  const foliage=[];
  if(bank && root.getObjectByName('Cygnes grass')){
    if(root.getObjectByName('Eiffel bank trees'))throw Error('Blocking crown preparation');
    const limit=performance.now()+15000;
    while(!(planting=root.getObjectByName('Eiffel bank trees'))){
      if(performance.now()>limit)throw Error('Bank preparation timed out');
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    if(root.getObjectByName('Cygnes grove'))throw Error('Premature solar rig');
    planting.geometry.addEventListener('dispose',()=>plantingFreed++);
  }
  function checkBank(name){
    if(!planting)return;
    const trees=root.getObjectByName('Eiffel bank trees');
    if(trees!==planting || !trees.visible || trees.parent!==bank || trees.castShadow)
      throw Error('Wrong bank planting for '+name);
    const [u,v]=route.bridge_direction_xz,[ox,oz]=route.bridge_end_xz;
    const previous=camera.clone();
    camera.position.set(ox-123.13*u,5,oz-123.13*v);
    camera.up.set(0,1,0);
    camera.lookAt(camera.position.x+v,5,camera.position.z-u);
    Object.assign(camera,{left:-110,right:110,top:18,bottom:-18,near:75,far:860});
    camera.updateProjectionMatrix();
    const drops=scene.getObjectByName('visit-rain');
    if(drops)drops.visible=false;
    sample();
    let before,after;
    trees.visible=false;
    const plain=sample(data=>before=data);
    trees.visible=true;
    const dressed=sample(data=>after=data);
    const image=renderer.properties.get(trees.material).uniforms.crowns.value;
    if(!atlas){
      atlas=image;
      atlas.addEventListener('dispose',()=>atlasFreed++);
    }
    if(atlas!==image || dressed.calls!==plain.calls+1)throw Error('Bank atlas or draw changed');
    let pixels=0;
    for(let i=0;i<before.length;i+=4)if(Math.abs(before[i]-after[i])>5)pixels++;
    foliage.push({name,pixels});
    camera.copy(previous);
  }
  checkBank('day');
  // Long meshes can pass the sphere test even when the ironwork and
  // coping have no visible pixels in this orthographic road crop.
  const iron=root.getObjectByName('Cygnes deck girders');
  const lattice=root.getObjectByName('Bir-Hakeim railing');
  const coping=root.getObjectByName('Cygnes limestone coping');
  const batches=[iron,lattice,coping,planting].filter(Boolean),submitted=[];
  for(const batch of batches)batch.visible=false;
  const bare=sample();
  for(const batch of batches){
    batch.visible=true;
    batch.onBeforeRender=()=>submitted.push(batch.name);
  }
  const dry=sample();
  for(const batch of batches)delete batch.onBeforeRender;
  compareStrips();
  if(new Set(submitted).size!==submitted.length)throw Error('duplicate bridge draw');
  select.value='rain';
  select.dispatchEvent(new Event('change'));
  scene.getObjectByName('visit-rain').visible=false;
  const wet=sample();
  compareStrips();
  select.value='day';
  select.dispatchEvent(new Event('change'));
  const restored=sample();
  const {position,uv}=road.geometry.attributes,index=road.geometry.index;
  const vertices=[new T.Vector3(),new T.Vector3(),new T.Vector3()];
  const coords=[new T.Vector2(),new T.Vector2(),new T.Vector2()];
  let sides=0,flatFaces=0,maxAreaError=0;
  for(let i=0;i<(index?.count??position.count);i+=3){
    for(let j=0;j<3;j++){
      const id=index?index.getX(i+j):i+j;
      vertices[j].fromBufferAttribute(position,id).applyMatrix4(road.matrixWorld);
      coords[j].fromBufferAttribute(uv,id);
    }
    const [a,b,c]=vertices,[u,v,w]=coords;
    const cross=b.clone().sub(a).cross(c.clone().sub(a));
    if(!cross.lengthSq())continue;
    if(Math.abs(cross.y)<.001*cross.length()){
      const area=v.clone().sub(u).cross(w.clone().sub(u));
      maxAreaError=Math.max(maxAreaError,Math.abs(16*area/cross.length()-1));
      sides++;
    }else{
      for(let j=0;j<3;j++){
        if(coords[j].x!==Math.fround(vertices[j].x/4) || coords[j].y!==Math.fround(-vertices[j].z/4))
          throw Error('deck projection changed');
      }
      flatFaces++;
    }
  }
  let edge,freed=0,railFreed=0;
  if(lattice)for(const object of [lattice,lattice.geometry,lattice.material])
    object.addEventListener('dispose',()=>railFreed++);
  if(iron){
    for(const owned of [iron,iron.material,iron.geometry])
      owned.addEventListener('dispose',()=>freed++);
    const matrix=new T.Matrix4();
    iron.getMatrixAt(4,matrix);
    const target=new T.Vector3(0,-.8,0).applyMatrix4(matrix);
    camera.position.copy(new T.Vector3(0,-.8,5).applyMatrix4(matrix));
    camera.up.set(0,1,0);
    camera.lookAt(target);
    iron.visible=false;
    let before,after;
    const plain=sample(rgba=>before=rgba);
    iron.visible=true;
    const dressed=sample(rgba=>after=rgba);
    let changed=0;
    for(let i=0;i<before.length;i+=4){
      if(Math.max(...[0,1,2].map(c=>Math.abs(before[i+c]-after[i+c])))>=8)changed++;
    }
    edge={plain,dressed,changed};
  }
  const base=road.material;
  const links=new Float32Array(120);
  let variant,disposed=0;
  for(const name of ['sun','rain','sunset','night','night-rain','day']){
    select.value=name;
    select.dispatchEvent(new Event('change'));
    visit.draw(camera,links);
    checkBank(name);
    if(name==='sun' || name==='sunset'){
      if(!variant){
        variant=road.material;
        variant.addEventListener('dispose',()=>disposed++);
      }
      if(road.material===base || road.material!==variant || road.material.map!==base.map)
        throw Error('lost asphalt or solar variant');
      sample();
      compareStrips(true);
      if(planting){
        const ground=root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes');
        if(renderer.properties.get(ground.material).uniforms.crowns.value!==atlas)throw Error('Duplicate atlas');
      }
      visit.draw(camera);
      if(road.material!==base)throw Error('caster retained without detail');
      visit.draw(camera,links);
    }else if(road.material===variant)throw Error('caster retained outside sun');
  }
  stop.abort();
  if(planting && (plantingFreed!==1 || atlasFreed!==1 || planting.parent))throw Error('Bank planting disposal');
  if(lattice && (railFreed!==3 || lattice.parent))throw Error('railing disposal');
  if(iron && (freed!==3 || iron.parent))throw Error('deck panel disposal');
  if(disposed!==1)throw Error('solar variant disposal');
  renderer.dispose();
  return {flat,finished,bare,submitted,strips,crossings,foliage,expected:Boolean(lattice && content.has('walkAlbedo')),dry,wet,restored,edge,sides,flatFaces,maxAreaError};
}
if(process.argv[2]){
  const {withReplayBrowser}=await import('./recovery-browser.mjs');
  await withReplayBrowser(process.argv[2],async(tab,pin)=>{
    const result=await tab.evaluate('('+probe.toString()+')('+JSON.stringify(pin)+')');
    console.log(result);
    const {flat,dry,wet,restored}=result;
    if(result.expected){
      assert.equal(result.foliage.length,7);
      assert(result.foliage.every(row=>row.pixels>100));
      assert.equal(result.foliage[0].pixels,result.foliage.at(-1).pixels);
      assert.equal(result.strips.length,6);
      assert.equal(result.crossings.length,4);
      for(const row of result.crossings){
        assert.equal(row.outside+row.gaps,0);
        assert.equal(row.stripes,22);
        assert(row.painted>600);
      }
      for(const {side,changed} of result.strips)assert(side===8.46?changed===0:changed>30000);
    }
    assert(result.sides>0 && result.flatFaces>0 && result.maxAreaError<.001);
    if(result.edge){
      const {plain,dressed}=result.edge;
      assert.equal(dressed.calls,plain.calls+1);
      assert(result.edge.changed>32768);
    }
    assert(dry.spread>flat.spread+3 && wet.spread>2);
    assert(wet.mean<dry.mean);
    assert.equal(result.finished.calls,flat.calls);
    assert.equal(result.bare.calls,flat.calls);
    assert.deepEqual(result.bare,result.finished);
    assert.deepEqual(dry,{...result.bare,calls:flat.calls+result.submitted.length});
    assert.deepEqual(restored,dry);
  });
}
