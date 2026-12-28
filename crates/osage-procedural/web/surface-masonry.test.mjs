// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {finish,limestoneJoints} from './surface-recipes.mjs';
import {useMasonryColour} from './surface-masonry.mjs';
import {surfaceMaps,usePairedChannels,useSurfacePlane} from './surface-maps.mjs';
import {surfacePlane} from './surface.mjs';
import {useMetricRelief} from './surface-relief.mjs';
import {surfaceCellView,surfaceView} from './surface-view.mjs';

const stone={version:1,material:'limestone',room:127,surface:0};

test('packed joint addresses match the physical gaps of the recipe, including negative UVs',()=>{
  const level={colour:new Uint8Array(4),relief:new Uint8Array(2)};
  assert.deepEqual(limestoneJoints({...stone,version:2}),limestoneJoints(stone));
  for(const recipe of [stone,{...stone,version:2},{...stone,room:0xffffffff},{...stone,surface:1}]) {
    const {words,key}=limestoneJoints(recipe),style=finish(recipe);
    assert.equal(words.byteLength,16);
    assert.equal(key,style.key);
    const height=(x,y)=>{
      style.sample(style,x,y,2,level,0);
      return level.relief[0];
    };
    for(let row=-8;row<8;row++)for(let col=-8;col<8;col++) {
      const shifts=words[(row&7)>>1]>>>((row&1)*16);
      const shift=((shifts>>>((col&7)*2))&3)-1;
      assert(Math.abs(shift)<=1);
      const x=col*128-(row&1)*64+shift*16,y=row*128+64;
      assert(height(x,y)<100);
      assert(height(x-12,y)>100 && height(x+12,y)>100);
    }
  }
});

function program(m) {
  const shader={...T.ShaderLib.standard,uniforms:{}};
  m.onBeforeCompile(shader);
  return shader;
}

test('masonry shares programs across seeds while keeping the layout of each wall',()=>{
  const m=new T.MeshStandardMaterial(),prior=m.customProgramCacheKey();
  const restore=useMasonryColour(m,stone),key=m.customProgramCacheKey();
  assert.notEqual(key,prior);
  assert.throws(()=>useMasonryColour(m,stone),TypeError);
  const a=program(m);
  assert.equal(a.uniforms.osageStoneKey.value,finish(stone).key);
  assert.deepEqual(a.uniforms.osageJoints.value,limestoneJoints(stone).words);
  const other=new T.MeshStandardMaterial();
  useMasonryColour(other,{...stone,surface:1});
  assert.equal(other.customProgramCacheKey(),key);
  const b=program(other);
  assert.notEqual(a.uniforms.osageStoneKey.value,b.uniforms.osageStoneKey.value);
  assert.notDeepEqual(a.uniforms.osageJoints.value,b.uniforms.osageJoints.value);
  assert.equal(a.fragmentShader,b.fragmentShader);
  restore();
  restore();
  assert.equal(m.customProgramCacheKey(),prior);
  assert.equal(program(m).fragmentShader,T.ShaderLib.standard.fragmentShader);
  m.dispose();
  other.dispose();
});

test('a crossed palette is stable across seeds and restores the original material',()=>{
  const m=new T.MeshStandardMaterial(),prior=m.customProgramCacheKey();
  assert.throws(()=>useMasonryColour(m,stone,{palette:'unknown'}),RangeError);
  assert.equal(m.customProgramCacheKey(),prior);
  const first=useMasonryColour(m,stone);
  const classic=program(m),key=m.customProgramCacheKey();
  first();
  const again=useMasonryColour(m,stone,{palette:'classic'});
  assert.equal(m.customProgramCacheKey(),key);
  assert.equal(program(m).fragmentShader,classic.fragmentShader);
  again();
  const restore=useMasonryColour(m,stone,{palette:'cross'});
  const other=new T.MeshStandardMaterial();
  const undo=useMasonryColour(other,{...stone,room:128},{palette:'cross'});
  assert.notEqual(m.customProgramCacheKey(),key);
  assert.equal(m.customProgramCacheKey(),other.customProgramCacheKey());
  const cross=program(m),second=program(other);
  assert.equal(cross.fragmentShader,second.fragmentShader);
  assert.notEqual(cross.fragmentShader,classic.fragmentShader);
  assert.deepEqual(cross.uniforms.osageJoints.value,classic.uniforms.osageJoints.value);
  assert.equal(cross.uniforms.osageStoneKey.value,classic.uniforms.osageStoneKey.value);
  assert.notEqual(cross.uniforms.osageStoneKey.value,second.uniforms.osageStoneKey.value);
  restore();
  undo();
  assert.equal(m.customProgramCacheKey(),prior);
  other.dispose();
  m.dispose();
});

