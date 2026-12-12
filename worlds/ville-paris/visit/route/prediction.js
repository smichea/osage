// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
export const stepTime = 1 / 60;

// Only call this on a newly simulated substep. Replayed inputs and displayed camera
// positions can change both position and distance without the walker taking a new step.
export class FootstepCadence {
  constructor() { this.reset(); }
  reset() { this.metres=0; this.id=0; this.speed=0; this.material='asphalt'; }
  advance(before, after, walking) {
    if (!walking || !after.grounded) return 0;
    const distance=Math.hypot(after.x-before.x,after.z-before.z);
    this.metres += distance;
    // A 60 Hz substep at walking speed is much shorter than a stride.
    if (this.metres < 0.75) return 0;
    this.metres -= 0.75;
    this.speed=distance/stepTime;
    // The actual supporting shape at the strike owns its sound. Unlabelled
    // contacts and older visits keep the original asphalt voice.
    this.material=after.footstepMaterial==='paving' ? 'paving' : 'asphalt';
    return ++this.id;
  }
}

// Same bounded 60 Hz sequence and packet windows as paris::walk_steps.
// The browser sweeps its existing Rapier capsule, the region samples its walk grid.
export class WalkPrediction {
  constructor(walker, entity, pose, {confirmedIdle = false, twoPackets = false, pacedSuffix = false, pacedFullPrefix = false, admittedPrefix = false} = {}) {
    this.walker = walker;
    this.entity = entity;
    this.pending = [];
    this.panelHistory = walker.doorPanel && [];
    this.draining = false;
    this.confirmedIdle = confirmedIdle;
    this.twoPackets = twoPackets;
    this.pacedSuffix = pacedSuffix;
    this.lastSuffix = undefined;
    this.pacedFullPrefix = pacedFullPrefix;
    this.lastFullPrefix = undefined;
    this.admittedPrefix = admittedPrefix;
    this.admissionPose = undefined;
    this.admittedThrough = undefined;
    this.prefixDue = false;
    this.idle = null;
    this.applied = pose.applied;
    this.lastPose = pose;
    this.offset = {x:0,y:0,z:0};
    this.position = {...pose};
    walker.reset(pose);
  }

  move(input, panelPose) {
    const {forward, right, heading} = input;
    if (!forward && !right && this.position.grounded) return;
    const amount = 1.4 * stepTime / Math.max(1, Math.hypot(forward,right));
    this.position = this.walker.move(
      (-forward*Math.sin(heading) + right*Math.cos(heading))*amount,
      (-forward*Math.cos(heading) - right*Math.sin(heading))*amount,panelPose);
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
    // Local geometry belongs to this prediction, not the wire command. Replay
    // an unacknowledged input against the pose used on its first simulation.
    const panelPose=this.walker.doorPanel?.pose;
    this.panelHistory?.push(panelPose);
    if (checkSupport) {
      const before=this.position;
      this.position=this.walker.move(0,0,panelPose);
      this.idle.stable=this.position.grounded &&
        Math.hypot(this.position.x-before.x,this.position.y-before.y,this.position.z-before.z)<.001;
    } else {
      this.move(input,panelPose);
    }
    // At capacity, let the region consume the entire old window. A partial
    // acknowledgement frees packet space but does not resume production.
    if (this.pending.length === 48) this.draining = true;
  }

  send(session) {
    if (!this.pending.length) return;
    const first=this.applied+1n;
    if (this.admittedPrefix) {
      if (!this.prefixDue && this.pending.length === 48 && this.admittedThrough !== undefined) {
        const offset = Number(this.admittedThrough - this.applied);
        if (offset > 0 && offset < this.pending.length) {
          this.prefixDue = true;
          session.sendWalk(this.entity, first + BigInt(offset), this.pending.slice(offset, offset + 24));
          return;
        }
      }
      this.prefixDue = false;
      session.sendWalk(this.entity, first, this.pending.slice(0,24));
      return;
    }
    if (this.pacedFullPrefix && this.pending.length === 48) {
      // A full history holds the capsule until an ACK advances the window.
      // The first offer and every new prefix stay eligible immediately.
      const now = performance.now();
      if (this.lastFullPrefix?.first === first && now - this.lastFullPrefix.at < 50) return;
      session.sendWalk(this.entity, first, this.pending.slice(0,24));
      this.lastFullPrefix = {first, at:now};
      return;
    }
    session.sendWalk(this.entity, first, this.pending.slice(0,24));
    // The region accepts consecutive packets of at most 24 steps within its
    // 48-step history. Always repeat the prefix first, including after loss.
    if (this.pending.length<=24) return;
    const suffixFirst=first+24n;
    if (this.pacedSuffix) {
      const last=this.applied+BigInt(this.pending.length);
      const now=performance.now();
      const prior=this.lastSuffix;
      // Each sequence retains its original command. Matching both endpoints
      // identifies the same suffix even during a partial acknowledgement.
      if (prior && prior.first===suffixFirst && prior.last===last && now-prior.at<100) return;
      session.sendWalk(this.entity,suffixFirst,this.pending.slice(24,48));
      this.lastSuffix={first:suffixFirst,last,at:now};
    } else if (this.twoPackets) {
      session.sendWalk(this.entity,suffixFirst,this.pending.slice(24,48));
    }
  }

  reconcile(pose) {
    const count = pose.applied - this.applied;
    if (count < 0n || count > BigInt(this.pending.length)) return;
    if (this.admittedPrefix) {
      if (count > 0n) {
        this.admittedThrough = undefined;
        this.prefixDue = false;
      }
      // Check against commands that existed when this pose arrived. A later
      // step must never make an out-of-window cursor retrospectively valid.
      if (pose.admittedThrough === undefined) {
        this.admittedThrough = undefined;
      } else if (this.admissionPose !== pose.applied) {
        this.admissionPose = pose.applied;
        if (typeof pose.admittedThrough === 'bigint' && pose.admittedThrough > pose.applied &&
            pose.admittedThrough <= this.applied + BigInt(this.pending.length)) {
          this.admittedThrough = pose.admittedThrough;
        }
      }
    }
    if (!count && pose.x===this.lastPose.x && pose.y===this.lastPose.y && pose.z===this.lastPose.z) return;
    // A new authoritative foot placement can invalidate previously measured support.
    const recheck=this.idle && pose.applied>=this.idle.first &&
      (pose.x!==this.lastPose.x || pose.y!==this.lastPose.y || pose.z!==this.lastPose.z);
    if (recheck) this.idle=null;
    this.lastPose = pose;
    const previous = this.position;
    this.applied = pose.applied;
    this.pending.splice(0, Number(count));
    this.panelHistory?.splice(0,Number(count));
    if (this.pending.length<=24) this.lastSuffix = undefined;
    if (!this.pending.length) this.draining = false;
    this.walker.reset(pose);
    this.position = {...pose, support:previous.support, grounded:recheck ? false : previous.grounded};
    this.pending.forEach((input,i)=>this.move(input,this.panelHistory?.[i]));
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
