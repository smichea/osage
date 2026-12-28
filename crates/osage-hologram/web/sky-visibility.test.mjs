// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {prepareSky, skyLayer} from './sky-layer.mjs';
import {skyVisibility} from './sky-visibility.mjs';

function plate(x, z, y, r, down = false) {
  const a = [x-r,y,z+r], b = [x+r,y,z+r], c = [x+r,y,z-r], d = [x-r,y,z-r];
  return down ? [...a,...c,...b,...c,...a,...d] : [...a,...b,...c,...c,...d,...a];
}
const patch = (blockers, options = {}) => skyVisibility({
  receivers: new Float64Array(plate(0,0,0,2)),
  blockers: new Float64Array(blockers), columns: 1, rows: 1, samples: 256, ...options,
});

test('one square subtends its projected solid angle, overlapping faces count once', () => {
  const square = plate(0,0,1,1);
  // Four great-circle edges of length acos(1/3), with projected
  // edge normal 1/sqrt(2). Divide the vector area by pi.
  const visible = 1 - 4*Math.acos(1/3)/Math.SQRT2/(2*Math.PI);
  const a = patch(square);
  assert(Math.abs(a.pixels[0]/255 - visible) < .02);
  assert.deepEqual(patch([...square,...plate(0,0,1,1,true)]), a);
  assert.deepEqual(patch(plate(0,0,1,1,true)), a);
  for (const y of [-1,0]) assert.equal(patch(plate(0,0,y,1)).pixels[0],255);
});

test('the actual inclined floor controls the rays under a translated and rotated canopy', () => {
  const grade = new Float64Array(plate(0,0,0,2));
  for (let i=0;i<grade.length;i+=3) grade[i+1] = grade[i] * .1;
  const roof = plate(0,0,1,2);
  const a = patch(roof,{receivers: grade, columns: 7, rows: 5});
  // Rotate +90 degrees around Y, then translate all three coordinates.
  const turn = points => {
    const out = new Float64Array(points.length);
    for(let i=0;i<points.length;i+=3)out.set([points[i+2]+26,points[i+1]-7,8-points[i]],i);
    return out;
  };
  const b = patch(turn(roof),{receivers: turn(grade), axis: [0,-5], columns: 7, rows: 5});
  assert.deepEqual(a.pixels,b.pixels);
  assert(a.pixels[17-2] > a.pixels[17+2]);
  assert.equal(26*b.u[0]+8*b.u[1]+b.u[2],.5);
  assert.equal(26*b.v[0]+8*b.v[1]+b.v[2],.5);
});

test('local height bounds preserve clipped hits, grade changes, empty strips and grazing rays', () => {
  const surfaces = [];
  for (const [x,y,grade] of [[-5,-.4,.22],[-3,.16,-.34],[3,1,.04],[5,-.25,-.2]]) {
    const piece = plate(x,0,y,1);
    for (let i=0;i<piece.length;i+=3) piece[i+1] += (piece[i]-x)*grade + piece[i+2]*.03;
    surfaces.push(...piece);
  }
  const receivers = new Float64Array(surfaces);
  const blockers = [...plate(-6.25,0,.7,1.3), ...plate(4,0,1.3,.95),
    ...plate(0,-.8,2,6), ...plate(-3.2,0,-.5,.4), ...plate(2.1,0,.3,.8),
    -2,-1,.3, -2,4,-.7, -2,4,.9];
  for (const columns of [17,47,83,127,128,129,257]) {
    for (const axis of [[1,0],[.85,-.54],[-1,0]]) {
      const options = {receivers,axis,columns,rows:11,samples:256};
      const fast = patch(blockers,options);
      const slow = patch(blockers,{...options,localBounds:false});
      assert(fast.pixels.some(n=>n>0 && n<255));
      assert.equal(fast.pixels.findIndex((v,i)=>v!==slow.pixels[i]),-1);
    }
  }
});

