// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {WalkPrediction} from './prediction.js';

// Keep rows in fixed-size blocks. Only the current transport batch
// needs to materialise nested arrays for JSON.stringify.
class GridRows {
  constructor(width,Type){
    this.width=width;
    this.Type=Type;
    this.blocks=[];
    this.length=0;
  }
  push(row){
    if(this.length%4096===0)this.blocks.push(new this.Type(this.width*4096));
    this.set(this.length++,row);
  }
  set(i,row){
    this.blocks[Math.floor(i/4096)].set(row,(i%4096)*this.width);
  }
  at(i){
    if(i<0)i+=this.length;
    if(i<0 || i>=this.length)return undefined;
    const block=this.blocks[Math.floor(i/4096)],j=(i%4096)*this.width;
    return this.width===2?[block[j],block[j+1]]:[block[j],block[j+1],block[j+2]];
  }
  slice(start,end){
    const rows=[];
    for(let i=start;i<Math.min(end,this.length);i++)rows.push(this.at(i));
    return rows;
  }
  *entries(){
    for(let i=0;i<this.length;i++)yield [i,this.at(i)];
  }
  *[Symbol.iterator](){
    for(let i=0;i<this.length;i++)yield this.at(i);
  }
}

// Estimate unobstructed grid motion without reading either controller's trace.
function guidedSteps(start,targets,run,steps){
  const f=Math.fround,speed=f(run?4:1.4),dt=f(1/60);
  let x=f(start[0]),z=f(start[2]);
  for(const [i,[tx,tz]] of targets.entries()){
    const dx=tx-x,dz=tz-z;
    const centre=Math.atan2(-dx,-dz),amount=f(Math.min(1,Math.hypot(dx,dz)/(speed*dt)));
    const delta=axis=>f(f(f(f(axis)*amount)*speed)*dt);
    const spacing=2**(Math.floor(Math.log2(Math.max(1,Math.abs(x),Math.abs(z))))-23);
    const angle=spacing/(speed*dt);
    let heading,best=Infinity,bx,bz;
    for(const scale of [0,-.5,.5,-1,1,-1.5,1.5,-2,2]){
      const h=f(centre+scale*angle);
      const a=f(x+delta(-Math.sin(h))),b=f(z+delta(-Math.cos(h)));
      const error=(tx-a)**2+(tz-b)**2;
      if(error<best){
        best=error;
        heading=h;
        bx=a;
        bz=b;
      }
    }
    x=bx;
    z=bz;
    if(steps instanceof GridRows)steps.set(i,[amount,heading]);
    else steps[i]=[amount,heading];
  }
}

// One choice for both directions and speeds, before observing any collisions.
export function guide(cases){
  const f=Math.fround,dt=f(1/60);
  let peak=0;
  for(const {session:{feet,steps,run},targets} of cases){
    let x=f(feet[0]),z=f(feet[2]);
    const speed=f(run?4:1.4);
    for(const [i,[amount,heading]] of steps.entries()){
      const delta=axis=>f(f(f(f(axis)*amount)*speed)*dt);
      x=f(x+delta(-Math.sin(heading)));
      z=f(z+delta(-Math.cos(heading)));
      const [tx,tz]=targets.at(i);
      peak=Math.max(peak,Math.hypot(x-tx,z-tz));
    }
  }
  const corrected=peak>.025;
  if(corrected)for(const {session,targets} of cases)
    guidedSteps(session.feet,targets,session.run,session.steps);
  return {peak,corrected};
}

export function follow(cases,id,sample,line,forward,run,packed=false){
  const points=forward?line:[...line].reverse();
  const steps=packed?new GridRows(2,Float32Array):[];
  const targets=packed?new GridRows(2,Float64Array):[];
  const stride=(run?4:1.4)/60;
  for(let i=1;i<points.length;i++){
    const [x,,z]=points[i-1],[a,,b]=points[i],length=Math.hypot(a-x,b-z);
    const heading=Math.fround(Math.atan2(x-a,z-b));
    for(let j=0;j*stride<length;j++){
      const fraction=Math.min(1,(j+1)*stride/length);
      steps.push([Math.fround(Math.min(1,length/stride-j)),heading]);
      targets.push([x+(a-x)*fraction,z+(b-z)*fraction]);
    }
  }
  cases.push({id,sample,forward,run,goal:points.at(-1)[1],targets,session:{run,feet:points[0],steps}});
}

// The Rust walk grid has no per-session state besides feet and gait.
// Bound the JSON exchange without splitting the prediction timeline.
export function gridPaths(sessions,exchange,budget=160000){
  assert(Number.isSafeInteger(budget) && budget>0);
  const paths=sessions.map(s=>s.steps instanceof GridRows?new GridRows(3,Float64Array):[]);
  let first=0;
  while(first<sessions.length){
    const batch=[];
    let room=budget;
    for(let i=first;i<sessions.length && room;i++){
      const {steps,feet,run}=sessions[i],offset=paths[i].length;
      const commands=steps.slice(offset,offset+room);
      batch.push({feet:offset?paths[i].at(offset-1):feet,run,steps:commands});
      room-=commands.length;
    }
    const rows=exchange(batch);
    assert(Array.isArray(rows) && rows.length===batch.length,'incomplete grid batch');
    for(const [j,row] of rows.entries()){
      assert(Array.isArray(row) && row.length===batch[j].steps.length,'incomplete grid path');
      const path=paths[first+j];
      for(const point of row){
        assert(Array.isArray(point) && point.length===3 && point.every(Number.isFinite),'invalid grid position');
        path.push(point);
      }
    }
    while(first<sessions.length && paths[first].length===sessions[first].steps.length)first++;
  }
  return paths;
}

