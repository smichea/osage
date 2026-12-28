// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {spatialFilter} from './spatial-resolve.mjs';

// Compare three opaque RGBA8 images on the same display grid. A measured
// edge includes the current pixel, its left neighbour and the one below.
export function resolutionErrors(width,reference,fine,selected){
  if(![reference,fine,selected].every(a=>a instanceof Uint8Array && a.length===reference.length) ||
     !Number.isSafeInteger(width) || width<1 || !reference.length || reference.length%(4*width))
    throw new RangeError('Expected complete, equally sized RGBA8 images');
  const stats=()=>({energy:0,edgeEnergy:0,over16:0});
  const size=stats(),geometry=stats(),total=stats();
  let cross=0,edges=0,added=0,cleared=0,changed=0,localSize=0;
  const stride=4*width;
  for(let i=0;i<reference.length;i+=4){
    if(reference[i+3]!==255 || fine[i+3]!==255 || selected[i+3]!==255)
      throw Error('Expected opaque display images');
    let s2=0,g2=0,t2=0,sMax=0,gMax=0,tMax=0,edge=false;
    for(let k=i;k<i+3;k++){
      const v=reference[k],s=fine[k]-v,g=selected[k]-fine[k],t=selected[k]-v;
      s2+=s*s;g2+=g*g;t2+=t*t;cross+=2*s*g;
      sMax=Math.max(sMax,Math.abs(s));
      gMax=Math.max(gMax,Math.abs(g));
      tMax=Math.max(tMax,Math.abs(t));
      if((i%stride && Math.abs(v-reference[k-4])>=24) ||
         (i>=stride && Math.abs(v-reference[k-stride])>=24))edge=true;
    }
    size.energy+=s2;geometry.energy+=g2;total.energy+=t2;
    if(edge){
      edges++;
      size.edgeEnergy+=s2;geometry.edgeEnergy+=g2;total.edgeEnergy+=t2;
    }
    if(g2){changed++;localSize+=s2;}
    if(sMax>16)size.over16++;
    if(gMax>16)geometry.over16++;
    if(tMax>16)total.over16++;
    if(sMax<=16 && tMax>16)added++;
    if(sMax>16 && tMax<=16)cleared++;
  }
  if(total.energy!==size.energy+geometry.energy+cross || total.over16!==size.over16+added-cleared)
    throw Error('Inconsistent error decomposition');
  return {pixels:reference.length/4,edges,changed,localSize,size,geometry,total,cross,added,cleared};
}

async function decode({file,hash},width,height){
  const res=await fetch('/frames/'+file);
  if(!res.ok)throw Error('Missing capture '+file);
  const image=await createImageBitmap(await res.blob(),{
    imageOrientation:'flipY',premultiplyAlpha:'none',colorSpaceConversion:'none',
  });
  let bytes;
  try{
    if(image.width!==width || image.height!==height)throw Error('Wrong grid '+file);
    const ctx=new OffscreenCanvas(width,height).getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0);
    bytes=new Uint8Array(ctx.getImageData(0,0,width,height).data.buffer);
  }finally{image.close();}
  // The original hashes cover raw bottom-up WebGL pixels, not PNG bytes.
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  if(Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==hash)
    throw Error('Capture differs from WebGL readback '+file);
  return bytes;
}

function source(bytes,width,height){
  const texture=new T.DataTexture(bytes,width,height);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

// Count opportunities, not instructions retired by a particular driver.
// Pairs of output rows start on the same origin as gl_FragCoord.
export function flatCells(data,w,h,width,height){
  if(!(data instanceof Uint8Array) || data.byteLength!==4*w*h || data.byteOffset%4 ||
     ![w,h,width,height].every(n=>Number.isSafeInteger(n) && n>0) || width%2 || height%2)
    throw new RangeError('Expected aligned RGBA8 and complete output quads');
  const words=new Uint32Array(data.buffer,data.byteOffset,w*h);
  const columns=Int32Array.from({length:width},(_,x)=>Math.floor((x+.5)*w/width-.5));
  const previous=new Uint8Array(width);
  let pixels=0,quads=0;
  for(let y=0;y<height;y++){
    const j=Math.floor((y+.5)*h/height-.5);
    const row=w*Math.max(j,0),next=w*Math.min(j+1,h-1);
    let leftFlat=false;
    for(let x=0;x<width;x++){
      const a=Math.max(0,columns[x]),b=Math.min(w-1,columns[x]+1);
      const v=words[row+a];
      const flat=v===words[row+b] && v===words[next+a] && v===words[next+b];
      if(flat)pixels++;
      if(y%2===0)previous[x]=flat;
      else if(x%2 && leftFlat && flat && previous[x-1] && previous[x])quads++;
      leftFlat=flat;
    }
  }
  return {pixels,quads};
}

function timings(r,texture,controls){
  const gl=r.getContext(),pixel=new Uint8Array(4),samples=[];
  // Both programs and the texture are warm. Synchronize before the
  // first block and include one blocking pixel read in every sample.
  const finish=()=>gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);
  finish();
  for(const k of [0,1,1,0,1,0,0,1]){
    const start=performance.now();
    controls[k].draw(r,texture);
    finish();
    samples.push(performance.now()-start);
  }
  return samples;
}

