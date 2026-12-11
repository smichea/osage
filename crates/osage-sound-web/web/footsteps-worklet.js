// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Each visit listener has an independent instance of the footstep voice.
// Rendering is clocked by the audio output; the worklet does not extrapolate a walk.
class FootstepProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.api = new WebAssembly.Instance(options.processorOptions.module, {}).exports;
    if (sampleRate !== this.api.sound_rate()) throw Error('Footsteps require a 48 kHz context');
    this.api.footsteps_reset();
    this.generation = 0;
    this.last = -1;
    this.events = [];
    this.worker = undefined;
    this.disposed = false;
    this.port.onmessage = ({data}) => {
      if (data.type === 'dispose') {
        this.disposed = true;
        this.clear();
        return;
      }
      if (data.type === 'workerPort') {
        const {generation,workerGeneration,port} = data;
        if (this.disposed || generation !== this.generation || this.worker || this.last >= 0 ||
            !Number.isSafeInteger(workerGeneration) || workerGeneration < 0) {
          port.close();
          return;
        }
        this.worker = port;
        this.workerGeneration = workerGeneration;
        port.onmessage = ({data:event}) => {
          if (this.worker === port && event?.generation === workerGeneration) this.admit(event,'worker');
        };
        return;
      }
      if (this.disposed || !Number.isSafeInteger(data.generation)) return;
      if (data.type === 'reset' && data.generation > this.generation) {
        this.clear();
        this.generation = data.generation;
      }
      if (data.type === 'strike' && data.generation === this.generation && !this.worker) this.admit(data,'page');
    };
    this.port.postMessage({type: 'ready'});
  }

  clear() {
    if (this.worker) {
      this.worker.onmessage = null;
      this.worker.close();
      this.worker = undefined;
    }
    this.events.length = 0;
    this.last = -1;
    this.api.footsteps_reset();
  }

  admit(event, source) {
    const {id,atUnixMs} = event, speed = Math.fround(event.speed);
    if (this.events.length >= 32 || !Number.isSafeInteger(id) || id <= this.last ||
        !Number.isFinite(speed) || speed <= 0) return;
    this.last = id;
    const material = event.material === 'paving' && this.api.footsteps_strike_material ? 'paving' : 'asphalt';
    this.events.push({id,speed,material,source,atUnixMs,receivedFrame:currentFrame});
  }

  process(_inputs, outputs) {
    const channels = outputs[0];
    if (!channels.length) return true;
    const frames = channels[0].length, block = this.api.sound_block();
    if (frames % block !== 0) throw Error('Unsupported footstep render quantum');
    for (let offset = 0; offset < frames; offset += block) {
      const next = this.events[0];
      const started = next && (next.material === 'paving'
        ? this.api.footsteps_strike_material(next.id >>> 0, next.speed, 1)
        : this.api.footsteps_strike(next.id >>> 0, next.speed));
      const pointer = this.api.footsteps_render();
      // The footfall ABI allocates no memory on render. Reacquire after a memory change.
      if (!this.samples || this.samples.buffer !== this.api.memory.buffer)
        this.samples = new Float32Array(this.api.memory.buffer, pointer, block);
      for (const channel of channels) channel.set(this.samples, offset);
      if (started) {
        const onset = this.api.footsteps_onset();
        if (onset < 0) throw Error('Rendered step has no audible onset');
        this.events.shift();
        const frame = currentFrame + offset;
        const {id, source, material, atUnixMs, receivedFrame} = next;
        const receipt = {type:'strike', generation:this.generation, id, source, material, atUnixMs, receivedFrame,
          frame, firstNonzeroFrame:frame + onset, sampleRate};
        if (source === 'worker') {
          receipt.workerGeneration = this.workerGeneration;
          this.worker.postMessage({type:'rendered',generation:this.workerGeneration,id});
        }
        this.port.postMessage(receipt);
      }
    }
    return !this.disposed;
  }
}

registerProcessor('osage-footsteps', FootstepProcessor);
