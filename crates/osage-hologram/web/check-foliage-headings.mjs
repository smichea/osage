// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Serialised into an isolated Three browser. Use known array samples
// so that a wrong layer cannot hide in a canopy.
export async function checkFoliageHeadings(r=window.passes.r){
  const T=await import('three');
  const {foliageViews}=await import('/crates/osage-hologram/web/foliage-views.mjs');
  const size=64,tau=2*Math.PI;
  const target=new T.WebGLRenderTarget(size,size,{samples:0}),previous=r.getRenderTarget();
  const camera=new T.PerspectiveCamera(54,1,.1,30);
  const parallel=new T.OrthographicCamera(-5,5,5,-5,.1,30);
  const scene=new T.Scene(),group=new T.Group();
  scene.background=new T.Color(0);
  scene.add(group);
  group.position.set(3,0,-2);
  group.rotation.y=-.7;
  group.scale.setScalar(1.25);
  const data=new Uint8Array(4*size*size);
  const rows=[{layers:8,y:-1,yaw:0},{layers:12,y:1,yaw:1.13}];
  function colour(k,n){
    const t=tau*k/n;
    return [k&1?255:0,Math.round(127.5*(1+Math.cos(t))),Math.round(127.5*(1+Math.sin(t)))];
  }
  const angles=Array.from({length:96},(_,i)=>tau*i/96);
  for(const seam of [0,Math.PI])for(const side of [-1,1])angles.push(seam+side*tau/1440);
  let worst=0,checks=0,frames=0,example;
  const maxima={};
  try{
    for(const row of rows){
      const {layers,y,yaw}=row,rgba=new Uint8Array(4*64*64*layers);
      for(let k=0;k<layers;k++){
        const rgb=colour(k,layers);
        for(let i=0;i<64*64;i++)rgba.set([...rgb,255],4*(k*64*64+i));
      }
      const placement=new T.Matrix4().makeRotationY(yaw).setPosition(0,y,0);
      row.batch=foliageViews([placement],{size:64,layers,rgba,half:.7,centre:[0,0,0],axis:[0,1.4,0]});
      // Even ambient lighting loses energy to the specular lobe. Read
      // the actual blended albedo through the normal opaque output.
      const {material}=row.batch.mesh,compile=material.onBeforeCompile;
      material.customProgramCacheKey=()=>'osage-foliage-heading-test';
      material.onBeforeCompile=shader=>{
        compile(shader);
        const output='#include <opaque_fragment>';
        if(!shader.fragmentShader.includes(output))throw Error('Missing heading output');
        shader.fragmentShader=shader.fragmentShader.replace(output,'outgoingLight=diffuseColor.rgb;\n'+output);
      };
      group.add(row.batch.mesh);
    }
    r.setRenderTarget(target);
    for(const eye of [camera,parallel])for(const anchor of rows)for(const angle of angles){
      const turn=group.rotation.y+anchor.yaw+angle;
      const x=Math.sin(turn),z=Math.cos(turn),offset=eye===parallel?1.5:0;
      // The orthographic eye is displaced from the viewing line through
      // the object. The perspective eye is on it but looks off centre.
      eye.position.copy(group.position).add(new T.Vector3(10*x+offset*z,0,10*z-offset*x));
      const axis=turn+(eye===parallel?0:.15);
      eye.lookAt(eye.position.x-Math.sin(axis),0,eye.position.z-Math.cos(axis));
      for(const [i,row] of rows.entries())row.batch.mesh.renderOrder=(frames+i)&1;
      r.render(scene,eye);
      if(r.info.render.calls!==2)throw Error('Missing heading draw');
      r.readRenderTargetPixels(target,0,0,size,size,data);
      frames++;
      for(const row of rows){
        const {layers,y,yaw}=row,real=(angle+anchor.yaw-yaw)*layers/tau;
        const k=Math.floor(real),fraction=real-k,slot=(k%layers+layers)%layers;
        const a=colour(slot,layers),b=colour((slot+1)%layers,layers);
        const point=new T.Vector3(0,y,0).applyMatrix4(group.matrixWorld).project(eye);
        const px=Math.floor((point.x+1)*size/2),py=Math.floor((point.y+1)*size/2);
        if(px<1 || px>=size-1 || py<1 || py>=size-1)throw Error('Off-screen heading');
        for(let j=py-1;j<=py+1;j++)for(let i=px-1;i<=px+1;i++){
          const start=4*(j*size+i);
          const error=Math.max(...a.map((v,c)=>Math.abs(data[start+c]-v-(b[c]-v)*fraction)));
          const name=eye.type+layers;
          maxima[name]=Math.max(maxima[name]??0,error);
          if(error>worst){
            worst=error;
            example={name,turn,angle,yaw,slot,fraction,px,py,i,j,read:[...data.slice(start,start+4)],
              expected:a.map((v,c)=>v+(b[c]-v)*fraction)};
          }
          if(data[start+3]!==255)throw Error('Unexpected heading alpha');
          checks++;
        }
      }
    }
    return {worst,checks,frames,maxima,example};
  }finally{
    r.setRenderTarget(previous);
    target.dispose();
    for(const row of rows)row.batch?.dispose();
  }
}
