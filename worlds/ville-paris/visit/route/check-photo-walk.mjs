// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

// Keep the controller, collisions and guide in the page. Advance the
// local simulation clock in batches. Rasterise the photo stops and a crossing comparison.
function install(){
  window.errors=[];
  window.addEventListener('error',e=>errors.push(e.message));
  window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
  const request=window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame=cb=>{
    if(cb.name!=='frame')return request(cb);
    window.walkFrame=cb;
    return 0;
  };
  const tools=window.__THREE_DEVTOOLS__=new EventTarget();
  tools.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const render=r.render;
    r.render=function(...args){
      if(args[0].isScene)window.actor=args[0].getObjectByName('island-local-walker');
      if(window.picture){
        if(args[0].isScene && args[1].isPerspectiveCamera && !r.getRenderTarget())
          window.bridgeView={scene:args[0],draw:()=>render.apply(r,args),r};
        return render.apply(this,args);
      }
    };
  });
  let time;
  const now=performance.now.bind(performance);
  window.tick=(picture=false)=>{
    window.picture=picture;
    time??=now();
    time+=150;
    // The follow arm samples the monotonic clock independently.
    performance.now=()=>time;
    try{walkFrame(time);}
    finally{performance.now=now;window.picture=false;}
  };
}

function walk(){
  const button=document.querySelector('#photo-follow');
  if(button.hidden)throw Error('Missing photo walk');
  button.click();
  let frames=0,held=0,carImage,changed=0,carCalls,carTriangles,bank,plainBank;
  const {scene,draw,r}=window.bridgeView;
  const car=scene.getObjectByName('Local island crossing car'),start=car?.position.clone();
  const shadow=scene.getObjectByName('Road contacts');
  function sample(visible){
    car.visible=shadow.visible=visible;
    draw();
    const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  while(button.textContent==='Arrêter la marche'){
    if(++frames>1600)throw Error('No stop');
    tick();
    if(car && Math.abs(start.distanceTo(car.position)-32.13)<.015){
      if(!car.visible || shadow.userData.contacts!==1)throw Error('Unsupported car');
      if(++held===10){
        const before=sample(false),{calls,triangles}=r.info.render;
        const after=sample(true);
        carCalls=r.info.render.calls-calls;
        carTriangles=r.info.render.triangles-triangles;
        for(let i=0;i<before.length;i+=4)if(Math.abs(before[i]-after[i])>5)changed++;
        carImage=r.domElement.toDataURL();
        const trees=scene.getObjectByName('Eiffel bank trees');
        const tower=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.sourceId==='Q243');
        if(!trees?.visible || !tower?.visible)throw Error('Missing bank or tower');
        const planted={...r.info.render};
        trees.visible=false;
        const bare=sample(true);
        plainBank=r.domElement.toDataURL();
        bank={calls:planted.calls-r.info.render.calls,triangles:planted.triangles-r.info.render.triangles,
          pixels:0,tower:0,overlap:0};
        tower.visible=false;
        const empty=sample(true);
        trees.visible=tower.visible=true;
        for(let i=0;i<bare.length;i+=4){
          const tree=Math.abs(after[i]-bare[i])>5,landmark=Math.abs(bare[i]-empty[i])>5;
          if(tree)bank.pixels++;
          if(landmark)bank.tower++;
          if(tree && landmark)bank.overlap++;
        }
      }
    }
  }
  const metres=document.querySelector('#distance').textContent;
  for(let i=0;i<6;i++)tick();
  if(document.querySelector('#distance').textContent!==metres)throw Error('Walk continued');
  return {frames,metres,held,changed,carImage,carCalls,carTriangles,bank,plainBank,travel:car && start.distanceTo(car.position),ready:!document.querySelector('#photo-trip button').hidden};
}

function watchCrowd(){
  const {scene}=window.bridgeView;
  const people=scene.children.filter(n=>n.name.startsWith('district-passer/bridge-'));
  const player=window.actor?.position.clone();
  const previous=people.map(n=>[n.position.clone(),n.getObjectByName('thigh_l').quaternion.clone()]);
  for(let i=0;i<4;i++)tick();
  if(player && player.distanceTo(window.actor.position)>.01)throw Error('Stationary player moved');
  return people.filter((n,i)=>n.position.distanceTo(previous[i][0])>.65 &&
    n.getObjectByName('thigh_l').quaternion.angleTo(previous[i][1])>.01).length;
}

