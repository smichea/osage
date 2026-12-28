// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// An isolated presentation control for the first straight walk after a full
// drain. Call sample after each numbered step and at after ordinary display.
// Neither the input window nor the predictor's correction offset is changed.
export class WalkRestartView {
  constructor(p,reserve=1,{approach=false}={}) {
    if(!Number.isInteger(reserve) || reserve<1 || reserve>4)throw new RangeError('restart reserve');
    this.reserve=reserve;
    this.panel=p.walker.doorPanel?.pose;
    // A closed approach may have one stationary command already in flight.
    const neutral=approach && p.pending.length===1 && p.pending[0].forward===0 && p.pending[0].right===0;
    if(p.draining || (p.pending.length && !neutral) || this.panel?.open!==!approach ||
       typeof this.panel.ownerEpoch!=='bigint' || typeof this.panel.revision!=='bigint')return;
    this.predictor=p;
    this.start=p.applied+BigInt(p.pending.length);
    this.count=0;
    this.recent=[];
    this.clock=-Infinity;
  }

  valid(p,us) {
    if(!this.predictor || p!==this.predictor || p.draining ||
       p.walker.doorPanel?.pose!==this.panel || !Number.isFinite(us) || us<this.clock) {
      this.predictor=undefined;
      return false;
    }
    this.clock=us;
    return true;
  }

  sample(p,before,us) {
    if(!this.valid(p,us))return;
    const input=p.pending.at(-1);
    this.count++;
    if(!input || p.applied+BigInt(p.pending.length)!==this.start+BigInt(this.count)) {
      this.predictor=undefined;
      return;
    }
    if(!input.forward && !input.right) {
      this.stopped=true;
      return;
    }
    this.heading??=input.heading;
    if(this.stopped || input.forward!==1 || input.right || input.run || input.heading!==this.heading) {
      this.predictor=undefined;
      return;
    }
    this.first??=us;
    this.moving=this.count;
    this.recent.push([p.position.x-before.x,p.position.z-before.z]);
    if(this.recent.length>4)this.recent.shift();
  }

  at(p,display,us) {
    if(!this.valid(p,us) || !this.moving)return display;
    if(p.applied+BigInt(p.pending.length)!==this.start+BigInt(this.count)) {
      this.predictor=undefined;
      return display;
    }
    const elapsed=Math.floor(Math.round((us-this.first)*60)/1e6);
    // Keep the first step immediate. Add half a stride per interval
    // until the selected reserve is reached, then maintain full speed.
    const due=Math.max(1+elapsed/2,1+elapsed-this.reserve);
    const hidden=Math.min(this.recent.length,this.moving-Math.max(due,Number(p.applied-this.start)));
    if(hidden<=0)return display;
    const point={...display};
    for(let i=0;i<hidden;i++) {
      const [dx,dz]=this.recent.at(-1-i);
      const fraction=Math.min(1,hidden-i);
      point.x-=dx*fraction;
      point.z-=dz*fraction;
    }
    return point;
  }
}

// Page-only experiment. Collect the fresh commands from drain release,
// but let the opening camera finish its collision-limited return first.
export class WalkRestartReserve {
  armApproach(p,grant,input) {
    if(this.view || !grant || !p.confirmedIdle || !p.idle?.stable || !p.position.grounded ||
       input.forward!==1 || input.right || input.run || p.pending.length || p.draining ||
       p.walker.doorPanel?.pose?.open!==false)return;
    const view=new WalkRestartView(p,2,{approach:true});
    if(!view.predictor)return;
    this.grant=grant;
    this.view=view;
    this.joined=true;
  }

  arm(p,grant,path) {
    this.view=undefined;
    this.joined=false;
    if(!grant || path?.p!==p || path.panel!==p.walker.doorPanel?.pose ||
       p.applied!==path.head || p.resumeAt!==0 || p.draining || p.pending.length)return;
    const view=new WalkRestartView(p,2);
    if(!view.predictor)return;
    this.grant=grant;
    this.view=view;
  }

  valid(p,grant,enabled) {
    const v=this.view;
    if(!v)return false;
    if(!enabled || this.grant!==grant || v.predictor!==p || p.draining ||
       v.panel!==p.walker.doorPanel?.pose) {
      this.view=undefined;
      return false;
    }
    return true;
  }

  sample(p,grant,enabled,before,us) {
    if(!this.valid(p,grant,enabled))return;
    const v=this.view;
    v.sample(p,before,us);
    if(!v.predictor || !v.moving)this.view=undefined;
  }

  draw(p,grant,enabled,opening,ordinary,us) {
    if(!this.valid(p,grant,enabled))return;
    if(opening) {
      this.joined=opening.phase==='joined';
      return;
    }
    const v=this.view;
    if(!this.joined || !v.moving)return;
    const foot=v.at(p,ordinary,us);
    if(!v.predictor){this.view=undefined;return;}
    // At a closed door the key can remain held long after movement stops.
    const blocked=!v.panel.open && v.recent.length===4 &&
      v.recent.every(([x,z])=>Math.hypot(x,z)<.0001);
    const caught=Boolean((v.stopped && foot===ordinary) || (blocked && Math.hypot(foot.x-ordinary.x,foot.z-ordinary.z)<.0001));
    if(caught)this.view=undefined;
    return {foot:caught?ordinary:foot,base:String(v.start),firstUs:v.first,nowUs:us,count:v.count,
      moving:v.moving,stopped:Boolean(v.stopped),caught};
  }
}
