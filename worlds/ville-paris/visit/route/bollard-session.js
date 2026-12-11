// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {components, types, v0} from '@osage/sdk';
import {create, toBinary} from '@bufbuild/protobuf';
import {hex} from './content.js';

const component = 'paris.bollard/1';

// Detached is terminal. After a disconnect the fresh regional snapshot determines whether a new request is useful.
export function bollardSession(world, session, type, notify) {
  const schema = type('paris.v1.BollardState');
  const command = type('paris.v1.DetachBollard');
  if (!schema || !command || !world.typeId(component)) return;
  const writable = session.welcome.identity?.level >= v0.AssuranceLevel.A1;
  let incarnation, target, state, anchor, pending, reason = '';
  let sequence = 1n << 63n;
  function report() {
    notify(state && {state, anchor, model:hex(state.modelSha256), enabled:writable && !state.detached && !pending, reason});
  }
  return {
    update(events) {
      for (const event of events) {
        if (event.kind === 'changed' && event.typeName !== component && event.typeName !== types.transform) continue;
        const next = world.get(event.entity, component, schema);
        const pose = next && world.get(event.entity, types.transform, components.TransformSchema);
        if (next?.id === 'grenelle-bollard' && pose?.translation) {
          if (event.entity === target && state && next.revision < state.revision) continue;
          target = event.entity;
          state = next;
          anchor = pose.translation;
          report();
        } else if (target === event.entity) {
          target = state = anchor = undefined;
          report();
        }
      }
    },
    send(doorId, tagId) {
      if (!target || !state || state.detached || pending || !writable) return;
      do { sequence++; } while (sequence === doorId || sequence === tagId);
      incarnation ??= crypto.randomUUID();
      const args = create(command, {id:state.id, expectedRevision:state.revision, incarnation});
      try {
        pending = sequence;
        session.send({case:'actionRequest', value:{requestId:pending, target, action:'paris.detach_bollard/1', arguments:toBinary(command,args)}});
        reason = 'Confirmation en attente';
      } catch {
        pending = undefined;
        reason = 'Envoi interrompu.';
      }
      report();
    },
    receive(response) {
      if (!pending || response.requestId !== pending) return false;
      pending = undefined;
      reason = response.status === v0.ActionStatus.OK ? '' : response.reason || 'Action refusée';
      report();
      return true;
    },
    get pending() {return pending;},
    report
  };
}
