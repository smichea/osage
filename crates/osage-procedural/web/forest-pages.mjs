// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, DataArrayTexture, InstancedBufferAttribute, InstancedBufferGeometry,
  Group, LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial,
} from 'three';
import {packedLayout, roofSpan, singleView} from './forest-packing.mjs';
import {tileSize, views} from './forest-atlas.mjs';
import {coverageGLSL, topWeight} from './forest-transition.mjs';

const grid = 16, pageTiles = grid * grid;
export function pageLayout(count, size) {
  if (!Number.isInteger(count) || count < 1 || count > 2000 || ![32, 64].includes(size))
    throw new RangeError('Invalid atlas budget');
  const width = size * grid, layers = Math.ceil(count * views / pageTiles);
  return {width,layers,bytes:pageBytes(width,layers)};
}

function pageBytes(width,layers) {
  let bytes = 0;
  for (let n = width; n >= 1; n /= 2) bytes += 4 * layers * n * n;
  return bytes;
}

// Premultiply before filtering. The half-size mode averages the four
// resolved colours rather than averaging indices into the palette.
export function forestPages(pixels, entries, size) {
  const layout = size === 'packed' ? packedLayout(entries) : undefined;
  const {width, layers} = layout ? {width:1024,layers:layout.layers} : pageLayout(entries.length, size);
  const bytes = pageBytes(width,layers);
  const spans = layout && new Float32Array(entries.length);
  const rgba = new Uint8Array(width * width * layers * 4);
  const palette = new Uint8Array(4 * 256);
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
    const code = layout ? layout.slots[i] : i;
    const edge = layout ? (code<0 ? 32 : 64) : size;
    const across = width/edge, depth = across*across, stride = tileSize/edge;
    if (layout) spans[i] = roofSpan(pixels,e.offset+2*tileSize**2);
    for (let v = 0; v < views; v++) {
      const slot = views*(code<0 ? -1-code : code)+v;
      const layer = Math.floor(slot/depth)+(code<0 ? layout.firstSmall : 0);
      const base = layer*width**2 + Math.floor(slot%depth/across)*edge*width + slot%across*edge;
      for (let y = 0; y < edge; y++) {
        let p = e.offset + v*tileSize**2 + y*stride*tileSize;
        let o = (base + y*width)*4;
        for (let x = 0; x < edge; x++, p += stride, o += 4) {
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
  return {texture, bytes, layout, spans};
}

const vertexShader = `
attribute vec4 anchor;
attribute vec4 profile;
#ifdef PACKED
uniform float firstSmall;
varying float stampScale;
#endif
#ifdef BLENDED
#ifdef PACKED
attribute vec3 phase;
#else
attribute vec2 phase;
#endif
varying vec2 ownership;
varying vec4 alternate;
varying vec3 overhead;
varying vec4 localUV;
#endif
varying vec3 lookup;
varying float distanceToEye;
varying float variation;
vec3 address(float viewId, vec2 st) {
  float tile=3.*profile.z+viewId;
  #ifdef PACKED
    if (profile.z < 0.) {
      tile = 3.*(-1.-profile.z)+viewId;
      return vec3((vec2(mod(tile,32.),mod(floor(tile/32.),32.))+st)/32.,firstSmall+floor(tile/1024.));
    }
  #endif
  return vec3((vec2(mod(tile,16.),mod(floor(tile/16.),16.))+st)/16.,floor(tile/256.));
}
void main(){
  #ifdef PACKED
    stampScale = profile.z<0. ? 2. : 1.;
  #endif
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
        #ifdef PACKED
          vec2 st = (position.xy-.5)*phase.z;
        #else
          vec2 st = (position.xy-.5)*1.41421356;
        #endif
        uv0 = st+.5;
        up = normalize(mix(up,-back,phase.y));
        span = mix(span,anchor.w,phase.y);
        vec3 p = right*st.x-back*st.y;
        vec2 roof = vec2(c*p.x-s*p.z,-s*p.x-c*p.z)+.5;
        localUV = vec4(uv0,roof);
        overhead = address(2.,roof);
        ownership.y = phase.y;
      }
      float weight = smoothstep(-.24,.24,abs(dir.x)-abs(dir.y));
      vec2 alt = uv0;
      if ((side ? dir.y : dir.x)<0.) alt.x=1.-alt.x;
      alternate = vec4(address(side?0.:1.,alt),side ? 1.-weight : weight);
    #endif
    local = (right*(uv0.x-.5)*anchor.w+up*(uv0.y-.5)*span)*(64./60.);
    if ((side?dir.x:dir.y) < 0.) uv0.x = 1.-uv0.x;
  }
  lookup = address(high?2.:(side?1.:0.),uv0);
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
#ifdef PACKED
varying float stampScale;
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
  #ifdef PACKED
    // Keep the coverage threshold in units of the original 64px
    // projection. A half-size tile permits half the physical gradient.
    footprint *= stampScale;
  #endif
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

// Two disjoint instanced lists can share one sampler. Each tree
// still contributes a single quad and changes list only at a pure view.
function cards(capacity, pages, atmosphere, blended) {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex([0,1,2,0,2,3]);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]), 3));
  function attribute(name,n) {
    const a = new InstancedBufferAttribute(new Float32Array(capacity*n),n);
    geometry.setAttribute(name,a);
    return a;
  }
  const {texture,layout,spans} = pages;
  const anchor = attribute('anchor',4), profile = attribute('profile',4);
  const phase = blended ? attribute('phase',layout ? 3 : 2) : null;
  const defines = {};
  if (blended) defines.BLENDED = 1;
  if (layout) defines.PACKED = 1;
  const material = new ShaderMaterial({vertexShader,fragmentShader,defines,uniforms:{
    forest:{value:texture}, edge:{value:texture.image.width}, firstSmall:{value:layout?.firstSmall ?? 0}, ...atmosphere,
  }});
  const mesh = new Mesh(geometry,material);
  mesh.frustumCulled = false;
  geometry.instanceCount = 0;
  let count = 0;
  function append(i,x,y,z,e,coverage,orientation) {
    anchor.setXYZW(count,x,y,z,2*e.radius);
    profile.setXYZW(count,e.height,e.yaw,layout ? layout.slots[i] : i,e.variation);
    if (phase) {
      if (layout) phase.setXYZ(count,coverage,orientation,spans[i]);
      else phase.setXY(count,coverage,orientation);
    }
    count++;
  }
  function finish() {
    geometry.instanceCount = count;
    mesh.visible = count>0;
    for (const a of [phase,anchor,profile]) if (count && a) {
      if (layout) {
        a.clearUpdateRanges();
        a.addUpdateRange(0,count*a.itemSize);
      }
      a.needsUpdate = true;
    }
    count = 0;
    return geometry.instanceCount;
  }
  const bytes = geometry.index.array.byteLength +
    Object.values(geometry.attributes).reduce((sum,a)=>sum+a.array.byteLength,0);
  return {mesh,append,finish,bytes,dispose(){geometry.dispose();material.dispose();}};
}

export function forestBatch(entries,pages,atmosphere,blended=false) {
  const main = cards(entries.length,pages,atmosphere,blended);
  const fast = blended && pages.layout ? cards(entries.length,pages,atmosphere,false) : null;
  const mesh = fast ? new Group().add(fast.mesh,main.mesh) : main.mesh;
  function select(visible,active,eye) {
    for (const i of visible) {
      const coverage = active.has(i) ? active.get(i).coverage ?? 1 : 0;
      if (coverage===1) continue;
      const e = entries[i], [x,base,z] = e.position;
      const y = base+e.bottom+e.height/2;
      let list=main, weight=0;
      if (blended) {
        const dx=eye.x-x, dz=eye.z-z;
        const distance=Math.max(.001,Math.hypot(dx,eye.y-y,dz));
        weight = topWeight((eye.y-y)/distance);
        if (fast && singleView(dx,dz,distance,e.yaw,weight,coverage)) list=fast;
      }
      list.append(i,x,y,z,e,coverage,weight);
    }
    return main.finish()+(fast?.finish() ?? 0);
  }
  function dispose() {
    main.dispose();
    fast?.dispose();
    pages.texture.dispose();
  }
  return {mesh,select,dispose,bytes:pages.bytes+main.bytes+(fast?.bytes ?? 0),
    get single(){return fast ? fast.mesh.geometry.instanceCount : blended ? 0 : main.mesh.geometry.instanceCount;}};
}