test('pad fully hidden bases without brightening real shelter or an open strip', () => {
  const roof = plate(0,0,.001,.55);
  const grid = {columns: 9, rows: 9};
  const untouched = patch(roof,grid);
  assert.equal(untouched.pixels[40],0);
  assert.deepEqual(untouched,patch(roof,{...grid,padding:'none'}));
  const resting = [...roof,...plate(0,0,0,.55,true)];
  const filled = patch(resting,grid);
  assert.equal(filled.pixels[40],0); // no propagation through the centre
  assert(filled.pixels[39]>0 && filled.pixels[41]>0);
  assert.equal(filled.pixels[42],untouched.pixels[42]);
  assert.equal(filled.pixels[38],untouched.pixels[38]);
  const raised = [...roof,...plate(0,0,.01,.55,true)];
  assert.deepEqual(patch(raised,grid),patch(raised,{...grid,padding:'none'}));
});

const prism = (lo, hi, r=.59) => new Float64Array([lo,hi,-r,-r,r,-r,r,r,-r,r]);

test('a buried solid extends the first ring with a limited slope at both depths and either winding',()=>{
  const walls = (lo,hi,r) => {
    const corners=[[-r,-r],[r,-r],[r,r],[-r,r]];
    const out=[...plate(0,0,lo,r,true),...plate(0,0,hi,r)];
    for(let i=0;i<4;i++){
      const [x,z]=corners[i],[u,v]=corners[(i+1)%4];
      out.push(x,lo,z,u,lo,v,u,hi,v, x,lo,z,u,hi,v,x,hi,z);
    }
    return out;
  };
  for(const padding of ['gradient','extend'])for(const axis of [[1,0],[1,1]]){
    const grid={columns:13,rows:13,padding,axis};
    const flush=patch(walls(0,.3,.59),grid);
    const constant=patch(walls(0,.3,.59),{...grid,padding:'extend'});
    for(const lo of [-.028,-.224]){
      const box=walls(lo,.3,.59),solid=prism(lo,.3);
      const reverse=new Float64Array([lo,.3,-.59,.59,.59,.59,.59,-.59,-.59,-.59]);
      const raw=patch(box,grid);
      assert.notDeepEqual(raw,flush);
      const lit=patch(box,{...grid,supports:[solid]});
      assert.deepEqual(patch(box,{...grid,supports:[reverse,solid]}),lit);
      assert.deepEqual(patch(walls(0,.3,.59),{...grid,supports:[solid]}),flush);
      for(const [i,v] of lit.pixels.entries()){
        assert(v>=flush.pixels[i] && v<=constant.pixels[i]);
        if(constant.pixels[i]===raw.pixels[i])assert.equal(v,raw.pixels[i]);
      }
      if(padding==='gradient' && !axis[1]){
        // The middle of the right face has a single axial donor.
        const a=raw.pixels[86],b=raw.pixels[87];
        assert(b>a);
        assert.equal(lit.pixels[85],Math.round(a-.5*(b-a)));
        assert.equal(flush.pixels[85],Math.max(0,2*a-b));
      }
      assert.deepEqual(patch(box,{...grid,supports:[]}),raw);
      assert.deepEqual(patch(box,{...grid,supports:[solid],padding:'none'}),patch(box,{...grid,padding:'none'}));
      assert.equal(flush.pixels[84],0);
    }
  }
});

test('prism guards preserve exposure, grooves, exact boundaries, voids, steps and overhangs',()=>{
  const grid={columns:9,rows:9};
  const covered=plate(0,0,.001,.55);
  const close=prism(-.224,.3);
  const value=(support,receivers)=>patch(covered,{...grid,supports:[support],
    ...(receivers && {receivers:new Float64Array(receivers)})}).pixels[41];
  assert(value(close)>0);
  assert.equal(value(prism(.01,.3)),0);
  assert.equal(value(prism(-.224,-.01)),0);
  assert.equal(value(prism(-.224,.3,4/9)),0);
  assert.equal(value(new Float64Array([-.224,.3,-.59,-.59,.59,-.59,.59,-.1,
    .4,-.1,.4,.1,.59,.1,.59,.59,-.59,.59])),0);
  assert.deepEqual(patch(plate(0,0,1,.6),{...grid,supports:[close]}),patch(plate(0,0,1,.6),grid));
  const grade=plate(0,0,0,2).map((a,i,p)=>i%3===1?.02*p[i-1]:a);
  const roof=plate(0,0,.001,.55).map((a,i,p)=>i%3===1?a+.02*p[i-1]:a);
  assert(patch(roof,{...grid,receivers:new Float64Array(grade),supports:[close]}).pixels[41]>0);
  assert.equal(value(close,[...plate(0,0,0,2),...plate(.9,0,.01,.16)]),0);
  const hole=[];
  for(let i=-4;i<=4;i++)for(let j=-4;j<=4;j++){
    if(i===2 && j===1)continue;
    hole.push(...plate(i*4/9,j*4/9,0,.05));
  }
  hole.push(...plate(-1.95,-1.95,0,.05),...plate(1.95,1.95,0,.05));
  assert.equal(value(close,hole),0);
});

