// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import test from 'node:test';
import {InstancedBufferGeometry, Matrix4, MeshLambertMaterial, ShaderLib, Vector3} from 'three';
import {branchRings} from './branch-rings.mjs';
import {affineColumns,affineFoliage} from './forest-foliage.mjs';
import {packedLayout,roofSpan,singleView} from './forest-packing.mjs';
import {forestPages,forestBatch} from './forest-pages.mjs';
import {fadeMaterial} from './forest-transition.mjs';

const line = (n,path='/0',knot=0)=>({path,knot,
  points:Array.from({length:n},(_,i)=>new Vector3(i,2*i,0)),radii:Array(n).fill(.03)});

test('pin retained forks in either order and split for radius as well as position',()=>{
  const a=line(8), b=line(3,'/0/1',3);
  assert.deepEqual(branchRings([b,a],.01),[[0,2],[0,3,7]]);
  b.radii[1]+=.011;
  assert.deepEqual(branchRings([b,a],.01)[0],[0,1,2]);
  b.radii[1]=.036;
  b.points[1].z=.006;
  assert.deepEqual(branchRings([a,b],.01)[1],[0,1,2]);
  assert.throws(()=>branchRings([b],.1));
  assert.throws(()=>branchRings([a,a],.1));
  assert.throws(()=>branchRings([a,line(2,'/0/1',8)],.1));
  for (const e of [-1,0,Infinity,NaN]) assert.throws(()=>branchRings([a],e));
});

test('interpolated branch centres and taper stay within the requested error',()=>{
  const a=line(93);
  for (const [i,p] of a.points.entries()) {
    p.z=Math.sin(.17*i);
    a.radii[i]+=.02*Math.cos(.67*i);
  }
  for (const error of [.0002,.12,1,4]) {
    const [rows]=branchRings([a],error);
    assert.equal(rows[0],0);
    assert.equal(rows.at(-1),92);
    for (let j=1; j<rows.length; j++) {
      const lo=rows[j-1],hi=rows[j];
      assert(hi>lo);
      for (let k=lo; k<hi; k+=.25) {
        const t=(k-lo)/(hi-lo),q=Math.floor(k);
        const point=new Vector3().lerpVectors(a.points[lo],a.points[hi],t);
        const truth=new Vector3().lerpVectors(a.points[q],a.points[q+1],k-q);
        const r=a.radii[lo]*(1-t)+a.radii[hi]*t;
        const radius=a.radii[q]*(1-k+q)+a.radii[q+1]*(k-q);
        assert(point.distanceTo(truth)+Math.abs(radius-r)<=error+1e-10);
      }
    }
  }
});

test('three affine columns round-trip nonuniform scales and compose with the coverage mask',()=>{
  const matrices=new Float32Array(2*16);
  new Matrix4().makeRotationY(.8).scale(new Vector3(3,.5,2)).setPosition(-1,15,7).toArray(matrices);
  new Matrix4().makeTranslation(52,-5,9).toArray(matrices,16);
  const c=affineColumns(matrices);
  const g=new InstancedBufferGeometry(),material=new MeshLambertMaterial({vertexColors:true});
  const coverage={value:.5};
  fadeMaterial(material,coverage);
  const key=material.customProgramCacheKey();
  affineFoliage(g,material,c,new Float32Array(6));
  assert.notEqual(material.customProgramCacheKey(),key);
  assert.equal(g.instanceCount,2);
  assert.equal(c.byteLength,96);
  for (let i=0; i<2; i++) {
    const [x,y,z]=['axisX','axisY','axisZ'].map(k=>g.attributes[k]);
    const a=[x,y,z];
    const rebuilt=[...a.flatMap(v=>[v.getX(i),v.getY(i),v.getZ(i),0]),x.getW(i),y.getW(i),z.getW(i),1];
    assert.deepEqual(rebuilt,Array.from(matrices.subarray(i*16,i*16+16)));
  }
  const shader={uniforms:{},vertexShader:ShaderLib.lambert.vertexShader,fragmentShader:ShaderLib.lambert.fragmentShader};
  material.onBeforeCompile(shader);
  assert.equal(shader.uniforms.treeCoverage,coverage);
  assert.match(shader.vertexShader,/mat4 instanceMatrix/);
  assert.match(shader.fragmentShader,/forestRank/);
  matrices[3]=.1;
  assert.throws(()=>affineColumns(matrices));
  assert.throws(()=>affineColumns(new Float32Array(15)));
  assert.throws(()=>affineFoliage(g,material,c,new Float32Array(3)));
});

const entry = {offset:0,position:[0,0,0],height:2,radius:1,bottom:0,yaw:0,variation:1,
  palette:[[244,95,21],[0,255,0],[21,52,239]]};
