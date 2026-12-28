// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {finish} from './surface-recipes.mjs';
import {previewTint,fillPreview} from './surface-preview-data.mjs';
export {samplePreview} from './surface-preview-data.mjs';

function key({version,room,material,surface=0}) {
  return [version,room,material,surface].join('/');
}

/** Build only for finishes about to become visible. With background:true
 * prepare only the tints now and fill the atlas on the pool's worker
 * after pin(). The entire allocation counts against the pool. */
export function surfacePreview(recipes,{
  size=8,maxBytes=Infinity,maxTextureSize=2048,background=false,
}={}) {
  if((size!==8 && size!==16) || !Array.isArray(recipes) || !recipes.length || typeof background!=='boolean' ||
     !(maxBytes===Infinity || Number.isSafeInteger(maxBytes) && maxBytes>=0) ||
     !Number.isSafeInteger(maxTextureSize) || maxTextureSize<1)
    throw new RangeError('Invalid surface preview budget');
  const unique=new Map();
  for(const recipe of recipes) {
    finish(recipe);
    const {version,room,material,surface=0}=recipe;
    unique.set(key(recipe),{version,room,material,surface});
  }
  const stride=size+2, cols=Math.ceil(Math.sqrt(unique.size));
  const width=cols*stride, height=Math.ceil(unique.size/cols)*stride;
  if(width>maxTextureSize || height>maxTextureSize || width*height*2>maxBytes)
    throw new RangeError('Surface preview exceeds budget');
  const data=new Uint8Array(width*height*2);
  const slots=new Map();
  for(const [id,recipe] of unique) {
    const [red,other,roughness]=previewTint(recipe);
    const col=(slots.size%cols)*stride+1, row=Math.floor(slots.size/cols)*stride+1;
    slots.set(id,{roughness:Math.round(roughness),mean:new T.Vector2(red/255,other/255),
      region:new T.Vector4(col/width,row/height,size/width,size/height)});
  }
  const map=new T.DataTexture(data,width,height,T.RGFormat);
  const input={recipes:[...unique.values()],size,data};
  function accept(result) {
    if(!(result?.data instanceof Uint8Array) || result.data.length!==2*width*height ||
       !(result.means instanceof Float32Array) || result.means.length!==slots.size*3 ||
       !result.means.every(v=>v>=0 && v<=255))
      throw new RangeError('Invalid surface preview packet');
    map.image.data=result.data;
    let i=0;
    for(const slot of slots.values()) {
      slot.mean.set(result.means[i++]/255,result.means[i++]/255);
      slot.roughness=result.means[i++];
    }
  }
  if(!background)accept(fillPreview(input));
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  let pin,disposed=false;
  map.addEventListener('dispose',()=>{
    disposed=true;
    pin=undefined;
  });
  // A shader can outlive a pinned map. Dereference the reservation on
  // every use so a later fallback cannot upload a disposed texture.
  const sampler={get value(){return pin?.current??null;}};
  const scale={get value(){return pin?.current?size:0;}};
  for(const slot of slots.values())Object.assign(slot,{sampler,scale});
  return {
    bytes:data.byteLength,
    pin(pool,minFreeBytes=0) {
      if(disposed || pin)throw new Error('Surface preview already pinned or disposed');
      pin=pool.pin(map,minFreeBytes,background?{input,accept}:undefined);
    },
    get current(){return pin?.current;},
    get(recipe) {
      finish(recipe);
      const result=slots.get(key(recipe));
      if(!result)throw new RangeError('Finish missing from surface preview');
      return result;
    },
    dispose(){
      if(disposed)return;
      map.dispose();
    },
  };
}
