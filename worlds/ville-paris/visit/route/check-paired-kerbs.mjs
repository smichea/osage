// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {createWalker,pairedPassyStrips} from './walker.js';
import {follow,corrections} from './street-prediction.mjs';
import {WalkPrediction} from './prediction.js';

const positions=[0,-.65,0,1,-.65,0,1,-.5,0,0,-.5,0,2,-1.14,0];
const pair=indices=>pairedPassyStrips({positions,indices});
const expected=[{start:[0,0],end:[1,0],width:.23,top:-.5,base:-.65}];
assert.deepEqual(pair([0,1,2,0,2,3]),expected);
assert.deepEqual(pair([0,2,3,4,0,3,0,1,2]),expected);
assert.deepEqual(pair([0,1,3,1,2,3]),expected);
for(const indices of [[0,1,2],[0,1,2,0,1,2],[0,1,2,0,3,2],[0,1,2,0,2,3,0,2,3],
                      [0,1,2,3,1,2],[4,0,3]]) assert.deepEqual(pair(indices),[]);

assert.throws(()=>pair([0,1]),/incomplete/);
assert.throws(()=>pair([0,1,99]),/invalid/);
assert.deepEqual(pairedPassyStrips({positions:[...positions,0,-.6501,0],indices:[0,1,2,5,2,3]}),[]);

const [manifest,grid,cooked]=process.argv.slice(2);
const digest=data=>createHash('sha256').update(data).digest('hex');
const raw=readFileSync(manifest);
assert.equal(basename(manifest),digest(raw)+'.json');
const {files}=JSON.parse(raw);
function path(role,source=manifest,records=files){
  const file=join(dirname(dirname(source)),records[role].path);
  assert.equal(digest(readFileSync(file)),records[role].sha256);
  return file;
}
const load=role=>JSON.parse(readFileSync(path(role)));
const header=load('walkHeader'),contact=load('contact'),route=load('route');
const strips=pairedPassyStrips(contact.shapes.find(s=>s.name==='collider/passy-kerbs'));
const key=s=>JSON.stringify([s.start,s.end,s.width,s.top,s.base]);
const old=new Set(header.raised_strips.map(key)), added=strips.filter(s=>!old.has(key(s)));
assert.equal(old.size,157);
assert.equal(new Set(strips.map(key)).size,161);
assert.equal(added.length,4);

const bundle=process.argv.includes('--bundle');
if(bundle)assert.ok(cooked && process.argv.includes('--reconcile'));
let exported,edges,visit;
if(cooked){
  const data=readFileSync(cooked);
  assert.equal(basename(cooked),digest(data)+'.json');
  const records=JSON.parse(data).files;
  const read=role=>path(role,cooked,records);
  const cookedGrid=JSON.parse(readFileSync(read('walkHeader')));
  if(bundle){
    const route=JSON.parse(readFileSync(read('route')));
    const contact=JSON.parse(readFileSync(read('contact')));
    assert.equal(route.passy_kerbs,'tapered-v1');
    assert.equal(route.scene_sha256,records.visual.sha256);
    assert.deepEqual(pairedPassyStrips(contact.shapes.find(s=>s.name==='collider/passy-kerbs')).map(key).sort(),
      strips.map(key).sort());
    visit={route,contact,grid:[read('walkHeader'),read('walkHeights')]};
  }
  exported=cookedGrid.raised_strips;
  edges=cookedGrid.kerb_edges;
  if(edges)assert.equal(edges.length,2);
  assert.deepEqual(exported.map(key).sort(),strips.map(key).sort());
}

