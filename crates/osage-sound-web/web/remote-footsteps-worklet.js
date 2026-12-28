// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

class RemoteFootsteps extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.api = new WebAssembly.Instance(options.processorOptions.module, {}).exports;
    if (sampleRate !== this.api.sound_rate()) throw Error('Remote footsteps require a 48 kHz context');
    this.road=options.processorOptions.road;
    // Paris D-282 rolling gain on wet asphalt.
    this.motors=new Array(this.road?(options.processorOptions.motors===2?2:1):0);
    if(this.motors.length===2) this.api.remote_reserve_motors(2,4);
    else if(this.road) this.api.remote_reserve_car(4);
    this.drive=this.api.remote_car_with_wall??this.api.remote_car;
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
        const lane=data.lane??0;
        if((data.type==='car-stop' || data.type==='car') &&
           (!Number.isInteger(lane) || lane<0 || lane>=this.motors.length))return;
        if (data.type==='car-stop' && this.road) {
          this.stopMotor(lane);
        } else if (data.type==='car' && this.road) {
          const last=this.motors[lane];
          if(last && last.id===data.id && data.tick<last.tick) return;
          if(last && last.id===data.id && data.tick===last.tick)
            data.expires=Math.min(last.expires,data.expires);
          if(currentTime>=data.expires) return;
          if(last && (last.id!==data.id || currentTime>=last.expires)){
            if(this.motors.length===2 && last.id===data.retire && currentTime<last.expires){
              this.api.remote_retire_motor(lane,Math.floor((last.expires-currentTime)*sampleRate));
              this.motors[lane]=undefined;
            }else this.stopMotor(lane);
          }
          const args=[Number(data.id & 0xffffffffn),data.wet,data.speed,data.accel,data.power,
            ...data.energy,...data.relative,data.wall??0];
          if(lane===0?this.drive(...args):this.api.remote_motor(lane,...args)) {
            this.motors[lane]=data;
            if(!last || last.id!==data.id || currentTime>=last.expires)
              this.port.postMessage({type:'car-start',lane,generation:this.generation,frame:currentFrame});
          }else if(!this.motors[lane])this.stopMotor(lane);
        } else if (data.type === 'ground') {
          const accepted=currentTime<=data.expires && Boolean(
            this.api.remote_ground_step?.(data.id,data.speed,...data.energy,...data.relative,data.sequence,data.asphalt));
          if(data.speed || !accepted) this.port.postMessage({type:'ground-result',generation:this.generation,
            id:data.id,accepted,frame:currentFrame,sampleRate});
        } else if (data.type === 'impact') {
          let accepted=false;
          if (currentTime<=data.expires && this.api.remote_seed && this.api.remote_impact) {
            const n=data.name.length, pointer=this.api.sound_text(n);
            const bytes=new Uint8Array(this.api.memory.buffer,pointer,n);
            for (let i=0;i<n;i++) bytes[i]=data.name.charCodeAt(i);
            const seed=this.api.remote_seed(data.tick,n);
            accepted=Boolean(this.api.remote_impact(seed,data.strength,data.offset,
              ...data.material,...data.energy,...data.relative));
          }
          this.port.postMessage({type:'impact-result',generation:this.generation,id:data.id,accepted,
            frame:currentFrame,sampleRate});
        } else if (data.type === 'path') {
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

  stopMotor(lane) {
    if(lane===0)this.api.remote_stop_car();
    else this.api.remote_stop_motor(lane);
    this.motors[lane]=undefined;
  }

  clear() {
    this.motors.fill(undefined);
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
      for(let lane=0;lane<this.motors.length;lane++){
        const motor=this.motors[lane];
        if(motor && currentTime+i/sampleRate>=motor.expires)this.stopMotor(lane);
      }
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
