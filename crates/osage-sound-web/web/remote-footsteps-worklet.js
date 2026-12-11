// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

class RemoteFootsteps extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.api = new WebAssembly.Instance(options.processorOptions.module, {}).exports;
    if (sampleRate !== this.api.sound_rate()) throw Error('Remote footsteps require a 48 kHz context');
    this.generation = 0;
    this.events = [];
    this.clear();
    this.port.onmessage = ({data}) => {
      if (this.done) return;
      if (data.type === 'dispose') {
        this.clear();
        this.done = true;
      } else if (data.type === 'reset' && data.generation > this.generation) {
        this.clear();
        this.generation = data.generation;
      } else if (data.generation === this.generation) {
        if (data.type === 'path') {
          if (!this.api.remote_path(...data.energy, ...data.relative)) {
            this.clear();
            return;
          }
          this.path = data;
        } else if (data.type === 'strike' && this.path && this.events.length < 32 &&
                   Number.isSafeInteger(data.id) && data.id > this.last &&
                   Number.isFinite(data.speed) && data.speed > 0) {
          this.events.push(data);
          this.last = data.id;
        }
      }
    };
    this.port.postMessage({type:'ready'});
  }

  clear() {
    this.last = -1;
    this.path = undefined;
    this.events.length = 0;
    this.api.remote_reset();
  }

  process(_inputs, outputs) {
    const [left,right] = outputs[0];
    if (!left || !right) return !this.done;
    const frames = this.api.sound_block();
    if (left.length % frames) throw Error('Unsupported remote render quantum');
    for (let i = 0; i < left.length; i += frames) {
      const event = this.events[0];
      const started = event && this.api.remote_strike(event.id >>> 0, event.speed);
      const pointer = this.api.remote_render();
      if (!this.pcm || this.pcm.buffer !== this.api.memory.buffer || this.pcm.byteOffset !== pointer)
        this.pcm = new Float32Array(this.api.memory.buffer, pointer, 2*frames);
      for (let f = 0; f < frames; f++) {
        left[i+f] = this.pcm[2*f];
        right[i+f] = this.pcm[2*f+1];
      }
      if (started) {
        const {revision,relative,energy} = this.path;
        this.events.shift();
        this.port.postMessage({type:'remote-strike',generation:this.generation,id:event.id,speed:event.speed,
          revision,relative,energy,frame:currentFrame+i,sampleRate});
      }
    }
    return !this.done;
  }
}

registerProcessor('osage-remote-footsteps', RemoteFootsteps);
