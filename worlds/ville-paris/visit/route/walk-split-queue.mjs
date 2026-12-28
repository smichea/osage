// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// One datagram per slot. The original slot owns the loss and jitter,
// even when a different component is sent there.
export class SplitQueue {
  constructor(priority,keepLoss=false,maxWait=Infinity,sweep) {
    if(sweep?.burst) {
      const {begin,end,start,count}=sweep.burst;
      assert(!keepLoss && [begin,end,start,count].every(Number.isInteger));
      assert(begin<=start && count>=0 && start+count<=end+1);
    } else if(sweep) {
      assert(keepLoss && Number.isInteger(sweep.begin) && sweep.begin<=sweep.end);
      assert(sweep.drop===null || (Number.isInteger(sweep.drop) &&
        sweep.drop>=sweep.begin && sweep.drop<=sweep.end));
    }
    this.sweep=sweep;
    this.maxWait=maxWait;
    this.keepLoss=keepLoss;
    this.priority=priority;
    this.pending=[];
    this.slots=[];
    this.sent=[];
    this.superseded=[];
    this.idle=0;
  }

  offer(tick,posePart,receive,replace=false,movement=false) {
    // Only the simulated cumulative walker component may be replaced.
    // Keep every original slot and every other component.
    if(replace) {
      this.pending=this.pending.filter(p=>{
        if(!p.pose)return true;
        assert(p.tick<tick);
        this.superseded.push({tick:p.tick,bytes:p.bytes});
        return false;
      });
    }
    for(const part of [1,2]) {
      const pose=part===posePart;
      this.pending.push({tick,part,pose,bytes:pose?647:1383,receive,movement:pose && movement});
      this.slots.push({lost:tick%(part===1?11:13)===0,jitter:(tick*3+part*7)%13});
    }
  }

  send(at,deliver) {
    const slot=this.slots.shift();
    assert(slot);
    // A repeat may use only the very next slot, before seeing its
    // loss decision. A new pose or a sibling deadline takes precedence.
    const copy=this.copy;
    this.copy=undefined;
    const urgent=this.pending.length && at-2*this.pending[0].tick>=this.maxWait;
    // After using a credit, an odd slot can serve a sibling before
    // the next publication replaces the waiting cumulative pose.
    const realign=this.align && at%2===1 && this.pending.some(p=>!p.pose);
    const index=realign?this.pending.findIndex(p=>!p.pose):
      this.priority && !urgent?this.pending.findIndex(p=>p.pose):0;
    if(realign)this.align=false;
    const repeated=Boolean(copy && index<0 && at===copy.at+1);
    if(!this.pending.length && !repeated) {
      assert(this.idle<this.superseded.length);
      this.idle++;
      return;
    }
    const packet=repeated?copy.packet:this.pending.splice(Math.max(0,index),1)[0];
    const {tick,part,pose,bytes,receive}=packet;
    if(repeated) {
      this.repeated=true;
      this.align=this.sweep.align;
    }
    if(this.sweep?.repeat && packet.movement && !this.armed && this.superseded.length>this.idle) {
      this.armed=true;
      this.copy={packet,at};
    }
    const burst=this.sweep?.burst;
    if(burst && at>=burst.begin && at<=burst.end)
      slot.lost=at>=burst.start && at<burst.start+burst.count;
    if(repeated && burst?.copyJitter!==undefined) {
      assert(Number.isInteger(burst.copyJitter) && burst.copyJitter>=0 && burst.copyJitter<=12);
      slot.jitter=burst.copyJitter;
    }
    if(this.keepLoss)slot.lost=tick%(part===1?11:13)===0;
    // Change only walker losses inside the designated publication window.
    if(!burst && this.sweep && pose && tick>=this.sweep.begin && tick<=this.sweep.end)
      slot.lost=tick===this.sweep.drop;
    const wait=at-2*tick;
    assert(wait>=0 && wait<=this.maxWait);
    this.sent.push({tick,part,pose,bytes,wait,repeated,...slot});
    if(!slot.lost)deliver(slot.jitter,()=>receive(part));
  }

  report() {
    assert(!this.pending.length && !this.slots.length);
    assert.equal(this.superseded.length,this.idle+Number(Boolean(this.repeated)));
    const stats=pose=>{
      const parts=this.sent.filter(s=>s.pose===pose);
      const lost=parts.filter(s=>s.lost);
      const original=parts.filter(s=>!s.repeated);
      const waits=parts.map(s=>s.wait).sort((a,b)=>a-b);
      const omitted=pose?this.superseded:[];
      return {offered:original.length+omitted.length,bytes:[...original,...omitted].reduce((sum,s)=>sum+s.bytes,0),
        lost:lost.length,lost_bytes:lost.reduce((sum,s)=>sum+s.bytes,0),
        p95_ms:waits[Math.ceil(.95*waits.length)-1]*1000/60,max_ms:waits.at(-1)*1000/60};
    };
    const report={pose:stats(true),sibling:stats(false)};
    if(this.superseded.length)report.replacement={idle:this.idle,ticks:this.superseded.map(s=>s.tick),
      bytes:this.superseded.reduce((sum,s)=>sum+s.bytes,0)};
    return report;
  }
}

const cap=2*1.4/60;

// Draw at 60 Hz. Keep one step of ordinary travel and one of correction.
// This straight-line display control never sends inputs to the predictor.
export function limitedDraws(samples,begin,end,step) {
  let index=0,previous,peak=0,over=0;
  const draws=[],limited=[];
  for(let at=begin-step;at<=end;at+=step) {
    while(samples[index+1]?.[0]<=at)index++;
    const target=samples[index][1];
    let point=target;
    if(previous) {
      const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
      const jump=dist(target,draws.at(-1)[1]);
      peak=Math.max(peak,jump);
      if(jump>cap+.00001)over++;
      const gap=dist(previous,target);
      if(gap>cap)point=previous.map((v,i)=>v+(target[i]-v)*cap/gap);
      assert(dist(point,previous)<=cap+1e-9);
    }
    draws.push([at,target]);
    limited.push([at,point]);
    previous=point;
  }
  return {draws,limited,peak,over};
}

// Fix every draw before receipt. A perfect correction afterwards still
// cannot cover more than one normal step and one extra step per draw.
export function recoveryFloor(limited,region,begin,receipt,resume,stop) {
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[2]-b[2]);
  const misses={waiting:0,draining:0,resumed:0};
  const bounds=[];
  let index=0,anchor,steps=0,first;
  for(const [at,foot] of limited) {
    if(at>=stop)break;
    if(at<receipt)anchor=foot;
    else {
      first??=at;
      steps++;
    }
    if(at<begin)continue;
    assert(anchor);
    while(region[index+1]?.[0]<=at)index++;
    const target=region[index][1];
    const error=dist(foot,target);
    const floor=Math.max(0,dist(anchor,target)-steps*cap);
    assert(floor<=error+1e-8);
    bounds.push(floor);
    if(error>.10)misses[at<receipt?'waiting':at<resume?'draining':'resumed']++;
  }
  assert(first!==undefined && bounds.length);
  return {first,misses,unavoidable:bounds.filter(x=>x>.10).length,
    floor_m:bounds.sort((a,b)=>a-b)[Math.ceil(.95*bounds.length)-1]};
}
