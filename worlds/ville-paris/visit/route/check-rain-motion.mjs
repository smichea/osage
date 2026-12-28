// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

function measure(eye,target,name){
  routeAudit.setView(eye,target);
  const {scene,r,camera}=window.mainPass,view=camera.clone(),gl=r.getContext();
  const water=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine);
  const state=water.material.userData.seine,mode=state.motion,step=1.4/60;
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  if(w!==1280 || h!==720 || state.time.value!==0 ||
     view.position.distanceTo(view.position.clone().fromArray(eye))>1e-6)throw Error(JSON.stringify({w,h,time:state.time.value,position:view.position,eye}));
  const origin=view.position.clone();
  function draw(distance,lateral=false,read=true){
    view.position.copy(origin);
    if(Array.isArray(distance)){
      view.position.x+=distance[0];
      view.position.z+=distance[1];
    }else{
      view.position.x+=distance*(lateral ? .84040900428 : .54195267831);
      view.position.z+=distance*(lateral ? -.54195267831 : .84040900428);
    }
    const before=state.refreshes;
    r.render(scene,view);
    const pixels=read?new Uint8Array(w*h*4):null;
    if(read)gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,fresh:state.refreshes-before,calls:r.info.render.calls};
  }
  function delta({pixels:a,fresh,calls},{pixels:b,calls:baseline}){
    let n=0,sum=0,peak=0;
    for(let i=0;i<a.length;i+=4){
      const x=Math.abs(a[i]-b[i]),y=Math.abs(a[i+1]-b[i+1]),z=Math.abs(a[i+2]-b[i+2]);
      if(Math.max(x,y,z)>5)n++;
      sum+=x+y+z;
      peak=Math.max(peak,x,y,z);
    }
    return {n,peak,mean:sum/(w*h*3),fresh,calls,baseline};
  }
  const tests=[];
  for(const [distance,lateral] of [[step,false],[-step,false],[.0249,false],[-.0249,true],[.0249,true]]){
    state.dirty=true;
    draw(0,false,false);
    state.motion='ray';
    const ray=draw(distance,lateral);
    draw(0,false,false);
    // Apply the alternative height model only to the audit lookup.
    state.motion='anchor';
    const material=water.material,before=material.onBeforeRender;
    const sampled=state.refreshes;
    material.onBeforeRender=function(...args){
      before.apply(this,args);
      if(state.refreshes!==sampled)return;
      const weight=7/(7+eye[1]+6);
      const shift=origin.clone().sub(view.position).multiplyScalar(weight);
      const matrix=r.properties.get(material).uniforms.seineMatrix.value;
      matrix.multiply(matrix.clone().makeTranslation(shift.x,-shift.z,0));
    };
    const deck=draw(distance,lateral);
    material.onBeforeRender=before;
    draw(0,false,false);
    state.motion=mode;
    const rain=draw(distance,lateral);
    state.dirty=true;
    const exact=draw(distance,lateral);
    tests.push({ray:delta(ray,exact),deck:delta(deck,exact),rain:delta(rain,exact)});
  }
  state.motion=mode;
  const frames=[],guards={},diagonal=[];
  if(name!=='low'){
    const {x,z}=view.getWorldDirection(origin.clone()),length=Math.hypot(x,z);
    for(const [axial,sign] of [[-.0029,1],[.0029,1],[-.0029,-1],[.0029,-1],[.0031,1],[-.0079,1]]){
      const along=axial/length,side=sign*Math.sqrt(.0249**2-along**2);
      const offset=[(x*along-z*side)/length,(z*along+x*side)/length];
      state.dirty=true;
      draw(0,false,false);
      const candidate=draw(offset);
      state.dirty=true;
      diagonal.push(delta(candidate,draw(offset)));
    }
  }
  if(name==='deck'){
    state.dirty=true;
    state.motion='full';
    const ref=Array.from({length:8},(_,i)=>draw(i*step));
    state.motion=mode;
    state.dirty=true;
    for(let i=0;i<8;i++)frames.push(delta(draw(i*step),ref[i]));
    guards.stop=draw(7*step,false,false).fresh;
    guards.distance=draw(7*step+.026,false,false).fresh;
    view.rotateY(.001);
    guards.yaw=draw(7*step+.027,false,false).fresh;
    view.zoom=1.01;
    view.updateProjectionMatrix();
    guards.zoom=draw(7*step+.028,false,false).fresh;
    origin.y+=.01;
    guards.height=draw(7*step+.029,false,false).fresh;
    state.time.value=.25;
    guards.expired=draw(7*step+.030,false,false).fresh;
    state.time.value=0;
  }
  state.dirty=true;
  return {mode,tests,frames,guards,diagonal};
}

await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  await tab.call('Page.enable');
  await tab.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:`
    const tools=window.__THREE_DEVTOOLS__=new EventTarget();
    tools.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer)return;
      const render=r.render;
      r.render=function(scene,camera){
        if(!r.getRenderTarget() && camera.isPerspectiveCamera && scene.isScene)
          window.mainPass={r,scene,camera};
        return render.apply(this,arguments);
      };
    });
  `});
  const site=await tab.evaluate('location.origin');
  await tab.call('Page.navigate',{url:site+'/route.html?manifest=/manifests/'+pin+'.json&depart=cygnes&condition=rain&audit=stone'});
  await tab.waitFor('window.routeAudit?.loaded()');
  await tab.evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
  await tab.waitFor('window.mainPass?.r.domElement.width===1280 && mainPass.r.domElement.height===720');
  const centre=[507.688,0,-286.7],results={};
  for(const [name,eye,target] of [
    ['deck',[26.62,1,20.52],centre],
    ['island',[7,1,39],[0,-5,32]],
    ['spawn',[52.63806,.788,66.06312],centre],
    ['low',[7,-4.75,39],[3,-5.95,35]]
  ]){
    const args=JSON.stringify([eye,target,name]);
    const result=await tab.evaluate('('+measure.toString()+')(...'+args+')');
    console.log(name,JSON.stringify(result));
    results[name]=result;
  }
  const within=f=>f.n<=.003*1280*720 && f.mean<.1;
  for(const [name,{tests,mode}] of Object.entries(results)){
    assert.equal(mode,'rain');
    for(const [i,pair] of tests.entries()){
      const required=name==='low' || name==='island' || i>=3;
      assert.equal(pair[mode].fresh,Number(required),name+' pose '+i);
      assert.equal(pair.ray.fresh,name==='low'?1:0);
      assert.equal(pair.deck.fresh,name==='low'?1:0);
      assert(within(pair[mode]),name+' '+JSON.stringify(pair));
    }
  }
  for(const name of ['deck','spawn','island']){
    const {diagonal}=results[name];
    assert.deepEqual(diagonal.map(f=>f.fresh),[0,0,0,0,1,1]);
    assert(diagonal.every(within),name+' diagonal '+JSON.stringify(diagonal));
  }
  const {frames,guards}=results.deck;
  assert(Object.values(guards).every(v=>v===1));
  assert(frames.every(within));
  assert(frames.reduce((s,f)=>s+f.calls,0)<=.8*frames.reduce((s,f)=>s+f.baseline,0));
});
