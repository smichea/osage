// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// check-door-crossing-return.py supplies the alternative feet on stdin.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WalkChordView} from './walk-chord-view.js';
import {createWalker} from './walker.js';

const [manifestFile,wasmFile,traceFile]=process.argv.slice(2);
const digest=b=>createHash('sha256').update(b).digest('hex');
async function verified(file,hash) {
  const bytes=await readFile(file);
  assert.equal(digest(bytes),hash,'changed '+file);
  return bytes;
}
let input='';
for await(const chunk of process.stdin)input+=chunk;
const payload=JSON.parse(input);
const manifest=JSON.parse(await verified(manifestFile,payload.manifest));
const trace=JSON.parse(await verified(traceFile,payload.trace));
async function asset(key) {
  const entry=manifest.files[key];
  return JSON.parse(await verified(join(dirname(dirname(manifestFile)),entry.path),entry.sha256));
}
const [route,mesh,spec,acoustics]=await Promise.all(['route','contact','door','doorAcoustics'].map(asset));
const rapier=dirname(fileURLToPath(import.meta.resolve('@dimforge/rapier3d-compat')));
await verified(join(rapier,'rapier.es.js'),payload.assets['/rapier/rapier.es.js']);
for(const name of ['walker.js','door-motion.js'])
  await verified(new URL(name,import.meta.url),payload.assets['/route/'+name]);
const wasm=await verified(wasmFile,payload.assets['/route/bollard-motion.wasm']);
const module=await WebAssembly.compile(wasm);
const walker=await createWalker(route,mesh,{module,spec});
const initial=walker.position;
const [opened,closed]=trace.states.slice(3,5);
const {paths,scores}=payload;
const point=([x,y,z])=>({x,y,z});
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const panel=open=>acoustics.panel_corners_m[open?'open':'closed'];
const first=trace.walkFrames.findIndex(row=>row[1]>=opened.atUnixMs);
if(payload.transition) {
  const {draws,first_open_draw}=payload.transition;
  assert.equal(first,first_open_draw);
  assert(draws[0].index>0,'missing previous panel foot');
  let previous=point(trace.walkDisplays[draws[0].index-1].foot),revision;
  const replay=[];
  for(const row of draws){
    const {index}=row;
    assert.equal(row.revision,index<first?2:3);
    if(revision!==row.revision){
      revision=row.revision;
      assert(walker.doorPanel.observe({id:spec.id,open:revision===3,revision:BigInt(revision),
        ownerEpoch:BigInt(opened.ownerEpoch)}));
    }
    const display=trace.walkDisplays[index];
    const target=point(scores.live_release && revision===3 ? scores.paths[scores.live_release.projection?'project_3':'cross_25'][index]
      :payload.transition.live_panel?display.panelTarget:display.foot);
    const safe=revision===2 && distance(previous,target)<=1
      ?walker.sweepPanel(previous,target):target;
    if(payload.transition.live_panel)
      assert(distance(safe,point(display.foot))<1e-6,'panel view mismatch at '+index);
    replay.push({index,foot:[safe.x,safe.y,safe.z],adjustment_m:distance(target,safe)});
    previous=safe;
  }
  assert.deepEqual(walker.position,initial,'panel replay moved the walker');
  console.log(JSON.stringify(replay));
} else await checkPaths();

