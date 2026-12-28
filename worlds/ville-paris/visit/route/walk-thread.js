// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {RefusedError,Session} from '@osage/sdk';

// The page keeps its existing replica, journals and action handlers. The sole
// transport belongs to the worker, which also receives every authoritative pose.
export function walkThread(signal) {
  let worker, scene, bollardShape, grant, input, enabled=false, latest, supportsFootsteps=false, supportsDoorPanel=false, doorAdvertised=false;
  const post=(type,data)=>worker?.postMessage({type,data});
  let unread=false;
  function releaseDisplay(clipped) {
    if(!unread) return;
    unread=false;
    post('poseRead',clipped);
  }
  function outdatedPanel() {
    const error=Error('Mettez à jour le module de marche pour traverser la porte.');
    error.name='WalkWorkerError';
    return error;
  }
  async function open(url,hello,options) {
    const thread=new Worker('/route/walk-worker.bundle.js',{type:'module'});
    worker=thread;
    supportsFootsteps=supportsDoorPanel=doorAdvertised=false;
    grant=latest=undefined;
    unread=false;
    const joined=Promise.withResolvers(), closed=Promise.withResolvers();
    let session;
    function finish(error) {
      if (worker===thread) {worker=undefined; latest=undefined;}
      thread.terminate();
      joined.reject(error);
      closed.resolve();
      signal.removeEventListener('abort',aborted);
    }
    const aborted=()=>finish(Error('Visite terminée.'));
    if(signal.aborted){aborted();return joined.promise;}
    signal.addEventListener('abort',aborted,{once:true});
    thread.onerror=e=>{
      const error=Error(e.message || 'Démarrage du Worker impossible.');
      error.name='WalkWorkerError';
      finish(error);
    };
    thread.onmessage=({data:{type,data}})=>{
      if(type==='error') return finish(data.reason===undefined ? Error(data.message) : new RefusedError(data.reason,data.message));
      if(type==='closed') return finish(Error('Session fermée.'));
      if (worker!==thread) return;
      if(type==='welcome') {
        supportsFootsteps=data.footstepPort===true;
        supportsDoorPanel=data.doorPanel===true;
        doorAdvertised=Boolean(data.welcome.schemas?.types?.some(t=>t.name==='paris.door/1'));
        if (scene?.doorShape && doorAdvertised && !supportsDoorPanel) return finish(outdatedPanel());
        session=new Session({transport:data.transport,closed:closed.promise,
          send:(bytes,volatile)=>thread.postMessage({type:'send',data:{bytes,volatile}},[bytes.buffer]),
          close:()=>thread.postMessage({type:'close'})},data.welcome);
        joined.resolve(session);
      }
      if(type==='envelope') session.deliver(data);
      if(type==='pose') {
        unread=true;
        if(data.actor!==grant) return releaseDisplay();
        latest=data;
        if(!data.swept) releaseDisplay();
      }
    };
    post('open',{url,hello,options});
    if(scene) post('scene',scene);
    if(bollardShape) post('bollardShape',bollardShape);
    post('enabled',enabled);
    if(input) post('input',input);
    return joined.promise;
  }
  return {open,
    bollardGeometry(shape){bollardShape=shape;post('bollardShape',shape);},
    scene(path,mesh,walkOptions,doorShape){
      if (doorShape && worker && doorAdvertised && !supportsDoorPanel) throw outdatedPanel();
      scene={path,mesh,...walkOptions,doorShape};
      post('scene',scene);
    },
    grant(id){
      if(grant===id) return;
      grant=id;
      latest=undefined;
      post('grant',id);
      releaseDisplay();
    },
    // The animation loop consumes at most one swept point per frame.
    // Looking up travelled distance must not advance the correction.
    readDisplay(from,sweepPanel){
      // A newer door component can arrive while a swept pose waits for
      // the next frame. Check from the last drawn feet, not the offer.
      let clipped;
      if(unread && latest?.swept && from && sweepPanel) {
        const safe=sweepPanel(from,latest.display);
        if(safe!==latest.display) {
          latest.display=safe;
          clipped=safe;
        }
      }
      releaseDisplay(clipped);
      return latest?.display;
    },
    input(state){input=state;post('input',state);},
    get supportsFootsteps(){return supportsFootsteps;},
    footsteps(generation,connect){
      if (!worker || !supportsFootsteps) return;
      const port=grant!==undefined && connect ? connect(generation) : undefined;
      worker.postMessage({type:'footstepPort',data:port ? {port,generation,actor:grant} : undefined},port ? [port] : []);
    },
    enable(value){enabled=value;post('enabled',value);},
    get latest(){return latest?.actor===grant ? latest : undefined;}};
}
