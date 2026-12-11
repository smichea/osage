// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {components, connect, hello, RefusedError, types, v0, withIdentity, World} from '@osage/sdk';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';

import {hex} from './content.js';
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

export function joinVisit(gateway, transport, credential, report, openSession=connect, {compactDisplay=false,projectedDisplay=false}={}) {
  const initial = Promise.withResolvers();
  let active, state, target, pending, confirmation, sent = false, sequence = 0n, message = '';
  let digest, sceneReady = false, stopped = false, contentReady = false, reloadRequired = false, sessionDigest;
  let tagListener, walkerListener, bollardListener;
  const tagView=()=>tagListener?.(active?.tag,Boolean(active));
  let actor, lastWalkPose, walkListener, supportsWalk = false;
  function setWalk(next, pose) {
    actor = next;
    lastWalkPose = pose;
    walkListener?.(actor, pose);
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
      message:mismatched ? 'La dernière action concerne une autre porte.' : message, reloadRequired,
      doorAvailable:active?.doorAvailable, enabled:ready && !sent && !mismatched && active.writable,
      transport:active?.session.transport, digest:reloadRequired ? undefined : digest});
  }
  function accept(next) {
    if (next.id !== doorId || (state && next.revision < state.revision)) return;
    if (state?.ownerEpoch !== undefined && (next.ownerEpoch === undefined || next.ownerEpoch < state.ownerEpoch)) return;
    state = next;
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
    message = error.message;
    if (!contentReady) initial.reject(error);
    view();
  }
  async function run() {
    let greeting = hello('grenelle-web', '0.1', v0.Role.PLAYER, v0.Tier.T1_MINIMAL);
    let duplicateDeadline;
    if (credential) greeting = withIdentity(greeting, credential);
    if (projectedDisplay) greeting.capabilities.projectedTransformSource='paris.tag_display/1';
    if (compactDisplay) greeting.capabilities.suffixComponents=['paris.tag_display/1'];
    while (!stopped) {
      let session, unsubscribe;
      try {
        session = await openSession(gateway, greeting, {transport});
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
        const doorAvailable=Boolean(doorSchema && setSchema && world.typeId(doorType));
        if (!worldSchema || !world.typeId(worldType)) {
          throw Error('Le monde ne fournit pas les composants de la visite.');
        }
        const identity = welcome.identity;
        const stepSchema = type('paris.v1.WalkSteps'), poseSchema = type('paris.v1.WalkPose');
        const stepId = world.typeId('paris.walk_steps/1'), poseType = 'paris.walk_pose/1';
        let mine;
        supportsWalk = Boolean(stepSchema && poseSchema && stepId && world.typeId(poseType) && identity?.perWorldId);
        active = {session, doorAvailable, setSchema, stepSchema, stepId, writable:false, journal:null};
        const walkerSchema = type('paris.v1.Walker');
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
            walkerListener?.(id,{look:walker.look,pose,tick,player});
          } else if (active.walkers.delete(id)) walkerListener?.(id);
        };
        active.walkerSnapshot = () => {
          if (walkerListener && digest && sessionDigest===digest)
            for (const id of world.entities()) active.updateWalker(id,world.tick);
        };
        active.tag = sportingVisit(world,session,type,tagView);
        active.bollard = bollardSession(world,session,type,row=>bollardListener?.(row));
        if (!doorAvailable && !active.tag && !active.bollard) throw Error('Le monde ne fournit pas les composants de la visite.');
        tagView();
        pending = undefined;
        message = 'Lecture de l’état du monde';
        view();
        unsubscribe = session.onMessage(envelope => {
          if (stopped) return;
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
            const events = world.apply(envelope);
            active.tag?.update(events,envelope);
            active.bollard?.update(events);
            if (walkerListener && digest && sessionDigest===digest) {
              const updated = new Set(events.filter(e=>e.kind!=='changed' || e.typeName==='paris.walker/1' ||
                e.typeName===types.transform || e.typeName===types.controller).map(e=>e.entity));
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
                if (pose) setWalk(mine, pose);
              }
            }
            for (const event of events) {
              if (event.kind === 'left' && event.entity === target) { state = undefined; target = undefined; view(); }
              if (event.kind === 'entered' || event.typeName === worldType) {
                const section = world.get(event.entity, worldType, worldSchema);
                if (section) {
                  if (section.manifestSha256?.length !== 32) throw Error('Le monde ne fournit pas le manifeste de Grenelle.');
                  const next = hex(section.manifestSha256);
                  if (digest && digest !== next) throw Error('Le quartier a changé. Rechargez la promenade.');
                  if (doorAvailable && !sessionDigest && identity?.perWorldId && identity.level >= v0.AssuranceLevel.A1) {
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
                  if (firstSection) active.walkerSnapshot();
                  view();
                }
              }
              if (doorAvailable && (event.kind === 'entered' || event.typeName === doorType)) {
                const door = world.get(event.entity, doorType, doorSchema);
                if (door?.id === doorId) {
                  target = event.entity;
                  accept(door);
                  if (!pending && message === 'Lecture de l’état du monde') message = active.writable ? '' : 'Lecture seule';
                  if (pending && !sent) message = 'État relu. Vérifiez le résultat de la dernière action.';
                  view();
                } else if (event.entity === target) {
                  state = target = undefined;
                  view();
                }
              }
            }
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
    onBollard(listener) {bollardListener=listener; active?.bollard?.report();},
    detachBollard() {
      if (!stopped && sceneReady && digest && sessionDigest===digest) active?.bollard?.send(pending?.requestId, active.tag?.waitingId);
    },
    onDistrictWalker(listener) {walkerListener=listener; if (listener) active?.walkerSnapshot();},
    onTag(listener) {tagListener=listener; tagView();},
    get tagReady() {return Boolean(!stopped && active?.tag && sceneReady && digest && sessionDigest===digest);},
    tag(frame) {
      if (!stopped && active?.tag && sceneReady && digest && sessionDigest===digest) active.tag.send(frame,pending?.requestId,active.bollard?.pending);
    },
    get supportsWalk() {return supportsWalk;},
    onWalk(listener) {walkListener = listener; listener(actor, lastWalkPose);},
    sendWalk(entity, first, steps) {
      if (stopped || entity !== actor || !active || !sceneReady || !digest || sessionDigest !== digest) return;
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
