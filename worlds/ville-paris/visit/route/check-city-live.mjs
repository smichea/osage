// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {checkDoorAudio} from './check-city-door-audio.mjs';
import {observeDoorAudio} from './live-door-pcm.mjs';
import {openTab} from './browser-tab.mjs';

// Read accepted feet after the main paint has updated the canvas dataset.
// Body panels have identity local transform. Their instances use visit metres.
function observeEncounter(){
  const {scene,renderer}=liveEye,canvas=renderer.domElement;
  const cars=scene.getObjectByName('Passy convoy/0');
  const matrix=cars.matrix.clone(),colour=cars.material.color.clone();
  const previous=new Map(),before=new Set(),passed=new Set();
  const result={frames:0,intervals:0,clearance:Infinity,swept:Infinity,closestPass:Infinity};
  const original=scene.onAfterRender;
  scene.onAfterRender=function(...args){
    original.apply(this,args);
    if(renderer.getRenderTarget())return;
    queueMicrotask(()=>{
      if(cars.count!==8 || !cars.parent.visible)throw Error('Missing Passy convoy');
      const [x,,z]=JSON.parse(canvas.dataset.local);
      result.frames++;
      for(let i=0;i<cars.count;i++){
        cars.getColorAt(i,colour);
        const id=colour.getHex();
        cars.getMatrixAt(i,matrix);
        const m=matrix.elements,dx=x-m[12],dz=z-m[14];
        const yaw=Math.atan2(m[8],m[10]),c=Math.cos(yaw),s=Math.sin(yaw);
        const across=dx*c-dz*s,along=dx*s+dz*c;
        const gap=Math.hypot(Math.max(0,Math.abs(across)-.98),Math.max(0,Math.abs(along)-2.05))-.2;
        result.clearance=Math.min(result.clearance,gap);
        if(along>2.05)before.add(id);
        if(before.has(id) && along< -2.05)passed.add(id);
        if(Math.abs(along)<2.05)result.closestPass=Math.min(result.closestPass,gap);
        const prev=previous.get(id);
        if(prev){
          const angle=yaw-prev.yaw;
          const travel=Math.hypot(dx-prev.dx,dz-prev.dz)+Math.hypot(.98,2.05)*Math.abs(Math.atan2(Math.sin(angle),Math.cos(angle)));
          result.swept=Math.min(result.swept,(gap+prev.gap-travel)/2);
          result.intervals++;
        }
        previous.set(id,{dx,dz,yaw,gap});
      }
    });
  };
  window.endEncounter=()=>{
    scene.onAfterRender=original;
    return {...result,passed:passed.size};
  };
}

// Look along a known light ray so each capsule projects to a 2D stadium.
async function walkerSunTrial(){
  const T=await import('/three/build/three.module.js');
  const {scene,renderer,camera}=liveEye;
  let block,road;
  scene.traverseVisible(m=>{
    if(m.userData.finish?.fronts)block=m;
    if(m.userData.finish?.film)road=m;
  });
  const links=road.userData.finish.casters;
  const data=links.data,saved=data.slice(),count=links.count.value;
  for(const m of [road,block]){
    const uniforms=renderer.properties.get(m.material).uniforms;
    if(uniforms.streetJoints.value!==links.map.value || uniforms.streetCount!==links.count ||
       data.length!==1920)throw Error('Missing shared walker texture');
  }
  const {sun,film}=road.userData.finish,passes=sun.passes;
  const enabled=sun.enabled.value,wet=film.wet.value,cars=film.cars.value;
  const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const eye=new T.OrthographicCamera(-w/h,w/h,1,-1,.01,8);
  const solo=new T.Scene(),light=new T.DirectionalLight(0xffffff,2);
  light.position.set(.4,1,0).normalize();
  solo.add(light,new T.AmbientLight(0xffffff,.6));
  const draw=()=>{
    renderer.render(solo,eye);
    const rgb=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
    if(gl.getError()!==gl.NO_ERROR || renderer.info.render.calls!==2)throw Error('Walker receiver draws');
    return rgb;
  };
  for(const m of [road,block]){
    const copy=new T.Mesh(m.geometry,m.material);
    copy.matrixAutoUpdate=false;
    copy.matrix.copy(m.matrixWorld);
    copy.frustumCulled=false;
    solo.add(copy);
  }
  const [x,z,u,v,,base,,pitch]=block.userData.finish.fronts;
  const walk=new T.Vector3(x+u*pitch*.5-v*1.4,base+.1,z+v*pitch*.5+u*1.4);
  const deck=new T.Vector3(),{stopFace,position}=road.geometry.attributes;
  let n=0;
  for(let i=0;i<stopFace.count;i++)if(stopFace.getY(i)>0 && stopFace.getX(i)<0){
    deck.add(new T.Vector3().fromBufferAttribute(position,i));n++;
  }
  deck.divideScalar(n).setY(road.userData.finish.deckY).applyMatrix4(road.matrixWorld);
  const rows=[];
  try{
    film.wet.value=film.cars.value=sun.enabled.value=0;
    for(const centre of [deck,walk]){
      eye.position.copy(centre).addScaledVector(light.position,4);
      eye.lookAt(centre);eye.updateMatrixWorld();
      data.fill(0);links.update(0);
      const full=draw();
      light.intensity=0;
      const ambient=draw();
      const segments=[];
      for(let j=0;j<2;j++){
        const a=centre.clone().addScaledVector(light.position,1);
        a.z+=j?-.48:.48;
        a.y-=.45;
        const b=a.clone();b.y+=.9;
        for(let i=120*j;i<120*j+120;i+=8)data.set([...a.toArray(),.16,...b.toArray(),0],i);
        segments.push([a.project(eye),b.project(eye)]);
      }
      links.update(2);
      if(!draw().every((v,i)=>v===ambient[i]))throw Error('Walker ambient changed');
      light.intensity=2;
      const pair=draw();
      links.update(1);
      const single=draw();
      links.update(0);
      if(!draw().every((v,i)=>v===full[i]))throw Error('Stale walker projection');
      for(const [index,image] of [single,pair].entries()){
        let both=0,union=0;
        for(let y=0;y<h;y++)for(let x=0;x<w;x++){
          const i=4*(y*w+x)+1,range=full[i]-ambient[i];
          if(range<10)continue;
          const sx=((x+.5)*2-w)/h,sy=((y+.5)*2-h)/h;
          const hit=segments.some(([a,b],j)=>j<=index &&
            Math.hypot(sx-a.x*w/h,sy-Math.max(a.y,Math.min(b.y,sy)))<.16);
          const shade=full[i]-image[i]>=range*.5;
          if(hit || shade)union++;
          if(hit && shade)both++;
        }
        rows.push({both,union,iou:both/union});
      }
    }
    if(sun.passes!==passes)throw Error('Walker triggered a block recast');
    return rows;
  }finally{
    data.set(saved);links.update(count);film.wet.value=wet;film.cars.value=cars;sun.enabled.value=enabled;
    renderer.render(scene,camera);
  }
}

// Seek by the solver stamp on each sample, even after interest re-entry.
async function observeRoadWeather(){
  const {World}=await import('@osage/sdk');
  const {weatherCycle}=await import('/route/regional-weather.js');
  const get=World.prototype.get,previous=new Map(),vehicles=new Set();
  const counts={wet:0,dry:0,residual:0,movingWet:0,movingRain:0,mismatch:0};
  let cycle,seconds;
  World.prototype.get=function(entity,name,schema){
    const value=get.call(this,entity,name,schema);
    if(name==='paris.world/1' && value)cycle??=weatherCycle(value);
    if(name==='paris.road_sound/1' && value && cycle && value.tick!==previous.get(entity)){
      previous.set(entity,value.tick);
      vehicles.add(entity);
      const frame=cycle((value.tick+1n)/2n);
      seconds=frame.seconds;
      if(value.wet!==(frame.wetness>=.5))counts.mismatch++;
      counts[value.wet?'wet':'dry']++;
      if(value.wet && frame.rainMmH===0)counts.residual++;
      if(value.wet && value.speedMS>1){
        counts.movingWet++;
        if(frame.rainMmH>0)counts.movingRain++;
      }
    }
    return value;
  };
  window.approachTime=()=>seconds>=16 && seconds<20;
  window.roadWeather=()=>({...counts,vehicles:vehicles.size});
}

// Observe the browser SDK and the actual instance writes independently.
async function observeBrakes(){
  const {World}=await import('@osage/sdk');
  const {InstancedMesh}=await import('/three/build/three.module.js');
  const palette=[0x186c76,0xb53f32,0xc0c4c6,0x263552,0xe2d7be,0x425346,0xdaad44,0x484248];
  const slots=new Map(),latest=[],packed=[],ages=[];
  const samples=palette.map(()=>({on:0,off:0,held:0}));
  let mismatch=0,stale=0,missing=0;
  const get=World.prototype.get,write=InstancedMesh.prototype.setColorAt;
  World.prototype.get=function(entity,name,schema){
    const value=get.call(this,entity,name,schema);
    if(name==='paris.road_vehicle/1' && value)
      slots.set(entity,Number(value.id.match(/\/passy\/([1-7])$/)?.[1]??0));
    if(name==='paris.road_sound/1' && value && slots.has(entity)){
      const slot=slots.get(entity),prev=latest[slot];
      if(prev?.entity!==entity || value.tick>prev.tick)
        latest[slot]={entity,tick:value.tick,at:performance.now(),braking:value.braking,speed:value.speedMS};
    }
    return value;
  };
  InstancedMesh.prototype.setColorAt=function(index,color){
    write.call(this,index,color);
    if(this.name==='Passy convoy/0')packed[index]=palette.indexOf(color.getHex());
    if(this.name!=='Passy convoy/2')return;
    const slot=packed[index],row=latest[slot];
    if(!row || typeof row.braking!=='boolean'){missing++;return;}
    const age=performance.now()-row.at;
    if(age>=500){stale++;return;}
    if((color.r<.5)!==row.braking)mismatch++;
    if(row.seen)return;
    row.seen=true;
    ages.push(age);
    samples[slot][row.braking?'on':'off']++;
    if(row.braking && row.speed<.05)samples[slot].held++;
  };
  window.stopBrakeTrial=()=>{
    World.prototype.get=get;
    InstancedMesh.prototype.setColorAt=write;
    ages.sort((a,b)=>a-b);
    const quantile=q=>ages[Math.floor(q*(ages.length-1))];
    return {samples,mismatch,stale,missing,observations:ages.length,median:quantile(.5),p95:quantile(.95)};
  };
}

