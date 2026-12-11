// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Call activate() directly from a user gesture. Each accepted ID produces one heel and
// its sole. The page owns distance/cadence and can drop a generation on session change.
export function createFootstepAudio({onStrike, onError} = {}) {
  let context, node, opening, load, disposed = false;
  let generation = 0, last = -1, outstanding = 0, workerBound = false;

  function release() {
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
    if (closing && closing.state !== 'closed') return closing.close();
  }

  function activate() {
    if (disposed) return Promise.reject(Error('Footstep audio has been disposed'));
    if (opening) return opening;
    if (node) return context.resume().then(() => true);
    const current = context = new AudioContext({sampleRate:48000, latencyHint:'interactive'});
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
          new URL('./footsteps-worklet.js', import.meta.url))]);
        signal.throwIfAborted();
        node = new AudioWorkletNode(current, 'osage-footsteps', {
          numberOfInputs:0, numberOfOutputs:1, outputChannelCount:[2], processorOptions:{module}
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

  return {
    activate,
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
    reset() {
      generation++;
      last = -1;
      outstanding = 0;
      workerBound = false;
      node?.port.postMessage({type:'reset',generation});
    },
    dispose() {
      disposed = true;
      generation++;
      return release();
    }
  };
}
