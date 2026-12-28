// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {spatialResolve} from './spatial-resolve.mjs';
import {checkSpatialResolve,checkSmallChanges} from './check-spatial-resolve.mjs';

// Each line occupies 1/1920 of the view. A non-integer spacing
// exposes many phases without changing the camera or the geometry.
const span=1920,period=13.0625;

function measure(frames,width){
  let worstRise=0,worstDrop=0,worstArea=0,count=0;
  const step=span/width,squared=[0,0],peaks=[0,0],weakest=[1,1];
  for(let x=period;x+period<span;x+=period){
    const peak=[0,0],area=[0,0];
    for(let i=Math.floor((x-5)/step);i<Math.ceil((x+6)/step);i++){
      const truth=Math.max(0,Math.min(x+1,(i+1)*step)-Math.max(x,i*step))/step;
      for(let j=0;j<2;j++){
        const value=frames[j][4*i]/255;
        if(frames[j][4*i+3]!==255)throw Error('Scale switch changed alpha');
        peak[j]=Math.max(peak[j],value);
        area[j]+=value*step;
        squared[j]+=(truth-value)**2;
      }
      count++;
    }
    for(let j=0;j<2;j++){
      if(!peak[j])throw Error('Missing line');
      peaks[j]=Math.max(peaks[j],peak[j]);
      weakest[j]=Math.min(weakest[j],peak[j]);
    }
    worstRise=Math.max(worstRise,peak[1]-peak[0]);
    worstDrop=Math.max(worstDrop,peak[0]-peak[1]);
    worstArea=Math.max(worstArea,Math.abs(area[0]-area[1]));
  }
  return {rms:squared.map(v=>Math.sqrt(v/count)),peaks,weakest,worstRise,worstDrop,worstArea};
}

export async function check(r){
  const gl=r.getContext(),step={value:1},results=[];
  const pair=['hermite','hermiteFlat'];
  const scalar=await checkSpatialResolve(['linear','centre','bounded','adaptive',...pair],r);
  if(Object.values(scalar).some(value=>value>1))throw Error('Incorrect spatial filter coefficients');
  const changes=await checkSmallChanges(pair,r);
  if(JSON.stringify(changes.hermite)!==JSON.stringify(changes.hermiteFlat))
    throw Error('A small perturbation changed the flat-cell comparison');
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),new T.ShaderMaterial({
    uniforms:{stepSize:step},depthTest:false,depthWrite:false,
    vertexShader:'void main(){gl_Position=vec4(position,1.);}',
    fragmentShader:`
      uniform float stepSize;
      void main(){
        float a=floor(gl_FragCoord.x)*stepSize,b=a+stepSize;
        float line=floor(b/${period})*${period};
        float overlap=max(0.,min(line+1.,b)-max(line,a));
        gl_FragColor=vec4(vec3(overlap/stepSize),1.);
      }`,
  }));
  quad.frustumCulled=false;
  scene.add(quad);
  try{
    for(const [logical,dpr] of [[1920,1],[2560,1.5]]){
      r.setPixelRatio(dpr);
      r.setSize(logical,8,false);
      const width=gl.drawingBufferWidth,scales=[.65,.8,.65];
      if(width!==logical*dpr)throw Error('Wrong display grid');
      for(const mode of ['linear','bounded','adaptive']){
        const pass=spatialResolve(r,mode);
        try{
          const frames=scales.map(scale=>{
            step.value=span/Math.floor(scale*width);
            if(!pass.draw(scene,camera,scale))throw Error('Unsupported viewport');
            const data=new Uint8Array(4*width);
            gl.readPixels(0,gl.drawingBufferHeight>>1,width,1,gl.RGBA,gl.UNSIGNED_BYTE,data);
            return data;
          });
          if(frames[0].some((v,i)=>frames[2][i]!==v))throw Error('Scale return changed');
          const metrics=measure(frames,width);
          if(metrics.peaks.some((v,i)=>v>Math.floor(scales[i]*width)/span+2/255))
            throw Error('New contrast peak');
          results.push({width,dpr,mode,...metrics});
        }finally{pass.dispose();}
      }
    }
    r.setPixelRatio(1.25);
    const target=new T.WebGLRenderTarget(5,3);
    const sourceSize=new T.Vector2();
    let nested=0,baseline,active;
    try{
      // r187 can enter the pass on two different physical grids for
      // the same logical viewport. Neither may leak into the other.
      r.setSize(543,547,false);
      const read=()=>new T.Vector4().fromArray(gl.getParameter(gl.VIEWPORT));
      const logical=new T.Vector4(0,0,543,547),pass=spatialResolve(r);
      const W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;
      if(W!==678 || H!==683)throw Error('Incorrect fractional canvas');
      let reference;
      step.value=span/440;
      quad.onBeforeRender=()=>{
        r.setRenderTarget(target);
        r.setRenderTarget(null);
        if(!read().equals(new T.Vector4(0,0,440,443)))throw Error('Wrong nested grid');
      };
      try{
        for(const extra of [1,0]){
          r.setViewport(logical);
          if(!extra)r.setRenderTarget(null);
          const before=read();
          if(before.z!==W+extra || before.w!==H+extra)throw Error('Missing viewport control');
          if(!pass.getSourceSize(camera,.65,sourceSize) || sourceSize.x!==440 || sourceSize.y!==443 ||
             !pass.draw(scene,camera,.65))throw Error('Missing fractional draw');
          const data=new Uint8Array(4*W*H);
          gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,data);
          if(reference && data.some((v,i)=>v!==reference[i]))throw Error('Different display pixels');
          reference=data;
          if(!r.getViewport(new T.Vector4()).equals(logical) ||
             !read().equals(before) || !r.getCurrentViewport(new T.Vector4()).equals(before))
            throw Error('Viewport changed from '+before.toArray()+' to '+read().toArray());
        }
      }finally{pass.dispose();}
      // Both r187 viewport paths must retain exactly 70% of 1,440 rows.
      r.setSize(128,1152,false);
      const verify=()=>{
        const v=r.getCurrentViewport(new T.Vector4());
        if(v.z!==112 || v.w!==1008)throw Error('Incorrect reduced viewport '+v.z+' × '+v.w);
      };
      quad.onBeforeRender=()=>{
        if(active.getSourceSize(camera,.7,sourceSize)!==null)throw Error('Nested query allowed');
        verify();
        r.setRenderTarget(target);
        r.setRenderTarget(null);
        verify();
        nested++;
      };
      step.value=span/112;
      for(const mode of pair){
        const pass=spatialResolve(r,mode);
        active=pass;
        try{
          if(!pass.getSourceSize(camera,.7,sourceSize) || sourceSize.x!==112 || sourceSize.y!==1008)
            throw Error('Stale source size');
          if(!pass.draw(scene,camera,.7))throw Error('Missing reduced draw');
          const data=new Uint8Array(4*160*1440);
          gl.readPixels(0,0,160,1440,gl.RGBA,gl.UNSIGNED_BYTE,data);
          if(baseline && data.some((v,i)=>baseline[i]!==v))throw Error('Nested filter mismatch');
          baseline=data;
        }finally{pass.dispose();active=undefined;}
      }
      if(nested!==2)throw Error('Missing nested pass');
    }finally{target.dispose();}
    return results;
  }finally{quad.geometry.dispose();quad.material.dispose();}
}