function compareCrowd(shoes=false){
  const {scene,draw,r}=window.bridgeView;
  const people=scene.children.filter(n=>n.name.startsWith('district-passer/bridge-'));
  const shadows=scene.getObjectByName(shoes?'island-shoe-contacts':'district-walker-contact-shadows');
  if(shoes && !shadows?.visible)throw Error('Missing shoe contacts');
  const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  function sample(visible){
    for(const node of shoes?[shadows]:[...people,shadows])node.visible=visible;
    draw();
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {calls,triangles}=r.info.render;
    return {pixels,calls,triangles,png:r.domElement.toDataURL()};
  }
  const a=sample(false),b=sample(true);
  let changed=0;
  for(let i=0;i<a.pixels.length;i+=4)if(Math.abs(a.pixels[i]-b.pixels[i])>5)changed++;
  return {people:people.length,shadows:shadows.count,changed,calls:b.calls-a.calls,
    triangles:b.triangles-a.triangles,before:a.png,after:b.png};
}

function compareRail(){
  const {scene,draw,r}=window.bridgeView;
  const mesh=scene.getObjectByName('Bir-Hakeim railing');
  if(!mesh)throw Error('Missing railing');
  const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  function sample(visible){
    mesh.visible=visible;
    draw();
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {calls,triangles}=r.info.render;
    return {pixels,calls,triangles,png:r.domElement.toDataURL()};
  }
  const a=sample(false),b=sample(true);
  let changed=0;
  for(let i=0;i<a.pixels.length;i+=4)if(Math.abs(a.pixels[i]-b.pixels[i])>5)changed++;
  return {w,h,changed,calls:b.calls-a.calls,triangles:b.triangles-a.triangles,before:a.png,after:b.png};
}

function capture(){
  const panel=document.querySelector('#photo-trip');
  panel.querySelector('button').click();
  tick(true);
  const album=document.querySelector('#album');
  const image=album.lastElementChild.querySelector('canvas');
  const {width,height}=image;
  const rgba=image.getContext('2d').getImageData(0,0,width,height).data;
  const tones=new Set();
  for(let i=0;i<rgba.length;i+=40)tones.add(rgba[i]);
  return {labels:[...album.querySelectorAll('figcaption')].map(e=>e.textContent),
    status:panel.innerText,actor:Boolean(window.actor?.visible),clip:window.actor?.userData.clip,tones:tones.size,png:image.toDataURL(),errors};
}

