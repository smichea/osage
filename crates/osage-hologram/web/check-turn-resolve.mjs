// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {spatialFilter,spatialResolve} from './spatial-resolve.mjs';
import {stripCoverage} from './check-oblique-switch.mjs';

const W=160,H=120,methods=['hermite','adaptive','turnBlend','turnRay','turnAxes','turnLimited','turn','turnSignal'];

function input(w,h){
  const texture=new T.DataTexture(new Uint8Array(4*w*h),w,h);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  return texture;
}

function fill(texture,colour){
  const {width:w,height:h,data}=texture.image;
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const k=4*(y*w+x);
    data.set(colour(x,y),k);
    data[k+3]=255;
  }
  texture.needsUpdate=true;
}

function shift(w,h,x,y){
  const toPrevious=new T.Matrix3().set(1,0,x/w,0,1,y/h,0,0,1);
  return {toPrevious,fromPrevious:toPrevious.clone().invert()};
}

function require(ok,why){if(!ok)throw Error(why);}

// Vary the preceding image independently of the current one. Check the
// absolute influence on every component, including newly exposed pixels.
function changing(current,prior,draw,mode){
  const {width:w,height:h,data}=current.image;
  const pattern=(x,y)=>[(x*73+y*31)&255,(x*11-y*67)&255,193];
  fill(current,pattern);
  const control=draw('adaptive');
  const same=draw(mode);
  require(control.every((v,i)=>v===same[i]),'Changed on first draw');
  fill(prior,(x,y)=>pattern(x+2,y-1));
  const aligned=draw(mode,shift(w,h,-2,1));
  let integer=0;
  // Ignore the outermost clamped row and column of either source.
  for(let j=6;j<H-6;j++)for(let i=8;i<W-8;i++){
    const k=4*(j*W+i);
    for(let c=k;c<k+3;c++)integer=Math.max(integer,Math.abs(aligned[c]-control[c]));
  }
  require(integer<=1,'Integer phase changed a colour by '+integer);
  const dx=-3.375,dy=2.125,maps=shift(w,h,dx,dy);
  fill(prior,(x,y)=>x<w/2?[255,0,0]:pattern(x+3,y-2));
  const changed=draw(mode,maps);
  let peak=0,affected=0,margin=0;
  // Keep the outside tests strictly off the half-texel tie.
  const inside=(x,y)=>x>.50001 && x<w-.50001 && y>.50001 && y<h-.50001;
  for(let j=0;j<H;j++)for(let i=0;i<W;i++){
    const x=(i+.5)*w/W,y=(j+.5)*h/H,k=4*(j*W+i);
    const difference=Math.max(...[0,1,2].map(c=>Math.abs(changed[k+c]-control[k+c])));
    if(!inside(x,y) || !inside(x+dx,y+dy)){
      require(difference===0,'Reused an exposed margin');
      margin++;
      continue;
    }
    const a=4*(Math.floor(y-.5)*w+Math.floor(x-.5));
    let span=0;
    for(let c=0;c<3;c++){
      const v=[a,a+4,a+4*w,a+4*w+4].map(p=>data[p+c]);
      const low=Math.min(...v),high=Math.max(...v);
      require(changed[k+c]>=low && changed[k+c]<=high,'Colour outside cell');
      span=Math.max(span,high-low);
    }
    require(difference<=Math.ceil(span/8)+1,'Excessive influence from an earlier colour');
    if(difference)affected++;
    peak=Math.max(peak,difference);
  }
  require(affected && margin,'Missing changed or uncovered samples');
  fill(current,()=>[11,112,252]);
  const solid=draw(mode,maps);
  require(solid.every((v,i)=>v===[11,112,252,255][i%4]),'Ghost on a flat cell');
  // A small interpolation weight can hide an unrelated old hue.
  fill(current,(x,y)=>[128+127*((x+y)&1),85,0]);
  fill(prior,()=>[0,0,255]);
  const tiny=shift(w,h,.1,.1);
  const red=draw('adaptive'),limited=draw('turnLimited',tiny),guarded=draw(mode,tiny);
  const leaks=red.reduce((n,x,i)=>n+(x!==limited[i]),0);
  require(leaks && red.every((x,i)=>x===guarded[i]),'Reused an unrelated old hue');
  return {integer,peak,affected,margin,leaks};
}

