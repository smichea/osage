// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, DataArrayTexture, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial,
} from 'three';
import {tileSize, views} from './forest-atlas.mjs';
import {coverageGLSL, topWeight} from './forest-transition.mjs';

const grid = 16, pageTiles = grid * grid;
export function pageLayout(count, size) {
  if (!Number.isInteger(count) || count < 1 || count > 2000 || ![32, 64].includes(size))
    throw new RangeError('Invalid atlas budget');
  const width = size * grid, layers = Math.ceil(count * views / pageTiles);
  let bytes = 0;
  for (let n = width; n >= 1; n /= 2) bytes += 4 * layers * n * n;
  return {width, layers, bytes};
}

// Premultiply before filtering. The half-size mode averages the four
// resolved colours rather than averaging indices into the palette.
export function forestPages(pixels, entries, size) {
  const {width, layers, bytes} = pageLayout(entries.length, size);
  const rgba = new Uint8Array(width * width * layers * 4);
  const palette = new Uint8Array(4 * 256), stride = tileSize / size;
  for (const [i, e] of entries.entries()) {
    if (!Number.isSafeInteger(e.offset) || e.offset < 0 || e.offset + views*tileSize**2 > pixels.length)
      throw new RangeError('Missing tree atlas');
    for (let j = 1; j < 192; j++) {
      const alpha = ((j >> 4 & 3) + 1) / 4;
      const light = .28 + (j & 15) / 13;
      const tint = e.palette[j >> 6];
      for (let c = 0; c < 3; c++) palette[4*j+c] = Math.round(Math.min(255, tint[c]*light) * alpha);
      palette[4*j+3] = Math.round(255*alpha);
    }
    for (let v = 0; v < views; v++) {
      const slot = views*i + v;
      const base = Math.floor(slot/pageTiles)*width**2 +
        Math.floor(slot%pageTiles/grid)*size*width + slot%grid*size;
      for (let y = 0; y < size; y++) {
        let p = e.offset + v*tileSize**2 + y*stride*tileSize;
        let o = (base + y*width)*4;
        for (let x = 0; x < size; x++, p += stride, o += 4) {
          const a = pixels[p]*4;
          if (stride === 1) {
            for (let c = 0; c < 4; c++) rgba[o+c] = palette[a+c];
          } else {
            const b = pixels[p+1]*4, d = pixels[p+tileSize]*4, f = pixels[p+tileSize+1]*4;
            for (let c = 0; c < 4; c++) rgba[o+c] = Math.round((palette[a+c]+palette[b+c]+palette[d+c]+palette[f+c])/4);
          }
        }
      }
    }
  }
  const texture = new DataArrayTexture(rgba, width, width, layers);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return {texture, bytes};
}

