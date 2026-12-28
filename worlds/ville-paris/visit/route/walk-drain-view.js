// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {nearDoorThreshold} from './door-motion.js';
import {WalkPrediction} from './prediction.js';

// A presentation experiment. The second capsule has its own Rapier world.
// Never advance the input window, replace panel history or correct the sender.
export class WalkDrainView {
  constructor(walker) {this.walker=walker;}

  prepare(p,pose,preparedMs) {
    this.current=undefined;
    const panel=p.walker.doorPanel?.pose;
    if(!p.draining || p.lastPose!==pose || this.walker===p.walker ||
       !panel?.open || typeof panel.ownerEpoch!=='bigint' || typeof panel.revision!=='bigint' ||
       !Number.isFinite(preparedMs) || typeof pose.admittedThrough!=='bigint' ||
       pose.applied!==p.applied || pose.admittedThrough<p.applied ||
       pose.admittedThrough>p.applied+BigInt(p.pending.length) ||
       p.panelHistory?.length!==p.pending.length || !p.panelHistory.every(old=>
         old?.open===false && old.ownerEpoch===panel.ownerEpoch &&
         typeof old.revision==='bigint' && old.revision+1n===panel.revision))return;
    const view=new WalkPrediction(this.walker,p.entity,pose);
    const path=[view.position];
    for(const input of p.pending.slice(0,Number(pose.admittedThrough-p.applied))) {
      view.move(input,panel);
      path.push(view.position);
    }
    this.current={p,pose,panel,preparedMs,path};
  }

  at(p,serverMs) {
    const s=this.current;
    if(!s)return;
    if(s.p!==p || !p.draining || s.pose!==p.lastPose || s.panel!==p.walker.doorPanel?.pose) {
      this.current=undefined;
      return;
    }
    return WalkDrainView.sample(s,serverMs);
  }

  static stepIndex(s,serverMs) {
    if(!Number.isFinite(serverMs) || serverMs<s.preparedMs)return;
    // Count sixtieths of a microsecond to preserve exact 60 Hz deadlines.
    const steps=Math.floor(Math.round((serverMs-s.preparedMs)*60000)/1000000);
    return Math.min(steps,s.path.length-1);
  }

  static sample(s,serverMs) {
    return s.path[WalkDrainView.stepIndex(s,serverMs)];
  }
}

// Offline preview of a frozen suffix after an authoritative opening.
// Return only a display index. Never extend the admitted tail.
export function openingPreview(anchor,panel,pose,path) {
  if(panel?.source!=='observe' || !panel.available || !panel.open || anchor?.open!==false || !anchor.available ||
     !anchor.accepted || !pose?.accepted || !pose.window?.draining ||
     pose.window.ordinal!==anchor.window?.ordinal || pose.seq!==anchor.seq ||
     pose.admittedThrough!==pose.seq || !Array.isArray(path) ||
     path.length!==anchor.window.pending+1 || path.length>49 ||
     !['actor','realm','generation','session','ownerEpoch'].every(k=>
       anchor[k]!=null && anchor[k]===panel[k] && anchor[k]===pose[k]) ||
     typeof anchor.revision!=='string' || !/^\d+$/.test(anchor.revision) ||
     (BigInt(anchor.revision)+1n).toString()!==panel.revision)return 0;
  const [x,,z]=anchor.feet;
  let index=0;
  for(const [a,b,c] of path.slice(1,5)){
    if(![a,b,c].every(Number.isFinite) || Math.hypot(a-x,c-z)>.10)break;
    index++;
  }
  return index;
}

// The authored open leaf points into the courtyard. Keep the whole
// walking capsule on the street side of the closed leaf.
export function streetFootTest({closed,open},door) {
  const [x,,z]=door.hinge;
  const dx=closed[1][0]-x,dz=closed[1][2]-z,width=Math.hypot(dx,dz);
  const sign=Math.sign(dx*(open[1][2]-z)-dz*(open[1][0]-x));
  const clearance=.30+door.size[2]/2;
  return foot=>Boolean(sign && width>.5 && clearance>=.30 && nearDoorThreshold(closed,foot) &&
    sign*(dx*(foot.z-z)-dz*(foot.x-x))/width < -clearance);
}

