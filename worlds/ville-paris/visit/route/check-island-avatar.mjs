// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

function barkTrial(){
  const {main,eye,r}=window;
  const trees=main.getObjectsByProperty('isMesh',true)
    .filter(m=>m.userData.name?.startsWith('visual/Cygnes-tree-'));
  const materials=trees.map(m=>m.material);
  const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  function draw(){
    r.render(main,eye);
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const {calls,triangles}=r.info.render;
    return {pixels,calls,triangles,png:r.domElement.toDataURL()};
  }
  // Three clones keep the vertex colours and omit the compile callback.
  for(const tree of trees)tree.material=tree.material.clone();
  const a=draw();
  trees.forEach((tree,i)=>{
    tree.material.dispose();
    tree.material=materials[i];
  });
  const b=draw();
  let changed=0;
  for(let i=0;i<a.pixels.length;i+=4)
    if(Math.abs(a.pixels[i]-b.pixels[i])>5)changed++;
  return {changed,w,h,trees:trees.length,calls:[a.calls,b.calls],triangles:[a.triangles,b.triangles],
    before:a.png,after:b.png,errors:window.errors};
}

function shadowTrial(){
  const {main,eye,actor,r}=window;
  const path=main.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='collider/cygnes');
  const {lampWalkers,lampParts}=r.properties.get(path.material).uniforms;
  if(lampWalkers.value!==1 || !lampParts.value.every(Number.isFinite))throw Error('missing local pose');
  const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  function draw(count){
    lampWalkers.value=count;
    r.render(main,eye);
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,calls:r.info.render.calls,png:r.domElement.toDataURL()};
  }
  const a=draw(0),b=draw(1);
  let dark=0,bright=0;
  for(let i=0;i<a.pixels.length;i+=4){
    const d=a.pixels[i]-b.pixels[i];
    if(d>5)dark++;
    if(d< -1)bright++;
  }
  return {dark,bright,calls:[a.calls,b.calls],before:a.png,after:b.png};
}

