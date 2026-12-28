// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import RAPIER from '@dimforge/rapier3d-compat';
import {Triangle,Vector3} from 'three';
import {certify,triangleIndex,endpointBlocker,supportFace} from './city-clearance.mjs';
import {createWalker,walkCapsule,pairedPassyStrips,passyKerbEdges} from './walker.js';
import {stepTime,strideAmount} from './prediction.js';

const {radius,halfSegment,foot,skin} = walkCapsule;
const rotation = {x:0,y:0,z:0,w:1};
const stride = strideAmount({forward:1,right:0,run:false});
const centre = ([,x,y,z]) => ({x,y:y+foot+skin,z});

function sweep(world,names,shape,path) {
  let prev = centre(path[0]);
  const overlap = world.intersectionWithShape(prev,rotation,shape);
  if (overlap) return {station:0,hit:names.get(overlap.handle),initial:true};
  for (let i=1;i<path.length;++i) {
    const next = centre(path[i]);
    const v = {x:next.x-prev.x,y:next.y-prev.y,z:next.z-prev.z};
    if (v.x || v.y || v.z) {
      const hit = world.castShape(prev,rotation,v,shape,1,true);
      if (hit) {
        const station = path[i-1][0]+hit.toi*(path[i][0]-path[i-1][0]);
        return {station,hit:names.get(hit.collider.handle),normal:[hit.normal1.x,hit.normal1.y,hit.normal1.z]};
      }
    }
    prev = next;
  }
  return null;
}

// A yaw-aligned rounded box encloses the swept capsule over each chord.
// Refine only ambiguous covers. A remaining overlap is inconclusive.
export function coverSweep(world,names,path,budget=16384) {
  if (!path.length || !Number.isSafeInteger(budget) || budget < 1 ||
      path.some(p => p.length !== 4 || !p.every(Number.isFinite)))
    throw Error('invalid sweep cover');
  let queries = 0, leaves = 0, padding = 0;
  function check(a,b,depth) {
    if (queries >= budget) return {reason:'budget',start:a[0],end:b[0]};
    const dx=b[1]-a[1], dy=b[2]-a[2], dz=b[3]-a[3];
    const half = Math.hypot(dx,dz)/2;
    const angle = -Math.atan2(dz,dx)/2;
    const q = {x:0,y:Math.sin(angle),z:0,w:Math.cos(angle)};
    const mid = a.map((v,i) => (v+b[i])/2);
    const p = centre(mid);
    // Allow for Float32 translation, rotation and extent conversion.
    const pad = 8*2**-23*Math.max(1,Math.abs(p.x),Math.abs(p.y),Math.abs(p.z),half,Math.abs(dy));
    padding = Math.max(padding,pad);
    const box = new RAPIER.RoundCuboid(half+pad,halfSegment+Math.abs(dy)/2+pad,pad,radius);
    ++queries;
    const hit = world.intersectionWithShape(p,q,box);
    if (!hit) {
      ++leaves;
      return null;
    }
    if (depth >= 20 || Math.hypot(dx,dy,dz) <= .001)
      return {reason:'overlap',start:a[0],end:b[0],hit:names.get(hit.handle)};
    return check(a,mid,depth+1) ?? check(mid,b,depth+1);
  }
  let failure = null;
  for (let i=0;i<path.length && !failure;++i)
    failure = check(path[Math.max(0,i-1)],path[i],0);
  return {clear:!failure,queries,leaves,padding,failure};
}

// Offset the lower hemisphere along the local grade normal, holding XZ fixed.
// Use both incident grades even when a seam duplicates a station.
export function gradeOffset(path) {
  const lifts = new Map();
  let maximum = 0;
  for (let i=1;i<path.length;++i) {
    const a=path[i-1], b=path[i], run=b[0]-a[0], rise=b[2]-a[2];
    if (!run && Math.abs(rise) < 1e-8) continue;
    if (!(run > 0)) return null;
    const lift = (radius+skin)*(Math.hypot(1,rise/run)-1);
    if (!(lift+skin <= .09)) return null;
    maximum = Math.max(maximum,lift);
    for (const [station] of [a,b]) lifts.set(station,Math.max(lift,lifts.get(station) ?? 0));
  }
  if (!maximum) return null;
  return {maximum,path:path.map(([s,x,y,z]) => [s,x,y+(lifts.get(s) ?? 0),z])};
}

