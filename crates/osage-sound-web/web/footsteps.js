// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Call activate() directly from a user gesture. Each accepted ID produces one heel and
// its sole. The page owns distance/cadence and can drop a generation on session change.
export function createFootstepAudio({onStrike, onError} = {}) {
  let context, node, opening, load, disposed = false;
  let generation = 0, last = -1, outstanding = 0;

  function release() {
    load?.abort();
    node?.disconnect();
    node?.port.close();
    node = undefined;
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
              outstanding--;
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
    strike(id, speed = 1.4) {
      speed = Math.fround(speed);
      if (!node || opening || context.state !== 'running' || outstanding >= 32 ||
          !Number.isSafeInteger(id) || id <= last || !Number.isFinite(speed) || speed <= 0) return false;
      node.port.postMessage({type:'strike',generation,id,speed});
      last = id;
      outstanding++;
      return true;
    },
    reset() {
      generation++;
      last = -1;
      outstanding = 0;
      node?.port.postMessage({type:'reset',generation});
    },
    dispose() {
      disposed = true;
      generation++;
      return release();
    }
  };
}