test('reject invalid prism loops and bound work by projected area and edge count',()=>{
  for(const supports of [null,{},[[]],[new Float32Array(8)],[new Float64Array(6)],
      [new Float64Array(9)],[new Float64Array(260)],[prism(1,1)],[prism(-1,NaN)],
      [new Float64Array([0,1,0,0,1,1,1,0,0,1])],[prism(-1,1,0)],Array(4097).fill(prism(-1,1))]){
    assert.throws(()=>patch([],{supports}),RangeError);
  }
  assert.throws(()=>patch([],{columns:64,rows:64,samples:1,supports:Array(3000).fill(prism(-1,1,3))}),
    /Excessive support work/);
});

test('the first ring fills a hidden corner of a bilinear sample in all quadrants',()=>{
  for(const sx of [-1,1])for(const sz of [-1,1]){
    const slabs=[0,.001].flatMap(y=>[
      ...plate(sx*3.2,0,y,3,!y),...plate(0,sz*3.2,y,3,!y)]);
    // At 3/8 of a 4/9 m texel the query is still 1/30 m from either
    // slab. Even the most grazing test ray clears their 1 mm tops.
    const f=3/8;
    for(const padding of ['extend','gradient']){
      const {pixels}=patch(slabs,{columns:9,rows:9,padding});
      const at=(x,z)=>pixels[(4-sz*z)*9+4+sx*x];
      const sample=(1-f)*((1-f)*at(0,0)+f*at(1,0))+f*((1-f)*at(0,1)+f*at(1,1));
      assert.equal(sample,255);
      assert.equal(at(2,2),0);
    }
  }
});

test('a half-code from a single diagonal donor rounds like an axial average',()=>{
  const walls=[],supports=[];
  for(const [x,z] of [[3.2,0],[0,3.2]]){
    const r=3,lo=-.028,hi=.1;
    walls.push(...plate(x,z,lo,r,true),...plate(x,z,hi,r));
    const loop=[x-r,z-r,x+r,z-r,x+r,z+r,x-r,z+r];
    supports.push(new Float64Array([lo,hi,...loop]));
    for(let i=0;i<8;i+=2){
      const a=loop[i],b=loop[i+1],c=loop[(i+2)%8],d=loop[(i+3)%8];
      walls.push(a,lo,b,c,lo,d,c,hi,d, a,lo,b,c,hi,d,a,hi,b);
    }
  }
  const {pixels}=patch(walls,{columns:9,rows:9,supports});
  assert.deepEqual([pixels[40],pixels[48],pixels[32]],[232,253,222]);
});

