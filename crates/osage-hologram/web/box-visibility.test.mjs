// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {boxVisibility,hemisphereSamples,sunSamples} from './box-visibility.mjs';
import {exposed,rayVisibility,samplePoint,byte} from './box-reference.mjs';
import {prepareBoxLight} from './box-layer.mjs';

const geometry=[
  [-1,0,-1,1,.05,1],[-.7,.05,-.2,.7,.95,.1],[-.7,.75,.1,.7,.79,.43],
  [-.49,.602,.1,-.43,.75,.18],[-.3,.28,.1015,-.27,.33,.15],
  [-.9,.05,.22,-.86,.8,.93],[.44,-.3,-.4,.51,.44,.51],
];
const options={boxes:geometry,sun:[-5,7,3],density:13,radius:.65,ambient:30,direct:16,halfAngle:.018};

test('paired disk rays straddle a central shadow edge and preserve the odd-count control',()=>{
  const sun=[0,1,0];
  for(const count of [16,64]) {
    const disk=sunSamples(sun,count,.018);
    assert.equal(disk.length,count);
    for(let i=0;i<count;i+=2) {
      const [x,y,z]=disk[i], [u,v,w]=disk[i+1];
      assert.equal(y,v);
      assert(Math.abs(x+u)+Math.abs(z+w)<1e-14);
      assert(Math.abs(Math.hypot(x,z)/y-Math.tan(.018)*Math.sqrt((i+1)/count))<1e-14);
    }
    assert.equal(disk.filter(([x,,z])=>x+.31*z>0).length,count/2);
  }
  assert.deepEqual(sunSamples(sun,9,.018),sunSamples(sun,9,.018,false));
  assert.deepEqual(sunSamples(sun,16,0),[sun]);
});

test('six face orientations match independent slabs at every exposed sample',()=>{
  let checked=0;
  for(const [sun,halfAngle] of [[options.sun,.018],[[1,0,0],0],[[0,-.8,1],0],[[2,-3,-5],.1]]) {
    const field=boxVisibility({...options,sun,halfAngle});
    const disk=sunSamples(sun,options.direct,halfAngle);
    for(const c of field.charts) {
      const rays=hemisphereSamples(c.face,options.ambient);
      for(let y=0;y<c.h;y++)for(let x=0;x<c.w;x++){
        const point=samplePoint(geometry,c,x,y);
        if(!exposed(geometry,c,point))continue;
        for(const k of [0,1]) {
          const ref=rayVisibility(geometry,c,point,k?disk:rays,k?Infinity:options.radius);
          assert.equal(byte(field,c,x,y,k),Math.round(ref),
            JSON.stringify({sun,point,face:c.face,index:c.index,k,x,y,ref,got:byte(field,c,x,y,k)}));
          checked++;
        }
      }
    }
  }
  assert(checked>10000);
});

test('each chart has a private duplicated border, even across a one-pixel face',()=>{
  const field=boxVisibility(options), occupied=new Set();
  for(const c of field.charts)for(let y=-1;y<=c.h;y++)for(let x=-1;x<=c.w;x++) {
    const id=(c.y+y)*field.width+c.x+x;
    assert(c.x+x>=0 && c.x+x<field.width && c.y+y>=0 && c.y+y<field.height);
    assert(!occupied.has(id));
    occupied.add(id);
    for(const k of [0,1])assert.equal(byte(field,c,x,y,k),
      byte(field,c,Math.max(0,Math.min(c.w-1,x)),Math.max(0,Math.min(c.h-1,y)),k));
  }
});

test('stacked surfaces and duplicate blockers preserve a shadow only on the exposed lower face',()=>{
  const a=[0,0,0,1,.02,1], b=[.2,.3,.2,.8,.4,.8];
  for(const boxes of [[a,b],[a,b,b]]) {
    const field=boxVisibility({...options,sun:[0,1,0],halfAngle:0,boxes});
    const low=field.charts[2], high=field.charts[8];
    assert.equal(byte(field,low,6,6,1),0);
    assert.equal(byte(field,low,0,0,1),255);
    assert.equal(byte(field,high,0,0,1),255);
    assert.equal(byte(field,high,0,0,0),255);
    assert.equal(byte(field,low,6,6,0),Math.round(rayVisibility([a,b],low,[.5,.02,.5],
      hemisphereSamples(2,options.ambient),options.radius)));
  }
});

