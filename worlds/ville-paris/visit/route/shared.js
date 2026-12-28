// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {components, connect, hello, RefusedError, types, v0, withIdentity, World} from '@osage/sdk';
import {create, createFileRegistry, equals, fromBinary, toBinary} from '@bufbuild/protobuf';

import {weatherCycle} from './regional-weather.js';
import {physicalRows} from './road-pose.js';
import {roadMotor,roadAudio,roadPassages,roadFootfalls,remoteWalker} from './road-audio.js';
import {hex} from './content.js';
import {DoorPanelState} from './door-motion.js';
import {bollardSession} from './bollard-session.js';
import {sportingVisit} from './tag.js';
export {openContent} from './content.js';

const doorId = 'grenelle-door';
const doorType = 'paris.door/1';
const worldType = 'paris.world/1';
// sessionStorage survives a reload of this tab. Only authenticated writers need a journal.
function writerJournal(gateway, identity, digest) {
  const key = 'osage.grenelle-door/1/'+JSON.stringify([gateway, identity, digest]);
  const storage = globalThis.sessionStorage;
  const raw = storage.getItem(key);
  const saved = raw === null
    ? {incarnation:crypto.randomUUID(), sequence:'0', pending:null}
    : JSON.parse(raw);
  const uint64 = value => typeof value === 'string' && /^(0|[1-9][0-9]{0,19})$/.test(value) &&
    BigInt(value) <= 0xffffffffffffffffn;
  if (typeof saved.incarnation !== 'string' || !saved.incarnation.length || saved.incarnation.length > 128 ||
      !uint64(saved.sequence) || (saved.pending !== null &&
       (typeof saved.pending?.open !== 'boolean' || !uint64(saved.pending.expectedRevision) ||
        (saved.pending.entity !== undefined && !uint64(saved.pending.entity)) ||
        (saved.pending.expectedOwnerEpoch !== undefined && !uint64(saved.pending.expectedOwnerEpoch)) || saved.sequence === '0'))) {
    throw Error('Journal de la porte invalide.');
  }
  const c=saved.confirmation;
  if (c != null && (!uint64(c.entity) || !uint64(c.revision) || typeof c.open!=='boolean' ||
      (c.ownerEpoch!==undefined && !uint64(c.ownerEpoch)))) throw Error('Reçu de porte invalide.');
  return {
    confirmation:c && {...c,entity:BigInt(c.entity),revision:BigInt(c.revision),
      ownerEpoch:c.ownerEpoch===undefined ? undefined : BigInt(c.ownerEpoch)},
    incarnation:saved.incarnation, sequence:BigInt(saved.sequence),
    pending:saved.pending && {entity:saved.pending.entity===undefined ? undefined : BigInt(saved.pending.entity),requestId:BigInt(saved.sequence),open:saved.pending.open,expectedRevision:BigInt(saved.pending.expectedRevision),
      expectedOwnerEpoch:saved.pending.expectedOwnerEpoch === undefined ? undefined : BigInt(saved.pending.expectedOwnerEpoch)},
    save(sequence, pending, confirmation) {
      storage.setItem(key, JSON.stringify({incarnation:saved.incarnation,sequence:sequence.toString(),
        confirmation:confirmation && {entity:String(confirmation.entity),open:confirmation.open,revision:String(confirmation.revision),
          ownerEpoch:confirmation.ownerEpoch?.toString(),ownerRegion:confirmation.ownerRegion},
        pending:pending ? {entity:pending.entity?.toString(),open:pending.open,expectedRevision:pending.expectedRevision.toString(),
          expectedOwnerEpoch:pending.expectedOwnerEpoch?.toString()} : null}));
    },
  };
}

// The SDK may hold an independent record until its matching entry.
// Pair by envelope identity, even for equal values across admissions.
// Never retain payloads or let observation decide whether to deliver.
export function privateOpeningTiming(){
  const reads=new WeakMap();
  return {
    observe(envelope,timing){
      if(timing.lane!=='independent' || envelope.message.case!=='componentChanged')return;
      const {start,end,readUnixMs,decodedUnixMs}=timing;
      reads.set(envelope,{start,end,readUnixMs,decodedUnixMs});
    },
    take(envelope){
      const read=reads.get(envelope);
      reads.delete(envelope);
      return read;
    },
  };
}

