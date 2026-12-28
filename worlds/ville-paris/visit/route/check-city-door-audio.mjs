// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// The session check has already completed. Use a fresh document for an
// isolated stationary listener, with the same verified visit revision.
async function probe(digest) {
  const {cityFootsteps}=await import('/route/city-footsteps.mjs');
  const {openContent}=await import('/route/content.js');
  const stop=new AbortController();
  const content=await openContent(new URL('/',location.href),digest,stop.signal);
  const recipe=await content.json('doorAcoustics');
  window.AudioContext=class extends window.AudioContext {
    constructor(opts) {
      super({...opts,sinkId:{type:'none'}});
      if(this.sinkId.type!=='none') throw Error('expected silent audio');
    }
  };
  const commands=[];
  window.AudioWorkletNode=class extends window.AudioWorkletNode {
    constructor(...args) {
      super(...args);
      const send=this.port.postMessage.bind(this.port);
      this.port.postMessage=(data,...rest)=>{
        if(data.type==='ground') commands.push(structuredClone(data));
        return send(data,...rest);
      };
    }
  };
  const button=document.querySelector('#local-sound'),canvas=document.querySelector('canvas');
  const sound=cityFootsteps(content,stop.signal,canvas,true,{});
  const wait=async ready=>{
    const limit=performance.now()+8000;
    while(!ready()) {
      if(performance.now()>limit) throw Error(button.title || 'worklet timeout');
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  };
  try {
    await wait(()=>!button.disabled);
    window.doorProbeReady=true;
    await wait(()=>button.getAttribute('aria-pressed')==='true');
    const [ex,ey,ez]=recipe.listener_m,[x,,z]=recipe.source_m;
    const state=revision=>({id:recipe.door_id,open:revision===1n,revision});
    sound.listen({x:ex,y:ey-1.65,z:ez},0);
    sound.door(state(0n));
    sound.emit({pose:{translation:{x,y:recipe.rooms[0].origin_m[1],z}},speed:1.4,sequence:37,material:'paving'});
    await wait(()=>canvas.dataset.nearbyAccepted==='1');
    for(const revision of [1n,1n,2n]) sound.door(state(revision));
    return commands;
  } finally {stop.abort();}
}

export async function checkDoorAudio(tab,url,digest) {
  await tab.call('Page.navigate',{url:url.href});
  await tab.waitFor("document.querySelector('canvas')?.dataset.state==='join'");
  await tab.evaluate('void (window.doorProbe=('+probe.toString()+')('+JSON.stringify(digest)+'))');
  await tab.waitFor('window.doorProbeReady');
  const {x,y}=await tab.evaluate(`(()=>{
    const r=document.querySelector('#local-sound').getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  for(const type of ['mousePressed','mouseReleased'])
    await tab.call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  const commands=await tab.evaluate('window.doorProbe');
  assert.deepEqual(commands.map(c=>c.speed),[Math.fround(1.4),0,0]);
  assert.equal(commands[0].sequence,37);
  const closed=[.25,.04,.0025];
  assert.deepEqual(commands.map(c=>c.energy),[closed,[1,1,1],closed]);
  for(const row of commands) {
    assert.equal(row.id,commands[0].id);
    assert.deepEqual(row.relative,commands[0].relative);
  }
  console.error('stationary listener',commands.map(c=>[c.id,c.speed,c.energy]));
}
