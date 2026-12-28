// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {skySlices} from './sky-visibility.mjs';
import {prepareSkyVolume, skyVolume} from './sky-volume.mjs';
import {skyVolumeLight, streamSkyVolume} from './sky-volume-light.mjs';

const roof = [ -2,3,-2, 2,3,-2, 2,3,2, -2,3,-2, 2,3,2, -2,3,2 ];
const wall = [ 1,0,-2, 1,3,-2, 1,3,2, 1,0,-2, 1,3,2, 1,0,2 ];
const options = {min:[-3,0,-3],max:[3,2,3],size:[7,2,7],samples:256};
const bake = (faces, opt) => skyVolume({...options, blockers:Float64Array.from(faces), ...opt});

// Independent decode of a grid point. X, Z then Y in each texture block.
function response(field, point, n, quadratic=true) {
  const b = field.pixels, s = b.length/3, a = point*4;
  const [x,y,z] = n;
  const m = (x*(b[a+1]-128)+y*b[a+2]+z*(b[a+3]-128))/510;
  let loss = b[a]/510+m, bounce = 0;
  if (quadratic) {
    const [xx,zz,xy,yz] = Array.from(b.slice(a+s,a+s+4),v=>(v-128)/765);
    const xz = (b[a+2*s]-128)/765;
    loss += .9375*(xx*(x*x-y*y)+zz*(z*z-y*y)+2*(xy*x*y+yz*y*z+xz*x*z));
    bounce = ((1-y)*b[a+2*s+1]+x*(b[a+2*s+2]-128)+z*(b[a+2*s+3]-128))/510;
  }
  return [clamp(loss, (1+y)/2),clamp(bounce, (1-y)/2)];
}

function clamp(n, high) {
  return Math.max(0, Math.min(high,n));
}

test('open, closed, overlapping and translated sky volumes', () => {
  const open = bake([]), closed = bake(roof.map((v,i) => i%3===1 ? v : v*1000));
  const shaded = bake(roof);
  assert.deepEqual(bake([...roof,...roof]).pixels,shaded.pixels);
  const delta = [702,-384,1];
  const move = a => a.map((v,i)=>v+delta[i%3]);
  assert.deepEqual(bake(move(roof), {min:move(options.min),max:move(options.max)}).pixels,shaded.pixels);
  assert.equal(open.pixels.length,12*98);
  for (const n of [[0,1,0],[0,-1,0],[1,0,0],[0,.8,-.6]]) {
    for (const p of [0,24,49,97]) {
      assert.deepEqual(response(open,p,n),[0,0]);
      assert.equal(response(closed,p,n)[0],(1+n[1])/2);
    }
    assert(Math.abs(response(closed,24,n)[1]-(1-n[1])/2)<1e-10);
  }
  assert(response(shaded,24,[0,-1,0])[1] > response(shaded,73,[0,-1,0])[1]);
  assert(response(shaded,24,[0,1,0])[0] < response(shaded,73,[0,1,0])[0]);
  assert.equal(response(shaded,24,[0,1,0],false)[1],0);
});

// Intersect infinite planes and check rectangle bounds directly. For the
// unquantised reference use Three's SH basis and irradiance evaluator.
function reference(origin, roofOnly, samples) {
  const [u,v,w] = origin;
  const sh = new T.SphericalHarmonics3(), basis = [], d = new T.Vector3();
  const rays = [];
  for (let i=0; i<samples; i++) {
    const y = ((i>>1)*2+1)/samples;
    const angle = (i>>1)*Math.PI*(3-Math.sqrt(5))/2;
    const r = (i%2===0 ? -1 : 1)*Math.sqrt(1-y*y);
    const x = r*Math.cos(angle), z = r*Math.sin(angle);
    const t = (3-v)/y, s = (1-u)/x;
    const top = Math.abs(u+t*x)<=2 && Math.abs(w+t*z)<=2;
    const side = !roofOnly && s>1e-4 && s<=t && Math.abs(w+s*z)<=2;
    if (!top && !side) continue;
    rays.push([x,y,z]);
    if (samples > 512) continue;
    T.SphericalHarmonics3.getBasisAt(d.set(x,y,z),basis);
    for (let j=0; j<9; j++) sh.coefficients[j].x += basis[j]*2*Math.PI/samples;
  }
  return {
    dense: ([a,b,c]) => 2*rays.reduce((s,[x,y,z])=>s+Math.max(0,x*a+y*b+z*c),0)/samples,
    sh: n => clamp(sh.getIrradianceAt(d.fromArray(n),new T.Vector3()).x/Math.PI,(1+n[1])/2),
  };
}