async function checkPaths(){
const release=(scores.live??scores.control??scores.paced_entry).release_draw;
assert(first>0 && first<release && opened.open && !closed.open);
const chord=['chord','expiring','combined'].includes(scores.live?.mode);
const ceilings={catch_15:.15,catch_20:.2,catch_admitted:.15,catch_repeat:.15,catch_gap:.15,catch_either:.15};
const tails=[...Object.keys(ceilings),'empty','empty_expiring','empty_received'];
const guards=scores.panel_release;
const expected=guards?['recorded','release_8','release_10','release_12','release_15','cross_15','cross_25',
  'confirmed_15','confirmed_20','speculative_15']
  :['bounded',...tails,'recorded'];
if(!chord && !guards)expected.push('confirmed','covered','early');
if(guards){
  if(guards.project_0 || guards.project_3 || guards.project_6)expected.push('project_0','project_3','project_6');
  assert(trace.walkDisplays.every(d=>d.panelTarget && !d.paced && !d.ordinary));
}else if(scores.live){
  expected.push('ordinary');
  assert.deepEqual(paths.ordinary,trace.walkDisplays.map(d=>d.ordinary));
  assert(Number.isInteger(scores.live.catchup_draw) && scores.live.catchup_draw>=release);
}else if(scores.control){
  assert(trace.walkDisplays.every(d=>!d.paced && !d.ordinary),'expected ordinary control');
}else expected.push('paced_2','paced_4','paced_entry','window');
assert.deepEqual(Object.keys(paths).sort(),expected.sort());
assert.deepEqual(paths.recorded,trace.walkDisplays.map(d=>d.foot));
const result={rapier:walker.version,first,release,paths:{}};

// The same centre-line chord must be blocked by the closed leaf and pass
// through the open doorway. Drop vertically through the floor as a mesh control.
const [hinge,tip]=panel(false), dx=tip[0]-hinge[0],dz=tip[2]-hinge[2];
const len=Math.hypot(dx,dz);
const probe=k=>({x:hinge[0]+dx/2-k*dz/len,y:paths.recorded[first][1],z:hinge[2]+dz/2+k*dx/len});
const a=probe(-.6),b=probe(.6);
function observe(open,revision){
  assert(walker.doorPanel.observe({id:spec.id,open,revision:BigInt(revision),ownerEpoch:BigInt(opened.ownerEpoch)}));
}
observe(false,2);
assert(distance(walker.sweepPanel(a,b),b)>.3,'closed panel missed control');
// Exercise the page implementation even on archived simple-cap visits.
// Replay the frozen forward input through release at the upper clock bound.
const view=new WalkChordView(panel(false),'expiring');
const combined=new WalkChordView(panel(false),'combined');
const predictor={walker,draining:true},grant=Symbol();
const step=trace.steps.findLast(r=>!r.open && r.revision==='2');
if(chord)for(const camera of [view,combined])
  camera.draw(predictor,point(paths.ordinary[first-1]),step,grant);
observe(true,3);
if(chord) {
  const offset=scores.live.clock_upper_ms,holds=[],combinedHolds=[],boosted=[];
  const acks=trace.acks.filter(r=>r.accepted && r.open && r.revision===opened.revision);
  let j=0;
  for(let i=first;i<=release;i++) {
    while(j<acks.length && acks[j].drawOrder.ordinal<=trace.walkDisplays[i].ordinal) {
      const row=acks[j++];
      const applied=BigInt(row.seq);
      predictor.applied=applied;
      predictor.draining=applied<BigInt(step.seq);
      predictor.pending=Array(Math.max(0,Number(step.seq)-Number(applied)));
      predictor.lastPose={...point(row.feet),applied,
        admittedThrough:row.admittedThrough==null?undefined:BigInt(row.admittedThrough)};
      view.accept(predictor,predictor.lastPose,BigInt(row.packet.preparedUs),row.doneUnixMs+offset,grant);
      combined.accept(predictor,predictor.lastPose,BigInt(row.packet.preparedUs),row.doneUnixMs,grant);
    }
    const foot=view.draw(predictor,point(paths.ordinary[i]),step,grant,trace.walkFrames[i][1]+offset);
    if(view.last.held)holds.push(i);
    const previous=combined.last.foot;
    const at=trace.walkDisplays[i].expiry?.at??trace.walkFrames[i][1];
    const actual=combined.draw(predictor,point(paths.ordinary[i]),step,grant,at);
    if(combined.last.held)combinedHolds.push(i);
    if(Math.hypot(actual.x-previous.x,actual.z-previous.z)>.1)boosted.push(i);
    assert(distance(actual,point(paths.catch_either[i]))<1e-6,'page combined replay mismatch at '+i);
    assert(distance(foot,point(paths.empty_expiring[i]))<1e-6,'page expiry replay mismatch at '+i);
  }
  assert.deepEqual(holds,scores.empty_expiring.holds);
  result.expiry_replay={through:release,holds};
  assert.deepEqual(combinedHolds,scores.catch_either.holds);
  assert.deepEqual(boosted,scores.catch_either.boosted.filter(i=>i<=release));
  result.combined_replay={through:release,holds:combinedHolds,boosted};
}
assert.equal(distance(walker.sweepDisplay(a,b),b),0,'open doorway blocked control');
const floor={...a,y:a.y-.5};
assert(distance(walker.sweepDisplay(a,floor),floor)>.1,'missing support mesh');

// The live sweep skips tiny displacements and permits escape from an
// overlap. Check the display capsule independently, including held feet.
const {default:RAPIER}=await import('@dimforge/rapier3d-compat');
const world=new RAPIER.World({x:0,y:0,z:0});
for(const shape of mesh.shapes) {
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(shape.positions),
    new Uint32Array(shape.indices)));
}
const [origin,edge]=panel(true);
const yaw=Math.atan2(origin[2]-edge[2],edge[0]-origin[0]);
const [width,height,thickness]=spec.size;
assert(Math.abs(Math.hypot(edge[0]-origin[0],edge[2]-origin[2])-width)<.0001);
const centre={x:(origin[0]+edge[0])/2,y:origin[1]+height/2,z:(origin[2]+edge[2])/2};
world.createCollider(RAPIER.ColliderDesc.cuboid(width/2,height/2,thickness/2)
  .setTranslation(centre.x,centre.y,centre.z).setRotation({x:0,y:Math.sin(yaw/2),z:0,w:Math.cos(yaw/2)}));
