// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function compareLamps(){
  const T=await import('/three/build/three.module.js');
  const {scene,r,camera}=window.islandPass;
  const sample=new T.Scene(),gl=r.getContext();
  const names=['collider/cygnes','collider/cygnes-wall','visual/Cygnes'];
  const receivers=scene.getObjectsByProperty('isMesh',true)
    .filter(m=>names.includes(m.userData.name)||m.name==='Cygnes grass');
  if(receivers.length!==4)throw Error('wrong receiver count');
  for(const light of scene.children.filter(n=>n.isLight && n.visible))sample.add(light.clone());
  for(const src of receivers){
    const mesh=new T.Mesh(src.geometry,src.material);
    src.matrixWorld.decompose(mesh.position,mesh.quaternion,mesh.scale);
    sample.add(mesh);
  }
  function draw(){
    r.render(sample,camera);
    const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return pixels;
  }
  const lit=draw();
  const energy=r.properties.get(receivers[0].material).uniforms.islandEnergy.value;
  const original=energy.clone();
  try{
    energy.setRGB(0,0,0);
    const plain=draw();
    const glass=scene.getObjectByName('Cygnes lanterns');
    for(let i=0;i<glass.count;i++){
      const lamp=new T.PointLight(0xffbf79,15,7.5,2);
      const m=new T.Matrix4();
      glass.getMatrixAt(i,m);
      lamp.position.set(0,1.455,0).applyMatrix4(m).applyMatrix4(glass.matrixWorld);
      sample.add(lamp);
    }
    const reference=draw();
    let changed=0,error=0,peak=0;
    for(let i=0;i<lit.length;i+=4){
      if(lit[i]-plain[i]>5)changed++;
      for(let j=0;j<3;j++){
        const d=Math.abs(lit[i+j]-reference[i+j]);
        error+=d;
        peak=Math.max(peak,d);
      }
    }
    const fixtures=new T.Scene();
    for(const src of [glass,scene.getObjectByName('Cygnes lamp posts')]){
      const copy=src.clone();
      src.matrixWorld.decompose(copy.position,copy.quaternion,copy.scale);
      fixtures.add(copy);
    }
    r.render(fixtures,camera);
    const {calls,triangles}=r.info.render;
    for(const copy of fixtures.children)copy.dispose();
    return {changed,peak,mean:error/(lit.length*.75),calls,triangles,errors};
  }finally{
    energy.copy(original);
  }
}