test('compare fixed probe centres with direct integration and order-two SH', t => {
  const normals = [[0,1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1],
    [.6,.8,0],[-.6,.8,0],[.8,0,-.6],[0,-.8,.6]];
  for (const roofOnly of [true,false]) {
    const f = bake(roofOnly ? roof : [...wall,...roof]);
    for (const layer of [0,1]) {
      const error = {open:0,up:0,linear:0,quadratic:0,sh:0,packing:0};
      let count = 0;
      for (const x of [-3,-1,0,2,3]) for (const z of [-2,0,1]) {
        const p = [x,2*layer,z];
        const {dense} = reference(p,roofOnly,16384);
        const {sh} = reference(p,roofOnly,options.samples);
        const up = dense([0,1,0]);
        for (const n of normals) {
          const index = x+3+7*(z+3)+49*layer;
          const weight = (1+n[1])/2;
          const q = response(f,index,n)[0], goal = dense(n);
          error.open += goal**2;
          error.up += (up*weight-goal)**2;
          error.linear += (response(f,index,n,false)[0]-goal)**2;
          error.quadratic += (q-goal)**2;
          error.sh += (sh(n)-goal)**2;
          error.packing += (q-sh(n))**2;
          count++;
        }
      }
      for (const k in error) error[k] = Math.sqrt(error[k]/count);
      t.diagnostic(JSON.stringify({roofOnly,layer,count,...error}));
      assert(error.quadratic < .5*error.up);
      assert(error.packing < .01);
    }
  }
});

test('reject invalid grids, geometry, sample budgets and atlas sizes', () => {
  for (const size of [[1,2,2],[4,86,2],[256,8,256],[3.5,2,2],[2,2,257]])
    assert.throws(()=>bake([], {size}), RangeError);
  for (const samples of [1,37,514]) assert.throws(()=>bake([],{samples}), RangeError);
  assert.throws(()=>bake([],{min:[-2,2,-1]}),RangeError);
  assert.throws(()=>bake([],{max:[3,NaN,3]}),TypeError);
  assert.throws(()=>bake([1,2,3]),RangeError);
  assert.throws(()=>bake([...roof, ...wall, ...roof.slice(0,8), Infinity]),RangeError);
  assert.throws(()=>skyVolumeLight({...bake([]),pixels:new Uint8Array(10)}),TypeError);
  assert.throws(()=>skyVolumeLight(bake([]),{quality:'invalid'}),RangeError);
});

function compile(m) {
  const s = {uniforms:{},fragmentShader:T.ShaderLib.standard.fragmentShader};
  m.onBeforeCompile(s);
  return s;
}

test('one shared upload per quality, reversible owner, fail closed for bad hooks', () => {
  const field = bake(roof);
  const m = new T.MeshStandardMaterial(), other = m.clone();
  const original = m.onBeforeCompile, key = m.customProgramCacheKey;
  const keys = new Set();
  for (const quality of ['linear','quadratic']) {
    const light = skyVolumeLight(field,{quality});
    const remove = light.apply(m);
    light.apply(other);
    keys.add(m.customProgramCacheKey());
    const s = compile(m), map = s.uniforms.osageVolume.value;
    const reads = quality==='linear' ? 1 : 3;
    assert.equal(map,compile(other).uniforms.osageVolume.value);
    assert.equal(map.image.depth,2*reads);
    assert.equal(map.image.data.length,98*4*reads);
    assert.equal(map.minFilter,T.LinearFilter);
    assert.equal(s.fragmentShader.split('texture(osageVolume,').length-1,reads);
    assert.equal(s.fragmentShader.includes('#include <lights_fragment_begin>'),false);
    assert.throws(()=>light.apply(m));
    assert.throws(()=>light.apply(new T.MeshBasicMaterial()));
    const hook = m.onBeforeCompile;
    m.onBeforeCompile = () => {};
    assert.throws(()=>light.dispose());
    assert.notEqual(other.onBeforeCompile,original);
    m.onBeforeCompile = hook;
    let disposed = 0;
    map.addEventListener('dispose',()=>disposed++);
    remove();
    light.dispose();
    light.dispose();
    assert.equal(disposed,1);
    assert.throws(()=>light.apply(m));
    assert.equal(m.onBeforeCompile,original);
    assert.equal(m.customProgramCacheKey,key);
    assert.equal(other.onBeforeCompile,original);
  }
  assert.equal(keys.size,2);
  const bad = new T.MeshStandardMaterial();
  bad.onBeforeCompile = s => { s.fragmentShader = 'void main() {}'; };
  const light = skyVolumeLight(field);
  light.apply(bad);
  assert.throws(()=>compile(bad),/Unsupported/);
  light.dispose();
});

