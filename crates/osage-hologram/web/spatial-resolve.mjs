// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {turnHistory} from './turn-resolve.mjs';

const kernels = {
  linear: {LINEAR:1}, centre: {CENTRE:1}, cross: {CROSS:1}, cubic: {},
  bounded: {BOUNDED:1},
  bounded25: {BOUNDED:1, CUBIC_SLOPE:.25},
  bounded75: {BOUNDED:1, CUBIC_SLOPE:.75},
  detail: {BOUNDED:1, DETAIL:1},
  area: {AREA:1},
  hermite: {BOUNDED:1, HERMITE:1},
  hermiteFlat: {BOUNDED:1, HERMITE:1, FLAT_CELLS:1},
  adaptive: {BOUNDED:1, HERMITE:1, ADAPTIVE:1},
  turnBlend: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, BLEND_ONLY:1},
  turnNearest: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, TURN_NEAREST:1},
  turnRay: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1},
  turnAxes: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, TURN_AXES:1},
  turnLimited: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, TURN_AXES:1, AXIAL_LIMIT:1},
  turn: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, TURN_AXES:1, AXIAL_LIMIT:1, CHECK_COLOUR:1},
  turnSignal: {BOUNDED:1, HERMITE:1, ADAPTIVE:1, TURN:1, TURN_AXES:1, AXIAL_LIMIT:1, CHECK_COLOUR:1, SIGNAL:1},
  saddle: {BOUNDED:1, HERMITE:1, SADDLE:1},
};

