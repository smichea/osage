// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

// Keep the broad phase in uniforms so rejected rigs need no texture reads.
export function boundStreetPose(data,base,spheres,index){
  let radius=0;
  for(let i=base;i<base+120;i+=4){
    const x=data[i]-data[base],y=data[i+1]-data[base+1],z=data[i+2]-data[base+2];
    radius=Math.max(radius,Math.sqrt(x*x+y*y+z*z)+data[(i&~7)+3]);
  }
  spheres[index]=data[base];
  spheres[index+1]=data[base+1];
  spheres[index+2]=data[base+2];
  spheres[index+3]=radius;
}

// The route and municipal views each share one pose texture across receivers.
export function streetJoints(renderer){
  const capacity=16,data=new Float32Array(120*capacity);
  const pixels=new Float32Array(data.length);
  const texture=new THREE.DataTexture(pixels,30,capacity,THREE.RGBAFormat,THREE.FloatType);
  // A culled street may receive several pose updates before the next upload.
  let pending=0;
  function refreshTexture(){
    pending=(1<<capacity)-1;
    texture.clearUpdateRanges();
    texture.needsUpdate=true;
  }
  refreshTexture();
  texture.onUpdate=()=>{pending=0;};
  renderer.domElement.addEventListener('webglcontextrestored',refreshTexture);
  const links={data,update,dispose,map:{value:texture},count:{value:0},spheres:{value:new Float32Array(4*capacity)}};
  function update(count){
    links.count.value=count;
    let changed=0;
    for(let i=0;i<links.count.value;i++){
      const base=i*120,end=base+120;
      let j=base;
      while(j<end && data[j]===pixels[j])j++;
      if(j===end)continue;
      for(;j<end;j++)pixels[j]=data[j];
      boundStreetPose(data,base,links.spheres.value,i*4);
      changed|=1<<i;
    }
    if(changed){
      pending|=changed;
      texture.clearUpdateRanges();
      if((pending&(pending-1))===0)texture.addUpdateRange((31-Math.clz32(pending))*120,120);
      texture.needsUpdate=true;
    }
  }
  function dispose(){
    renderer.domElement.removeEventListener('webglcontextrestored',refreshTexture);
    texture.dispose();
  }
  return links;
}

// Opposite samples keep the centroid fixed even at this small budget.
const disc=[];
for(let i=0;i<4;i++){
  const r=Math.sqrt((i+.5)/4),angle=i*Math.PI*(3-Math.sqrt(5))*.5;
  for(const sign of [-1,1])disc.push(`vec2(${(sign*r*Math.cos(angle)).toFixed(8)},${(sign*r*Math.sin(angle)).toFixed(8)})`);
}

// Dimensions follow the detailed hatchback in road-body.js, +Z forward.
export const carVolumes=`
  uniform vec4 carPoses[16];
  uniform int carCount;
  vec3 chassisVector(vec4 q,vec3 v){
    return v+2.*cross(q.xyz,cross(q.xyz,v)+q.w*v);
  }
  void carPlane(inout vec2 span,float origin,float slope,float limit){
    if(abs(slope)<1e-7){
      if(origin>limit)span=vec2(1.,0.);
    }else if(slope<0.)span.x=max(span.x,(limit-origin)/slope);
    else span.y=min(span.y,(limit-origin)/slope);
  }
  void carSlab(inout vec2 span,float p,float d,float extent){
    carPlane(span,p,d,extent);
    carPlane(span,-p,-d,extent);
  }
  vec2 carBody(vec3 p,vec3 d){
    vec2 body=vec2(0.,1e5);
    carSlab(body,p.x,d.x,.865);
    carSlab(body,p.y,d.y,.31);
    carSlab(body,p.z,d.z,2.05);
    for(int i=0;i<2;i++){
      float k=i==0?-.51:.51;
      carSlab(body,p.x+k*p.z,d.x+k*d.z,.88+.51*1.70);
    }
    return body;
  }
  vec2 carCabin(vec3 p,vec3 d,float profile){
    // Rear and front insets at the roof edge, matching road-body.js.
    vec2 inset=profile==1.?vec2(.105,.59):profile==2.?vec2(.74,.84):vec2(.46,.72);
    vec2 cabin=vec2(0.,1e5);
    carSlab(cabin,p.y-.574,d.y,.264);
    float h=(p.y-.32)/.518,dh=d.y/.518;
    carPlane(cabin,p.x+.119*h,d.x+.119*dh,.716);
    carPlane(cabin,-p.x+.119*h,-d.x+.119*dh,.716);
    carPlane(cabin,p.z+inset.y*h,d.z+inset.y*dh,1.055);
    carPlane(cabin,-p.z+inset.x*h,-d.z+inset.x*dh,1.68);
    return cabin;
  }
`;