world.updateSceneQueries();
const capsule=new RAPIER.Capsule(.57-.013,.303), upright={x:0,y:0,z:0,w:1};
const body=p=>({...p,y:p.y+walker.foot});
const overlaps=p=>Boolean(world.intersectionWithShape(body(p),upright,capsule));
assert(overlaps({...centre,y:centre.y-walker.foot}),'missed stationary leaf overlap');
assert(overlaps(floor),'missed stationary mesh overlap');
result.capsule={radius_m:.303,half_segment_m:.557,centre_height_m:walker.foot};

const accepted=trace.acks.filter(row=>row.accepted);
// Reconstruct each decision from the ACK available at this draw. Check
// skipped extensions too, since an unnecessary hold can hide a missed trigger.
function checkCatchUp(name,path,last,station) {
  const ordinary=paths.ordinary??paths.recorded, ceiling=ceilings[name];
  let clipped=false;
  for(let i=first;i<=last;i++) {
    const row=accepted.findLast(r=>(r.window??r.drawOrder).ordinal<=trace.walkDisplays[i].ordinal);
    const at=trace.walkDisplays[i].expiry?.at??trace.walkFrames[i][1];
    const current=row?.open && row.revision===opened.revision && row.ownerEpoch===opened.ownerEpoch &&
      row.doneUnixMs<=at;
    const from=path[i-1], base=station(from);
    let target=ordinary[i], budget=.1;
    if(current && station(target)>base) {
      const prepared=Number(row.packet.preparedUs)/1000;
      const remaining=Number(row.headSeq)-Number(row.seq);
      const fresh=i<release && remaining>0 && prepared>0 && prepared<=row.doneUnixMs &&
        at-prepared<=remaining*1000/60;
      const confirmed=station(row.feet);
      if(fresh && row.admittedThrough===row.seq && confirmed<station(target))
        target=confirmed>base?row.feet:from;
      const full=fresh && row.admittedThrough===row.headSeq && !['catch_15','catch_20'].includes(name);
      const enough=confirmed-base>=ceiling;
      const enabled={catch_repeat:clipped,catch_gap:enough,catch_either:clipped||enough}[name]??true;
      if(enabled)budget=Math.max(.1,Math.min(ceiling,(full?station(target):confirmed)-base));
    }
    const length=Math.hypot(target[0]-from[0],target[2]-from[2]);
    clipped=length>budget && station(target)>base;
    const scale=length>budget?(budget-1e-12)/length:1;
    const expected=from.map((v,k)=>v+scale*(target[k]-v));
    assert(distance(point(expected),point(path[i]))<1e-8,name+' wrong camera decision at '+i);
  }
}

