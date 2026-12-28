// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {components, types, v0} from '@osage/sdk';
import {create, fromBinary, toBinary} from '@bufbuild/protobuf';

const playerType='paris.tag_player/1', gateType='paris.tag_gate/1';
const maxId=(1n<<64n)-1n;
const point=p=>p && [p.x,p.y,p.z].every(Number.isFinite);
const encode=bytes=>btoa(String.fromCharCode(...bytes));
const decode=text=>Uint8Array.from(atob(text),c=>c.charCodeAt(0));
const uint=s=>typeof s==='string' && /^(0|[1-9][0-9]{0,19})$/.test(s) && BigInt(s)<=maxId;

// A reliable world marker closes the set of visible entities for a tick. The
// accompanying stamped poses can arrive on either side of that marker.
export function displayFrames() {
  let marker, ready;
  let generation = 0;
  function invalidate() { generation++; ready=undefined; marker=undefined; }
  const fresh=(image,now)=>image && now-image.assembledAt<200;
  const poses = new Map();
  return {
    membershipChanged:invalidate,
    forget(id) { poses.delete(id); },
    pose(id, value) {
      if (value?.complete && value.pose?.translation) poses.set(id, value);
      else if (poses.delete(id)) invalidate();
    },
    mark(value) { if (value?.complete) marker=value; else invalidate(); },
    assemble(members, now) {
      if (!marker?.complete || !marker.tick || ready?.tick===marker.tick) return;
      const objects=new Map();
      for (const [id, member] of members) {
        const pose=poses.get(id);
        if (pose?.tick!==marker.tick) return;
        objects.set(id,{...member, transform:pose.pose});
      }
      ready={tick:marker.tick, objects, generation, assembledAt:now};
    },
    current(now) { return fresh(ready,now) ? ready : undefined; },
    selectable(frame,now) { return ready && frame.generation===generation && fresh(frame,now); },
  };
}

