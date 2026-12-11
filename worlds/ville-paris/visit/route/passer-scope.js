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
        if(slot.baseline) {
          const a=row.pose.translation,b=slot.baseline.pose.translation;
          slot.speed=30*Math.hypot(a.x-b.x,a.z-b.z)/Number(row.tick-slot.baseline.tick);
        }
        slot.baseline=row;
        slot.received=clock();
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
