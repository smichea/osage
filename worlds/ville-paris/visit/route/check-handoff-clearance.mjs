// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {createWalker,stepTime} from './walker.js';
import {WalkPrediction} from './prediction.js';

const defaultWall=.46, edge=-.18, radius=.30;
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
const pose=([seq,x,y,z])=>({applied:BigInt(seq),x,y,z});

// Minimum capsule clearance along the complete line between frames. The
// corner occupies x >= wall, z >= edge. Test both plane crossings and
// the nearest point to the corner in addition to the segment endpoints.
function clearance(a,b,corner,wall=defaultWall) {
  if(!corner) return wall-Math.max(a.x,b.x)-radius;
  const dx=b.x-a.x,dz=b.z-a.z;
  const candidates=[0,1,(wall-a.x)/dx,(edge-a.z)/dz,
    ((wall-a.x)*dx+(edge-a.z)*dz)/(dx*dx+dz*dz)];
  let nearest=Infinity;
  for(const t of candidates) if(t>=0 && t<=1) {
    nearest=Math.min(nearest,Math.hypot(Math.max(0,wall-a.x-t*dx),Math.max(0,edge-a.z-t*dz)));
  }
  return nearest-radius;
}

async function scene(corner,start,wall=defaultWall) {
  const face=(name,positions)=>({name,positions,indices:[0,1,2,0,2,3]});
  const z=corner?edge:-2;
  const shapes=[
    face('collider/road',[-2,-.008,-2,-2,-.008,2,2,-.008,2,2,-.008,-2]),
    face('side',[wall,0,z,wall,0,2,wall,2,2,wall,2,z])
  ];
  if(corner) shapes.push(face('end',[wall,0,z,wall,2,z,2,2,z,2,0,z]));
  const path={scene_sha256:'clearance',route:[{xz:[start.x,start.z],y:start.y}]};
  return createWalker(path,{scene_sha256:path.scene_sha256,shapes});
}

function trial(walker,start,end,corner,hz,delay,sweep,updates,period,latest) {
  let minPhysical=Infinity,minDisplay=Infinity,maxFrame=0,steps=0;
  let from,delivered=0,replayed=0,peakPending=0,maxJump=0;
  const physics=[],offers=[];
  // Record all physical substeps, including the suffix replayed after each pose.
  const observed={
    sweepDisplay:walker.sweepDisplay,
    reset(point){from=point;walker.reset(point);},
    move(...args) {
      const point=walker.move(...args);
      physics.push([point.x,point.y,point.z]);
      minPhysical=Math.min(minPhysical,clearance(from,point,corner));
      from=point;
      return point;
    }
  };
  const p=new WalkPrediction(observed,2n,start,{
    handoffDisplay:{steps:20,through:end.applied,maxCorrection:.18,sweep}
  });
  for(let n=0;n<22;n++) p.step({forward:-1,right:0,heading:0,run:false});
  let previous=p.display(stepTime);
  p.reconcile(end);
  minPhysical=Infinity;
  physics.length=0;
  const session={sendWalk(actor,first,inputs){
    if(period) {
      if(actor!==2n || first!==p.applied+1n || first+BigInt(inputs.length)!==end.applied+BigInt(steps)+2n)
        throw Error('incomplete corner prefix');
      inputs.forEach(({forward,right,heading,run},index)=>{
        const side=first+BigInt(index)<=end.applied+24n;
        if(right!==Number(side) || forward!==Number(!side) || heading!==0 || run)
          throw Error('corner retry changed direction');
      });
    }
    offers.push([String(actor),String(first),inputs]);
  }};
  function acknowledge(point) {
    const before=p.display(0),count=physics.length;
    const expected=steps-Number(point.applied-end.applied);
    p.reconcile(point);
    if(p.applied!==point.applied || p.pending.length!==expected)
      throw Error('incorrect corner acknowledgement');
    const moved=physics.length-count;
    if(moved!==expected) throw Error("missing replay after corner acknowledgement");
    replayed+=moved;
    delivered++;
    maxJump=Math.max(maxJump,distance(before,p.display(0)));
  }
  for(let frame=0;frame<=hz;frame++) {
    // The first step may already be due when display updates resume.
    const due=Math.min(42,1+Math.floor(frame*60/hz)-delay);
    while(steps<due) {
      p.step({right:steps<24?1:0,forward:steps<24?0:1,heading:0,run:false});
      p.send(session);
      steps++;
      peakPending=Math.max(peakPending,p.pending.length);
      // Deliver each group one step late. The last group drains at step 42.
      if(period && ((steps>1 && (steps-1)%period===0) || steps===42)) {
        const last=Math.floor(steps/2);
        const first=latest ? last-1 : Number(p.applied-end.applied)/2;
        for(let i=first;i<last;i++) acknowledge(updates[i]);
      }
    }
    const shown=p.display(frame?1/hz:.7);
    maxFrame=Math.max(maxFrame,distance(previous,shown));
    minDisplay=Math.min(minDisplay,clearance(previous,shown,corner));
    previous=shown;
  }
  if(period && (p.pending.length || p.applied!==updates.at(-1).applied || distance(p.position,updates.at(-1))>1e-7))
    throw Error('corner replay did not drain');
  return {physics,offers,delivered,replayed,peakPending,maxJump,minPhysical,minDisplay,maxFrame,residual:distance(previous,p.position),x:p.position.x};
}

