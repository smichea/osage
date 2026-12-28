// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
export const stepTime = 1 / 60;

// Match Walk::step for numbered inputs. Local visits keep their preview pace.
export function strideAmount({forward,right,run},walking=1.4) {
  return (run?4:walking)*stepTime/Math.max(1,Math.hypot(forward,right));
}

// Keep at most one 60 Hz interval from before a neutral-to-moving transition.
// Moving the last timer sample forward discards credit and cannot create it.
export function boundedWalkStart(lastMs, remainderSeconds, keyMs) {
  return Math.max(lastMs, keyMs - (stepTime - remainderSeconds) * 1000);
}

// Read elapsed time in the key handler without granting a future step.
export function wakeWalkStart(lastMs, remainderSeconds, keyMs) {
  return Math.min(stepTime, remainderSeconds + (keyMs-lastMs)/1000);
}

// A complete interval is consumed in the handler. Otherwise the first
// unsampled step only needs the part of the interval still missing.
export function frameWalkDue(keyMs, credit, partial) {
  if(credit<stepTime && !partial) return undefined;
  return keyMs+1000*(credit<stepTime ? stepTime-credit : stepTime);
}

// Only race the regular timer for the interval after a synchronous start.
// Both callbacks must consult the same elapsed-time accumulator.
export class WalkDeadline {
  constructor(tick, timers=globalThis) {
    this.tick=tick;
    this.timers=timers;
  }
  cancel() {
    if(this.pending) this.timers.clearTimeout(this.pending.id);
    this.pending=undefined;
  }
  arm(remainingSeconds=stepTime) {
    this.cancel();
    const pending=this.pending={};
    pending.id=this.timers.setTimeout(()=>{
      if(this.pending!==pending) return;
      this.pending=undefined;
      this.tick('deadline');
    },Math.ceil(1000*remainingSeconds));
  }
}

// Consume a queue report once. Only trim unnumbered time during a
// continuing movement. Neither the command history nor its ACK changes.
export class WalkPacer {
  report(pose, head) {
    const tail=pose.admittedThrough;
    this.depth=typeof tail==='bigint' && tail>=pose.applied && tail<=head
      ? Number(tail-pose.applied) : 0;
  }
  // A worker normally wakes for one step. Leave every due input intact
  // and shift the following deadline at most once per new queue report.
  workerDelayMs(predictor,input) {
    const moving=Boolean(input.forward || input.right);
    const delay=moving && this.moving && this.previous!==predictor.applied &&
      this.depth>=4 && !predictor.draining;
    this.previous=predictor.applied;
    this.moving=moving;
    return delay ? 1 : 0;
  }
  trim(predictor, input, seconds) {
    const moving=Boolean(input.forward || input.right);
    const continuing=moving && this.moving===true;
    const fresh=this.previous!==predictor.applied;
    const due=Math.floor(seconds/stepTime);
    const trim=continuing && fresh && this.depth>=4 && due>=2 && !predictor.draining;
    this.sample={continuing,fresh,depth:this.depth??0,due,trim};
    this.previous=predictor.applied;
    this.moving=moving;
    return trim ? seconds-stepTime : seconds;
  }
}

