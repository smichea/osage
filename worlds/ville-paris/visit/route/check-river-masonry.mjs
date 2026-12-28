// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {surfaceTile} from '../../../../crates/osage-procedural/web/surface.mjs';
import {finish} from '../../../../crates/osage-procedural/web/surface-recipes.mjs';
import {bankProfile,bankRecipe,riverMasonry} from './river-masonry.mjs';

// The same topology as the bank, including a short straight, open ends
// and the terminal face whose first edge goes up the wall.
function fixture() {
  const pos=[], index=[];
  function quad(...points) {
    const n=pos.length/3;
    pos.push(...points.flat());
    index.push(n,n+1,n+2,n,n+2,n+3);
  }
  let s=0;
  for (let i=0; i<25; ++i) {
    const e=s+(i===13?1.27:9);
    quad([0,0,s],[0,0,e],[20,0,e],[20,0,s]);
    quad([0,-5.5,s],[0,-5.5,e],[0,0,e],[0,0,s]);
    s=e;
  }
  quad([0,-5.5,s],[0,0,s],[20,0,s],[20,-5.5,s]);
  return new T.BufferGeometry().setIndex(index)
    .setAttribute('position',new T.Float32BufferAttribute(pos,3))
    .setAttribute('color',new T.Float32BufferAttribute(pos.map(()=>.5),3));
}

test('the open profile preserves every seam, original position and water contact',()=>{
  const source=fixture(), before=source.clone();
  const {grass,wall}=bankProfile(source,-5.3);
  assert.deepEqual(source.index.array,before.index.array);
  assert.deepEqual(source.attributes.position.array,before.attributes.position.array);
  assert.deepEqual(grass.attributes.position.array,source.attributes.position.array);
  assert.equal(grass.index.count,25*6);
  assert(grass.index.array.every(v=>v%8<4));
  const {position,uv,normal}=wall.attributes, last=source.attributes.position.getZ(201);
  const a=new T.Vector3(), b=new T.Vector3(), c=new T.Vector3();
  const ends=new Set(), contacts=new Set(), seams=new Map();
  for(let i=0; i<position.count; ++i) {
    a.fromBufferAttribute(position,i);
    b.fromBufferAttribute(normal,i);
    assert(Math.abs(b.length()-1)<1e-5);
    const u=uv.getX(i),v=uv.getY(i);
    assert(Number.isFinite(u) && Number.isFinite(v));
    if(i>=position.count-16) {
      ends.add(b.x>.99?'terminal':b.z<-.99?'start':'other');
      continue;
    }
    const key=a.toArray().join(',');
    const entry=[u,v];
    if(seams.has(key)) assert.deepEqual(seams.get(key),entry);
    seams.set(key,entry);
    if(a.y<-.3) {
      assert(a.x===0 || a.z===last);
      assert(Math.abs(5.2*u-a.z-a.x)<.0001);
      assert(Math.abs(1.92*v-(a.y-.08))<.0001);
      if(Math.abs(a.y+5.3)<1e-5) contacts.add(u);
    }
  }
  assert.deepEqual(ends,new Set(['start','terminal']));
  assert(contacts.size>26);
  for(let i=0; i<wall.index.count; i+=3) {
    a.fromBufferAttribute(position,wall.index.getX(i));
    b.fromBufferAttribute(position,wall.index.getX(i+1));
    c.fromBufferAttribute(position,wall.index.getX(i+2));
    assert(b.sub(a).cross(c.sub(a)).lengthSq()>1e-12);
  }
});

test('reject disconnected, unbounded and incompatible sources',()=>{
  for (const edit of [
    g=>g.attributes.position.setZ(8,2),
    g=>g.attributes.position.setZ(1,NaN),
    g=>g.attributes.position.setY(4,-9),
    g=>g.attributes.position.setX(7,1),
    g=>g.attributes.position.setY(202,1),
    g=>g.attributes.position.setX(203,2),
    g=>g.index.setX(3,3),
    g=>g.addGroup(0,6),
    g=>g.setDrawRange(6,100),
    g=>g.scale(1,1,50),
  ]) {
    const g=fixture();
    edit(g);
    assert.equal(bankProfile(g,-5.3),undefined);
  }
  for(const water of [NaN,-.1,-5.6]) assert.equal(bankProfile(fixture(),water),undefined);
});

