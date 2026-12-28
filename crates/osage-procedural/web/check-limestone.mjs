// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// One visible period, orthographic, one output sample per finest texel.
// Compare the actual slope shader and four lit views to the same direct bake.
import * as T from 'three';
import {finish,limestoneJoints} from './surface-recipes.mjs';
import {surfaceTile} from './surface.mjs';
import {surfaceMaps} from './surface-maps.mjs';
import {useLimestoneRelief,useMetricRelief,warmLimestoneRelief} from './surface-relief.mjs';

const n=512;

function heightMap(bytes,size) {
  const height=new T.DataTexture(bytes,size,size,T.RGFormat);
  height.wrapS=height.wrapT=T.RepeatWrapping;
  height.minFilter=height.magFilter=T.LinearFilter;
  height.needsUpdate=true;
  return height;
}

function directHeights(style) {
  const raw={colour:new Uint8Array(4*n*n),relief:new Uint8Array(2*n*n)};
  const size=n/4,sums=new Uint16Array(size*size*2);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x,j=(y>>2)*size+(x>>2);
    style.sample(style,2*x+1,2*y+1,2,raw,i);
    for(let c=0;c<2;c++)sums[2*j+c]+=raw.relief[2*i+c];
  }
  // The progressive mips already preserve parent sums. Start here
  // from independent finest samples for the 4-by-4 box reference.
  return [heightMap(raw.relief,n),heightMap(Uint8Array.from(sums,v=>Math.round(v/16)),size)];
}

function rms(frame,control) {
  let sum=0;
  for(let i=0;i<frame.length;i+=4)for(let k=i;k<i+3;k++)sum+=(frame[k]-control[k])**2;
  return Math.sqrt(sum/(3*n*n));
}

// Read the horizontal normal at the two texel centres bracketing each
// joint, halfway up the stone. Include negative offsets across the seam.
function checkEnds(normals,recipe) {
  const {words}=limestoneJoints(recipe);
  for(let row=0;row<8;row++){
    const red=x=>normals[4*((row*64+32)*n+(x & (n-1)))];
    for(let col=0;col<8;col++){
      const shift=(words[row>>1]>>>((row&1)*16+2*col))&3;
      const x=64*col-32*(row&1)+8*(shift-1);
      if(red(x-1)-red(x)<=40)throw Error('Missing limestone joint at '+row+','+col);
    }
  }
}

export function check(r) {
  return {...compareLimestone(r,127,0),motion:checkMotion(r)};
}

// Compare the *change* over each eighth of a pixel with the same motion
// at full detail. A constant, flat surface has no useful motion signal.
function checkMotion(r) {
  const recipe={version:2,material:'limestone',room:127,surface:0};
  const {metres:[w,h],reliefMetres}=finish(recipe);
  const n=128,gl=r.getContext(),scene=new T.Scene();
  const camera=new T.OrthographicCamera(-w/8,w/8,h/8,-h/8,.1,10);
  const geometry=new T.PlaneGeometry(w,h),mesh=new T.Mesh(geometry,null);
  const light=new T.DirectionalLight(0xffffff,3);
  camera.position.z=2;
  scene.add(mesh,light);
  r.setSize(n,n,false);
  const maps=new Map(),rows=[];
  function sweep(filter,axis,size,reference) {
    const {map,relief}=maps.get(size);
    const m=new T.MeshStandardMaterial({map,bumpMap:relief,roughnessMap:relief});
    const specialize=size===64;
    const detach=reference ? useLimestoneRelief(m,recipe,filter,{specialize}) : useMetricRelief(m,reliefMetres,filter);
    const compile=m.onBeforeCompile;
    let programs=0;
    m.onBeforeCompile=function(shader,renderer){
      programs++;
      compile.call(this,shader,renderer);
    };
    const dx=Number(axis==='x'),dy=1-dx;
    light.position.set(dx,dy,1);
    mesh.material=m;
    function render(i) {
      camera.position.set(dx*w*i/4096,dy*h*i/4096,2);
      r.render(scene,camera);
      const bytes=new Uint8Array(4*n*n);
      gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      return bytes;
    }
    try {
      // Keep X cold. For Y prepare both programs with the single 64²
      // binding, then require zero further compiles through 512² and back.
      if(reference && specialize && axis==='y'){
        warmLimestoneRelief([m],()=>r.render(scene,camera));
        if(programs!==2 || m.map!==map || m.bumpMap!==relief || m.roughnessMap!==relief)
          throw Error('Expected two relief programs on one coarse binding');
      }
      const frames=Array.from({length:9},(_,i)=>render(i));
      // Reuse the material. The cached course program needs live weights
      // even when the most recently compiled program omitted the joints.
      if(reference){
        for(const [side,expected] of [[512,reference[0]],[size,frames[0]]]){
          const next=maps.get(side);
          m.map=next.map;
          m.bumpMap=m.roughnessMap=next.relief;
          if(render(0).some((v,i)=>v!==expected[i]))
            throw Error('Relief changed on return to '+side+' from sweep '+size);
        }
        if(programs!==(specialize?2:1))throw Error('Unexpected relief program count '+programs);
      }
      return frames;
    } finally {detach();m.dispose();}
  }
  function residual(frames,full) {
    let sum=0;
    for(let i=1;i<frames.length;i++)for(let j=0;j<frames[i].length;j++){
      if(j%4===3)continue;
      const step=frames[i][j]-frames[i-1][j];
      sum+=(step-(full[i][j]-full[i-1][j]))**2;
    }
    return Math.sqrt(sum/((frames.length-1)*3*n*n));
  }
  try {
    for(const size of [64,128,256,512])
      maps.set(size,surfaceMaps(surfaceTile(recipe,size),r.capabilities.getMaxAnisotropy()));
    for(const filter of ['native','paired'])for(const axis of ['x','y']){
      const full=sweep(filter,axis,512);
      for(const size of [64,128,256]){
        const ordinary=residual(sweep(filter,axis,size),full);
        const courses=residual(sweep(filter,axis,size,full),full);
        const row={filter,axis,size,ordinary,courses};
        if(!(courses<ordinary))throw Error('Course motion error '+JSON.stringify(row));
        rows.push(row);
      }
    }
    return rows;
  } finally {
    geometry.dispose();
    for(const pair of maps.values())pair.dispose();
  }
}