test('corner padding excludes opposing openings, steps and disconnected islands',()=>{
  const floor=plate(0,0,0,2);
  const foot=(...centres)=>[0,.001].flatMap(y=>centres.flatMap(([x,z])=>plate(x,z,y,3,!y)));
  const wall=foot([2.8,-2.8],[-2.8,2.8]),corner=foot([2.8,0],[0,2.8]);
  const grade=a=>a.map((v,i)=>i%3===1?v+.02*a[i-1]:v);
  for(const padding of ['extend','gradient']){
    const read=(ground,slabs,size=9)=>patch(slabs,{
      receivers:new Float64Array(ground),columns:size,rows:size,padding,
    }).pixels;
    for(const terrace of [[],plate(-1.1,-1.1,1,.9)]){
      const p=read([...floor,...terrace],[...wall,...plate(3.2,3.2,.001,3)]);
      assert.equal(p[32],0);
      assert.equal(p[48],255);
      assert.equal(p[40],0);
    }
    const narrow=patch([...foot([-2.8,0]),...plate(1,0,0,.9,true),
      ...plate(1,0,.001,.9)],{columns:2,rows:3,padding}).pixels;
    assert.equal(narrow[1],255);
    assert.equal(narrow[5],255);
    assert.equal(narrow[2],0);
    const step=read([...floor,...plate(-1.15,-1.15,1,.85)],corner);
    assert.equal(step[48],255);
    assert.equal(step[40],0);
    const islands=read([...plate(-1,-1,0,1),...plate(1,1,0,1)],
      [...plate(-1,-1,.001,.9),...plate(-1,-1,0,.9,true)],4);
    assert.equal(islands[6],255);
    assert.equal(islands[9],0);
    assert.equal(read(grade(floor),grade(corner))[40],255);
    // Two consecutive steps can have a constant diagonal slope.
    const tread=plate(-1.15,-.8,.1,.85);
    const kerb=[...plate(0,2.8,.1,3,true),...plate(0,2.8,.101,3)];
    for(const upper of [[],plate(-1.3,-1,.2,.7)]){
      const p=read([...floor,...tread,...upper],[...corner,...kerb]);
      assert.equal(p[48],255);
      assert.equal(p[40],0);
    }
  }
});

test('a square court rotated 45 degrees retains the projected sky opening at all four walls',()=>{
  const size=32,height=6,edge=13.98/Math.SQRT2,radius=size/2/Math.SQRT2;
  const outer=radius+1;
  function wall(x0,x1,z0,z1){
    const face=(a,b,c,d)=>[...a,...b,...c,...c,...d,...a];
    const loop=y=>[[x0,y,z1],[x1,y,z1],[x1,y,z0],[x0,y,z0]];
    const base=loop(0),top=loop(height);
    return [...face(...top),...face(...base.toReversed()),...[0,1,2,3].flatMap(i=>{
      const j=(i+1)%4;
      return face(base[i],base[j],top[j],top[i]);
    })];
  }
  const walls=[...wall(edge,outer,-outer,outer),...wall(-outer,-edge,-outer,outer),
    ...wall(-outer,outer,edge,outer),...wall(-outer,outer,-outer,-edge)];
  const options={receivers:new Float64Array(plate(0,0,0,radius)),axis:[1,1],columns:size,rows:size};
  const {pixels,u,v}=patch(walls,options);
  const raw=patch(walls,{...options,padding:'none'}).pixels;
  // Test where the same 256 directions cross the horizontal opening
  // without projecting any faces. In grid space the opening is a diamond.
  function throughRoof(x,y){
    let open=0;
    for(let i=0;i<256;i++){
      const q=(i+.5)/256,r=height*Math.sqrt(q/(1-q)),angle=i*Math.PI*(3-Math.sqrt(5));
      const s=x+r*Math.cos(angle),t=y+r*Math.sin(angle);
      if(Math.abs(s)+Math.abs(t)<Math.SQRT2*edge)open++;
    }
    return Math.round(255*open/256);
  }
  for(const x of [-1,1])for(const y of [-1,1]){
    const at=q=>(15.5+y*q)*size+15.5+x*q;
    const near=throughRoof(x*6.5,y*6.5),far=throughRoof(x*5.5,y*5.5);
    assert.equal(raw[at(6.5)],near);
    assert.equal(raw[at(5.5)],far);
    assert(far>near && 2*near>far);
    assert.equal(raw[at(7.5)],0);
    assert.equal(pixels[at(7.5)],2*near-far);
  }
  // Projected solid angle of the unobstructed rectangle at roof height.
  const side=(a,b)=>{
    const d=Math.hypot(a,height);
    return a/d*Math.atan(b/d);
  };
  function visibility(x,z){
    let sum=0;
    for(const a of [edge-x,edge+x])for(const b of [edge-z,edge+z])sum+=side(a,b)+side(b,a);
    return sum/(2*Math.PI);
  }
  function sample(x,z){
    const coord=([a,b,c])=>(a*x+b*z+c)*size-.5;
    const s=coord(u),t=coord(v),i=Math.floor(s),j=Math.floor(t);
    const a=s-i,b=t-j;
    const row=k=>(1-a)*pixels[k*size+i]+a*pixels[k*size+i+1];
    return ((1-b)*row(j)+b*row(j+1))/255;
  }
  // An exposed centre measures directional integration alone. The wall
  // probe also exercises the bilinear footprint and its diagonal.
  for(const [offset,tolerance] of [[6.5,.02],[6.98,.04]]){
    const d=offset*Math.SQRT2;
    for(const [x,z] of [[d,0],[-d,0],[0,d],[0,-d]])
      assert(Math.abs(sample(x,z)-visibility(x,z))<tolerance);
  }
});