test('aligned packed layers preserve every view and fit a 2,000-tree atlas in 80 MiB',()=>{
  const list=Array.from({length:2000},(_,i)=>({...entry,height:i+1}));
  const {slots,firstSmall,layers,large}=packedLayout(list);
  assert.deepEqual([firstSmall,layers,large],[12,15,1024]);
  assert.equal(slots[1999],0);
  assert.equal(slots[975],-1);
  const occupied=new Set();
  for (const id of slots) for (let v=0;v<3;v++) {
    const k=3*(id<0 ? -1-id : id)+v;
    const capacity=id<0 ? 1024 : 256;
    const layer=Math.floor(k/capacity)+(id<0 ? firstSmall : 0);
    assert(layer<layers && (layer<firstSmall)===(id>=0));
    occupied.add(layer+':'+k%capacity);
  }
  assert.equal(occupied.size,6000);
  const images=forestPages(new Uint8Array(12288),list,'packed');
  assert.equal(images.bytes,83886060);
  images.texture.dispose();
  for (const n of [1,85,86,170,171,250,450,1490,2000]) {
    const p=packedLayout(list.slice(0,n));
    assert.equal(new Set(p.slots).size,n);
    assert(p.layers<=Math.ceil(3*n/256));
  }
  assert.throws(()=>packedLayout([]));
  assert.throws(()=>packedLayout([{height:NaN,radius:1}]));
});

test('mixed pages match the full texture or its independently downsampled colour on layer boundaries',()=>{
  const count=345;
  const list=Array.from({length:count},(_,i)=>({...entry,offset:12288*i,height:i+1}));
  const pixels=new Uint8Array(count*12288);
  for (const [i,e] of list.entries()) for (let v=0; v<3; v++)
    pixels[e.offset+4096*v+64*16+18]=(v<<6)+1+i%15;
  const mixed=forestPages(pixels,list,'packed');
  const pages=[forestPages(pixels,list,64),forestPages(pixels,list,32)];
  for (const [i,code] of mixed.layout.slots.entries()) for (let v=0; v<3; v++) {
    const compact=code<0, down=compact ? 2 : 1;
    const pixel=(page,slot,base)=>{
      const {width,data}=page.texture.image, n=width*down/64;
      const layer=base+Math.floor(slot/n/n);
      const x=((slot%n)*64+18)/down,y=(Math.floor(slot/n)%n*64+16)/down;
      const address=4*((layer*width+y)*width+x);
      return data.slice(address,address+4);
    };
    const source=pixel(pages[+compact],3*i+v,0);
    assert(source[3]);
    assert.deepEqual(pixel(mixed,3*(compact?-1-code:code)+v,compact?mixed.layout.firstSmall:0),source);
  }
  for (const p of [...pages,mixed]) p.texture.dispose();
});

test('conservative support fits rotated roofs and static projections skip the blending path',()=>{
  const pixels=new Uint8Array(12288);
  pixels[8192+32*64+33]=1;
  assert.equal(roofSpan(pixels,8192),1);
  pixels[8192+8*64+10]=1;
  const side=roofSpan(pixels,8192);
  assert(Math.abs(side-Math.hypot(6.5,6.5)/8)<=Number.EPSILON);
  pixels[8192]=1;
  assert.equal(roofSpan(pixels,8192),Math.SQRT2);
  assert(!singleView(1,1,Math.SQRT2,0,0,0));
  assert(!singleView(0,1,1,Math.PI/4,0,0));
  assert(!singleView(0,1,1,0,1,.25));
  assert(!singleView(0,1,1,0,.5,0));
  const entries=[entry,{...entry,yaw:Math.PI/4},entry,entry];
  const pages=forestPages(pixels,entries,'packed');
  const b=forestBatch(entries,pages,{},true);
  const eye=new Vector3(0,1,5);
  assert.equal(b.select([0,1,2,3],new Map([[2,{coverage:.5}],[3,{coverage:1}]]),eye),3);
  const [fast,blend]=b.mesh.children;
  assert.equal(b.single,1);
  assert.equal(blend.geometry.instanceCount,2);
  assert.equal(blend.geometry.attributes.phase.getX(1),.5);
  assert.equal(b.select([0,1,2],new Map(),new Vector3(0,6,0)),3);
  assert.equal(b.single,3);
  assert(fast.visible && !blend.visible);
  assert.equal(b.select([],new Map(),eye),0);
  assert(!fast.visible && !blend.visible);
  let disposed=0;
  pages.texture.addEventListener('dispose',()=>disposed++);
  b.dispose();
  assert.equal(disposed,1);
});