export function compareLimestone(r,room,surface) {
  const stone={version:1,material:'limestone',room,surface};
  const gl=r.getContext(),style=finish(stone),[w,h]=style.metres;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-w/2,w/2,h/2,-h/2,.1,10);
  camera.position.z=2;
  const geometry=new T.PlaneGeometry(w,h),mesh=new T.Mesh(geometry,null);
  const light=new T.DirectionalLight(0xffffff,3);
  scene.add(mesh,light);
  r.setSize(n,n,false);
  if(gl.drawingBufferWidth!==n || gl.drawingBufferHeight!==n)throw Error('Incorrect chart size');
  const [raw,coarse]=directHeights(style);

  function frames(recipe,size,bump,courses=false){
    const maps=surfaceMaps(surfaceTile(recipe,size));
    const lit=new T.MeshStandardMaterial({map:maps.map,roughnessMap:maps.relief,bumpMap:bump??maps.relief});
    const normals=lit.clone(),materials=[lit,normals];
    const detach=materials.map(m=>courses?useLimestoneRelief(m,recipe):useMetricRelief(m,style.reliefMetres));
    const compile=normals.onBeforeCompile;
    const key=normals.customProgramCacheKey();
    normals.customProgramCacheKey=()=>key+'-test-normal';
    normals.onBeforeCompile=shader=>{
      compile.call(normals,shader,r);
      const marker='#include <opaque_fragment>';
      if(!shader.fragmentShader.includes(marker))throw Error('Missing normal output');
      shader.fragmentShader=shader.fragmentShader.replace(marker,'gl_FragColor=vec4(.5*normal+.5,1.); return;');
    };
    function render(material,x,y){
      mesh.material=material;
      light.position.set(x,y,1);
      r.render(scene,camera);
      const bytes=new Uint8Array(4*n*n);
      gl.readPixels(0,0,n,n,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
      if(r.info.render.triangles!==2 || !bytes.some((v,i)=>i%4!==3 && v))
        throw Error('Empty limestone chart');
      return bytes;
    }
    try {
      return [render(normals,1,0),render(lit,1,0),render(lit,-1,0),render(lit,0,1),render(lit,0,-1)];
    } finally {
      detach.forEach(f=>f());
      materials.forEach(m=>m.dispose());
      maps.dispose();
    }
  }

  try{
    const reference=frames(stone,n,raw),control=frames(stone,128,coarse),rows=[];
    const at128={loss:control.map((frame,i)=>rms(frame,reference[i]))};
    for(const size of [64,128,256,512]){
      let full;
      const compare=(version,courses=false)=>{
        const recipe={...stone,version},outputs=frames(recipe,size,undefined,courses);
        if(size===64 && courses)checkEnds(outputs[0],recipe);
        if(size===512 && version===2){
          if(!courses)full=outputs;
          else if(outputs.some((bytes,i)=>bytes.some((v,j)=>v!==full[i][j])))
            throw Error('Course correction at full size');
        }
        if(size===128)at128[courses?'courses':'v'+version]=outputs.map((frame,i)=>rms(frame,control[i]));
        return outputs.map((frame,i)=>rms(frame,reference[i]));
      };
      const v1=compare(1),v2=compare(2),courses=compare(2,true);
      rows.push({size,v1,v2,courses});
      if(size===64 && !courses.every((v,i)=>v<(i ? .8 : 1)*v2[i]))
        throw Error('Insufficient course slope recovery '+JSON.stringify(rows));
    }
    const {v1,v2}=rows.at(-1);
    if(!v2.every((value,i)=>value<v1[i]))throw Error('Check full-resolution error '+JSON.stringify(rows));
    return {outputs:['normal','+x','-x','+y','-y'],rows,at128};
  }finally{geometry.dispose();raw.dispose();coarse.dispose();}
}
