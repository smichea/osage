// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {MeshLambertMaterial,Group} from 'three';
import {playerContacts,passageLight,passageTable,passageRelief,bounce,meanReflectance} from './city-passage-light.mjs';

const w=2,h=2.75,length=9.375817213;
const map=passageTable(w,h,length);
const {data,width,height}=map.image;
assert.ok(data.byteLength<=32768);
function sample(d,t,wall=false) {
  const x=d/length*(width-1),y=t*(height-1);
  const i=Math.floor(x),j=Math.floor(y);
  const row=k=>{
    const a=2*(k*width+i)+Number(wall);
    return data[a]+(data[a+2]-data[a])*(x-i);
  };
  return (row(j)+(row(j+1)-row(j))*(y-j))/510;
}
// Midpoint area integration with independent emitter and receiver cosines.
function reference(d,t,wall) {
  const n=384,span=wall?h:w,rise=wall?w:h;
  let sum=0;
  for(let i=0;i<n;++i) for(let j=0;j<n;++j) {
    const x=span*((i+.5)/n-t),y=rise*(j+.5)/n;
    sum+=d*y/(d*d+x*x+y*y)**2;
  }
  return sum*span*rise/(Math.PI*n*n);
}
let error=0,points=0;
for(const wall of [true,false]) for(const d of [.15,.34,.71,1.35,2.88,length/2,7.88,9.21])
  for(const t of [.05,.19,.5,.75,.91]) {
    const f=sample(d,t,wall);
    assert.ok(Math.abs(f-sample(d,1-t,wall))<1e-8);
    error=Math.max(error,Math.abs(f-reference(d,t,wall)));
    points++;
  }
assert.ok(error<.005,String(error));
const path=[.5,length/2,length-.5].map(d=>sample(d,.5)+sample(length-d,.5));
assert.ok(path[0]>path[1]*4 && Math.abs(path[2]-path[0])<1e-8);
console.log({points,error,path,bytes:data.byteLength});
map.dispose();

// Average after conversion to linear RGB. A black/white pair averages
// to one half, whereas the middle gray channel is much darker.
const floor=meanReflectance(Uint8Array.of(0,128,255,255,255,128,255,255));
const lining=meanReflectance(Uint8Array.of(192,134,0,255));
assert.equal(floor.x,.5);
assert.ok(Math.abs(floor.y-.21586050011389926)<1e-12);
assert.equal(floor.z,1);
let balanceError=0;
for(const [span,closed] of [[length,false],[1.5,true],[length-1.5,true]]) {
  const ratio=bounce(w,h,span,floor,lining,closed);
  const solid=[w*span,w*span,h*span,h*span];
  if(closed) solid.push(w*h);
  const area=solid.reduce((s,v)=>s+v,0);
  const windows=(closed?1:2)*w*h;
  for(const key of ['x','y','z']) {
    let reflected=0;
    for(let i=0;i<120;i++) {
      const incoming=(windows+reflected*area)/(windows+area);
      reflected=solid.reduce((sum,size,k)=>sum+size*incoming*(k?lining:floor)[key],0)/area;
    }
    balanceError=Math.max(balanceError,Math.abs(reflected-ratio[key]));
    assert.ok(ratio[key]>=0 && ratio[key]<=1);
  }
  for(const value of [0,1]) {
    const uniform=floor.clone().setScalar(value);
    assert.ok(bounce(w,h,span,uniform,uniform,closed).distanceTo(uniform)<1e-12);
  }
}
assert.ok(balanceError<1e-12);
console.log({balanceError});