// Reconstruct from the last two accepted positions visible at draw time.
function projectTarget(i,limit,station){
  const display=trace.walkDisplays[i], target=display.panelTarget;
  if(limit==null || i>=release)return target;
  const pair=accepted.filter(r=>(r.window??r.drawOrder).ordinal<=display.ordinal).slice(-2);
  if(pair.length!==2 || pair.some(r=>!r.open || r.revision!==opened.revision ||
      r.ownerEpoch!==opened.ownerEpoch || r.doneUnixMs>trace.walkFrames[i][1]))return target;
  const [a,b]=pair;
  if(b.admittedThrough==null)return target;
  if(BigInt(b.admittedThrough)>BigInt(b.headSeq))return target;
  const admitted=Number(BigInt(b.admittedThrough)-BigInt(b.seq));
  const steps=Math.min(limit,admitted);
  const gap=Number(BigInt(b.seq)-BigInt(a.seq)), start=station(b.feet), delta=start-station(a.feet);
  if(admitted<=0 || gap<=0 || delta<=0)return target;
  if(limit===0)return start>station(target)?b.feet:target;
  const vx=b.feet[0]-a.feet[0], vz=b.feet[2]-a.feet[2];
  let scale=Math.min(steps/gap,steps*1.4/(60*Math.hypot(vx,vz)));
  if(start<=0)scale=Math.min(scale,(-start-1e-6)/delta);
  const proposed=[b.feet[0]+vx*scale,b.feet[1],b.feet[2]+vz*scale];
  return scale>0 && station(proposed)>station(target)?proposed:target;
}

