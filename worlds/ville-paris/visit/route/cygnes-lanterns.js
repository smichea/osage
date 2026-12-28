// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

function ironwork(){
  const turn=rows=>new T.LatheGeometry(rows.map(([r,y])=>new T.Vector2(r,y)),8);
  const parts=[
    turn([[0,-.025],[.069,-.025],[.069,.055],[.052,.07],[.052,.21],[.036,.27],
      [.03,.29],[.024,1.12],[.043,1.135],[.043,1.18],[.13,1.24],[.13,1.27],[0,1.27]]),
    turn([[0,1.64],[.207,1.64],[.207,1.67],[.17,1.68],[.054,1.79],
      [.028,1.8],[.043,1.84],[.025,1.875],[0,1.91]])
  ];
  for(let i=0;i<8;i++){
    parts.push(new T.BoxGeometry(.016,.39,.016).rotateX(.14)
      .translate(0,1.455,.151).rotateY(i*Math.PI/4));
  }
  const combined=mergeGeometries(parts);
  for(const g of parts)g.dispose();
  return combined;
}

// Finite receiver-to-lamp segment against the axis of a limb capsule.
// Return the separation and the blocker depth along the light segment.
export const lanternVisibility=`
  uniform vec4 lampParts[60];
  uniform int lampWalkers;
  vec2 lampDistance(vec3 start,vec3 axis,vec3 dir,float reach){
    vec3 side=cross(axis,dir);
    float t=clamp(-dot(cross(start,dir),side)/max(dot(side,side),1e-10),0.,1.);
    float depth=clamp(dot(start+t*axis,dir),0.,reach);
    vec3 offset=start-depth*dir;
    // Clamping to either end can move the closest point on the limb.
    t=clamp(-dot(offset,axis)/max(dot(axis,axis),1e-10),0.,1.);
    return vec2(length(offset+t*axis),depth);
  }
  float lampVisibility(vec3 point,vec3 light){
    vec3 ray=light-point;
    float reach=length(ray);
    vec3 dir=ray/max(reach,1e-6);
    float visibility=1.;
    for(int actor=0;actor<lampWalkers;actor++){
      int base=actor*30;
      vec3 pelvis=lampParts[base].xyz-point;
      vec3 delta=pelvis-dir*clamp(dot(pelvis,dir),0.,reach);
      if(dot(delta,delta)>6.25)continue;
      for(int j=base;j<base+30;j+=2){
        vec3 start=lampParts[j].xyz-point;
        vec3 axis=lampParts[j+1].xyz-lampParts[j].xyz;
        float a=dot(start,dir),b=a+dot(axis,dir);
        if(min(a,b)>reach+lampParts[j].w || max(a,b)<-lampParts[j].w)continue;
        vec2 hit=lampDistance(start,axis,dir,reach);
        float blur=.012+min(.24,.12*hit.y/max(reach-hit.y,.1));
        visibility=min(visibility,smoothstep(-blur,blur,hit.x-lampParts[j].w));
        if(visibility==0.)return 0.;
      }
    }
    return visibility;
  }
`;

