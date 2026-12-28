// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {columnProfile,columnLayout,columnProjection,viaductProfiles} from './viaduct-profiles.mjs';

// A small subset of the pinned vertex layout. Keep the unreferenced
// centre bay in the position stream, as in the arch variant.
function fixture() {
  const pos=new T.BufferAttribute(new Float32Array(8352*3),3);
  const indices=[0,1,2];
  for(let i=0;i<6;i++) {
    const j=2736+72*i, x=Math.floor(i/2)*6.58+4.2, z=3.1*(i%2?1:-1);
    for(const [k,[dx,dz]] of [[1,-1],[1,1],[-1,1],[-1,-1]].entries()) {
      pos.setXYZ(j+k,x+.17555*dx,0,z+.16*dz);
      pos.setXYZ(j+7-k,x+.17555*dx,5.2,z+.16*dz);
    }
    if(i===2 || i===3)continue;
    for(let k=j;k<j+72;k+=4)indices.push(k,k+1,k+2,k,k+2,k+3);
  }
  const geo=new T.BufferGeometry().setAttribute('position',pos).setIndex(indices);
  const iron=new T.Mesh(geo,new T.MeshStandardMaterial({name:'iron'}));
  const overhead=new T.BufferAttribute(new Float32Array(240*3),3);
  for(let i=0;i<10;i++){
    const k=24*i;
    overhead.setXYZ(k,3*i+3,5.1+.01*i,-3.8);
    overhead.setXYZ(k+1,3*i+3,5.1+.01*i,3.8);
    overhead.setXYZ(k+2,3*i,5.1,3.8);
    overhead.setXYZ(k+3,3*i,5.1,-3.8);
  }
  const deck=new T.Mesh(new T.BufferGeometry().setAttribute('position',overhead));
  const group=new T.Group();
  group.add(iron,deck);
  group.position.set(123,4,-21);
  group.rotateY(.39);
  group.updateMatrixWorld();
  return {iron,deck};
}

test('retained triangles and missing bays are determined by the index',()=>{
  const {iron}=fixture(), {matrices,retained}=columnLayout(iron);
  assert.deepEqual(retained,[0,1,2]);
  assert.equal(matrices.length,4);
  for(const [i,m] of matrices.entries()){
    const p=new T.Vector3().setFromMatrixPosition(m);
    assert(Math.abs(p.x-(i<2?4.2:17.36))<.0001);
    assert(Math.abs(p.z-(i%2?3.1:-3.1))<.0001);
    assert(m.determinant()>0);
  }
  iron.geometry.index.array[3]=0;
  assert.equal(columnLayout(iron),undefined);
  assert.equal(columnLayout(undefined),undefined);
});

test('every indexed face has area and every level reaches the same deck',()=>{
  const sizes=[];
  for(let i=0;i<4;i++){
    const g=columnProfile(i),{position,normal,color}=g.attributes;
    g.computeBoundingBox();
    assert(Math.abs(g.boundingBox.min.y+.028)<1e-6);
    assert(Math.abs(g.boundingBox.max.y-5.2)<1e-6);
    const v=j=>new T.Vector3().fromBufferAttribute(position,g.index.getX(j));
    for(let k=0;k<g.index.count;k+=3)
      assert(new T.Triangle(v(k),v(k+1),v(k+2)).getArea()>1e-9);
    assert.equal(position.count,normal.count);
    assert.equal(position.count,color.count);
    assert(normal.array.every(Number.isFinite));
    sizes.push(g.index.count);
    g.dispose();
  }
  assert.deepEqual(sizes.map(n=>n/3),[3812,1124,244,200]);
});

test('the distant profile retains the collars at the same elevations as the near views',()=>{
  assert.equal(columnProjection('light'),'mean');
  assert.equal(columnProjection('full'),'radial');
  for(let i=0;i<4;i++){
    const g=columnProfile(i),p=g.attributes.position;
    for(const [y,x,z] of [[1.14,.186,.186],[3.726,.253,.223],[5.01,1.604,.307]]){
      let found=false;
      for(let j=0;j<p.count;j++){
        if(Math.abs(p.getY(j)-y)<1e-5 && Math.abs(p.getX(j)-x)<1e-5 &&
           Math.abs(p.getZ(j)-z)<1e-5)found=true;
      }
      assert.equal(found,i!==3);
    }
    g.dispose();
  }
});

test('only upright retained solids supply their recessed world footprints',()=>{
  const {iron,deck}=fixture();
  const layer=viaductProfiles(iron,{extensions:{has:()=>false}},'full',deck);
  try{
    const supports=[],parts=layer.blockers(supports);
    assert.equal(supports.length,4);
    for(const [j,loop] of supports.entries()){
      assert(loop instanceof Float64Array);
      assert.equal(loop.length,42);
      assert(Math.abs(loop[0]-3.972)<1e-6 && Math.abs(loop[1]-4.292)<1e-6);
      const local=parts[j+2].matrix.clone().invert();
      const points=[];
      for(let k=2;k<loop.length;k+=2){
        const {x,z}=new T.Vector3(loop[k],loop[0],loop[k+1]).applyMatrix4(local);
        points.push([Math.round(x*1000),Math.round(z*1000)]);
      }
      assert.equal(new Set(points.map(p=>p.join(','))).size,20);
      assert.deepEqual(points.slice(0,6),[[-370,370],[-316,370],[-292,342],[292,342],[316,370],[370,370]]);
    }
    iron.parent.rotateX(.01);
    const tilted=[];
    assert.equal(layer.blockers(tilted).length,parts.length);
    assert.deepEqual(tilted,[]);
  }finally{layer.dispose();}
});

