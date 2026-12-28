// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {citySkyShader} from './regional-weather.js';
import {riverSlopes,riverWaves} from './river-slopes.mjs';

// One borrowed panorama and one shared slope field for the whole river.
export function cityWater(base,sky,Reflector) {
  const material=base.clone(),slopes=riverSlopes(),time={value:0};
  const inverseSky=new T.Matrix3().setFromMatrix4(new T.Matrix4().makeRotationFromQuaternion(
    sky.quaternion.clone().invert()));
  const drift=riverWaves.map(v=>new T.Vector3(...v));
  const mirror=Reflector && new Reflector(new T.BufferGeometry(),{
    textureWidth:320,textureHeight:180,multisample:0,
  });
  const active={value:false};
  const levels=new WeakMap();
  let pages=[],level,passes=0,painted=false;
  const eye=new T.Matrix4(),projection=new T.Matrix4();
  let revision,cached;
  function bind(group,sceneRevision) {
    revision=sceneRevision;
    painted=false;
    active.value=false;
    pages=group.children.filter(mesh=>mesh.visible && mesh.userData.crossing?.kind==='water');
    for(const mesh of pages) {
      mesh.material=material;
      if(!mirror) continue;
      if(!levels.has(mesh)) {
        const points=mesh.geometry.attributes.position;
        const height=points.getY(0)+mesh.position.y;
        for(let i=1;i<points.count;++i)
          if(points.getY(i)+mesh.position.y!==height) throw Error('Surface inclinée');
        levels.set(mesh,height);
      }
      level ??= levels.get(mesh);
      if(level!==levels.get(mesh)) throw Error('Niveaux de Seine incompatibles');
    }
  }
  if(mirror) {
    mirror.rotation.x=-Math.PI/2;
    material.onBeforeRender=(renderer,scene,camera)=>{
      if(painted || !pages.length || camera.position.y<=level) return;
      painted=true;
      if(revision!==undefined && cached===revision && eye.equals(camera.matrixWorld)
          && projection.equals(camera.projectionMatrix)) {
        active.value=true;
        return;
      }
      cached=undefined;
      mirror.position.y=level;
      mirror.updateMatrixWorld();
      const reset=renderer.info.autoReset;
      const skyY=sky.position.y;
      try {
        for(const mesh of pages) mesh.visible=false;
        sky.position.y=2*level-camera.position.y;
        renderer.info.autoReset=false;
        mirror.onBeforeRender(renderer,scene,camera);
        active.value=true;
        eye.copy(camera.matrixWorld);
        projection.copy(camera.projectionMatrix);
        cached=revision;
        ++passes;
      } finally {
        renderer.info.autoReset=reset;
        sky.position.y=skyY;
        sky.updateMatrixWorld();
        for(const mesh of pages) mesh.visible=true;
      }
    };
  }
  material.customProgramCacheKey=()=>mirror?'paris-river-plane-v1':'paris-river-sky-v1';
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,{riverTime:time,riverSlopes:{value:slopes},
      riverDrift:{value:drift},riverSky:{value:sky.material.map},inverseSky:{value:inverseSky}});
    if(mirror) {
      const uniforms=mirror.material.uniforms;
      Object.assign(shader.uniforms,{mirrorMap:uniforms.tDiffuse,mirrorMatrix:uniforms.textureMatrix,
        mirrorActive:active});
      shader.defines={...shader.defines,PARIS_MIRROR:1};
    }
    shader.vertexShader='varying vec3 riverPoint;\n'+shader.vertexShader.replace('#include <worldpos_vertex>',`
      #include <worldpos_vertex>
      riverPoint=(modelMatrix*vec4(transformed,1.)).xyz;
    `);
    shader.fragmentShader=citySkyShader(shader,sky)+`
      varying vec3 riverPoint;
      uniform sampler2D riverSky,riverSlopes;
      uniform mat3 inverseSky;
      uniform vec3 riverDrift[3];
      uniform float riverTime;
      #ifdef PARIS_MIRROR
        uniform bool mirrorActive;
        uniform mat4 mirrorMatrix;
        uniform sampler2D mirrorMap;
      #endif
      vec2 ripple(vec3 drift) {
        return 1.25*(texture2D(riverSlopes,(riverPoint.xz+drift.yz*riverTime)/drift.x).rg-.5);
      }
    `+shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec2 slope=.36*ripple(riverDrift[0])+.34*ripple(riverDrift[1])+.30*ripple(riverDrift[2]);
      vec3 wave=normalize(vec3(slope.x,1.,slope.y));
      vec3 eyeRay=normalize(cameraPosition-riverPoint);
      float incidence=clamp(dot(wave,eyeRay),0.,1.);
      float fresnel=.021+.979*pow(1.-incidence,5.);
      vec3 ray=inverseSky*reflect(-eyeRay,wave);
      vec2 coord=vec2(atan(ray.z,-ray.x)/(2.*PI),.5+asin(clamp(ray.y,0.,1.))/PI);
      vec2 dx=dFdx(coord),dy=dFdy(coord);
      dx.x-=round(dx.x);
      dy.x-=round(dy.x);
      vec3 reflected=textureGrad(riverSky,coord,dx,dy).rgb;
      reflected=cloudSkyGrad(reflected,coord,dx,dy);
      #ifdef PARIS_MIRROR
        if(mirrorActive){
          vec4 projected=mirrorMatrix*vec4(riverPoint.x,-riverPoint.z,0.,1.);
          vec2 offset=(viewMatrix*vec4(slope.x,0.,slope.y,0.)).xy;
          offset.y+=dot(slope,eyeRay.xz);
          vec2 uv=projected.xy/projected.w+offset*vec2(.085,.20);
          vec2 border=min(uv,1.-uv);
          float weight=smoothstep(.003,.035,min(border.x,border.y));
          reflected=mix(reflected,texture2D(mirrorMap,uv).rgb,weight);
        }
      #endif
      vec3 body=outgoingLight*vec3(.34,.48,.47)*(1.+slope.y);
      outgoingLight=mix(body,reflected,fresnel);
      #include <opaque_fragment>
    `);
  };
  return {material,time,bind,invalidate(){cached=undefined;},get passes(){return passes;},dispose(){
    pages=[];
    material.dispose();
    slopes.dispose();
    mirror?.dispose();
    mirror?.geometry.dispose();
  }};
}
