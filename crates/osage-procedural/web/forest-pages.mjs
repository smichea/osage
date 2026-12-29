// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {
  BufferAttribute, DataArrayTexture, InstancedBufferAttribute, InstancedBufferGeometry,
  LinearFilter, LinearMipmapLinearFilter, Mesh, ShaderMaterial,
} from 'three';
import {tileSize, views} from './forest-atlas.mjs';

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
varying vec3 lookup;
varying float distanceToEye;
varying float variation;
void main(){
  vec3 eye = cameraPosition - anchor.xyz;
  vec3 look = normalize(eye);
  float c = cos(profile.y), s = sin(profile.y);
  vec2 dir = vec2(c*look.x-s*look.z,s*look.x+c*look.z);
  bool high = look.y > .695;
  bool side = abs(dir.x)>abs(dir.y);
  vec2 uv0 = position.xy;
  vec3 local;
  if (high) {
    vec2 p = (uv0-.5) * anchor.w * (64./60.);
    local = vec3(c*p.x-s*p.y,0.,-s*p.x-c*p.y);
  } else {
    vec3 right = normalize(vec3(look.z,0.,-look.x));
    local = (right*(uv0.x-.5)*anchor.w+vec3(0.,(uv0.y-.5)*profile.x,0.))*(64./60.);
    if ((side?dir.x:dir.y) < 0.) uv0.x = 1.-uv0.x;
  }
  float tile = profile.z*3. + (high?2.:(side?1.:0.));
  lookup = vec3((vec2(mod(tile,16.),mod(floor(tile/16.),16.))+uv0)/16.,floor(tile/256.));
  vec4 view = viewMatrix*vec4(anchor.xyz+local,1.);
  distanceToEye = -view.z;
  variation = profile.w;
  gl_Position = projectionMatrix*view;
}`;
const fragmentShader = `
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
  // Limit the footprint to the transparent guard around each tile.
  float limit = min(1., (edge/256.)/max(.001,footprint));
  vec4 glyph = textureGrad(forest,lookup,dx*limit,dy*limit);
  if(glyph.a < .27 - min(.13,footprint*.018)) discard;
  vec3 rgb = glyph.rgb / max(.05,glyph.a);
  float fog = 1.-exp(-pow(max(distanceToEye,0.)*fogDensity,1.52));
  gl_FragColor = vec4(mix(rgb*variation,mist,fog),1.);
}`;

// Compact only the two instance attributes. A promoted record leaves
// the far draw exactly when its resident geometry replaces it.
export function forestBatch(entries, pages, atmosphere) {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex([0,1,2,0,2,3]);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]), 3));
  const attr = () => new InstancedBufferAttribute(new Float32Array(entries.length * 4), 4);
  const anchor = attr(), profile = attr();
  geometry.setAttribute('anchor', anchor);
  geometry.setAttribute('profile', profile);
  const {texture} = pages;
  const material = new ShaderMaterial({vertexShader, fragmentShader, uniforms: {
    forest: {value: texture}, edge: {value: texture.image.width}, ...atmosphere,
  }});
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  geometry.instanceCount = 0;
  function select(visible, active) {
    let count = 0;
    for (const i of visible) {
      if (active.has(i)) continue;
      const {position: [x,y,z], height, radius, bottom, yaw, variation} = entries[i];
      anchor.setXYZW(count, x, y+bottom+height/2, z, 2*radius);
      profile.setXYZW(count, height, yaw, i, variation);
      count++;
    }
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
    anchor.array.byteLength + profile.array.byteLength};
}