const vertexShader = `
attribute vec4 anchor;
attribute vec4 profile;
#ifdef BLENDED
attribute vec2 phase;
varying vec2 ownership;
varying vec4 alternate;
varying vec3 overhead;
varying vec4 localUV;
#endif
varying vec3 lookup;
varying float distanceToEye;
varying float variation;
vec3 address(float tile, vec2 st) {
  return vec3((vec2(mod(tile,16.),mod(floor(tile/16.),16.))+st)/16.,floor(tile/256.));
}
void main(){
  vec3 eye = cameraPosition - anchor.xyz;
  vec3 look = normalize(eye);
  float c = cos(profile.y), s = sin(profile.y);
  vec2 dir = vec2(c*look.x-s*look.z,s*look.x+c*look.z);
  bool high = look.y > .695;
  bool side = abs(dir.x)>abs(dir.y);
  vec2 uv0 = position.xy;
  vec3 local;
  #ifdef BLENDED
    high = phase.y>=1.;
    ownership = vec2(phase.x,0.);
    alternate = vec4(0.);
    overhead = vec3(0.);
    localUV = vec4(.5);
  #endif
  if (high) {
    vec2 p = (uv0-.5) * anchor.w * (64./60.);
    local = vec3(c*p.x-s*p.y,0.,-s*p.x-c*p.y);
  } else {
    vec3 right = normalize(vec3(look.z,0.,-look.x));
    vec3 up = vec3(0.,1.,0.);
    float span = profile.x;
    #ifdef BLENDED
      if (phase.y>0.) {
        // The intermediate plane can hold the diagonal of the rotated
        // overhead square. Clip each footprint independently below.
        vec3 back = cross(right,up);
        vec2 st = (position.xy-.5)*1.41421356;
        uv0 = st+.5;
        up = normalize(mix(up,-back,phase.y));
        span = mix(span,anchor.w,phase.y);
        vec3 p = right*st.x-back*st.y;
        vec2 roof = vec2(c*p.x-s*p.z,-s*p.x-c*p.z)+.5;
        localUV = vec4(uv0,roof);
        overhead = address(profile.z*3.+2.,roof);
        ownership.y = phase.y;
      }
      float weight = smoothstep(-.24,.24,abs(dir.x)-abs(dir.y));
      vec2 alt = uv0;
      if ((side ? dir.y : dir.x)<0.) alt.x=1.-alt.x;
      alternate = vec4(address(profile.z*3.+(side?0.:1.),alt),side ? 1.-weight : weight);
    #endif
    local = (right*(uv0.x-.5)*anchor.w+up*(uv0.y-.5)*span)*(64./60.);
    if ((side?dir.x:dir.y) < 0.) uv0.x = 1.-uv0.x;
  }
  float tile = profile.z*3. + (high?2.:(side?1.:0.));
  lookup = address(tile,uv0);
  vec4 view = viewMatrix*vec4(anchor.xyz+local,1.);
  distanceToEye = -view.z;
  variation = profile.w;
  gl_Position = projectionMatrix*view;
}`;
const fragmentShader = `
#ifdef BLENDED
  ${coverageGLSL}
  varying vec2 ownership;
  varying vec4 alternate;
  varying vec3 overhead;
  varying vec4 localUV;
#endif
uniform highp sampler2DArray forest;
uniform float edge;
uniform vec3 mist;
uniform float fogDensity;
varying vec3 lookup;
varying float distanceToEye;
varying float variation;
void main(){
  vec2 dx = dFdx(lookup.xy), dy = dFdy(lookup.xy);
  float footprint = max(length(dx),length(dy))*edge;
  // Limit the footprint to twice the guard around each tile.
  float limit = min(1., (edge/256.)/max(.001,footprint));
  #ifdef BLENDED
    vec2 rx=dFdx(overhead.xy), ry=dFdy(overhead.xy);
    if (ownership.x>0. && forestRank(gl_FragCoord.xy)<ownership.x) discard;
  #endif
  vec4 glyph = textureGrad(forest,lookup,dx*limit,dy*limit);
  #ifdef BLENDED
    if (alternate.w>0.) {
      vec4 second = textureGrad(forest,alternate.xyz,dx*limit,dy*limit);
      glyph = mix(glyph,second,alternate.w);
    }
    if (ownership.y>0.) {
      vec4 roof=textureGrad(forest,overhead,rx*limit,ry*limit);
      vec4 d=abs(localUV-.5);
      if (max(d.x,d.y)>.5) glyph=vec4(0.);
      if (max(d.z,d.w)>.5) roof=vec4(0.);
      glyph=mix(glyph,roof,ownership.y);
    }
  #endif
  if(glyph.a < .27 - min(.13,footprint*.018)) discard;
  vec3 rgb = glyph.rgb / max(.05,glyph.a);
  float fog = 1.-exp(-pow(max(distanceToEye,0.)*fogDensity,1.52));
  gl_FragColor = vec4(mix(rgb*variation,mist,fog),1.);
}`;

// Keep a single card while changing direction. The economy path
// has no transition attributes or second samples.
export function forestBatch(entries, pages, atmosphere, blended = false) {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex([0,1,2,0,2,3]);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]), 3));
  const capacity = entries.length;
  const attr = () => new InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const anchor = attr(), profile = attr();
  const phase = blended ? new InstancedBufferAttribute(new Float32Array(capacity*2),2) : null;
  if (phase) geometry.setAttribute('phase',phase);
  geometry.setAttribute('anchor', anchor);
  geometry.setAttribute('profile', profile);
  const {texture} = pages;
  const material = new ShaderMaterial({vertexShader, fragmentShader, defines:blended ? {BLENDED:1} : {}, uniforms: {
    forest: {value: texture}, edge: {value: texture.image.width}, ...atmosphere,
  }});
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  geometry.instanceCount = 0;
  function select(visible, active, eye) {
    let count = 0;
    function append(i,x,y,z,e,coverage,orientation) {
      anchor.setXYZW(count, x, y, z, 2*e.radius);
      profile.setXYZW(count, e.height, e.yaw, i, e.variation);
      if (phase) phase.setXY(count,coverage,orientation);
      count++;
    }
    for (const i of visible) {
      const coverage = active.has(i) ? active.get(i).coverage ?? 1 : 0;
      if (coverage===1) continue;
      const e = entries[i], [x,base,z] = e.position;
      const y = base+e.bottom+e.height/2;
      const weight = blended ? topWeight((eye.y-y)/Math.max(.001,Math.hypot(eye.x-x,eye.y-y,eye.z-z))) : 0;
      append(i,x,y,z,e,coverage,weight);
    }
    if (phase) phase.needsUpdate = true;
    anchor.needsUpdate = profile.needsUpdate = true;
    geometry.instanceCount = count;
    return count;
  }
  function dispose() {
    geometry.dispose();
    material.dispose();
    texture.dispose();
  }
  return {mesh, select, dispose, bytes: pages.bytes + geometry.index.array.byteLength + geometry.attributes.position.array.byteLength +
    anchor.array.byteLength + profile.array.byteLength + (phase?.array.byteLength ?? 0)};
}