test('one bake per bank, cancellation and ownership across preset changes',async t=>{
  const workers=[];
  const old=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(old) Object.defineProperty(globalThis,'Worker',old);
    else delete globalThis.Worker;
  });
  globalThis.Worker=class {
    postMessage(data){this.data=data; workers.push(this);}
    terminate(){this.terminated=true;}
    async complete(){
      const {recipe,size}=this.data;
      this.onmessage({data:surfaceTile(recipe,size)});
      await Promise.resolve();
    }
  };
  const shared=new T.MeshStandardMaterial({metalness:.15,side:T.DoubleSide});
  const source=fixture(), bank=new T.Mesh(source,shared);
  const tower=new T.Mesh(new T.BoxGeometry(),shared), river=new T.Object3D();
  bank.position.y=-.7;
  river.position.y=-6;
  let refresh=0;
  const start=signal=>riverMasonry(bank,river,{capabilities:{getMaxAnisotropy:()=>8}},'full',signal,()=>refresh++);
  const cancel=new AbortController();
  start(cancel.signal).active(true);
  cancel.abort();
  assert(workers[0].terminated);
  await workers[0].complete();
  assert.equal(bank.children.length,0);
  assert(bank.geometry===source);
  const owner=new AbortController(), layer=start(owner.signal);
  layer.active(true);
  layer.active(false);
  assert.deepEqual(workers[1].data,{recipe:bankRecipe,size:512});
  await workers[1].complete();
  assert.equal(refresh,0);
  assert(bank.geometry===source);
  const wall=bank.getObjectByName('River masonry');
  assert(!wall.visible);
  layer.active(true);
  assert(wall.visible && bank.geometry!==source);
  assert(tower.material===shared && bank.material===shared && !shared.map);
  assert(wall.material.bumpMap===wall.material.roughnessMap);
  const resources=[bank.geometry,wall.geometry,wall.material,wall.material.map,wall.material.bumpMap];
  const disposed=[];
  for(const r of resources) r.addEventListener('dispose',()=>disposed.push(r));
  source.addEventListener('dispose',()=>assert.fail('Disposed borrowed geometry'));
  shared.addEventListener('dispose',()=>assert.fail('Disposed shared material'));
  layer.active(false);
  layer.active(true);
  assert.equal(workers.length,2);
  assert.equal(disposed.length,0);
  owner.abort();
  layer.dispose();
  assert.equal(disposed.length,resources.length);
  assert.equal(new Set(disposed).size,resources.length);
  assert(bank.geometry===source && !bank.children.length);
});

test('an idle automatic wall releases the maps and restores the same finish on return',t=>{
  const old=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(old)Object.defineProperty(globalThis,'Worker',old);
    else delete globalThis.Worker;
  });
  const jobs=[],dirty=[];
  globalThis.Worker=class {
    postMessage({recipe,size}) {
      const deliver=this.onmessage;
      jobs.push(()=>deliver({data:surfaceTile(recipe,size)}));
    }
    terminate(){}
  };
  const shared=new T.MeshStandardMaterial(),source=fixture();
  const bank=new T.Mesh(source,shared),river=new T.Object3D();
  river.position.y=-5.3;
  const owner=new AbortController();
  const renderer={initTexture(){},capabilities:{getMaxAnisotropy:()=>1}};
  const layer=riverMasonry(bank,river,renderer,'auto',owner.signal,(value=true)=>dirty.push(value));
  t.after(()=>owner.abort());
  layer.active(true);
  layer.advance();
  jobs[0]();
  layer.advance();
  assert.equal(bank.children.length,0);
  layer.advance();
  const wall=bank.getObjectByName('River masonry'),initial=wall.material.map;
  assert.equal(wall.material.bumpScale,0);
  let freed=0;
  initial.addEventListener('dispose',()=>freed++);
  wall.material.bumpMap.addEventListener('dispose',()=>freed++);
  layer.active(false);
  for(let i=0;i<23;i++)layer.advance();
  assert.equal(freed,0);
  layer.advance();
  assert.equal(freed,2);
  assert(!wall.visible && !wall.material.map && !wall.material.bumpMap);
  layer.active(true);
  assert(bank.geometry===source && !wall.visible);
  layer.advance();
  jobs[1]();
  layer.advance();
  layer.advance();
  assert(wall.visible && bank.geometry!==source);
  assert(wall.material.map!==initial && !shared.map);
  assert(Buffer.from(wall.material.map.image.data).equals(initial.image.data));
  assert.deepEqual(dirty,[true,true]);
  const {reliefMetres}=finish(bankRecipe), {map,version}=wall.material;
  for(let i=0;i<=6;i++) {
    assert(Math.abs(wall.material.bumpScale-reliefMetres*i/6)<1e-12);
    assert.equal(wall.material.map,map);
    assert.equal(wall.material.version,version);
    layer.advance();
  }
  assert.deepEqual(dirty,[true,true,...Array(6).fill(false)]);
  owner.abort();
  assert(bank.geometry===source && !bank.children.length);
});