test('masonry follows packed decoding and precedes vertex modulation in both orders',()=>{
  const maps=surfaceMaps(surfacePlane(stone,64,true),4);
  for(const first of [true,false]) {
    const m=new T.MeshStandardMaterial({vertexColors:true});
    const hooks=[()=>useSurfacePlane(m,stone,true),()=>usePairedChannels(m),
      ()=>useMetricRelief(m,finish(stone).reliefMetres,'paired'),()=>useMasonryColour(m,stone)];
    const undo=(first?hooks.reverse():hooks).map(fn=>fn());
    const variant=m.clone();
    variant.onBeforeCompile=m.onBeforeCompile;
    variant.map=variant.roughnessMap=variant.bumpMap=maps.map;
    const {fragmentShader:src}=program(variant);
    const patch=src.indexOf('osageStoneDelta(vMapUv)');
    assert(src.indexOf('osageTile.ba')>=0 && patch>src.indexOf('osageTile.ba'));
    assert(patch<src.indexOf('#include <color_fragment>'));
    assert.equal(src.match(/textureLod\(/g).length,10);
    variant.dispose();
    for(const fn of undo.reverse())fn();
    assert.equal(program(m).fragmentShader,T.ShaderLib.standard.fragmentShader);
    m.dispose();
  }
  maps.dispose();
});

test('masonry rejects mismatched recipes and material overrides',()=>{
  for(const m of [new T.MeshBasicMaterial(),new T.MeshStandardMaterial({alphaTest:.1}),
    new T.MeshPhysicalMaterial({transmission:.5}),new T.MeshStandardMaterial({transparent:true})]) {
    assert.throws(()=>useMasonryColour(m,stone),TypeError);
    m.dispose();
  }
  const m=new T.MeshStandardMaterial();
  for(const r of [{...stone,room:-1},{...stone,material:'oak'},{...stone,version:3}])
    assert.throws(()=>useMasonryColour(m,r),RangeError);
  m.onBeforeCompile=shader=>{shader.fragmentShader='void main(){}';};
  const restore=useMasonryColour(m,stone);
  assert.throws(()=>program(m),/Unsupported/);
  restore();
  m.dispose();
});

test('the largest short step across triangles bounds skew, shear and perspective',()=>{
  const geometry=new T.PlaneGeometry(8,4).toNonIndexed(),uv=geometry.attributes.uv;
  // Stretch the second triangle along V so its shorter dimension
  // is one full metre on U. The first would allow half that bound.
  for(let i=3;i<6;i++)uv.setY(i,uv.getY(i)*.25);
  const object=new T.Mesh(geometry),r={getCurrentViewport:v=>v.set(0,0,320,180)};
  const ortho=new T.OrthographicCamera(-160,160,90,-90,.1,500);
  const perspective=new T.PerspectiveCamera(90,16/9,.1,500);
  const project=surfaceCellView(geometry,8);
  object.matrixWorld.makeTranslation(0,0,-100);
  assert.equal(project(r,ortho,object),1);
  // A shear with a reflected X axis. Largest column length is sqrt(2).
  object.matrixWorld.elements[0]=-1;
  object.matrixWorld.elements[4]=1;
  assert.equal(project(r,ortho,object),Math.sqrt(3));
  object.matrixWorld.makeTranslation(0,0,-100);
  const centre=project(r,perspective,object);
  assert(centre>93/(100-geometry.boundingSphere.radius) && centre<1);
  object.matrixWorld.makeTranslation(130,70,-100);
  assert(project(r,perspective,object)>1.5);
  object.matrixWorld.makeTranslation(0,0,-4);
  assert.equal(project(r,perspective,object),Infinity);
  object.matrixWorld.makeTranslation(0,0,-100);
  perspective.projectionMatrix.elements[1]=.5;
  assert.equal(project(r,perspective,object),Infinity);
  uv.needsUpdate=true;
  assert.equal(project(r,ortho,object),Infinity);
  uv.setXY(1,uv.getX(0),uv.getY(0));
  assert.equal(surfaceCellView(geometry,8)(r,ortho,object),Infinity);
  object.material.dispose();
  geometry.dispose();
});

for(const palette of ['classic','cross'])
test('each camera remembers its own band and joint layout with '+palette+' masonry',()=>{
  const geometry=new T.PlaneGeometry(8,8),map=new T.Texture();
  const m=new T.MeshStandardMaterial({map}),object=new T.Mesh(geometry,m);
  const a=new T.OrthographicCamera(-100,100,50,-50,.1,100),b=a.clone();
  object.matrixWorld.makeTranslation(0,0,-10);
  let calls=0;
  const before=m.onBeforeRender=function(r,scene,camera,shape,mesh) {
    calls++;
    assert.equal(this,m);
    assert.equal(mesh,object);
  };
  const restore=useMasonryColour(m,stone,{geometry,switchPixels:0,palette}),key=m.customProgramCacheKey();
  function draw(camera,height,skip,changed) {
    const version=m.version;
    const r={getCurrentViewport:v=>v.set(0,0,height*2,height)};
    m.onBeforeRender(r,null,camera,geometry,object);
    assert.equal(m.version,version+Number(changed));
    assert.equal(!!m.defines.OSAGE_MASONRY_REPEAT,skip);
    const src=program(m);
    assert.equal(src.fragmentShader.includes('osageStoneDelta'),!skip);
    assert.deepEqual(src.uniforms.osageJoints.value,limestoneJoints(stone).words);
    assert.equal(m.customProgramCacheKey(),key);
  }
  draw(a,150,true,true);
  draw(a,160,true,false);
  draw(b,160,false,true);
  draw(a,175,true,true);
  draw(a,176,false,true);
  draw(a,160,false,false);
  draw(b,149,true,true);
  for(const [target,name,value] of [[map.repeat,'x',.5],[map,'channel',1],
      [map,'rotation',1],[map,'matrixAutoUpdate',false],[m,'displacementMap',map],
      [object,'isInstancedMesh',true],[object,'isSkinnedMesh',true]]) {
    const previous=target[name];
    target[name]=value;
    draw(a,100,false,true);
    target[name]=previous;
    draw(a,100,true,true);
  }
  assert.equal(calls,21);
  restore();
  restore();
  assert.equal(m.onBeforeRender,before);
  assert.equal(m.defines.OSAGE_MASONRY_REPEAT,undefined);
  geometry.dispose();
  m.dispose();
  map.dispose();
});

test('a small projected column can still yield resolved helper samples under perspective',()=>{
  const geometry=new T.BufferGeometry();
  // One grid step along U moves 400 units toward the camera. Clip
  // a small patch out of that plane at a depth of 100. Its shorter
  // step along V would appear to be just under 1.28 pixels.
  const point=(u,v)=>new T.Vector3(u+.9*v,-u+.9*v,400*u-100);
  const corners=[[-.001,-.001],[.001,-.001],[0,.001]];
  geometry.setFromPoints(corners.map(([u,v])=>point(u,v)));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(corners.flat().map(n=>n/8),2));
  geometry.computeBoundingSphere();
  const mesh=new T.Mesh(geometry),camera=new T.PerspectiveCamera(90,1,.1,500);
  const r={getCurrentViewport:v=>v.set(0,0,200,200)};
  const unguarded=surfaceView([geometry.boundingSphere],[Math.hypot(.9,.9)]);
  assert(unguarded(r,camera,mesh.matrixWorld)<1.5);
  // On the right and lower neighbours of the centre pixel, both
  // perspective-correct finite differences sum to less than 1/2.
  const u=1/6,v=5/27;
  for(const sign of [-1,1]) {
    const p=point(u,sign*v).project(camera).multiplyScalar(100);
    assert(Math.abs(p.x-(sign===1?1:0))<1e-10);
    assert(Math.abs(p.y-(sign===1?0:-1))<1e-10);
  }
  assert(Math.max(2*u,2*v)<.5);
  assert(surfaceCellView(geometry,8)(r,camera,mesh)>2);
  mesh.material.dispose();
  geometry.dispose();
});