test('a point sun gives a predictable moving shelf edge on a vertical wall',()=>{
  const boxes=[[-1,0,-.12,1,2,0],[-1,1.3,0,1,1.34,.19]];
  const field=boxVisibility({...options,boxes,density:100,halfAngle:0});
  const wall=field.charts[4];
  for(const y of [81,84,86,87,115,136,140]) {
    const lit=(y+.5)/100 < 1.3-.19*7/3 || (y+.5)/100>1.34;
    assert.equal(byte(field,wall,99,y,1),lit?255:0);
  }
});

test('invalid input or unrepresentable chart budgets fail before map allocation',()=>{
  for(const patch of [{boxes:[]},{boxes:[[0,0,0,0,1,1]]},{sun:[0,0,0]},{ambient:-1},
      {density:NaN},{radius:0},{direct:1000},{maxBytes:64},{density:Infinity},{pairedSun:1}])
    assert.throws(()=>boxVisibility({...options,...patch}));
});

test('assembly variants respect mirrored axes, material replacement, cancellation and ownership',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  const workers=[];
  globalThis.Worker=class {
    postMessage(data){
      this.data=data;
      workers.push(this);
    }
    complete(){this.onmessage({data:boxVisibility(this.data)});}
    terminate(){this.stopped=true;}
  };
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'Worker',original);
    else delete globalThis.Worker;
  });
  const g=new T.BoxGeometry(1,2,3), m=new T.MeshStandardMaterial();
  const a=new T.Mesh(g,m), b=new T.Mesh(g,m);
  b.position.x=2;
  b.scale.set(-1.5,1,1);
  const empty=new AbortController();
  const abort=prepareBoxLight([a,b],options,empty.signal);
  empty.abort();
  await assert.rejects(abort,{name:'AbortError'});
  assert(workers[0].stopped && a.geometry===g);
  const owner=new AbortController();
  const next=prepareBoxLight([a,a,b],options,owner.signal);
  const w=workers[1];
  assert.deepEqual(w.data.boxes,[[-.5,-1,-1.5,.5,1,1.5],[1.25,-1,-1.5,2.75,1,1.5]]);
  w.complete();
  const layer=await next;
  assert(w.stopped && !g.attributes.osageFaceUV);
  layer.apply();
  const variant=a.material, shape=b.geometry;
  assert(variant!==m && b.material===variant && a.geometry!==b.geometry);
  assert.deepEqual(a.geometry.attributes.uv.array,g.attributes.uv.array);
  const data=boxVisibility(w.data);
  const c=data.charts[7];
  const uv=shape.attributes.osageFaceUV;
  for(let i=0;i<4;i++) {
    assert(Math.abs(uv.getX(i)*data.width-c.x)<=c.w+.001);
    assert(uv.getY(i)*data.height>=c.y-.001 && uv.getY(i)*data.height<=c.y+c.h+.001);
  }
  const disposed=[];
  for(const item of [a.geometry,b.geometry,variant,layer.map,g,m])item.addEventListener('dispose',()=>disposed.push(item));
  layer.restore();
  assert(a.geometry===g && b.material===m);
  m.map=new T.Texture();
  layer.apply();
  assert(variant.map===m.map);
  const version=variant.version;
  const shader={...T.ShaderLib.standard,uniforms:{}};
  variant.onBeforeCompile(shader);
  const weights=shader.uniforms.osageBoxStrength.value;
  layer.setStrength(.25,.75);
  assert.deepEqual(weights.toArray(),[.25,.75]);
  for(const bad of [NaN,Infinity,-.1,1.1,undefined]) {
    assert.throws(()=>layer.setStrength(1,bad),/strength/);
    assert.throws(()=>layer.setStrength(bad,0),/strength/);
  }
  assert.deepEqual(weights.toArray(),[.25,.75]);
  assert.equal(variant.version,version);
  m.map=new T.Texture();
  m.roughness=.38;
  layer.syncSurfaces();
  assert(variant.map===m.map && variant.roughness===.38);
  assert.equal(variant.version,version);
  m.bumpMap=m.roughnessMap=new T.Texture();
  layer.syncSurfaces();
  assert.equal(variant.version,version+1);
  assert(variant.bumpMap===m.bumpMap && variant.roughnessMap===m.roughnessMap);
  await assert.rejects(prepareBoxLight([a],options),/opaque static box/);
  m.transparent=true;
  assert.throws(()=>layer.apply(),/changed/);
  assert(a.geometry===g && b.material===m);
  m.transparent=false;
  layer.apply();
  b.position.x+=1;
  assert.throws(()=>layer.apply(),/changed/);
  assert(b.geometry===g && b.material===m);
  owner.abort();
  layer.dispose();
  assert.throws(()=>layer.setStrength(1,1),/disposed/);
  assert.equal(new Set(disposed).size,4);
  assert(!disposed.includes(g) && !disposed.includes(m));
  await assert.rejects(prepareBoxLight([new T.Mesh(new T.PlaneGeometry(),m)],options),/opaque static box/);
  a.rotation.y=.01;
  await assert.rejects(prepareBoxLight([a],options),/axis-aligned/);
});