const [manifest,out]=process.argv.slice(2);
await mkdir(out,{recursive:true});
await withReplayBrowser(manifest,async(tab,pin)=>{
  const origin=await tab.evaluate('location.origin');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1152,height:860,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.enable');
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.errors=[];
    const report=console.error;
    console.error=(...args)=>{errors.push(args.join(" "));report(...args);};
    window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
    window.addEventListener('error',e=>errors.push(e.error?.stack??e.message));
    const tools=window.__THREE_DEVTOOLS__=new EventTarget();
    tools.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer)return;
      const render=r.render;
      r.render=function(scene,camera){
        if(camera.isPerspectiveCamera && scene.isScene){
          window.main=scene;
          window.actor=scene.getObjectByName('island-local-walker');
          if(!r.getRenderTarget()){window.eye=camera;window.r=r;}
        }
        return render.apply(this,arguments);
      };
    });
  `});
  await tab.call('Page.navigate',{url:origin+'/route.html?manifest=/manifests/'+pin+'.json&depart=cygnes&condition=sun&vue=personnage'});
  await tab.waitFor("document.querySelector('#status')?.textContent.includes('quartier chargés')");
  await tab.waitFor("window.actor?.visible || errors.length || document.body.innerText.includes('Personnage local indisponible')");
  {
    const {before,after,...result}=await tab.evaluate('('+barkTrial.toString()+')()');
    console.log('bark',result);
    for(const [name,png] of Object.entries({before,after}))
      await writeFile(join(out,name+'.png'),Buffer.from(png.split(',')[1],'base64'));
    assert.deepEqual(result.errors,[]);
    assert.equal(result.trees,8);
    assert.equal(result.calls[0],result.calls[1]);
    assert.equal(result.triangles[0],result.triangles[1]);
    assert(result.changed>500);
  }
  const snap=async name=>{
    const row=await tab.evaluate(`({errors,clip:window.actor?.userData.clip,pos:window.actor?.position.toArray(),
      heading:window.actor?.rotation.y,visible:window.actor?.visible,cam:window.eye?.position.toArray(),
      status:document.querySelector('#status').textContent})`);
    console.log(name,row);
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(out,name+'.png'),Buffer.from(data,'base64'));
    assert.deepEqual(row.errors,[]);
    return row;
  };
  // Turn away from the stairs, then recover the original view using
  // both controls. Neither operation should restart or advance the walk.
  const baseline=await tab.evaluate(`({yaw:eye.rotation.y,pitch:eye.rotation.x,
    pos:actor.position.toArray(),distance:document.querySelector('#distance').value})`);
  for(const key of [true,false]){
    const {x,y}=await tab.evaluate(`(()=>{
      const r=document.querySelector('#walk').getBoundingClientRect();
      return {x:r.x+r.width/3,y:r.y+r.height/3};
    })()`);
    const mouse=(type,params)=>tab.call('Input.dispatchMouseEvent',{type,x,y,...params});
    await mouse('mouseMoved',{});
    await mouse('mousePressed',{button:'left',buttons:1,clickCount:1});
    await mouse('mouseMoved',{button:'left',buttons:1,x:x+145,y:y+75});
    await mouse('mouseReleased',{button:'left',buttons:0,x:x+145,y:y+75,clickCount:1});
    await tab.waitFor(`Math.abs(eye.rotation.y - ${baseline.yaw})>.4 && Math.abs(eye.rotation.x - ${baseline.pitch})>.2`);
    if(key){
      for(const type of ['keyDown','keyUp'])await tab.call('Input.dispatchKeyEvent',{type,code:'KeyC',key:'c'});
    }else{
      assert(await tab.evaluate("!document.querySelector('#face-waypoint').hidden"));
      await tab.evaluate("document.querySelector('#face-waypoint').click()");
    }
    await tab.waitFor(`Math.abs(eye.rotation.y - ${baseline.yaw})<1e-5 && Math.abs(eye.rotation.x - ${baseline.pitch})<1e-5`);
    assert(await tab.evaluate("document.activeElement===document.querySelector('#walk')"));
    assert.deepEqual(await tab.evaluate('actor.position.toArray()'),baseline.pos);
    assert.equal(await tab.evaluate("document.querySelector('#distance').value"),baseline.distance);
    console.log('waypoint',key?'keyboard':'button',baseline);
  }
  await tab.waitFor("!document.querySelector('#photo-trip').hidden");
  const idle=await snap('idle');
  await tab.evaluate(`(()=>{
    const canvas=document.querySelector('#walk');
    canvas.focus();
    for(let i=0;i<2;i++)canvas.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyP'}));
  })()`);
  await tab.waitFor("document.querySelector('#album canvas')");
  const photo=await tab.evaluate(`(()=>{
    const image=document.querySelector('#album canvas'),{width,height}=image;
    const rgba=image.getContext('2d').getImageData(0,0,width,height).data;
    const tones=new Set();
    for(let i=0;i<rgba.length;i+=40)tones.add(rgba[i]);
    return {width,height,tones:tones.size,name:document.querySelector('#album').textContent};
  })()`);
  console.log('photo',photo);
  assert(photo.width<=640 && photo.height<=360 && photo.tones>50);
  assert.equal(photo.name,'Île aux Cygnes');
  assert.equal(await tab.evaluate("document.querySelector('#photo-trip strong').textContent"),' · Repère ↑ 8 m');
  await snap('album');
  await tab.evaluate("document.querySelector('#photo-trip button:last-child').click()");
  await tab.waitFor("!document.querySelector('#album canvas') && !document.querySelector('#photo-trip').hidden");
  await tab.evaluate("document.querySelector('#photo-trip button').click()");
  await tab.waitFor("document.querySelector('#album canvas')");
  assert.equal(idle.clip,'Idle_Loop');
  await tab.evaluate(`(()=>{
    const canvas=document.querySelector('#walk');
    window.walk=(down,run=false)=>canvas.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',
      {bubbles:true,code:'KeyZ',shiftKey:run}));
    window.modes=()=>main.getObjectsByProperty('isMesh',true).filter(m=>m.userData.name==='collider/cygnes')
      .map(m=>m.material.customProgramCacheKey());
    canvas.focus();walk(true);
  })()`);
  await tab.waitFor("actor.userData.clip==='Walk_Loop' && actor.position.z<35.5");
  const walk=await snap('walk');
  assert.equal(walk.clip,'Walk_Loop');
  assert.deepEqual(await tab.evaluate('modes()'),['cygnes-capsules-v1']);
  await tab.evaluate('walk(true,true)');
  await tab.waitFor("actor.userData.clip==='Jog_Fwd_Loop' && actor.position.y>-4.45");
  const run=await snap('run');
  assert.equal(run.clip,'Jog_Fwd_Loop');
  await tab.evaluate('walk(false)');
  await tab.waitFor("actor.userData.clip==='Idle_Loop'");
  const stop=await snap('stop');
  assert(stop.pos[1]>idle.pos[1]+.28);
  await tab.evaluate(`(()=>{
    window.skin=()=>actor.getObjectsByProperty('isSkinnedMesh',true).filter(m=>m.material.isMeshStandardMaterial);
    window.originals=skin().map(m=>m.material);
    return originals.length;
  })()`);
  for(const name of ['night','night-rain','rain','sunset','day','sun']){
    await tab.evaluate("(()=>{const s=document.querySelector('#visit-condition');s.value='"+name+"';s.dispatchEvent(new Event('change'));})()");
    const base=name.includes('rain')?'grenelle-rain-cover-v3':['sun','sunset'].includes(name)?'cygnes-capsules-v1':'cygnes-box-pcf';
    const night=name.startsWith('night');
    const material=night?base+'-cygnes-lamp-shadows-v1':base;
    await tab.waitFor("modes()[0]==='"+material+"' && actor.visible");
    if(night){
      await tab.waitFor("skin().length>0 && skin().every(m=>m.material.customProgramCacheKey().endsWith('-cygnes-lanterns-v1'))");
      await snap(name);
      const {before,after,...result}=await tab.evaluate('('+shadowTrial.toString()+')()');
      for(const [suffix,frame] of Object.entries({before,after}))
        await writeFile(join(out,name+'-'+suffix+'.png'),Buffer.from(frame.split(',')[1],'base64'));
      console.log(name,result);
      assert(result.dark>100 && !result.bright && result.calls[0]===result.calls[1]);
    }else assert(await tab.evaluate("skin().every((m,i)=>m.material===originals[i])"));
    assert.deepEqual(await tab.evaluate('errors'),[]);
  }
  await tab.evaluate("document.querySelector('#walk-follow').click()");
  await tab.waitFor("!actor.visible");
  assert(await tab.evaluate("!main.getObjectByName('island-shoe-contacts').visible"));
  assert.deepEqual(await tab.evaluate('modes()'),['cygnes-box-pcf']);
  await tab.evaluate("document.querySelector('#walk-follow').click()");
  await tab.waitFor("actor.visible");
  const back=await tab.evaluate('actor.position.toArray()');
  assert(Math.hypot(...back.map((v,i)=>v-stop.pos[i]))<.01);
  assert.deepEqual(await tab.evaluate('errors'),[]);
});