// Work directly on resolved display values. The scene has already
// applied its fog, exposure and output conversion.
const fragmentShader = `
uniform sampler2D image;
uniform vec2 outputSize;

#ifdef AREA
// One slope per source cell on the strip covered by this output row
// or column. See research/26-spatial-reconstruction.md for the bound.
vec4 areaSlope(vec4 before, vec4 after, vec4 reserve) {
  vec4 small = max(min(before,after),0.) - min(max(before,after),0.);
  vec4 bound = small + max(small-reserve,0.);
  return clamp(.5*(before+after),-bound,bound);
}

vec4 areaMean(vec2 uv) {
  ivec2 last = textureSize(image,0) - 1;
  vec2 grid = vec2(last + 1), pitch = grid / outputSize;
  if (any(greaterThan(pitch,vec2(1.))) || all(equal(pitch,vec2(1.))))
    return textureLod(image,uv,0.);
  vec2 centre = uv * grid - .5, cell = floor(centre), f = centre-cell;
  // Two overlapping boxes. Average their integrals before limiting.
  vec2 shift = .375*min(pitch,1.-pitch);
  vec2 u = clamp(.5+(f-.5-shift)/pitch,0.,1.), v = clamp(.5+(f-.5+shift)/pitch,0.,1.);
  vec2 w = .5*(u+v);
  vec2 trim = .25*pitch*(u*(1.-u)+v*(1.-v)) + .5*shift*(v-u);
  vec2 m = (1.-w)*f - trim, n = w*(1.-f) - trim;
  vec2 reach = 2.*max(m,n);
  ivec2 a = clamp(ivec2(cell),ivec2(0),last), b = clamp(ivec2(cell)+1,ivec2(0),last);
  vec4 p = texelFetch(image,a,0), q = texelFetch(image,ivec2(b.x,a.y),0);
  vec4 r = texelFetch(image,ivec2(a.x,b.y),0), s = texelFetch(image,b,0);
  vec4 left = mix(p,r,w.y), right = mix(q,s,w.y);
  vec4 top = mix(p,q,w.x), bottom = mix(r,s,w.x);
  // The outer taps average across the same strip as the two inner taps.
  vec2 along = (cell+.5+w)/grid, lo = (cell-.5)/grid, hi = (cell+2.5)/grid;
  vec4 l = textureLod(image,vec2(lo.x,along.y),0.);
  vec4 h = textureLod(image,vec2(hi.x,along.y),0.);
  vec4 t = textureLod(image,vec2(along.x,lo.y),0.);
  vec4 d = textureLod(image,vec2(along.x,hi.y),0.);
  vec4 dx = right-left, dy = bottom-top;
  return mix(top,bottom,w.y)
       + m.x*areaSlope(left-l,dx,reach.y*abs(p-r)) - n.x*areaSlope(dx,h-right,reach.y*abs(q-s))
       + m.y*areaSlope(top-t,dy,reach.x*abs(p-q)) - n.y*areaSlope(dy,d-bottom,reach.x*abs(r-s));
}
#endif

#ifdef TURN
uniform sampler2D preceding;
uniform mat3 toPrevious, fromPrevious;
uniform bool reuse;

vec3 safeDifference(vec3 difference, vec3 extent) {
  float span = max(max(extent.r,extent.g),extent.b);
  vec3 e = abs(difference);
  float ratio = max(max(e.r,e.g),e.b)/max(span,1e-6);
#ifdef SIGNAL
  // Apply colour rejection to the residual before the factor of two.
  float trust = 1.-smoothstep(.25,.75,.5*ratio);
#else
  float trust = 1.-smoothstep(.25,.75,ratio);
#endif
  return trust * (.125 / max(.25,ratio)) * difference;
}

float colourTrust(vec3 colour, vec3 lower, vec3 upper) {
  vec3 outside = max(lower-colour,colour-upper);
  vec3 extent = upper-lower;
  float span = max(max(extent.r,extent.g),extent.b);
  return 1. - smoothstep(.25,.75,max(max(outside.r,outside.g),outside.b)/max(span,1e-6));
}

vec3 turnColour(vec2 uv, vec2 grid, vec3 spatial, vec3 linear, vec3 lower, vec3 upper,
                vec2 t, vec3 left, vec3 right, vec3 top, vec3 bottom) {
  if (!reuse) return spatial;
  vec3 extent = upper-lower;
  vec2 current = uv * grid;
  if (any(lessThan(current, vec2(.5))) || any(greaterThan(current, grid-.5))) return spatial;
  vec3 ray = toPrevious * vec3(uv, 1.);
  if (ray.z <= 0.) return spatial;
  vec2 old = ray.xy / ray.z * grid;
  if (any(lessThan(old, vec2(.5))) || any(greaterThan(old, grid-.5))) return spatial;
#ifdef BLEND_ONLY
  return mix(spatial, textureLod(preceding,old/grid,0.).rgb, .5);
#elif defined(TURN_NEAREST)
  // Recover the difference at the old sample's own centre. Moving a
  // gradient must not turn the offset between the two grids into detail.
  vec2 centre = floor(old)+.5;
  vec3 back = fromPrevious * vec3(centre/grid, 1.);
  if (back.z <= 0.) return spatial;
  vec2 here = back.xy / back.z;
  vec2 at = here * grid;
  if (any(lessThan(at, vec2(.5))) || any(greaterThan(at, grid-.5))) return spatial;
  vec3 seen = texelFetch(preceding,ivec2(old),0).rgb;
  vec3 predicted = textureLod(image,here,0.).rgb;
  vec3 change = seen - predicted + (linear-spatial);
  vec3 error = abs(change);
  float span = max(max(extent.r,extent.g),extent.b);
  float agree = 1. - max(max(error.r,error.g),error.b) / max(span,1e-6);
  // Fade a nearest tap at its support boundary on both axes.
  vec2 d = old-centre;
  vec2 trust = 1. - 4.*d*d;
  return spatial + .5 * trust.x * trust.y * max(agree,0.) * change;
#elif defined(TURN_AXES)
  // Row and column of the preceding grid that cross this cell.
  vec2 start = old - t;
  vec2 crossAt = ceil(start - .5) + .5;
  vec2 phase = crossAt - start;
  vec2 influence = 4.*min(t*(1.-phase),phase*(1.-t));
  vec3 oldX = textureLod(preceding,vec2(crossAt.x,old.y)/grid,0.).rgb;
  vec3 oldY = textureLod(preceding,vec2(old.x,crossAt.y)/grid,0.).rgb;
#ifdef CHECK_COLOUR
  // Test raw colour before the phase weight can hide a disagreement.
  influence *= vec2(colourTrust(oldX,lower,upper),colourTrust(oldY,lower,upper));
#endif
  vec3 changeX = oldX - mix(left,right,phase.x);
  vec3 changeY = oldY - mix(top,bottom,phase.y);
  vec2 variation = vec2(dot(right-left,right-left),dot(top-bottom,top-bottom));
  vec2 w = influence * variation / max(variation.x+variation.y,1e-6);
  return spatial + safeDifference(2.*(w.x*changeX+w.y*changeY),extent);
#else
  vec3 change = textureLod(preceding,old/grid,0.).rgb - linear;
  return spatial + safeDifference(change,extent);
#endif
}
#endif

#ifdef HERMITE
vec4 neighbour(vec2 uv) {
#ifdef FLAT_CELLS
  // The early exit makes implicit derivatives unreliable. The input
  // contains only the resolved base level.
  return textureLod(image,uv,0.);
#else
  return texture2D(image,uv);
#endif
}
vec4 limitedSlope(vec4 a, vec4 b) {
  vec4 limit = 3. * min(abs(a), abs(b));
  return step(vec4(0.), a*b) * clamp(.5 * (a+b), -limit, limit);
}
// Hermite interpolation minus the linear term along one axis.
vec4 correction(vec4 a, vec4 b, vec4 c, vec4 d, float t, inout vec4 extra) {
  vec4 delta = c - b;
  float s = 1. - t;
  vec4 bend = (t-s) * delta;
  vec4 limited = bend + s * limitedSlope(b-a,delta) - t * limitedSlope(delta,d-c);
#if defined(ADAPTIVE) || defined(SADDLE)
  vec4 cubic = bend + .5 * (s * (c-a) - t * (d-b));
  extra += t*s*(1.5 * cubic - limited);
#endif
  return t*s*limited;
}
#endif

void main() {
  vec2 uv = gl_FragCoord.xy / outputSize;
#if defined( LINEAR )
  gl_FragColor = texture2D(image, uv);
#elif defined( AREA )
  gl_FragColor = areaMean(uv);
#else
  ivec2 size = textureSize(image, 0);
  vec2 p = uv * vec2(size) - .5;
  vec2 base = floor(p);
  vec2 t = p - base;
  vec2 s = 1. - t;
  // Cardinal cubic. Fold the two positive weights into one linear
  // lookup. Negative weights cannot be combined this way.
  const float slope = CUBIC_SLOPE;
  vec2 left = -slope * t * s * s;
  vec2 right = -slope * s * t * t;
  vec2 middle = 1. - left - right;
  vec2 f = t * (slope + t * ((3. - 2.*slope) + (slope - 2.)*t)) / middle;
  vec2 texel = 1. / vec2(size);
  vec2 mid = (base + .5 + f) * texel;
#if defined( CENTRE )
  gl_FragColor = texture2D(image, mid);
#else
  vec2 lo = (base - .5) * texel;
  vec2 hi = (base + 2.5) * texel;
#ifndef HERMITE
  vec4 x = left.x * texture2D(image, vec2(lo.x, mid.y))
         + right.x * texture2D(image, vec2(hi.x, mid.y));
  vec4 y = left.y * texture2D(image, vec2(mid.x, lo.y))
         + right.y * texture2D(image, vec2(mid.x, hi.y));
#endif
#if defined( BOUNDED )
  ivec2 a = clamp(ivec2(base), ivec2(0), size - 1);
  ivec2 b = clamp(ivec2(base) + 1, ivec2(0), size - 1);
  vec4 tl = texelFetch(image, a, 0);
  vec4 tr = texelFetch(image, ivec2(b.x,a.y), 0);
  vec4 bl = texelFetch(image, ivec2(a.x,b.y), 0);
  vec4 br = texelFetch(image, b, 0);
  vec4 lower = min(min(tl,tr),min(bl,br)), upper = max(max(tl,tr),max(bl,br));
#ifdef HERMITE
#ifdef FLAT_CELLS
  if (all(equal(lower, upper))) {
    gl_FragColor = lower;
    return;
  }
#endif
  vec4 top = mix(tl,tr,t.x), bottom = mix(bl,br,t.x);
  vec4 extra = vec4(0.);
  vec4 value = mix(top,bottom,t.y);
  value += correction(neighbour(vec2(lo.x,uv.y)), mix(tl,bl,t.y), mix(tr,br,t.y),
                      neighbour(vec2(hi.x,uv.y)), t.x, extra);
  value += correction(neighbour(vec2(uv.x,lo.y)), top, bottom,
                      neighbour(vec2(uv.x,hi.y)), t.y, extra);
  // Fade a cell's decision to zero at all four edges.
  float envelope = 16. * t.x*s.x * t.y*s.y;
#ifdef ADAPTIVE
  // Share the decision across RGB. A small change on a bright plateau
  // must not switch in the full correction from a dark outer row.
  float dx = dot(abs(tl.rgb-tr.rgb) + abs(bl.rgb-br.rgb), vec3(1.));
  float dy = dot(abs(tl.rgb-bl.rgb) + abs(tr.rgb-br.rgb), vec3(1.));
  float weight = envelope * 2. * min(dx,dy) / max(dx+dy,1e-6);
  value += weight * clamp(extra, lower-upper, upper-lower);
#ifdef TURN
  vec3 spatial = clamp(value.rgb,lower.rgb,upper.rgb);
  vec3 temporal = turnColour(uv,vec2(size),spatial,mix(top.rgb,bottom.rgb,t.y),
                             lower.rgb,upper.rgb,t,mix(tl.rgb,bl.rgb,t.y),
                             mix(tr.rgb,br.rgb,t.y),top.rgb,bottom.rgb);
#ifdef AXIAL_LIMIT
  // Keep the shared Hermite tangents on axial strips. An independent
  // correction in each interval can change a strip's total brightness.
  value.rgb = mix(spatial,temporal,min(1.,8.*min(dx,dy)/max(dx+dy,1e-6)));
#else
  value.rgb = temporal;
#endif
#endif
#elif defined(SADDLE)
  vec4 gap = max(min(tl,br)-max(tr,bl), min(tr,bl)-max(tl,br));
  value += envelope * max(gap,vec4(0.)) / max(upper-lower,vec4(1e-6)) * extra;
#endif
#else
  vec4 centre = mix(mix(tl,tr,f.x), mix(bl,br,f.x), f.y);
  // Replace each corner by its two axial neighbours minus the
  // centre. This is exact for signals of the form g(x) + h(y).
  vec4 value = centre * (middle.x + middle.y - 1.) + x + y;
#ifdef DETAIL
  vec4 linear = mix(mix(tl,tr,t.x), mix(bl,br,t.x), t.y);
  value += .5 * (value - linear);
#endif
#endif
  gl_FragColor = clamp(value, lower, upper);
#else
  vec4 value = texture2D(image, mid) * (middle.x * middle.y)
             + x * middle.y + y * middle.x;
#if defined( CROSS )
  gl_FragColor = value / (1. - (left.x + right.x) * (left.y + right.y));
#else
  gl_FragColor = value + left.y * (left.x * texture2D(image, lo)
                             + right.x * texture2D(image, vec2(hi.x,lo.y)))
                      + right.y * (left.x * texture2D(image, vec2(lo.x,hi.y))
                             + right.x * texture2D(image, hi));
#endif
#endif
#endif
#endif
}`;