const [manifest,out,view,sound]=process.argv.slice(2);
const follow=view==='personnage',condition=process.argv.includes('--sunset')?'sunset':'sun';
await mkdir(out,{recursive:true});
await withReplayBrowser(manifest,async(tab,pin)=>{
  const origin=await tab.evaluate('location.origin');
  await tab.call('Page.enable');
  await tab.call('Page.bringToFront');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:760,height:645,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+install.toString()+')()'});
  await tab.call('Page.navigate',{url:origin+'/route.html?manifest=/manifests/'+pin+'.json&depart=cygnes&condition='+condition+(follow?'&vue=personnage':'')});
  await tab.waitFor("window.walkFrame && document.querySelector('#status')?.textContent.includes('quartier chargés')");
  await tab.evaluate('tick()');
  if(follow)await tab.waitFor('(tick(),window.actor?.visible)');
  if(sound==='son'){
    await tab.waitFor("!document.querySelector('#footstep-audio').disabled");
    await tab.call('Runtime.evaluate',{userGesture:true,expression:`(()=>{
      const button=document.querySelector('#footstep-audio');
      if(button.textContent!=='Pas et voiture' || button.getAttribute('aria-pressed')!=='false')
        throw Error('Unexpected sound control');
      window.motors=[];
      const send=MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage=function(row,...args){
        if(row?.type==='car' || row?.type==='car-stop')motors.push(row);
        return send.call(this,row,...args);
      };
      button.click();
    })()`});
    await tab.waitFor("document.querySelector('#footstep-audio').getAttribute('aria-pressed')==='true'");
  }
  const labels=[],images=new Set();
  for(const name of ['Île aux Cygnes','Pont de Bir-Hakeim','Vitrines de Passy']){
    if(labels.length===1){
      const pauses=await tab.evaluate(`(()=>{
        const follow=document.querySelector('#photo-follow'),canvas=document.querySelector('#walk');
        const distance=()=>document.querySelector('#distance').textContent;
        const actions=[()=>follow.click(),()=>canvas.blur(),
          ()=>canvas.dispatchEvent(new KeyboardEvent('keydown',{code:'Escape'}))];
        return actions.map(stop=>{
          follow.click();
          if(follow.textContent!=='Arrêter la marche')return false;
          tick();
          stop();
          const before=distance();
          for(let i=0;i<6;i++)tick();
          return follow.textContent==='Suivre le guide' && before===distance() ? true :
            {before,after:distance(),control:follow.textContent,focus:document.activeElement.id};
        });
      })()`);
      console.log({pauses});
      assert.deepEqual(pauses,[true,true,true]);
    }
    if(labels.length){
      const {carImage,plainBank,...step}=await tab.evaluate('('+walk.toString()+')()');
      if(carImage)await writeFile(join(out,'crossing.png'),Buffer.from(carImage.split(',')[1],'base64'));
      if(plainBank)await writeFile(join(out,'unplanted.png'),Buffer.from(plainBank.split(',')[1],'base64'));
      console.log(step);
      if(labels.length===1){
        const {calls,triangles,pixels,tower,overlap}=step.bank;
        assert(calls===1 && triangles>300 && triangles<=400);
        assert(pixels>200 && tower>100 && overlap===0);
      }
      assert(step.ready && step.frames>100);
      if(labels.length===1)assert(step.held>=10 && step.travel>124 && step.changed>100);
    }
    if(labels.length===1 && await tab.evaluate("document.querySelector('#bridge-crowd').checked")){
      await tab.waitFor("bridgeView.scene.children.filter(n=>n.name.startsWith('district-passer/bridge-')).length>=3");
      await tab.evaluate('tick()');
    }
    const {png,...row}=await tab.evaluate('('+capture.toString()+')()');
    labels.push(name);
    console.log(row);
    assert.deepEqual(row.errors,[]);
    assert.equal(row.actor,follow);
    if(follow){
      const {before,after,...result}=await tab.evaluate('('+compareCrowd.toString()+')(true)');
      console.log('shoes',result);
      assert(result.shadows===2 && result.changed>10 && result.calls===1 && result.triangles===96);
    }else assert(!await tab.evaluate("bridgeView.scene.getObjectByName('island-shoe-contacts')?.visible"));
    if(follow)assert.equal(row.clip,'Idle_Loop');
    assert.deepEqual(row.labels,labels);
    assert(row.tones>50);
    if(labels.length===1)assert.match(row.status,/Repère ↑ 8 m/);
    if(labels.length===3)assert.match(row.status,/Album terminé/);
    if(labels.length===2){
      const {before,after,...result}=await tab.evaluate('('+compareRail.toString()+')()');
      console.log('railing',result);
      for(const [key,frame] of Object.entries({before,after}))
        await writeFile(join(out,'rail-'+key+'.png'),Buffer.from(frame.split(',')[1],'base64'));
      assert.equal(result.calls,1);
      assert.equal(result.triangles,19200);
      assert(result.changed>250);
      if(await tab.evaluate("document.querySelector('#bridge-crowd').checked")){
        const {before,after,...crowd}=await tab.evaluate('('+compareCrowd.toString()+')()');
        console.log('crowd',crowd);
        for(const [key,frame] of Object.entries({before,after}))
          await writeFile(join(out,'crowd-'+key+'.png'),Buffer.from(frame.split(',')[1],'base64'));
        assert(crowd.people>=3 && crowd.people<=6 && crowd.shadows>0 && crowd.changed>60);
        const moving=await tab.evaluate('('+watchCrowd.toString()+')()');
        console.log({moving});
        assert(moving>=1);
        assert.equal(await tab.evaluate(`(()=>{
          document.querySelector('#bridge-crowd').click();
          tick();
          return bridgeView.scene.children.filter(n=>n.name.startsWith('district-passer/bridge-')).length;
        })()`),0);
        await tab.evaluate("document.querySelector('#bridge-crowd').click();tick();tick()");
        await tab.waitFor("bridgeView.scene.children.filter(n=>n.name.startsWith('district-passer/bridge-')).length>=3");
      }
    }
    images.add(png);
    await writeFile(join(out,'photo-'+labels.length+'.png'),Buffer.from(png.split(',')[1],'base64'));
  }
  assert.equal(images.size,3);
  if(sound==='son'){
    const stats=await tab.evaluate(`(()=>{
      const active=motors.filter(m=>m.type==='car');
      const idle=active.filter(m=>m.speed===0);
      // During the hold the visitor walks straight towards the opposite
      // pavement. The source stays on the right while its range decreases.
      const offsets=idle.map(m=>m.relative[0]);
      const ranges=idle.map(m=>Math.hypot(...m.relative));
      const stop=motors.filter(m=>m.type==='car-stop').length;
      return {commands:active.length,stop,final:motors.at(-1)?.type,idle:idle.length,
        approach:ranges[0]-ranges.at(-1),right:Math.min(...offsets),
        span:Math.max(...offsets)-Math.min(...offsets),
        peak:Math.max(...active.map(m=>m.speed)),
        valid:active.every((m,i)=>!m.wet && m.power===0 && m.wall===0 &&
          m.relative.every(Number.isFinite) && (!i || active[i-1].tick<m.tick))};
    })()`);
    console.log('motor',stats);
    assert(stats.valid && stats.idle>10 && stats.peak===5 && stats.approach>3 && stats.right>4 && stats.span<.25);
    assert.equal(stats.stop,1);
    assert.equal(stats.final,'car-stop');
  }
});
