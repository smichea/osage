// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {components, connect, hello, RefusedError, types, v0, withIdentity, World} from '@osage/sdk';
import {create, createFileRegistry, fromBinary, toBinary} from '@bufbuild/protobuf';

const doorId = 'grenelle-door';
const doorType = 'paris.door/1';
const worldType = 'paris.world/1';
const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

async function verifiedBytes(base, path, expected, length, signal) {
  if (!/^[a-f0-9]{64}$/.test(expected)) throw Error('Empreinte de contenu invalide.');
  const url = new URL(path, base);
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) throw Error('Chemin de contenu invalide.');
  const response = await fetch(url, {redirect:'error', credentials:'omit', signal});
  if (!response.ok) throw Error('Ressource indisponible : '+path);
  const bytes = await response.arrayBuffer();
  if ((length !== undefined && length !== bytes.byteLength) ||
      hex(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))) !== expected) {
    throw Error('Contenu divergent : '+path);
  }
  signal?.throwIfAborted();
  return bytes;
}

export async function openContent(base, digest, signal) {
  base = new URL(base);
  if (!['http:', 'https:'].includes(base.protocol) || !base.pathname.endsWith('/')) throw Error('Adresse de contenu invalide.');
  const parse = bytes => JSON.parse(new TextDecoder().decode(bytes));
  const manifest = parse(await verifiedBytes(base, 'manifests/'+digest+'.json', digest, undefined, signal));
  if (manifest.version !== 1 || manifest.scene !== 'grenelle-ground') throw Error('Manifeste de visite incompatible.');
  function file(name) {
    const f = manifest.files?.[name];
    if (!f || typeof f.path !== 'string' || !Number.isSafeInteger(f.bytes) || f.bytes < 0) throw Error('Manifeste incomplet : '+name);
    return verifiedBytes(base, f.path, f.sha256, f.bytes, signal);
  }
  return {digest, file, json:async name => parse(await file(name))};
}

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
       (typeof saved.pending?.open !== 'boolean' || !uint64(saved.pending.expectedRevision) || saved.sequence === '0'))) {
    throw Error('Journal de la porte invalide.');
  }
  return {
    incarnation:saved.incarnation, sequence:BigInt(saved.sequence),
    pending:saved.pending && {requestId:BigInt(saved.sequence),open:saved.pending.open,expectedRevision:BigInt(saved.pending.expectedRevision)},
    save(sequence, pending) {
      storage.setItem(key, JSON.stringify({incarnation:saved.incarnation,sequence:sequence.toString(),
        pending:pending ? {open:pending.open,expectedRevision:pending.expectedRevision.toString()} : null}));
    },
  };
}