// Last chord of TRONROUT0000000000193212 in the pinned visit frame.
const origin=[-74.15506345777662,-105.07758204820092], delta=[-10.0108968973878,-12.11154801976669];
const cross=([x,z],[a,b])=>x*b-z*a;
// Distance from the foot axis to the closest point of each finite lip.
function footAt(x,z,base,slopes=[]){
  let y=base;
  for(const {start:[a,b],end:[c,d],width,top} of strips){
    const length=Math.hypot(c-a,d-b),u=(c-a)/length,v=(d-b)/length;
    const along=(x-a)*u+(z-b)*v,across=(x-a)*v-(z-b)*u;
    const distance=Math.hypot(Math.max(-along,along-length,0),Math.max(-across,across-width,0));
    if(distance<=.3)y=Math.max(y,top+Math.sqrt(.09-distance**2)-.3);
  }
  // Independent millimetre sampling for the sloped endpoint oracle.
  for(const {start:[a,h,b],end:[c,k,d]} of slopes){
    const steps=Math.ceil(Math.hypot(c-a,d-b)*1000);
    for(let i=0;i<=steps;i++){
      const t=i/steps,q=.09-(x-a-t*(c-a))**2-(z-b-t*(d-b))**2;
      if(q>=0)y=Math.max(y,h+t*(k-h)+Math.sqrt(q)-.3);
    }
  }
  return y;
}
const cases=[],crossings=[];
for(const [id,{start,end}] of added.entries()){
  const edge=end.map((x,j)=>x-start[j]),length=Math.hypot(...edge);
  const fraction=cross(origin.map((x,j)=>x-start[j]),delta)/cross(edge,delta);
  const samples=[['mid',.5]];
  const station=cross(origin.map((x,j)=>x-start[j]),edge)/cross(edge,delta);
  if (fraction>=0 && fraction<=1 && station>=0 && station<=1) samples.push(['axis',fraction],['oblique',fraction],['supported',fraction]);
  if(edges && samples.length>1){
    samples.push(['slope',fraction]);
    crossings.push(station);
  }
  for(const [sample,t] of samples)for(const up of [true,false])for(const run of [false,true]){
    const [x,z]=start.map((x,j)=>x+t*edge[j]);
    const sign=up?1:-1;
    let u=sign*edge[1]/length,v=-sign*edge[0]/length;
    if(['oblique','supported','slope'].includes(sample)){
      const direction=Math.sign(delta[0]*u+delta[1]*v)/Math.hypot(...delta);
      [u,v]=delta.map(d=>d*direction);
    }
    const heading=Math.fround(Math.atan2(-u,-v));
    const feet=[x-.7*u,up?-.65:-.5,z-.7*v];
    let goal=up?-.5:-.65;
    if(sample==='supported' || sample==='slope'){
      const slopes=sample==='slope'?edges:[];
      feet[1]=footAt(feet[0],feet[2],feet[1],slopes);
      goal=footAt(x+.7*u,z+.7*v,goal,slopes);
    }
    cases.push({id,sample,up,run,heading,u,v,goal,session:{run,feet,steps:Array(run?21:60).fill([1,heading])}});
  }
}
assert.equal(cases.length,edges?48:40);
if(edges){
  assert.equal(crossings.length,2);
  const mid=(crossings[0]+crossings[1])/2,length=Math.hypot(...delta);
  assert.ok(Math.abs(crossings[1]-crossings[0])*length<7 && mid*length>3.5 && (1-mid)*length>3.5);
  for(const forward of [true,false])for(const run of [false,true]){
    const [u,v]=delta.map(d=>(forward?1:-1)*d/length);
    const [x,z]=origin.map((a,i)=>a+mid*delta[i]);
    const heading=Math.fround(Math.atan2(-u,-v));
    const feet=[x-3.5*u,footAt(x-3.5*u,z-3.5*v,-.65,edges),z-3.5*v];
    const goal=footAt(x+3.5*u,z+3.5*v,-.65,edges);
    cases.push({id:'both',sample:'continuous',forward,run,heading,u,v,goal,
      session:{run,feet,steps:Array(run?105:300).fill([1,heading])}});
  }
}
const approach=process.argv.includes('--approach');
if(approach){
  assert.ok(edges);
  cases.length=0;
  for(const forward of [true,false])for(const run of [false,true]){
    follow(cases,'193212','street',[[-66.61130007222094,-1.14,-100.34572667964935],
      [origin[0],-.88287397754107,origin[1]],[origin[0]+delta[0],-.65,origin[1]+delta[1]]],forward,run);
    for(const [id,{start:[x,h,z],end:[a,k,b]}] of edges.entries()){
      const length=Math.hypot(a-x,b-z),sign=id===0?1:-1;
      const side=d=>[(x+a)/2+d*sign*(b-z)/length,(h+(d>0?k:-.65))/2,(z+b)/2-d*sign*(a-x)/length];
      follow(cases,id,'taper',[side(-.7),side(.7)],forward,run);
    }
  }
}
const folder=mkdtempSync(join(tmpdir(),'osage-kerb-'));
async function probe(pairedKerbs,kerb_edges,taperedKerbs=false,followPassy=false){
  const walker=visit?await createWalker(visit.route,visit.contact)
    :await createWalker(route,contact,undefined,undefined,{pairedKerbs,taperedKerbs,followPassy});
  const file=join(folder,'grid.json');
  if(!visit)writeFileSync(file,JSON.stringify(pairedKerbs?{...header,kerb_edges,raised_strips:exported??strips}:header));
  const trace=spawnSync(grid,visit?.grid??[file,path('walkHeights')],{input:JSON.stringify(cases.map(c=>c.session)),encoding:'utf8'});
  assert.equal(trace.status,0,trace.stderr);
  const paths=JSON.parse(trace.stdout);
  if(process.argv.includes('--reconcile')){
    assert.ok(approach && followPassy);
    const replay=flag=>[0,4].flatMap(lag=>corrections(cases,walker,paths,lag,flag));
    if(process.argv.includes('--display')){
      assert.ok(visit && walker.followPassy);
      return {control:replay(false),trial:replay(true)};
    }
    return replay(walker.followPassy);
  }
  return cases.map(({id,sample,up,forward,run,targets,u,v,goal,session},i)=>{
    const [x,y,z]=session.feet;
    walker.reset({x,y:y+.008,z});
    const initial=walker.move(0,0);
    const prediction=new WalkPrediction(walker,1n,{applied:0n,x,y:y+.008,z});
    let lateral=0,vertical=0,clearance=0,unsupported=0;
    assert.equal(paths[i].length,session.steps.length);
    let deviation=0,first;
    for(const [j,[sx,sy,sz]] of paths[i].entries()){
      const [amount,heading]=session.steps[j];
      prediction.move({forward:amount,right:0,heading,run});
      const p=prediction.position;
      if(targets){
        const [tx,tz]=targets[j];
        deviation=Math.max(deviation,Math.hypot(tx-p.x,tz-p.z),Math.hypot(tx-sx,tz-sz));
        if(!first && (deviation>.05 || Math.abs(p.y-sy)>.03 || !p.support || Math.abs(p.clearance)>.09))
          first={j,tx,tz,sx,sy,sz,x:p.x,y:p.y,z:p.z,support:p.support,clearance:p.clearance};
      }
      lateral=Math.max(lateral,Math.hypot(p.x-sx,p.z-sz));
      vertical=Math.max(vertical,Math.abs(p.y-sy));
      if(!p.support || !Number.isFinite(p.clearance)) ++unsupported;
      else clearance=Math.max(clearance,Math.abs(p.clearance));
    }
    const p=prediction.position, distance=targets?undefined:(p.x-x)*u+(p.z-z)*v;
    const height=Math.max(Math.abs(p.y-goal),Math.abs(paths[i].at(-1)[1]-goal));
    const pass=Boolean(initial.support && (targets?deviation<=.05:distance>(sample==='continuous'?6.95:1.35)) && lateral<=.05 && vertical<=.03 &&
      clearance<=.09 && !unsupported && height<=.02);
    return {id,sample,up,forward,run,y,goal,client:p.y,server:paths[i].at(-1)[1],initial:initial.support,first,deviation,distance,lateral,vertical,clearance,unsupported,height,pass};
  });
}
try{
  if(process.argv.includes('--reconcile')){
    const result=await probe(true,edges,true,true);
    console.log(JSON.stringify(result));
    const rows=result.trial??result;
    if(result.control){
      assert.deepEqual(rows.map(r=>r.physical),result.control.map(r=>r.physical));
      assert.deepEqual(rows.map(r=>r.shownXZ),result.control.map(r=>r.shownXZ));
      assert.ok(rows.every(r=>r.shownY<.03));
      assert.ok(result.control.some(r=>r.shownY>.04));
    }
    assert.equal(rows.length,24);
    for(const lag of [0,4]){
      const group=rows.filter(r=>r.lag===lag);
      assert.equal(group.filter(r=>r.pass).length,12);
      if(result.control){
        const reference=result.control.filter(r=>r.lag===lag);
        const peak=a=>Math.max(...a.map(r=>r.peakChange));
        const rms=a=>Math.sqrt(a.reduce((n,r)=>n+r.sumSquares,0)/a.reduce((n,r)=>n+r.changes,0));
        assert.ok(peak(group)<=peak(reference));
        assert.ok(rms(group)<=rms(reference));
      }
      assert.equal(group.reduce((sum,r)=>sum+r.replayed,0),lag?6264:0);
    }
  }else if(approach){
    const baseline=await probe(false),combined=await probe(true,edges,true);
    const local=await probe(true,edges,true,true);
    console.log(JSON.stringify({baseline,combined,local}));
    assert.equal(baseline.filter(r=>r.pass).length,0);
    assert.equal(combined.filter(r=>r.pass).length,6);
    assert.equal(local.filter(r=>r.sample==='street' && r.pass).length,4);
    assert.equal(local.filter(r=>r.sample==='taper' && r.pass).length,8);
  }else{
    const baseline=await probe(false),paired=await probe(true);
    const tapered=edges?await probe(true,edges):undefined;
    const combined=edges?await probe(true,edges,true):undefined;
    const local=edges?await probe(true,edges,true,true):undefined;
    console.log(JSON.stringify({baseline,paired,tapered,combined,local}));
    assert.equal(baseline.filter(r=>['axis','mid'].includes(r.sample) && r.pass).length,4);
    assert.equal(baseline.filter(r=>r.sample==='axis' && r.pass).length,0);
    assert.equal(paired.filter(r=>r.sample==='axis' && r.pass).length,8);
    assert.equal(paired.filter(r=>['axis','mid'].includes(r.sample) && r.pass).length,24);
    if(tapered){
      const uninterrupted=rows=>rows.filter(r=>r.sample==='continuous');
      assert.equal(local.filter(r=>['axis','mid','slope','continuous'].includes(r.sample) && r.pass).length,36);
      assert.equal(uninterrupted(combined).length,4);
      assert.ok(uninterrupted(tapered).every(r=>!r.pass && r.unsupported>0));
      assert.ok(uninterrupted(combined).every(r=>r.pass));
      assert.equal(combined.filter(r=>['axis','mid','slope'].includes(r.sample) && r.pass).length,32);
      assert.equal(paired.filter(r=>r.sample==='slope' && r.pass).length,4);
      assert.equal(tapered.filter(r=>r.sample==='slope' && r.pass).length,8);
      assert.equal(tapered.filter(r=>['axis','mid'].includes(r.sample) && r.pass).length,24);
    }
    for(const sample of ['oblique','supported']){
      assert.equal(baseline.filter(r=>r.sample===sample && r.pass).length,0);
      const rows=paired.filter(r=>r.sample===sample);
      assert.equal(rows.length,8);
      assert.ok(rows.every(r=>r.distance>1.35 && r.lateral<=.05 && !r.unsupported));
      assert.equal(rows.filter(r=>r.pass).length,sample==='supported'?4:2);
      // Known discrepancy where the first lip meets the tapered triangle.
      assert.equal(rows.filter(r=>r.id===0 && r.vertical>.15 && !r.pass).length,4);
    }
  }
}finally{rmSync(folder,{recursive:true});}