function shortSegments(path) {
  const result = [path[0]];
  for (let i=1;i<path.length;++i) {
    const a=path[i-1], b=path[i];
    const count = Math.ceil(Math.hypot(b[1]-a[1],b[2]-a[2],b[3]-a[3])/(2*radius));
    for (let j=1;j<count;++j) result.push(a.map((x,k) => x+(b[k]-x)*j/count));
    result.push(b);
  }
  return result;
}

// Diagnostic copy only. Never change the contact mesh used by the walker.
export function refineDeck(shape) {
  const positions = Array.from(new Float32Array(shape.positions)), indices = [];
  const midpoint = new Map();
  function split(a,b,c) {
    const length = (i,j) => Math.hypot(...[0,1,2].map(k => positions[3*i+k]-positions[3*j+k]));
    const ab = length(a,b), bc = length(b,c), ca = length(c,a);
    const longest = Math.max(ab,bc,ca);
    if (longest <= 16) {
      indices.push(a,b,c);
      return;
    }
    if (longest === bc) [a,b,c] = [b,c,a];
    else if (longest === ca) [a,b,c] = [c,a,b];
    const key = [Math.min(a,b),Math.max(a,b)].join();
    if (!midpoint.has(key)) {
      midpoint.set(key,positions.length/3);
      for (let k=0;k<3;++k) positions.push((positions[3*a+k]+positions[3*b+k])/2);
    }
    const m = midpoint.get(key);
    split(a,m,c);
    split(m,b,c);
  }
  for (let i=0;i<shape.indices.length;i+=3) split(...shape.indices.slice(i,i+3));
  return {positions,indices};
}

function refinedCast(shapes,name,shape,path) {
  const world = new RAPIER.World({x:0,y:0,z:0}), names = new Map();
  let before = 0, after = 0;
  try {
    for (const s of shapes) {
      const t = s.name === name ? refineDeck(s) : s;
      if (s !== t) {
        before += s.indices.length/3;
        after += t.indices.length/3;
      }
      const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(t.positions),new Uint32Array(t.indices));
      names.set(world.createCollider(desc).handle,s.name);
    }
    world.updateSceneQueries();
    return {before,after,collision:sweep(world,names,shape,path)};
  } finally {
    world.free();
  }
}

function replay(walker,route,reverse,floors,lookahead=0) {
  const {path,bends} = route;
  const start = centre(reverse ? path.at(-1) : path[0]);
  walker.reset({...start,y:start.y-foot});
  let p = walker.move(0,0), ticks = 0, vertical = 0;
  const trace = route.trace ? [[p.x,p.y,p.z]] : undefined;
  let lateral = Math.hypot(p.x-start.x,p.z-start.z);
  let station = reverse ? path.at(-1)[0] : 0;
  const supports = [];
  function check() {
    if (p.support !== supports.at(-1)) supports.push(p.support);
    if (!floors.has(p.support) || !Number.isFinite(p.clearance) || Math.abs(p.clearance) > .09)
      return 'support';
    let lo = 0, hi = path.length-1;
    while (lo+1 < hi) {
      const mid = (lo+hi)>>1;
      if (path[mid][0] <= station) lo = mid;
      else hi = mid;
    }
    const a=path[lo], b=path[hi];
    const t = b[0]===a[0] ? 0 : (station-a[0])/(b[0]-a[0]);
    vertical = Math.max(vertical,Math.abs(p.y-(a[2]+t*(b[2]-a[2]))));
    if (vertical > .09) return 'grade';
    if (lateral > .025) return 'lateral';
    return null;
  }
  let failure = check();
  const waypoints = reverse ? bends.slice().reverse() : bends;
  for (let i=1; !failure && i<waypoints.length; ++i) {
    const [s0,x0,z0] = waypoints[i-1], [s1,x1,z1] = waypoints[i];
    const dx=x1-x0,dz=z1-z0, length2=dx*dx+dz*dz;
    if (!length2) continue;
    const limit = ticks + Math.ceil(Math.sqrt(length2)/stride) + 120;
    for (;;) {
      const distance = Math.hypot(x1-p.x,z1-p.z);
      if (distance <= .025) break;
      if (ticks >= limit) {failure='stalled';break;}
      let u=x1-p.x, v=z1-p.z;
      if (lookahead) {
        const along = Math.max(0, ((p.x-x0)*dx+(p.z-z0)*dz)/length2);
        const aim = Math.min(1, along+lookahead/Math.sqrt(length2));
        u = x0+aim*dx-p.x;
        v = z0+aim*dz-p.z;
      }
      const scale = Math.min(1,stride/Math.hypot(u,v));
      p = walker.move(u*scale,v*scale);
      trace?.push([p.x,p.y,p.z]);
      ++ticks;
      const t = Math.max(0,Math.min(1,((p.x-x0)*dx+(p.z-z0)*dz)/length2));
      station = s0+t*(s1-s0);
      lateral = Math.max(lateral, Math.hypot(p.x-x0-dx*t,p.z-z0-dz*t));
      failure = check();
      if (failure) break;
    }
  }
  return {failure,station,ticks,lateral,vertical,supports,trace,
    stop:[p.x,p.y,p.z],clearance:p.clearance};
}

