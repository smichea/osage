// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {nearDoorThreshold} from './door-motion.js';

// Presentation only. Follow the ordinary foot from the last displayed point.
export class WalkChordView {
  constructor(closed,mode='chord') {
    this.combined=mode==='combined';
    this.expiring=this.combined || mode==='expiring';
    const [[x,,z],[endX,,endZ]]=closed;
    const dx=endX-x,dz=endZ-z,width=Math.hypot(dx,dz);
    this.width=width;
    this.near=foot=>nearDoorThreshold(closed,foot);
    this.station=foot=>(foot.x-x)*dz-(foot.z-z)*dx;
    this.outward=input=>input.forward===1 && !input.right && !input.run &&
      (dx*Math.cos(input.heading)-dz*Math.sin(input.heading))/width>.9;
  }

  // Same-host experiment only. A newer accepted pose supersedes any hold.
  accept(p,pose,preparedUs,now,grant) {
    if(!this.expiring || p.lastPose!==pose || this.anchor?.pose===pose)return;
    this.anchor=undefined;
    this.confirmed=undefined;
    const panel=p.walker.doorPanel?.pose;
    const at=typeof preparedUs==='bigint'?Number(preparedUs)/1000:NaN;
    const budget=p.pending.length*1000/60;
    if(!grant || !panel?.open || typeof pose.applied!=='bigint' || pose.applied!==p.applied)return;
    // Confirmed travel remains usable after drain. Admission has a shorter lifetime.
    if(this.combined)this.confirmed={p,grant,panel,pose};
    const full=this.combined && pose.admittedThrough===pose.applied+BigInt(p.pending.length);
    if(p.draining && budget>0 && at>0 && now>=at && now-at<=budget &&
       (pose.admittedThrough===pose.applied || full))
      this.anchor={p,grant,panel,pose,at,budget,now,full};
  }

  draw(p,ordinary,input,grant,now) {
    const last=grant && this.last?.p===p && this.last.grant===grant ? this.last : undefined;
    const panel=p.walker.doorPanel?.pose;
    const old=last?.panel;
    const forward=this.outward(input);
    const opening=forward && panel?.open && old?.open===false &&
      typeof panel.ownerEpoch==='bigint' && panel.ownerEpoch===old.ownerEpoch &&
      typeof old.revision==='bigint' && panel.revision===old.revision+1n &&
      this.near(last.foot) && this.station(last.foot)<0;
    const carrying=last?.active && panel===old && (forward || (!input.forward && !input.right && last.adjusted));
    const active=Boolean(opening || (carrying && (last.adjusted || this.near(last.foot))));
    const a=this.anchor;
    if(a && !(active && forward && p.draining && a.p===p && a.grant===grant &&
       a.panel===panel && a.pose===p.lastPose && now>=a.now && now-a.at<=a.budget))
      this.anchor=undefined;
    const c=this.confirmed;
    if(c && !(active && forward && c.p===p && c.grant===grant && c.panel===panel &&
       c.pose===p.lastPose && c.pose.applied===p.applied))this.confirmed=undefined;
    let foot=ordinary,held=false,clipped=false,budget=.1;
    if(this.anchor) {
      a.now=now;
      const station=this.station;
      if(!a.full && station(ordinary)>station(last.foot) && station(a.pose)<station(ordinary)) {
        foot=station(a.pose)>station(last.foot)?a.pose:last.foot;
        held=true;
      }
    }
    if(active || last?.adjusted) {
      const from=last.foot;
      const distance=Math.hypot(foot.x-from.x,foot.z-from.z);
      const ahead=this.station(foot)>this.station(from);
      if(this.confirmed && ahead) {
        const gap=(this.station(c.pose)-this.station(from))/this.width;
        if(last.clipped || gap>=.15) {
          const limit=this.anchor?.full?(this.station(foot)-this.station(from))/this.width:gap;
          budget=Math.max(.1,Math.min(.15,limit));
        }
      }
      if(active && distance>budget) {
        clipped=forward && ahead;
        foot={...foot};
        for(const k of ['x','y','z'])foot[k]=from[k]+(foot[k]-from[k])*(budget-1e-12)/distance;
      }
      // A reversal or closure cancels the cap, but still sweep the join.
      foot=p.walker.sweepDisplay(from,foot);
      if(active && Math.hypot(foot.x-from.x,foot.z-from.z)>budget)foot=from;
    }
    this.last={p,grant,panel,foot,active,held,budget,clipped,adjusted:foot!==ordinary};
    return foot;
  }
}

