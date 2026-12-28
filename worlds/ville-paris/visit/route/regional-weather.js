// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const fields=['sunX','sunY','sunZ','cloud','rainMmH','windX','windZ','wetness'];

// A schedule is valid for one Welcome. Keep the region clock in bigint
// until after the modulo, including on a late join and after a gap.
export function weatherCycle({weather:keys,weatherHz:hz}){
  if(!keys?.length)return;
  if(keys.length<2 || keys.length>128 || !Number.isInteger(hz) || hz<=0 || hz>1000 ||
      keys[0].tick!==0 || !fields.every(k=>keys.at(-1)[k]===keys[0][k]) ||
      keys.some((key,i)=>!Number.isInteger(key.tick) || (i && key.tick<=keys[i-1].tick) ||
        fields.some(k=>!Number.isFinite(key[k])) || key.sunY<=0 ||
        key.cloud<0 || key.cloud>1 || key.wetness<0 || key.wetness>1 || key.rainMmH<0))
    throw Error('Cycle météo régional invalide.');
  // One fixed projection for the episode, including late joins during drying.
  const peak=keys.reduce((a,b)=>a.rainMmH>=b.rainMmH?a:b);
  const rainWindX=peak.rainMmH?peak.windX:0,rainWindZ=peak.rainMmH?peak.windZ:0;
  const period=BigInt(keys.at(-1).tick),periodSeconds=keys.at(-1).tick/hz;
  return tick=>{
    const phase=Number(tick%period);
    let i=1;
    while(keys[i].tick<=phase)i++;
    const a=keys[i-1],b=keys[i],t=(phase-a.tick)/(b.tick-a.tick);
    const frame={tick,tickHz:hz,seconds:phase/hz,periodSeconds,rainWindX,rainWindZ};
    for(const k of fields)frame[k]=a[k]+(b[k]-a[k])*t;
    const length=Math.hypot(frame.sunX,frame.sunY,frame.sunZ);
    frame.sunX/=length;
    frame.sunY/=length;
    frame.sunZ/=length;
    return frame;
  };
}

// One simulated second per minute of the fictional Paris day. Seek from
// the full region tick, independently of the shorter rain episode.
export function tradingHours(frame){
  if(typeof frame?.tick!=='bigint' || frame.tick<0n || !Number.isInteger(frame.tickHz) ||
      frame.tickHz<1 || frame.tickHz>1000)return;
  const hz=frame.tickHz;
  const phase=(Number(frame.tick%BigInt(1440*hz))+1080*hz)%(1440*hz);
  const minute=Math.floor(phase/hz);
  // Fold the day at noon. The two ramps run in opposite directions.
  const dawn=minute<720;
  const t=Math.max(0,Math.min(1,(phase-(dawn?390:1110)*hz)/(30*hz)));
  const fade=t*t*(3-2*t);
  const night=dawn?1-fade:fade;
  const arc=night===1?null:(phase-390*hz)/(750*hz);
  return {minute,night,arc,open:minute>=480 && minute<1260};
}

// The overcast map is half the daylight width. Match angular footprints
// when sampling explicit levels in reflections.
export function citySkyShader(shader,sky){
  const pair=sky?.userData?.daylight;
  if(!pair)return `
    vec3 cloudSky(vec3 day,vec2 uv,float lod){return day;}
    vec3 cloudSkyGrad(vec3 day,vec2 uv,vec2 dx,vec2 dy){return day;}
  `;
  Object.assign(shader.uniforms,{cloudMap:pair.map,cloudCover:pair.cover});
  return `
    uniform sampler2D cloudMap;
    uniform float cloudCover;
    vec3 cloudSkyGrad(vec3 day,vec2 uv,vec2 dx,vec2 dy){
      if(cloudCover<=0.)return day;
      return mix(day,textureGrad(cloudMap,uv,dx,dy).rgb,cloudCover);
    }
    vec3 cloudSky(vec3 day,vec2 uv,float lod){
      if(cloudCover<=0.)return day;
      return mix(day,textureLod(cloudMap,uv,max(0.,lod-1.)).rgb,cloudCover);
    }
  `;
}

export function cityDaylight(sky,cloudMap,hemisphere,sun){
  const cover={value:0},map={value:cloudMap};
  const lights=[[hemisphere.color,0xd0dfec],[hemisphere.groundColor,0x75858a],[sun.color,0xc9d5df]]
    .map(([target,hex])=>[target,target.clone(),target.clone().setHex(hex)]);
  const direct=sun.intensity,ambient=hemisphere.intensity;
  function bind(cloud){
    if(cloud===undefined || cloud===cover.value)return false;
    cover.value=cloud;
    for(const [target,day,grey] of lights)target.copy(day).lerp(grey,cloud);
    hemisphere.intensity=ambient+(1.45-ambient)*cloud;
    sun.intensity=direct+(.18-direct)*cloud;
    return true;
  }
  sky.userData.daylight={map,cover,bind};
  sky.material.customProgramCacheKey=()=> 'municipal-clouds-1';
  sky.material.onBeforeCompile=shader=>{
    shader.fragmentShader=citySkyShader(shader,sky)+shader.fragmentShader.replace('#include <map_fragment>',`
      #include <map_fragment>
      if(cloudCover>0.)diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(cloudMap,vMapUv).rgb,cloudCover);
    `);
  };
}