test('reject malformed scene data and over-budget grids', () => {
  for (const options of [{samples:0},{samples:257},{columns:4097},{columns:1024,rows:513},
      {axis:[0,0]},{padding:'invalid'},{receivers:new Float32Array(9)},
      {receivers:new Float64Array(plate(0,0,0,2,true))}])
    assert.throws(()=>patch([],options), RangeError);
  assert.throws(()=>patch([NaN,0,0,1,0,0,0,0,1]),RangeError);
  assert.throws(()=>patch([1]),RangeError);
});

function surfaces() {
  const original = new T.MeshStandardMaterial();
  const floor = new T.Mesh(new T.PlaneGeometry(8,4).rotateX(-Math.PI/2),original);
  const cover = new T.Mesh(new T.BoxGeometry(2,.5,2),original);
  cover.position.y = 1.25;
  return {original, floor, cover};
}

function compile(material) {
  const {vertexShader,fragmentShader} = T.ShaderLib.standard;
  const shader = {vertexShader,fragmentShader,uniforms:{}};
  material.onBeforeCompile(shader);
  return shader;
}

test('layer preserves existing shader hooks, the original material and both passes', () => {
  const {original,floor,cover}=surfaces();
  original.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace(
      '#include <lights_fragment_begin>',T.ShaderChunk.lights_fragment_begin+'\n// actor hook');
  };
  const layer=skyLayer([floor,cover],patch([]));
  let freed=0;
  original.addEventListener('dispose',()=>assert.fail('released borrowed material'));
  layer.apply();
  const variant=floor.material;
  assert.equal(variant,cover.material);
  assert.notEqual(variant,original);
  const shader=compile(variant);
  assert.match(shader.fragmentShader,/actor hook/);
  assert.match(shader.fragmentShader,/getHemisphereLightIrradiance\(.*\) \* osageSkyVisibility\(\)/);
  assert.equal(shader.uniforms.osageSkyMap.value.format,T.RedFormat);
  for(const item of [variant,shader.uniforms.osageSkyMap.value])
    item.addEventListener('dispose',()=>freed++);
  const strength=shader.uniforms.osageSkyStrength;
  for(let i=0;i<=6;i++){
    assert.equal(layer.advance(i*250,false),i===6);
    assert.equal(strength.value,i/6);
    assert.equal(layer.advance(i*250,false),false);
  }
  const replacement=cover.material=new T.MeshBasicMaterial();
  layer.restore();
  assert.equal(floor.material,original);
  assert.equal(cover.material,replacement);
  layer.apply();
  assert.equal(floor.material,variant);
  layer.dispose();
  layer.dispose();
  layer.apply();
  assert.equal(freed,2);
  assert.equal(floor.material,original);
  assert.equal(cover.material,replacement);
});