test('hidden and partially open surfaces cannot produce solid shadows',async()=>{
  const m=new T.MeshPhysicalMaterial(), mesh=new T.Mesh(new T.BoxGeometry(),m);
  const parent=new T.Group();
  parent.add(mesh);
  parent.visible=false;
  await assert.rejects(prepareBoxLight([mesh],options),/opaque static box/);
  parent.visible=true;
  for(const [key,value] of [['visible',false],['wireframe',true],['transmission',.4],
      ['clippingPlanes',[new T.Plane()]],['alphaHash',true],['colorWrite',false]]) {
    const saved=m[key];
    m[key]=value;
    await assert.rejects(prepareBoxLight([mesh],options),/opaque static box/);
    m[key]=saved;
  }
});

function immediateWorker(t) {
  const original=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  globalThis.Worker=class {
    postMessage(data){this.onmessage({data:boxVisibility(data)});}
    terminate(){}
  };
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'Worker',original);
    else delete globalThis.Worker;
  });
}

test('material ordering follows the sources even when the mesh order is reversed',async t=>{
  immediateWorker(t);
  const a=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
  const b=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
  b.position.x=1;
  const layer=await prepareBoxLight([b,a],options);
  t.after(()=>layer.dispose());
  assert(a.material.id<b.material.id);
  layer.apply();
  assert(a.material.id<b.material.id);
  layer.restore();
  assert(a.material.id<b.material.id);
});

test('a concave footprint extends across a buried diagonal for bilinear filtering',()=>{
  const boxes=[[0,0,0,1,1,1],[0,1,0,.5,2,1],[.5,1,0,1,2,.5]];
  const field=boxVisibility({boxes,sun:[0,1,0],density:4,halfAngle:0}), top=field.charts[2];
  for(const x of [1,2])for(const y of [1,2])assert.equal(byte(field,top,x,y,1),255);
  assert.equal(byte(field,top,1,1,0),byte(field,top,2,2,0));
});

test('retained charts give mirrored users of a shared shape independent coordinates',async t=>{
  immediateWorker(t);
  for(const chartStorage of ['uv','texels']) {
    const source=new T.BoxGeometry(1,2,3), m=new T.MeshStandardMaterial();
    const a=new T.Mesh(source,m), b=new T.Mesh(source,m);
    b.scale.set(-1.5,1,-1);
    b.position.set(1,2,-1);
    const copy=await prepareBoxLight([a,b],options);
    copy.apply();
    const expected=[a,b].map(mesh=>mesh.geometry.attributes.osageFaceUV.array.slice());
    const key=a.material.customProgramCacheKey();
    assert.notDeepEqual(expected[0],expected[1]);
    copy.dispose();
    const layer=await prepareBoxLight([a,b],{...options,chartStorage});
    assert(!source.attributes.osageFaceUV);
    const before=[source.index,...Object.values(source.attributes)];
    layer.apply();
    assert.equal(a.geometry,source);
    assert.notEqual(b.geometry,source);
    const disposed=[];
    for(const g of [a.geometry,b.geometry])g.addEventListener('dispose',()=>disposed.push(g));
    const shader={...T.ShaderLib.standard,uniforms:{}};
    a.material.onBeforeCompile(shader);
    const size=shader.uniforms.osageBoxSize?.value.toArray();
    assert.equal(key===a.material.customProgramCacheKey(),chartStorage==='uv');
    for(const [i,mesh] of [a,b].entries()) {
      const {array}=mesh.geometry.attributes.osageFaceUV;
      const coords=Float32Array.from(array,(x,j)=>size?x/size[j%2]:x);
      assert.equal(array.byteLength,chartStorage==='uv'?192:96);
      assert.deepEqual(coords,expected[i]);
    }
    await assert.rejects(prepareBoxLight([a],options),/opaque static box/);
    const variant=new T.Mesh(new T.BoxGeometry(),a.material);
    await assert.rejects(prepareBoxLight([variant],options),/opaque static box/);
    const duplicate=b.geometry;
    layer.dispose();
    assert.deepEqual(disposed,[duplicate]);
    assert(a.geometry===source && b.geometry===source && a.material===m && b.material===m);
    assert.deepEqual([source.index,source.attributes.position,source.attributes.normal,source.attributes.uv],before);
    await assert.rejects(prepareBoxLight([new T.Mesh(source.clone(),m)],options),/opaque static box/);
  }
});

