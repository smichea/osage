// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Injected before page startup. The original stereo nodes keep their production
// destination connections. Only the two new diagnostic output branches return silence.
export function observeDoorAudio() {
  const Native=AudioWorkletNode,tracks={},nodes=new WeakMap();
  globalThis.doorAudioTape={tracks};
  const source=`class StereoTape extends AudioWorkletProcessor {
    constructor(){super();this.buf=new Float32Array(4096);this.n=0;}
    process(inputs,outputs){
      const [left,right]=inputs[0];
      if(left && right) {
        if(!this.n)this.start=currentFrame;
        for(let i=0;i<left.length;i++){this.buf[this.n++]=left[i];this.buf[this.n++]=right[i];}
        if(this.n===this.buf.length){
          this.port.postMessage({frame:this.start,buf:this.buf},[this.buf.buffer]);
          this.buf=new Float32Array(4096);this.n=0;
        }
      }
      for(const channel of outputs[0])channel.fill(0);return true;
    }
  } registerProcessor('osage-door-audio-probe',StereoTape);`;
  const connect=AudioNode.prototype.connect;
  AudioNode.prototype.connect=function(to,...rest){
    if(nodes.has(this)&&to===this.context.destination)nodes.get(this).destination=true;
    return connect.call(this,to,...rest);
  };
  globalThis.AudioWorkletNode=new Proxy(Native,{construct(target,args,receiver){
    const real=Reflect.construct(target,args,receiver),[ctx,name]=args;
    if(!['osage-footsteps','osage-remote-footsteps'].includes(name))return real;
    const key=name==='osage-footsteps'?'local':'remote';
    if(tracks[key])throw Error('duplicate worklet: '+key);
    const chunks=[],track=tracks[key]={rate:ctx.sampleRate,events:[],commands:[],markers:{},frames:0};
    nodes.set(real,track);
    track.mark=label=>track.markers[label]=Math.round(ctx.currentTime*ctx.sampleRate);
    const post=real.port.postMessage;
    real.port.postMessage=function(message,...rest){
      if(message.type==='car')track.cars=(track.cars??0)+1;
      if(message.type==='strike' || (message.type==='ground' && message.speed>0))track.commands.push({...message,postedFrame:Math.round(ctx.currentTime*ctx.sampleRate)});
      return post.call(this,message,...rest);
    };
    real.port.addEventListener('message',({data})=>{
      if(data.type==='car-start')track.starts=(track.starts??0)+1;
      if(data.type==='strike'||data.type==='remote-strike')track.events.push({...data});
      if(data.type==='ground-result' && data.accepted) {
        const command=track.commands.findLast(c=>c.type==='ground' && c.generation===data.generation && c.id===data.id);
        if(!command) track.error='Ground receipt without a start command';
        else track.events.push({...command,...data,material:command.asphalt?'asphalt':'paving'});
      }
    });real.port.start();
    const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    const ready=ctx.audioWorklet.addModule(url).then(()=>{
      URL.revokeObjectURL(url);
      const tap=new Native(ctx,'osage-door-audio-probe',{numberOfInputs:1,numberOfOutputs:1,
        outputChannelCount:[1],channelCount:2,channelCountMode:'explicit'});
      tap.port.onmessage=({data:{frame,buf}})=>{
        track.firstFrame??=frame;
        if(frame!==track.firstFrame+track.frames)track.gap=true;
        if(track.frames>=ctx.sampleRate*75){track.overflow=true;return;}
        chunks.push(buf);track.frames+=buf.length/2;
      };
      real.connect(tap);tap.connect(ctx.destination);
    }).catch(error=>track.error=String(error));
    track.ready=()=>ready;
    track.energy=()=>chunks.reduce((total,chunk)=>total+chunk.reduce((s,v)=>s+v*v,0),0);
    track.bytes=()=>{
      const parts=[];
      for(const buf of chunks)parts.push(String.fromCharCode(...new Uint8Array(buf.buffer)));
      return btoa(parts.join(''));
    };
    return real;
  }});
}