export function joinVisit(gateway, transport, credential, report, openSession=connect, {compactDisplay=false,projectedDisplay=false,datagramReadAhead=false,onPrivateOpening,tracePrivateOpening=false,walkAuthority}={}) {
  const initial = Promise.withResolvers();
  let active, state, target, pending, confirmation, sent = false, sequence = 0n, message = '';
  let digest, sceneReady = false, stopped = false, contentReady = false, reloadRequired = false, credentialRejected = false, sessionDigest;
  let tagListener, walkerListener, bollardListener, impactListener, stepListener, vehicleKey, vehicleListener, followerListener;
  const tagView=()=>tagListener?.(active?.tag,Boolean(active));
  let wetListener,lastWet,rainListener,lastRainTick,cloudListener,lastCloud;
  function notifyWetness(){
    if(!wetListener || !digest || sessionDigest!==digest)return;
    const frame=active?.weather?.(),wet=frame?.wetness;
    if(cloudListener && frame && frame.cloud!==lastCloud){
      lastCloud=frame.cloud;
      cloudListener(lastCloud);
    }
    // Surface water may be constant while drops are still moving.
    const rainTick=frame?.rainMmH>0 ? frame.tick : undefined;
    if(rainListener && rainTick!==lastRainTick){
      lastRainTick=rainTick;
      rainListener();
    }
    if(wet!==undefined && wet!==lastWet){
      lastWet=wet;
      wetListener(wet);
    }
  }
  let actor, lastWalkPose, walkListener, supportsWalk = false;
  function setWalk(next, pose, preparedUs) {
    if (active && actor !== next) {
      active.walkGrant = next === undefined ? undefined : Symbol();
      active.authorityScope = undefined;
      active.walkPair = undefined;
    }
    actor = next;
    lastWalkPose = pose;
    walkListener?.(actor, pose, preparedUs);
  }
  // A receipt certifies a write, while only a replicated component changes the rendered hinge.
  function actionState() {
    if (state && confirmation?.entity===target &&
        (confirmation.revision>state.revision && (state.ownerEpoch===undefined || confirmation.ownerEpoch>=state.ownerEpoch) ||
         confirmation.revision===state.revision && confirmation.ownerEpoch>state.ownerEpoch)) return confirmation;
    return state;
  }
  function view() {
    const ready = Boolean(active && sessionDigest === digest && digest && sceneReady && state);
    const confirmed = ready && confirmation?.entity===target ? confirmation : undefined;
    const mismatched = pending?.entity!==undefined && target!==undefined && pending.entity!==target;
    report({state:ready ? state : undefined, entity:ready ? target : undefined, confirmation:confirmed,
      actionOpen:ready ? actionState().open : undefined, sceneBehind:Boolean(confirmed && confirmed.revision>state.revision),
      pending:Boolean(pending), receipt:ready && pending && !sent,
      message:mismatched ? 'La dernière action concerne une autre porte.' : message, reloadRequired, credentialRejected,
      observer:ready && active.observer, writable:ready && active.writable,
      roadRecovery:active?.roadRecovery, roadImpacts:active?.roadImpacts, doorAvailable:active?.doorAvailable, enabled:ready && !sent && !mismatched && active.writable,
      transport:active?.session.transport, digest:reloadRequired ? undefined : digest});
  }
  function submit() {
    if (!active?.writable || !target || !state || sent || !sceneReady || sessionDigest !== digest || !digest) return;
    if (pending?.entity!==undefined && pending.entity!==target) return;
    if ([active.tag?.waitingId,active.bollard?.pending].includes(pending?.requestId ?? sequence+1n)) {
      message = 'Attendez le résultat du tag.'; view(); return;
    }
    if (!pending) {
      const known = actionState();
      const next = {entity:target, requestId:sequence + 1n, open:!known.open, expectedRevision:known.revision, expectedOwnerEpoch:known.ownerEpoch};
      try {
        active.journal.save(next.requestId, next, confirmation);
      } catch {
        message = 'Envoi suspendu. Le journal de cet onglet est indisponible.';
        view();
        return;
      }
      sequence = next.requestId;
      pending = next;
    }
    // Older tab journals did not record the entity. Bind their first explicit retry.
    if (pending.entity===undefined) {
      try {
        const bound={...pending,entity:target};
        active.journal.save(sequence,bound,confirmation);
        pending=bound;
      } catch {
        message='Envoi suspendu. Le journal de cet onglet est indisponible.'; view(); return;
      }
    }
    const args = create(active.setSchema, {id:doorId, open:pending.open, expectedRevision:pending.expectedRevision,
      incarnation:active.journal.incarnation,expectedOwnerEpoch:pending.expectedOwnerEpoch});
    try {
      active.session.send({case:'actionRequest', value:{requestId:pending.requestId,target,
        action:'paris.door.set/1',arguments:toBinary(active.setSchema,args)}});
      sent = true;
      message = 'Confirmation en attente';
    } catch {
      message = 'Envoi interrompu. Vérifiez le résultat après reconnexion.';
    }
    view();
  }
  function fail(error) {
    stopped = true;
    sceneReady = false;
    state = target = pending = undefined;
    reloadRequired = contentReady;
    credentialRejected = error instanceof RefusedError && error.reason === v0.GoodbyeReason.UNAUTHENTICATED;
    if (credentialRejected) {
      const diagnostic = error.message;
      const detail = / expired$/.test(diagnostic) ? ' Ce jeton a expiré.'
        : / lifetime too long$/.test(diagnostic) ? ' La durée du jeton dépasse la limite acceptée.' : '';
      message = 'Justificatif refusé par la passerelle.' + detail;
    } else message = error.message;
    if (!contentReady) initial.reject(error);
    view();
  }
  async function run() {
    let greeting = hello('grenelle-web', '0.1', v0.Role.PLAYER, v0.Tier.T1_MINIMAL);
    let duplicateDeadline;
    if (credential) greeting = withIdentity(greeting, credential);
    if (projectedDisplay) greeting.capabilities.projectedTransformSource='paris.tag_display/1';
    const privateType='paris.private_opening/1';
    if (onPrivateOpening) greeting.capabilities.independentComponents=[privateType];
    if (compactDisplay) greeting.capabilities.suffixComponents=['paris.tag_display/1'];
    while (!stopped) {
      let session, unsubscribe;
      try {
        const timing=onPrivateOpening && tracePrivateOpening ? privateOpeningTiming() : undefined;
        session = await openSession(gateway, greeting, {transport,...(datagramReadAhead && {datagramReadAhead}),
          ...(timing && {onReliableFrame:timing.observe})});
        duplicateDeadline = undefined;
        if (stopped) break;
        const {welcome} = session;
        const descriptors = welcome.schemas?.descriptors;
        const parisFile = descriptors?.file.find(f => f.package === 'paris.v1');
        if (!parisFile) throw Error('Le monde ne décrit pas la visite de Paris.');
        const registry = createFileRegistry(parisFile, name => descriptors.file.find(f => f.name === name));
        const type = name => registry.getMessage(name);
        const doorSchema = type('paris.v1.DoorState'), setSchema = type('paris.v1.DoorSet'), worldSchema = type('paris.v1.World');
        const world = new World(welcome);
        // Optional per connection. A gateway without these types still
        // supplies ordinary walking poses and accepts numbered commands.
        let authorityId, sample;
        if (walkAuthority && welcome.sessionId) {
          const type=welcome.schemas.types.find(t=>t.name===walkAuthority.typeName);
          if (type?.id && type.messageType===walkAuthority.schema.typeName) {
            authorityId=type.id;
            const candidate=walkAuthority.sample;
            const row=candidate && welcome.schemas.types.find(t=>t.name===candidate.typeName);
            if (row?.id && row.id!==authorityId && row.messageType===candidate.schema.typeName)
              sample=candidate;
          }
        }
        let privateId,privateSchema;
        if(onPrivateOpening){
          privateId=world.typeId(privateType);
          const file=descriptors.file.find(f=>f.package==='paris.notice.v1');
          if(!file || !privateId || !welcome.independentComponents.includes(privateId))
            throw Error('Canal de marche privé indisponible.');
          privateSchema=createFileRegistry(file,()=>undefined).getMessage('paris.notice.v1.PrivateOpening');
          if(!privateSchema)throw Error('Schéma de marche privé indisponible.');
        }
        const doorReplica=new DoorPanelState();
        const doorAvailable=Boolean(doorSchema && setSchema && world.typeId(doorType));
        if (!worldSchema || !world.typeId(worldType)) {
          throw Error('Le monde ne fournit pas les composants de la visite.');
        }
        const identity = welcome.identity;
        const stepSchema = type('paris.v1.WalkSteps'), poseSchema = type('paris.v1.WalkPose');
        const stepId = world.typeId('paris.walk_steps/1'), poseType = 'paris.walk_pose/1';
        let mine;
        supportsWalk = Boolean(stepSchema && poseSchema && stepId && world.typeId(poseType) && identity?.perWorldId);
        const observer = !(identity?.perWorldId && identity.level >= v0.AssuranceLevel.A1);
        active = {session, doorAvailable, setSchema, stepSchema, stepId, observer, writable:false, journal:null};
        const signalType='paris.passy_signal/1';
        const signalSchema=world.typeId(signalType) && type('paris.v1.PassySignal');
        const vehicleType='paris.road_vehicle/1';
        const vehicleSchema=world.typeId(vehicleType) && type('paris.v1.RoadVehicle');
        // One verified vehicle role. Pin its entity for the duration of membership.
        const soundSchema=type('paris.v1.RoadSound');
        const motor=roadMotor(world,soundSchema);
        const followerMotors=new Map();
        let vehicle;
        const followers=new Map();
        active.clearFollowers=()=>{
          for(const slot of followers.values())followerListener?.(slot);
          followers.clear();
          followerMotors.clear();
        };
        active.vehicleUpdate=(id)=>{
          if (!vehicleListener || !vehicleSchema || !digest || sessionDigest!==digest) return;
          const marker=world.get(id,vehicleType,vehicleSchema);
          if(signalSchema && followerListener){
            const prior=followers.get(id);
            const slot=marker && Number(marker.id.slice(-1));
            const valid=slot>=1 && slot<=7 && marker.id===vehicleKey+'/passy/'+slot;
            if(prior && (!valid || prior!==slot)){
              followers.delete(id);
              followerMotors.delete(id);
              followerListener(prior);
            }
            if(valid){
              if(prior!==slot && [...followers.values()].includes(slot))return;
              followers.set(id,slot);
              const pose=world.get(id,types.transform,components.TransformSchema);
              if(!followerMotors.has(id))followerMotors.set(id,roadMotor(world,soundSchema));
              followerListener(slot,pose && {id,pose,motor:followerMotors.get(id)?.(id)});
              return;
            }
          }
          if(vehicle!==undefined && vehicle!==id)return;
          if (!marker || marker.id!==vehicleKey) {
            if (vehicle===id) {vehicle=undefined;motor?.(undefined);vehicleListener(undefined);}
            return;
          }
          vehicle=id;
          const pose=world.get(id,types.transform,components.TransformSchema);
          const crossing=signalSchema?world.get(id,signalType,signalSchema):undefined;
          vehicleListener(pose && {id,pose,observer,motor:motor?.(id),crossing});
        };
        active.vehicleSnapshot=()=>{
          if(vehicleListener && vehicleSchema) for(const id of world.entities()) active.vehicleUpdate(id);
        };
        const walkerSchema = type('paris.v1.Walker');
        const contacts=roadAudio(world,descriptors.file);
        active.roadImpacts=Boolean(contacts);
        const footfalls=roadFootfalls(world,descriptors.file);
        active.footfalls=Boolean(footfalls);
        const connection=active;
        roadPassages(world,descriptors.file,doorSchema)?.then(graph=>{
          if(active===connection) connection.passages=graph;
        }).catch(error=>console.warn('Acoustique des passages indisponible',error));
        const physical=physicalRows(world,descriptors.file);
        active.roadRecovery=Boolean(physical) && !observer;
        active.walkers = new Set();
        active.updateWalker = (id,tick) => {
          const walker = walkerSchema && world.get(id,'paris.walker/1',walkerSchema);
          // Sporting visits already draw other players at their certified display tick.
          const owner = walker && !walker.passerBy && !active.tag &&
            world.get(id,types.controller,components.ControllerSchema)?.perWorldId;
          const player = Boolean(owner && owner !== identity?.perWorldId);
          const pose = (walker?.passerBy || player) && world.get(id,types.transform,components.TransformSchema);
          if (pose?.translation) {
            active.walkers.add(id);
            walkerListener?.(id,{look:walker.look,pose,tick,player,regional:player && active.footfalls,physical:walker.passerBy ? physical?.read(id) : undefined});
          } else if (active.walkers.delete(id)) walkerListener?.(id);
        };
        active.walkerSnapshot = () => {
          if (walkerListener && digest && sessionDigest===digest)
            for (const id of world.entities()) active.updateWalker(id,world.tick);
        };
        active.tag = sportingVisit(world,session,type,tagView);
        active.bollard = bollardSession(world,session,type,row=>bollardListener?.(row));
        // A walk-only visit needs both explicitly requested private lanes.
        const pairedWalk=supportsWalk && !observer && world.typeId(types.controller) && authorityId && sample;
        if (!doorAvailable && !active.tag && !active.bollard && !pairedWalk && !(observer && vehicleSchema)) throw Error('Le monde ne fournit pas les composants de la visite.');
        tagView();
        pending = undefined;
        message = 'Lecture de l’état du monde';
        view();
        // Bind a reliable companion entry only to the controller already
        // installed at receipt. Never adopt an old replica on a later grant.
        function readAuthority(events,m) {
          if (!authorityId || !actor || observer || !active.walkGrant) return;
          const {typeName,schema}=walkAuthority;
          const current=active.authorityScope;
          const event=events.find(e=>e.entity===m.value?.entity &&
            (e.kind!=='changed' || e.typeName===typeName));
          if (!event || event.entity===actor) return;
          const enter=event.kind==='entered' && m.case==='entityEnter';
          if (!enter && (event.entity!==current?.entity ||
              (m.case!=='componentChanged' && m.case!=='entityLeave'))) return;
          const binding={actor,walkGrant:active.walkGrant};
          // World keeps a newer datagram over an older snapshot. Membership
          // comes from World, but authority must come from the reliable bytes.
          const component=enter ? m.value.components.find(c=>c.type===authorityId) :
            m.case==='componentChanged' && !m.value.removed && m.value.component;
          const value=component && fromBinary(schema,component.value);
          if (!value || value.actor!==actor || value.session!==welcome.sessionId) {
            if (event.entity===current?.entity) {
              active.authorityScope=undefined;
              active.walkPair=undefined;
              walkAuthority.remove({...binding,scope:current,
                outOfScope:m.case==='entityLeave' && m.value.reason===v0.LeaveReason.OUT_OF_SCOPE});
            }
            return;
          }
          const scope=enter ? Object.freeze({entity:event.entity,snapshotTick:m.value.snapshotTick}) : current;
          const {epoch,home,firstTick}=value;
          if (walkAuthority.decision({...binding,scope,enter,epoch,home,firstTick})) {
            active.authorityScope=scope;
            active.walkPair=home && sample ?
              {binding,scope,epoch,firstTick,consumed:0n} : undefined;
          }
        }
        // Public execution has already reached the walk listener. Keep only
        // the latest accepted value on each lane, local to this decision.
        function pairWalk(events,m) {
          const pair=active.walkPair;
          if (!pair) return;
          const poseChanged=events.some(e=>e.entity===actor && (e.kind==='entered' || e.typeName===poseType));
          if (poseChanged) pair.position=undefined;
          if (m.case!=='state') return;
          const {tick}=m.value;
          if (tick<=pair.consumed || tick<=pair.scope.snapshotTick || tick<pair.firstTick) return;
          if (poseChanged && lastWalkPose) pair.position={tick,applied:lastWalkPose.applied};
          if (events.some(e=>e.entity===pair.scope.entity && e.typeName===sample.typeName)) {
            let value;
            try { value=world.get(pair.scope.entity,sample.typeName,sample.schema); }
            catch { return; } // A malformed optional sample cannot cancel an acknowledgement.
            if (value?.actor===actor && value.session===welcome.sessionId && value.generation===pair.epoch &&
                value.tick===tick && value.tail>value.applied && value.tail-value.applied<=48n)
              pair.hint=value;
          }
          const {position,hint}=pair;
          if (!position || !hint || position.tick!==hint.tick || position.applied!==hint.applied) return;
          pair.consumed=position.tick;
          pair.position=pair.hint=undefined;
          sample.accept({...pair.binding,scope:pair.scope,epoch:pair.epoch,...position,tail:hint.tail});
        }
        unsubscribe = session.onMessage(envelope => {
          if (stopped || active?.session!==session) return;
          try {
            const m = envelope.message;
            if (m.case === 'actionResult' && active.bollard?.receive(m.value)) return;
            if (m.case === 'actionResult' && active.tag?.receive(m.value)) return;
            if (m.case === 'actionResult' && sent && pending && m.value.requestId === pending.requestId) {
              if (m.value.status === v0.ActionStatus.OK) {
                const confirmed = fromBinary(doorSchema, m.value.result);
                if (confirmed.id !== doorId || confirmed.open !== pending.open ||
                    confirmed.revision < pending.expectedRevision || confirmed.revision > pending.expectedRevision+1n) {
                  throw Error('Le reçu ne correspond pas à la commande de porte.');
                }
                confirmation = {entity:pending.entity, open:confirmed.open, revision:confirmed.revision,
                  ownerEpoch:confirmed.ownerEpoch, ownerRegion:confirmed.ownerRegion};
                message = 'Confirmé';
              } else {
                message = m.value.reason || 'Action refusée';
              }
              if (m.value.status !== v0.ActionStatus.UNKNOWN) {
                pending = undefined;
                try {active.journal.save(sequence, null, confirmation);}
                catch {
                  active.writable = false;
                  message += ' · Impossible de mettre à jour le journal de cet onglet.';
                }
              }
              sent = false;
              view();
            }
            // The SDK listener only receives changes for an admitted entity.
            // Observe delivery without modifying the walk grant or door replica.
            if(privateSchema && m.case==='componentChanged' && m.value.component?.type===privateId &&
               !m.value.removed){
              const at=performance.timeOrigin+performance.now();
              const value=fromBinary(privateSchema,m.value.component.value), n=value.notice;
              if(!n || n.session!==welcome.sessionId || value.actor!==actor || n.door!==target ||
                 m.value.entity===actor || m.value.entity===target || m.value.projectsTransform)
                throw Error('Notification de marche incohérente.');
              onPrivateOpening({at,...(timing && {independent:timing.take(envelope)??null}),entity:m.value.entity,actor,session:n.session,door:n.door,epoch:n.ownerEpoch,
                revision:n.openRevision,restart:n.restart,tail:n.tail,admittedUs:n.admittedUs,applied:lastWalkPose?.applied});
            }
            const events = world.apply(envelope);
            active.passages?.update(events);
            footfalls?.(events,(id,hit)=>{
              if(!sceneReady || !digest || sessionDigest!==digest || active.tag) return;
              if(remoteWalker(world,id,walkerSchema,identity?.perWorldId)) stepListener?.(id,hit);
            });
            const physicalUpdates=physical?.update(events);
            contacts?.(events,hit=>{
              if (sceneReady && digest && sessionDigest===digest) impactListener?.(hit);
            });
            if(vehicleListener && vehicleSchema) {
              const changed=new Set();
              for(const event of events)if(event.kind!=='changed' || event.typeName===vehicleType ||
                event.typeName===signalType || ((event.entity===vehicle || followers.has(event.entity)) &&
                (event.typeName===types.transform || event.typeName==='paris.road_sound/1')))changed.add(event.entity);
              for(const id of changed)active.vehicleUpdate(id);
            }
            active.tag?.update(events,envelope);
            active.bollard?.update(events);
            if (walkerListener && digest && sessionDigest===digest) {
              const updated = new Set(events.filter(e=>e.kind!=='changed' || e.typeName==='paris.walker/1' ||
                e.typeName===types.transform || e.typeName===types.controller).map(e=>e.entity));
              // A pose-only packet must not advance the transform used to infer gait speed.
              for(const id of physicalUpdates??[]) if(!updated.has(id)) active.updateWalker(id,undefined);
              for (const id of updated) active.updateWalker(id,m.case==='state' ? m.value.tick : m.value?.snapshotTick);
            }

            if (supportsWalk) {
              const membership = events.some(e => e.kind !== 'changed' || e.typeName === types.controller);
              if (membership) mine = world.controlledBy(identity.perWorldId);
              if (mine !== actor) {
                // A control grant can precede translation. Keep the candidate until
                // its accepted transform or atomic pose becomes available.
                const pose = mine === undefined ? undefined : world.get(mine, poseType, poseSchema);
                const feet = mine === undefined ? undefined : world.get(mine, types.transform, components.TransformSchema)?.translation;
                if (pose || feet) setWalk(mine, pose ?? {applied:0n, ...feet});
                else if (actor !== undefined) setWalk(undefined, undefined);
              } else if (mine !== undefined && events.some(e => e.entity === mine && (e.kind === 'entered' || e.typeName === poseType))) {
                const pose = world.get(mine, poseType, poseSchema);
                // A public duplicate after a matched private datagram must
                // preserve the cursor. Still deliver same-tick corrections.
                const duplicate=pose && lastWalkPose && m.case==='state' &&
                  active.walkPair?.consumed===m.value.tick && equals(poseSchema,lastWalkPose,pose);
                if (pose && !duplicate) setWalk(mine, pose, m.case==='state' ? m.value.serverTimeUs : undefined);
              }
            }
            readAuthority(events,m);
            if (active.walkPair) pairWalk(events,m);
            for (const event of events) {
              if (event.kind === 'left' && event.entity === target) { state = undefined; target = undefined; view(); }
              if (event.kind === 'entered' || event.typeName === worldType) {
                const section = world.get(event.entity, worldType, worldSchema);
                if (section) {
                  if (section.manifestSha256?.length !== 32) throw Error('Le monde ne fournit pas le manifeste de Grenelle.');
                  const next = hex(section.manifestSha256);
                  if (digest && digest !== next) throw Error('Le quartier a changé. Rechargez la promenade.');
                  if (doorAvailable && !sessionDigest && !observer) {
                    try {
                      active.journal = writerJournal(gateway, identity.perWorldId, next);
                      sequence = active.journal.sequence;
                      pending = active.journal.pending;
                      confirmation = active.journal.confirmation;
                      active.writable = true;
                      // The door snapshot can precede the manifest that authenticates this tab's journal.
                      if (message === 'Lecture seule') message = '';
                    } catch {
                      message = 'Lecture seule · journal de cet onglet indisponible';
                    }
                  }
                  const firstSection = !sessionDigest;
                  const cycle=weatherCycle(section);
                  const snapshot=m.value.snapshotTick??0n;
                  let frame;
                  active.weather=cycle && (()=>{
                    const tick=world.tick>snapshot?world.tick:snapshot;
                    if(frame?.tick!==tick)frame=cycle(tick);
                    return frame;
                  });
                  if (firstSection) active.tag?.open(gateway,next);
                  sessionDigest = next;
                  if (!doorAvailable) message = '';
                  tagView();
                  if (pending && !sent) message = 'État relu. Vérifiez le résultat de la dernière action.';
                  if (!digest) {
                    digest = next;
                    contentReady = true;
                    initial.resolve({base:welcome.world?.contentBaseUrl, digest});
                  }
                  if (firstSection) {active.walkerSnapshot();active.vehicleSnapshot();}
                  view();
                }
              }
              if (doorAvailable && (event.kind === 'entered' || event.typeName === doorType)) {
                const door = world.get(event.entity, doorType, doorSchema);
                if (door?.id === doorId) {
                  if (!doorReplica.observe(door,event.entity)) continue;
                  target = event.entity;
                  state = door;
                  if (!pending && message === 'Lecture de l’état du monde') message = active.writable ? '' : 'Lecture seule';
                  if (pending && !sent) message = 'État relu. Vérifiez le résultat de la dernière action.';
                  view();
                } else if (event.entity === target) {
                  state = target = undefined;
                  view();
                }
              }
            }
            notifyWetness();
          } catch (error) {fail(error); session.close();}
        });
        await session.closed();
        if (!stopped) message = 'Connexion interrompue. Nouvelle tentative…';
      } catch (error) {
        if (!session && error instanceof RefusedError && error.reason === v0.GoodbyeReason.DUPLICATE_SESSION) {
          // A lost QUIC connection can outlive the client at the gateway.
          duplicateDeadline ??= performance.now() + 30000;
          if (performance.now() >= duplicateDeadline) { fail(error); break; }
          message = 'La passerelle attend la fermeture de la session précédente…';
        } else if (session || error instanceof RefusedError || error.name==='WalkWorkerError') { fail(error); break; }
        else message = 'Connexion interrompue. Nouvelle tentative…';
      } finally {
        unsubscribe?.();
        if (stopped && session) { try {session.close();} catch {} }
        for (const id of active?.walkers ?? []) walkerListener?.(id);
        impactListener?.(undefined);
        active?.clearFollowers?.();
        vehicleListener?.(undefined);
        bollardListener?.(undefined);
        active = state = target = confirmation = sessionDigest = undefined;
        setWalk(undefined, undefined);
        tagView();
        sent = false;
        view();
      }
      if (!stopped) await new Promise(r => setTimeout(r, 1000));
    }
  }
  run().catch(fail);
  return {descriptor:initial.promise, submit,
    get weather(){
      if(!stopped && digest && sessionDigest===digest)return active?.weather?.();
    },
    onWetness(listener,onRain,onCloud) {
      wetListener=listener;
      rainListener=onRain;
      cloudListener=onCloud;
      lastWet=lastRainTick=lastCloud=undefined;
      notifyWetness();
    },
    onBollard(listener) {bollardListener=listener; active?.bollard?.report();},
    detachBollard() {
      if (!stopped && sceneReady && digest && sessionDigest===digest) active?.bollard?.send(pending?.requestId, active.tag?.waitingId);
    },
    onRoadVehicle(key,listener,followers) {
      active?.clearFollowers?.();
      vehicleKey=key;
      vehicleListener=listener;
      followerListener=followers;
      active?.vehicleSnapshot();
    },
    get passages() {
      if(!stopped && sceneReady && digest && sessionDigest===digest) return active?.passages;
    },
    get regionalFootsteps() {return active?.footfalls;},
    onRoadFootstep(listener) {stepListener=listener;},
    onRoadImpact(listener) {impactListener=listener;},
    onDistrictWalker(listener) {walkerListener=listener; if (listener) active?.walkerSnapshot();},
    onTag(listener) {tagListener=listener; tagView();},
    get tagReady() {return Boolean(!stopped && active?.tag && sceneReady && digest && sessionDigest===digest);},
    tag(frame) {
      if (!stopped && active?.tag && sceneReady && digest && sessionDigest===digest) active.tag.send(frame,pending?.requestId,active.bollard?.pending);
    },
    get walkGrant() { return active?.walkGrant; },
    get datagramDesiredSize() {return active?.session.datagramDesiredSize;},
    get supportsWalk() {return supportsWalk;},
    onWalk(listener) {walkListener = listener; listener(actor, lastWalkPose);},
    sendWalk(entity, first, steps) {
      if (stopped || entity !== actor || !active || !sceneReady || !digest || sessionDigest !== digest) return false;
      const packet = create(active.stepSchema, {first, steps});
      active.session.sendIntent(first + BigInt(steps.length) - 1n, entity, active.stepId, toBinary(active.stepSchema, packet));
    },
    ready() {sceneReady = true; view(); tagView();},
    stop() {
      stopped = true;
      sceneReady = false;
      try {active?.session.close();} catch { /* The transport may already have closed. */ }
      view();
    }};
}