test('only the active layer can update a retained attribute, including after restoration',async t=>{
  immediateWorker(t);
  const a=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
  const b=new T.Mesh(new T.BoxGeometry(),a.material);
  b.position.x=2;
  const g=a.geometry, m=a.material;
  const bake=(meshes,signal)=>prepareBoxLight(meshes,{...options,chartStorage:'texels'},signal);
  await assert.rejects(prepareBoxLight([a],{...options,chartStorage:'unknown'}),/storage/);
  const abort=new AbortController();
  const cancelled=await bake([a,b],abort.signal);
  abort.abort();
  assert.throws(()=>cancelled.apply(),/disposed/);
  assert(!g.attributes.osageFaceUV);
  const first=await bake([a,b]), second=await bake([b,a]);
  const stale=await bake([a,b]);
  b.position.y++;
  assert.throws(()=>stale.apply(),/changed/);
  assert(!g.attributes.osageFaceUV);
  b.position.y--;
  stale.dispose();
  first.apply();
  const attr=g.attributes.osageFaceUV, values=attr.array.slice(), material=a.material;
  assert.throws(()=>second.apply(),/changed/);
  assert.equal(a.material,material);
  assert.deepEqual(attr.array,values);
  first.restore();
  second.apply();
  assert.equal(attr,g.attributes.osageFaceUV);
  assert.notDeepEqual(attr.array,values);
  assert.equal(attr.version,1);
  first.restore();
  assert.throws(()=>first.apply(),/changed/);
  second.dispose();
  first.apply();
  assert.deepEqual(attr.array,values);
  assert.equal(attr.version,2);
  first.dispose();
  assert(a.geometry===g && a.material===m);
  const repeat=await bake([a,b]);
  repeat.apply();
  repeat.restore();
  repeat.apply();
  assert.equal(attr,g.attributes.osageFaceUV);
  assert.equal(attr.version,2);
  const foreign=attr.clone();
  g.setAttribute('osageFaceUV',foreign);
  assert.throws(()=>repeat.apply(),/changed/);
  repeat.dispose();
  assert.equal(g.attributes.osageFaceUV,foreign);
  assert.equal(a.material,m);
});