export function joinVisit(gateway, transport, credential, report) {
  const initial = Promise.withResolvers();
  let active, state, target, pending, sent = false, sequence = 0n, message = '';
  let digest, sceneReady = false, stopped = false, contentReady = false, reloadRequired = false, sessionDigest;
  let actor, lastWalkPose, walkListener;
  function setWalk(next, pose) {
    actor = next;
    lastWalkPose = pose;
    walkListener?.(actor, pose);
  }
  function view() {
    const ready = Boolean(active && sessionDigest === digest && digest && sceneReady && state);
    report({state:ready ? state : undefined, entity:ready ? target : undefined,
      pending:Boolean(pending), receipt:ready && pending && !sent, message, reloadRequired,
      enabled:ready && !sent && active.writable, transport:active?.session.transport, digest:reloadRequired ? undefined : digest});
  }
  function accept(next) {
    if (next.id === doorId && (!state || next.revision >= state.revision)) state = next;
  }
  function submit() {
    if (!active?.writable || !target || !state || sent || !sceneReady || sessionDigest !== digest || !digest) return;
    if (!pending) {
      const next = {requestId:sequence + 1n, open:!state.open, expectedRevision:state.revision};
      try {
        active.journal.save(next.requestId, next);
      } catch {
        message = 'Envoi suspendu. Le journal de cet onglet est indisponible.';
        view();
        return;
      }
      sequence = next.requestId;
      pending = next;
    }
    const args = create(active.setSchema, {id:doorId, open:pending.open, expectedRevision:pending.expectedRevision,
      incarnation:active.journal.incarnation});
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
    while (!stopped) {
      let session, unsubscribe;
      try {
        session = await connect(gateway, greeting, {transport});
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
        if (!doorSchema || !setSchema || !worldSchema || !world.typeId(doorType) || !world.typeId(worldType)) {
          throw Error('Le monde ne fournit pas les composants de la visite.');
        }
        const identity = welcome.identity;
        const stepSchema = type('paris.v1.WalkSteps'), poseSchema = type('paris.v1.WalkPose');
        const stepId = world.typeId('paris.walk_steps/1'), poseType = 'paris.walk_pose/1';
        let mine;
        const hasWalk = stepSchema && poseSchema && stepId && world.typeId(poseType) && identity?.perWorldId;
        active = {session, setSchema, stepSchema, stepId, writable:false, journal:null};
        pending = undefined;
        message = 'Lecture de l’état du monde';
        view();
        unsubscribe = session.onMessage(envelope => {
          if (stopped) return;
          try {
            const m = envelope.message;
            if (m.case === 'actionResult' && pending && m.value.requestId === pending.requestId) {
              if (m.value.status === v0.ActionStatus.OK) {
                const confirmed = fromBinary(doorSchema, m.value.result);
                if (confirmed.id !== doorId) throw Error('Le serveur a confirmé un autre objet.');
                accept(confirmed);
                message = 'Confirmé';
              } else {
                message = m.value.reason || 'Action refusée';
              }
              if (m.value.status !== v0.ActionStatus.UNKNOWN) {
                pending = undefined;
                try {active.journal.save(sequence, null);}
                catch {
                  active.writable = false;
                  message += ' · Impossible de mettre à jour le journal de cet onglet.';
                }
              }
              sent = false;
              view();
            }
            const events = world.apply(envelope);
            if (hasWalk) {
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
                  if (!sessionDigest && identity?.perWorldId && identity.level >= v0.AssuranceLevel.A1) {
                    try {
                      active.journal = writerJournal(gateway, identity.perWorldId, next);
                      sequence = active.journal.sequence;
                      pending = active.journal.pending;
                      active.writable = true;
                    } catch {
                      message = 'Lecture seule · journal de cet onglet indisponible';
                    }
                  }
                  sessionDigest = next;
                  if (pending && !sent) message = 'État relu. Vérifiez le résultat de la dernière action.';
                  if (!digest) {
                    digest = next;
                    contentReady = true;
                    initial.resolve({base:welcome.world?.contentBaseUrl, digest});
                  }
                  view();
                }
              }
              if (event.kind === 'entered' || event.typeName === doorType) {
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
        } else if (session || error instanceof RefusedError) { fail(error); break; }
        else message = 'Connexion interrompue. Nouvelle tentative…';
      } finally {
        unsubscribe?.();
        if (stopped && session) { try {session.close();} catch {} }
        active = state = target = sessionDigest = undefined;
        setWalk(undefined, undefined);
        sent = false;
        view();
      }
      if (!stopped) await new Promise(r => setTimeout(r, 1000));
    }
  }
  run().catch(fail);
  return {descriptor:initial.promise, submit,
    onWalk(listener) {walkListener = listener; listener(actor, lastWalkPose);},
    sendWalk(entity, first, steps) {
      if (stopped || entity !== actor || !active || !sceneReady || !digest || sessionDigest !== digest) return;
      const packet = create(active.stepSchema, {first, steps});
      active.session.sendIntent(first + BigInt(steps.length) - 1n, entity, active.stepId, toBinary(active.stepSchema, packet));
    },
    ready() {sceneReady = true; view();},
    stop() {
      stopped = true;
      sceneReady = false;
      try {active?.session.close();} catch { /* The transport may already have closed. */ }
      view();
    }};
}
