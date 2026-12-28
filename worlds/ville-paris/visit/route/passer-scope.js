// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Share an in-flight resource. A later admission may retry a previously failed fetch.
export function once(map,key,load) {
  if (!map.has(key)) {
    const value=load();
    map.set(key,value);
    if (value instanceof Promise) value.catch(()=>{if(map.get(key)===value) map.delete(key);});
  }
  return map.get(key);
}

export function appearance(look) {
  // Matches the native u64 wrapping selection, including seeds above JS's safe integer range.
  const pick=(n,k)=>Number((BigInt.asUintN(64,look*2654435761n+BigInt(k*97))>>7n)%BigInt(n));
  return {body:pick(2,1),tone:pick(2,2),hair:pick(5,3),top:pick(5,4),phase:pick(100,5)/100};
}

// The native remote walker bounds motion past its last sample to 100 ms.
export function strideSpeed(slot,now) {
  return now-slot.received<=100 ? slot.speed : 0;
}

// Count received horizontal travel, never extrapolated render frames. A newly
// admitted row establishes a baseline; removal/re-admission cannot make a step.
export function nearbyFootsteps() {
  const players=new Map();
  let suspended=false;
  function update(id,row,listenerPosition) {
    if(!row) {players.delete(id);return;}
    if(!row.player || row.tick===undefined || !row.pose?.translation) {players.delete(id);return;}
    let state=players.get(id);
    const p=row.pose.translation;
    if(!state) {
      players.set(id,{tick:row.tick,x:p.x,z:p.z,distance:0});
      return;
    }
    if(row.tick<=state.tick) return;
    const dx=p.x-state.x,dz=p.z-state.z,travel=Math.hypot(dx,dz),ticks=row.tick-state.tick;
    state.tick=row.tick;state.x=p.x;state.z=p.z;
    if(suspended) {state.distance=0;return;}
    // Large discontinuities and long gaps establish a fresh baseline silently.
    if(ticks>10 || travel>3) {state.distance=0;return;}
    state.distance+=travel;
    if(state.distance<.75) return;
    state.distance%=.75;
    // The stride exists only for this pose callback. Out-of-range or failed
    // emissions are discarded instead of waiting for another actor's callback.
    if(!listenerPosition) return;
    if(Math.hypot(p.x-listenerPosition.x,p.y-listenerPosition.y,p.z-listenerPosition.z)>12) return;
    return {id,pose:row.pose,speed:Math.max(.2,Math.min(5,30*travel/Number(ticks)))};
  }
  function reset() {for(const state of players.values()) state.distance=0;}
  function suspend(value) {suspended=Boolean(value);reset();}
  return {update,reset,suspend,clear(){players.clear();},get size(){return players.size;}};
}

// D-273. Advance in the same space as the rendered player root. Walk_Loop
// moves 0.979 m/s for 40 frames at 30 Hz. Its right shoe descends first.
const walkCycle=.979*40/30;
const runCycle=2*1.59;
export function cycle(speed) { return speed>2.5?runCycle:walkCycle; }

export function stepProgress(slot) {
  const hit=slot.landing;
  if(hit && slot.baseline?.tick>=hit.tick) {
    slot.landing=undefined;
    const a=slot.baseline.pose.translation,b=hit.pose.translation;
    const delta=Math.hypot(a.x-b.x,a.z-b.z);
    if(slot.baseline.tick-hit.tick<3n && delta<.5)
      slot.phase=((hit.sequence%2)*.5+delta/cycle(hit.speed))%1;
  }
  return slot.phase??0;
}

// Root positions are freshly copied from the packet on every draw.
// Never accumulate this displacement or advance the regional step cursor.
export function presentPlayer(slot,position,now) {
  const phase=stepProgress(slot);
  const motion=slot.motion;
  if(!motion) return phase;
  // Do not anticipate the next footfall. During the walk's first
  // support sample the incoming heel can still be above the ground.
  const length=cycle(slot.speed),within=phase%.5;
  let horizon=1/30;
  if(motion.steady) {
    // Stop short of the incoming heel, even through a silent outage.
    horizon=Math.min(.05,Math.max(0,.48-within)*length/slot.speed);
  } else if(within+slot.speed/(30*length)>=.5 || (slot.speed<=2.5 && within===0)) return phase;
  const seconds=Math.min(horizon,Math.max(0,now-slot.received)*.001,horizon*4/slot.speed);
  position.x+=motion.x*seconds;
  position.z+=motion.z*seconds;
  return (phase+slot.speed*seconds/length)%1;
}

export function clipPhase(progress,jog) {
  if(jog) {
    // Jog_Fwd_Loop moves 5.919 m/s while the shoe is down. Spend the
    // extra clip time in flight, with matching rates at both ends.
    const half=2*progress,side=Math.floor(half);
    const distance=(half-side)*runCycle/2;
    const nominal=5.919*28/30;
    const swing=Math.max(0,(distance-1)/(runCycle/2-1));
    const extra=(.5-runCycle/(2*nominal))*swing*swing*(3-2*swing);
    return (.027+side*.5+distance/nominal+extra)%1;
  }
  // At phase zero the foot has already rolled down. Start the descent
  // just before the low band, on the frame of the regional crossing.
  return (progress+.946)%1;
}

export function passerScope(prepare,enter,leave,report,clock=()=>performance.now()) {
  const slots=new Map();
  function update(id,row) {
    let slot=slots.get(id);
    if(slot && (!row || row.look!==slot.row.look || row.player!==slot.row.player)) {
      if(slot.instance) leave(slot.instance);
      slots.delete(id); slot=null;
    }
    if(!row) return;
    if(slot) {
      // The SDK may retain a newer datagram transform across an older full snapshot.
      // A non-motion refresh cannot move the velocity baseline or renew its age.
      if(row.tick!==undefined && (!slot.baseline || row.tick>slot.baseline.tick)) {
        const received=clock();
        if(slot.baseline) {
          const a=row.pose.translation,b=slot.baseline.pose.translation;
          const travel=Math.hypot(a.x-b.x,a.z-b.z);
          const rate=30/Number(row.tick-slot.baseline.tick);
          slot.speed=rate*travel;
          const previous=slot.motion;
          slot.motion=undefined;
          if(row.regional) {
            if(travel>3 || row.tick-slot.baseline.tick>10n) {
              slot.speed=0;
              slot.phase=0;
              slot.landing=undefined;
            } else {
              slot.phase=((slot.phase??0)+travel/cycle(slot.speed))%1;
              if(slot.speed>.2 && slot.speed<=4.001 && row.tick-slot.baseline.tick<=2n) {
                const x=(a.x-b.x)*rate,z=(a.z-b.z)*rate;
                // Two consecutive velocities agree to within 1 cm/s.
                const steady=slot.speed>2.5 && received-slot.received<=100 && !!previous &&
                  Math.hypot(previous.x-x,previous.z-z)<.01;
                slot.motion={x,z,steady};
              }
            }
          }
        }
        slot.baseline=row;
        slot.received=received;
      }
      slot.row=row.tick!==undefined && row.tick<slot.baseline?.tick ? {...row,tick:slot.baseline.tick} : row;
      return;
    }
    slot={row,baseline:row.tick===undefined ? undefined : row,speed:0,received:clock()};
    slots.set(id,slot);
    prepare(appearance(row.look)).then(make=>{
      if(slots.get(id)!==slot) return;
      slot.instance=make();
      enter(id,slot);
    }).catch(e=>{if(slots.get(id)===slot) report(e);});
  }
  return {slots,update,clear(){for(const id of slots.keys()) update(id);}};
}