function axial(current,prior,draw){
  const {width:w,height:h}=current.image;
  let matches=0,unprotected=0;
  for(const horizontal of [false,true])for(let i=-16;i<=16;i++){
    const phase=i/16,offset=[-.5,.125,.4375,-.0625][i&3];
    const line=(texture,t)=>fill(texture,(x,y)=>{
      const u=horizontal?y-h/2:x-w/2;
      const v=Math.round(255*stripCoverage(u,0,1,1,0,t));
      return [v,255-v,v>>1];
    });
    line(current,phase);
    line(prior,phase+offset);
    const maps=horizontal?shift(w,h,.25,offset):shift(w,h,offset,.25);
    const control=draw('adaptive'),axes=draw('turnAxes',maps);
    for(const mode of ['turn','turnSignal']){
      const limited=draw(mode,maps);
      require(control.every((x,j)=>x===limited[j]),'Axial strip changed');
    }
    matches++;
    if(control.some((x,j)=>x!==axes[j]))unprotected++;
  }
  require(unprotected>0,'Missing axial comparison');
  return {matches,unprotected};
}

// A unit-width strip in source texels, sampled as area on both grids.
// Translate the chart to isolate phase from the perspective mapping.
function strips(current,prior,draw,scale,slope){
  const {width:w,height:h}=current.image;
  const guide=shift(w,h,-.375,-.125);
  const metrics=methods.map(()=>({energy:0,delta:0,area:0,bias:0,range:0,position:0,peak:0}));
  const minima=methods.map(()=>new Float64Array(H).fill(Infinity));
  const maxima=methods.map(()=>new Float64Array(H).fill(-Infinity));
  const last=methods.map(()=>new Float64Array(W*H));
  let count=0,pairs=0,rows=0;
  const step=.375+.125*slope;
  const line=(texture,phase)=>fill(texture,(i,j)=>{
    const value=Math.round(255*stripCoverage(i-w/2,j-h/2,1,1,slope,phase));
    return [value,value,value];
  });
  for(let n=-8;n<=8;n++){
    const phase=n*step;
    line(current,phase);
    line(prior,phase-step);
    const images=methods.map(name=>draw(name,guide));
    for(let j=8;j<H-8;j++){
      const y=(j-H/2)*scale;
      const area=methods.map(()=>0),moment=methods.map(()=>0),peak=methods.map(()=>0);
      let full=0,centre=0,highest=0;
      for(let i=0;i<W;i++){
        const x=(i-W/2)*scale;
        if(Math.abs(x+slope*y)>9)continue;
        const truth=255*stripCoverage(x,y,scale,scale,slope,phase);
        const k=j*W+i;
        full+=truth;
        centre+=truth*i;
        highest=Math.max(highest,truth);
        for(let m=0;m<images.length;m++){
          const v=images[m][4*k],error=v-truth,score=metrics[m];
          area[m]+=v;
          moment[m]+=i*v;
          peak[m]=Math.max(peak[m],v);
          score.energy+=error**2;
          if(n>-8)score.delta+=(error-last[m][k])**2;
          last[m][k]=error;
        }
        count++;
        if(n>-8)pairs++;
      }
      require(Math.abs(full*scale/255-Math.hypot(slope,1))<1e-8,'Clipped reference');
      for(const [m,score] of metrics.entries()){
        require(area[m]>0,'Missing strip');
        const change=area[m]/full-1;
        score.area+=change**2;
        score.bias+=change;
        minima[m][j]=Math.min(minima[m][j],change);
        maxima[m][j]=Math.max(maxima[m][j],change);
        score.range=Math.max(score.range,maxima[m][j]-minima[m][j]);
        score.position+=(moment[m]/area[m]-centre/full)**2;
        score.peak+=(peak[m]-highest)**2;
      }
      rows++;
    }
  }
  const scores=Object.fromEntries(methods.map((m,i)=>{
    const r=metrics[i];
    return [m,{rms:Math.sqrt(r.energy/count),motion:Math.sqrt(r.delta/pairs),
      area:Math.sqrt(r.area/rows),bias:r.bias/rows,range:r.range,
      position:Math.sqrt(r.position/rows),peak:Math.sqrt(r.peak/rows)}];
  }));
  for(const metric of ['rms','motion']){
    const a=scores.adaptive[metric],b=scores.turn[metric];
    require(slope?b<a:b===a,'Unexpected strip '+metric+' at '+slope);
  }
  return {slope,scores};
}