// Compare both sides of every staggered joint, including the wrap at U=0.
const tile=passageRelief(),pixels=tile.image.data;
assert.equal(tile.generateMipmaps,true);
assert.equal(pixels.byteLength,256*256*2);
const texel=(x,y,k)=>pixels[2*(256*y+(x+256)%256)+k];
let bias=0,shade=0,bytes=0;
for(let n=256;n>=1;n/=2) bytes+=n*n*2;
assert.ok(bytes<176*1024);
for(let y=0;y<256;y++) {
  for(let x=0;x<256;x++) {
    bias+=texel(x,y,0)-128;
    shade+=texel(x,y,1);
    assert.ok(Math.abs((texel(x,y,0)-128)*.65/112)<1);
    if(y%64<2 || y%64>=62) assert.ok(texel(x,y,1)<150);
  }
  if(y%64<2 || y%64>=62) continue;
  for(let x=Math.floor(y/64)%2*32;x<256;x+=64) {
    for(let i=-2;i<2;i++) assert.ok(texel(x+i,y,1)<150);
    for(const i of [2,3]) {
      assert.ok(texel(x+i,y,0)>220 && texel(x-1-i,y,0)<36);
      assert.ok(texel(x+i,y,1)>150 && texel(x-1-i,y,1)>150);
    }
  }
}
bias/=256*256;
shade/=256*256*196;
assert.ok(Math.abs(bias)<.1 && shade>.94 && shade<1);
console.log({bytes,bias,shade});
tile.dispose();

// Evict the mesh, rebind both materials, then release the per-visit resources.
const lifetime=new AbortController();
const rooms=[{bounds_m:[[0,0,-1]]},{origin_m:[0,0,0],bounds_m:[[],[1,h,8]],yaw_deg:0}];
const light=passageLight({rooms},({x,y,z})=>({xz:[x,z],feet:y}),lifetime.signal,false);
function page() {
  const finishes=Array.from({length:2},()=>({userData:{},map:{image:{data:Uint8Array.of(120,100,80,255)}}}));
  light.bind({children:[{userData:{crossing:{kind:'courtyard'}},material:[{},...finishes]}]});
  return finishes.map(m=>{
    const shader={uniforms:{},vertexShader:'',fragmentShader:''};
    m.onBeforeCompile(shader);
    return shader.uniforms;
  });
}
const surfaces=[...page(),...page()];
assert.deepEqual(surfaces.map(s=>s.passageShade.value),[1,0,1,0]);
let released=0;
for(const name of ['passageMap','passageDetail']) {
  const texture=surfaces[0][name].value;
  for(const s of surfaces) assert.equal(s[name].value,texture);
  texture.addEventListener('dispose',()=>released++);
}
lifetime.abort();
assert.equal(released,2);
console.log({released});

const skyData=Buffer.alloc(4096,255);
skyData[130]=31;
const sky={origin:[0,0],span:9,slope:.4,opening:.05,pixels:skyData.toString('base64')};
function baked(sunSlope,pixels=sky.pixels) {
  const life=new AbortController();
  try {
    const model=passageLight({rooms},({x,y,z})=>({xz:[x,z],feet:y}),life.signal,true,{...sky,pixels},sunSlope);
    const finishes=Array.from({length:2},()=>({userData:{},map:{image:{data:Uint8Array.of(100,120,80,255)}}}));
    model.bind({children:[{userData:{crossing:{kind:'courtyard'}},material:[{},...finishes]}]});
    const shader={uniforms:{},vertexShader:'',fragmentShader:''};
    finishes[0].onBeforeCompile(shader);
    return shader.uniforms.courtSkyMap?.value.image.data;
  } finally {life.abort();}
}
assert.equal(baked(.4),undefined);
const field=baked(.7);
assert.equal(field[0],255);
assert.equal(field[65],31);
assert.equal(field[130],31);
skyData[0]=33;
assert.throws(()=>baked(.7,skyData.toString('base64')),/sky border/);

const outside=new MeshLambertMaterial(),trim=new MeshLambertMaterial();
const stop=new AbortController();
const yard=passageLight({rooms},({x,y,z})=>({xz:[x,z],feet:y}),stop.signal,false,
  {...sky,height:24,building:'yard'},.8);