// A whole-canvas display pass. The texture must use linear filtering
// and edge clamping with no implicit colour conversion or mipmaps.
export function spatialFilter(method = 'bounded') {
  if (typeof method !== 'string' || !Object.hasOwn(kernels,method)) throw new RangeError('unknown spatial filter');
  const defines = {CUBIC_SLOPE:.5, ...kernels[method]};
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0], 3));
  const image = {value:null}, outputSize = {value:new T.Vector2()};
  const uniforms={image, outputSize};
  if(defines.TURN)Object.assign(uniforms,{
    reuse:{value:false},preceding:{value:null},
    toPrevious:{value:new T.Matrix3()},fromPrevious:{value:new T.Matrix3()},
  });
  const material = new T.ShaderMaterial({
    uniforms,
    defines,
    depthTest:false, depthWrite:false, toneMapped:false, blending:T.NoBlending,
    vertexShader:'void main() { gl_Position = vec4(position,1.); }',
    fragmentShader,
  });
  const triangle = new T.Mesh(geometry, material);
  triangle.frustumCulled = false;
  const camera = new T.OrthographicCamera(-1,1,1,-1,0,1);
  return {
    draw(renderer, source, preceding, maps) {
      const auto = renderer.info.autoReset, clear = renderer.autoClear;
      renderer.getDrawingBufferSize(outputSize.value);
      image.value = source;
      if(defines.TURN){
        const valid=!!(maps && preceding && source!==preceding &&
          source.image.width===preceding.image.width && source.image.height===preceding.image.height);
        uniforms.reuse.value=valid;
        uniforms.preceding.value=valid?preceding:source;
        if(valid){
          uniforms.toPrevious.value.copy(maps.toPrevious);
          uniforms.fromPrevious.value.copy(maps.fromPrevious);
        }
      }
      try {
        renderer.info.autoReset = false;
        renderer.autoClear = false;
        renderer.render(triangle, camera);
      } finally {
        image.value = null;
        if(defines.TURN)uniforms.preceding.value=null;
        renderer.info.autoReset = auto;
        renderer.autoClear = clear;
      }
    },
    dispose() {
      try { material.dispose(); } finally { geometry.dispose(); }
    },
  };
}