// Keep the full chord and controller outcomes intact. A shorter replay is
// a separate stopping point on a single known plane, never an arrival.
function approach(route,triangles,world,names,attempt) {
  const blocked = endpointBlocker(triangles,route.path.at(-1),walkCapsule,.025,.09);
  const result = {blocked,attempts:0,stop:null};
  if (!blocked) return result;
  const [,x,y,z] = route.path.at(-1);
  const capsule = new RAPIER.Capsule(halfSegment,radius);
  let probes = 0, overlaps = 0;
  for (const dy of [-blocked.vertical,0,blocked.vertical]) {
    for (const [dx,dz] of [[0,0],[1,0],[-1,0],[0,1],[0,-1]]) {
      const centre = {x:x+dx*blocked.horizontal,y:y+foot+dy,z:z+dz*blocked.horizontal};
      const hit = world.intersectionWithShape(centre,rotation,capsule,
        undefined,undefined,undefined,undefined,c => names.get(c.handle) === blocked.name);
      ++probes;
      if (hit) ++overlaps;
    }
  }
  result.rapier = {probes,overlaps};
  if (probes !== overlaps || !route.plane || route.path.length !== 2 || route.bends.length !== 2)
    return result;
  const [name,face] = route.plane;
  const floor = supportFace(triangles,name,face);
  if (!floor) throw Error('missing connector support face');
  const normal = new Triangle(...floor.points).getNormal(new Vector3());
  if (!(normal.y > 0)) return result;
  const lift = (radius+skin)*(1/normal.y-1);
  if (lift+skin > .09) return result;
  result.lift = lift;
  const [a,b] = route.path;
  const raised = p => [p[0],p[1],p[2]+lift,p[3]];
  const check = end => {
    const path = [raised(a),raised(end)];
    return {separation:certify(triangles,path,walkCapsule),cover:coverSweep(world,names,path)};
  };
  result.full = check(b);
  for (let i=1;i<=16;++i) {
    const remaining = i*radius/4;
    if (b[0]-remaining <= .025) break;
    ++result.attempts;
    const end = a.map((v,k) => v+(b[k]-v)*(1-remaining/b[0]));
    const test = check(end);
    if (!test.separation.clear || !test.cover.clear) continue;
    const path = [a,end], bends = path.map(([s,x,,z]) => [s,x,z]);
    const short = {path,bends};
    const forward = attempt(false,short), reverse = attempt(true,short);
    if ([forward,reverse].some(run => (run.tracking ?? run).failure)) continue;
    const [sx,,sz] = (forward.tracking ?? forward).stop;
    result.stop = {remaining,actualGap:Math.hypot(sx-x,sz-z),end,forward,reverse,...test};
    break;
  }
  return result;
}

// A single lift keeps the candidate continuous across every bend and grade.
// Test the raised path against the complete scene, including low ceilings.
export function planeSweep(route,triangles,world,names) {
  let lift = 0;
  if (!route.supportPlanes.length) throw Error('missing support planes');
  for (const [name,face] of route.supportPlanes) {
    const tri = supportFace(triangles,name,face);
    if (!tri) throw Error('unknown support plane');
    const normal = new Triangle(...tri.points).getNormal(new Vector3());
    if (!(normal.y > 0)) throw Error('invalid support orientation');
    lift = Math.max(lift,(radius+skin)*(1/normal.y-1));
  }
  if (lift+skin > .09) return {lift,clear:false,reason:'grade'};
  const path = route.path.map(([s,x,y,z]) => [s,x,y+lift,z]);
  const separation = certify(triangles,path,walkCapsule);
  const cover = coverSweep(world,names,path);
  return {lift,separation,cover,clear:separation.clear && cover.clear};
}