test('repeated shapes share only layer-owned buffers and keep distinct chart data',async t=>{
  immediateWorker(t);
  const materials=[new T.MeshStandardMaterial(),new T.MeshStandardMaterial()];
  const g=new T.BoxGeometry(), other=new T.BoxGeometry(1,2,1);
  g.setAttribute('color',new T.BufferAttribute(new Float32Array(24*3).fill(.5),3));
  const meshes=[g,g,other,g,other,other].map((geometry,i)=>{
    const mesh=new T.Mesh(geometry,materials[i%2]);
    mesh.position.x=i;
    mesh.scale.z=i%2?-1:1;
    return mesh;
  });
  const original=meshes.map(m=>m.geometry);
  const bake=chartStorage=>prepareBoxLight(meshes,{...options,chartStorage});
  const first=await bake('texels');
  first.apply();
  const shapes=meshes.map(m=>m.geometry);
  assert.equal(new Set(shapes).size,6);
  assert.equal(shapes[0],g);
  assert.equal(shapes[2],other);
  const released=[];
  for(const s of shapes)s.addEventListener('dispose',()=>released.push(s));
  for(const [a,b,c] of [[0,1,3],[2,4,5]]) {
    assert.equal(shapes[b].index,shapes[c].index);
    assert.notEqual(shapes[b].index,shapes[a].index);
    for(const name of Object.keys(shapes[a].attributes)) {
      const [x,y,z]=[a,b,c].map(i=>shapes[i].attributes[name]);
      assert.notEqual(x,y);
      if(name==='osageFaceUV') {
        assert.notEqual(y,z);
        assert.notDeepEqual(y.array,z.array);
      } else {
        assert.equal(y,z);
        assert.notEqual(y.array,x.array);
        assert.deepEqual(y.array,x.array);
      }
    }
  }
  assert.notEqual(shapes[1].index,shapes[4].index);
  first.dispose();
  assert.deepEqual(released,[shapes[1],shapes[3],shapes[4],shapes[5]]);
  assert(meshes.every((m,i)=>m.geometry===original[i]));
  // The format on an existing source is immutable. A different format
  // can still use separate views without invalidating the old buffers.
  const second=await bake('uv');
  second.apply();
  assert(meshes.every((m,i)=>m.geometry!==original[i] &&
    m.geometry.attributes.osageFaceUV.array instanceof Float32Array));
  assert.equal(meshes[0].geometry.index,meshes[1].geometry.index);
  assert.notEqual(meshes[0].geometry.index,g.index);
  second.dispose();
  assert.equal(released.length,4);
  assert(g.attributes.osageFaceUV.array instanceof Uint16Array);
  assert(meshes.every((m,i)=>m.geometry===original[i]));
});

test('one camera batch preserves depth order, UVs and layer ownership across failure',async t=>{
  immediateWorker(t);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(52,1,.1,15);
  const source=new T.MeshStandardMaterial(), g=new T.BoxGeometry();
  const a=new T.Mesh(g,source), b=new T.Mesh(g,source), c=new T.Mesh(new T.BoxGeometry(),source);
  const group=[c,b,a];
  scene.add(a,b,c);
  a.position.x=-.5;
  b.position.x=.5;
  c.position.z=-2;
  b.layers.enable(2);
  camera.position.z=4;
  const layer=await prepareBoxLight(group,{...options,batch:true,chartStorage:'texels'});
  t.after(()=>layer.dispose());
  let batch,removed=0;
  const renderer={isWebGLRenderer:true,sortObjects:true,capabilities:{maxVertexUniforms:256},
    render:()=>scene.children.find(m=>!group.includes(m))};
  const draw=()=>layer.render(renderer,scene,camera);
  assert.equal(draw(),undefined);
  layer.apply();
  batch=draw();
  const shape=batch.geometry, indices=shape.index.array;
  const order=()=>Array.from({length:shape.drawRange.count/36},(_,k)=>Math.floor(indices[36*k]/24));
  assert.deepEqual(order(),[2,1,0]);
  assert.equal(shape.attributes.osageFaceUV.array.constructor,Uint16Array);
  for(const [i,m] of group.entries())for(const [key,attr] of Object.entries(m.geometry.attributes)) {
    const n=attr.array.length;
    assert.deepEqual(shape.attributes[key].array.slice(i*n,(i+1)*n),attr.array);
  }
  const version=shape.index.version;
  assert.equal(draw(),batch);
  assert.equal(shape.index.version,version);
  const mask=b.layers.mask;
  renderer.render=()=>{
    assert.equal(b.layers.mask,0);
    assert.throws(draw,/Nested/);
    throw Error('interrupted draw');
  };
  assert.throws(draw,/interrupted/);
  assert.equal(b.layers.mask,mask);
  assert.deepEqual(scene.children,[a,b,c]);
  renderer.render=()=>scene.children.find(m=>!group.includes(m));
  camera.position.z=-6;
  camera.lookAt(0,0,0);
  assert.equal(draw(),batch);
  assert.deepEqual(order(),[0,2,1]);
  camera.layers.set(2);
  assert.equal(draw(),undefined);
  camera.layers.set(0);
  c.visible=false;
  assert.equal(draw(),batch);
  assert.deepEqual(order(),[2,1]);
  c.visible=true;
  const map=new T.Texture();
  t.after(()=>map.dispose());
  source.map=map;
  source.roughness=.29;
  layer.syncSurfaces();
  assert.equal(batch.material.map,map);
  assert.equal(batch.material.roughness,.29);
  assert.equal(batch.material.bumpMap,a.material.bumpMap);
  layer.restore();
  assert.equal(draw(),undefined);
  layer.apply();
  assert.equal(draw(),batch);
  shape.addEventListener('dispose',()=>removed++);
  batch.material.addEventListener('dispose',()=>removed++);
  layer.map.dispose();
  layer.dispose();
  assert.equal(removed,2);
  assert.equal(a.material,source);
  assert.equal(draw(),undefined);
});

