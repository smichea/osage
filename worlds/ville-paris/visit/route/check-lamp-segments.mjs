// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js',
    'three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {lanternVisibility}=await import('/route/cygnes-lanterns.js');
  const renderer=new T.WebGLRenderer();
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,2);
  const size=1024,buffer=new Float32Array(size*12),reference=[];
  let seed=127;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296-.5);
  const vector=()=>new T.Vector3(random(),random(),random());
  for(let i=0;i<size;i++){
    const lamp=vector().normalize().multiplyScalar(4+random()*6);
    const start=lamp.clone().multiplyScalar(.5+2*random()).add(vector());
    const axis=vector();
    if(i%8===0)axis.copy(lamp).multiplyScalar(random());
    if(i%8===1)axis.setScalar(0);
    if(i%8===2)axis.copy(start).multiplyScalar(-2);
    const end=start.clone().add(axis);
    // Distance to a convex segment is convex along the limb. Minimise
    // directly to avoid dividing by a near-zero parallel determinant.
    const segment=new T.Line3(new T.Vector3(),lamp),p=new T.Vector3(),q=new T.Vector3();
    function distance(t){
      p.lerpVectors(start,end,t);
      return p.distanceTo(segment.closestPointToPoint(p,true,q));
    }
    let lo=0,hi=1;
    for(let n=0;n<64;n++){
      const left=(2*lo+hi)/3,right=(lo+2*hi)/3;
      if(distance(left)<distance(right))hi=right;
      else lo=left;
    }
    reference.push(distance((lo+hi)/2));
    [lamp,start,axis].forEach((v,j)=>v.toArray(buffer,4*(j*size+i)));
  }
  const input=new T.DataTexture(buffer,size,3,T.RGBAFormat,T.FloatType);
  input.needsUpdate=true;
  const parts=new Float32Array(240);
  function pose(offset,x,z){
    for(let i=offset;i<offset+120;i+=8)
      parts.set([x,-.2,z,.1,x,.2,z,0],i);
  }
  const mat=new T.ShaderMaterial({
    uniforms:{cases:{value:input},lampParts:{value:parts},lampWalkers:{value:2}},
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:lanternVisibility+`
      uniform sampler2D cases;
      void main(){
        int i=int(gl_FragCoord.x);
        vec3 lamp=texelFetch(cases,ivec2(i,0),0).xyz;
        vec3 start=texelFetch(cases,ivec2(i,1),0).xyz;
        vec3 axis=texelFetch(cases,ivec2(i,2),0).xyz;
        vec2 hit=lampDistance(start,axis,normalize(lamp),length(lamp));
        gl_FragColor=vec4(hit,lampVisibility(vec3(0.),vec3(0.,0.,4.)),1.);
      }
    `
  });
  const mesh=new T.Mesh(new T.PlaneGeometry(2,2),mat);
  mesh.frustumCulled=false;
  scene.add(mesh);
  const target=new T.WebGLRenderTarget(size,1,{type:T.FloatType});
  const data=new Float32Array(size*4);
  function draw(){
    renderer.setRenderTarget(target);
    renderer.render(scene,camera);
    renderer.readRenderTargetPixels(target,0,0,size,1,data);
    return data[2];
  }
  pose(0,0,4.11);
  pose(120,0,-.11);
  const outside=draw();
  const max=Math.max(...reference.map((v,i)=>Math.abs(v-data[4*i])));
  pose(120,0,1);
  const second=draw();
  pose(120,3,1);
  pose(0,0,1);
  const first=draw();
  mat.uniforms.lampWalkers.value=0;
  const cleared=draw();
  input.dispose();target.dispose();mat.dispose();mesh.geometry.dispose();renderer.dispose();
  return {size,max,outside,second,first,cleared};
}
await withReplayBrowser(process.argv[2],async tab=>{
  const result=await tab.evaluate('('+measure.toString()+')()');
  console.log(result);
  assert(Number.isFinite(result.max) && result.max<.0001);
  assert.deepEqual([result.outside,result.second,result.first,result.cleared],[1,0,0,1]);
});