function comparePixels(a,b,label){
  const x=new Uint32Array(a.buffer,a.byteOffset,a.length/4);
  const y=new Uint32Array(b.buffer,b.byteOffset,b.length/4);
  for(let i=0;i<x.length;i++)if(x[i]!==y[i])throw Error(label+' mismatch at '+i);
}

export async function check(r,{manifest,receipt,views,time}){
  const gl=r.getContext(),{width,height}=views[0].frames.at(-1);
  if(!gl.getContextAttributes().alpha)throw Error('Missing output coverage channel');
  r.setClearColor(0,0);
  r.setSize(width,height,false);
  if(gl.drawingBufferWidth!==width || gl.drawingBufferHeight!==height)
    throw Error('Wrong output grid');
  const methods=['linear','centre','bounded','hermite','adaptive'];
  const filters=Object.fromEntries([...methods,'hermiteFlat'].map(m=>[m,spatialFilter(m)]));
  const fine=new Uint8Array(4*width*height),selected=new Uint8Array(fine.length);
  function draw(filter,input,dst){
    // Transparent pixels mark unwritten fragments or missing readback.
    dst.fill(0);
    r.clear(true,false,false);
    filter.draw(r,input);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    if(gl.getError()!==gl.NO_ERROR || gl.isContextLost())throw Error('Invalid readback');
  }
  const rows=[];
  try{
    for(const {label,frames} of views){
      const last=frames.at(-1);
      const reference=await decode(last.full,width,height);
      const nativeAuto=await decode(last.auto,width,height);
      // Check the upload, orientation and colour conversion on the GPU
      // independently of the source hashes and the error decomposition.
      for(const [bytes,dst] of [[reference,fine],[nativeAuto,selected]]){
        const input=source(bytes,width,height);
        try{draw(filters.linear,input,dst);}finally{input.dispose();}
        comparePixels(dst,bytes,'Native '+label);
      }
      const native=resolutionErrors(width,reference,fine,selected);
      if(native.total.over16!==last.over16)throw Error('Native control mismatch '+label);
      for(const frame of frames.slice(0,-1)){
        const {width:w,height:h}=frame;
        const full=await decode(frame.full,w,h),auto=await decode(frame.auto,w,h);
        if(resolutionErrors(w,full,full,auto).total.over16!==frame.over16)
          throw Error('Source control mismatch '+label+' '+h);
        const coverage=flatCells(auto,w,h,width,height);
        const inputs=[source(full,w,h),source(auto,w,h)];
        const results={};
        let samples;
        try{
          for(const method of methods){
            draw(filters[method],inputs[0],fine);
            draw(filters[method],inputs[1],selected);
            const score=resolutionErrors(width,reference,fine,selected);
            if(!score.changed)throw Error('Lost detail difference '+label+' '+h);
            results[method]=score;
            if(method==='hermite'){
              for(const [k,dst] of [fine,selected].entries()){
                const baseline=dst.slice();
                draw(filters.hermiteFlat,inputs[k],dst);
                comparePixels(dst,baseline,'Hermite '+label+' '+h+' role '+k);
              }
              results.hermiteFlat=score;
            }
          }
          if(time)samples=timings(r,inputs[1],[filters.hermite,filters.hermiteFlat]);
        }finally{for(const t of inputs)t.dispose();}
        rows.push({label,height:h,native,results,coverage,samples});
      }
    }
    return {manifest,receipt,width,height,rows};
  }finally{for(const filter of Object.values(filters))filter.dispose();}
}
