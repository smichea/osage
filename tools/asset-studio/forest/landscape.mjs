// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from 'three';
import {gridVisibility} from '../../../crates/osage-procedural/web/grid-visibility.mjs';
import {ground, shore, trail} from './valley.mjs';

const span = 704, side = 1536;
const atmosphere = `
uniform vec3 mist;
uniform float fogDensity;
varying vec3 world;
varying float depth;
vec3 aerial(vec3 rgb){
  float t=1.-exp(-pow(max(depth,0.)*fogDensity,1.52));
  return mix(rgb,mist,t);
}
float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float noise(vec2 p){
  vec2 i=floor(p),u=fract(p);
  u=u*u*(3.-2.*u);
  return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
}
`;

// Vertical crown projection stretched down-sun on the valley floor.
// Evaluate only at ground samples. This is not a self-shadow map.
function shadeField(pixels, entries, texture) {
  const values = texture.image.data;
  values.fill(0);
  const metres = span / side;
  for (const e of entries) {
    const [x,,z] = e.position;
    const h = e.height, r = e.radius, length = .77*h;
    const cx = side/2 + x/metres, cy = side/2 + z/metres;
    const radius = Math.max(.85, .68*r);
    const reach = Math.ceil((length + r) / metres)+1;
    const w = Math.ceil(r/metres) + 1;
    for (let j = -reach; j <= w; j++) for (let i = -w; i <= reach; i++) {
      const along = (.83*i-.558*j)*metres;
      const across = (.558*i+.83*j)*metres;
      const radial = (i*i+j*j)*metres*metres/(radius*radius);
      let shade = Math.max(0,1-radial)*.48;
      if (along >= 0 && along < length && Math.abs(across) < r) {
        const a = Math.floor(32 + 30*across/r), b = Math.floor(2 + 60*along/length);
        const code = pixels[e.offset + b*64+a];
        if (code) shade += .12 + .12 * ((code>>4)&3);
      }
      if (shade === 0) continue;
      const k = (Math.floor(cy)+j)*side + Math.floor(cx)+i;
      values[k] = Math.min(196, values[k]+shade*255);
    }
  }
  texture.needsUpdate = true;
}

