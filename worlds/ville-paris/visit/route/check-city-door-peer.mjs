// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {checkSkinLight,walkLight,checkCourtHits} from './check-city-skin-light.mjs';
import {walkEye} from './check-city-eye-walk.mjs';
import {observeDoorAudio} from './live-door-pcm.mjs';

async function exercise(gateway,writer,listener,checkCourt,capture,transition) {
  const {joinVisit,openContent}=await import('/route/shared.js');
  let view,actor,pose;
  const peer=joinVisit(gateway,'websocket',writer,v=>{view=v;});
  const wait=async (condition,label)=>{
    const limit=performance.now()+6000;
    while(!condition()) {
      if(performance.now()>limit) throw Error(label+' '+view?.message+' '+[pose?.x,pose?.z,view?.state?.revision]);
      await new Promise(resolve=>setTimeout(resolve,20));
    }
  };
  try {
    const {base,digest}=await peer.descriptor;
    const content=await openContent(base,digest,new AbortController().signal);
    const recipe=await content.json('doorAcoustics');
    const [x,,z]=recipe.rooms[0].origin_m;
    const [sx,,sz]=recipe.source_m;
    const heading=Math.atan2(sx-x,sz-z);
    const depth=(a,b)=>(x-a)*Math.sin(heading)+(z-b)*Math.cos(heading);
    peer.onWalk((id,next)=>{actor=id;pose=next;});
    peer.ready();
    const local=writer===null;
    const action=document.querySelector('#city-door-action'),cue=document.querySelector('#city-door');
    const label=document.querySelector('#city-door-state');
    const ready=()=>local?view?.observer && !action.disabled:view?.enabled;
    await wait(()=>ready() && pose,'join');
    if(cue.hidden || action.hidden!==!local || (!local && !action.disabled)) throw Error('door access mismatch');
    const street=depth(listener[0],listener[2]),court=depth(pose.x,pose.z);
    if(!(street<0 && court>0)) throw Error('arrival '+[street,court,pose.x,pose.z,...listener]);
    const track=doorAudioTape.tracks.remote;
    const {scene,camera,renderer}=window.liveEye;
    const leaf=scene.getObjectByName(recipe.door_id);
    if(!leaf?.parent.visible) throw Error('missing replicated door');
    const canvas=renderer.domElement;
    // Turn with the regular municipal controls before comparing direct pixels.
    const centre=leaf.children[0].getWorldPosition(camera.position.clone());
    camera.worldToLocal(centre);
    const turns=Math.round(Math.atan2(-centre.x,-centre.z)*12/Math.PI);
    for(let i=0;i<Math.abs(turns);i++)
      canvas.dispatchEvent(new KeyboardEvent('keydown',{key:turns>0?'ArrowLeft':'ArrowRight'}));
    const paint=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    await paint();
    const gl=renderer.getContext();
    function sample() {
      renderer.render(scene,camera);
      const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
      gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      if(gl.getError()!==gl.NO_ERROR) throw Error('door readback');
      return pixels;
    }
    function contribution(object) {
      const shown=sample();
      let hidden;
      try {object.visible=false;hidden=sample();}
      finally {object.visible=true;renderer.render(scene,camera);}
      let count=0;
      for(let i=0;i<shown.length;i+=4)
        if(shown[i]!==hidden[i] || shown[i+1]!==hidden[i+1] || shown[i+2]!==hidden[i+2]) count++;
      return count;
    }
    let courtMesh;
    if(checkCourt) {
      scene.traverseVisible(node=>{
        if(node.userData.crossing?.kind==='courtyard') courtMesh=node;
      });
      if(!courtMesh || courtMesh.geometry.groups.length!==3 ||
         courtMesh.material.slice(1).some(m=>m.map.image.data.length!==256*256*4))
        throw Error('missing courtyard finishes');
    }
    function exposureComparison() {
      const gain=renderer.toneMappingExposure;
      const stats=()=>[renderer.info.render.calls,renderer.info.render.triangles];
      try {
        const on=sample(),draw=stats();
        renderer.toneMappingExposure=1;
        const off=sample();
        if(stats().join()!==draw.join()) throw Error('exposure draw count changed');
        let clipped=0,changed=0;
        const ceiling=[[],[]];
        for(let i=0;i<on.length;i+=4) {
          for(let j=i;j<i+3;j++) if(on[j]===255 && off[j]<255) clipped++;
          if(on[i+1]>off[i+1]) changed++;
          const x=(i/4)%gl.drawingBufferWidth,y=gl.drawingBufferHeight-1-Math.floor(i/4/gl.drawingBufferWidth);
          if(x>=305 && x<335 && y>=30 && y<90) {
            ceiling[0].push(off[i+1]);
            ceiling[1].push(on[i+1]);
          }
        }
        const contrast=ceiling.map(values=>{
          values.sort((a,b)=>a-b);
          return values[Math.floor(.95*values.length)]-values[Math.floor(.05*values.length)];
        });
        return {gain,draw,changed,clipped,contrast};
      } finally {renderer.toneMappingExposure=gain;}
    }
    function lightComparison(mesh) {
      const gate=mesh.userData.passageOpen,relief=mesh.userData.passageReliefGain;
      const gain=renderer.toneMappingExposure;
      renderer.toneMappingExposure=1;
      const original=mesh.material;
      const baseline=original.map(m=>m.clone());
      const stats=()=>[renderer.info.render.calls,renderer.info.render.triangles];
      try {
        const on=sample(),draw=stats();
        relief.value=0;
        const smooth=sample();
        if(stats().join()!==draw.join()) throw Error('relief draw cost changed');
        relief.value=1;
        gate.value=0;
        const blocked=sample();
        mesh.material=baseline;
        const flat=sample();
        if(stats().join()!==draw.join()) throw Error('passage draw cost changed');
        let darker=0,street=0,raised=0,recessed=0,clipped=0;
        for(let i=0;i<on.length;i+=4) {
          if(on[i+1]-smooth[i+1]>=2) raised++;
          if(smooth[i+1]-on[i+1]>=2) recessed++;
          for(let j=i;j<i+3;j++) if(on[j]===255 && smooth[j]<255) clipped++;
          if(flat[i+1]-on[i+1]>10) darker++;
          if(on[i+1]-blocked[i+1]>5) street++;
        }
        if(darker<1000 || street<1000) throw Error('missing daylight '+[darker,street]);
        if(raised<500 || recessed<500 || clipped) throw Error('relief response '+[raised,recessed,clipped]);
        return {draw,darker,street,raised,recessed,clipped};
      } finally {
        relief.value=1;
        gate.value=1;
        renderer.toneMappingExposure=gain;
        mesh.material=original;
        baseline.forEach(m=>m.dispose());
        renderer.render(scene,camera);
      }
    }
    function skinComparison(mesh) {
      const {passageSkin:skin,passageOrigin:origin}=mesh.userData;
      const startX=origin.value.x;
      const cost=()=>[renderer.info.render.calls,renderer.info.render.triangles];
      try {
        const on=sample(),draw=cost();
        skin.value=0;
        const off=sample();
        if(cost().join()!==draw.join()) throw Error('skin draw count changed');
        // Keep this animation pose and displace the whole light volume.
        origin.value.x=startX+30;
        const outside=sample();
        skin.value=1;
        const control=sample();
        let darker=0,brighter=0,leak=0;
        for(let i=0;i<on.length;i+=4) {
          if(off[i]-on[i]>10) darker++;
          if(on[i]-off[i]>10) brighter++;
          if(outside[i]!==control[i] || outside[i+1]!==control[i+1] || outside[i+2]!==control[i+2]) leak++;
        }
        if(darker<500 || leak) throw Error('skin control '+[darker,brighter,leak]);
        return {draw,darker,brighter,leak};
      } finally {
        skin.value=1;
        origin.value.x=startX;
        renderer.render(scene,camera);
      }
    }
    const phases=[];
    let drawnAngle;
    const after=scene.onAfterRender;
    scene.onAfterRender=function(active,world,eye) {
      after.apply(this,arguments);
      if(eye===camera && !active.getRenderTarget() && leaf.parent.visible) drawnAngle=leaf.rotation.y;
    };
    for(const open of [false,true,false,true]) {
      if(phases.length) {
        drawnAngle=undefined;
        if(local) {
          if(phases.length===2) {
            for(const repeat of [false,true])
              canvas.dispatchEvent(new KeyboardEvent('keydown',{key:'e',repeat}));
          } else {
            action.click();
            action.click();
          }
          if(!action.disabled) throw Error('door still enabled during pending action');
        } else peer.submit();
        await wait(()=>ready() && !view.pending && view.state.open===open &&
          label.dataset.revision===String(phases.length) &&
          (!local || label.dataset.receipt===String(phases.length)),'door');
      }
      await wait(()=>leaf.parent.visible && leaf.rotation.y===(open?-Math.PI/2:0),'leaf');
      if(phases.length) await wait(()=>drawnAngle===leaf.rotation.y,'municipal repaint');
      if(courtMesh && courtMesh.userData.passageOpen?.value!==Number(open)) throw Error('wrong light state');
      const adapt=new URLSearchParams(location.search).get('exposure')==='passage';
      if(adapt) await wait(()=>canvas.dataset.adapting==='false','adaptation');
      const light=courtMesh && phases.length===1 ? lightComparison(courtMesh) : undefined;
      if(adapt && light) light.eye=exposureComparison();
      if(light && new URLSearchParams(location.search).get('walkers')==='1')
        light.skin=skinComparison(courtMesh);
      const pixels=contribution(leaf);
      const lining=courtMesh && contribution(courtMesh);
      if(capture && phases.length===1) window.openPassage=canvas.toDataURL();
      const start=track.events.length;
      const batches=phases.length===3?4:2;
      for(let i=0;i<batches;i++) {
        const end=pose.applied+24n;
        const steps=Array.from({length:24},()=>({heading,forward:open?-1:1,right:0,run:false}));
        if(peer.sendWalk(actor,pose.applied+1n,steps)===false) throw Error('walk refused');
        await wait(()=>pose.applied>=end,'walk');
      }
      await wait(()=>track.events.length>start,'remote strike');
      phases.push({pixels,lining,light,revision:String(view.state.revision),open:view.state.open,depth:depth(pose.x,pose.z),
        events:track.events.slice(start).map(e=>[e.id,e.energy])});
    }
    scene.onAfterRender=after;
    const walk=transition && await transition({peer,actor,current:()=>pose,wait,depth,heading,mesh:courtMesh,recipe});
    const route={door:recipe.door_id,origin:recipe.rooms[0].origin_m,source:recipe.source_m,
      exit:recipe.rooms[1].bounds_m[1][2],street:recipe.rooms[0].bounds_m[0][2]};
    return {route,walk,operator:local?'municipal':'peer',buffer:[gl.drawingBufferWidth,gl.drawingBufferHeight],actor:String(actor),street,court,phases,applied:Number(pose.applied)};
  } finally {peer.stop();}
}