test('a stale release cannot detach a new instance and material disposal is observed', () => {
  const m = new T.MeshStandardMaterial(), light = skyVolumeLight(bake(roof));
  const undo = light.apply(m);
  let count=0;
  m.addEventListener('dispose',()=>count++);
  compile(m);
  m.dispose();
  undo();
  assert.equal(count,1);
  light.apply(m);
  undo();
  const clone = m.clone();
  clone.onBeforeCompile = m.onBeforeCompile;
  assert.throws(()=>compile(clone),/registered material/);
  compile(m);
  light.dispose();
  assert.equal(count,2);
});

test('reject sparse, unrepresentable or over-budget layouts before projection', () => {
  assert.throws(()=>bake([],{min:[0,,0]}),TypeError);
  assert.throws(()=>bake([],{min:[null,0,0]}),TypeError);
  assert.throws(()=>bake([],{max:[3,'2',3]}),TypeError);
  assert.throws(()=>bake([],{min:[-1e50,0,0]}),TypeError);
  assert.throws(()=>bake([],{min:[1e9,0,0],max:[1e9+1,3,3]}),RangeError);
  assert.throws(()=>bake(new Float32Array(9*10000),{size:[2,85,2],samples:512}), /budget/);
});

test('direct slice projection validates the full stack before allocating scratch space', () => {
  const project = (size, spacing=[1,1,1], min=[0,0,0]) =>
    skySlices(new Float32Array(),min,spacing,size,()=>assert.fail('invalid slice'));
  for (const size of [[2,86,2],[2,NaN,2],[2,1e15,2],[2,,2],[256,5,256]])
    assert.throws(()=>project(size), /dimensions/);
  for (const height of [0,-1,NaN,Infinity])
    assert.throws(()=>project([2,2,2],[1,height,1]), /coordinates/);
  assert.throws(()=>project([2,2,2],[1,1,1],[0,NaN,0]), /coordinates/);
});

test('two sides of an opaque wall between samples, at a quarter and half cell', t => {
  for (const fraction of [.25,.5]) {
    const field = bake([...roof,...wall], {
      min:[-fraction,0,-2],max:[3-fraction,2,2],size:[4,3,5],
    });
    const error = [0,0,0];
    let count = 0;
    for (const sign of [-1,1]) for (const y of [0,1,2]) for (const z of [-1,0,1]) {
      const n = [sign,0,0];
      const goal = reference([1+sign*.001,y,z],false,16384).dense(n);
      for (const [j,bias] of [0,.5,1].entries()) {
        const pos = 1+sign*(.001+bias)+fraction;
        const p = Math.floor(pos)+4*(z+2+5*y);
        const u = pos-Math.floor(pos);
        // Dotting interpolated coefficients commutes with interpolation.
        // Leave the final clamp until after blending the two neighbours.
        const s = field.pixels.length/3, a = 4*p, b = field.pixels;
        function side(i) {
          return b[i]/510 + sign*(b[i+1]-128)/510 + .9375*(b[i+s]-128)/765;
        }
        const estimate = clamp(side(a)*(1-u)+side(a+4)*u, .5);
        error[j] += (estimate-goal)**2;
      }
      count++;
    }
    const rms = error.map(v=>Math.sqrt(v/count));
    t.diagnostic(JSON.stringify({fraction,count,rms}));
    assert(rms[1] < rms[0]);
  }
});

test('one material receives a normal shift, another keeps the true floor height', () => {
  const light = skyVolumeLight(bake(roof)), floor = new T.MeshStandardMaterial(), wood = floor.clone();
  for (const normalBias of [1.01,NaN,-.01])
    assert.throws(()=>light.apply(wood,{normalBias}),RangeError);
  light.apply(floor);
  light.apply(wood,{normalBias:.5});
  const a = compile(floor), b = compile(wood);
  assert.equal(a.uniforms.osageVolumeBias.value,0);
  assert.equal(b.uniforms.osageVolumeBias.value,.5);
  assert.equal(a.uniforms.osageVolume.value,b.uniforms.osageVolume.value);
  light.dispose();
});