// Offline control for the level courtyard crossing. Follow the sampled
// open-panel target from the previous drawn foot, even if its anchor is
// already beyond this draw's travel budget. Keep the same cap on release.
export class WalkCatchupView {
  constructor(walker,streetFoot) {
    this.walker=walker;
    this.streetFoot=streetFoot;
  }

  draw(p,ordinary,projected,stampUs,extraSteps=0,maxSteps=Infinity,grant) {
    if(!Number.isInteger(extraSteps) || extraSteps<0 || extraSteps>3)
      throw new Error('invalid extra travel');
    if(this.walker===p.walker)throw new Error('catch-up requires an independent walker');
    if(!Number.isSafeInteger(stampUs) || stampUs<=this.stamp)
      throw new Error('invalid catch-up draw time');
    const previous=this.foot, elapsed=stampUs-(this.stamp??stampUs);
    this.stamp=stampUs;
    const panel=p.walker.doorPanel?.pose;
    const old=this.panel;
    const stale=this.predictor && this.predictor!==p;
    // Only the last drawn foot survives closure. Discard the open path and
    // sweep toward the live predictor against the newly observed leaf.
    const closing=panel?.open===false && this.returning && !projected && !stale &&
      grant && grant===this.grant && this.streetFoot?.(previous) && this.streetFoot(ordinary) &&
      (old===panel || (old?.open===true && typeof old.ownerEpoch==='bigint' &&
        old.ownerEpoch===panel.ownerEpoch && typeof old.revision==='bigint' &&
        old.revision+1n===panel.revision));
    this.predictor=p;
    this.grant=grant;
    this.panel=panel;
    this.foot=ordinary;
    this.returning=false;
    if(stale || !previous || (!projected && !this.active) ||
       (!closing && (!panel?.open || (this.active && old!==panel)))) {
      this.active=false;
      return;
    }
    if(closing)maxSteps=Math.min(maxSteps,4);
    const target=projected??ordinary;
    const step=1.4/60;
    const steps=Math.min(maxSteps,Math.ceil(elapsed*60/1e6)+1+extraSteps);
    const cap=steps*step;
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    const gap=distance(previous,target);
    this.walker.reset(previous);
    let at=previous,used=0;
    for(let i=0;i<steps;i++) {
      const remaining=distance(at,target);
      if(remaining<.0001)break;
      const scale=Math.min(remaining,step,cap-used)/remaining;
      if(scale<=0)break;
      const next=this.walker.move((target.x-at.x)*scale,(target.z-at.z)*scale,panel);
      if(closing && !this.streetFoot(next)) {
        this.active=false;
        return;
      }
      const travel=distance(next,at);
      if(!Number.isFinite(travel) || travel>step+.0001 || used+travel>cap+.0001 || travel<.000001)break;
      used+=travel;
      at=next;
    }
    const reached=distance(at,target)<.0001 && Math.abs(at.y-target.y)<.001 && gap<=cap+.0001;
    this.foot=reached?target:at;
    this.active=Boolean(projected) || !reached;
    this.returning=!projected && !reached;
    return {foot:this.foot,...(closing && {closing:true}),phase:projected?'projected':reached?'joined':'returning',
      cap_m:cap,target_gap_m:gap,residual_m:distance(this.foot,target)};
  }
}

// A pose and the private notice have independent delivery clocks and
// admission limits. Never spend the age of one on the other's prefix.
export function openingIndex(base,head,preview,notice,pose,atUs,nowUs,lead=4) {
  const steps=at=>Math.max(0,Math.floor((nowUs-at)*60/1e6));
  const served=Number(pose.applied-base);
  const tail=pose.admittedThrough;
  let index=served===0?preview:served;
  if(typeof tail==='bigint' && tail>=pose.applied && tail<=head)
    index=Math.max(index,Math.min(Number(tail-base),served+steps(atUs)+lead));
  if(notice)index=Math.max(index,Math.min(Number(notice.tail-base),
    2+steps(Number(notice.admittedUs))+4));
  return index;
}

// Same-host S5 experiment. The SDK has already checked session and door.
// Only the ordinary replica can open the panel. Keep one frozen command
// path through partial acknowledgements and bound each camera draw.
export class WalkOpeningView {
  constructor(walker,streetFoot,pathWalker) {
    if(pathWalker===walker)throw Error('opening prefix needs an independent walker');
    this.travel=new WalkCatchupView(walker,streetFoot);
    this.pathWalker=pathWalker;
  }