function wallPage() {
  const block=id=>({userData:{buildings:[{id}]},material:outside});
  const meshes=[block('other'),block('yard'),{userData:{crossing:{kind:'courtyard'}},
    material:[trim,...Array.from({length:2},()=>({userData:{},map:{image:{data:Uint8Array.of(85,65,45,255)}}}))]}];
  yard.bind({children:meshes});
  assert.equal(meshes[0].material,outside);
  assert.notEqual(meshes[1].material,outside);
  assert.notEqual(meshes[2].material[0],trim);
  return [meshes[1].material,meshes[2].material[0]];
}
const first=wallPage(),rebound=wallPage();
let disposed=0;
for(const [i,m] of first.entries()) {
  assert.equal(m,rebound[i]);
  m.addEventListener('dispose',()=>disposed++);
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  m.onBeforeCompile(shader);
  assert.equal(shader.uniforms.courtHeight.value.y,12);
}
stop.abort();
assert.equal(disposed,2);
outside.dispose();

const ring=Array.from({length:10},(_,i)=>[4+2*Math.cos(i*Math.PI/5),4+2*Math.sin(i*Math.PI/5)]);
const trial=new AbortController();
const grouped=boundary=>passageLight({rooms},({x,y,z})=>({xz:[x,z],feet:y}),trial.signal,true,
  {...sky,height:24,building:'yard',ring:boundary},.8);
assert.throws(()=>grouped(ring.slice(1)),/reflection boundary/);
assert.throws(()=>grouped([...ring.slice(1),[10,12]]),/reflection boundary/);
assert.throws(()=>grouped([...ring.slice(1),ring[1]]),/Degenerate courtyard edge/);
const glass={userData:{crossing:{kind:'courtyard'}},
  material:[trim,...Array.from({length:2},()=>({userData:{},map:{image:{data:Uint8Array.of(85,65,45,255)}}}))]};
const visit=grouped(ring);
visit.bind({children:[glass]});
function actorShader(model) {
  const jacket=new MeshLambertMaterial();
  const visitor={traverse(fn){fn({isSkinnedMesh:true,material:jacket});}};
  model.walker(visitor);
  model.walker(visitor);
  const shader={uniforms:{},vertexShader:'#include <project_vertex>',fragmentShader:'#include <opaque_fragment>'};
  jacket.onBeforeCompile(shader);
  assert.equal(shader.vertexShader.match(/float passageFactor/g).length,1);
  jacket.dispose();
  return shader;
}
const dressed=actorShader(visit);
const pavingShader={uniforms:{},vertexShader:'',fragmentShader:''};
glass.material[1].onBeforeCompile(pavingShader);
assert.equal(dressed.defines.COURT_ACTOR,1);
assert.equal(dressed.uniforms.courtSkyMap,pavingShader.uniforms.courtSkyMap);
assert.equal(dressed.uniforms.courtSkin,glass.userData.courtSkin);
const legacy=actorShader(passageLight({rooms},({x,y,z})=>({xz:[x,z],feet:y}),trial.signal,false));
assert.equal(legacy.defines?.COURT_ACTOR,undefined);
assert.equal(legacy.uniforms.courtSkyMap,undefined);
assert.equal(glass.userData.courtMirror.courtEdges.value.length,10);
trial.abort();
trim.dispose();

// Selection uses local distance. The four joint positions must follow the
// yawed and translated visit frame, including after a root moves or disappears.
const frame=new Group(),camera=new Group(),contacts=playerContacts();
frame.position.set(100,30,-15);
frame.rotation.y=Math.PI/2;
const actors=[9,2,4,36].map(x=>{
  const root=new Group();
  root.position.x=x;
  frame.add(root);
  for(const name of ['foot_l','ball_l','foot_r','ball_r']) {
    const joint=new Group();
    joint.name=name;
    joint.position.set(0,.1,name.startsWith('ball')?.18:0);
    root.add(joint);
  }
  return {instance:{root,body:root}};
});
const walkers={forEachPlayer:fn=>actors.forEach(actor=>fn('',actor))};
contacts.update(walkers,camera);
assert.equal(contacts.value[2],-17);
assert.equal(contacts.value[18],-19);
assert.ok(Math.abs(contacts.value[4]-100.18)<.00001);
actors[1].instance.root.visible=false;
actors[0].instance.root.position.x=1;
contacts.update(walkers,camera);
assert.equal(contacts.value[2],-16);
actors[0].instance.root.visible=actors[2].instance.root.visible=false;
contacts.update(walkers,camera);
assert.ok(contacts.value.every(value=>value===0));