test('unsupported or changed receivers keep the ordinary drawing path',async t=>{
  immediateWorker(t);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(60,1,.1,20);
  camera.position.z=6;
  const material=new T.MeshStandardMaterial();
  const a=new T.Mesh(new T.BoxGeometry(),material), b=new T.Mesh(new T.BoxGeometry(),material);
  scene.add(a,b);
  b.position.x=1;
  const renderer={isWebGLRenderer:true,sortObjects:true,capabilities:{maxVertexUniforms:256},
    render:()=>scene.children.length};
  const bake=()=>prepareBoxLight([a,b],{...options,batch:true});
  await assert.rejects(prepareBoxLight([a,b],{...options,batch:1}),/Invalid box batching/);
  b.scale.x=-1;
  const mirror=await bake();
  mirror.apply();
  assert.equal(mirror.render(renderer,scene,camera),2);
  mirror.dispose();
  b.scale.x=1;
  const layer=await bake();
  t.after(()=>layer.dispose());
  layer.apply();
  const draw=()=>layer.render(renderer,scene,camera);
  assert.equal(draw(),3);
  for(const [object,key,value] of [[a,'castShadow',true],[b,'onBeforeRender',()=>{}],
    [a,'renderOrder',1],[renderer,'sortObjects',false],[renderer.capabilities,'maxVertexUniforms',128],
    [scene,'overrideMaterial',material],[a.position,'z',1],[b,'material',material],
    [a.geometry.drawRange,'count',6]]) {
    const prev=object[key];
    object[key]=value;
    assert.equal(draw(),2,key);
    object[key]=prev;
    assert.equal(draw(),3,key);
  }
  a.geometry.attributes.uv.needsUpdate=true;
  assert.equal(draw(),2);
});

test('origin uploads stop at the population and large groups respect the uniform budget',async t=>{
  immediateWorker(t);
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(54,1,.05,30);
  camera.position.z=10;
  const source=new T.MeshStandardMaterial(), g=new T.BoxGeometry(.1,.1,.1);
  const boxes=Array.from({length:512},(_,i)=>{
    const mesh=new T.Mesh(g,source);
    mesh.position.set(.2*((i%32)-15.5),.2*((i>>5)-7.5),0);
    return mesh;
  });
  const renderer={isWebGLRenderer:true,sortObjects:true,capabilities:{},
    render:()=>scene.children.at(-1)};
  const keys=new Map();
  for(const [count,capacity] of [[2,64],[32,64],[33,64],[64,64],[65,128],[129,256],[512,512]]) {
    const selection=boxes.slice(0,count);
    scene.clear().add(...selection);
    const layer=await prepareBoxLight(selection,{batch:true,chartStorage:'texels',sun:[0,1,1],
      density:1,ambient:1,direct:1});
    layer.apply();
    renderer.capabilities.maxVertexUniforms=127+2*capacity;
    assert.equal(layer.render(renderer,scene,camera),selection.at(-1));
    renderer.capabilities.maxVertexUniforms++;
    const batch=layer.render(renderer,scene,camera);
    assert(!selection.includes(batch));
    assert.equal(batch.geometry.drawRange.count,36*count);
    const shader={...T.ShaderLib.standard,uniforms:{}};
    batch.material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.osageWorld.value.length,3*count);
    assert.equal(shader.uniforms.osageView.value.length,3*count);
    assert(shader.vertexShader.includes('osageView['+capacity+']'));
    const key=batch.material.customProgramCacheKey();
    if(keys.has(capacity))assert.equal(key,keys.get(capacity));
    keys.set(capacity,key);
    layer.dispose();
  }
  assert.equal(new Set(keys.values()).size,4);
});