test('static world-space snapshots respect transformed indices, cancellation and late replies',async t=>{
  const {original,floor,cover}=surfaces();
  const parent=new T.Group();
  parent.add(floor,cover);
  parent.position.set(200,6,-41);
  parent.scale.x=-1;
  let worker,stops=0;
  const prior=Object.getOwnPropertyDescriptor(globalThis,'Worker');
  t.after(()=>{
    if(prior)Object.defineProperty(globalThis,'Worker',prior);
    else delete globalThis.Worker;
  });
  globalThis.Worker=class {
    constructor(){worker=this}
    postMessage(data,transfer){this.input=structuredClone(data,{transfer})}
    terminate(){stops++}
  };
  const input={receivers:[floor],blockers:[cover],columns:11,rows:7,samples:32};
  const cancel=new AbortController();
  const pending=prepareSky(input,cancel.signal);
  assert(!Object.hasOwn(worker.input,'supports'));
  const field=skyVisibility(worker.input);
  assert(field.pixels[38]<field.pixels[0]);
  assert.equal(floor.geometry.index.count,6);
  cancel.abort();
  worker.onmessage({data:field});
  assert.equal(await pending,null);
  assert.equal(floor.material,original);
  const active=new AbortController();
  const failure=prepareSky(input,active.signal);
  worker.onerror();
  assert.equal(await failure,null);
  const buffer=new Float64Array(128),loop=buffer.subarray(12,22);
  loop.set(prism(5.8,6.1));
  const good=prepareSky({...input,supports:[loop]},active.signal);
  assert.equal(buffer.byteLength,1024);
  assert.deepEqual(worker.input.supports,[loop]);
  assert.equal(worker.input.supports[0].buffer.byteLength,loop.byteLength);
  loop[0]=-9;
  assert.equal(worker.input.supports[0][0],5.8);
  assert.deepEqual(skyVisibility(worker.input),field);
  worker.onmessage({data:field});
  const ready=await good;
  ready.apply();
  assert(ready.advance(0,true));
  assert.equal(compile(floor.material).uniforms.osageSkyStrength.value,1);
  active.abort();
  assert.equal(floor.material,original);
  assert.equal(stops,3);
  assert.equal(await prepareSky(input,active.signal),null);
});

test('overlapping opaque receivers retain their relative source order', () => {
  const {floor,cover}=surfaces();
  floor.material=new T.MeshStandardMaterial();
  assert(cover.material.id<floor.material.id);
  const layer=skyLayer([floor,cover],patch([]));
  layer.apply();
  assert(cover.material.id<floor.material.id);
  layer.restore();
  layer.apply();
  assert(cover.material.id<floor.material.id);
  layer.dispose();
});

test('bilinear samples under cover do not pick up sky from an adjacent void', () => {
  const canopy = plate(0,0,1,200);
  const strips = {columns: 9, rows: 3,
    receivers: new Float64Array([...plate(-3,0,0,1.5), ...plate(3,0,0,1.5)])};
  // The left edge of the gap is halfway between samples 11 and 12.
  const edge = pixels => (pixels[11] + pixels[12]) / 510;
  assert.equal(edge(patch(canopy, {...strips, padding:'none'}).pixels), .5);
  for (const padding of ['extend','gradient']) {
    const {pixels} = patch(canopy, {...strips, padding});
    assert.equal(edge(pixels), 0);
    assert.deepEqual([...pixels.slice(9,18)], [0,0,0,0,255,0,0,0,0]);
  }
  // Opposite corners of the first ring have only a diagonal neighbour.
  const {pixels} = patch(canopy, {columns:6, rows:6,
    receivers: new Float64Array([...plate(-2,-2,0,1), ...plate(2,2,0,1)])});
  assert.equal(pixels[15], 0);
  assert.equal(pixels[20], 0);
  assert.equal(pixels.filter(v => v === 0).length, 18);
  assert.equal(pixels.filter(v => v === 255).length, 18);
});

test('a contact inside a support cannot seed the neighbouring empty strip', () => {
  const receivers = new Float64Array([...plate(-3,0,0,1.5), ...plate(3,0,0,1.5)]);
  const foot = [...plate(-2.5,.5,.001,.9), ...plate(-2.5,.5,0,.9,true)];
  for (const padding of ['gradient','extend']) {
    const grid = {receivers, columns:9, rows:3, padding};
    const open = patch(foot,grid).pixels;
    // The base hides sample 2. Its value would darken both neighbouring
    // voids if the edge extension treated it as a valid receiver.
    assert.equal(open[2], 0);
    assert.equal(open[3], 255);
    assert.equal(open[12], 255);
    const covered = patch([...foot, ...plate(0,0,1,200)],grid).pixels;
    assert.equal(covered[12], 0);
    assert.equal(covered[3], 255); // No exposed neighbour in this footprint.
  }
});