test('off-thread preparation can be cancelled without detaching scene data', async t => {
  const jobs = workerFixture(t);
  const input = {...options,blockers:new Float32Array(roof)};
  const controller = new AbortController();
  const promise = prepareSkyVolume(input,controller.signal);
  assert.equal(jobs[0].data.kind,'volume');
  assert.equal(input.blockers.length,roof.length);
  controller.abort();
  assert.equal(await promise,null);
  assert(jobs[0].stopped);
  assert.equal(await prepareSkyVolume(input,controller.signal),null);
  assert.equal(jobs.length,1);
  const success = prepareSkyVolume(input);
  jobs[1].onmessage({data:skyVolume(jobs[1].data)});
  assert.deepEqual(await success,bake(roof));
  assert(jobs[1].stopped);
  const error = prepareSkyVolume(input);
  jobs[2].onerror();
  assert.equal(await error,null);
  assert(jobs[2].stopped);
});

// Integrate the projected solid angle of the roof at each floor hit.
// For each great-circle edge, length times unit cross gives twice
// its vector area contribution. This oracle has no finite grid boundary.
function projectedRoof(x,z) {
  const edge = (a,b,c,d) => {
    const u = 3*(d-b), v = b*c-a*d, w = 3*(a-c);
    const length = Math.sqrt(u*u+v*v+w*w);
    return v*Math.atan2(length,a*c+9+b*d)/length;
  };
  const l = -2-x, r = 2-x, f = -2-z, b = 2-z;
  return (edge(l,b,r,b)+edge(r,b,r,f)+edge(r,f,l,f)+edge(l,f,l,b))/(2*Math.PI);
}

test('flat ground seen from above retains lateral variation in the first return', t => {
  const field = bake(roof,{min:[-16,0,-16],max:[16,1.5,16],size:[65,2,65]});
  const normals = [[0,-1,0],[1,0,0],[-1,0,0],[0,0,1],[0,0,-1]];
  let full=0, scalar=0, none=0, count=0;
  const samples = 16384;
  for (const [x,z] of [[0,0],[1,-1],[-2,2],[3,0],[-3,1]]) {
    const p = 65*65+32+2*x+65*(32+2*z);
    const goal = normals.map(()=>0);
    for (let i=0; i<samples; i++) {
      const y = (i+.5)/samples, angle = i*Math.PI*(3-Math.sqrt(5));
      const radius = Math.sqrt(1-y*y), a = radius*Math.cos(angle), b = radius*Math.sin(angle);
      const loss = projectedRoof(x+1.5*a/y,z+1.5*b/y);
      for (const [k,n] of normals.entries())
        goal[k] += 2*loss*Math.max(0,n[0]*a-n[1]*y+n[2]*b)/samples;
    }
    for (const [k,n] of normals.entries()) {
      full += (response(field,p,n)[1]-goal[k])**2;
      scalar += (goal[0]*(1-n[1])/2-goal[k])**2;
      none += goal[k]**2;
      count++;
    }
  }
  const rms = [none,scalar,full].map(x=>Math.sqrt(x/count));
  t.diagnostic(JSON.stringify({floor:true,count,rms}));
  assert(rms[2] < rms[1] && rms[1] < rms[0]);
});

// Compare every ray, including those whose contribution would round
// away in the final texture. Read the scratch mask before the next call.
function sliceMasks(faces, origin, step, size, rays, batch) {
  const [nx,ny,nz] = size, stride = nx*nz;
  const output = rays.map(()=>new Uint8Array(stride*ny));
  let next = 0;
  skySlices(faces,origin,step,size,(first,project,depth)=>{
    assert.equal(first,next);
    assert.equal(depth,Math.min(batch,ny-first));
    next += depth;
    for (const [j,ray] of rays.entries()) {
      const current = project(...ray);
      assert.equal(current.length,stride*depth);
      output[j].set(current,first*stride);
    }
  },batch);
  assert.equal(next,ny);
  return output;
}

test('sharing projection preserves integer edges, tiny gaps and repeated empty masks', () => {
  const origin=[0,0,0], step=[1,1.6,1], size=[3,5,3];
  function check(faces,ray,layer,x,z,expected) {
    const data = Float64Array.from(faces);
    const rays = [ray,[0,1,-0],[64,1,-64],ray];
    const baseline = sliceMasks(data,origin,step,size,rays,1);
    assert.equal(baseline[0][9*layer+3*z+x],expected);
    for (const n of [2,3,5]) assert.deepEqual(sliceMasks(data,origin,step,size,rays,n),baseline);
  }
  // At y=1.6 the rounded projected left bound is just above column 1.
  // Reassociating x - du*y + du*h moves it onto that column.
  check([.7200000000000001,2,0, 1.72,2,0, .7200000000000001,2,2],[-.7,1,0],1,1,1,0);
  // Interpolation at vertex B lands just above the 0.1 mm cutoff.
  check([0,-2,0, 1,.0001,0, 0,-2,1],[0,1,0],0,1,0,1);
  check([0,2,0, 1,2,0, 2,2,0],[0,1,0],0,1,0,0);
  check([0,2,0, 2,2,0, 0,2,2],[0,1,0],0,1,1,1);
  check([],[-1,1,1],4,0,1,0);
});