// Keep the guarded foot until the local leaf opens. A confirmation can
// enlarge one crossing step, only within its grant and open revision.
export class WalkPanelRelease extends WalkChordView {
  constructor(closed,mode='release') {
    super(closed);
    this.project=mode==='project';
  }

  // This trial advances the display target only. The original leaf stays
  // attached to every physical replay and the admitted cursor retires nothing.
  projectedTarget(p,target,grant,panel) {
    const current=this.confirmed, prior=this.prior;
    if(!prior || !current || current.p!==p || current.panel!==panel || current.grant!==grant ||
       current.pose!==p.lastPose || current.pose.applied!==p.applied || !panel?.open)return target;
    const a=prior.pose,b=current.pose;
    if(typeof b.applied!=='bigint' || typeof a.applied!=='bigint' || typeof b.admittedThrough!=='bigint' ||
       b.admittedThrough<=b.applied || b.admittedThrough>b.applied+BigInt(p.pending.length))return target;
    const count=Math.min(3,Number(b.admittedThrough-b.applied)), gap=Number(b.applied-a.applied);
    if(!(gap>0) || !p.pending.slice(0,count).every(input=>this.outward(input)))return target;
    const dx=b.x-a.x,dz=b.z-a.z,start=this.station(b)/this.width;
    const advance=start-this.station(a)/this.width;
    if(!(advance>0))return target;
    let scale=Math.min(count/gap,count*1.4/(60*Math.hypot(dx,dz)));
    if(start<=0)scale=Math.min(scale,(-start-1e-6)/advance);
    const foot={x:b.x+scale*dx,y:b.y,z:b.z+scale*dz};
    return scale>0 && this.station(foot)>this.station(target)?foot:target;
  }

  accept(p,pose,grant) {
    if(p.lastPose!==pose)return;
    const panel=p.walker.doorPanel?.pose;
    const old=this.confirmed;
    if(this.project) {
      if(old?.pose===pose && old.p===p && old.grant===grant && old.panel===panel)return;
      this.prior=old?.p===p && old.panel===panel && old.grant===grant && p.draining ? old : undefined;
    }
    this.confirmed=grant && panel?.open ? {p,pose,panel,grant} : undefined;
  }

  draw(p,target,input,grant) {
    const panel=p.walker.doorPanel?.pose;
    const last=grant && this.last?.p===p && this.last.grant===grant ? this.last : undefined;
    const from=last?.foot, old=last?.panel;
    const forward=this.outward(input);
    const opening=panel?.open && old?.open===false && typeof old.revision==='bigint' &&
      panel.revision===old.revision+1n && typeof panel.ownerEpoch==='bigint' &&
      panel.ownerEpoch===old.ownerEpoch && p.draining && forward && this.near(from) && this.station(from)<0;
    const active=Boolean(opening || (last?.carry && panel===old &&
      (forward || (!input.forward && !input.right))));
    const original=target;
    if(this.project) {
      if(active && forward && p.draining)target=this.projectedTarget(p,target,grant,panel);
      else this.prior=undefined;
    }
    let foot=target, budget=.1, crossed=active && !opening && last.crossed;
    if(active) {
      const length=Math.hypot(target.x-from.x,target.z-from.z);
      const start=this.station(from)/this.width, end=this.station(target)/this.width;
      const c=this.confirmed;
      if(!crossed && start<=0 && end>0 && c?.p===p && c.grant===grant &&
          c.panel===panel && c.pose===p.lastPose && c.pose.applied===p.applied) {
        const goal=Math.min(.01,end,this.station(c.pose)/this.width);
        const needed=length*(goal-start)/(end-start);
        if(goal>0 && needed>budget && needed<=.25)budget=needed;
      }
      if(length>budget) {
        foot={...target};
        for(const k of ['x','y','z'])foot[k]=from[k]+(target[k]-from[k])*(budget-1e-12)/length;
      }
      foot=p.walker.sweepDisplay(from,foot);
      if(Math.hypot(foot.x-from.x,foot.z-from.z)>budget)foot=from;
      crossed ||= this.station(foot)>0;
    } else if(last && panel?.open===false && Math.hypot(target.x-from.x,target.y-from.y,target.z-from.z)<=1) {
      foot=p.walker.sweepPanel(from,target);
    }
    this.last={p,grant,panel,foot,crossed,carry:active && (p.draining || foot!==target)};
    this.marker=this.project?{active,budget,projected:target!==original}:{active,budget};
    return foot;
  }
}
