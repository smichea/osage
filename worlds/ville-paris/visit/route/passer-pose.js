// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {InterpolateLinear,NormalAnimationBlendMode,Quaternion} from 'three';

// A clip can share one interval search across all its joint channels.
// Keep the original track order and let each caller own the output buffer.
export function sharedClipSampler(clip){
  const times=clip.tracks[0]?.times;
  if(!times?.length || !times.every((t,i)=>Number.isFinite(t) && (!i || t>times[i-1])))return;
  const channels=[];
  let size=0;
  for(const track of clip.tracks){
    const width=track.getValueSize();
    const rotation=track.ValueTypeName==='quaternion' && width===4;
    if(!(rotation || (track.ValueTypeName==='vector' && width===3)) ||
       track.getInterpolation()!==InterpolateLinear ||
       track.times.length!==times.length || !track.times.every((t,i)=>t===times[i]))return;
    channels.push({values:track.values,width,rotation,offset:size});
    size+=width;
  }
  function interval(time){
    let lo=0,hi=times.length;
    while(lo<hi){
      const mid=Math.floor((lo+hi)/2);
      if(times[mid]<=time)lo=mid+1;
      else hi=mid;
    }
    const a=Math.max(0,lo-1),b=Math.min(times.length-1,lo);
    const t=a===b?0:(time-times[a])/(times[b]-times[a]);
    return {a,b,t};
  }
  return {size,interval,sample(time,out){
    if(!Number.isFinite(time) || out.length<size)throw RangeError('Invalid pose sample');
    const {a,b,t}=interval(time);
    for(const {values,width,rotation,offset} of channels){
      const left=a*width,right=b*width;
      if(rotation)Quaternion.slerpFlat(out,offset,values,left,values,right,t);
      else for(let j=0;j<width;j++)out[offset+j]=(1-t)*values[left+j]+t*values[right+j];
    }
    return out;
  }};
}

// A single looping action fully owns every animated joint. Leave blending,
// partial clips and ambiguous bindings to the ordinary animation mixer.
export function bindJointPlayer(body,clips){
  const bones=new Map(),namesSeen=new Set();
  body.traverse(node=>{
    if(node.isBone || bones.has(node.name))
      bones.set(node.name,namesSeen.has(node.name)?null:node);
    namesSeen.add(node.name);
  });
  const actions=new Map();
  for(const clip of clips){
    if(clip?.blendMode!==NormalAnimationBlendMode)return;
    const sampler=sharedClipSampler(clip);
    if(!sampler || !(clip.duration>0) || !Number.isFinite(clip.duration) ||
       actions.has(clip.name) || clip.tracks.length!==bones.size*3)return;
    const bindings=new Map(),names=new Set();
    for(const track of clip.tracks){
      const match=/^([^.]+)\.(position|quaternion|scale)$/.exec(track.name);
      const joint=match && bones.get(match[1]);
      if(!joint || names.has(track.name) ||
         (match[2]==='quaternion')!==(track.ValueTypeName==='quaternion'))return;
      names.add(track.name);
      if(!bindings.has(joint))bindings.set(joint,{joint,position:null,scale:null,quaternion:null});
      bindings.get(joint)[match[2]]=track.values;
    }
    actions.set(clip.name,{interval:sampler.interval,bindings:[...bindings.values()],duration:clip.duration});
  }
  if(!actions.size)return;
  const rotation=new Float64Array(4);
  let current,time=0;
  return {
    get time(){return time;},
    advance(name,phase,elapsed,scale){
      const action=actions.get(name);
      if(!action || !Number.isFinite(phase) || phase<0 || phase>=1 ||
         !Number.isFinite(elapsed) || elapsed<0 || !Number.isFinite(scale) || scale<0)
        throw RangeError('Invalid joint animation step');
      const {interval,bindings,duration}=action;
      const next=(current===action?time:phase*duration)+elapsed*scale;
      const wrapped=next-Math.floor(next/duration)*duration;
      if(!Number.isFinite(wrapped))throw RangeError('Invalid pose sample');
      // Bind all three channels or none. Each rotation marks its joint
      // dirty once, after both vector properties have been updated.
      const {a,b,t}=interval(wrapped);
      const left=a*3,right=b*3,s=1-t;
      for(const {position,scale,quaternion,joint} of bindings){
        joint.position.set(s*position[left]+t*position[right],
                           s*position[left+1]+t*position[right+1],
                           s*position[left+2]+t*position[right+2]);
        joint.scale.set(s*scale[left]+t*scale[right],
                        s*scale[left+1]+t*scale[right+1],
                        s*scale[left+2]+t*scale[right+2]);
        Quaternion.slerpFlat(rotation,0,quaternion,a*4,quaternion,b*4,t);
        joint.quaternion.fromArray(rotation,0);
        joint.matrixWorldNeedsUpdate=true;
      }
      current=action;
      time=wrapped;
    }
  };
}