export async function checkDoorPeer(tab,gateway,writer,first) {
  await tab.evaluate('('+observeDoorAudio.toString()+')()');
  await tab.evaluate(`window.AudioContext=class extends window.AudioContext {
    constructor(opts) {super({...opts,sinkId:{type:'none'}});if(this.sinkId.type!=='none') throw Error('silent sink');}
  };void 0`);
  await tab.waitFor("!document.querySelector('#local-sound').disabled");
  const {x,y}=await tab.evaluate(`(()=>{
    const r=document.querySelector('#local-sound').getBoundingClientRect();
    return {x:r.x+r.width/2,y:r.y+r.height/2};
  })()`);
  for(const type of ['mousePressed','mouseReleased'])
    await tab.call('Input.dispatchMouseEvent',{type,x,y,button:'left',clickCount:1});
  await tab.waitFor("document.querySelector('#local-sound').getAttribute('aria-pressed')==='true'");
  const walking=process.env.OSAGE_CITY_LIGHT_WALK==='1';
  const moving=process.env.OSAGE_CITY_EYE_WALK==='1';
  const checkCourt=moving || walking || process.env.OSAGE_CITY_EXPOSURE==='1' || process.env.OSAGE_CITY_COURTYARD==='1';
  if(checkCourt) console.error('aperture',await tab.evaluate('('+checkSkinLight.toString()+')()'));
  if(process.env.OSAGE_CITY_SKY_CAPTURE) console.error("court rays",await tab.evaluate("("+checkCourtHits.toString()+")()"));
  const ui=process.env.OSAGE_CITY_UI_CAPTURE;
  if(ui) {
    await tab.waitFor("!document.querySelector('#city-door').hidden");
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    await writeFile(ui,Buffer.from(data,'base64'),{flag:'wx'});
  }
  const capture=process.env.OSAGE_CITY_CAPTURE;
  const args=[gateway,writer,JSON.parse(first.local),checkCourt,Boolean(capture)];
  const continuation=walking?walkLight.toString():'undefined';
  const result=await tab.evaluate('('+exercise.toString()+')(...'+JSON.stringify(args)+','+continuation+')');
  assert.ok(first.actor && result.actor && result.actor!==first.actor);
  assert.equal(result.applied,walking?840:240);
  assert.deepEqual(result.phases.map(p=>[p.revision,p.open]),[['0',false],['1',true],['2',false],['3',true]]);
  const closed=result.phases.filter(p=>!p.open).map(p=>p.pixels);
  const opened=result.phases.filter(p=>p.open).map(p=>p.pixels);
  assert.ok(Math.min(...opened)>1000 && Math.min(...closed)>Math.max(...opened),JSON.stringify(result));
  if(moving || process.env.OSAGE_CITY_EXPOSURE==='1') {
    const eye=result.phases[1].light.eye;
    assert.ok(eye.gain>1 && eye.gain<=4 && eye.changed>10000,JSON.stringify(eye));
    assert.equal(eye.clipped,0);
    if(!result.phases[1].light.skin)
      assert.ok(eye.contrast[1]>eye.contrast[0],JSON.stringify(eye));
  }
  if(checkCourt) {
    const coverage=open=>result.phases.filter(p=>p.open===open).map(p=>p.lining);
    assert.ok(Math.min(...coverage(true))>Math.max(...coverage(false))+1000,JSON.stringify(result));
  }
  if(capture) {
    const png=await tab.evaluate('window.openPassage');
    await writeFile(capture,Buffer.from(png.split(',')[1],'base64'),{flag:'wx'});
  }
  let depth=result.court,last=0;
  for(const phase of result.phases) {
    const crossing=phase.revision==='3';
    const expected=depth+(phase.open?-1:1)*(crossing?96:48)*1.4/60;
    assert.ok((crossing?phase.depth<0:phase.depth>0) && Math.abs(phase.depth-expected)<.01,JSON.stringify(result));
    depth=phase.depth;
    assert.ok(phase.events.length);
    for(const [id,energy] of phase.events) {
      assert.ok(id>last);
      last=id;
      assert.deepEqual(energy,phase.open?[1,1,1]:[.25,.04,.0025]);
    }
  }
  const end=await tab.evaluate("({...document.querySelector('canvas').dataset})");
  assert.equal(end.actor,first.actor);
  assert.equal(end.applied,'0');
  assert.equal(end.local,first.local);
  if(moving) {
    const file=process.env.OSAGE_CITY_EYE_CAPTURE;
    const sky=process.env.OSAGE_CITY_SKY_CAPTURE;
    const args=[result.route,first.actor,Boolean(file),Boolean(sky)];
    result.eye=await tab.evaluate('('+walkEye.toString()+')(...'+JSON.stringify(args)+')');
    if(sky) {
      const png=await tab.evaluate('window.inCourt');
      await writeFile(sky,Buffer.from(png.split(',')[1],'base64'),{flag:'wx'});
    }
    if(file) {
      const png=await tab.evaluate('window.insidePassage');
      await writeFile(file,Buffer.from(png.split(',')[1],'base64'),{flag:'wx'});
    }
  }
  delete result.route;
  return result;
}
