// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

// Each visit listener has an independent instance of the original asphalt footstep voice.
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
    this.port.onmessage = ({data}) => {
      if (!Number.isSafeInteger(data.generation)) return;
      if (data.type === 'reset' && data.generation > this.generation) {
        this.generation = data.generation;
        this.events.length = 0;
        this.last = -1;
        this.api.footsteps_reset();
      }
      if (data.type === 'strike' && data.generation === this.generation && this.events.length < 32 &&
          Number.isSafeInteger(data.id) && data.id > this.last &&
          Number.isFinite(Math.fround(data.speed)) && Math.fround(data.speed) > 0) {
        this.last = data.id;
        this.events.push(data);
      }
    };
    this.port.postMessage({type: 'ready'});
  }

  process(_inputs, outputs) {
    const channels = outputs[0];
    if (!channels.length) return true;
    const frames = channels[0].length, block = this.api.sound_block();
    if (frames % block !== 0) throw Error('Unsupported footstep render quantum');
    for (let offset = 0; offset < frames; offset += block) {
      const next = this.events[0];
      const started = next && this.api.footsteps_strike(next.id >>> 0, next.speed);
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
        this.port.postMessage({type:'strike', generation:this.generation, id:next.id,
          frame, firstNonzeroFrame:frame + onset, sampleRate});
      }
    }
    return true;
  }
}

registerProcessor('osage-footsteps', FootstepProcessor);