for (const multi of [true,false])test('placement, switch and release with multi-draw '+multi,()=>{
  const {iron,deck}=fixture(), source=iron.geometry, oldIndex=source.index.array.slice();
  const {matrices}=columnLayout(iron);
  const layer=viaductProfiles(iron,{extensions:{has:()=>multi}},'light',deck);
  assert(layer);
  const [mesh,beams]=iron.children;
  assert(!mesh.visible && !beams.visible);
  const snapshots=layer.blockers();
  assert.equal(snapshots.length,matrices.length+2);
  layer.active(true);
  assert(mesh.visible && beams.visible && mesh.castShadow && beams.castShadow);
  assert.equal(iron.geometry.index.count,3);
  assert.equal(snapshots[0].geometry,iron.geometry);
  assert.equal(snapshots[1].geometry,beams.geometry);
  for(const [i,matrix] of matrices.entries()){
    const copy=snapshots[i+2];
    copy.updateWorldMatrix(true,false);
    assert.deepEqual(copy.matrixWorld,new T.Matrix4().multiplyMatrices(iron.matrixWorld,matrix));
  }
  let released=0;
  for(const obj of [iron.geometry,mesh,mesh.material,beams.geometry,snapshots[2].geometry])
    obj.addEventListener('dispose',()=>released++);
  source.addEventListener('dispose',()=>assert.fail('The authored geometry belongs to the scene'));
  layer.active(false);
  assert.equal(iron.geometry,source);
  assert(!mesh.visible && !beams.visible);
  layer.active(true);
  layer.dispose();
  assert.equal(iron.children.length,0);
  assert.equal(released,5);
  assert.equal(iron.geometry,source);
  assert.deepEqual(source.index.array,oldIndex);
});

test('paint mask excludes the entire plinth on every displayed column profile',()=>{
  for(const level of [0,1,2]){
    const plain=columnProfile(level),coated=columnProfile(level,true);
    const {osageSkyGloss:mask,position,color}=coated.attributes;
    assert.equal(plain.attributes.osageSkyGloss,undefined);
    assert.deepEqual(coated.index.array,plain.index.array);
    assert.deepEqual(position.array,plain.attributes.position.array);
    assert.deepEqual(color.array,plain.attributes.color.array);
    assert.equal(mask.count,position.count);
    assert(mask.normalized && mask.array.includes(0) && mask.array.includes(255));
    for(let i=0;i<mask.count;i++){
      const stone=color.getX(i)>color.getZ(i);
      assert.equal(mask.getX(i),stone?0:1);
      if(stone)assert(position.getY(i)<.331);
    }
    const ids=coated.index.array;
    for(let i=0;i<ids.length;i+=3){
      assert.equal(mask.getX(ids[i]),mask.getX(ids[i+1]));
      assert.equal(mask.getX(ids[i]),mask.getX(ids[i+2]));
    }
    plain.dispose();
    coated.dispose();
  }
});

for(const multi of [true,false])test('paint coverage with batching enabled='+multi,()=>{
  const {iron,deck}=fixture();
  const layer=viaductProfiles(iron,{extensions:{has:()=>multi}},'light',deck,{paintMask:true});
  const [columns,beams]=iron.children;
  assert.equal(columns.material,layer.material);
  assert.equal(beams.material,layer.material);
  const mask=columns.geometry.attributes.osageSkyGloss;
  assert(mask.normalized && mask.array.includes(0) && mask.array.includes(255));
  assert(beams.geometry.attributes.osageSkyGloss.array.every(v=>v===255));
  layer.dispose();
});

test('the opening follows the world placement and grade and declines incompatible transforms',()=>{
  const {iron,deck}=fixture(),parent=iron.parent;
  const read=()=>{
    parent.updateMatrixWorld();
    const layer=viaductProfiles(iron,{extensions:{has:()=>true}},'full',deck,{paintMask:true,shelter:true});
    try {return layer.shelter;} finally {layer.dispose();}
  };
  for(const scale of [1,2]){
    parent.scale.set(scale,1.5,scale);
    const {centres,halfWidth}=read();
    assert.equal(centres.length,11);
    assert.ok(Math.abs(halfWidth-3.8*scale)<1e-6);
    centres.forEach((v,i)=>{
      const expected=new T.Vector3(i*3,5.1+.01*Math.max(i-1,0),0).applyMatrix4(parent.matrixWorld);
      assert.ok(v.distanceTo(expected)<1e-6);
    });
  }
  parent.scale.set(2,1,1);
  assert.equal(read(),undefined);
  parent.scale.setScalar(1);
  parent.rotateX(.01);
  assert.equal(read(),undefined);
});