  // Keep the frame callbacks running so even a key press before its
  // first numbered input immediately ends the idle interval.
  holdIdle(p,grant,now,yaw,pitch,still,interval=100) {
    const panel=p?.walker.doorPanel?.pose;
    const last=this.lastIdle;
    if(!still || !grant || panel?.open!==false || !p.confirmedIdle || !p.idle?.stable ||
       !p.position.grounded || p.draining || p.pending.length ||
       Math.hypot(p.offset.x,p.offset.y,p.offset.z)>=.001) {
      this.lastIdle=undefined;
      return false;
    }
    const {x,y,z}=p.position;
    const held=Boolean(last && last.p===p && last.grant===grant && last.panel===panel &&
      last.applied===p.applied && last.yaw===yaw && last.pitch===pitch &&
      Math.hypot(x-last.x,y-last.y,z-last.z)<.001 && now>=last.at && last.interval===interval && now-last.at<interval);
    if(!held)this.lastIdle={p,grant,panel,applied:p.applied,at:now,yaw,pitch,x,y,z,interval};
    p.recordIdleFrame?.(now,held,yaw,pitch,interval);
    return held;
  }

  // S5 only. Keep the animation callback and input deadlines alive while
  // limiting repeated renders of the same frozen, closed-panel camera.
  hold(p,now,yaw,pitch,preview=false,interval=120,near=false,grant) {
    const panel=p?.walker.doorPanel?.pose;
    const last=this.lastClosed;
    const s=this.current;
    const waiting=preview && panel?.open && s?.panel===panel && s.p===p &&
      s.base===p.applied && !s.notice && p.lastPose.admittedThrough===p.applied &&
      (near ? grant && this.travel.grant===grant && s.pose===p.lastPose &&
        s.head===p.applied+BigInt(p.pending.length) && this.travel.panel===panel &&
        this.travel.foot && s.path[s.preview] &&
        Math.hypot(this.travel.foot.x-s.path[s.preview].x,this.travel.foot.y-s.path[s.preview].y,
          this.travel.foot.z-s.path[s.preview].z)<=.0005 : this.travel.foot===s.path[s.preview]);
    const closed=panel?.open===false && p.panelHistory?.length===p.pending.length &&
      p.panelHistory.every(old=>old===panel);
    if(!p?.draining || p.resumeAt!==0 || !p.pending.length || (!closed && !(preview && panel?.open))) {
      this.lastClosed=undefined;
      return false;
    }
    const foot=p.position;
    if((closed || waiting) && last && last.p===p && last.panel===panel && yaw===last.yaw && pitch===last.pitch &&
       last.applied===p.applied && now>=last.at && last.interval===interval && now-last.at<interval &&
       Math.hypot(foot.x-last.x,foot.y-last.y,foot.z-last.z)<.001)return true;
    this.lastClosed={p,panel,interval,applied:p.applied,at:now,yaw,pitch,x:foot.x,y:foot.y,z:foot.z};
    return false;
  }

  path(p,handler='draw') {
    const panel=p.walker.doorPanel?.pose;
    const head=p.applied+BigInt(p.pending.length);
    const s=this.current;
    if(s && s.p===p && s.panel===panel && head===s.head && p.draining)return s;
    this.current=undefined;
    if(!p.draining || p.resumeAt!==0 || !panel?.open || p.walker===this.travel.walker || p.walker===this.pathWalker ||
       p.lastPose.applied!==p.applied || p.lastPose.admittedThrough!==p.applied ||
       !p.pending.length || p.pending.length>48 || p.panelHistory?.length!==p.pending.length ||
       !p.panelHistory.every(old=>old?.open===false && old.ownerEpoch===panel.ownerEpoch &&
         typeof old.ownerEpoch==='bigint' && typeof old.revision==='bigint' &&
         old.revision+1n===panel.revision))return;
    const start=p.recordOpeningPath && performance.timeOrigin+performance.now();
    const replay=new WalkPrediction(this.pathWalker??this.travel.walker,p.entity,p.lastPose);
    // Acknowledgements shorten the live queue. Keep the original command
    // values and a separate collision state between camera sweeps.
    const inputs=this.pathWalker ? p.pending.map(({forward,right,heading})=>({forward,right,heading})) : p.pending;
    const state={p,panel,head,base:p.applied,path:[replay.position],preview:0,replay,inputs};
    this.extend(state,this.pathWalker?Math.min(4,inputs.length):inputs.length,handler,start);
    return this.current=state;
  }