// Exercise the real prediction history. Observe every sweep, including
// intermediate replayed inputs that never reach the display.
export function corrections(cases,walker,paths,lag,followPassy=walker.followPassy){
  return cases.map(({id,sample,forward,run,targets,session,goal},i)=>{
    const [x,y,z]=session.feet, path=paths[i];
    assert.equal(path.length,targets.length);
    let cursor=0,moves=0,updates=0,first,unsupported=0,clearance=0;
    let deviation=0,gridError=0,lateral=0,vertical=0,shownXZ=0,shownY=0;
    let lastMove,displayPeak,horizontalPeak,lastError,peakChange=0,sumSquares=0;
    const physical=createHash('sha256');
    const observed={
      followPassy,
      reset(pose){
        cursor=Number(pose.applied);
        walker.reset(pose);
      },
      move(...args){
        const p=walker.move(...args);
        const j=cursor++,[sx,sy,sz]=path.at(j),[tx,tz]=targets.at(j);
        moves++;
        physical.update(JSON.stringify([p.x,p.y,p.z,p.clearance,p.support,p.grounded]));
        gridError=Math.max(gridError,Math.hypot(tx-sx,tz-sz));
        const horizontal=Math.max(Math.hypot(tx-p.x,tz-p.z),gridError);
        if(!horizontalPeak || horizontal>deviation){
          deviation=horizontal;
          horizontalPeak={j,sx,sy,sz,tx,tz,x:p.x,y:p.y,z:p.z,contact:p.support,clearance:p.clearance};
        }
        lateral=Math.max(lateral,Math.hypot(p.x-sx,p.z-sz));
        vertical=Math.max(vertical,Math.abs(p.y-sy));
        if(!p.support || !Number.isFinite(p.clearance))unsupported++;
        else clearance=Math.max(clearance,Math.abs(p.clearance));
        if(!first && (deviation>.05 || lateral>.05 || vertical>.03 || unsupported || clearance>.09))
          first={j,sx,sy,sz,x:p.x,y:p.y,z:p.z,contact:p.support,clearance:p.clearance};
        lastMove=p;
        return p;
      }
    };
    const prediction=new WalkPrediction(observed,1n,{applied:0n,x,y:y+.008,z});
    function acknowledge(count){
      const [x,y,z]=path.at(count-1);
      prediction.reconcile({applied:BigInt(count),x,y,z});
      assert.equal(prediction.applied,BigInt(count));
      updates++;
    }
    let height=0;
    for(const [j,[amount,heading]] of session.steps.entries()){
      prediction.step({forward:amount,right:0,heading,run});
      const n=j+1,ack=n-lag;
      if(n===path.length)height=Math.max(Math.abs(prediction.position.y-goal),Math.abs(path.at(j)[1]-goal));
      if(ack>0 && ack%2===0)acknowledge(ack);
      assert.equal(cursor,n);
      assert.equal(prediction.pending.length,n-Number(prediction.applied));
      const shown=prediction.display(1/60),[sx,sy,sz]=path.at(j);
      shownXZ=Math.max(shownXZ,Math.hypot(shown.x-sx,shown.z-sz));
      const error=shown.y-sy;
      if(!displayPeak || Math.abs(error)>shownY){
        shownY=Math.abs(error);
        displayPeak={j,sx,sy,sz,error,support:lastMove.support,clearance:lastMove.clearance,
          localY:lastMove.y,baseY:prediction.position.y,offset:prediction.offset.y,
          transient:prediction.contactOffset,pending:prediction.pending.length};
      }
      if(lastError!==undefined){
        peakChange=Math.max(peakChange,Math.abs(error-lastError));
        sumSquares+=(error-lastError)**2;
      }
      lastError=error;
    }
    if(prediction.pending.length)acknowledge(path.length);
    assert.equal(prediction.pending.length,0);
    assert.deepEqual(prediction.display(0),prediction.display(0));
    const settled=prediction.display(1);
    assert.ok(Math.abs(settled.y-path.at(-1)[1])<.000001);
    const replayed=moves-path.length;
    assert.equal(replayed,lag*Math.max(0,Math.floor((path.length-lag)/2)));
    const pass=deviation<=.05 && lateral<=.05 && vertical<=.03 && height<=.02 &&
      !unsupported && clearance<=.09;
    return {id,sample,forward,run,lag,updates,replayed,first,horizontalPeak,deviation,gridError,lateral,vertical,
      clearance,unsupported,height,shownXZ,shownY,displayPeak,peakChange,sumSquares,changes:path.length-1,
      physical:physical.digest('hex'),pass};
  });
}