for(const [name,path] of Object.entries(paths)){
  const policy=name==='recorded' && scores.live?.mode==='combined'?'catch_either':name;
  const ceiling=ceilings[policy]??.1;
  const boosted=[];
  const guard=guards?.[name];
  const score=guard??scores[name];
  assert.equal(path.length,trace.walkDisplays.length);
  if(name==='confirmed' || name==='covered' || name.startsWith('paced_'))assert(Number.isInteger(score.catchup_draw) && score.catchup_draw>=release,
    'missing catch-up for '+name);
  assert(Number.isInteger(score.crossing_draw),'missing crossing for '+name);
  const constrained=name==='bounded' || tails.includes(name) || name==='early' || (chord && name==='recorded');
  const last=chord?scores.bounded.last_open:constrained?score.last_open:Math.max(release,guard?.last??release,scores.live?.catchup_draw??release,score.catchup_draw??release,score.crossing_draw)+1;
  assert(last<path.length && score.crossing_draw>=first && trace.walkFrames[last][1]<closed.atUnixMs,
    'incomplete open interval for '+name);
  const station=p=>((p[0]-hinge[0])*dz-(p[2]-hinge[2])*dx)/len;
  assert(station(path[first-1])<0 && path.findIndex((p,i)=>i>=first && station(p)>0)===score.crossing_draw,
    'wrong crossing draw for '+name);
  if(constrained){
    assert.equal((chord?scores.bounded:score).first,first);
    assert.equal(last,trace.walkFrames.findIndex(row=>row[1]>=closed.atUnixMs)-1);
    assert.deepEqual(path.slice(0,first),paths.recorded.slice(0,first));
  }
  let changed=0, moving=0;
  const catchup=/^(confirmed|speculative)_(\d+)$/.exec(name);
  const accelerated=[];
  const projection=/^project_([036])$/.exec(name);
  const projected=[];
  const crossingLimit=catchup?.length || projection ? .25 : name.startsWith('cross_')?Number(name.slice(6))/100:null;
  if(guard){
    assert.equal(guard.catchup_m,catchup?Number(catchup[2])/100:null);
    assert.equal(guard.speculative,catchup?.[1]==='speculative');
    assert.equal(guard.budget_m,crossingLimit ? .1 : Number(name.slice(8))/100);
    assert.equal(guard.crossing_limit_m,crossingLimit);
    assert.equal(guard.release_draw,release);
    assert.deepEqual(path.slice(0,first),paths.recorded.slice(0,first));
    const close=trace.walkFrames.findIndex(row=>row[1]>=closed.atUnixMs);
    assert.deepEqual(path.slice(guard.last,close),trace.walkDisplays.slice(guard.last,close).map(d=>d.panelTarget));
    assert.deepEqual(path.slice(close),paths.recorded.slice(close));
  }
  for(let i=first;i<=last;i++){
    const corners=trace.walkDisplays[i].renderer.panel;
    assert.equal(corners.length,4);
    for(const [j,k] of [0,3,1,2].entries())
      assert(distance(point(corners[j]),point(panel(true)[k]))<.0001,'rendered leaf mismatch at '+i);
    const from=point(path[i-1]),to=point(path[i]);
    if(guard && i<=guard.last){
      const goalFoot=projectTarget(i,projection?Number(projection[1]):null,station);
      if(goalFoot!==trace.walkDisplays[i].panelTarget)projected.push(i);
      const target=point(goalFoot);
      const length=Math.hypot(target.x-from.x,target.z-from.z);
      let scale=length>guard.budget_m?guard.budget_m/length:1;
      const start=station(path[i-1]),end=station(goalFoot);
      if(crossingLimit && i<=guard.crossing_draw && start<=0 && end>0){
        const ack=accepted.findLast(r=>(r.window??r.drawOrder).ordinal<=trace.walkDisplays[i].ordinal);
        const current=ack?.open && ack.revision===opened.revision && ack.ownerEpoch===opened.ownerEpoch &&
          ack.doneUnixMs<=trace.walkFrames[i][1];
        const goal=current?Math.min(.01,end,station(ack.feet)):0;
        const ratio=(goal-start)/(end-start);
        if(goal>0 && ratio>scale && ratio*length<=crossingLimit){
          scale=ratio;
          boosted.push(i);
        }
      }
      if(catchup && i>guard.crossing_draw && end>start && length>guard.budget_m){
        const ack=accepted.findLast(r=>(r.window??r.drawOrder).ordinal<=trace.walkDisplays[i].ordinal);
        const current=ack?.open && ack.revision===opened.revision && ack.ownerEpoch===opened.ownerEpoch &&
          ack.doneUnixMs<=trace.walkFrames[i][1];
        const limit=guard.speculative?end:current?station(ack.feet):start;
        const fraction=Math.min(1,guard.catchup_m/length,(limit-start)/(end-start));
        if(fraction>scale){
          scale=fraction;
          accelerated.push(i);
        }
      }
      for(const k of ['x','y','z'])
        assert(Math.abs(to[k]-from[k]-scale*(target[k]-from[k]))<1e-8,name+' wrong release at '+i);
    }
    if(constrained){
      const jump=Math.hypot(to.x-from.x,to.z-from.z);
      assert(jump<=ceiling,'jump over budget at '+i);
      if(jump>.1)boosted.push(i);
      const limit=score.target_stations?.[i]??station((paths.ordinary??paths.recorded)[i]);
      assert(station(path[i])<=limit+1e-8,'passed camera target at '+i);
    }
    assert([from,to].every(p=>Object.values(p).every(Number.isFinite)));
    assert(!overlaps(from) && !overlaps(to),name+' capsule overlap at '+i);
    if(distance(from,to)>1e-6){
      const delta={x:to.x-from.x,y:to.y-from.y,z:to.z-from.z};
      assert(!world.castShape(body(from),upright,delta,capsule,1,true),name+' capsule blocked at '+i);
      moving++;
    }
    if(distance(to,point(paths.recorded[i]))>1e-6)changed++;
    assert.equal(distance(walker.sweepPanel(from,to),to),0,name+' panel clipped draw '+i);
    assert.equal(distance(walker.sweepDisplay(from,to),to),0,name+' scene clipped draw '+i);
  }
  if(guard){
    if(projection)assert.deepEqual(projected,guard.projected_draws);
    assert.deepEqual(boosted,guard.boosted);
    assert.deepEqual(accelerated,guard.accelerated);
  }
  if(ceiling>.1){
    checkCatchUp(policy,path,last,station);
    assert.deepEqual(boosted,scores[policy].boosted);
  }
  result.paths[name]={last,segments:last-first+1,moving,changed,crossing:score.crossing_draw};
}
world.free();
assert.deepEqual(walker.position,initial,'display query moved the walker');
console.log(JSON.stringify(result));
}