test('projected work accounts for a small wall in a large viewport and invalid views',()=>{
  const geometry=new T.PlaneGeometry(4,2),mesh=new T.Mesh(geometry);
  const lens=new T.OrthographicCamera(-8,8,4,-4,.1,100);
  const eye=new T.PerspectiveCamera(90,2,.1,100);
  const renderer={getCurrentViewport:v=>v.set(3,5,160,80)};
  const project=surfaceCellView(geometry,8),work={};
  mesh.matrixWorld.makeTranslation(0,0,-10);
  const pixels=project(renderer,lens,mesh,work);
  assert.equal(work.area,800);
  assert.equal(pixels,project(renderer,lens,mesh));
  mesh.matrixWorld.makeScale(-.5,.5,.5).setPosition(0,0,-10);
  project(renderer,lens,mesh,work);
  assert.equal(work.area,200);
  mesh.matrixWorld.makeTranslation(0,0,-10);
  lens.zoom=8;
  lens.updateProjectionMatrix();
  project(renderer,lens,mesh,work);
  assert.equal(work.area,160*80);
  project(renderer,eye,mesh,work);
  const radius=Math.sqrt(5),depth=10;
  assert(Math.abs(work.area-8*40*40*Math.hypot(1,radius/depth)/(depth*depth))<1e-8);
  mesh.matrixWorld.makeTranslation(0,0,-1);
  assert.equal(project(renderer,eye,mesh,work),Infinity);
  assert.equal(work.area,0);
  mesh.matrixWorld.makeTranslation(60,0,-10);
  assert.equal(project(renderer,eye,mesh,work),0);
  assert.equal(work.area,0);
  geometry.attributes.uv.needsUpdate=true;
  work.area=42;
  assert.equal(project(renderer,lens,mesh,work),Infinity);
  assert.equal(work.area,0);
  mesh.material.dispose();
  geometry.dispose();
});

