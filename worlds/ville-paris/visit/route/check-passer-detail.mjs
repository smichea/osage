// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {detailTier,primitiveIndices} from './passer-detail.js';

const table=(...indices)=>{
  const bytes=new ArrayBuffer(4*indices.length), data=new DataView(bytes);
  indices.forEach((v,i)=>data.setUint32(4*i,v,true));
  return bytes;
};
const spec={mesh:0,primitive:1,start:0,count:3,vertices:3};
assert.deepEqual([...primitiveIndices(table(2,0,1),[spec]).get('0/1').indices],[2,0,1]);
for(const [bytes,rows] of [[table(3,0,1),[spec]],[table(0,1),[spec]],
  [table(2,1,0,1),[spec]],[table(0,1,2),[{...spec,start:1}]],
  [table(0,1,2,0,1,2),[spec,{...spec,start:3}]]]) {
  assert.throws(()=>primitiveIndices(bytes,rows));
}
assert.equal(detailTier('full',1),'coarse');
assert.equal(detailTier('coarse',1.5),'full');
assert.equal(detailTier('full',1.2),'full');
assert.equal(detailTier('coarse',1.2),'coarse');

// Pass a locally cooked --lod manifest for an independent check using the
// ordinary loader, rig, clips and cloned Three.js meshes. No WebGL is required.
if(process.argv[2]) {
  const THREE=await import('three');
  const {installDistrictWalkers}=await import('./district-walkers.js');
  const path=process.argv[2],store=dirname(dirname(path));
  const {files}=JSON.parse(await readFile(path));
  const reads=new Map();
  async function bytes(name) {
    const data=await readFile(join(store,files[name].path));
    assert.equal(createHash('sha256').update(data).digest('hex'),files[name].sha256);
    reads.set(name,1+(reads.get(name)??0));
    return data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength);
  }
  const catalogue=JSON.parse(new TextDecoder().decode(await bytes('districtWalkers')));
  assert.equal(catalogue.lod.version,1);
  // Only geometry is exercised here. Three receives the original verified image
  // bytes, with a bitmap stand-in for Node's missing browser image decoder.
  globalThis.self=globalThis;
  globalThis.createImageBitmap=async()=>({width:1,height:1,close(){}});
  globalThis.ProgressEvent??=class extends Event {
    constructor(type,props){super(type);Object.assign(this,props);}
  };
  const camera=new THREE.PerspectiveCamera(64,1,.1,900);
  const meshes=root=>{
    const found=[];
    root.traverse(n=>{if(n.isSkinnedMesh) found.push(n);});
    return found;
  };
  async function run(legacy) {
    const held=Promise.withResolvers(),errors=[];
    const content={json:async()=>legacy ? {...catalogue,lod:undefined} : catalogue,
      sha256:k=>files[k]?.sha256,has:k=>Object.hasOwn(files,k),
      async file(k){if(k.startsWith('district/lod/')) await held.promise;return bytes(k);}};
    const scene=new THREE.Scene(),abort=new AbortController();
    let publish;
    const view=installDistrictWalkers({onDistrictWalker:cb=>publish=cb},content,scene,abort.signal,e=>errors.push(e),true);
    const row=z=>({look:0n,tick:1n,pose:{translation:{x:0,y:0,z}}});
    const until=async predicate=>{
      const started=performance.now();
      while(!predicate()) {
        assert.deepEqual(errors,[]);
        assert(performance.now()-started<10000,'model readiness timed out');
        await delay(5); view.draw(camera,720);
      }
    };
    publish(1n,row(-30));publish(2n,row(-3));publish(3n,row(-3));
    await until(()=>scene.children.length===3);
    publish(3n); // Late index bytes cannot resurrect this admission.
    held.resolve();
    await until(()=>legacy || view.sample().every(s=>s.lodReady));
    assert.equal(scene.children.length,2);
    const far=meshes(scene.getObjectByName('district-passer/1'));
    const near=meshes(scene.getObjectByName('district-passer/2'));
    assert(far.length>1);assert.equal(far.length,near.length);
    const bones=far.map(m=>m.skeleton),material=far.map(m=>m.material);
    for(let i=0;i<far.length;i++) {
      const pair=far[i].userData.districtGeometry;
      assert.equal(near[i].userData.districtGeometry,pair);
      assert.equal(near[i].geometry,pair.full);
      assert.equal(far[i].geometry,legacy?pair.full:pair.coarse);
      assert.notEqual(far[i].skeleton,near[i].skeleton);
      assert.equal(far[i].material,near[i].material);
      if(!legacy) {
        assert.notEqual(pair.full.index,pair.coarse.index);
        for(const key of Object.keys(pair.full.attributes)) assert.equal(pair.full.attributes[key],pair.coarse.attributes[key]);
        for(const key of ['uv','skinWeight','skinIndex']) assert(pair.coarse.getAttribute(key));
        if(far[i].name.toLowerCase().startsWith('superhero_')) assert(pair.coarse.getAttribute('fabric'));
      }
    }
    await delay(50);view.draw(camera,720);
    const phase=view.sample()[0];
    camera.position.z=-27; view.draw(camera,720);
    const promoted=view.sample()[0];
    assert.equal(promoted.id,phase.id); assert.equal(promoted.clip,phase.clip);
    assert.equal(promoted.lod,'full');
    const mixerDelta=promoted.clipTime-phase.clipTime;
    assert(Math.abs(promoted.actionTime-phase.actionTime-mixerDelta)<1e-8);
    for(let i=0;i<far.length;i++) {
      assert.equal(far[i].geometry,far[i].userData.districtGeometry.full);
      assert.equal(far[i].skeleton,bones[i]);assert.equal(far[i].material,material[i]);
    }
    publish(1n);publish(1n,row(-30));
    await until(()=>scene.children.length===2);
    const fresh=meshes(scene.getObjectByName('district-passer/1'));
    assert.notEqual(fresh[0],far[0]);assert.notEqual(fresh[0].skeleton,bones[0]);
    assert.equal(fresh[0].userData.districtGeometry.full,far[0].userData.districtGeometry.full);
    abort.abort();assert.equal(scene.children.length,0);assert.equal(publish,undefined);
    assert.deepEqual(errors,[]);
  }
  await run(false);
  const sidecars=[...reads].filter(([key])=>key.startsWith('district/lod/'));
  assert.equal(sidecars.length,2);assert(sidecars.every(([,count])=>count===1));
  await run(true);
  for(const [key,count] of sidecars) assert.equal(reads.get(key),count);
  console.log('Two cloned rigs, independent detail selection, unchanged skin attributes and phase, clean readmission and legacy fallback passed.');
}