export const streetTraffic=carVolumes+`
  bool carHit(vec3 p,vec3 d,float profile){
    vec2 body=carBody(p,d);
    if(body.x<=body.y)return true;
    vec2 cabin=carCabin(p,d,profile);
    if(cabin.x<=cabin.y)return true;

    for(int side=0;side<2;side++){
      vec2 tyre=vec2(0.,1e5);
      carSlab(tyre,p.x-(side==0?-.76:.76),d.x,.135);
      if(tyre.x>tyre.y)continue;
      for(int axle=0;axle<2;axle++){
        vec2 r=p.yz-vec2(-.358,axle==0?-1.28:1.28);
        float t=clamp(-dot(r,d.yz)/max(1e-12,dot(d.yz,d.yz)),tyre.x,tyre.y);
        r+=d.yz*t;
        if(dot(r,r)<=.09)return true;
      }
    }
    return false;
  }
  const vec2 carDisc[${disc.length}]=vec2[](${disc.join(',')});
  float trafficVisibility(vec3 point,vec3 sunDir){
    const float spread=.008;
    int candidates=0;
    for(int i=0;i<carCount;i++){
      vec3 delta=point-carPoses[2*i].xyz;
      float along=max(0.,-dot(delta,sunDir));
      vec3 offset=delta+sunDir*along;
      float reach=2.4+spread*(along+2.4);
      if(dot(offset,offset)<=reach*reach)candidates|=1<<i;
    }
    if(candidates==0)return 1.;
    vec3 side=normalize(cross(sunDir,abs(sunDir.y)>.9999?vec3(1.,0.,0.):vec3(0.,1.,0.)));
    vec3 up=cross(side,sunDir);
    float visible=0.;
    for(int k=0;k<carDisc.length();k++){
      vec2 uv=carDisc[k]*spread;
      vec3 ray=sunDir+uv.x*side+uv.y*up;
      bool blocked=false;
      for(int i=0;i<carCount;i++){
        if((candidates&(1<<i))==0)continue;
        vec4 q=carPoses[2*i+1];
        if(carHit(chassisVector(q,point-carPoses[2*i].xyz),chassisVector(q,ray),carPoses[2*i].w)){
          blocked=true;
          break;
        }
      }
      if(!blocked)visible+=1.;
    }
    return visible/float(carDisc.length());
  }
`;

// Both receivers use world-space joint endpoints and a world-space light ray.
export function projectCapsules(shader,links,pair,shadowedOnly=false) {
  const textured=!!links.map;
  if(shadowedOnly){
    shader.uniforms.carPoses=links.cars;
    shader.uniforms.carCount=links.carCount;
  }
  if(textured){
    shader.uniforms.streetJoints=links.map;
    shader.uniforms.streetCount=links.count;
    shader.uniforms.streetBounds=links.spheres;
  }else shader.uniforms.riseLinks=links;
  const hook='getDirectionalLightInfo( directionalLight, directLight );';
  const lighting=THREE.ShaderChunk.lights_fragment_begin;
  if(!lighting.includes(hook))throw Error('Missing directional light hook');
  shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`
    #include <common>
    ${textured?`
    ${shadowedOnly?streetTraffic:''}
    uniform highp sampler2D streetJoints;
    uniform int streetCount;
    uniform vec4 streetBounds[${links.spheres.value.length/4}];`:
    `uniform vec4 riseLinks[${pair?60:30}];`}
    float casterVisibility(vec3 point, vec3 sunDir, int base){
      ${textured?`
      vec3 delta=point-streetBounds[base].xyz;
      ${shadowedOnly?'':'if(dot(delta,delta)>36.0)return 1.0;'}
      float bound=streetBounds[base].w;
      float along=max(0.0,-dot(delta,sunDir));
      vec3 offset=delta+along*sunDir;
      // Every capsule centre is at most bound farther along the ray.
      float reach=bound+.012+.024*(along+bound);
      if(dot(offset,offset)>reach*reach)return 1.0;`:
      `if(riseLinks[base].w<=0.0)return 1.0;
      vec3 delta=point-riseLinks[base].xyz;
      if(dot(delta,delta)>36.0)return 1.0;`}
      float visibility=1.0;
      for(int k=0;k<30;k+=2){
        vec4 joint=${textured?'texelFetch(streetJoints,ivec2(k,base),0)':'riseLinks[base+k]'};
        vec3 endPoint=${textured?'texelFetch(streetJoints,ivec2(k+1,base),0)':'riseLinks[base+k+1]'}.xyz;
        vec3 start=joint.xyz-point;
        vec3 axis=endPoint-joint.xyz;
        vec3 projected=axis-sunDir*dot(axis,sunDir);
        float t=clamp(-dot(start,projected)/max(1e-8,dot(projected,projected)),0.0,1.0);
        vec3 nearest=start+t*axis;
        float depth=dot(nearest,sunDir);
        float radius=joint.w;
        if(depth<=-radius)continue;
        float edge=length(nearest-max(0.0,depth)*sunDir)-radius;
        float blur=.012+.024*max(0.0,depth);
        visibility=min(visibility,smoothstep(-blur,blur,edge));
      }
      return visibility;
    }
    float riseVisibility(vec3 point, vec3 sunDir){
      ${textured?`
      float visibility=${shadowedOnly?'trafficVisibility(point,sunDir)':'1.0'};
      if(visibility==0.0)return 0.0;
      for(int i=0;i<streetCount;i++){
        visibility=min(visibility,casterVisibility(point,sunDir,i));
        if(visibility==0.0)break;
      }
      return visibility;`:`
      float first=casterVisibility(point,sunDir,0);
      return ${pair?'min(first,casterVisibility(point,sunDir,30))':'first'};`}
    }
  `).replace('#include <lights_fragment_begin>',lighting.replace(hook,hook+`
    ${shadowedOnly?'#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )':''}
    directLight.color*=riseVisibility(cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz,
      normalize((vec4(directLight.direction,0.)*viewMatrix).xyz));
    ${shadowedOnly?'#endif':''}
  `));
}
