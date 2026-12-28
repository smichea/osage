// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** Array dimensions and nominal costs, independent of Three and the
 * source mesh. All layers survive down to the last 1-by-1 mip. */
export function foliageLayout({size=128,layers=12,filter='direct'}={}) {
  if((size!==64 && size!==128) || (layers!==8 && layers!==12) ||
     (filter!=='direct' && !(filter==='box' && size===64)))
    throw new RangeError('Unsupported foliage layout');
  const grid=filter==='box'?256:2*size;
  const baseBytes=4*size*size*layers;
  const textureBytes=4*layers*((4*size*size-1)/3);
  const rasterBytes=16*grid*grid+(filter==='box'?4*128*128:0);
  return {size,layers,filter,grid,baseBytes,textureBytes,rasterBytes};
}

const choices=[foliageLayout(),foliageLayout({size:64,filter:'box'}),foliageLayout({size:64})];

// Private copies of the three slices plus one projected XYZ per vertex.
function inputBytes({positions,colors,ids}) {
  if(!(positions instanceof Float32Array || positions instanceof Float64Array) ||
     !(colors instanceof Float32Array || colors instanceof Float64Array) ||
     !(ids instanceof Uint16Array || ids instanceof Uint32Array) ||
     !positions.length || positions.length%3 || colors.length!==positions.length ||
     !ids.length || ids.length%3)return 0;
  return positions.byteLength+colors.byteLength+ids.byteLength+4*positions.length;
}

/** One allowance shared by the atlas jobs of a view or district. Counts
 * typed arrays and texture payload only. The caller budgets geometry,
 * the original model and its other material streams separately. */
export function foliageBudget({maxTextureBytes=Infinity,maxCpuBytes=Infinity}={}) {
  for(const limit of [maxTextureBytes,maxCpuBytes])
    if(limit!==Infinity && (!Number.isSafeInteger(limit) || limit<0))
      throw new RangeError('Invalid foliage byte limit');
  let cpuBytes=0,textureBytes=0;
  return {
    usage:()=>({cpuBytes,textureBytes}),
    /** Snapshot of space needed after each installation in a serial list.
     * Await each job. Replan the remaining suffix after an early release
     * or failure to protect newly feasible models. */
    plan(inputs) {
      const low=choices.at(-1),later=new Array(inputs.length);
      let cpu=0,texture=0;
      // Protect only models which fit in caller order at minimum cost.
      for(const [i,input] of inputs.entries()){
        const bytes=inputBytes(input);
        if(!bytes || cpuBytes+cpu+bytes+low.rasterBytes+low.baseBytes>maxCpuBytes ||
           textureBytes+texture+low.textureBytes>maxTextureBytes)continue;
        later[i]=bytes+low.rasterBytes;
        cpu+=low.baseBytes;
        texture+=low.textureBytes;
      }
      // The current scratch is gone by the time the next job starts.
      cpu=texture=0;
      for(let i=inputs.length-1;i>=0;i--){
        const scratch=later[i];
        later[i]={cpuBytes:cpu,textureBytes:texture};
        if(!scratch)continue;
        cpu=low.baseBytes+Math.max(scratch,cpu);
        texture+=low.textureBytes;
      }
      return later;
    },
    reserve(input,later) {
      const inputs=inputBytes(input);
      if(!inputs)return;
      // Only a full-size grant can reduce capacity for later jobs.
      const layout=choices.find(l=>textureBytes+l.textureBytes<=maxTextureBytes &&
        cpuBytes+inputs+l.rasterBytes+l.baseBytes<=maxCpuBytes &&
        (!later || l.size===64 || (cpuBytes+l.baseBytes+later.cpuBytes<=maxCpuBytes &&
          textureBytes+l.textureBytes+later.textureBytes<=maxTextureBytes)));
      if(!layout)return;
      let held=inputs+layout.rasterBytes+layout.baseBytes;
      cpuBytes+=held;
      textureBytes+=layout.textureBytes;
      return {
        layout:{...layout},
        settle(){
          if(!held)return;
          cpuBytes-=held-layout.baseBytes;
          held=layout.baseBytes;
        },
        release(){
          if(!held)return;
          cpuBytes-=held;
          textureBytes-=layout.textureBytes;
          held=0;
        },
      };
    },
  };
}
