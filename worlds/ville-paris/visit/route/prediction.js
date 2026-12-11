// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
export const stepTime = 1 / 60;

// Same bounded 60 Hz sequence and packet windows as paris::walk_steps.
// The browser sweeps its existing Rapier capsule, the region samples its walk grid.
export class WalkPrediction {
  constructor(walker, entity, pose, {confirmedIdle = false} = {}) {
    this.walker = walker;
    this.entity = entity;
    this.pending = [];
    this.draining = false;
    this.confirmedIdle = confirmedIdle;
    this.idle = null;
    this.applied = pose.applied;
    this.lastPose = pose;
    this.offset = {x:0,y:0,z:0};
    this.position = {...pose};
    walker.reset(pose);
  }

  move(input) {
    const {forward, right, heading} = input;
    if (!forward && !right && this.position.grounded) return;
    const amount = 1.4 * stepTime / Math.max(1, Math.hypot(forward,right));
    this.position = this.walker.move(
      (-forward*Math.sin(heading) + right*Math.cos(heading))*amount,
      (-forward*Math.cos(heading) - right*Math.sin(heading))*amount);
  }

  step(input) {
    if (this.draining) return;
    let checkSupport=false;
    if (this.confirmedIdle) {
      if (input.forward || input.right) {
        this.idle=null;
      } else {
        if (!this.idle || this.idle.heading!==input.heading || this.idle.run!==Boolean(input.run)) {
          this.idle={first:this.applied+BigInt(this.pending.length)+1n,heading:input.heading,
                     run:Boolean(input.run),stable:false};
        }
        if (this.idle.stable && this.position.grounded && this.applied>=this.idle.first) return;
        checkSupport=!this.idle.stable || !this.position.grounded;
      }
    }
    this.pending.push(input);
    if (checkSupport) {
      const before=this.position;
      this.position=this.walker.move(0,0);
      this.idle.stable=this.position.grounded &&
        Math.hypot(this.position.x-before.x,this.position.y-before.y,this.position.z-before.z)<.001;
    } else {
      this.move(input);
    }
    // At capacity, let the region consume the entire old window. A partial
    // acknowledgement frees packet space but does not resume production.
    if (this.pending.length === 48) this.draining = true;
  }

  send(session) {
    if (this.pending.length) session.sendWalk(this.entity, this.applied+1n, this.pending.slice(0,24));
  }

  reconcile(pose) {
    const count = pose.applied - this.applied;
    if (count < 0n || count > BigInt(this.pending.length)) return;
    if (!count && pose.x===this.lastPose.x && pose.y===this.lastPose.y && pose.z===this.lastPose.z) return;
    // A new authoritative foot placement can invalidate previously measured support.
    const recheck=this.idle && pose.applied>=this.idle.first &&
      (pose.x!==this.lastPose.x || pose.y!==this.lastPose.y || pose.z!==this.lastPose.z);
    if (recheck) this.idle=null;
    this.lastPose = pose;
    const previous = this.position;
    this.applied = pose.applied;
    this.pending.splice(0, Number(count));
    if (!this.pending.length) this.draining = false;
    this.walker.reset(pose);
    this.position = {...pose, support:previous.support, grounded:recheck ? false : previous.grounded};
    for (const input of this.pending) this.move(input);
    for (const axis of ['x','y','z']) this.offset[axis] += previous[axis] - this.position[axis];
    if (Math.hypot(this.offset.x,this.offset.y,this.offset.z) > 1) this.offset = {x:0,y:0,z:0};
  }

  display(seconds) {
    const decay = Math.exp(-12 * seconds);
    const point = {...this.position};
    for (const axis of ['x','y','z']) {
      this.offset[axis] *= decay;
      point[axis] += this.offset[axis];
    }
    return point;
  }
}
