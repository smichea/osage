// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {spatialFilter} from './spatial-resolve.mjs';

// Area fraction of a pixel covered by a strip of unit perpendicular
// thickness about x + slope*y = phase. Reflect descending intervals
// before integrating the sum of two independent uniform coordinates.
export function stripCoverage(x,y,dx,dy,slope,phase){
  const b=Math.abs(slope)*dy,half=.5*Math.hypot(1,slope);
  const centre=phase-x-slope*(slope<0?y+dy:y);
  const square=t=>t>0?t*t:0;
  function below(t){
    if(t<=0)return 0;
    if(t>=dx+b)return 1;
    if(!b)return t/dx;
    return (t*t-square(t-dx)-square(t-b))/(2*dx*b);
  }
  return below(centre+half)-below(centre-half);
}

const W=160,H=120,margin=8,steps=16;
const modes=['linear','bounded','adaptive'];

function source(scale){
  const w=W*scale,h=H*scale;
  const texture=new T.DataTexture(new Uint8Array(4*w*h),w,h);
  texture.minFilter=texture.magFilter=T.LinearFilter;
  return texture;
}

function expose({image:{width:w,height:h,data}},pitch,slope,phase){
  const dx=pitch*W/w,dy=pitch*H/h;
  let max=0;
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const coverage=stripCoverage((i-w/2)*dx,(j-h/2)*dy,dx,dy,slope,phase);
    const v=Math.round(255*coverage),k=4*(j*w+i);
    data[k]=data[k+1]=data[k+2]=v;
    data[k+3]=255;
    max=Math.max(max,v);
  }
  return max;
}

function metric(){
  let sum=0,square=0,peak=0,n=0;
  return {
    add(x){sum+=x;square+=x*x;peak=Math.max(peak,Math.abs(x));n++;},
    result(){return {rms:Math.sqrt(square/n),bias:sum/n,max:peak,n};},
  };
}

// Use the full row for area. Keep an unchanging band around the line
// for pixel RMS. A phase step at fixed density is separate from changing
// density at fixed phase. Subtract the ideal change from moving peaks.
export function measureStrips(){
  const pixel=[metric(),metric()],peak=[metric(),metric()],area=[metric(),metric()];
  const moving=[metric(),metric()],jump=metric(),areaJump=metric();
  const position=[metric(),metric()],positionJump=metric();
  const previous=[[],[]];
  return {
    sample(frames,maxima,pitch,slope,phase){
      const length=Math.hypot(1,slope);
      for(let j=margin;j<H-margin;j++){
        const y=(j-H/2)*pitch;
        const peaks=[0,0],sums=[0,0],moments=[0,0];
        const offsets=[0,0];
        let truthPeak=0,truthArea=0,truthMoment=0;
        for(let i=0;i<W;i++){
          const x=(i-W/2)*pitch,truth=stripCoverage(x,y,pitch,pitch,slope,phase);
          const k=4*(j*W+i);
          truthPeak=Math.max(truthPeak,truth);
          truthArea+=truth*pitch;
          truthMoment+=truth*pitch*(x+pitch/2);
          for(let index=0;index<2;index++){
            const bytes=frames[index],v=bytes[k];
            if(bytes[k+3]!==255 || bytes[k+1]!==v || bytes[k+2]!==v || v>maxima[index]+2)
              throw Error('Invalid reconstructed contrast');
            const actual=v/255;
            sums[index]+=actual*pitch;
            moments[index]+=actual*pitch*(x+pitch/2);
            peaks[index]=Math.max(peaks[index],actual);
            if(Math.abs(x+pitch/2+slope*(y+pitch/2))<6)pixel[index].add(actual-truth);
          }
        }
        if(Math.abs(truthArea-length)>1e-10)throw Error('Clipped analytic strip');
        for(let index=0;index<2;index++){
          const centre=moments[index]/sums[index];
          if(!peaks[index] || Math.abs(centre+slope*(y+pitch/2)-phase)>.75*pitch)
            throw Error('Missing or displaced strip');
          offsets[index]=(centre-truthMoment/truthArea)/pitch;
          position[index].add(offsets[index]);
          const error=peaks[index]-truthPeak;
          area[index].add(sums[index]/length-1);
          peak[index].add(error);
          if(previous[index][j]!==undefined)moving[index].add(error-previous[index][j]);
          previous[index][j]=error;
        }
        jump.add(peaks[1]-peaks[0]);
        areaJump.add((sums[1]-sums[0])/length);
        positionJump.add(offsets[1]-offsets[0]);
      }
    },
    result(){
      const pair=items=>items.map(m=>m.result());
      const positions=pair(position);
      // Opposite phases and rows cancel under a half turn. Check the
      // mean in display pixels, separately at each sampling density.
      if(positions.some(p=>!(Math.abs(p.bias)<=1/32)))throw Error('Systematic strip displacement');
      return {pixel:pair(pixel),peak:pair(peak),area:pair(area),moving:pair(moving),
        jump:jump.result(),areaJump:areaJump.result(),position:positions,positionJump:positionJump.result()};
    },
  };
}

export function check(r){
  const gl=r.getContext(),results=[],textures=[source(.65),source(.8)];
  const filters=modes.map(mode=>spatialFilter(mode));
  const frames=[0,1,2].map(()=>new Uint8Array(4*W*H));
  try{
    r.setPixelRatio(1);
    r.setSize(W,H,false);
    if(gl.drawingBufferWidth!==W || gl.drawingBufferHeight!==H)throw Error('Wrong display grid');
    // Crops from two display grids in units of 1/1920 of the view.
    for(const pitch of [1,.5])for(const slope of [.125,-.375,.875]){
      const scores=modes.map(measureStrips);
      for(let n=0;n<=steps;n++){
        const phase=n/steps-.5;
        const maxima=textures.map(t=>{
          const max=expose(t,pitch,slope,phase);
          t.needsUpdate=true;
          return max;
        });
        for(const [index,filter] of filters.entries()){
          for(const [i,frame] of frames.entries()){
            filter.draw(r,textures[i%2]);
            gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,frame);
          }
          if(frames[0].some((v,i)=>frames[2][i]!==v))throw Error('Changed on return to 65%');
          scores[index].sample(frames,maxima,pitch,slope,phase);
        }
      }
      for(const [index,mode] of modes.entries())
        results.push({pitch,slope,mode,...scores[index].result()});
    }
    return results;
  }finally{
    for(const item of [...textures,...filters])item.dispose();
  }
}