test('only consecutive unresolved draws contribute to the switching budget',()=>{
  const geometry=new T.PlaneGeometry(2,2),map=new T.Texture();
  const material=new T.MeshStandardMaterial({map}),mesh=new T.Mesh(geometry,material);
  const {uv}=geometry.attributes;
  for(let i=0;i<uv.count;i++)uv.setXY(i,uv.getX(i)*10,uv.getY(i)*10);
  const main=new T.OrthographicCamera(-1,1,1,-1,.1,10),mirror=main.clone();
  mesh.matrixWorld.makeTranslation(0,0,-2);
  for(const switchPixels of [-1,NaN,Infinity,'10'])
    assert.throws(()=>useMasonryColour(material,stone,{geometry,switchPixels}),RangeError);
  const restore=useMasonryColour(material,stone,{geometry});
  const initial=material.version;
  function submit(view,width,repeat) {
    const r={getCurrentViewport:v=>v.set(0,0,width,width*9/16)};
    material.onBeforeRender(r,null,view,geometry,mesh);
    assert.equal(!!material.defines.OSAGE_MASONRY_REPEAT,repeat);
  }
  for(let i=0;i<12;i++) {
    submit(mirror,80,false);
    submit(main,320,false);
  }
  // 80 by 45 contributes 3600 each time. The streak crosses 16384
  // on the fifth view, regardless of which camera uses the material.
  for(let i=0;i<4;i++)submit(i%2?main:mirror,80,false);
  assert.equal(material.version,initial);
  submit(mirror,80,true);
  submit(mirror,80,true);
  assert.equal(material.version,initial+1);
  submit(main,320,false);
  assert.equal(material.version,initial+2);
  for(let i=0;i<4;i++)submit(mirror,80,false);
  map.rotation=1;
  submit(mirror,80,false);
  map.rotation=0;
  submit(mirror,80,false);
  restore();
  // Same viewport as the main camera but only 80 by 45 pixels of wall.
  const undo=useMasonryColour(material,stone,{geometry,switchPixels:7200});
  mesh.matrixWorld.makeScale(.25,.25,.25).setPosition(0,0,-2);
  submit(main,320,false);
  submit(main,320,true);
  mesh.matrixWorld.makeTranslation(0,0,-2);
  submit(main,320,false);
  undo();
  map.dispose();
  material.dispose();
  geometry.dispose();
});

test('long walls charge separate depths and skip area work for a resolved step',()=>{
  const geometry=new T.BufferGeometry(),positions=[],coords=[],bounds=[];
  for(const z of [-10,-100]) {
    const patch=new T.PlaneGeometry(2,2,16,1).toNonIndexed().translate(0,0,z);
    positions.push(...patch.attributes.position.array);
    coords.push(...patch.attributes.uv.array);
    bounds.push(new T.Sphere(new T.Vector3(0,0,z),Math.SQRT2));
    patch.dispose();
  }
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(coords,2));
  const mesh=new T.Mesh(geometry),eye=new T.PerspectiveCamera(90,1,.1,500);
  const renderer={getCurrentViewport:v=>v.set(0,0,200,200)};
  const work={},project=surfaceCellView(geometry,8,bounds);
  const step=project(renderer,eye,mesh,work);
  const area=z=>4*100*100*Math.hypot(1,Math.SQRT2/z)/(z*z);
  assert(Math.abs(work.area-area(10)-area(100))<1e-8);
  assert(step>1.75);
  work.maxStep=1.75;
  assert.equal(project(renderer,eye,mesh,work),step);
  assert.equal(work.area,0);
  mesh.material.dispose();
  geometry.dispose();
});

test('physical coverage survives skew UVs and a translated triangle',()=>{
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute([1,2,-9,4,2,-9,2,5,-5],3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute([13,-2,15,-1,12,8],2));
  const mesh=new T.Mesh(geometry),camera=new T.OrthographicCamera(-10,10,10,-10,.1,100);
  const renderer={getCurrentViewport:v=>v.set(0,0,200,200)};
  const work={};
  surfaceCellView(geometry,8)(renderer,camera,mesh,work);
  // Length three along X and a perpendicular height of five in YZ.
  assert.equal(work.area,3*5/2*10*10);
  mesh.material.dispose();
  geometry.dispose();
});
