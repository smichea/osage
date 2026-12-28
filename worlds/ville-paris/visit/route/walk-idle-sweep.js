// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {WalkCatchupView,openingIndex} from './walk-drain-view.js';

// Dedicated static path world only. Keep the movement and contact
// checks. Passing the batch enables direct commits for the single body.
export function directPathWalker(walker){
  let batch={};
  return {
    reset(foot){batch={};walker.reset(foot);},
    move(dx,dz,panel){return walker.move(dx,dz,panel,panel?.open?batch:undefined);},
    get commits(){return batch.commits??0;}
  };
}

// Post once, immediately after accept(). Only use the notice horizon
// known at receipt. Never claim time from the future draw or a later pose.
export function postNoticePath(opening,p,notice,nowUs,live,post){
  const s=opening.current;
  if(!opening.pathWalker || !s?.inputs || s.p!==p || !notice || s.notice!==notice ||
     s.posted || s.used || !live() || !Number.isSafeInteger(nowUs))return;
  const {base,head,panel}=s,from=s.path.length-1;
  const index=Math.min(from+4,openingIndex(base,head,s.preview,notice,{applied:base},nowUs,nowUs));
  if(index<=from)return;
  s.posted=true;
  const {tail,epoch,revision,admittedUs}=notice;
  const record=status=>p.recordNoticeTask?.(status,notice.at,nowUs,from,index);
  if(!post){record('unsupported');return;}
  record('requested');
  post(()=>{
    if(!live() || opening.current!==s || s.p!==p || !s.inputs || s.used ||
       !p.draining || p.resumeAt!==0 || p.applied<base || p.applied+BigInt(p.pending.length)!==head ||
       s.path.length!==from+1 || s.notice!==notice || notice.tail!==tail ||
       notice.admittedUs!==admittedUs || notice.epoch!==epoch || notice.revision!==revision ||
       p.walker.doorPanel?.pose!==panel || !panel.open || panel.ownerEpoch!==epoch ||
       panel.revision!==revision){record('stale');return;}
    record('run');
    opening.extend(s,index,'posted',p.recordOpeningPath && performance.timeOrigin+performance.now());
  });
}

// Charge one frozen input to a fresh accepted pose. Never advance the
// predictor or the camera, and never wait for an idle callback here.
export function extendOnPose(opening,p,pose){
  const s=opening.current;
  if(!opening.pathWalker || !s?.inputs || s.p!==p || !pose || pose!==p.lastPose ||
     pose===s.extendedPose || !p.draining || p.resumeAt!==0 ||
     p.walker.doorPanel?.pose!==s.panel || !s.panel.open ||
     p.applied<s.base || p.applied+BigInt(p.pending.length)!==s.head ||
     pose.applied!==p.applied || typeof pose.admittedThrough!=='bigint' ||
     pose.admittedThrough<p.applied || pose.admittedThrough>s.head ||
     s.base+BigInt(s.path.length)>pose.admittedThrough)return;
  s.extendedPose=pose;
  opening.extend(s,s.path.length,'ack',p.recordOpeningPath && performance.timeOrigin+performance.now());
}

const same=(a,b)=>a && a.x===b.x && a.y===b.y && a.z===b.z;
const point=({x,y,z})=>({x,y,z});

// Only the fixed, privately owned camera scene may be used here. Every
// sweep resets its capsule. The admission path and predictor own other worlds.
export class IdleSweepView extends WalkCatchupView {
  // Build one admitted chunk on the prefix walker. A second budget check
  // decides whether to sweep to its endpoint in the same idle callback.
  schedulePrefix(opening,live,request){
    const {predictor:p,stamp,grant,panel}=this;
    const state=opening.current;
    if(!request || !grant || !state || state.p!==p || state.panel!==panel ||
       opening.travel!==this || !opening.pathWalker || this.pending)return;
    const length=state.path.length,scene=live();
    if(!scene)return;
    const valid=()=>live()===scene && this.stamp===stamp && this.grant===grant &&
      opening.current===state && this.predictor===p && p.walker.doorPanel?.pose===panel;
    // The length guard stops schedulePath from queueing a second chunk.
    opening.schedulePath(p,()=>valid() && state.path.length===length,build=>{
      request(deadline=>{
        build(deadline);
        if(valid() && state.path.length>length && deadline.timeRemaining()>=6)
          this.schedule(state.path.at(-1),live,run=>run(deadline));
      });
    });
  }

  schedule(target,live,request){
    const {predictor:p,grant,panel,stamp,walker}=this;
    if(!target || !grant || !panel?.open || !request || this.pending ||
       !this.foot || Math.hypot(target.x-this.foot.x,target.z-this.foot.z)<.0001)return;
    const scene=live();
    if(!scene)return;
    const source=p.walker,from=point(this.foot),to=point(target);
    const {ownerEpoch,revision}=panel;
    const job={target,valid:()=>this.pending===job && this.stamp===stamp &&
      this.predictor===p && this.grant===grant && this.walker===walker && live()===scene &&
      p.walker===source && source.doorPanel?.pose===panel && this.panel===panel &&
      panel.open && panel.ownerEpoch===ownerEpoch && panel.revision===revision &&
      same(this.foot,from) && same(target,to)};
    this.pending=job;
    request(deadline=>{
      if(!job.valid() || !(deadline.timeRemaining()>=6))return;
      // With two extra steps and a positive elapsed interval the four-step
      // cap always binds. Never advance the real display clock here.
      const probe=new WalkCatchupView(walker);
      probe.draw(p,from,null,stamp,2,4,grant);
      job.row=probe.draw(p,from,target,stamp+1,2,4,grant);
    });
  }

  draw(p,ordinary,target,stamp,extra=0,limit=Infinity,grant){
    const job=this.pending;
    const hit=job?.row && extra===2 && limit===4 && target===job.target &&
      p===this.predictor && grant===this.grant && Number.isSafeInteger(stamp) &&
      stamp>this.stamp && job.valid();
    this.pending=undefined;
    this.used=Boolean(hit);
    if(!hit)return super.draw(p,ordinary,target,stamp,extra,limit,grant);
    this.stamp=stamp;
    this.foot=job.row.foot;
    this.active=true;
    this.returning=false;
    return job.row;
  }
}