test('one-plane projection agrees across asymmetric cells, overlapping triangles and tail batches', () => {
  let seed = 443;
  function random() {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  const rays = [[0,1,0],[-1,1,0],[0,1,1],[1,.00001,-1],[-1,.002,1],
    ...Array.from({length:23},()=>[random()-.5,.01+random(),random()-.5])];
  for (const Type of [Float64Array,Float32Array]) {
    const triangles = new Type(63*9);
    for (let i=0; i<triangles.length; i++) triangles[i] = 18*random()-5;
    triangles.set([...roof,...wall,...roof],0);
    const args = [triangles,[-4.7,-1,1.5],[.57,.82,1.3],[13,11,7],rays];
    const expected = sliceMasks(...args,1);
    for (const n of [2,4,10,11]) assert.deepEqual(sliceMasks(...args,n),expected);
  }
  for (const batch of [0,2.1,4,NaN]) {
    assert.throws(()=>skySlices(new Float32Array(),[0,0,0],[1,1,1],[4,3,3],()=>{},batch),
      /batch/);
  }
});

test('a volume larger than 65,536 probes keeps the floor across batches and clears the final sky', () => {
  const faces = roof.map((v,i)=>i%3===1 ? 3.5 : 200*v);
  const field = bake(faces,{min:[-63,0,-63],max:[64,4,64],size:[128,5,128],samples:16});
  const centre = 63*128+63, stride = 128*128;
  for (let j=0; j<5; j++) {
    const index = centre+j*stride;
    assert.equal(response(field,index,[0,1,0])[0],j<4 ? 1 : 0);
    // At 4 m the lowest west ray lands at -4*sqrt(255) metres,
    // just beyond the known floor. The bilinear footprint includes
    // a fraction of open ground. Its quadrature weight is 1/128.
    const expected = j===4 ? 1-(4*Math.sqrt(255)-63)/128 : 1;
    assert.equal(response(field,index,[0,-1,0])[1],Math.round(expected*255)/255);
  }
  assert.throws(()=>skySlices(new Float64Array(),[0,0,0],[1,1,1],[128,5,128],()=>{},5),/batch/);
});

function workerFixture(t) {
  const jobs = [];
  const original = globalThis.Worker;
  t.after(() => {
    if (original === undefined) delete globalThis.Worker;
    else globalThis.Worker = original;
  });
  globalThis.Worker = class {
    constructor(url) {
      assert(url.pathname.endsWith('/sky-worker.mjs'));
      jobs.push(this);
    }
    postMessage(data,transfer) { this.data=structuredClone(data,{transfer}); }
    finish() { this.onmessage({data:skyVolume(this.data)}); }
    terminate() { assert(!this.stopped); this.stopped=true; }
  };
  return jobs;
}

test('a malformed reply cannot replace the placeholder or interrupt later views', async t => {
  const jobs = workerFixture(t);
  const input = {...options,blockers:new Float32Array(roof)};
  const valid = skyVolume(input);
  for (const data of [null, {}, {...valid,pixels:new Uint8Array(4)},
    {...valid,pixels:new Int8Array(valid.pixels.length)}, {...valid,min:[1,0,0]},
    {...valid,max:[...valid.max,0]}, {...valid,size:[2,7,7]}]) {
    const layer = streamSkyVolume(input);
    const m = new T.MeshStandardMaterial();
    layer.apply(m);
    const {osageVolume,osageVolumeStrength} = compile(m).uniforms;
    const job = jobs.at(-1);
    job.onmessage({data});
    assert.equal(await layer.prepared,false);
    assert(job.stopped);
    job.onmessage({data:valid});
    assert.equal(layer.update(1),null);
    assert.equal(osageVolume.value.image.data.length,4);
    assert.equal(osageVolumeStrength.value,0);
    layer.dispose();
  }
});

test('worker admission checks the requested grid even if the caller reuses its arrays', async t => {
  const jobs = workerFixture(t);
  const input = {...structuredClone(options),blockers:new Float32Array(roof)};
  const prepared = prepareSkyVolume(input);
  for (const key of ['min','max','size']) input[key][0]++;
  input.blockers.fill(0);
  jobs[0].finish();
  assert.deepEqual(await prepared,bake(roof));
});

test('a fine floor shares the volume rays and combines high and low hits only once', () => {
  const ground = {height:1,subdivisions:8};
  const faces = [...wall,...roof];
  const field = bake(faces,{ground});
  const {pixels,width,depth} = field.ground;
  assert.deepEqual([width,depth,pixels.length],[49,49,49*49]);
  assert.deepEqual(field.pixels,bake(faces).pixels);
  assert.deepEqual(bake([...roof,...wall,...roof,...wall],{ground}),field);
  assert(bake([],{ground}).ground.pixels.every(x=>x===255));
  const ceiling = roof.map((v,i)=>i%3===1?v:v*1000);
  assert(bake([...wall,...ceiling],{ground}).ground.pixels.every(x=>x===0));
  for (let z=0;z<depth;z+=8) for (let x=0;x<width;x+=8) {
    const loss = reference([x/8-3,0,z/8-3],false,options.samples).dense([0,1,0]);
    assert.equal(pixels[z*width+x],Math.round(255*(1-loss)));
  }
  // With every face on the fine grid the same holds between coarse nodes.
  const fine = bake(faces,{ground:{...ground,height:3}});
  for (const x of [25,29,30,31,33,35,37]) {
    const loss = reference([x/8-3,0,0],false,options.samples).dense([0,1,0]);
    assert.equal(fine.ground.pixels[24*width+x],Math.round(255*(1-loss)));
  }
});

test('an upright wall reduces the visible cosine disc by its projected area', () => {
  const height=.5, ground={height,subdivisions:16};
  const side = wall.map((v,i)=>i%3===1 ? v*height/3 : i%3===2 ? 100*v : v);
  const {width,pixels} = bake(side,{ground,samples:512}).ground;
  for (const offset of [1,2,4,8,16]) {
    const d = offset/16;
    const visibility = .5*(1+d/Math.hypot(d,height));
    for (const sign of [-1,1]) {
      const observed = pixels[48*width+64+sign*offset]/255;
      assert(Math.abs(observed-visibility)<.02,JSON.stringify({d,visibility,observed}));
    }
  }
});

test('the integer floor resolve agrees with the direct per-ray union at rounding ties', () => {
  const low = new Float64Array([.7,0,-2, 1,3,-2, 1,3,2, .7,0,-2, 1,3,2, .7,0,2]);
  const high = new Float64Array([-3.1,3,-3, 3.2,3,-3, 3.1,3,3, -3.1,3,-3, 3.1,3,3, -3,3,3]);
  const min = [-4,0,-4], max = [4,3,4], size = [13,2,13];
  for (const [n,samples] of [[3,30],[5,50]]) {
    const side = 12*n+1;
    const rays = Array.from({length:samples},(_,i)=>{
      const up = (2*(i>>1)+1)/samples;
      const angle = (i>>1)*Math.PI*(3-Math.sqrt(5))/2;
      const r = (i%2===0 ? -1 : 1)*Math.sqrt(1-up*up);
      return [r*Math.cos(angle),up,r*Math.sin(angle)];
    });
    const bottom = sliceMasks(low,min,[8/(side-1),3,8/(side-1)],[side,2,side],rays,1);
    const top = sliceMasks(high,min,[8/12,3,8/12],size,rays,1);
    const ground = {height:2,subdivisions:n};
    const field = bake([...low,...high],{min,max,size,samples,ground});
    let ties = 0;
    for (let z=0,j=0;z<side;z++) for (let x=0;x<side;x++,j++) {
      const a = Math.min(11,Math.floor(x/n)), b = Math.min(11,Math.floor(z/n));
      const u = x-a*n, v = z-b*n, base = b*13+a;
      let total = 0, visible = 0;
      for (let i=0;i<samples;i++) {
        const weight = 2*(i>>1)+1;
        total += weight*n*n;
        if (bottom[i][j]) continue;
        const m = top[i];
        if (!m[base]) visible += weight*(n-u)*(n-v);
        if (!m[base+1]) visible += weight*u*(n-v);
        if (!m[base+13]) visible += weight*(n-u)*v;
        if (!m[base+14]) visible += weight*u*v;
      }
      if (510*visible%total===0 && 255*visible%total!==0) ties++;
      assert.equal(field.ground.pixels[j],Math.floor((510*visible+total)/(2*total)));
    }
    assert(ties>0);
  }
});

test('the first batch alone builds the ground, including asymmetric grids and single slices', () => {
  const ground = {height:1,subdivisions:2};
  const input = {size:[129,5,128],samples:16,ground};
  const a = bake([...roof,...wall],input);
  const b = bake([...roof,...wall],{...input,size:[129,2,128]});
  assert.deepEqual(a.ground,b.ground);
  assert.deepEqual(a.pixels,bake([...roof,...wall],{...input,ground:undefined}).pixels);
  const single = bake(wall,{...input,size:[256,2,256]});
  assert.equal(single.ground.pixels.length,511*511);
  assert.deepEqual(single.pixels,bake(wall,{size:[256,2,256],samples:16}).pixels);
});

test('reject excessive ground work and invalid ground receivers', () => {
  const ground = {height:2,subdivisions:16};
  for (const height of [0,-1,Infinity,NaN]) assert.throws(()=>bake([],{ground:{...ground,height}}),RangeError);
  for (const subdivisions of [0,1,2.1,33,NaN])
    assert.throws(()=>bake([],{ground:{...ground,subdivisions}}),RangeError);
  for (const size of [[256,2,2],[2,2,256]])
    assert.throws(()=>bake([],{ground:{...ground,subdivisions:31},size,samples:128}),/storage budget/);
  const small = bake([],{ground:{...ground,subdivisions:2},size:[3,2,5]});
  assert.deepEqual([small.ground.width,small.ground.depth],[5,9]);
  assert.throws(()=>skyVolumeLight({...small,ground:{...small.ground,width:9,depth:5}}),/dimensions/);
  for (let i=0; i<3; i++) {
    const min=[0,0,0], max=[4,4,4], size=[5,5,5];
    min[i]+=2**21;
    max[i]+=2**21;
    assert.doesNotThrow(()=>bake([],{min,max,size,samples:16}));
    assert.throws(()=>bake([],{min,max,size,ground}),/ground spacing/);
  }
  assert.throws(()=>bake([],{ground,size:[64,3,64]}),/storage budget/);
  assert.throws(()=>bake([],{ground,size:[32,3,32],samples:512}),/projection budget/);
  const field = bake(wall,{ground});
  const mat = new T.MeshStandardMaterial();
  const light = skyVolumeLight(field);
  assert.throws(()=>light.apply(mat,{ground:true,normalBias:.5}),/ground/);
  light.dispose();
  const coarse = skyVolumeLight(bake(wall));
  assert.throws(()=>coarse.apply(mat,{ground:true}),/ground/);
  coarse.dispose();
  field.ground.pixels = new Uint8Array(4);
  assert.throws(()=>skyVolumeLight(field),/ground data/);
});

test('ground and volume share a frame of admission, fade, texture ownership and disposal', async t => {
  const jobs = workerFixture(t);
  const input = {...options,ground:{subdivisions:8,height:2},blockers:new Float32Array(wall)};
  const layer = streamSkyVolume(input);
  const [a,b,c] = Array.from({length:3},()=>new T.MeshStandardMaterial());
  layer.apply(a,{ground:true});
  layer.apply(b,{ground:true});
  layer.apply(c);
  const key = a.customProgramCacheKey(), version = a.version;
  assert.notEqual(key,c.customProgramCacheKey());
  const u = compile(a).uniforms, v = compile(b).uniforms, w = compile(c).uniforms;
  assert.equal(u.osageGroundMap,v.osageGroundMap);
  assert.equal(w.osageGroundMap,undefined);
  assert.equal(u.osageVolumeStrength,w.osageVolumeStrength);
  assert.equal(u.osageVolume,w.osageVolume);
  const initial = u.osageGroundMap.value;
  let releases = 0;
  initial.addEventListener('dispose',()=>releases++);
  input.ground.subdivisions = 2;
  jobs[0].finish();
  assert(await layer.prepared);
  assert.equal(u.osageGroundMap.value,initial);
  assert.equal(layer.update(2),0);
  assert.equal(releases,1);
  const map = u.osageGroundMap.value;
  assert.equal(map.image.data.length,49*49);
  assert.equal(map.format,T.RedFormat);
  assert.equal(map.unpackAlignment,1);
  assert.equal(map.minFilter,T.LinearFilter);
  map.addEventListener('dispose',()=>releases++);
  assert(layer.update(.05)>0);
  assert.equal(key,a.customProgramCacheKey());
  assert.equal(version,a.version);
  layer.dispose();
  layer.dispose();
  assert.equal(releases,2);
  const good = skyVolume(input);
  for (const ground of [undefined,{...good.ground,height:3},{...good.ground,pixels:new Uint8Array(3)}]) {
    const failed = streamSkyVolume(input);
    jobs.at(-1).onmessage({data:{...good,ground}});
    assert.equal(await failed.prepared,false);
    assert.equal(failed.update(.1),null);
    failed.dispose();
  }
});

test('late visibility only changes at frame boundaries and the default reaches one on step 18', async t => {
  const jobs = workerFixture(t);
  const input = {...options,blockers:new Float32Array(roof)};
  for (const quality of ['linear','quadratic']) {
    const layer = streamSkyVolume(input,{quality});
    const a = new T.MeshStandardMaterial(), b = new T.MeshPhysicalMaterial();
    layer.apply(a);
    layer.apply(b,{normalBias:.5});
    const start = a.version, key = a.customProgramCacheKey();
    const u = compile(a).uniforms, v = compile(b).uniforms;
    assert.equal(u.osageVolume,v.osageVolume);
    assert.equal(u.osageVolumeStrength,v.osageVolumeStrength);
    const placeholder = u.osageVolume.value;
    let released = 0;
    placeholder.addEventListener('dispose',()=>released++);
    assert.equal(placeholder.image.data.length,4);
    assert.equal(layer.update(25),null);
    const job=jobs.at(-1);
    job.finish();
    assert.equal(await layer.prepared,true);
    assert(job.stopped);
    assert.equal(u.osageVolume.value,placeholder);
    assert.equal(u.osageVolumeStrength.value,0);
    assert.equal(layer.update(25),0);
    assert.equal(released,1);
    const texture = v.osageVolume.value;
    texture.addEventListener('dispose',()=>released++);
    assert.equal(texture.image.data.length,(quality==='linear'?4:12)*98);
    assert.equal(layer.update(0),0);
    let previous = 0;
    for (let i=1; i<=18; i++) {
      const current = layer.update(1/60);
      assert.equal(current,u.osageVolumeStrength.value);
      assert(current>previous && current<=1);
      previous = current;
    }
    assert.equal(previous,1);
    assert.equal(layer.update(1),1);
    assert.equal(a.version,start);
    assert.equal(key,a.customProgramCacheKey());
    layer.dispose();
    layer.dispose();
    assert.equal(released,2);
    assert.equal(layer.update(1/60),null);
    assert.throws(()=>layer.apply(a));
  }
});

test('stream handles delayed frames, explicit cuts and failed or abandoned preparations', async t => {
  const jobs = workerFixture(t);
  const input = {...options,blockers:new Float64Array(roof)};
  for (const duration of [NaN,-.3,Infinity])
    assert.throws(()=>streamSkyVolume(input,{duration}),RangeError);
  assert.throws(()=>streamSkyVolume(input,{quality:'fastest'}),RangeError);
  assert.equal(jobs.length,0);
  const stale = streamSkyVolume(input);
  const m = new T.MeshStandardMaterial(), original = m.onBeforeCompile;
  stale.apply(m);
  stale.dispose();
  assert.equal(m.onBeforeCompile,original);
  assert(jobs[0].stopped);
  jobs[0].finish();
  assert.equal(await stale.prepared,false);
  assert.equal(stale.update(1),null);
  const failed = streamSkyVolume(input);
  failed.apply(m);
  jobs[1].onerror();
  assert.equal(await failed.prepared,false);
  assert.equal(failed.update(1),null);
  assert.equal(compile(m).uniforms.osageVolumeStrength.value,0);
  failed.dispose();
  const cut = streamSkyVolume(input,{duration:0});
  jobs[2].finish();
  assert(await cut.prepared);
  assert.equal(cut.update(0),1);
  cut.dispose();
  const stream = streamSkyVolume(input);
  jobs[3].finish();
  assert(await stream.prepared);
  for (const dt of [-1,Infinity,NaN]) assert.throws(()=>stream.update(dt),RangeError);
  assert.equal(stream.update(1),0);
  for (let i=1; i<=6; i++)
    assert(Math.abs(stream.update(30)-Math.sin(i*Math.PI/12))<1e-12);
  stream.dispose();
  const unused = streamSkyVolume(input);
  jobs[4].finish();
  assert(await unused.prepared);
  unused.dispose();
  assert.equal(unused.update(0),null);
});
