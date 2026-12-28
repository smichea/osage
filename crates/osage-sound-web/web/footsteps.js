// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Call activate() directly from a user gesture. Each accepted ID produces one heel and
// its sole. The page owns distance/cadence and can drop a generation on session change.
export function createFootstepAudio(options = {}) {
  return createSource(options, false);
}

// Independent source, context and worklet. Muting or filtering this source cannot
// alter the dry local player's heel, sole, direct worker port or queued audio.
export function createRemoteFootstepAudio(options = {}) {
  return createSource(options, true);
}

// Limit the banks reachable on each graph before posting to its worklet.
// Existing callers can still use one graph for all three spatial sources.
function createSource({onStrike, onError, banks='all'}, remote) {
  if(remote && !['all','nearby','fixed','road','convoy'].includes(banks)) throw RangeError('Unknown remote voice banks');
  const motors=remote?(banks==='convoy'?2:banks==='road'?1:0):0;
  const processor = remote ? 'osage-remote-footsteps' : 'osage-footsteps';
  const script = remote ? './remote-footsteps-worklet.js' : './footsteps-worklet.js';
  let path;
  const grounded=new Map();
  function pruneSteps() {
    for(const [id,step] of grounded) if(step.until<=context.currentTime) grounded.delete(id);
  }
  function sendStep(id,speed,{energy,relative},sequence=id,material='paving') {
    if(!Number.isInteger(sequence) || sequence<1 || sequence>0xffffffff || !['paving','asphalt'].includes(material)) return false;
    const valid=v=>Array.isArray(v) && v.length===3 && v.every(Number.isFinite);
    if(!valid(energy) || energy.some(e=>e<0 || e>1) || !valid(relative) || Math.hypot(...relative)>686) return false;
    node.port.postMessage({type:'ground',generation,id,speed,energy,relative,sequence,asphalt:material==='asphalt',expires:context.currentTime+.1});
    return true;
  }

  let context, node, opening, load, disposed = false;
  let generation = 0, last = -1, outstanding = 0, impacts = 0, workerBound = false;

  function release() {
    grounded.clear();
    load?.abort();
    if (node) {
      node.onprocessorerror = null;
      node.port.postMessage({type:'dispose'});
    }
    node?.disconnect();
    node?.port.close();
    node = undefined;
    workerBound = false;
    const closing = context;
    context = undefined;
    outstanding = 0;
    impacts = 0;
    if (closing && closing.state !== 'closed') return closing.close();
  }

  function activate() {
    if (disposed) return Promise.reject(Error('Footstep audio has been disposed'));
    if (opening) return opening;
    if (node) return context.resume().then(() => true);
    // Contact offsets and propagation already cost part of the sync budget.
    // Ask for one render quantum on the separate nearby sound graph.
    const current = context = new AudioContext({sampleRate:48000, latencyHint:remote ? 128/48000 : 'interactive'});
    const controller = load = new AbortController();
    const {signal} = controller;
    // Browser autoplay policy checks this call before the first asynchronous asset read.
    const resumed = current.resume();
    opening = (async () => {
      try {
        const wasm = fetch(new URL('./osage_sound_web.wasm', import.meta.url), {signal}).then(response => {
          if (!response.ok) throw Error('Footstep module unavailable: ' + response.status);
          return WebAssembly.compileStreaming(response);
        });
        const [module] = await Promise.all([wasm, resumed, current.audioWorklet.addModule(
          new URL(script, import.meta.url))]);
        signal.throwIfAborted();
        node = new AudioWorkletNode(current, processor, {
          numberOfInputs:0, numberOfOutputs:1, outputChannelCount:[2], processorOptions:{module,road:motors>0,motors}
        });
        await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), {once:true});
          node.onprocessorerror = () => {
            const error = Error('Footstep processor stopped');
            reject(error);
            void release()?.catch(() => {});
            onError?.(error);
          };
          node.port.onmessage = ({data}) => {
            if (data.type === 'ready') resolve();
            if (remote && data.type === 'ground-result' && data.generation === generation) {
              if (data.accepted) onStrike?.(data);
              else grounded.delete(data.id);
            }
            if (remote && data.type === 'impact-result' && data.generation === generation) {
              impacts--;
              if (data.accepted) onStrike?.(data);
            }
            if (remote && data.type === 'remote-strike' && data.generation === generation) {
              outstanding--;
              onStrike?.(data);
            }
            if (data.type === 'strike' && data.generation === generation) {
              if (data.source === 'page') outstanding--;
              onStrike?.(data);
            }
          };
          node.connect(current.destination);
        });
        signal.throwIfAborted();
        if (generation) node.port.postMessage({type:'reset',generation});
        return true;
      } catch (error) {
        if (context === current) await release();
        throw error;
      } finally {
        opening = undefined;
      }
    })();
    return opening;
  }

  function reset() {
    generation++;
    last = -1;
    outstanding = 0;
    impacts = 0;
    workerBound = false;
    path = undefined;
    grounded.clear();
    node?.port.postMessage({type:'reset',generation});
  }

  function dispose() {
    disposed = true;
    generation++;
    return release();
  }

  if (remote) return {
    activate, dispose, resetRemote: reset,
    car(control,path,lane=0,retire) {
      if(!Number.isInteger(lane) || lane<0 || lane>=motors || !node || opening || context.state!=='running') return false;
      if(!control) {node.port.postMessage({type:'car-stop',lane,generation});return true;}
      const remaining=100-(performance.now()-control.received);
      if(!(remaining>0 && remaining<=100)) return false;
      const {id,tick,speed,accel,power,wall,wet}=control;
      node.port.postMessage({type:'car',lane,retire,generation,id,tick,speed,accel,power,wall,wet,
        energy:path.energy,relative:path.relative,expires:context.currentTime+remaining/1000});
      return true;
    },
    groundStep(id,speed,point,initial,sequence,material) {
      if(banks==='fixed') return false;
      speed=Math.fround(speed);
      if(!node || opening || context.state!=='running' || !Number.isSafeInteger(id) || id<=last ||
         id>0xffffffff || !Number.isFinite(speed) || speed<=0) return false;
      pruneSteps();
      if(grounded.size>=8-motors || !sendStep(id,speed,initial,sequence,material)) return false;
      last=id;
      grounded.set(id,{point:[...point],path:initial,until:context.currentTime+1+Math.hypot(...initial.relative)/343});
      return true;
    },
    updateGroundSteps(resolve) {
      if(!grounded.size || !node || opening || context.state!=='running') return;
      pruneSteps();
      for(const [id,step] of grounded) {
        const next=resolve(step.point);
        if(next.energy.every((v,i)=>v===step.path.energy[i]) &&
           next.relative.every((v,i)=>v===step.path.relative[i])) continue;
        if(sendStep(id,0,next)) step.path=next;
      }
    },
    remotePath({energy, relative, revision}) {
      if(banks==='nearby' || motors) return false;
      const valid = (v, test) => Array.isArray(v) && v.length === 3 && v.every(test);
      if (!node || opening || context.state !== 'running') return false;
      if (!valid(energy, x => Number.isFinite(x) && x >= 0 && x <= 1) ||
          !valid(relative, Number.isFinite) || Math.hypot(...relative) > 686 ||
          typeof revision !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(revision) ||
          BigInt(revision) > 0xffffffffffffffffn) {
        reset();
        return false;
      }
      if (path && BigInt(revision) < BigInt(path.revision)) return false;
      if (path && revision === path.revision && energy.every((v,i) => v === path.energy[i]) &&
          relative.every((v,i) => v === path.relative[i])) return true;
      path = {energy:[...energy],relative:[...relative],revision};
      node.port.postMessage({type:'path',generation,...path});
      return true;
    },
    impact({id,tick,name,strength,offset,material,energy,relative}) {
      const vector=(v,n)=>Array.isArray(v) && v.length===n && v.every(Number.isFinite);
      if (banks==='fixed' || !node || opening || context.state!=='running' || impacts>=8 ||
          typeof id!=='string' || !id || id.length>128 || typeof tick!=='bigint' || tick<0n || tick>0xffffffffffffffffn ||
          typeof name!=='string' || !/^[ -~]{1,128}$/.test(name) ||
          !Number.isFinite(strength) || strength<0 || strength>1 ||
          !Number.isInteger(offset) || offset<0 || offset>48000 ||
          !vector(material,6) || !vector(energy,3) || !vector(relative,3) ||
          energy.some(x=>x<0 || x>1) || Math.hypot(...relative)>686) return false;
      node.port.postMessage({type:'impact',generation,id,tick,name,strength,offset,material,energy,relative,
        expires:context.currentTime+.1});
      impacts++;
      return true;
    },
    remoteStrike(id, speed) {
      speed = Math.fround(speed);
      if (!node || opening || context.state !== 'running' || !path || outstanding >= 32 ||
          !Number.isSafeInteger(id) || id <= last || !Number.isFinite(speed) || speed <= 0) return false;
      node.port.postMessage({type:'strike',generation,id,speed});
      outstanding++;
      last = id;
      return true;
    }
  };

  return {
    activate, reset, dispose,
    // The control port is FIFO: a preceding reset is consumed before the transferred
    // endpoint is installed, even if the worker already posted its first new strike.
    workerPort(workerGeneration) {
      if (!node || opening || context.state !== 'running' || workerBound || last >= 0 ||
          !Number.isSafeInteger(workerGeneration) || workerGeneration < 0) return undefined;
      const {port1,port2} = new MessageChannel();
      node.port.postMessage({type:'workerPort',generation,workerGeneration,port:port1},[port1]);
      workerBound = true;
      return port2;
    },
    strike(id, speed = 1.4, material = 'asphalt') {
      speed = Math.fround(speed);
      if (!node || opening || context.state !== 'running' || workerBound || outstanding >= 32 ||
          !Number.isSafeInteger(id) || id <= last || !Number.isFinite(speed) || speed <= 0) return false;
      node.port.postMessage({type:'strike',generation,id,speed,material,atUnixMs:performance.timeOrigin+performance.now()});
      last = id;
      outstanding++;
      return true;
    },

  };
}