export async function inspect(mesh,paths,floorNames,visitRoute,stepped=Boolean(visitRoute)) {
  const floors = new Set(floorNames);
  const walker = await createWalker(visitRoute ?? {scene_sha256:mesh.scene_sha256,route:[{xz:[0,0]}]},mesh);
  const world = new RAPIER.World({x:0,y:0,z:0}), names = new Map();
  const shape = new RAPIER.Capsule(halfSegment,radius);
  const results = {}, summary = {};
  try {
    for (const s of mesh.shapes) {
      const desc = RAPIER.ColliderDesc.trimesh(new Float32Array(s.positions),new Uint32Array(s.indices));
      names.set(world.createCollider(desc).handle,s.name);
    }
    world.updateSceneQueries();
    const triangles = triangleIndex(mesh.shapes);
    for (const [id,route] of Object.entries(paths)) {
      const collision = sweep(world,names,shape,route.path);
      const adjusted = collision && floors.has(collision.hit) && gradeOffset(route.path);
      const offset = adjusted ? {lift:adjusted.maximum,segments:adjusted.path.length-1,
        collision:sweep(world,names,shape,adjusted.path)} : null;
      const baseline = {cover:coverSweep(world,names,route.path),
        separation:certify(triangles,route.path,walkCapsule)};
      if (offset) {
        offset.cover = coverSweep(world,names,adjusted.path);
        offset.original = baseline.separation;
        offset.adjusted = certify(triangles,adjusted.path,walkCapsule);
        if (offset.adjusted.clear && offset.collision) {
          const short = shortSegments(adjusted.path);
          offset.short = {segments:short.length-1,collision:sweep(world,names,shape,short)};
        }
        if (offset.adjusted.clear && offset.collision?.hit === 'collider/road')
          offset.refined = refinedCast(mesh.shapes,offset.collision.hit,shape,adjusted.path);
      }
      const attempt = (backwards,candidate=route) => {
        const direct = replay(walker,candidate,backwards,floors);
        if (direct.failure === 'lateral' || direct.failure === 'stalled')
          direct.tracking = replay(walker,candidate,backwards,floors,2*radius);
        return direct;
      };
      const forward = attempt(false);
      const reverse = attempt(true);
      const group = stepped ? (route.strict ? 'stepped' : 'steppedSensitivity') :
        (route.strict ? 'strict' : 'sensitivityOnly');
      const totals = summary[group] ??= {tested:0,clear:0,bidirectional:0,both:0,
        retries:0,recovered:0,extraTicks:0,combined:0,staticReplay:0,
        precisionAttempts:0,precisionTicks:0,precisionReplay:0};
      for (const run of [forward,reverse]) {
        if (!run.tracking) continue;
        ++totals.retries;
        if (!run.tracking.failure) ++totals.recovered;
        totals.extraTicks += run.tracking.ticks;
      }
      const completed = [forward,reverse].every(s => !(s.tracking ?? s).failure);
      if (!collision && completed) ++totals.combined;
      const witness = baseline.cover.clear && baseline.separation.clear ? 'original' :
        offset?.cover.clear && offset.adjusted.clear ? 'gradeOffset' : null;
      if (witness && completed) ++totals.staticReplay;
      if (witness && !route.connector && !route.supportPlanes) {
        for (const [run,backwards] of [[forward,false],[reverse,true]]) {
          if (['lateral','stalled'].includes(run.tracking?.failure)) {
            run.precision = replay(walker,route,backwards,floors,stride);
            ++totals.precisionAttempts;
            totals.precisionTicks += run.precision.ticks;
          }
        }
      }
      if (witness && [forward,reverse].every(s => !(s.precision ?? s.tracking ?? s).failure))
        ++totals.precisionReplay;
      ++totals.tested;
      if (!collision) ++totals.clear;
      if (!forward.failure && !reverse.failure) {
        ++totals.bidirectional;
        if (!collision) ++totals.both;
      }
      results[id] = {group,collision,baseline,offset,witness,forward,reverse};
      if (route.supportPlanes) {
        const planes = planeSweep(route,triangles,world,names);
        results[id].through = {planes,completed,passed:completed && (Boolean(witness) || planes.clear)};
      }
      if (route.connector) results[id].approach = approach(route,triangles,world,names,attempt);
    }
    return {results,summary,stepTime,stride,capsule:walkCapsule,rapier:walker.version};
  } finally {
    world.free();
  }
}