  extend(s,index,handler,start) {
    const from=s.path.length-1;
    if(index<=from)return;
    const {path,replay,panel,inputs,p}=s;
    if(index>inputs.length)throw Error('opening path beyond frozen head');
    for(let i=from;i<index;i++){
      replay.move(inputs[i],panel);
      const {x,z}=replay.position;
      if(s.preview<4 && i===s.preview && Math.hypot(x-path[0].x,z-path[0].z)<=.10)s.preview++;
      path.push(replay.position);
    }
    p.recordOpeningPath?.(handler,start,performance.timeOrigin+performance.now(),from,index,s);
    if(index===inputs.length)s.inputs=s.replay=undefined;
  }

  // Populate only the independent path. A draw never waits for this callback
  // and still chooses its target using the ordinary presentation clock.
  schedulePath(p,live,request) {
    const s=this.current;
    if(!request || !this.pathWalker || !s || s.p!==p || s.queued)return;
    const target=()=>{
      const pose=p.lastPose;
      if(!s.inputs || this.current!==s || !live() || !p.draining || p.resumeAt!==0 ||
         p.walker.doorPanel?.pose!==s.panel || !s.panel.open ||
         p.applied+BigInt(p.pending.length)!==s.head ||
         pose?.applied!==p.applied || typeof pose.admittedThrough!=='bigint' ||
         pose.admittedThrough<p.applied || pose.admittedThrough>s.head)return;
      const built=s.path.length-1,tail=Number(pose.admittedThrough-s.base);
      if(tail>built)return Math.min(built+4,tail);
    };
    if(target()===undefined)return;
    s.queued=true;
    p.recordPathIdle?.('requested');
    request(deadline=>{
      s.queued=false;
      const index=target(),remaining=deadline.timeRemaining();
      if(index===undefined || remaining<6){
        p.recordPathIdle?.(index===undefined?'stale':'short',remaining);
        return;
      }
      p.recordPathIdle?.('run',remaining);
      this.extend(s,index,'idle',p.recordOpeningPath && performance.timeOrigin+performance.now());
      this.schedulePath(p,live,request);
    });
  }

  accept(p,n,nowUs) {
    const s=this.path(p,'notice');
    if(!s || s.notice || n.actor!==p.entity || n.epoch!==s.panel.ownerEpoch ||
       n.revision!==s.panel.revision || n.applied!==p.applied || s.base!==p.applied ||
       n.restart!==s.base+1n || typeof n.tail!=='bigint' || n.tail<n.restart || n.tail>s.head ||
       typeof n.admittedUs!=='bigint' || n.admittedUs<=0n ||
       !Number.isSafeInteger(nowUs) || Math.abs(nowUs-Number(n.admittedUs))>1e6)return false;
    s.notice=n;
    return true;
  }

  // Only an accepted pose can carry its own server preparation time.
  observePose(p,pose,preparedUs) {
    if(p.lastPose!==pose)return;
    this.prepared=typeof preparedUs==='bigint' && preparedUs>0n && p.draining
      ? {p,pose,at:Number(preparedUs)} : undefined;
  }

  draw(p,ordinary,nowUs,trigger=false,longLead=false,grant) {
    const s=this.path(p);
    let target,index;
    if(s) {
      const pose=p.lastPose;
      if(s.pose!==pose) {
        s.pose=pose;
        const mark=this.prepared;
        s.preparedUs=pose.applied>s.base && mark?.p===p && mark.pose===pose &&
          Number.isSafeInteger(mark.at) && mark.at<=nowUs && nowUs-mark.at<=1e6 ? mark.at : undefined;
        s.at=s.preparedUs??nowUs;
      }
      index=openingIndex(s.base,s.head,s.preview,s.notice,pose,s.at,nowUs,longLead && s.preparedUs!==undefined?7:4);
      if(index>=s.path.length)this.extend(s,index,'draw',p.recordOpeningPath && performance.timeOrigin+performance.now());
      target=s.path[index];
    }
    // Chromium can replace the inline draw before the next animation.
    // Charge both to one four-step allowance, including a drain release.
    const spent=this.inline?.p===p && this.inline.panel===p.walker.doorPanel?.pose
      ? this.inline.steps : 0;
    this.inline=undefined;
    const before=this.travel.foot;
    const stamp=Math.max(nowUs,(this.travel.stamp??0)+1);
    const row=this.travel.draw(p,ordinary,target,stamp,trigger?3:2,4-spent,grant);
    if(trigger && row) {
      const travel=Math.hypot(row.foot.x-before.x,row.foot.z-before.z);
      this.inline={p,panel:s.panel,steps:Math.min(4,Math.ceil(travel*60/1.4))};
    }
    // Record the first camera sample that actually used this live prefix.
    // Replacing the grant or panel before the next animation discards it.
    const receipt=s?.notice && !s.used ? s.notice.at : undefined;
    if(row && s?.notice)s.used=true;
    return row && {...row,index,trigger,receipt,nowUs,preparedUs:s?.preparedUs,
      poseLead:s?.preparedUs!==undefined?(longLead?7:4):undefined};
  }
}