const [gateway,base]=process.argv.slice(2);
const profile=await mkdtemp(join(tmpdir(),'osage-city-live-'));
const browser=spawn('chromium',['--headless','--mute-audio','--disable-background-networking','--no-first-run',
  '--use-angle=swiftshader','--enable-unsafe-swiftshader','--remote-debugging-port=0',
  '--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
const closed=once(browser,'close');
let tab;
scenario: try {
  let port;
  for(let i=0;i<100 && !port;++i) {
    await pause(50);
    port=(await readFile(join(profile,'DevToolsActivePort'),'utf8').catch(()=>'')).split('\n')[0];
  }
  assert.ok(port);
  const requests=[],failures=[];
  tab=await openTab('http://127.0.0.1:'+port,(event,p)=>{
    if(event==='Network.requestWillBeSent') requests.push(new URL(p.request.url).pathname);
    if(event==='Runtime.exceptionThrown') failures.push(p.exceptionDetails.text);
    if(event==='Network.responseReceived' && p.response.status>=400 && !p.response.url.endsWith('/favicon.ico'))
      failures.push(p.response.url);
  });
  await tab.call('Network.enable');
  await tab.call('Runtime.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:640,height:480,deviceScaleFactor:1,mobile:false});
  const url=new URL('city.html?river=mirror&bridge-shadow=1&bridge-finish=albedo',base);
  const stereo=process.env.OSAGE_CITY_PEER==='stereo';
  const peer=stereo || process.env.OSAGE_CITY_PEER==='1';
  const doorPeer=process.argv[5]==='--door-peer';
  const asphalt=process.argv[5]==='--compare-asphalt';
  if(asphalt && process.env.OSAGE_CITY_FULL_FINISH==='1') url.searchParams.delete('bridge-finish');
  const motorAudio=process.env.OSAGE_CITY_CONVOY_AUDIO==='1';
  const audio=motorAudio || doorPeer || peer || process.env.OSAGE_CITY_AUDIO==='1';
  const evidence=process.argv.includes('--stride-evidence');
  if(audio || evidence) {
    url.searchParams.set('measure-frames','1');
  }
  const facades=process.env.OSAGE_CITY_FACADES==='1';
  if(facades) url.searchParams.set('facades','bays');
  const project=process.env.OSAGE_CITY_SHADE==='project';
  const shade=project || process.env.OSAGE_CITY_SHADE==='1';
  if(shade) url.searchParams.set('walker-shadows',project?'project':'receive');
  const walkers=shade || facades || process.env.OSAGE_CITY_WALKERS==='1' ||
    (doorPeer && process.env.OSAGE_CITY_LIGHT_WALK==='1');
  if(walkers) {url.searchParams.set('walkers','1');url.searchParams.set('measure-frames','1');}
  if(process.env.OSAGE_CITY_EXPOSURE==='1' || process.env.OSAGE_CITY_EYE_WALK==='1') url.searchParams.set('exposure','passage');
  const convoy=process.env.OSAGE_CITY_CONVOY==='1';
  if(convoy)url.searchParams.set('traffic','passy');
  const roundTrip=process.env.OSAGE_CITY_PASSY==='1';
  const encounter=process.env.OSAGE_CITY_ENCOUNTER==='1';
  if(encounter)assert.ok(convoy && roundTrip);
  const passy=convoy || roundTrip;
  const guided=process.env.OSAGE_CITY_GUIDE==='1';
  if(guided) url.searchParams.set('guide','courtyard');
  url.searchParams.set('world',gateway);
  await tab.call('Page.navigate',{url:url.href});
  const canvas="document.querySelector('canvas')",button="document.querySelector('button')";
  const click=()=>tab.evaluate(button+'.click()');
  async function silentAudio(){
    await tab.evaluate(`(()=>{
      const SilentContext=class extends window.AudioContext {
        constructor(options) {
          super({...options,sinkId:{type:'none'}});
          window.silentSink=this.sinkId.type;
        }
      };
      window.AudioContext=SilentContext;
    })()`);
  }
  async function wait(condition) {
    await tab.waitFor("("+condition+") || "+canvas+"?.dataset.state==='error'");
    const data=await tab.evaluate('({...'+canvas+'.dataset})');
    assert.notEqual(data.state,'error',await tab.evaluate("document.querySelector('#status').textContent"));
    return data;
  }
  await wait(canvas+"?.dataset.state==='join'");
  if(walkers || doorPeer || asphalt || passy) await tab.evaluate(`(async()=>{
    const {Scene,MeshLambertMaterial,DoubleSide}=await import('/three/build/three.module.js');
    const original=Scene.prototype.onAfterRender;
    Scene.prototype.onAfterRender=function(renderer,scene,camera) {
      original.apply(this,arguments);
      if(!renderer.getRenderTarget()) {
        window.liveEye={renderer,scene,camera,MeshLambertMaterial,DoubleSide};
        delete Scene.prototype.onAfterRender;
      }
    };
  })()`);
  const roadWeather=process.env.OSAGE_CITY_WEATHER==='1';
  if(roadWeather){
    assert.ok(encounter);
    await tab.evaluate('('+observeRoadWeather.toString()+')()');
  }
  const brakes=convoy && process.env.OSAGE_CITY_BRAKES==='1';
  if(brakes)await tab.evaluate('('+observeBrakes.toString()+')()');
  const [writer,neighbour]=doorPeer?readFileSync(0,'utf8').trim().split(/\r?\n/):[];
  const localWriter=doorPeer && process.env.OSAGE_CITY_DOOR_UI==='1';
  if(localWriter) {
    assert.equal(await tab.evaluate("document.querySelector('#city-gateway').textContent"),new URL(gateway).href);
    assert.equal(await tab.evaluate("document.querySelector('#city-join').hidden"),false);
    await tab.evaluate("document.querySelector('#city-join').open=true");
    assert.ok(await tab.evaluate("document.querySelector('input[type=range]').hidden && document.querySelector('#city-credential').checkVisibility()"));
    await tab.evaluate("document.querySelector('#city-credential').value="+JSON.stringify(writer)+";void 0");
  }
  await click();
  const ready=n=>wait(canvas+".dataset.state==='ready' && "+canvas+".dataset.applied==='"+n+"' && !"+button+".disabled");
  const first=await ready(0);
  if(asphalt) {
    const {compareAsphalt}=await import('./check-city-asphalt.mjs');
    const quality=await compareAsphalt(tab,JSON.parse(readFileSync(0,'utf8')),url.searchParams.has('bridge-finish'));
    const [x,y,z]=JSON.parse(first.local),[u,feet,v]=JSON.parse(first.municipal);
    assert.deepEqual(failures,[]);
    console.log(JSON.stringify({quality,live:[{x,y,z,xz:[u,v],feet,applied:+first.applied}]}));
    break scenario;
  }
  if(passy) {
    const live=[],face="document.querySelector('#city-face')",home="document.querySelector('#city-home')";
    const shops="document.querySelector('#city-passy')";
    assert.equal(await tab.evaluate(shops+'.hidden'),false);
    await tab.evaluate(canvas+".dispatchEvent(new KeyboardEvent('keydown',{key:'p'}))");
    await wait("document.querySelector('#time').textContent.includes('Rive de Passy')");
    let row=first,arrival,display,stuck=0,approach,meeting,timed=false;
    for(let i=0;i<560;i++) {
      assert.equal(row.actor,first.actor);
      const [x,y,z]=JSON.parse(row.local),[u,feet,v]=JSON.parse(row.municipal);
      const prior=live.at(-1);
      live.push({x,y,z,xz:[u,v],feet,applied:+row.applied});
      let cue=await tab.evaluate("document.querySelector('#time').textContent");
      if(i%20===0) console.error(i,x,z,cue);
      stuck=prior && Math.hypot(prior.x-x,prior.z-z)<.02?stuck+1:0;
      assert.ok(stuck<4,JSON.stringify({x,z,cue}));
      if(convoy && !roundTrip && Math.hypot(x+91.896,z+99.031)<.45){
        await tab.evaluate(face+'.click()');
        let sound;
        if(motorAudio){
          assert.ok(!requests.some(p=>p.startsWith('/sound/') && (p.endsWith('.wasm') || p.endsWith('-worklet.js'))));
          await silentAudio();
          await tab.evaluate('('+observeDoorAudio.toString()+')()');
          const toggle="document.querySelector('#local-sound')";
          await wait('!'+toggle+'.disabled');
          await tab.call('Runtime.evaluate',{expression:toggle+'.click()',userGesture:true});
          await wait('!'+toggle+'.disabled');
          assert.equal(await tab.evaluate(toggle+".getAttribute('aria-pressed')"),'true',await tab.evaluate(toggle+'.title'));
          assert.equal(await tab.evaluate('window.silentSink'),'none');
          await wait('doorAudioTape.tracks.remote?.starts>=2 && doorAudioTape.tracks.remote.frames>=48000 && JSON.parse(document.querySelector("canvas").dataset.motor).lanes.every(Boolean)');
          sound=await tab.evaluate(`(()=>{
            const t=doorAudioTape.tracks.remote;
            return {frames:t.frames,energy:t.energy(),cars:t.cars,starts:t.starts,ground:t.commands.length,
              ...JSON.parse(document.querySelector('canvas').dataset.motor)};
          })()`);
          console.error('Convoy sound',JSON.stringify(sound));
          assert.ok(sound.energy>0 && sound.cars>0 && sound.starts>=2);
          assert.equal(new Set(sound.lanes.map(row=>row.slot)).size,2);
          assert.ok(Math.max(...sound.lanes.map(row=>row.score))*2>=sound.best);
          await tab.evaluate(toggle+'.click()');
          assert.equal(await tab.evaluate(toggle+".getAttribute('aria-pressed')"),'false');
        }
        const observe=`(()=>{
          const {renderer,scene,camera}=liveEye;
          const traffic=scene.getObjectByName('Passy traffic');
          const cars=traffic.getObjectByName('Passy convoy/0');
          let road;
          scene.traverseVisible(m=>{if(m.geometry?.attributes.stopFace)road=m;});
          const walk=road && renderer.properties.get(road.material).uniforms?.passyWalk?.value;
          if(road && walk!==road.userData.finish.walk.value)throw Error('Signal uniform mismatch');
          const colour=cars.material.color.clone(),matrix=cars.matrix.clone();
          cars.getColorAt(0,colour);
          cars.getMatrixAt(0,matrix);
          const u=renderer.properties.get(road.material).uniforms;
          const transform=u.worldToTraffic.value.clone().multiply(cars.matrixWorld);
          if(!transform.elements.every((v,i)=>Math.abs(v-Number(i%5===0))<1e-5))
            throw Error('Wrong traffic frame');
          if(u.carCount.value!==cars.count)throw Error('Stale reflection count');
          const roof=traffic.children.find(m=>m.morphTexture),weights={morphTargetInfluences:[0,0]};
          for(let i=0;i<cars.count;i++){
            roof.getMorphAt(i,weights);
            const [estate,fastback]=weights.morphTargetInfluences;
            if(u.carPoses.value[8*i+3]!==estate+2*fastback)throw Error('Stale projected roof');
            cars.getMatrixAt(i,matrix);
            cars.getColorAt(i,colour);
            for(let k=0;k<3;k++){
              if(matrix.elements[12+k]!==u.carPoses.value[8*i+k] ||
                 colour.toArray()[k]!==u.carPaint.value[4*i+k])throw Error('Stale reflected car');
            }
          }
          cars.getColorAt(0,colour);
          cars.getMatrixAt(0,matrix);
          const lead=cars.count>0 && colour.getHex()===0x186c76;
          const wet=road && renderer.properties.get(road.material).uniforms?.avenueWet?.value;
          if(road.userData.finish.paving && u.walkWet.value!==wet)throw Error('Stale pavement wetness');
          if(!Number.isFinite(wet) || wet!==road.userData.finish.film.wet.value)throw Error('Missing wet film');
          return {walk,wet,cue:document.querySelector('#time').textContent,lead,cars:cars.count-Number(lead),calls:renderer.info.render.calls,
            x:matrix.elements[12],z:matrix.elements[14]};
        })()`;
        const changes=[];
        const water=new Set(),checkFilm=process.env.OSAGE_CITY_FILM==='1';
        let peak=0,cueSamples=0;
        for(let j=0;j<(checkFilm?700:320);j++){
          const frame=await tab.evaluate(observe);
          assert.match(frame.cue,frame.walk?/Traversez/:/Attendez le feu vert/);
          cueSamples++;
          water.add(frame.wet);
          peak=Math.max(peak,Number(frame.lead)+frame.cars);
          if(frame.walk!==changes.at(-1)?.walk){
            changes.push(frame);
            console.error('Passy signal',JSON.stringify(frame));
          }
          if(changes.length>=3 && peak===8 && (!checkFilm || water.size>=10))break;
          await pause(125);
        }
        if(project){
          const rows=await tab.evaluate('('+walkerSunTrial.toString()+')()');
          console.error('Walker sunlight',JSON.stringify(rows));
          for(const row of rows)assert.ok(row.both>1000 && row.iou>.90);
        }
        if(checkFilm){
          const probe=await tab.evaluate(`(()=>{
            const {renderer,scene,camera}=liveEye;
            let film;
            scene.traverseVisible(m=>{if(m.userData.finish?.film)film=m.userData.finish.film;});
            const restore=film.wet.value,count=film.cars.value,finish=film.aggregate.value;
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const draw=(wet,save=true)=>{
              film.wet.value=wet;
              renderer.render(scene,camera);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Wet road readback failed');
              return {rgb,calls:renderer.info.render.calls,png:save && renderer.domElement.toDataURL().split(',')[1]};
            };
            try{
              const shadow=draw(0),rainShadow=draw(1);
              film.carSun.value=false;
              const dry=draw(0),damp=draw(.5),wet=draw(1),again=draw(0);
              const darker=(a,b)=>a.rgb.reduce((n,v,i)=>n+Number(i%4===1 && b.rgb[i]-v>=2),0);
              const sun=[darker(shadow,dry),darker(rainShadow,wet)];
              if(shadow.calls!==dry.calls || rainShadow.calls!==wet.calls)throw Error('Extra convoy shadow draw');
              film.aggregate.value=0;
              const plain=draw(0);
              film.aggregate.value=1;
              const grain=draw(0);
              film.aggregate.value=finish;
              const resumed=draw(0,false);
              const response={finish,grain:0,mapped:0,delta:0};
              for(let i=1;i<dry.rgb.length;i+=4){
                if(Math.abs(plain.rgb[i]-grain.rgb[i])>=2)response.grain++;
                if(Math.abs(plain.rgb[i]-dry.rgb[i])>=2)response.mapped++;
                if(Math.abs(grain.rgb[i]-dry.rgb[i])>=2)response.delta++;
              }
              if(!dry.rgb.every((v,i)=>v===resumed.rgb[i]) || plain.calls!==dry.calls || grain.calls!==dry.calls)
                throw Error('Avenue finish drift');
              if(!dry.rgb.every((v,i)=>v===again.rgb[i]))throw Error('Dry road did not recover');
              if(wet.calls!==dry.calls || damp.calls!==dry.calls)throw Error('Added wet draw');
              let changed=0,half=0,full=0;
              for(let i=1;i<dry.rgb.length;i+=4){
                half+=Math.abs(dry.rgb[i]-damp.rgb[i]);
                full+=Math.abs(dry.rgb[i]-wet.rgb[i]);
                if(Math.abs(dry.rgb[i]-wet.rgb[i])>=2)changed++;
              }
              film.resetCars();
              const empty=draw(1),bare=draw(0,false);
              if(!dry.rgb.every((v,i)=>v===bare.rgb[i]))throw Error('Dry reflection');
              let reflected=0;
              for(let i=0;i<wet.rgb.length;i+=4){
                if(Math.abs(wet.rgb[i+1]-empty.rgb[i+1])>=2)reflected++;
              }
              const times=[[],[]];
              for(let i=0;i<12;i++){
                const enabled=(i^(i>>1))&1;
                film.cars.value=enabled?count:0;
                const start=performance.now(),sample=draw(1,false);
                times[enabled].push(performance.now()-start);
                if(sample.calls!==dry.calls || !(enabled?wet:empty).rgb.every((v,j)=>v===sample.rgb[j]))
                  throw Error('Unstable traffic reflection');
              }
              return {w,h,calls:dry.calls,changed,half,full,count,reflected,sun,times,response,images:[dry.png,damp.png,wet.png,empty.png,plain.png,grain.png,shadow.png,rainShadow.png]};
            }finally{film.carSun.value=true;film.aggregate.value=finish;film.cars.value=count;film.wet.value=restore;renderer.render(scene,camera);}
          })()`);
          const {images,...metrics}=probe;
          console.error('Wet avenue',JSON.stringify(metrics));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-'+i+'.png',Buffer.from(png,'base64'));
          assert.ok(probe.response.grain>500);
          if(process.env.OSAGE_CITY_AGGREGATE==='1'){
            assert.equal(probe.response.finish,2);
            assert.ok(probe.response.delta>500 && probe.response.mapped>500);
          }
          assert.ok(probe.count===8 && probe.reflected>100,'Missing convoy reflection');
          assert.ok(probe.changed>1000 && probe.half>0 && probe.half<probe.full);
        }
        if(process.env.OSAGE_CITY_FRONT_LIGHT==='1'){
          const {images,...result}=await tab.evaluate(String.raw`(async()=>{
            const T=await import('/three/build/three.module.js');
            const {lightFronts}=await import('/route/road-body.js');
            const {renderer,scene,camera}=liveEye;
            const sky=scene.children.find(m=>m.userData.daylight);
            const {cover,bind}=sky.userData.daylight,prior=cover.value;
            let block,film;
            scene.traverseVisible(m=>{
              if(m.userData.finish?.fronts)block=m;
              if(m.userData.finish?.film)film=m.userData.finish.film;
            });
            const {fronts,sun}=block.userData.finish;
            const traffic=scene.getObjectByName('Passy traffic');
            const glass=traffic.children.find(m=>m.material.name==='Passy tinted glazing').material;
            const carLight=glass.userData.frontResponse,water=film.wet.value;
            const masonry=block.material.userData.shopWindows.masonry;
            const eye=new T.OrthographicCamera(-.01,.01,.01,-.01,.01,3);
            const solo=new T.Scene(),wall=new T.Mesh(block.geometry,block.material);
            wall.matrixAutoUpdate=false;wall.matrix.copy(block.matrixWorld);
            const target=new T.WebGLRenderTarget(4,4);
            target.texture.colorSpace=T.SRGBColorSpace;
            const hit={value:new T.Vector4()},response={value:1};
            const mat=new T.MeshLambertMaterial();
            mat.onBeforeCompile=shader=>{
              Object.assign(shader.uniforms,{glassLots:{value:fronts},glassCount:{value:12},trialHit:hit});
              lightFronts(shader,response);
              shader.fragmentShader='uniform vec4 trialHit;\n'+shader.fragmentShader.replace(
                '#include <opaque_fragment>','outgoingLight=frontColour(trialHit);\n#include <opaque_fragment>');
            };
            sun.install(mat);
            const plane=new T.Mesh(new T.PlaneGeometry(1,1),mat);
            const images=[],rows=[];
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            function sample(actual,lit){
              wall.visible=actual;plane.visible=!actual;response.value=lit;
              renderer.render(solo,eye);
              const rgb=new Uint8Array(64);
              renderer.readRenderTargetPixels(target,0,0,4,4,rgb);
              return rgb;
            }
            function draw(view,road,car,save=false){
              film.frontResponse.value=road;carLight.value=car;
              renderer.render(scene,view);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Front response readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            }
            function changed(a,b){
              if(a.calls!==b.calls)throw Error('Extra front draws');
              let n=0;
              for(let i=1;i<a.rgb.length;i+=4)if(a.rgb[i]!==b.rgb[i])n++;
              return n;
            }
            const carEye=camera.clone(),model=new T.Matrix4();
            traffic.children[0].getMatrixAt(0,model);
            carEye.lookAt(new T.Vector3().setFromMatrixPosition(model).applyMatrix4(traffic.matrixWorld));
            const sideEye=camera.clone(),rear=new T.Vector3();
            traffic.children[0].getMatrixAt(7,model);
            rear.setFromMatrixPosition(model).applyMatrix4(traffic.matrixWorld);
            let nearest=Infinity;
            for(let i=0;i<fronts.length;i+=12){
              const [x,z,u,v,width,base]=fronts.subarray(i);
              const along=Math.min(width-.5,Math.max(.5,(rear.x-x)*u+(rear.z-z)*v));
              const point=new T.Vector3(x+along*u-1.1*v,base+1.97,z+along*v+1.1*u);
              if(point.distanceTo(rear)<nearest){nearest=point.distanceTo(rear);sideEye.position.copy(point);}
            }
            sideEye.lookAt(rear);
            try{
              for(const cloud of [0,1]){
                bind(cloud);
                solo.clear();solo.add(wall,plane);
                for(const light of scene.children.filter(m=>m.isLight))solo.add(light.clone());
                renderer.setRenderTarget(target);
                masonry.value=0;
                let old=0,current=0,n=0;
                for(let lot=0;lot<12;lot++){
                  const [x,z,u,v,,base,,pitch]=fronts.slice(lot*12);
                  const along=pitch*1.05,y=4.8;
                  hit.value.set(along,y,lot,2);
                  plane.position.set(x+u*along,base+y,z+v*along);
                  eye.position.copy(plane.position).add(new T.Vector3(-v,0,u).multiplyScalar(2));
                  eye.lookAt(plane.position);plane.quaternion.copy(eye.quaternion);
                  const direct=sample(true,0),fixed=sample(false,0),lit=sample(false,1);
                  for(let i=0;i<direct.length;i++)if(i%4!==3){
                    old+=Math.abs(direct[i]-fixed[i]);current+=Math.abs(direct[i]-lit[i]);n++;
                  }
                }
                renderer.setRenderTarget(null);masonry.value=1;
                film.wet.value=1;
                const a=draw(camera,0,1,true),b=draw(camera,1,1,true);
                const car=changed(draw(carEye,1,0),draw(carEye,1,1));
                film.wet.value=0;
                const dry=changed(draw(camera,0,1),draw(camera,1,1));
                film.wet.value=1;
                film.frontDetail.value=0;
                const flat=draw(camera,1,1,true);
                film.frontDetail.value=1;
                const detailed=draw(camera,1,1,true);
                if(film.awning.sign.value!==block.userData.finish.sign || film.awning.enabled.value!==1)
                  throw Error('Missing borrowed awning signage');
                film.awning.enabled.value=0;
                const withoutCloth=draw(camera,1,1,true);
                film.awning.enabled.value=1;
                const cloth=changed(withoutCloth,detailed);
                if(changed(detailed,draw(camera,1,1)))throw Error('Awning recovery failed');
                film.wet.value=0;
                glass.userData.frontDetail.value=0;
                const pane=draw(carEye,1,1),side=draw(sideEye,1,1);
                glass.userData.frontDetail.value=1;
                const detailCar=changed(pane,draw(carEye,1,1)),detailSide=changed(side,draw(sideEye,1,1));
                film.frontDetail.value=0;
                const control=draw(camera,1,1);
                film.frontDetail.value=1;
                const detailDry=changed(control,draw(camera,1,1));
                rows.push({cloud,old:old/n,current:current/n,road:changed(a,b),car,dry,calls:b.calls,
                  detailRoad:changed(flat,detailed),detailCar,detailSide,detailDry,cloth});
              }
              return {images,rows};
            }finally{
              renderer.setRenderTarget(null);
              target.dispose();plane.geometry.dispose();mat.dispose();
              film.awning.enabled.value=1;
              film.frontDetail.value=glass.userData.frontDetail.value=1;
              masonry.value=1;film.wet.value=water;bind(prior);draw(camera,1,1);
            }
          })()`);
          console.error('Front light',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-front-'+i+'.png',Buffer.from(png,'base64'));
          for(const row of result.rows){
            assert.ok(row.old>1 && row.current<row.old*.25);
            assert.ok(row.road>100 && row.car>10 && row.dry===0);
            assert.ok(row.cloth>100);
            assert.ok(row.detailRoad>100 && row.detailCar+row.detailSide>0 && row.detailDry===0);
          }
        }
        if(process.env.OSAGE_CITY_CLOUDS==='1'){
          const {images,...result}=await tab.evaluate(`(()=>{
            const {renderer,scene,camera}=liveEye;
            const sky=scene.children.find(m=>m.userData.daylight);
            const {cover,bind}=sky.userData.daylight,prior=cover.value;
            let film;
            scene.traverseVisible(m=>{if(m.userData.finish?.film)film=m.userData.finish.film;});
            const water=film.wet.value,images=[];
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            function draw(cloud,save=false){
              bind(cloud);
              renderer.render(scene,camera);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Cloud readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            }
            try{
              film.wet.value=1;
              const a=draw(0,true),b=draw(.5,true),c=draw(1,true),again=draw(0);
              if(!a.rgb.every((v,i)=>v===again.rgb[i]) || [b,c].some(f=>f.calls!==a.calls))
                throw Error('Daylight did not recover');
              // Hold lighting fixed, then remove the dome to isolate reflected sky.
              sky.visible=false;
              const day=draw(0);
              cover.value=1;
              const grey=draw(1);
              const skyMean=[0,0,0],streetMean=[0,0,0];
              let n=0,reflected=0;
              for(let i=0;i<a.rgb.length;i+=4){
                const dome=[0,1,2].some(k=>a.rgb[i+k]!==day.rgb[i+k]);
                if(dome)n++;
                if(i<w*h*2 && Math.abs(grey.rgb[i+1]-day.rgb[i+1])>=2)reflected++;
                const values=dome?skyMean:streetMean;
                for(const [j,f] of [a,b,c].entries())
                  values[j]+=.2126*f.rgb[i]+.7152*f.rgb[i+1]+.0722*f.rgb[i+2];
              }
              return {images,n,reflected,calls:a.calls,sky:skyMean.map(v=>v/n),
                street:streetMean.map(v=>v/(w*h-n))};
            }finally{
              sky.visible=true;film.wet.value=water;cover.value=-1;draw(prior);
            }
          })()`);
          console.error('Clouds',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-cloud-'+i+'.png',Buffer.from(png,'base64'));
          assert.ok(result.n>100 && result.reflected>100);
          for(const [a,b,c] of [result.sky,result.street])assert.ok(a>b && b>c);
        }
        if(process.env.OSAGE_CITY_SHOWER==='1'){
          const {images,...result}=await tab.evaluate(`(async()=>{
            const T=await import('/three/build/three.module.js');
            const {renderer,scene,camera}=liveEye;
            let block;
            scene.traverseVisible(m=>{if(m.userData.finish?.fronts)block=m;});
            const {fronts,paving:{cover,shower}}=block.userData.finish;
            const {mesh,bind}=shower,images=[],direction=cover.direction.clone();
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const version=mesh.geometry.attributes.position.version;
            const previous=mesh.visible,uniforms=mesh.material.uniforms;
            const seconds=uniforms.seconds.value,strength=uniforms.strength.value;
            function draw(time,rate,reduced=false,save=false){
              bind(camera,{seconds:time,rainMmH:rate},reduced,fronts);
              renderer.render(scene,camera);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Rain readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            }
            function difference(a,b){
              let count=0;
              for(let i=1;i<a.rgb.length;i+=4)if(a.rgb[i]!==b.rgb[i])count++;
              return count;
            }
            const roof=new T.Mesh(new T.PlaneGeometry(60,60).rotateX(-Math.PI/2),block.material);
            roof.position.copy(camera.position);roof.position.y+=10;
            roof.userData.finish={fronts};
            try{
              const dry=draw(25,0,false,true),rain=draw(38,12,false,true);
              const later=draw(38.1,12,false,true),again=draw(38,12);
              const reduced=draw(38,12,true),stop=draw(55,0);
              if(rain.calls!==dry.calls+1 || reduced.calls!==dry.calls || stop.calls!==dry.calls ||
                 mesh.geometry.attributes.position.version!==version)throw Error('Shower work mismatch');
              cover.cast([roof],direction);
              const sheltered=draw(38,12),under=draw(38,0);
              return {images,calls:rain.calls,dry:dry.calls,changed:difference(dry,rain),
                moved:difference(rain,later),repeat:difference(rain,again),reduced:difference(dry,reduced),
                stopped:difference(dry,stop),leak:difference(under,sheltered)};
            }finally{
              cover.cast([block],direction);roof.geometry.dispose();
              mesh.visible=previous;uniforms.seconds.value=seconds;uniforms.strength.value=strength;
              renderer.render(scene,camera);
            }
          })()`);
          console.error('Shower',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-rain-'+i+'.png',Buffer.from(png,'base64'));
          assert.ok(result.changed>100 && result.moved>100);
          assert.equal(result.repeat+result.reduced+result.stopped+result.leak,0);
        }
        if(process.env.OSAGE_CITY_PAVING==='1'){
          const {images,...result}=await tab.evaluate(`(async()=>{
            const T=await import('/three/build/three.module.js');
            const {renderer,scene,camera}=liveEye;
            let block,road;
            scene.traverseVisible(m=>{
              if(m.userData.finish?.fronts)block=m;
              if(m.userData.finish?.film)road=m;
            });
            const {concrete,paving,fronts}=block.userData.finish;
            if(!concrete || concrete!==road.userData.finish.concrete || concrete.users!==2)
              throw Error('Missing shared pavement');
            const {wet,strength,cover}=paving,restore=wet.value;
            const regional=cover.direction.clone(),initial=cover.passes;
            if(!cover.enabled.value || cover.cast([block],regional))throw Error('Missing cached shelter');
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const images=[];
            function draw(world,eye,on,rain,save=false){
              strength.value=on;wet.value=rain;
              renderer.render(world,eye);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Paving readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            }
            const solo=new T.Scene(),pair=new T.Group();
            for(const m of [block,road]){
              const copy=new T.Mesh(m.geometry,m.material);
              copy.matrixAutoUpdate=false;
              copy.matrix.copy(m.matrixWorld);
              pair.add(copy);
            }
            const flat=new T.Mesh(new T.PlaneGeometry(10,10).rotateX(-Math.PI/2),
              new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide,flatShading:true}));
            flat.geometry.setAttribute('color',new T.Uint8BufferAttribute(Array(4).fill([112,102,88]).flat(),3,true));
            paving.install(flat.material,concrete.texture);
            const eye=new T.OrthographicCamera(-w/h,w/h,1,-1,.01,2);
            solo.add(pair,flat,new T.AmbientLight(0xffffff,1.9));
            try{
              const plain=draw(scene,camera,0,0,true),dry=draw(scene,camera,1,0,true);
              const rain=draw(scene,camera,1,1,true),again=draw(scene,camera,1,0);
              if(!dry.rgb.every((v,i)=>v===again.rgb[i]) || [plain,rain].some(f=>f.calls!==dry.calls))
                throw Error('Unstable city pavement');
              let changed=0,darker=0,brighter=0;
              for(let i=1;i<dry.rgb.length;i+=4){
                if(Math.abs(plain.rgb[i]-dry.rgb[i])>=2)changed++;
                if(dry.rgb[i]-rain.rgb[i]>=2)darker++;
                if(rain.rgb[i]-dry.rgb[i]>=2)brighter++;
              }
              cover.enabled.value=0;
              const rows=[];
              for(const lot of [0,5,9]){
                const [x,z,u,v,,base,,pitch]=fronts.slice(lot*12);
                flat.position.set(x+u*pitch*.5-v*1.4,base+.32,z+v*pitch*.5+u*1.4);
                eye.position.copy(flat.position);eye.position.y+=.50;
                eye.up.set(v,0,-u);eye.lookAt(flat.position);
                for(const water of [0,.5,1]){
                  pair.visible=true;flat.visible=false;
                  const joined=draw(solo,eye,1,water);
                  pair.visible=false;flat.visible=true;
                  const reference=draw(solo,eye,1,water);
                  if(joined.calls!==2 || reference.calls!==1)throw Error('Pavement draw mismatch');
                  let error=0,n=0;
                  const zones=[[],[]];
                  for(let j=3;j<h-3;j++)for(let k=Math.floor(w/2)-100;k<Math.floor(w/2)+100;k++){
                    const i=(j*w+k)*4+1;
                    zones[Number(j>=h/2)].push(joined.rgb[i]);
                    error+=Math.abs(joined.rgb[i]-reference.rgb[i]);n++;
                  }
                  const stats=zones.map(values=>{
                    const mean=values.reduce((a,b)=>a+b)/values.length;
                    const sd=Math.sqrt(values.reduce((a,b)=>a+(b-mean)**2,0)/values.length);
                    return [mean,sd];
                  });
                  rows.push({lot,water,error:error/n,stats});
                }
              }
              cover.enabled.value=1;
              const shelter=[],ray=new T.Raycaster(),uv=new T.Vector2();
              for(const direction of [new T.Vector3(0,1,0),regional]){
                cover.cast([block],direction);
                const e=cover.projection.value.elements;
                const cell=[2/2048/Math.hypot(e[0],e[4],e[8]),2/256/Math.hypot(e[1],e[5],e[9])];
                let hits=0,union=0,clear=0;
                for(const lot of [0,5,9])for(const distance of [1.4,3.4]){
                  const [x,z,u,v,,base,,pitch]=fronts.slice(lot*12);
                  flat.position.set(x+u*pitch*1.5-v*distance,base+.32,z+v*pitch*1.5+u*distance);
                  eye.position.copy(flat.position);eye.position.y+=.50;
                  eye.up.set(v,0,-u);eye.lookAt(flat.position);
                  pair.visible=true;flat.visible=false;
                  const dry=draw(solo,eye,1,0);
                  cover.enabled.value=0;
                  const soaked=draw(solo,eye,1,1);
                  cover.enabled.value=1;
                  const covered=draw(solo,eye,1,1);
                  for(let j=7;j<h;j+=14)for(let k=Math.floor(w/2)-194;k<w/2+194;k+=14){
                    const i=(j*w+k)*4+1,range=dry.rgb[i]-soaked.rgb[i];
                    if(range<5)continue;
                    ray.setFromCamera(uv.set((k+.5)*2/w-1,(j+.5)*2/h-1),eye);
                    ray.ray.origin.y=flat.position.y+.2;
                    ray.ray.direction.copy(direction);
                    const blocked=ray.intersectObject(block,false).length>0;
                    const kept=covered.rgb[i]-soaked.rgb[i]>=range*.5;
                    if(blocked && kept)hits++;
                    if(blocked || kept)union++;else clear++;
                  }
                  if(lot===0 && direction===regional && distance===1.4){
                    const view=camera.clone();
                    view.position.copy(flat.position).add(new T.Vector3(1.5*u-3*v,1.6,1.5*v+3*u));
                    view.lookAt(flat.position);
                    cover.enabled.value=0;draw(scene,view,1,1,true);
                    cover.enabled.value=1;draw(scene,view,1,1,true);
                  }
                }
                shelter.push({direction:direction.toArray(),cell,hits,union,clear,iou:hits/union});
              }
              if(cover.passes!==initial+2 || cover.cast([block],regional))throw Error('Unexpected rain recast');
              cover.cast([],regional);
              if(cover.depth.value || cover.enabled.value)throw Error('Stale rain map');
              return {images,changed,darker,brighter,calls:dry.calls,rows,shelter};
            }finally{
              cover.cast([block],regional);
              cover.enabled.value=1;
              flat.geometry.dispose();flat.material.dispose();
              wet.value=restore;strength.value=1;renderer.render(scene,camera);
            }
          })()`);
          console.error('Paving',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-walk-'+i+'.png',Buffer.from(png,'base64'));
          assert.ok(result.changed>100 && result.darker>100 && !result.brighter);
          for(const trial of result.shelter){
            assert.ok(trial.hits>50 && trial.clear>50 && trial.iou>.90);
            assert.ok(Math.max(...trial.cell)<.20);
          }
          for(const [i,row] of result.rows.entries()){
            assert.ok(row.error<1);
            for(const [j,[mean,sd]] of row.stats.entries()){
              if(!row.water)assert.ok(sd>4);
              else assert.ok(mean<result.rows[i-1].stats[j][0]);
            }
          }
        }
        if(process.env.OSAGE_CITY_BLOCK_SUN==='1'){
          const {images,...result}=await tab.evaluate(`(async()=>{
            const T=await import('/three/build/three.module.js');
            const {renderer,scene,camera}=liveEye;
            let block,street,light;
            scene.traverseVisible(m=>{
              if(m.userData.finish?.fronts)block=m;
              if(m.userData.finish?.film)street=m;
              if(m.isDirectionalLight)light=m;
            });
            const {sun,film}=street.userData.finish;
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const images=[],passes=sun.passes,wet=film.wet.value;
            function draw(world,on,save=false){
              sun.enabled.value=on;
              renderer.render(world,camera);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Street shadow readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            }
            try{
              film.wet.value=0;
              const a=draw(scene,0,true),b=draw(scene,1,true),again=draw(scene,0);
              if(!a.rgb.every((v,i)=>v===again.rgb[i]) || a.calls!==b.calls)throw Error('Street shadow drift');
              let dark=0,bright=0;
              for(let i=1;i<a.rgb.length;i+=4){
                if(a.rgb[i]-b.rgb[i]>=2)dark++;
                if(b.rgb[i]-a.rgb[i]>=2)bright++;
              }
              const solo=new T.Scene(),road=new T.Mesh(street.geometry,street.material);
              road.matrixAutoUpdate=false;
              road.matrix.copy(street.matrixWorld);
              const dir=light.position.clone().sub(light.target.position).normalize();
              const direct=new T.DirectionalLight(light.color,light.intensity);
              direct.position.copy(dir);
              solo.add(road,direct,new T.AmbientLight(0xffffff,.5));
              const full=draw(solo,0),shade=draw(solo,1);
              direct.intensity=0;
              const ambient=draw(solo,1),unlit=draw(solo,0);
              if(!ambient.rgb.every((v,i)=>v===unlit.rgb[i]))throw Error('Ambient shadow leak');
              const ray=new T.Raycaster(),solar=new T.Raycaster();
              let both=0,miss=0,extra=0,clear=0;
              for(let y=3;y<h;y+=8)for(let x=3;x<w;x+=8){
                const k=4*(y*w+x)+1,range=full.rgb[k]-ambient.rgb[k];
                if(range<8)continue;
                ray.setFromCamera(new T.Vector2((x+.5)/w*2-1,(y+.5)/h*2-1),camera);
                const hit=ray.intersectObject(road,false)[0];
                if(!hit || Math.abs(hit.face.normal.y)<.999)continue;
                solar.set(hit.point.clone().addScaledVector(dir,.002),dir);
                const blocked=solar.intersectObject(block,false).length>0;
                const actual=full.rgb[k]-shade.rgb[k]>=range*.5;
                if(blocked){if(actual)both++;else miss++;}
                else if(actual)extra++;else clear++;
              }
              if(sun.passes!==passes || sun.bind([block,street]))throw Error('Unnecessary recast');
              let freed=0;
              const textures=renderer.info.memory.textures;
              sun.depth.value.renderTarget.addEventListener('dispose',()=>freed++);
              sun.bind([street]);
              const released=textures-renderer.info.memory.textures;
              if(released!==2 || sun.enabled.value!==0)throw Error('Block texture count '+released);
              const gone=draw(scene,0);
              if(freed!==1 || sun.depth.value || !gone.rgb.every((v,i)=>v===a.rgb[i]))throw Error('Stale depth');
              sun.bind([block,street]);
              const back=draw(scene,1);
              if(sun.passes!==passes+1 || !back.rgb.every((v,i)=>v===b.rgb[i]))throw Error('Rebuilt depth mismatch');
              return {images,dark,bright,calls:b.calls,passes,freed,released,both,miss,extra,clear};
            }finally{film.wet.value=wet;sun.enabled.value=1;renderer.render(scene,camera);}
          })()`);
          console.error('Block sunlight',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-sun-'+i+'.png',Buffer.from(png,'base64'));
          assert.ok(result.dark>100 && !result.bright && result.both>20 && result.clear>20);
          assert.ok(result.both/(result.both+result.miss+result.extra)>.90);
        }
        if(process.env.OSAGE_CITY_UPPER==='1'){
          const {images,...result}=await tab.evaluate(`(()=>{
            const {renderer,scene,camera}=liveEye;
            let controls;
            scene.traverseVisible(m=>{if(m.material?.userData.shopWindows)controls=m.material.userData.shopWindows;});
            const {masonry,glazing,roomDepth,panes}=controls;
            const gl=renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const images=[],rows=[];
            let eye=camera;
            const sample=(stone,glass,depth,save=false)=>{
              masonry.value=stone;glazing.value=glass;roomDepth.value=depth;
              renderer.render(scene,eye);
              const rgb=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgb);
              if(gl.getError()!==gl.NO_ERROR)throw Error('Upper floors readback failed');
              if(save)images.push(renderer.domElement.toDataURL().split(',')[1]);
              return {rgb,calls:renderer.info.render.calls};
            };
            try{
              for(let i=0;i<3;i++){
                if(i===1){
                  // The secondary dome draw covers only the upper half of the sky band.
                  eye=camera.clone();
                  eye.fov=30;
                  eye.updateProjectionMatrix();
                  eye.rotateX(.27);
                }
                if(i===2)eye.translateX(2);
                const base=sample(0,0,1,true),stone=sample(1,0,1),flat=sample(1,1,0),full=sample(1,1,1,true);
                const again=sample(0,0,1);
                if(!base.rgb.every((v,k)=>v===again.rgb[k]))throw Error('Unstable facade');
                if([stone,flat,full,again].some(f=>f.calls!==base.calls))throw Error('Added facade draw');
                const changed=(a,b)=>{
                  let n=0;
                  for(let j=1;j<a.rgb.length;j+=4)if(Math.abs(a.rgb[j]-b.rgb[j])>=2)n++;
                  return n;
                };
                const times=[[],[]];
                if(i===0)for(let k=0;k<12;k++){
                  const enabled=(k^(k>>1))&1;
                  const start=performance.now(),frame=sample(enabled,enabled,1);
                  times[enabled].push(performance.now()-start);
                  if(!(enabled?full:base).rgb.every((v,j)=>v===frame.rgb[j]))throw Error('Facade drift');
                }
                rows.push({stone:changed(base,stone),glass:changed(stone,full),depth:changed(flat,full),calls:full.calls,times});
              }
              return {panes,rows,images};
            }finally{masonry.value=glazing.value=roomDepth.value=1;renderer.render(scene,camera);}
          })()`);
          console.error('Upper floors',JSON.stringify(result));
          if(process.env.OSAGE_CITY_FILM_CAPTURE)for(const [i,png] of images.entries())
            await writeFile(process.env.OSAGE_CITY_FILM_CAPTURE+'-upper-'+i+'.png',Buffer.from(png,'base64'));
          for(const row of result.rows)assert.ok(row.stone>100 && row.glass>100 && row.depth>50);
        }
        const brakeTrial=brakes?await tab.evaluate('stopBrakeTrial()'):undefined;
        if(brakes)console.error('Live brakes',JSON.stringify(brakeTrial));
        const comparison=await tab.evaluate(`(async()=>{
          const {Mesh,Group,InstancedMesh}=await import('/three/build/three.module.js');
          const {renderer,scene,camera}=liveEye;
          const traffic=scene.getObjectByName('Passy traffic');
          const gl=renderer.getContext();
          // Look along the parked convoy from the accepted kerb, without moving the visitor.
          const eye=camera.clone();
          const matrix=traffic.matrix.clone();
          traffic.children[0].getMatrixAt(0,matrix);
          eye.lookAt(eye.position.clone().setFromMatrixPosition(matrix).applyMatrix4(traffic.matrixWorld));
          function frame(view=eye){
            renderer.render(scene,view);
            const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
            const data=new Uint8Array(w*h*4);
            gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
            if(gl.getError()!==gl.NO_ERROR)throw Error('Traffic readback failed');
            return {calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,data};
          }
          const shadow=scene.getObjectByName('Road contacts');
          if(!shadow?.visible)throw Error('Missing Passy contacts');
          let brakePixels;
          if(${brakes}){
            const lamps=traffic.getObjectByName('Passy convoy/2');
            const flags=lamps.instanceColor;
            let index=lamps.count-1;
            while(index>=0 && flags.getX(index)!==0)index--;
            if(index<0)throw Error('Missing active rear lamps');
            const rear=camera.clone(),pose=matrix.clone();
            lamps.getMatrixAt(index,pose);
            pose.premultiply(traffic.matrixWorld);
            rear.position.set(0,.1,-4).applyMatrix4(pose);
            rear.lookAt(rear.position.clone().set(0,.1,-2).applyMatrix4(pose));
            const held=frame(rear);
            flags.setXYZ(index,1,1,1);
            flags.needsUpdate=true;
            const released=frame(rear);
            flags.setXYZ(index,0,0,0);
            flags.needsUpdate=true;
            const restored=frame(rear);
            brakePixels=0;
            for(let i=0;i<held.data.length;i+=4)if(held.data[i]-released.data[i]>5)brakePixels++;
            if(brakePixels<10 || held.calls!==released.calls || !held.data.every((x,i)=>x===restored.data[i]))
              throw Error('Rear lamp contrast '+brakePixels);
          }
          const shaded=frame();
          const reflection=traffic.userData.glassReflection;
          let glass;
          if(reflection){
            const glazing=traffic.children.find(m=>m.material.name==='Passy tinted glazing').material;
            const opacity=glazing.opacity;
            glazing.opacity=1;
            const opaque=frame();
            glazing.opacity=opacity;
            if(opaque.calls!==shaded.calls || opaque.triangles!==shaded.triangles)throw Error('Cabin geometry changed');
            let interior=0;
            for(let i=0;i<opaque.data.length;i+=4)
              if([0,1,2].some(c=>Math.abs(opaque.data[i+c]-shaded.data[i+c])>=2))interior++;
            const seat=traffic.children.find(m=>m.geometry.userData.driverStart)?.geometry;
            let drivers=0;
            if(seat){
              seat.setDrawRange(0,seat.userData.driverStart);
              const empty=frame();
              seat.setDrawRange(0,Infinity);
              const cost=shaded.triangles-empty.triangles;
              if(empty.calls!==shaded.calls || cost!==8*276)throw Error('Driver cost '+cost);
              for(let i=0;i<empty.data.length;i+=4)
                if([0,1,2].some(c=>Math.abs(empty.data[i+c]-shaded.data[i+c])>=2))drivers++;
            }
            const coat=traffic.userData.coat;
            coat.value=0;
            const matte=frame();
            coat.value=1;
            if(matte.calls!==shaded.calls || matte.triangles!==shaded.triangles)throw Error('Paint geometry changed');
            let paintPixels=0;
            for(let i=0;i<matte.data.length;i+=4)
              if([0,1,2].some(c=>Math.abs(matte.data[i+c]-shaded.data[i+c])>=2))paintPixels++;
            const count=traffic.userData.glassCount;
            const lots=count.value;
            count.value=0;
            const skyOnly=frame();
            count.value=lots;
            if(skyOnly.calls!==shaded.calls || skyOnly.triangles!==shaded.triangles)throw Error('Facade geometry changed');
            let walls=0;
            for(let i=0;i<skyOnly.data.length;i+=4)
              if([0,1,2].some(c=>Math.abs(skyOnly.data[i+c]-shaded.data[i+c])>=2))walls++;
            reflection.value=0;
            const flat=frame();
            reflection.value=1;
            const restored=frame();
            if(flat.calls!==shaded.calls || flat.triangles!==shaded.triangles ||
              !restored.data.every((x,i)=>x===shaded.data[i]))throw Error('Glazing changed geometry or failed to restore');
            let pixels=0,peak=0;
            for(let i=0;i<flat.data.length;i+=4){
              const d=Math.max(...[0,1,2].map(c=>Math.abs(shaded.data[i+c]-flat.data[i+c])));
              if(d>=2)pixels++;
              peak=Math.max(peak,d);
            }
            glass={pixels,peak,lots,walls,paintPixels,interior,drivers,calls:shaded.calls,triangles:shaded.triangles};
            if(lots){
              // Sample the shop-side pavement along the nearest
              // frontage, with the eye 1.65 m above the authored paving.
              let data;
              scene.traverseVisible(mesh=>{if(mesh.userData.finish?.fronts)data=mesh.userData.finish.fronts;});
              const side=eye.clone(),target=eye.position.clone();
              traffic.children[0].getMatrixAt(7,matrix);
              target.setFromMatrixPosition(matrix).applyMatrix4(traffic.matrixWorld);
              let nearest=Infinity;
              for(let i=0;i<lots;i++){
                const [x,z,u,v,width,base]=data.subarray(i*12);
                const along=Math.min(width-.5,Math.max(.5,(target.x-x)*u+(target.z-z)*v));
                const point=target.clone().set(x+along*u-1.1*v,base+.32+1.65,z+along*v+1.1*u);
                const distance=target.distanceTo(point);
                if(distance<nearest){nearest=distance;side.position.copy(point);}
              }
              side.lookAt(target);
              const enabled=frame(side);
              count.value=0;
              const disabled=frame(side);
              count.value=lots;
              const repeated=frame(side);
              if(enabled.calls!==disabled.calls || enabled.triangles!==disabled.triangles ||
                !enabled.data.every((x,i)=>x===repeated.data[i]))throw Error('Unstable side reflection');
              let changed=0,maximum=0;
              for(let i=0;i<enabled.data.length;i+=4){
                const delta=Math.max(...[0,1,2].map(c=>Math.abs(enabled.data[i+c]-disabled.data[i+c])));
                if(delta>=2)changed++;
                maximum=Math.max(maximum,delta);
              }
              const profiles=traffic.children.filter(m=>m.morphTexture);
              const saved=profiles.map(m=>m.morphTexture.image.data.slice());
              for(const m of profiles){
                for(let i=0;i<m.count;i++)m.setMorphAt(i,{morphTargetInfluences:[0,0]});
                m.morphTexture.needsUpdate=true;
              }
              const uniform=frame(side);
              profiles.forEach((m,i)=>{
                m.morphTexture.image.data.set(saved[i]);
                m.morphTexture.needsUpdate=true;
              });
              const restored=frame(side);
              if(enabled.calls!==uniform.calls || enabled.triangles!==uniform.triangles ||
                !enabled.data.every((x,i)=>x===restored.data[i]))throw Error('Unstable roof profiles');
              let variants=0;
              for(let i=0;i<enabled.data.length;i+=4)
                if([0,1,2].some(c=>Math.abs(enabled.data[i+c]-uniform.data[i+c])>=2))variants++;
              glass.side={variants,changed,maximum,nearest,calls:enabled.calls,triangles:enabled.triangles,
                eye:side.position.toArray(),target:target.toArray()};
            }
          }
          shadow.visible=false;
          const on=frame();
          let darkened=0,brighter=0;
          for(let i=1;i<on.data.length;i+=4){
            if(on.data[i]-shaded.data[i]>=2)darkened++;
            if(shaded.data[i]-on.data[i]>=2)brighter++;
          }
          traffic.visible=false;
          const off=frame();
          // Recreate the prior separate lead using the exact same parked poses.
          const prior=new Group();
          traffic.parent.add(prior);
          for(const batch of traffic.children){
            if(batch.count!==8)throw Error('Missing parked vehicle');
            const head=new Mesh(batch.geometry,batch.material.clone());
            head.material.onBeforeCompile=batch.material.onBeforeCompile;
            head.material.customProgramCacheKey=batch.material.customProgramCacheKey;
            head.matrixAutoUpdate=false;
            batch.getMatrixAt(0,head.matrix);
            if(batch.name==='Passy convoy/2'){
              const on=batch.instanceColor.getX(0)<.5;
              head.material.onBeforeCompile=shader=>{
                batch.material.onBeforeCompile(shader);
                shader.uniforms.brakeLamp={value:on};
              };
            }else if(batch.instanceColor)batch.getColorAt(0,head.material.color);
            const rest=new InstancedMesh(batch.geometry,batch.material,7);
            for(let i=0;i<7;i++){
              batch.getMatrixAt(i+1,matrix);
              rest.setMatrixAt(i,matrix);
              if(batch.morphTexture){
                const profile={morphTargetInfluences:[0,0]};
                batch.getMorphAt(i+1,profile);
                rest.setMorphAt(i,profile);
              }
              if(batch.instanceColor){
                const tint=batch.material.color.clone();
                batch.getColorAt(i+1,tint);
                rest.setColorAt(i,tint);
              }
            }
            if(rest.morphTexture)rest.morphTexture.needsUpdate=true;
            prior.add(head,rest);
          }
          const split=frame();
          prior.removeFromParent();
          for(const m of prior.children)if(m.isInstancedMesh)m.dispose();else m.material.dispose();
          traffic.visible=true;
          const again=frame();
          if(!on.data.every((x,i)=>x===again.data[i]))throw Error('Unstable traffic comparison');
          let changed=0;
          for(let i=0;i<on.data.length;i+=4)
            if(Math.abs(on.data[i+1]-off.data[i+1])>=2)changed++;
          let differing=0,max=0;
          for(let i=0;i<on.data.length;i+=4){
            const d=Math.max(...[0,1,2].map(c=>Math.abs(on.data[i+c]-split.data[i+c])));
            if(d)differing++;
            max=Math.max(max,d);
          }
          shadow.visible=true;
          renderer.render(scene,camera);
          return {on:on.calls,off:off.calls,changed,brakePixels,split:split.calls,differing,max,glass,
            shaded:shaded.calls,darkened,brighter,contacts:shadow.userData.contacts,
            triangles:shadow.geometry.drawRange.count/3};
        })()`);
        console.error('Traffic comparison',JSON.stringify(comparison));
        if(process.env.OSAGE_CITY_PROFILES==='1')assert.ok(comparison.glass?.side?.variants>100);
        if(process.env.OSAGE_CITY_DRIVER==='1')assert.ok(comparison.glass?.drivers>10);
        if(process.env.OSAGE_CITY_CABIN==='1')assert.ok(comparison.glass?.interior>10);
        if(process.env.OSAGE_CITY_PAINT==='1')assert.ok(comparison.glass?.paintPixels>10);
        if(process.env.OSAGE_CITY_FRONTS==='1')assert.ok(comparison.glass?.lots===12 && comparison.glass.side.changed>10);
        if(process.env.OSAGE_CITY_GLASS==='1')assert.ok(comparison.glass?.pixels>10);
        assert.ok(comparison.on>comparison.off && comparison.changed>100);
        assert.equal(comparison.contacts,8);
        assert.equal(comparison.shaded-comparison.on,1);
        assert.ok(comparison.darkened>10 && comparison.brighter===0);
        assert.equal(comparison.on-comparison.off,14);
        assert.equal(comparison.split-comparison.on,14);
        assert.ok(comparison.differing<comparison.changed*.05);
        if(checkFilm)assert.ok(water.size>=10);
        assert.equal(peak,8);
        assert.ok(changes.length>=3);
        assert.ok(changes.every(r=>typeof r.walk==='boolean' && (!r.walk || r.lead)));
        assert.equal((await tab.evaluate(canvas+'.dataset.applied')),row.applied);
        assert.deepEqual(failures,[]);
        if(brakes){
          assert.equal(brakeTrial.mismatch,0);
          assert.ok(brakeTrial.samples.every(s=>s.on+s.off>0));
          assert.ok(brakeTrial.samples.some(s=>s.held>0));
        }
        console.log(JSON.stringify({peak,changes,cueSamples,wetSamples:water.size,comparison,sound,brakeTrial,live}));
        break scenario;
      }
      if(cue.includes('Arrivée sur le pont')) break;
      if(cue.includes('Arrivée aux boutiques')) {
        assert.equal(arrival,undefined);
        arrival=i;
        assert.ok(await tab.evaluate(face+'.hidden && !'+home+'.hidden'));
        const pages=await tab.evaluate(`(()=>{
          const ids=[];
          liveEye.scene.traverseVisible(m=>{
            if(m.userData.crossing?.kind==='passy') ids.push(...m.userData.crossing.ranges.map(r=>r.id));
          });
          return ids.sort();
        })()`);
        assert.deepEqual(pages,['visual/Passy-avenue','visual/Passy-blocks']);
        if(process.env.OSAGE_CITY_SHOPS==='1') {
          display=await tab.evaluate(`(()=>{
            const {renderer,scene,camera}=liveEye;
            let controls;
            scene.traverseVisible(m=>{if(m.material?.userData?.shopWindows) controls=m.material.userData.shopWindows;});
            if(!controls) throw Error('Missing Passy shop controls');
            const gl=renderer.getContext();
            const render=()=>{
              renderer.render(scene,camera);
              const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
              const pixels=new Uint8Array(w*h*4);
              gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
              if(gl.getError()!==gl.NO_ERROR) throw Error('Passy readback failed');
              return {pixels,draws:renderer.info.render.calls,w,h};
            };
            const on=render();
            controls.visible.value=0;
            const off=render();
            controls.visible.value=1;
            const again=render();
            if(on.draws!==off.draws || !on.pixels.every((x,i)=>x===again.pixels[i]))
              throw Error('Unstable shop comparison');
            let changed=0;
            for(let i=0;i<on.pixels.length;i+=4)
              if(Math.abs(on.pixels[i+1]-off.pixels[i+1])>=2) changed++;
            return {count:controls.count,doors:controls.doors,bytes:controls.bytes,
              w:on.w,h:on.h,draws:on.draws,changed,frame:renderer.domElement.toDataURL().split(',')[1]};
          })()`);
          if(process.env.OSAGE_CITY_SHOP_CAPTURE) await writeFile(process.env.OSAGE_CITY_SHOP_CAPTURE,Buffer.from(display.frame,'base64'));
          delete display.frame;
          console.error('shop comparison',JSON.stringify(display));
          assert.equal(display.count,59);
          assert.equal(display.doors,12);
          assert.ok(display.changed>1000);
        }
        await tab.evaluate(home+'.click()');
        await wait("document.querySelector('#time').textContent.includes('Retour vers le pont')");
        cue=await tab.evaluate("document.querySelector('#time').textContent");
      }
      assert.match(cue,arrival?/Retour vers le pont/:/Rive de Passy|Vitrines de Passy/);
      if(roadWeather && !timed && Math.hypot(x+91.896,z+99.031)<6){
        const deadline=Date.now()+140000;
        console.error('Synchronising approach',i,x,z);
        while(!await tab.evaluate('approachTime()')){
          assert.ok(Date.now()<deadline,'Missing regional weather window');
          await pause(125);
        }
        assert.equal(await tab.evaluate(canvas+'.dataset.applied'),row.applied);
        timed=true;
      }
      if(encounter && approach===undefined && Math.hypot(x+91.896,z+99.031)<.45){
        await tab.evaluate('('+observeEncounter.toString()+')()');
        await wait("document.querySelector('#time').textContent.includes('Traversez')");
        await wait("document.querySelector('#time').textContent.includes('Attendez')");
        approach=i;
      }
      if(encounter && i-approach<5){
        // Challenge the red gate with five 1.6 m batches. The last must be held.
        assert.match(await tab.evaluate("document.querySelector('#time').textContent"),/Attendez/);
        await tab.evaluate(face+".click();"+button+".dispatchEvent(new MouseEvent('click',{shiftKey:true}))");
        row=await ready(+row.applied+24);
        continue;
      }
      if(encounter && i===approach+5){
        assert.equal(prior.x,x);
        assert.equal(prior.z,z);
        assert.ok(Math.hypot(x-live[approach].x,z-live[approach].z)>5);
        assert.match(cue,/Attendez/);
      }
      if(encounter && !meeting && Math.hypot(x+100.626,z+106.362)<.45){
        meeting=await tab.evaluate('endEncounter()');
        console.error('Encounter',JSON.stringify(meeting));
        assert.ok(meeting.passed>0 && meeting.closestPass<1 && meeting.clearance>0 && meeting.swept>0);
        assert.equal(meeting.intervals,8*(meeting.frames-1));
      }
      if(convoy && cue.includes('Attendez')) {
        console.error('Waiting',i,x,z,cue);
        await wait("document.querySelector('#time').textContent.includes('Traversez')");
        assert.equal(await tab.evaluate(canvas+'.dataset.applied'),row.applied);
        cue=await tab.evaluate("document.querySelector('#time').textContent");
      }
      if(convoy && /Traversez|Continuez/.test(cue))console.error('Crossing',i,x,z,cue);
      const run=Number(cue.match(/(\d+) m$/)?.[1])>=5;
      await tab.evaluate(face+".click();"+button+".dispatchEvent(new MouseEvent('click',{shiftKey:"+run+"}))");
      row=await ready(+row.applied+24);
    }
    assert.ok(arrival>0 && await tab.evaluate(face+".hidden && !"+shops+".hidden && "+home+".hidden"));
    assert.deepEqual(failures,[]);
    if(encounter)assert.ok(meeting);
    const weather=roadWeather?await tab.evaluate('roadWeather()'):undefined;
    if(weather){
      console.error('Road weather',JSON.stringify(weather));
      assert.ok(weather.wet>0 && weather.dry>0 && weather.residual>0 && weather.movingRain>0 && weather.vehicles===8);
      assert.equal(weather.mismatch,0);
    }
    console.log(JSON.stringify({arrival,display,meeting,weather,live}));
    break scenario;
  }
  if(guided) {
    assert.ok(localWriter);
    const live=[],face="document.querySelector('#city-face')",action="document.querySelector('#city-door-action')";
    const backtrack=process.env.OSAGE_CITY_BACKTRACK==='1';
    const closedRevision=backtrack?4:2;
    let row=first,opened=false,crossing,retreat,reentry,reopened;
    if(neighbour) {
      // Walk a second session to the street side and leave it waiting there.
      const id=await tab.evaluate(`(async()=>{
        const {joinVisit,openContent}=await import('/route/shared.js');
        const {nearDoorThreshold}=await import('/route/door-motion.js');
        const {courtyardGuide}=await import('/route/courtyard-guide.js');
        let view,actor,pose,end=0n;
        const peer=joinVisit(${JSON.stringify(gateway)},'websocket',${JSON.stringify(neighbour)},v=>{view=v;});
        const {base,digest}=await peer.descriptor;
        const content=await openContent(base,digest,new AbortController().signal);
        const recipe=await content.json('doorAcoustics');
        const guide=courtyardGuide(await content.json('route'),await content.json('courtyard'),
          {requireAdmission:true,finishInCourt:true,doorway:recipe.panel_corners_m.closed});
        const near=()=>nearDoorThreshold(recipe.portal.corners_m,pose);
        window.closeSharedDoor=()=>{
          if(!near() || !view.enabled || !view.state.open || Number(view.state.revision)!==${closedRevision-1}) return false;
          peer.submit();
          return true;
        };
        window.closedSharedDoor=()=>Number(view?.confirmation?.revision)===${closedRevision} && view?.state?.open===false;
        window.peerProgress=()=>[pose?.x,pose?.z,Number(pose?.applied),near(),view?.enabled];
        peer.ready();
        return new Promise(resolve=>{
          peer.onWalk((id,next)=>{
            if(!next && actor===undefined) return;
            if(!next || (actor!==undefined && id!==actor)) {
              pose=undefined;
              throw Error('neighbour lost grant');
            }
            actor=id;
            pose=next;
            resolve(String(id));
            if(near() || pose.applied<end) return;
            if(pose.applied>6000n) throw Error('neighbour missed the door');
            guide(pose,0);
            const heading=guide.bearing(pose);
            end=pose.applied+24n;
            const steps=Array.from({length:24},()=>({heading,forward:1,right:0,run:false}));
            if(peer.sendWalk(id,pose.applied+1n,steps)===false) throw Error('neighbour input refused');
          });
        });
      })()`);
      assert.notEqual(id,first.actor);
    }
    async function toggle(revision) {
      await tab.evaluate(action+'.click()');
      await wait("document.querySelector('#city-door-state').dataset.receipt==='"+revision+"' && !"+action+".disabled");
    }
    for(let i=0;i<270;i++) {
      const [x,y,z]=JSON.parse(row.local),[u,feet,v]=JSON.parse(row.municipal);
      live.push({x,y,z,xz:[u,v],feet,applied:+row.applied});
      const cue=await tab.evaluate("document.querySelector('#time').textContent");
      if(i%20===0) console.error(i,x,z,cue,neighbour?await tab.evaluate('peerProgress()'):'');
      if(cue.includes('Arrivée dans la cour')) break;
      if(cue.includes('Porte franchie')) {
        assert.ok(opened);
        crossing??=i;
        if(retreat!==undefined) reentry??=i;
      } else if(crossing!==undefined) {
        assert.ok(backtrack && reentry===undefined);
        assert.match(cue,/Franchissez|Ouvrez/);
        retreat??=i;
      }
      assert.match(cue,/Cour de Grenelle/);
      assert.equal(await tab.evaluate(face+'.hidden'),false);
      if(!opened && await tab.evaluate('!'+action+'.hidden && !'+action+'.disabled')) {
        await toggle(1);
        opened=true;
      }
      if(i<2) {
        await tab.evaluate("for(let i=0;i<6;i++) "+canvas+".dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))");
        await wait("document.querySelector('#time').textContent.includes('←')");
      }
      if(backtrack && i===crossing+4) {
        assert.ok(retreat>crossing);
        await toggle(2);
        assert.match(await tab.evaluate("document.querySelector('#time').textContent"),/Ouvrez/);
        await toggle(3);
      }
      if(backtrack && i===crossing+1) {
        await tab.evaluate("for(let i=0;i<12;i++) "+canvas+".dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}))");
      } else if(!backtrack || crossing===undefined || i<=crossing || i>=crossing+4)
        await tab.evaluate(i%2?canvas+".dispatchEvent(new KeyboardEvent('keydown',{key:'c'}))":face+'.click()');
      if(i<2) await wait("document.querySelector('#time').textContent.includes('↑')");
      await click();
      row=await ready(+row.applied+24);
    }
    assert.ok(opened && crossing<live.length-1);
    if(backtrack) assert.ok(crossing<retreat && retreat<reentry && reentry<live.length-1);
    assert.ok(await tab.evaluate(face+".hidden && document.querySelector('#time').textContent.includes('Arrivée dans la cour')"));
    const home="document.querySelector('#city-home')";
    assert.equal(await tab.evaluate(home+'.hidden'),false);
    let arrival,departure;
    if(process.env.OSAGE_CITY_RETURN==='1') {
      arrival=live.length-1;
      if(neighbour) {
        assert.ok(await tab.evaluate('closeSharedDoor()'));
        await wait('closedSharedDoor()');
      }
      await tab.evaluate(home+'.click()');
      await wait("document.querySelector('#time').textContent.includes('Retour vers le pont')");
      assert.ok(await tab.evaluate(home+'.hidden && !'+face+'.hidden'));
      for(let j=1;j<=270;j++) {
        await tab.evaluate(face+'.click()');
        await click();
        row=await ready(+row.applied+24);
        assert.equal(row.actor,first.actor);
        const [x,y,z]=JSON.parse(row.local),[u,feet,v]=JSON.parse(row.municipal);
        live.push({x,y,z,xz:[u,v],feet,applied:+row.applied});
        const cue=await tab.evaluate("document.querySelector('#time').textContent");
        if(j%20===0) console.error('return',j,x,z,cue);
        if(cue.includes('Arrivée sur le pont')) break;
        assert.match(cue,/Retour vers le pont/);
        if(neighbour && cue.includes('Ouvrez')) {
          assert.equal(reopened,undefined);
          assert.equal(await tab.evaluate("document.querySelector('#city-door-state').dataset.revision"),String(closedRevision));
          await toggle(closedRevision+1);
          await wait("document.querySelector('#time').textContent.includes('Franchissez')");
          reopened=arrival+j;
        } else if(!cue.includes('Franchissez')) departure??=arrival+j;
        else assert.equal(departure,undefined);
      }
      assert.ok(departure>arrival);
      if(neighbour) assert.ok(arrival<reopened && reopened<departure);
      assert.ok(await tab.evaluate(face+".hidden && "+home+".hidden && document.querySelector('#time').textContent.includes('Arrivée sur le pont')"));
    }
    assert.deepEqual(failures,[]);
    console.log(JSON.stringify({opened,crossing,retreat,reentry,arrival,reopened,departure,live}));
    break scenario;
  }
  if(doorPeer) {
    assert.ok(await tab.evaluate("document.querySelector('#city-join').hidden && !document.querySelector('#city-credential').value"));
    const {checkDoorPeer}=await import('./check-city-door-peer.mjs');
    const door=await checkDoorPeer(tab,gateway,localWriter?null:writer,first);
    assert.deepEqual(failures,[]);
    const [x,y,z]=JSON.parse(first.local),[u,feet,v]=JSON.parse(first.municipal);
    const live=[{x,y,z,xz:[u,v],feet,applied:+first.applied}];
    if(door.eye) for(const row of door.eye.path) {
      live.push(row.pose);
      delete row.pose;
    }
    console.log(JSON.stringify({door,live}));
    break scenario;
  }
  const clip=await tab.evaluate(`(()=>{const {x,y,width,height}=${canvas}.getBoundingClientRect();return {x,y,width,height,scale:1}})()`);
  const picture=async()=>(await tab.call('Page.captureScreenshot',{clip})).data;
  const before=await picture();
  await tab.evaluate(button+'.click();'+button+'.click()');
  const moved=await ready(24);
  if(evidence || audio) assert.equal(moved.unimpededSteps,evidence?'6':undefined);
  assert.ok(await picture()!==before);
  assert.equal(first.actor,moved.actor);
  assert.ok(+moved.pages>0 && +moved.mirrorPasses>0 && +moved.shadowPasses===1);
  await tab.evaluate(`window.gl=${canvas}.getContext('webgl2');window.loss=gl.getExtension('WEBGL_lose_context');
    ${button}.click();loss.loseContext()`);
  const lost=await wait(canvas+".dataset.state==='lost' && "+canvas+".dataset.received==='48'");
  assert.equal(lost.applied,'24');
  assert.ok(await tab.evaluate(button+'.disabled'));
  await tab.evaluate('loss.restoreContext()');
  const end=await ready(48);
  assert.equal(+end.shadowPasses,2);
  if(walkers) {
    const seen=await wait('+'+canvas+'.dataset.walkerDraws>0 && '+canvas+'.dataset.walkerMotion || '+canvas+'.dataset.walkerError');
    assert.equal(seen.walkerError,undefined);
    assert.ok(+seen.walkerErrorM<.01);
    console.error('skinned actors',seen.walkerDraws,'max offset',seen.walkerErrorM);
    const {capture,...direct}=await tab.evaluate(`(()=>{
      const {renderer,scene,camera}=window.liveEye,gl=renderer.getContext();
      const roots=[];
      scene.traverseVisible(node=>{
        if(node.name.startsWith("district-passer/") || node.name.startsWith("district-player/")) roots.push(node);
      });
      function sample() {
        renderer.render(scene,camera);
        const pixels=new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
        gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
        if(gl.getError()!==gl.NO_ERROR) throw Error('crowd readback');
        return {pixels,...renderer.info.render};
      }
      const full=sample();
      const bounds=roots.map(r=>{
        const position=r.position.clone().setFromMatrixPosition(r.matrixWorld);
        const metres=position.distanceTo(camera.position);
        position.project(camera);
        if(Math.max(Math.abs(position.x),Math.abs(position.y),Math.abs(position.z))>1) return null;
        return [metres,(position.x+1)*gl.drawingBufferWidth/2,(1-position.y)*gl.drawingBufferHeight/2];
      }).filter(Boolean);
      if(!bounds.length) throw Error("no projected district roots");
      const extent=[0,1,2].map(axis=>{
        const values=bounds.map(p=>p[axis]);
        return [Math.floor(Math.min(...values)),Math.ceil(Math.max(...values))];
      });
      let empty;
      try {
        for(const root of roots) root.visible=false;
        empty=sample();
      } finally {
        for(const root of roots) root.visible=true;
      }
      let walls;
      if(${facades}) {
        const {MeshLambertMaterial,DoubleSide}=window.liveEye;
        const plain=new MeshLambertMaterial({flatShading:true,color:0xdecfba,side:DoubleSide});
        const replaced=new Map();
        scene.traverseVisible(mesh=>{
          if(mesh.userData.buildings) {
            replaced.set(mesh,mesh.material);
            mesh.material=plain;
          }
        });
        try {
          const base=sample();
          let pixels=0;
          for(let i=0;i<base.pixels.length;i+=4)
            if([0,1,2].some(j=>full.pixels[i+j]!==base.pixels[i+j])) ++pixels;
          walls={pixels,calls:full.calls-base.calls,triangles:full.triangles-base.triangles};
        } finally {
          for(const [mesh,material] of replaced) mesh.material=material;
          plain.dispose();
        }
      }
      if(${facades}) {
        const original=new Map();
        scene.traverseVisible(mesh=>{
          if(!mesh.userData.buildings) return;
          const bay=mesh.geometry.attributes.bay;
          original.set(mesh.geometry,bay);
          mesh.geometry.setAttribute('bay',new bay.constructor(new Uint16Array(bay.array),3));
        });
        try {
          const wide=sample();
          if(!wide.pixels.every((x,i)=>x===full.pixels[i])) throw Error('wall attribute mismatch');
        } finally {
          for(const [geometry,bay] of original) geometry.setAttribute('bay',bay);
        }
      }
      function attenuation(lit,shaded) {
        let pixels=0,peak=0;
        for(let i=0;i<lit.pixels.length;i+=4) {
          let darker=false;
          for(let j=i;j<i+3;j++) {
            const delta=lit.pixels[j]-shaded.pixels[j];
            if(delta<0) throw Error('brighter shadow receiver');
            peak=Math.max(peak,delta);
            darker ||= delta>0;
          }
          if(darker) ++pixels;
        }
        return {pixels,peak,calls:shaded.calls-lit.calls,triangles:shaded.triangles-lit.triangles};
      }
      let shade;
      if(${shade}) {
        const receivers=[];
        for(const root of roots) root.traverse(node=>{
          if(!node.isSkinnedMesh) return;
          if(!node.receiveShadow || node.castShadow) throw Error('unexpected walker shadow flags');
          receivers.push(node);
        });
        try {
          for(const node of receivers) node.receiveShadow=false;
          shade={receivers:receivers.length,...attenuation(sample(),full)};
        } finally {
          for(const node of receivers) node.receiveShadow=true;
        }
      }
      let projection;
      if(${project}) {
        const deck=scene.getObjectsByProperty('isMesh',true).find(node=>node.userData.crossing?.kind==='bridge');
        const count=deck.material[1].userData.casters.count,save=count.value;
        if(!deck.receiveShadow) throw Error('missing bridge shadow');
        try {
          count.value=0;
          const control=sample();
          deck.receiveShadow=false;
          const lit=sample();
          count.value=save;
          projection={casters:save,...attenuation(control,full),
            exposed:attenuation(lit,sample())};
        } finally {
          count.value=save;
          deck.receiveShadow=true;
        }
      }
      const restored=sample();
      let changed=0;
      for(let i=0;i<full.pixels.length;i+=4) {
        let differs=false;
        for(let j=i;j<i+4;j++) {
          if(full.pixels[j]!==restored.pixels[j]) throw Error('unstable live frame');
          if(full.pixels[j]!==empty.pixels[j]) differs=true;
        }
        if(differs) ++changed;
      }
      const capture=${Boolean(process.env.OSAGE_CITY_CAPTURE)}?renderer.domElement.toDataURL().split(',')[1]:null;
      return {capture,walls,shade,projection,roots:roots.length,inFrame:bounds.length,extent,changed,width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
        calls:full.calls-empty.calls,triangles:full.triangles-empty.triangles};
    })()`);
    console.error('direct crowd',direct);
    if(process.env.OSAGE_CITY_CAPTURE)
      await writeFile(process.env.OSAGE_CITY_CAPTURE,Buffer.from(capture,'base64'),{flag:'wx'});
    if(project) assert.ok(direct.projection.casters>0 && direct.projection.pixels>0 &&
      direct.projection.calls===0 && direct.projection.triangles===0 &&
      direct.projection.exposed.pixels>0 && direct.projection.exposed.calls===0 &&
      direct.projection.exposed.triangles===0);
    if(shade) assert.ok(direct.shade.receivers>0 && direct.shade.pixels>0 &&
      direct.shade.calls===0 && direct.shade.triangles===0);
    if(facades) assert.ok(direct.walls.pixels>0 && !direct.walls.calls && !direct.walls.triangles);
    if(process.env.OSAGE_CITY_BRIDGE_PATROLS==='1') {
      const [left,right]=direct.extent[1];
      assert.ok(right-left>=70 && direct.inFrame>=2);
    }
    assert.ok(direct.changed>0 && direct.calls>0 && direct.triangles>0);
  }
  assert.equal(end.actor,first.actor);
  assert.equal(end.traceBytes,'0');
  assert.equal(end.traceBuffer,'0');
  assert.ok(!requests.some(p=>/^\/city\/[a-f0-9]{64}\.z$/.test(p)));
  const key=(type,key,code)=>tab.call('Input.dispatchKeyEvent',{type,key,code});
  const stops=[];
  for(const action of ['release','blur','loss','run']) {
    await tab.evaluate(canvas+'.focus()');
    const initial=+(await tab.evaluate(canvas+'.dataset.received'));
    if(action==='run') await key('keyDown','Shift','ShiftLeft');
    await key('keyDown','z','KeyZ');
    await wait('+'+canvas+'.dataset.received>='+ (initial+(action==='release'?30:8)));
    if(action==='release' || action==='run') await key('keyUp','z','KeyZ');
    if(action==='run') await key('keyUp','Shift','ShiftLeft');
    if(action==='blur') await tab.evaluate(canvas+'.blur()');
    if(action==='loss') {
      await tab.evaluate('loss.loseContext()');
      await wait(canvas+".dataset.state==='lost'");
    }
    const stop=await tab.evaluate('({...'+canvas+'.dataset})');
    const tail=+stop.offered-Number(stop.received);
    assert.ok(tail>=0 && tail<=6);
    if(action==='loss') await tab.evaluate('loss.restoreContext()');
    const settled=await ready(+stop.offered);
    await pause(200);
    assert.equal(await tab.evaluate(canvas+'.dataset.offered'),stop.offered);
    if(action==='blur' || action==='loss') await key('keyUp','z','KeyZ');
    const speed=action==='run'?4:1.4;
    const atStop=JSON.parse(stop.receivedXZ);
    const remaining=Math.hypot(...JSON.parse(settled.receivedXZ).map((v,i)=>v-atStop[i]));
    assert.ok(remaining<=tail*speed/60+.001);
    stops.push({action,count:+stop.offered-initial,tail,remaining,settled,speed});
  }
  if(audio) {
    await silentAudio();
    if(stereo) await tab.evaluate('('+observeDoorAudio.toString()+')()');
    const sound="document.querySelector('#local-sound')";
    assert.equal(end.strides,undefined);
    assert.ok(!requests.some(p=>p.endsWith('.wasm') || p.endsWith('-worklet.js')));
    const toggle=()=>tab.evaluate(sound+'.click()');
    await wait('!'+sound+'.disabled');
    await toggle();
    await wait('!'+sound+'.disabled');
    assert.equal(await tab.evaluate(sound+".getAttribute('aria-pressed')"),'true',await tab.evaluate(sound+'.title'));
    assert.equal(await tab.evaluate('window.silentSink'),'none');
    const previous=stops.at(-1).settled;
    await tab.evaluate(button+'.click();loss.loseContext()');
    const interrupted=await wait(canvas+".dataset.state==='lost' && +"+canvas+".dataset.received==="+(+previous.applied+24));
    assert.equal(interrupted.strides,previous.strides);
    assert.equal(interrupted.attacks,undefined);
    await tab.evaluate('loss.restoreContext()');
    const start=await ready(+previous.applied+24);
    assert.equal(start.attacks,undefined);
    assert.equal(start.strides,previous.strides);
    await tab.evaluate(`(()=>{
      window.seenSteps=[];
      const label=document.querySelector('#local-stride');
      new MutationObserver(()=>{if(label.textContent) window.seenSteps.push(label.textContent);})
        .observe(label,{childList:true});
    })()`);
    const batches=async(from,count)=>{
      let row=from;
      for(let i=0;i<count;i++) {
        await click();
        row=await ready(+row.applied+24);
      }
      return row;
    };
    const active=await batches(start,3);
    const n=+active.strides-Number(start.strides??0);
    assert.equal(n,2);
    const receipt=await wait('+'+canvas+'.dataset.attacks>='+n);
    assert.equal(+receipt.attacks,n);
    assert.equal(receipt.attackId,"2");
    assert.equal(receipt.voice,'asphalt');

    const walkPeer=async()=>{
      await tab.evaluate('window.peerBatch()');
      await tab.evaluate('window.peerBatch()');
    };
    if(peer) {
      const [x,,z]=JSON.parse(first.local),[a,,b]=JSON.parse(active.local);
      const heading=Math.atan2(x-a,z-b);
      const other=await tab.evaluate(`(async()=>{
        const {joinVisit}=await import('/route/shared.js');
        const session=window.otherVisit=joinVisit(${JSON.stringify(gateway)},'websocket',undefined,()=>{});
        await session.descriptor;
        let actor,applied,ack;
        const joined=new Promise(resolve=>session.onWalk((id,pose)=>{
          if(!pose) return;
          actor=id;applied=pose.applied;
          resolve(String(id));
          if(ack && applied>=ack.end) {ack.done();ack=undefined;}
        }));
        window.peerBatch=()=>new Promise((done,fail)=>{
          ack={done,end:applied+24n};
          const steps=Array.from({length:24},()=>({heading:${heading},run:false,forward:-1,right:0}));
          if(session.sendWalk(actor,applied+1n,steps)===false) fail(Error('peer input refused'));
          setTimeout(()=>fail(Error('peer did not walk')),5000);
        });
        session.ready();
        return joined;
      })()`);
      assert.notEqual(other,active.actor);
      await pause(300);
      await tab.evaluate(`(()=>{
        const label=document.querySelector('#nearby-label');
        window.heard=[];
        new MutationObserver(()=>{if(label.textContent) window.heard.push(label.textContent);})
          .observe(label,{childList:true});
      })()`);
      const turn=n=>tab.evaluate(`(()=>{for(let i=0;i<${n};i++)
        ${canvas}.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));})()`);
      if(stereo) await turn(6);
      await walkPeer();
      const rear=await wait('+'+canvas+'.dataset.nearbyAccepted>=1');
      assert.ok(JSON.parse(rear.nearbyPath)[stereo?0:2]>0);
      assert.match(await tab.evaluate('heard[0]'),stereo?/à droite/:/derrière/);
      if(stereo) await pause(250);
      await turn(12);
      await pause(550);
      await walkPeer();
      const front=await wait('+'+canvas+'.dataset.nearbyAccepted>=2');
      assert.ok(JSON.parse(front.nearbyPath)[stereo?0:2]<0);
      assert.match(await tab.evaluate('heard[1]'),stereo?/à gauche/:/devant/);
      if(stereo) {
        await pause(350);
        const channels=await tab.evaluate(`(()=>{
          const track=doorAudioTape.tracks.remote;
          if(track.rate!==48000 || track.error || track.gap || track.overflow || !track.destination)
            throw Error(track.error || 'incomplete stereo capture');
          const pcm=new Float32Array(Uint8Array.from(atob(track.bytes()),c=>c.charCodeAt(0)).buffer);
          return track.events.map(({frame,material})=>{
            const start=frame-track.firstFrame;
            if(start<0 || start+9600>track.frames || material!=='asphalt') throw Error('invalid onset');
            const energy=[0,0];
            for(let i=2*start;i<2*(start+9600);i++) energy[i%2]+=pcm[i]**2;
            return energy;
          });
        })()`);
        console.error('peer stereo energy',channels);
        assert.equal(channels.length,2);
        assert.ok(channels[0][1]>channels[0][0] && channels[1][0]>channels[1][1]);
      }
      assert.equal(front.attacks,receipt.attacks);
      console.error('peer',other,await tab.evaluate('heard'),rear.nearbyPath,front.nearbyPath);
      await tab.evaluate(canvas+`.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}))`);
    }
    await toggle();
    if(peer) {
      await pause(550);
      await walkPeer();
      assert.match(await tab.evaluate('heard.at(-1)'),/derrière/);
      const cues=await tab.evaluate('heard.length');
      await tab.evaluate("document.querySelector('#nearby-cues').click()");
      await walkPeer();
      assert.equal(await tab.evaluate('heard.length'),cues);
      assert.equal(await tab.evaluate(canvas+'.dataset.nearbyAccepted'),'2');
      await tab.evaluate('otherVisit.stop()');
    }
    const muted=await batches(active,2);
    assert.equal(+muted.strides-Number(active.strides),1);
    assert.deepEqual(await tab.evaluate('window.seenSteps'),['Pas','Pas','Pas']);
    assert.equal(muted.attacks,receipt.attacks);
    console.error('silent sink',n,'rendered',receipt.voice,'muted cues',+muted.strides-Number(active.strides));
  }
  const physicsRequests=()=>requests.filter(path=>path.startsWith('/rapier/'));
  assert.deepEqual(physicsRequests(),[]);
  if(walkers) {
    const local=await tab.evaluate(`(async()=>{
      const {createWalker}=await import('/route/walker.js');
      const surface={positions:[-3,0,-3,-3,0,3,3,0,3,3,0,-3],indices:[0,1,2,0,2,3]};
      const walker=await createWalker({scene_sha256:'fixture',route:[{xz:[0,0]}]},
        {scene_sha256:'fixture',shapes:[surface]});
      return walker.move(0,0);
    })()`);
    assert.ok(Math.abs(local.y)<.02,JSON.stringify(local));
    assert.deepEqual(physicsRequests(),['/rapier/rapier.es.js']);
  }
  if(process.env.OSAGE_CITY_DOOR_AUDIO==='1')
    await checkDoorAudio(tab,url,process.argv[4]);
  assert.deepEqual(failures,[]);
  const live=[first,moved,end,...stops.map(s=>s.settled)].map(row=>{
    const [x,y,z]=JSON.parse(row.local),[u,feet,v]=JSON.parse(row.municipal);
    return {x,y,z,xz:[u,v],feet,applied:+row.applied};
  });
  const distance=Math.hypot(...live[2].xz.map((x,i)=>x-live[0].xz[i]));
  assert.ok(distance>1 && distance<1.2);
  for(const [i,s] of stops.entries()) {
    const metres=Math.hypot(...live[i+3].xz.map((x,j)=>x-live[i+2].xz[j]));
    assert.ok(Math.abs(metres-s.count*s.speed/60)<.01,JSON.stringify({metres,count:s.count}));
    s.metres=metres;
  }
  const final=stops.at(-1).settled;
  console.log(JSON.stringify({live,distance,stops:stops.map(({action,count,tail,metres,remaining})=>({action,count,tail,metres,remaining})),
    paints:+final.paints,shadowPasses:+final.shadowPasses}));
} finally {
  await tab?.close().catch(()=>{});
  browser.kill();
  await closed;
  await rm(profile,{recursive:true,force:true,maxRetries:3});
}