// Restore the actual renderer used by this check. Its context object may
// survive even though neither of the raw textures contains a valid image.
async function restore(r){
  const gl=r.getContext(),loss=gl.getExtension('WEBGL_lose_context');
  require(loss,'Missing context loss control');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const geometry=new T.PlaneGeometry(2,2);
  const surface=new T.ShaderMaterial({
    vertexShader:'void main(){gl_Position=vec4(position,1.);}',
    fragmentShader:'void main(){gl_FragColor=vec4(fract(gl_FragCoord.xy*.37),.25,1.);}',
  });
  const mesh=new T.Mesh(geometry,surface);
  mesh.frustumCulled=false;
  scene.add(mesh);
  const pass=spatialResolve(r,'turn'),fallback=spatialResolve(r,'adaptive');
  const render=r.render,used=[];
  r.render=function(root,cam){
    if(root.material?.uniforms?.reuse)used.push(root.material.uniforms.reuse.value);
    return render.call(this,root,cam);
  };
  function draw(method,time){
    require(method.draw(scene,camera,.5,time),'Failed to draw after reset');
    const pixels=new Uint8Array(4*W*H);
    gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    require(gl.getError()===gl.NO_ERROR && !gl.isContextLost(),'Failed to read after reset');
    return pixels;
  }
  function event(name){
    return new Promise((ok,fail)=>{
      const timer=setTimeout(()=>fail(Error('Timeout on '+name)),10000);
      r.domElement.addEventListener(name,()=>{clearTimeout(timer);ok();},{once:true});
    });
  }
  try{
    draw(pass,0);
    camera.rotateY(.01);
    draw(pass,16);
    const lost=event('webglcontextlost');
    loss.loseContext();
    await lost;
    require(!pass.draw(scene,camera,.5,20),'Drew during loss');
    // The test owns its scene. Release its resources independently.
    geometry.dispose();
    surface.dispose();
    await new Promise(ok=>setTimeout(ok,0));
    const restored=event('webglcontextrestored');
    loss.restoreContext();
    await restored;
    camera.rotateY(.01);
    const first=draw(pass,32),control=draw(fallback,32);
    require(first.every((v,i)=>v===control[i]),'Reused pixels on restoration');
    camera.rotateY(.01);
    draw(pass,48);
    require(used.join(',')==='false,true,false,true','History after reset '+used);
    return used;
  }finally{
    r.render=render;
    const errors=[];
    for(const [name,resource] of Object.entries({pass,fallback,geometry,surface})){
      resource.dispose();
      const e=gl.getError();
      if(e)errors.push(name+' '+e);
    }
    require(!errors.length,'After context restoration '+errors.join(', '));
  }
}

export async function check(r){
  const gl=r.getContext();
  r.setSize(W,H,false);
  const restored=await restore(r);
  const filters=Object.fromEntries(methods.map(m=>[m,spatialFilter(m)]));
  try{
    const grids=[.5,.65].map(scale=>{
      const w=W*scale,h=H*scale,current=input(w,h),prior=input(w,h);
      function draw(name,maps){
        const result=new Uint8Array(4*W*H);
        filters[name].draw(r,current,prior,maps);
        gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,result);
        require(gl.getError()===gl.NO_ERROR,'Invalid turn readback');
        return result;
      }
      try{
        return {scale,changes:changing(current,prior,draw,'turn'),
          signal:changing(current,prior,draw,'turnSignal'),axial:axial(current,prior,draw),
          strips:[0,.03125,.125,.375,.875,-.875].map(slope=>strips(current,prior,draw,scale,slope))};
      }finally{current.dispose();prior.dispose();}
    });
    return {restored,grids};
  }finally{for(const filter of Object.values(filters))filter.dispose();}
}