// Same-host page experiment. Preparation and draw timestamps share a Unix clock.
// Use the actual reconciliation prefix, including historical panel collisions.
export class WalkPacedView {
  constructor([[x,,z],[tipX,,tipZ]]) {
    const dx=tipX-x,dz=tipZ-z,width=Math.hypot(dx,dz);
    this.station=foot=>((foot.x-x)*dz-(foot.z-z)*dx)/width;
    this.outward=input=>input.forward===1 && !input.right && !input.run &&
      (dx*Math.cos(input.heading)-dz*Math.sin(input.heading))/width>.9;
  }

  accept(p,pose,preparedUs,now,grant) {
    if(p.lastPose!==pose || this.anchor?.pose===pose)return;
    this.anchor=undefined;
    const panel=p.walker.doorPanel?.pose;
    const at=typeof preparedUs==='bigint'?Number(preparedUs)/1000:NaN;
    const count=p.pending.length;
    if(!grant || !p.draining || !panel?.open || typeof panel.ownerEpoch!=='bigint' ||
       !(at>0 && now>=at && now-at<=count*1000/60) ||
       typeof pose.admittedThrough!=='bigint' || pose.admittedThrough<p.applied ||
       pose.admittedThrough>p.applied+BigInt(count) ||
       p.replayFeet?.length!==Math.min(count,6) || !p.pending.every(this.outward) ||
       p.panelHistory?.length!==count || !p.panelHistory.every(old=>old?.open===false &&
         old.ownerEpoch===panel.ownerEpoch && typeof old.revision==='bigint' &&
         old.revision+1n===panel.revision))return;
    this.anchor={p,grant,panel,pose,at,steps:Number(pose.admittedThrough-p.applied)};
  }

  draw(p,ordinary,input,now,grant) {
    const panel=p.walker.doorPanel?.pose;
    const last=this.last?.p===p && this.last.grant===grant ? this.last : undefined;
    const forward=grant && panel?.open && this.outward(input) && Number.isFinite(now) &&
      (!last || now>=last.now);
    const a=this.anchor;
    if(!forward || a?.p!==p || a.grant!==grant || a.panel!==panel ||
       a.pose!==p.lastPose || !p.draining)this.anchor=undefined;
    let target=ordinary;
    if(this.anchor && last) {
      const age=now-a.at;
      const steps=age>=0 && age<=100 ? Math.min(a.steps,Math.floor(age*60/1000)) : 0;
      const limit=steps?p.replayFeet[steps-1]:a.pose;
      if(this.station(limit)<this.station(ordinary))target=limit;
    }
    const held=target!==ordinary;
    let paced=false;
    if(last && (held || last.adjusted)) {
      const from=last.foot;
      if(forward && (held || (last.panel===panel && last.pace)) &&
         this.station(target)>this.station(from)) {
        const distance=Math.hypot(target.x-from.x,target.z-from.z);
        const budget=Math.min(4*1.4/60,2*1.4*(now-last.now)/1000);
        if(distance>budget+1e-9) {
          paced=true;
          target={...target};
          for(const k of ['x','y','z'])target[k]=from[k]+(target[k]-from[k])*budget/distance;
        }
      }
      // Even on reversal or closure the return to ordinary must clear the scene.
      target=p.walker.sweepDisplay(from,target);
    }
    this.last={p,grant,panel,foot:target,now,pace:held || paced,adjusted:target!==ordinary};
    return target;
  }
}