export function sportingVisit(world,session,type,notify) {
  const player=type('paris.v1.TagPlayer'), gate=type('paris.v1.TagGate');
  const attempt=type('paris.v1.TagAttempt'), result=type('paris.v1.TagResult');
  if (!world.typeId(playerType) || !world.typeId(gateType) || !player || !gate || !attempt || !result) return;
  const identity=session.welcome.identity;
  const displayType='paris.tag_display/1';
  const regional=world.typeId(displayType) ? displayFrames() : undefined;
  const display=regional && type('paris.v1.TagDisplay'), worldSchema=regional && type('paris.v1.World');
  const objects=new Map();
  let worldId;
  let key, sequence=0n, pending, sent=false, mine, state, tick=0n, message='', last;
  function save(n,op) {
    sessionStorage.setItem(key,JSON.stringify({sequence:String(n),pending:op??null}));
  }
  function open(gateway,digest) {
    if (identity?.level<v0.AssuranceLevel.A1 || !identity?.perWorldId) return;
    try {
      key='osage.paris-tag/1/'+JSON.stringify([gateway,identity.perWorldId,digest]);
      const raw=sessionStorage.getItem(key);
      if (raw!==null) {
        const data=JSON.parse(raw);
        if (!uint(data.sequence)) throw Error();
        sequence=BigInt(data.sequence);
        if (data.pending!==null) {
          const op=data.pending;
          if (!uint(op?.actor) || BigInt(op.actor)===0n || typeof op.bytes!=='string' || op.bytes.length>344) throw Error();
          const frozen=fromBinary(attempt,decode(op.bytes));
          if (!sequence || frozen.sequence!==sequence || !frozen.epoch || !frozen.viewTick ||
              !point(frozen.origin) || !point(frozen.direction)) throw Error();
          pending=op;
          message='Action à vérifier après reconnexion.';
        }
      }
    } catch {key=undefined; message='Journal de jeu indisponible.';}
    notify();
  }
  function update(events,envelope) {
    if (!events.length) return;
    const before=state;
    if (events.some(e=>e.kind!=='changed' || e.typeName===types.controller)) mine=identity?.perWorldId ? world.controlledBy(identity.perWorldId) : undefined;
    const msg=envelope.message;
    if (msg.case==='state' && msg.value.tick>tick) tick=msg.value.tick;
    if (msg.case==='entityEnter' && msg.value.snapshotTick>tick) tick=msg.value.snapshotTick;
    for (const event of events) {
      const id=event.entity;
      if (regional && event.kind==='entered' && world.get(id,'paris.world/1',worldSchema)) worldId=id;
      if (regional && id===worldId) {
        if (event.kind==='left' || event.kind==='entered') regional.mark(undefined);
        if (event.kind==='changed' && event.typeName===displayType) regional.mark(world.get(id,displayType,display));
        continue;
      }
      if (regional && event.kind==='changed' && ![displayType,playerType,gateType].includes(event.typeName)) continue;
      const p=world.get(id,playerType,player), g=world.get(id,gateType,gate);
      const existing=objects.has(id);
      if (regional) {
        if (p || g?.halfExtents) {
          objects.set(id,{player:p,gate:g});
          if (event.kind==='entered' || event.typeName===displayType) regional.pose(id,world.get(id,displayType,display));
        } else {
          regional.forget(id);
          objects.delete(id);
        }
        if (existing!==objects.has(id) || (existing && event.kind==='entered')) regional.membershipChanged();
      } else {
        const t=(p || g) && world.get(id,types.transform,components.TransformSchema);
        if (t?.translation && (p || g?.halfExtents)) objects.set(id,{player:p,gate:g,transform:t});
        else objects.delete(id);
      }
    }
    if (regional) regional.assemble(objects,performance.now());
    state=objects.get(mine)?.player;
    if (before?.timesTagged!==state?.timesTagged || before?.lastTagRevision!==state?.lastTagRevision ||
        before?.epoch!==state?.epoch || before?.lastActionRevision!==state?.lastActionRevision) notify();
  }
  function send(frame, doorId, bollardId) {
    if (!key || sent) return;
    const next=pending ? sequence : sequence+1n;
    if (next>=maxId || maxId-next===doorId || maxId-next===bollardId) {message='Une autre action doit être confirmée.'; notify(); return;}
    if (!pending) {
      if (!state || !mine || frame?.actor!==mine || frame.epoch!==state.epoch || !frame.tick ||
          !point(frame.origin) || !point(frame.direction)) return;
      if (regional && !regional.selectable(frame,performance.now())) return;
      const bytes=toBinary(attempt,create(attempt,{epoch:state.epoch,sequence:next,viewTick:frame.tick,
        origin:frame.origin,direction:frame.direction}));
      const op={actor:String(mine),bytes:encode(bytes)};
      try {save(next,op);} catch {message='Envoi suspendu, journal de jeu indisponible.'; notify(); return;}
      sequence=next; pending=op;
    }
    sent=true; last=undefined; message='Tag en attente…';
    notify();
    try {session.send({case:'actionRequest',value:{requestId:maxId-sequence,target:BigInt(pending.actor),
      action:'paris.tag/1',arguments:decode(pending.bytes)}});}
    catch {sent=false; message='Envoi interrompu. Vérifiez le résultat après reconnexion.'; notify();}
  }
  function receive(response) {
    if (!sent || !pending || maxId-sequence!==response.requestId) return false;
    if (response.status===v0.ActionStatus.PENDING_APPROVAL) {
      message='Tag en attente d’approbation…'; notify(); return true;
    }
    if (response.status===v0.ActionStatus.OK) {
      const r=fromBinary(result,response.result);
      const label=['','Tag réussi','Porte de jeu interposée','Aucun joueur touché'][r.decision];
      if (!label || !r.revision || !r.commitTick ||
          (r.decision===1)!==Boolean(r.target)) throw Error('Résultat de tag invalide.');
      last=r; message=label+' · révision '+r.revision;
    } else message=response.reason || 'Résultat à vérifier.';
    sent=false;
    if (response.status===v0.ActionStatus.OK || response.status===v0.ActionStatus.REJECTED) {
      try {save(sequence,null); pending=undefined;}
      catch {key=undefined; message+=' · Journal de jeu indisponible.';}
    }
    notify();
    return true;
  }
  return {open,update,send,receive,regional:Boolean(regional),
    displayed(){return regional ? regional.current(performance.now()) : {tick,objects};},
    get actor(){return mine;},get epoch(){return state?.epoch;},get tick(){return tick;},
    get waitingId(){return sent ? maxId-sequence : undefined;},
    status(){return {state,pending:Boolean(pending),sent,canWrite:Boolean(key),message,last};}};
}