export class FrameStats {
  constructor(windowMs=10_000, capacity=600) {
    this.windowMs=windowMs;
    this.times=new Float64Array(capacity);
    this.ends=new Float64Array(capacity);
    this.next=0;
    this.length=0;
    this.previous=undefined;
  }
  reset() { this.next=0; this.length=0; this.previous=undefined; }
  add(time) {
    if (this.previous===undefined || time-this.previous>1000 || time<=this.previous) {
      this.previous=time;
      this.next=0;
      this.length=0;
      return;
    }
    this.times[this.next]=time-this.previous;
    this.ends[this.next]=time;
    this.next=(this.next+1)%this.times.length;
    this.length=Math.min(this.length+1,this.times.length);
    this.previous=time;
  }
  summary(now) {
    const values=[];
    for(let i=0;i<this.length;i++) {
      const index=(this.next-this.length+i+this.times.length)%this.times.length;
      if(now-this.ends[index] <= this.windowMs) values.push(this.times[index]);
    }
    if(!values.length) return undefined;
    values.sort((a,b)=>a-b);
    const total=values.reduce((sum,value)=>sum+value,0);
    return {fps:1000*values.length/total,p95:values[Math.ceil(.95*values.length)-1],worst:values.at(-1),samples:values.length};
  }
}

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
  constructor(walker, entity, pose, {pace = false, resumeAt, deferRepeats = false, retryBlocked = false, sendOnPose = false, confirmedIdle = false, singleNeutral = false, reuseClosed = false, twoPackets = false, pacedSuffix = false, pacedFullPrefix = false, admittedPrefix = false, initialRecovery = false, handoffDisplay} = {}) {
    if (initialRecovery) {
      if (handoffDisplay) throw TypeError('choose one walk recovery mode');
      if (typeof walker.sweepDisplay!=='function') throw TypeError('missing walk display sweep');
      this.recovery={start:pose.applied,shown:{...pose}};
    }
    // Only the replacement experiment opts in. Keep the full physical
    // prediction for collision, input capture and every retry.
    if (handoffDisplay) {
      const {steps,through,maxCorrection}=handoffDisplay;
      if (!Number.isInteger(steps) || steps<1 || steps>48 ||
          typeof through!=='bigint' || through<=pose.applied || through>pose.applied+48n)
        throw RangeError('invalid walk display window');
      if (maxCorrection!==undefined) {
        if (!Number.isFinite(maxCorrection) || maxCorrection<=0 || maxCorrection>1)
          throw RangeError('invalid walk correction limit');
        this.handoffCorrection=maxCorrection;
      }
      if (handoffDisplay.sweep) {
        if (typeof walker.sweepDisplay!=='function') throw TypeError('missing walk display sweep');
        this.lastDisplay={...pose};
      }
      this.handoff={steps,through};
    }
    this.walker = walker;
    this.contactOffset=0;
    this.entity = entity;
    this.pending = [];
    this.panelHistory = walker.doorPanel && [];
    this.reuseClosed = reuseClosed && Boolean(this.panelHistory);
    this.draining = false;
    if (pace) this.pacer = new WalkPacer();
    this.deferRepeats = deferRepeats;
    this.retryBlocked = deferRepeats && retryBlocked;
    this.sendOnPose = deferRepeats && sendOnPose && !retryBlocked;
    this.resumeAt = resumeAt === 24 ? 24 : 0;
    this.confirmedIdle = confirmedIdle;
    this.singleNeutral = confirmedIdle && singleNeutral;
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
    if (!forward && !right && this.position.grounded) {
      if (this.closedBatch) {this.closedBatch.feet=undefined;this.closedBatch.reused=false;}
      return;
    }
    this.retireContactOffset();
    const amount = strideAmount(input);
    this.position = this.walker.move(
      (-forward*Math.sin(heading) + right*Math.cos(heading))*amount,
      (-forward*Math.cos(heading) - right*Math.sin(heading))*amount,panelPose,this.closedBatch);
  }

  retireContactOffset() {
    // The next local sweep supplies its own clearance above the grid.
    if(this.contactOffset){
      this.offset.y-=this.contactOffset;
      this.contactOffset=0;
    }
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
        if (this.idle.stable && this.position.grounded && (this.singleNeutral || this.applied>=this.idle.first)) return;
        checkSupport=!this.idle.stable || !this.position.grounded;
      }
    }
    this.pending.push(input);
    // Local geometry belongs to this prediction, not the wire command. Replay
    // an unacknowledged input against the pose used on its first simulation.
    const panelPose=this.walker.doorPanel?.pose;
    this.panelHistory?.push(panelPose);
    if (checkSupport) {
      this.retireContactOffset();
      const before=this.position;
      this.position=this.walker.move(0,0,panelPose);
      this.idle.stable=this.position.grounded &&
        Math.hypot(this.position.x-before.x,this.position.y-before.y,this.position.z-before.z)<.001;
    } else {
      this.move(input,panelPose);
    }
    if (this.handoff && this.pending.length===this.handoff.steps) this.handoff.point={...this.position};
    // At capacity hold new input until the selected acknowledgement threshold.
    if (this.pending.length === 48) this.draining = true;
  }

  // Only the first acknowledgement opening a full input window can
  // move a send forward. Reconciliation itself never advances the clock.
  reconcileAndSend(pose, session) {
    const full = this.pending.length === 48;
    const previous = this.applied;
    this.reconcile(pose, session.walkGrant);
    if (!this.sendOnPose || !full || this.applied <= previous || !this.pending.length ||
        this.offeredSession !== session || this.offeredGrant !== session.walkGrant) return;
    const end = this.applied + BigInt(Math.min(24,this.pending.length));
    if (end > this.offeredEnd) this.send(session, true);
  }

  // The caller has verified the private recipient and the opening window.
  // Borrow one repeat for the unadmitted suffix. Only poses retire inputs.
  armOpeningSuffix(session,notice) {
    const panel=this.walker.doorPanel?.pose;
    const head=this.applied+BigInt(this.pending.length);
    if(!this.deferRepeats || this.sendOnPose || this.retryBlocked || !this.draining ||
       this.resumeAt!==0 || this.pending.length<=24 || !panel?.open || panel.ownerEpoch!==notice.epoch ||
       panel.revision!==notice.revision || this.entity!==notice.actor ||
       this.applied!==notice.applied || notice.restart!==this.applied+1n ||
       typeof notice.tail!=='bigint' || notice.tail<notice.restart || notice.tail>=head ||
       this.offeredSession!==session || !session.walkGrant || this.offeredGrant!==session.walkGrant ||
       this.offeredEnd!==this.applied+24n || notice.tail>this.offeredEnd ||
       this.lastOpeningHead===head)return false;
    this.lastOpeningHead=head;
    this.openingSuffix={session,grant:session.walkGrant,panel,head,notice};
    return true;
  }

  openingOffset(session) {
    const s=this.openingSuffix;
    if(!s || !this.draining || s.session!==session || s.grant!==session.walkGrant ||
       s.panel!==this.walker.doorPanel?.pose || this.applied!==s.notice.applied ||
       this.applied+BigInt(this.pending.length)!==s.head)return 0;
    return Number(s.notice.tail-this.applied);
  }

  send(session, fromPose = false) {
    if (this.sendOnPose && !fromPose) {
      const moved = this.movedSend;
      this.movedSend = undefined;
      if (moved && moved.session === session && moved.grant === session.walkGrant &&
          moved.applied === this.applied && moved.count === Math.min(24,this.pending.length)) return;
    }
    if (this.retryBlocked) {
      this.retryAt = performance.timeOrigin + performance.now();
      if (this.pending.length !== 48) this.blockedSince = undefined;
    }
    if (!this.pending.length) return;
    const first=this.applied+1n;
    if (this.deferRepeats) {
      // Applied only advances. An unchanged end means every remaining step
      // in this prefix has already been offered on this session.
      const end=this.applied+BigInt(Math.min(24,this.pending.length));
      const repeat = this.offeredSession===session && this.offeredEnd===end;
      const capacity = repeat ? session.datagramDesiredSize??1 : 1;
      if (this.retryBlocked && capacity>0) this.blockedSince = undefined;
      if (capacity<=0) {
        if (!this.retryBlocked || this.pending.length!==48) return;
        this.blockedSince ??= this.retryAt;
        // Allow one extra copy per continuous stall. Leave an already
        // overfull writer alone and always let a changed prefix through.
        if (capacity<0 || this.retryAt-this.blockedSince<250) return;
        this.blockedSince = Infinity;
      }
      if (this.openingSuffix) {
        const offset=this.openingOffset(session);
        this.openingSuffix=undefined;
        if (offset && repeat) {
          session.sendWalk(this.entity,first+BigInt(offset),this.pending.slice(offset,offset+24));
          return;
        }
      }
      if (session.sendWalk(this.entity,first,this.pending.slice(0,24))!==false) {
        this.offeredGrant=session.walkGrant;
        this.offeredEnd=end;
        this.offeredSession=session;
        if (this.sendOnPose) {
          if (fromPose) this.movedSend = {session,grant:this.offeredGrant,applied:this.applied,
            count:Math.min(24,this.pending.length)};
        }
      }
      return;
    }
    if (this.admittedPrefix) {
      this.bindAdmission(session.walkGrant);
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

  // A visit may replace its grant without changing the actor or input numbers.
  // Discard the optional cursor only. Execution still needs an applied pose.
  bindAdmission(grant) {
    if (grant === this.admissionGrant) return;
    this.admissionGrant = grant;
    this.admissionEpoch = undefined;
    this.admissionScope = undefined;
    this.admissionFirstTick = undefined;
    this.resumeHome = undefined;
    this.admissionHome = undefined;
    this.admissionRemoved = false;
    this.clearAdmission();
  }

  clearAdmission() {
    if (this.pacer) this.pacer.depth = 0;
    this.admissionPose = undefined;
    this.admittedThrough = undefined;
    this.prefixDue = false;
  }

  // Only a coordinator decision can change the regional binding. A hint
  // cannot install its own epoch, even when both public IDs are unchanged.
  observeAuthority(session, {walkGrant, actor, epoch, home, enter = false, scope, firstTick}) {
    if (!this.admittedPrefix || !walkGrant || walkGrant !== session.walkGrant ||
        actor !== this.entity || typeof epoch !== 'bigint' || epoch <= 0n ||
        epoch > 0xffffffffffffffffn || typeof home !== 'boolean') return false;
    this.bindAdmission(walkGrant);
    const previous = this.admissionScope;
    // Each entry owns a distinct scope object. A delayed callback must
    // retain the scope captured when its reliable message was read.
    if (scope !== undefined && (typeof firstTick !== 'bigint' || firstTick <= 0n)) return false;
    if (enter && scope !== undefined) {
      if (typeof scope?.entity !== 'bigint' || scope.entity <= 0n ||
          typeof scope.snapshotTick !== 'bigint' || scope.snapshotTick < firstTick ||
          (previous && scope.snapshotTick <= previous.snapshotTick)) return false;
    } else if (previous !== scope || (enter && previous) ||
               (scope && firstTick <= this.admissionFirstTick)) return false;
    if (this.admissionRemoved && enter !== true) return false;
    if (this.admissionEpoch !== undefined && epoch <= this.admissionEpoch) {
      // Only a scope exit can resume the same decision. Permission loss
      // and destruction still require a newer authority epoch.
      if (epoch !== this.admissionEpoch || !this.admissionRemoved || !previous ||
          scope.entity !== previous.entity || this.resumeHome !== home ||
          this.admissionFirstTick !== firstTick) return false;
    }
    this.admissionScope = scope;
    this.admissionFirstTick = firstTick;
    this.resumeHome = undefined;
    this.admissionRemoved = false;
    this.admissionEpoch = epoch;
    this.admissionHome = home;
    this.clearAdmission();
    return true;
  }

  // A scoped leave can replace queued changes. Keep the epoch floor and
  // invalidate the cursor even if the intervening revocation never arrived.
  removeAuthority(session, {walkGrant, actor, scope, outOfScope = false}) {
    if (!walkGrant || walkGrant !== session.walkGrant || walkGrant !== this.admissionGrant ||
        actor !== this.entity || this.admissionEpoch === undefined || this.admissionRemoved ||
        scope !== this.admissionScope) return false;
    this.resumeHome = outOfScope === true ? this.admissionHome : undefined;
    this.admissionHome = false;
    this.admissionRemoved = true;
    this.clearAdmission();
    return true;
  }

  // The public pose was reconciled independently. Never replay geometry or
  // advance execution from an optional private sample.
  acceptWalkSample(session, {walkGrant,actor,scope,epoch,tick,applied,tail}) {
    if (!this.admittedPrefix || !walkGrant || session.walkGrant!==walkGrant ||
        actor!==this.entity || this.admissionGrant!==walkGrant || !this.admissionHome ||
        !scope || this.admissionScope!==scope || this.admissionEpoch!==epoch ||
        typeof tick!=='bigint' || tick<=scope.snapshotTick || tick<this.admissionFirstTick ||
        applied!==this.applied || this.admissionPose===applied || typeof tail!=='bigint' ||
        tail<=applied || tail>applied+BigInt(this.pending.length)) return false;
    this.admissionPose=applied;
    this.admittedThrough=tail;
    return true;
  }

  reconcile(pose, walkGrant, epoch, scope) {
    const count = pose.applied - this.applied;
    if (count < 0n || count > BigInt(this.pending.length)) return;
    // A delayed private copy cannot rebind the visit. Its public pose may
    // still acknowledge execution independently of the optional cursor.
    if (this.admittedPrefix && epoch === undefined) this.bindAdmission(walkGrant);
    const eligible = epoch === undefined ? this.admissionEpoch === undefined :
      this.admissionHome === true && this.admissionEpoch === epoch && this.admissionGrant === walkGrant &&
      this.admissionScope === scope;
    if (eligible) this.pacer?.report(pose, this.applied + BigInt(this.pending.length));
    else if (count > 0n && this.pacer) this.pacer.depth = 0;
    if (this.admittedPrefix) {
      if (count > 0n) {
        this.admittedThrough = undefined;
        this.prefixDue = false;
      }
      // Check against commands that existed when this pose arrived. A later
      // step must never make an out-of-window cursor retrospectively valid.
      if (pose.admittedThrough === undefined) {
        this.admittedThrough = undefined;
      } else if (eligible && this.admissionPose !== pose.applied) {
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
    const priorPose=this.lastPose;
    this.lastPose = pose;
    const previous = this.position;
    const handoffActive=Boolean(this.handoff);
    const displayedBase = this.handoff?.point ?? previous;
    if (this.handoff) {
      if (pose.applied>=this.handoff.through) this.handoff=undefined;
      else this.handoff.point=undefined;
    }
    this.applied = pose.applied;
    this.pending.splice(0, Number(count));
    // A fast stream of small corrections can decay before the 180 mm
    // trigger, yet cumulatively take the view through a newly closed door.
    const closedSincePrediction=this.recovery && this.walker.doorPanel?.pose?.open===false &&
      this.panelHistory?.some(panel=>panel?.open);
    this.panelHistory?.splice(0,Number(count));
    if (this.pending.length<=24) this.lastSuffix = undefined;
    // A one-packet remainder can be replayed while new inputs accumulate.
    // The default still waits for the entire history to drain.
    if (this.pending.length <= this.resumeAt) this.draining = false;
    this.walker.reset(pose);
    this.position = {...pose, support:previous.support, grounded:recheck ? false : previous.grounded};
    if (this.reuseClosed && this.pending.length>1) this.closedBatch={};
    try {
      if (this.replayFeet) this.replayFeet.length=0;
      this.pending.forEach((input,i)=>{
        this.move(input,this.panelHistory?.[i]);
        if (this.replayFeet && this.draining && i<6) this.replayFeet.push({...this.position});
        if (this.handoff && i+1===this.handoff.steps) this.handoff.point={...this.position};
      });
    } finally {
      if (this.closedBatch) this.closedBatch=undefined;
    }
    const base = this.handoff?.point ?? this.position;
    const priorError=this.recovery && Math.hypot(this.offset.x,this.offset.y,this.offset.z);
    for (const axis of ['x','y','z']) this.offset[axis] += displayedBase[axis] - base[axis];
    const magnitude=Math.hypot(this.offset.x,this.offset.y,this.offset.z);
    if(this.walker.followPassy && !this.recovery && !handoffActive && !this.lastDisplay &&
       !this.handoffCorrection && !this.pending.length && count>0n &&
       Number.isFinite(previous.clearance) && Math.abs(previous.y-base.y)<=.03){
      const delta=previous.y-base.y;
      if(previous.support==='collider/passy-avenue' && magnitude<=.03){
        this.contactOffset=delta;
      }else if(previous.support==='collider/road' && Math.abs(previous.clearance)<=.03 &&
               magnitude<=.06 && delta*this.offset.y>0){
        // Keep ordinary smoothing until repeated road contact consumes the skin allowance.
        const excess=Math.max(0,Math.abs(this.offset.y)-.02);
        this.contactOffset=Math.sign(delta)*Math.min(excess,Math.abs(delta));
      }
    }
    const recovering=this.recovery && this.recoverWalk(priorPose,previous,priorError,magnitude,closedSincePrediction);
    if (magnitude > 1 && !recovering) {
      this.offset = {x:0,y:0,z:0};
      this.contactOffset=0;
      if (this.lastDisplay) this.lastDisplay=this.handoff ? {...base} : undefined;
    }
    if (!this.handoff && this.handoffCorrection && ((!recovering && magnitude>1) || magnitude<=this.handoffCorrection))
      this.handoffCorrection=undefined;
  }

  // A new grant can inherit at most one history. Only smooth plausible
  // flat walking discrepancies. A relocation still uses the normal reset.
  recoverWalk(priorPose,previous,priorError,magnitude,closedSincePrediction) {
    const age=Number(this.applied-this.recovery.start);
    const count=Number(this.applied-priorPose.applied);
    const stride=1.4*stepTime;
    const horizontal=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
    // A closed leaf can hold the view while the actor keeps walking.
    // A matching confirmation must not snap that accumulated separation
    // through the leaf just because it exceeds the initial history budget.
    const confirmed=this.lastDisplay && Math.hypot(this.position.x-previous.x,
      this.position.y-previous.y,this.position.z-previous.z)<=.002;
    const plausible=(count>0 || confirmed) && horizontal(this.lastPose,priorPose)<=count*stride+.002 &&
      horizontal(this.position,previous)<=2*count*stride+.002 &&
      Math.abs(this.lastPose.y-priorPose.y)<.01 && Math.abs(this.offset.y)<.01 &&
      (magnitude<=2*Math.min(age,48)*stride+.01 || (confirmed && magnitude<=priorError+.002));
    if (plausible && age<=48 && (magnitude>.18 || (closedSincePrediction && magnitude>.001))) {
      this.lastDisplay??=this.recovery.shown;
      this.handoffCorrection=.18;
    }
    // Finish an existing correction across the boundary without opening
    // another window. Ignore stale poses before reaching this method.
    const active=plausible && Boolean(this.lastDisplay) && (age<=48 || magnitude<=priorError+.002);
    if (!plausible || (age>=48 && !active)) this.recovery=undefined;
    return active;
  }

  // Only the display was clipped on the page. Carry its difference over
  // any intervening simulation or replay without moving the physical body.
  clipDisplay({recovery,display,pose},safe) {
    // The offered point might itself have retired the sweep. Never revive
    // it after a subsequent authoritative reset.
    if(this.recovery!==recovery && this.lastPose!==pose) return;
    this.recovery=recovery;
    this.lastDisplay=recovery.shown={...safe};
    for(const axis of ['x','y','z']) this.offset[axis]+=safe[axis]-display[axis];
    this.handoffCorrection=.18;
  }

  display(seconds) {
    let decay = Math.exp(-12 * seconds);
    // A long display pause must not spend the whole handoff offset in
    // one frame. Scale the correction vector, leaving new movement intact.
    if (this.handoffCorrection && seconds>0) {
      const length=Math.hypot(this.offset.x,this.offset.y,this.offset.z);
      if (length*(1-decay)>this.handoffCorrection) decay=1-this.handoffCorrection/length;
      if (!this.handoff && length*decay<=this.handoffCorrection) this.handoffCorrection=undefined;
    }
    const base=this.handoff?.point ?? this.position;
    this.contactOffset*=decay;
    const point = {...base};
    for (const axis of ['x','y','z']) {
      this.offset[axis] *= decay;
      point[axis] += this.offset[axis];
    }
    if (this.lastDisplay) {
      const safe=this.walker.sweepDisplay(this.lastDisplay,point);
      if (!seconds) return safe;
      if (safe!==point) {
        for (const axis of ['x','y','z']) this.offset[axis]=safe[axis]-base[axis];
      }
      this.lastDisplay=this.handoff || Math.hypot(this.offset.x,this.offset.y,this.offset.z)>.001
        ? {...safe} : undefined;
      if (this.recovery) {
        this.recovery.shown={...safe};
        if (!this.lastDisplay && this.applied-this.recovery.start>=48n) this.recovery=undefined;
      }
      return safe;
    }
    if (this.recovery && seconds>0) this.recovery.shown={...point};
    return point;
  }
}