export async function handoffClearance(queues,cornerRows) {
  const updates=cornerRows.map(pose);
  const [,rows]=queues.find(([length])=>length===22);
  const start=pose(rows[0]),end=pose(rows.at(-1)),reports=[];
  for(const corner of [false,true]) {
    const walker=await scene(corner,start);
    const schedules=corner?[[0,false],[2,false],[8,false],[16,false],[16,true]]:[[0,false]];
    for(const [period,latest] of schedules) for(const hz of [30,60,120]) for(const delay of [0,2,6]) {
      const control=trial(walker,start,end,corner,hz,delay,false,updates,period,latest);
      const {physics,offers,...metrics}=trial(walker,start,end,corner,hz,delay,true,updates,period,latest);
      if(JSON.stringify(physics)!==JSON.stringify(control.physics) ||
        JSON.stringify(offers)!==JSON.stringify(control.offers)) throw Error('display changed movement or sends');
      reports.push({corner,hz,delay,period,latest,control:control.minDisplay,...metrics});
    }
  }
  return reports;
}

// Keep the two displays paused from the conflicting retry through sequence 32.
// The live visit has already moved four steps right before the forward prefix.
export async function liveCorner() {
  const wall=defaultWall+4*1.4/60;
  const walkers=await Promise.all([false,true].map(()=>scene(true,{x:.15,y:0,z:0},wall)));
  let models,previous,last,steps,replays,metrics;
  const check=(ok,message)=>{if(!ok) throw Error(message);};
  return {
    start(actor,pose) {
      steps=replays=0;
      metrics={poses:[],offers:[],blockedFrames:0,control:Infinity,minDisplay:Infinity,minPhysical:Infinity,maxJump:0};
      const reference=[];
      models=walkers.map((walker,i)=>{
        let from;
        const observed={
          sweepDisplay:i ? walker.sweepDisplay : (_,point)=>point,
          reset(point){from=point;walker.reset(point);},
          move(...args) {
            const point=walker.move(...args);
            if(!i) reference.push(point);
            else check(distance(reference.shift(),point)<1e-7,'corner physical step diverged');
            if(i && steps) {
              metrics.minPhysical=Math.min(metrics.minPhysical,clearance(from,point,true,wall));
              replays++;
            }
            from=point;
            return point;
          }
        };
        const p=new WalkPrediction(observed,actor,pose,{initialRecovery:true});
        for(let n=0;n<22;n++) p.step({right:0,forward:-1,heading:0,run:false});
        return p;
      });
      previous=models.map(p=>p.display(stepTime));
    },
    acknowledge(pose) {
      for(const model of models) {
        const before=model.display(0);
        model.reconcile(pose);
        check(model.applied===pose.applied,'corner pose outside history');
        metrics.maxJump=Math.max(metrics.maxJump,distance(before,model.display(0)));
      }
      check(distance(models[0].position,models[1].position)<1e-7,'corner replay diverged');
      if(pose.applied>32n) metrics.poses.push([Number(pose.applied),steps,pose.x,pose.y,pose.z]);
    },
    resume(session,time,elapsed,checked,done) {
      const [control,candidate]=models;
      last=time;
      function frame(now) {
        const due=Math.min(42,1+Math.floor((now-time)/1000/stepTime));
        // Keep each numbered packet inside the sender's 24-input window.
        while(steps<due && candidate.pending.length<24) {
          const right=steps<24;
          steps++;
          const input={right:Number(right),forward:Number(!right),heading:0,run:false};
          for(const model of models) model.step(input);
          check(distance(control.position,candidate.position)<1e-7,'corner prediction diverged');
          metrics.offers.push(candidate.pending.length);
          candidate.send(session);
        }
        if(steps<due) metrics.blockedFrames++;
        const dt=now===time?elapsed:(now-last)/1000;
        last=now;
        previous=models.map((model,i)=>{
          const point=model.display(dt),key=i?'minDisplay':'control';
          metrics[key]=Math.min(metrics[key],clearance(previous[i],point,true,wall));
          return point;
        });
        metrics.residual=distance(previous[1],candidate.position);
        if(candidate.applied===74n && metrics.residual<.001) {
          metrics.replayed=replays-steps;
          metrics.elapsed=now-time;
          check(!candidate.pending.length,'corner did not drain');
          done(metrics);
          return;
        }
        check(now-time<5000,'corner recovery timed out');
        requestAnimationFrame(checked(frame));
      }
      frame(time);
    }
  };
}