// The original 32 vertices per side contain the two edges of the cap.
export function cygnesLanterns(wall,receivers){
  const pos=wall.geometry.attributes.position;
  if(pos.count!==64 || wall.geometry.index?.count!==96)return;
  const point=i=>new T.Vector3().fromBufferAttribute(pos,i);
  const feet=[];
  for(const i of [0,32]){
    const a=point(i+4),b=point(i+5),c=point(i+6),d=point(i+7);
    if(Math.abs(a.distanceTo(d)-.16)>.001 || Math.abs(b.distanceTo(c)-.16)>.001 ||
       a.y!==d.y || b.y!==c.y || Math.abs(a.y-b.y-3.595)>.001 ||
       Math.abs(d.y-point(i).y-.91)>.001)return;
    for(const t of [.24,.83])feet.push(a.clone().lerp(d,.5).lerp(b.clone().lerp(c,.5),t));
  }
  function batch(name,geometry,material){
    geometry.clearGroups();
    const mesh=new T.InstancedMesh(geometry,material,feet.length);
    mesh.name=name;
    feet.forEach((v,i)=>mesh.setMatrixAt(i,new T.Matrix4().setPosition(v)));
    mesh.computeBoundingSphere();
    wall.parent.add(mesh);
    return mesh;
  }
  const iron=batch('Cygnes lamp posts',ironwork(),
    new T.MeshStandardMaterial({color:0x26433d,metalness:.38,roughness:.48}));
  const glass=batch('Cygnes lanterns',new T.CylinderGeometry(.171,.119,.37,8,1,true).translate(0,1.455,0),
    new T.MeshStandardMaterial({color:0xbdb9a2,roughness:.38,emissive:0xffc270,emissiveIntensity:0}));
  const centres=feet.map(v=>v.clone().add(new T.Vector3(0,1.455,0)).applyMatrix4(wall.matrixWorld));
  const energy=new T.Color(0xffbf79).multiplyScalar(15);
  const variants=new Map(),active=new Map();
  const parts={value:new Float32Array(240)},count={value:0};
  function light(source,shadow=false){
    if(variants.has(source))return variants.get(source);
    const lit=source.clone();
    lit.customProgramCacheKey=()=>source.customProgramCacheKey()+(shadow?'-cygnes-lamp-shadows-v1':'-cygnes-lanterns-v1');
    lit.onBeforeCompile=(shader,renderer)=>{
      source.onBeforeCompile(shader,renderer);
      shader.uniforms.islandLamps={value:centres};
      shader.uniforms.islandEnergy={value:energy};
      if(shadow){
        shader.uniforms.lampParts=parts;
        shader.uniforms.lampWalkers=count;
      }
      shader.fragmentShader=`
        ${shadow?lanternVisibility:''}
        uniform vec3 islandLamps[4];
        uniform vec3 islandEnergy;
      `+shader.fragmentShader.replace('#include <lights_fragment_begin>',`
        #include <lights_fragment_begin>
        for(int k=0;k<4;k++){
          vec3 toLamp=(viewMatrix*vec4(islandLamps[k],1.)).xyz-geometryPosition;
          float range=length(toLamp);
          if(range<7.5){
            directLight.direction=normalize(toLamp);
            directLight.color=islandEnergy*getDistanceAttenuation(range,7.5,2.);
            ${shadow?`
              if(lampWalkers>0){
                vec3 point=cameraPosition+(vec4(geometryPosition,0.)*viewMatrix).xyz;
                directLight.color*=lampVisibility(point,islandLamps[k]);
              }
            `:''}
            directLight.visible=true;
            RE_Direct(directLight,geometryPosition,geometryNormal,geometryViewDir,
              geometryClearcoatNormal,material,reflectedLight);
          }
        }
      `);
    };
    variants.set(source,lit);
    return lit;
  }
  // Bodies and hair share materials across clones. Switch references
  // only on entry and restore them even when a district slot disappears.
  const walkers=new Map();
  function release(root,parts){
    for(const [mesh,source] of parts)mesh.material=source;
    walkers.delete(root);
  }
  function nearby(root){
    for(const centre of centres)if(root.position.distanceToSquared(centre)<=100)return true;
    return false;
  }
  function updateWalkers(scene,camera,local,district){
    if(!active.size)return;
    const links=local??district?.stairSun(camera,true);
    count.value=links?links.length/120:0;
    if(links)parts.value.set(links);
    for(const [root,parts] of walkers)
      if(root.parent!==scene || !root.visible || !nearby(root))release(root,parts);
    for(const root of scene.children){
      if(!root.visible || walkers.has(root) ||
        !(root.name==='island-local-walker' || root.name.startsWith('district-player/') ||
          root.name.startsWith('district-passer/')) || !nearby(root))continue;
      const parts=[];
      root.traverse(mesh=>{
        if(!mesh.isSkinnedMesh || !mesh.material.isMeshStandardMaterial)return;
        parts.push([mesh,mesh.material]);
        mesh.material=light(mesh.material);
      });
      walkers.set(root,parts);
    }
  }
  function fade(weight){
    energy.setHex(0xffbf79).multiplyScalar(15*weight);
    glass.material.emissiveIntensity=2.4*weight;
  }
  function off(){
    count.value=0;
    for(const [root,parts] of walkers)release(root,parts);
    for(const [mesh,source] of active)mesh.material=source;
    active.clear();
    glass.material.emissiveIntensity=0;
  }
  return {
    off,fade,updateWalkers,
    on(){
      fade(1);
      for(const mesh of receivers){
        active.set(mesh,mesh.material);
        mesh.material=light(mesh.material,mesh===wall || mesh.geometry.userData.islandRisers===32);
      }
    },
    dispose(){
      off();
      for(const lit of variants.values())lit.dispose();
      for(const mesh of [iron,glass]){
        mesh.removeFromParent();
        mesh.dispose();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
  };
}