// A requested integer ratio can multiply back to just below a whole
// pixel (1440 * .7). Only recover it if the ratio itself matches.
function reducedSize(pixels, scale) {
  const n = Math.floor(pixels * scale);
  return (n + 1) / pixels === scale ? n + 1 : n;
}

export function spatialResolve(renderer, method = 'bounded') {
  const size = new T.Vector2(), viewport = new T.Vector4();
  const physical = new T.Vector4();
  let pass = spatialFilter(method), lost = false;
  const history=kernels[method].TURN?turnHistory():null;
  let preceding, lastScale, lastWidth, lastHeight, contextProperties;
  let frame, disposed = false, drawing = false;
  function clearFrames() {
    const a=frame,b=preceding;
    frame=preceding=undefined;
    history?.reset();
    try { a?.dispose(); } finally { b?.dispose(); }
  }
  function release() {
    const filter=pass;
    pass=undefined;
    contextProperties=undefined;
    try { clearFrames(); } finally { filter?.dispose(); }
  }
  // Retire textures and geometry while their original context is lost.
  // Disposing r187 resources for the first time after restoration can
  // send stale GL handles to the restored context.
  function onLoss(){
    lost=true;
    if(!drawing)release();
  }
  function onRestore(){lost=false;}
  renderer.domElement?.addEventListener('webglcontextlost',onLoss);
  renderer.domElement?.addEventListener('webglcontextrestored',onRestore);
  // Both the pre-draw selectors and the draw itself need the same
  // physical grid. Never overwrite an active draw's saved viewport.
  function prepare(camera, scale) {
    if (disposed || lost || drawing || !(scale > 0 && scale < 1) ||
        !renderer.isWebGLRenderer || renderer.getRenderTarget() || !renderer.autoClear ||
        !renderer.autoClearColor || !renderer.autoClearDepth || renderer.getScissorTest() ||
        renderer.xr.isPresenting || camera.isArrayCamera || camera.viewport ||
        renderer.outputColorSpace !== T.SRGBColorSpace) return null;
    const ratio = renderer.getPixelRatio();
    renderer.getViewport(viewport);
    renderer.getDrawingBufferSize(size);
    if (viewport.x || viewport.y || Math.floor(viewport.z * ratio) !== size.x ||
        Math.floor(viewport.w * ratio) !== size.y) return null;
    size.set(reducedSize(size.x, scale), reducedSize(size.y, scale));
    if (!size.x || !size.y || Math.max(size.x,size.y) > renderer.capabilities.maxTextureSize) return null;
    return ratio;
  }
  return {
    reset() { history?.reset(); },
    // Snapshot the physical source without allocating a frame. Leave
    // the caller's vector unchanged on refusal and recheck on draw.
    getSourceSize(camera, scale, target) {
      return prepare(camera, scale) === null ? null : target.copy(size);
    },
    // False leaves drawing to the original path. Require a complete
    // main view with no previous colour, split screens or XR layers.
    draw(scene, camera, scale, time) {
      const ratio = prepare(camera, scale);
      if (ratio === null) {
        if(!drawing)history?.reset();
        return false;
      }
      const w = size.x, h = size.y;
      // On r187 the same logical viewport can have two physical sizes.
      // Only a caller returning from a target may need the floor path.
      renderer.getCurrentViewport(physical);
      const restoreFloor = physical.z !== Math.round(viewport.z * ratio) ||
                           physical.w !== Math.round(viewport.w * ratio);
      drawing = true;
      try {
        pass??=spatialFilter(method);
        if(history){
          time??=performance.now();
          const width=Math.floor(viewport.z*ratio),height=Math.floor(viewport.w*ratio);
          // On r187 restoration rebuilds the renderer's GL resources.
          if(contextProperties!==renderer.properties || scale!==lastScale ||
              width!==lastWidth || height!==lastHeight)history.reset();
          contextProperties=renderer.properties;
          lastWidth=width;
          lastHeight=height;
          lastScale=scale;
        }
        const stored=frame??preceding;
        if (stored && (w !== stored.image.width || h !== stored.image.height)) {
          clearFrames();
          if (disposed || lost) return false;
        }
        if(!frame){
          frame = new T.FramebufferTexture(w,h);
          frame.minFilter = frame.magFilter = T.LinearFilter;
        }
        try {
          // r187 rounds setViewport but floors on return from a nested
          // target. Keep the two paths equal even at fractional DPR.
          renderer.setViewport(0,0,(w + .125)/ratio,(h + .125)/ratio);
          renderer.render(scene, camera);
          if (disposed || lost) return false;
          if(renderer.getRenderTarget()){
            history?.reset();
            renderer.setRenderTarget(null);
            return false;
          }
          renderer.copyFramebufferToTexture(frame);
        } finally {
          renderer.setViewport(viewport);
          if (restoreFloor && !renderer.getRenderTarget()) renderer.setRenderTarget(null);
        }
        if (disposed || lost) return false;
        const maps=history?.advance(scene,camera,time);
        pass.draw(renderer, frame, preceding, maps);
        if(history){
          const next=preceding;
          preceding=frame;
          frame=next;
        }
        return true;
      } catch(error) {
        history?.reset();
        throw error;
      } finally {
        drawing = false;
        // A nested scene callback may have asked to retire the pass.
        if (disposed || lost) release();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      renderer.domElement?.removeEventListener('webglcontextlost',onLoss);
      renderer.domElement?.removeEventListener('webglcontextrestored',onRestore);
      if (!drawing) release();
    },
  };
}