const [manifest,out]=process.argv.slice(2);
await withReplayBrowser(manifest,async(tab,pin)=>{
  const origin=await tab.evaluate('location.origin');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1152,height:860,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.enable');
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.errors=[];
    window.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
    const report=console.error;
    console.error=(...args)=>{errors.push(args.join(' '));report(...args);};
    window.addEventListener('error',e=>errors.push(e.error?.stack??e.message));
    const tools=window.__THREE_DEVTOOLS__=new EventTarget();
    tools.addEventListener('observe',({detail:r})=>{
      if(!r.isWebGLRenderer)return;
      const render=r.render;
      r.render=function(scene,camera){
        if(camera.isPerspectiveCamera && scene.isScene && !r.getRenderTarget() && scene.getObjectByName('Cygnes lanterns')){
          window.islandPass={scene,r,camera};
          window.main=scene;
          if(window.landing){
            const rail=scene.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='visual/Cygnes-rail');
            if(rail){
              const point=i=>camera.position.clone().fromBufferAttribute(rail.geometry.attributes.position,i);
              const top=point(48).lerp(point(72),.5);
              const axis=point(72).sub(point(48)).normalize();
              const inward=axis.cross(camera.up).negate();
              const target=top.clone().addScaledVector(inward,8);
              target.y+=3.8;
              camera.position.copy(top);
              camera.position.y+=1.65;
              camera.lookAt(target);
            }
          }
        }
        return render.apply(this,arguments);
      };
    });
  `});
  await tab.call('Page.navigate',{url:origin+'/route.html?manifest=/manifests/'+pin+'.json&depart=cygnes&condition=day'});
  await tab.waitFor("document.querySelector('#status')?.textContent.includes('quartier chargés')");
  const landing=process.argv.includes('--landing');
  if(landing)await tab.evaluate('window.landing=true');
  let control;
  for(const name of landing?['sun']:['day','sun','sunset','rain','night-rain','night','day']){
    await tab.evaluate("(()=>{const s=document.querySelector('#visit-condition');s.value='"+name+"';s.dispatchEvent(new Event('change'));})()");
    await tab.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))");
    assert.equal(await tab.evaluate("document.querySelector('#surface').textContent"),'Allée des Cygnes');
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(out,landing?'landing.png':(name==='day' && control?'return':name)+'.png'),Buffer.from(data,'base64'));
    const result=await tab.evaluate(`(()=>{
      const meshes=main.getObjectsByProperty('isMesh',true);
      const island=meshes.filter(m=>['collider/cygnes','collider/cygnes-wall'].includes(m.userData.name));
      const rim=main.getObjectByName('Cygnes limestone coping');
      island.push(rim);
      const grass=meshes.find(m=>m.name==='Cygnes grass');
      const iron=meshes.find(m=>m.name==='Cygnes deck girders');
      const arch=meshes.find(m=>m.userData.name==='collider/cygnes-arch');
      const lamps=main.getObjectByName('Cygnes lanterns');
      const posts=main.getObjectByName('Cygnes lamp posts');
      return {errors,lampCount:lamps.count,posts:posts.count,emission:lamps.material.emissiveIntensity,
        pointLights:main.getObjectsByProperty('isPointLight',true).length,arch:arch?.material.map?.name,archShadow:arch?.castShadow,panels:iron?.count,iron:iron?.uuid,shadow:iron?.castShadow,grass:grass?.visible && grass.geometry.uuid,verge:meshes.find(m=>m.userData.name==='visual/Cygnes')?.material.map?.uuid,rows:island.map(({geometry:g,material:m})=>({
        id:g.uuid,risers:g.userData.islandRisers,tile:m.map?.uuid,bump:m.bumpMap===m.map,name:m.map?.name,
        roughness:m.roughness,uv:g.attributes.uv?.count===g.attributes.position.count}))};
    })()`);
    assert.deepEqual(result.errors,[]);
    if(process.argv.includes('--arch')){
      assert.equal(result.arch,'Viaduc de Passy');
      assert.equal(result.archShadow,name==='sun'||name==='sunset');
    }
    assert.equal(result.lampCount,4);
    assert.equal(result.posts,4);
    assert.equal(result.pointLights,control?.pointLights??result.pointLights);
    assert.equal(result.emission,name.startsWith('night')?2.4:0);
    if(name.startsWith('night')){
      const stats=await tab.evaluate('('+compareLamps.toString()+')()');
      console.log(name,stats);
      assert.deepEqual(stats.errors,[]);
      assert(stats.changed>5000 && stats.mean<1 && stats.peak<=2);
      assert.equal(stats.calls,2);
      assert.equal(stats.triangles,1728);
    }
    assert.equal(result.panels,59);
    assert.equal(result.iron,control?.iron??result.iron);
    assert.equal(result.shadow,name==='sun'||name==='sunset');
    assert(result.grass && result.verge);
    assert.equal(result.grass,control?.grass??result.grass);
    assert.equal(result.verge,control?.verge??result.verge);
    assert.equal(result.rows.length,3);
    assert.deepEqual(result.rows.map(row=>row.risers).filter(Boolean),[32]);
    control??=result;
    for(const [i,row] of result.rows.entries()){
      assert.equal(row.name,'Cygnes limestone');
      assert(row.uv && row.bump);
      assert.equal(row.id,control.rows[i].id);
      assert.equal(row.tile,control.rows[0].tile);
      assert.equal(row.roughness,name.includes('rain')?.28:i===2?.86:.81);
    }
    console.log(name,'passed');
  }
});