async function main(path,grid) {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  const request = JSON.parse(raw);
  const hash = data => createHash('sha256').update(data).digest('hex');
  const bytes = await readFile(path);
  if (hash(bytes) !== request.visit || basename(path) !== request.visit+'.json')
    throw Error('visit digest mismatch');
  const {files} = JSON.parse(bytes);
  if (files.contact.sha256 !== request.contact || files.contact.path !== 'objects/'+request.contact+'.json')
    throw Error('unexpected contact object');
  const data = await readFile(join(dirname(dirname(path)),files.contact.path));
  if (data.length !== files.contact.bytes || hash(data) !== request.contact)
    throw Error('contact digest mismatch');
  const mesh = JSON.parse(data);
  if (mesh.scene_sha256 !== files.visual.sha256) throw Error('scene mismatch');
  let route;
  if(request.kerbs || grid){
    async function read(entry){
      if(!/^[a-f0-9]{64}$/.test(entry.sha256) || entry.path!=='objects/'+entry.sha256+'.json')
        throw Error('unexpected kerb object');
      const raw=await readFile(join(dirname(dirname(path)),entry.path));
      if(raw.length!==entry.bytes || hash(raw)!==entry.sha256)throw Error('kerb digest mismatch');
      return JSON.parse(raw);
    }
    route=await read(files.route);
    if(route.passy_kerbs!=='tapered-v1')throw Error('expected tapered Passy route');
    const header=await read(files.walkHeader);
    const batch=mesh.shapes.find(s=>s.name==='collider/passy-kerbs');
    const keys=items=>items.map(({start,end,base,top,width})=>JSON.stringify([start,end,base,top,width])).sort().join('|');
    if(!batch || keys(header.raised_strips)!==keys(pairedPassyStrips(batch)) ||
       keys(header.kerb_edges)!==keys(passyKerbEdges(batch)))throw Error('kerb geometry mismatch');
  }
  const report=await inspect(mesh,request.paths,request.floors,route,Boolean(request.kerbs));
  if(grid){
    if(!route)throw Error('expected a tapered visit');
    const {follow,guide,corrections,gridPaths}=await import('./street-prediction.mjs');
    const {spawnSync}=await import('node:child_process');
    const entryPath=async(role,suffix)=>{
      const entry=files[role];
      if(!/^[a-f0-9]{64}$/.test(entry.sha256) || entry.path!=='objects/'+entry.sha256+suffix)
        throw Error('unexpected grid object');
      const file=join(dirname(dirname(path)),entry.path);
      const data=await readFile(file);
      if(data.length!==entry.bytes || hash(data)!==entry.sha256)throw Error('grid digest mismatch');
      return file;
    };
    const args=[await entryPath('walkHeader','.json'),await entryPath('walkHeights','.bin')];
    const walker=await createWalker(route,mesh);
    if(request.guided){
      if(request.guided!=='drift-f32-v1')throw Error('unknown street guidance');
      report.guided=request.guided;
      report.guidance={};
    }
    report.grid=[];
    for(const [id,{path:profile,bends}] of Object.entries(request.paths)){
      const line=bends.map(([,x,z],i)=>[x,i===0?profile[0][2]:profile.at(-1)[2],z]);
      const cases=[];
      for(const forward of [true,false])for(const run of [false,true])
        follow(cases,id,'street',line,forward,run,true);
      if(request.guided)report.guidance[id]=guide(cases);
      const samples=gridPaths(cases.map(c=>c.session),batch=>{
        const trace=spawnSync(grid,args,{input:JSON.stringify(batch),encoding:'utf8',maxBuffer:32*1024*1024});
        if(trace.status!==0)throw trace.error ?? Error(trace.stderr || 'grid trace failed');
        return JSON.parse(trace.stdout);
      });
      if(request.captureGrid){
        if(id!=='chain')throw Error('expected a selected grid chain');
        report.sessions=cases.map(({forward,run,session},i)=>({
          forward,run,points:[session.feet,...samples[i]],
        }));
      }
      for(const [i,c] of cases.entries())for(const lag of [0,4])
        report.grid.push(...corrections([c],walker,[samples[i]],lag));
    }
  }
  console.log(JSON.stringify(report));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv[2],process.argv[3]);