export function landscape(scene, uniforms) {
  const texture = new T.DataTexture(new Uint8Array(side*side),side,side,T.RedFormat);
  texture.magFilter = T.LinearFilter;
  texture.minFilter = T.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  const g = new T.PlaneGeometry(820,820,320,320).rotateX(-Math.PI/2);
  const pos = g.attributes.position;
  const channel = new Float32Array(pos.count*2);
  for (let i=0; i<pos.count; i++) {
    const x=pos.getX(i), z=pos.getZ(i);
    pos.setY(i,ground(x,z));
    channel[2*i]=shore(x,z);
    channel[2*i+1]=x-trail(z);
  }
  g.setAttribute('channel',new T.BufferAttribute(channel,2));
  g.computeVertexNormals();
  const floor = new T.Mesh(g,new T.ShaderMaterial({
    uniforms:{...uniforms, shade:{value:texture}},
    vertexShader:`
      attribute vec2 channel;
      varying vec2 bank;
      varying vec3 world, n;
      varying float depth;
      void main(){
        bank=channel; world=position; n=normal;
        vec4 v=viewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*v; depth=-v.z;
      }`,
    fragmentShader:atmosphere+`
      uniform sampler2D shade;
      varying vec2 bank;
      varying vec3 n;
      void main(){
        vec2 p=world.xz;
        float grass=noise(p*.135);
        float fine=noise(p*1.1);
        float land=noise(p*.019)*.54+grass*.27+fine*.19;
        vec3 col=mix(vec3(.245,.342,.168),vec3(.74,.772,.406),smoothstep(.19,.84,land));
        col=mix(col,vec3(.78,.667,.43),.36*smoothstep(.35,.8,noise(p*.048)));
        float shore=bank.x+.91*grass+.31*fine;
        col=mix(vec3(.79,.736,.53),col,smoothstep(.75,5.6,shore));
        float path=abs(bank.y)+.41*fine;
        col=mix(vec3(.84,.725,.521),col,smoothstep(1.38,2.4,path));
        float sun=dot(normalize(n),vec3(-.57,.733,.383));
        col*=(.62+.49*sun)*(.93+.14*fine);
        float shadeValue=texture2D(shade,.5+p/704.).r;
        col*=vec3(1.)-shadeValue*vec3(.9,.76,.61);
        gl_FragColor=vec4(aerial(col),1.);
      }`,
  }));
  scene.add(floor);
  const water = new T.Mesh(new T.PlaneGeometry(175,820).rotateX(-Math.PI/2),new T.ShaderMaterial({
    uniforms,
    vertexShader:`
      varying vec3 world;
      varying float depth;
      void main(){
        world=position;
        vec4 v=viewMatrix*vec4(position,1.);
        depth=-v.z;
        gl_Position=projectionMatrix*v;
      }`,
    fragmentShader:atmosphere+`
      void main(){
        vec2 p=world.xz;
        float d=9.+5.*cos(p.y*.05)+13.*exp(-pow(abs(p.y+32.),2.)/1600.)-
          abs(p.x-32.*sin(p.y*.023)-10.*sin(p.y*.047+.6));
        vec3 eye=normalize(cameraPosition-world);
        float wave=noise(p*vec2(.55,4.4)+noise(p*.34));
        float foam=noise(p*vec2(1.7,8.5));
        float fresnel=pow(1.-eye.y,3.);
        vec3 col=mix(vec3(.305,.665,.578),vec3(.088,.373,.395),smoothstep(0.,10.,d+.4*wave));
        col=mix(col,vec3(.64,.82,.87),.65*fresnel+.15*wave);
        col+=vec3(.82,.86,.75)*(.55*smoothstep(.78,.95,wave*.6+foam*.4)+.48*(1.-smoothstep(.0,.68,d)));
        gl_FragColor=vec4(aerial(col),1.);
      }`,
  }));
  scene.add(water);
  const hills = new T.PlaneGeometry(3700,3700,196,196).rotateX(-Math.PI/2);
  const p = hills.attributes.position;
  for (let i=0; i<p.count; i++) {
    const x=p.getX(i),z=p.getZ(i),r=Math.hypot(x,z);
    const amp=Math.min(1,Math.max(0,(r-403)/418));
    const height=125+55*Math.sin(.009*x-.011*z)+46*Math.cos(.0083*z+.015*x)+
      17*Math.sin(.016*x+.034*z)+8*Math.cos(.126*x+.057*z);
    p.setY(i,-11+amp*height);
  }
  hills.computeVertexNormals();
  const backdrop = new T.Mesh(hills,new T.ShaderMaterial({
    uniforms,
    vertexShader:`
      varying float depth;
      varying vec3 world,n;
      void main(){world=position;n=normal;vec4 v=viewMatrix*vec4(position,1.);gl_Position=projectionMatrix*v;depth=-v.z;}`,
    fragmentShader:atmosphere+`
      varying vec3 n;
      void main(){
        float light=.48+.42*dot(n,vec3(-.57,.733,.383));
        vec3 col=mix(vec3(.14,.27,.25),vec3(.34,.459,.386),light)+noise(world.xz*.08)*.052;
        gl_FragColor=vec4(aerial(col),1.);
      }`,
  }));
  scene.add(backdrop);
  const sky = new T.Mesh(new T.SphereGeometry(2900,40,18),new T.ShaderMaterial({
    side:T.BackSide,depthWrite:false, uniforms,
    vertexShader:`varying vec3 dir;void main(){dir=position;gl_Position=projectionMatrix*viewMatrix*vec4(position+cameraPosition,1.);}`,
    fragmentShader:`
      uniform vec3 mist;varying vec3 dir;
      void main(){
        vec3 d=normalize(dir);
        float sun=max(0.,dot(d,normalize(vec3(-.6,.32,-.64))));
        vec3 col=mix(mist,vec3(.35,.624,.817),smoothstep(.0,.86,d.y));
        col+=vec3(.29,.2,.08)*pow(sun,9.);
        gl_FragColor=vec4(col,1.);
      }`,
  }));
  sky.renderOrder=-2;
  scene.add(sky);
  let bytes=0;
  for (let w=side; w; w>>=1) bytes+=w*w;
  for (const {geometry} of [floor, water, backdrop, sky]) {
    bytes += geometry.index.array.byteLength;
    for (const attr of Object.values(geometry.attributes)) bytes+=attr.array.byteLength;
  }
  const terrain = gridVisibility(g,320,320), horizon = gridVisibility(hills,196,196);
  return {bytes, select(camera) { terrain(camera); horizon(camera); }, update:(pixels,entries)=>shadeField(pixels,entries,texture)};
}
