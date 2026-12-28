// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {limbVertices} from './recovery-skin.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {basename,dirname,join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {openTab} from './browser-tab.mjs';

async function render(pin,poses,face,heading,record,city,approach,verticesFor) {
  for(const pose of [...approach,...poses]){
    pose.tick=BigInt(pose.tick);
    if(pose.held)pose.held.tick=BigInt(pose.held.tick);
  }
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {createWalker}=await import('/route/walker.js');
  const {installDistrictWalkers}=await import('/route/district-walkers.js');
  const {appearance}=await import('/route/passer-scope.js');
  const {recoveryCamera}=await import('/route/recovery-view.js');
  const {bindJointPlayer}=await import('/route/passer-pose.js');
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true,antialias:Boolean(city)});
  renderer.setSize(480,270);
  const gl=renderer.getContext();
  const backend=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  if(!backend.includes('SwiftShader')) throw Error(backend);
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const quad=(name,positions)=>({name,positions,indices:[0,1,2,0,2,3]});
  let walker=city?undefined:await createWalker({route:[{xz:[1,1]}]}, {shapes:[
    quad('collider/road',[-100,0,-100,-100,0,100,100,0,100,100,0,-100]),
    quad('wall',face)]});
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(64,480/270,.1,900);
  const ambient=new T.HemisphereLight(0xffffff,0x939393,2);
  scene.add(ambient);
  const stage=new T.Group(),images=[];
  let background=new T.Color(0xc9dce6);
  const contacts=[];
  let illuminate;
  if(city){
    const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
    const {finishRoad,visitConditions}=await import('/route/conditions.js');
    const [spec,contact,bytes]=await Promise.all([content.json('roadVehicle'),content.json('contact'),content.file('visual')]);
    const {scene:districtMap}=await new GLTFLoader().parseAsync(bytes,'/route/data/');
    const [x,z]=spec.spawn_xz,[fx,fz]=spec.forward_xz;
    const road=contact.shapes.find(shape=>shape.name===spec.collider);
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(road.positions,3));
    geometry.setIndex(road.indices);
    const deck=new T.Mesh(geometry,new T.MeshBasicMaterial({side:T.DoubleSide}));
    // Bring the district into the local +Z fixture frame, leaving all
    // actor transforms and the independent skin measurements untouched.
    function surface(point){
      const ray=new T.Raycaster(point.clone().setY(100),new T.Vector3(0,-1,0));
      const hit=ray.intersectObject(deck)[0];
      if(!hit)throw Error('recovery outside bridge deck');
      return hit;
    }
    const centre=new T.Vector3().fromArray(poses[0].parts[0]).setY(0);
    const origin=new T.Vector3(x,0,z).add(centre.clone().applyAxisAngle(new T.Vector3(0,1,0),Math.atan2(fx,fz)));
    const hit=surface(origin);
    const up=hit.face.normal.clone();
    if(up.y<0)up.negate();
    const right=up.clone().cross(new T.Vector3(fx,0,fz)).normalize();
    const forward=right.clone().cross(up);
    const basis=new T.Matrix4().makeBasis(right,up,forward);
    for(const pose of poses)for(const part of pose.parts){
      const point=new T.Vector3().fromArray(part).setY(0).sub(centre).applyMatrix4(basis).add(hit.point);
      const error=Math.abs(surface(point).point.y-point.y);
      if(error>.01)throw Error('bridge plane error '+error);
    }
    const daylight=new T.Scene();
    daylight.add(districtMap);
    const conditions=visitConditions(daylight,contact,city,document.createElement('select'),stop.signal,renderer);
    await finishRoad(content,districtMap,renderer,stop.signal);
    conditions.visual(districtMap);
    background=daylight.background;
    stage.quaternion.setFromRotationMatrix(basis).invert();
    stage.position.copy(hit.point).negate().applyQuaternion(stage.quaternion).add(centre);
    stage.updateMatrix();
    const shapes=contact.shapes.map(shape=>{
      const positions=new T.Float32BufferAttribute(shape.positions,3).applyMatrix4(stage.matrix);
      return {...shape,positions:positions.array};
    });
    walker=await createWalker({route:[{xz:[centre.x,centre.z]}]}, {shapes});
    // Watch from the carriageway, away from the parapet.
    heading=-.65*Math.PI;
    if(city!=='day'){
      const sun=daylight.children.find(n=>n.isDirectionalLight);
      daylight.add(sun.target);
      const local=camera.clone(),inverse=stage.matrix.clone().invert();
      illuminate=links=>{
        scene.fog=daylight.fog;
        camera.updateMatrixWorld();
        local.matrix.multiplyMatrices(inverse,camera.matrixWorld);
        local.matrix.decompose(local.position,local.quaternion,local.scale);
        local.updateMatrixWorld();
        conditions.draw(local,links);
      };
    }
    stage.add(daylight);
    stage.visible=false;
    scene.add(stage);
  } else if(record) {
    // The exported face points into the road. Keep it separate from the
    // silhouette pass so the background cannot satisfy the pixel checks.
    const wall=new T.BufferGeometry();
    wall.setAttribute('position',new T.Float32BufferAttribute(face,3));
    wall.setIndex([0,1,2,0,2,3]);
    wall.computeVertexNormals();
    stage.add(new T.Mesh(wall,new T.MeshStandardMaterial({color:0xc2b8a2,side:T.DoubleSide})));
    const road=new T.Mesh(new T.PlaneGeometry(200,200),new T.MeshStandardMaterial({color:0x495159}));
    road.rotation.x=-Math.PI/2;
    road.receiveShadow=true;
    stage.add(road);
    const line=new T.Mesh(new T.PlaneGeometry(.09,24),new T.MeshStandardMaterial({color:0xece6d3,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));
    line.rotation.x=-Math.PI/2;
    line.position.set(-.54,.002,8);
    stage.add(line);
    const sun=new T.DirectionalLight(0xffedcd,2.1);
    sun.target.position.fromArray(poses[0].parts[0]);
    sun.position.copy(sun.target.position).add(new T.Vector3(-4,7,-2));
    sun.castShadow=true;
    sun.shadow.mapSize.set(1024,1024);
    sun.shadow.normalBias=.008;
    stage.add(sun,sun.target);
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFShadowMap;
    stage.visible=false;
    scene.add(stage);
  }
  let publish,clock=0;
  const errors=[],results=[],skin=[],entry=[];
  const district=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,stop.signal,
    e=>errors.push(String(e)),false,false,()=>clock,undefined,false,false,bindJointPlayer);
  const pixels=new Uint8Array(480*270*4);
  const looks=[0n,1n,2n];
  if(new Set(looks.map(id=>appearance(id).body)).size!==2) throw Error("missing second body profile");
  for(const look of looks) {
    const watch=recoveryCamera(walker);
    watch.toggle();
    let tick=0n;
    const show=physical=>{
      const [x,,z]=physical.parts[0];
      publish(2n,{look,tick:++tick,pose:{translation:{x,y:0,z}},physical});
      return {x,y:0,z};
    };
    show(approach[0]??poses[0]);
    for(let i=0;i<500 && !errors.length && !scene.getObjectByName('district-passer/2');i++)
      await new Promise(resolve=>setTimeout(resolve,20));
    if(errors.length) throw Error(errors.join(', '));
    if(!scene.getObjectByName('district-passer/2')) throw Error('missing district actor');
    const frames=[];
    const actor=scene.getObjectByName('district-passer/2');
    // Keep material point identities across samples so a rolling foot
    // cannot swap the closest vertex and masquerade as sliding.
    const probes=['foot_l','foot_r','hand_l','hand_r','lowerarm_l','lowerarm_r'].map(name=>({
      name,vertices:verticesFor(actor,name)
        .filter(v=>!name.startsWith('lowerarm_') || v.owner.name===name)
        .map(v=>({...v,geometry:v.mesh.geometry,point:new T.Vector3()})),
      low:Infinity,peakTravelMm:0,peakTravelTick:0,palmPairs:0,intervals:0,travel:0,speed:0,centre:new T.Vector3()
    }));
    let previous;
    function measure(pose) {
      if((pose.mode!==3 && pose.mode!==4) || pose.parts.length!==15) {
        previous=undefined;
        return;
      }
      actor.updateWorldMatrix(true,true);
      const paired=previous?.mode===pose.mode && Math.round((pose.phase-previous.phase)*120)===2;
      const p=new T.Vector3(),centre=new T.Vector3();
      for(const probe of probes) {
        centre.set(0,0,0);
        let travel=0,count=0,palm=Infinity;
        for(const {mesh,j,owner,geometry,point} of probe.vertices) {
          if(mesh.geometry!==geometry) throw Error('geometry changed during skin measurement');
          mesh.getVertexPosition(j,p).applyMatrix4(mesh.matrixWorld);
          centre.add(p);
          if(owner.name===probe.name)palm=Math.min(palm,p.y);
          if(p.y<probe.low) {
            probe.low=p.y;
            probe.lowTick=Math.round(pose.phase*120);
            probe.lowBone=owner.name;
          }
          if(paired && Math.max(point.y,p.y)<=.005) {
            travel+=Math.hypot(point.x-p.x,point.z-p.z);
            count++;
          }
          point.copy(p);
        }
        if(paired && Math.max(palm,probe.lastPalm)<=.006 && Math.min(palm,probe.lastPalm)>=-.005)probe.palmPairs++;
        probe.lastPalm=palm;
        centre.divideScalar(probe.vertices.length);
        if(paired) probe.speed=Math.max(probe.speed,30*centre.distanceTo(probe.centre));
        probe.centre.copy(centre);
        if(count) {
          probe.intervals++;
          if(1000*travel/count>probe.peakTravelMm){
            probe.peakTravelMm=1000*travel/count;
            probe.peakTravelTick=Math.round(pose.phase*120);
          }
          probe.travel+=travel/count;
        }
      }
      previous=pose;
    }
    // Keep the walk sampler running while the body lies on the road.
    // Probe the visible rig before the recovery camera takes control.
    const tips=['hand_l','hand_r','foot_l','foot_r'].map(name=>actor.getObjectByName(name));
    const elbows=['lowerarm_l','lowerarm_r'].map(name=>actor.getObjectByName(name));
    const armProbes=probes.filter(p=>p.name.startsWith('hand_') || p.name.startsWith('lowerarm_'));
    let prior,peak=0,previousElbows,elbowStep=0,handLow=Infinity,armLow=Infinity;
    function inspectArms(){
      actor.updateWorldMatrix(true,true);
      const points=elbows.map(t=>t.getWorldPosition(new T.Vector3()));
      if(previousElbows)points.forEach((v,i)=>elbowStep=Math.max(elbowStep,v.distanceTo(previousElbows[i])));
      previousElbows=points;
      const p=new T.Vector3();
      for(const probe of armProbes){
        const hand=probe.name.startsWith('hand_');
        for(const {mesh,j} of probe.vertices){
          mesh.getVertexPosition(j,p).applyMatrix4(mesh.matrixWorld);
          if(hand)handLow=Math.min(handLow,p.y);
          else armLow=Math.min(armLow,p.y);
        }
      }
    }
    function travel(){
      if(!actor.visible)throw Error('missing entry actor');
      const points=tips.map(t=>t.getWorldPosition(new T.Vector3()));
      const step=prior?Math.max(...points.map((v,i)=>v.distanceTo(prior[i]))):0;
      prior=points;
      return step;
    }
    for(const pose of approach){
      clock+=1000/30;
      show(pose);
      camera.position.fromArray(pose.parts[0]).add(new T.Vector3(0,1,3));
      camera.lookAt(new T.Vector3().fromArray(pose.parts[0]));
      district.draw(camera,270);
      peak=Math.max(peak,travel());
      inspectArms();
    }
    for(const [i,pose] of poses.entries()) {
      clock+=1000/30;
      const feet=show(pose);
      if(!watch.draw(camera,district.recoveryActors(),feet,heading,clock)) throw Error('missing focus');
      district.contactShadows(city && look===0n);
      district.draw(camera,270);
      if(approach.length && i<2){
        inspectArms();
        if(!i)entry.push({peak,boundary:travel()});
        else Object.assign(entry.at(-1),{release:travel(),elbowStep,handLow,armLow});
      }
      measure(pose);
      const checkpoint=i===0 || i===Math.floor(poses.length/2) || i===poses.length-1;
      if((record || (city && checkpoint)) && look===0n) {
        stage.visible=true;
        scene.background=background;
        ambient.visible=!city;
        if(city){
          const links=watch.occluders();
          illuminate?.(links);
          const shadows=scene.getObjectByName('district-walker-contact-shadows');
          if(checkpoint){
            let cast=0;
            if(illuminate){
              illuminate(null);
              renderer.render(scene,camera);
              gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
              illuminate(links);
              renderer.render(scene,camera);
              const lit=new Uint8Array(pixels.length);
              gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,lit);
              for(let j=0;j<pixels.length;j+=4)if(lit[j]+3<pixels[j])cast++;
            }
            shadows.visible=false;
            renderer.render(scene,camera);
            gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
            const calls=renderer.info.render.calls;
            shadows.visible=true;
            renderer.render(scene,camera);
            const after=new Uint8Array(pixels.length);
            gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,after);
            let darker=0,brighter=0;
            for(let j=0;j<pixels.length;j+=4){
              if(after[j]<pixels[j])darker++;
              if(after[j]>pixels[j]+1)brighter++;
            }
            contacts.push({i,cast,darker,brighter,count:shadows.count,extra:renderer.info.render.calls-calls});
          }
        }
        if(!city)scene.getObjectByName('district-passer/2').traverse(o=>{if(o.isMesh) o.castShadow=true;});
        if(i===0) renderer.render(scene,camera);
        renderer.render(scene,camera);
        if(record)images.push(renderer.domElement.toDataURL().split(',')[1]);
        district.contactShadows(false);
        ambient.visible=true;
        scene.background=null;
        scene.fog=null;
        stage.visible=false;
      }
      if(!checkpoint)continue;
      renderer.render(scene,camera);
      gl.readPixels(0,0,480,270,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let count=0,min=270,max=-1;
      for(let j=0;j<pixels.length;j+=4) if(pixels[j]||pixels[j+1]||pixels[j+2]) {
        count++;
        const y=Math.floor(j/1920);
        min=Math.min(min,y);max=Math.max(max,y);
      }
      frames.push({i,count,height:max-min+1});
    }
    publish(2n,{look,tick:++tick,pose:{translation:{x:1,y:0,z:1}}});
    if(watch.draw(camera,district.recoveryActors(),{},0,clock)) throw Error('focus retained after resumption');
    district.draw(camera,270);
    const pelvis=scene.getObjectByName('district-passer/2').getObjectByName('pelvis').getWorldPosition(new T.Vector3());
    if(pelvis.distanceTo(new T.Vector3(1,1,1))>.5) throw Error('ordinary pose did not resume');
    skin.push(probes.map(({name,vertices,low,lowTick,lowBone,peakTravelMm,peakTravelTick,palmPairs,intervals,travel,speed})=>({
      name,vertices:vertices.length,minMm:low*1000,lowTick,lowBone,peakTravelMm,peakTravelTick,palmPairs,intervals,travelMm:travel*1000,peakCentroidMps:speed
    })));
    results.push(frames);
    publish(2n);
  }
  stop.abort();
  renderer.dispose();
  return {backend,results,images,skin,contacts,entry};
}

export async function withReplayBrowser(manifest,run) {
  const pin=basename(manifest,'.json');
  assert.match(pin,/^[a-f0-9]{64}$/);
  const server=spawn('python3',[fileURLToPath(new URL('../../serve-visit.py',import.meta.url)),
    '--port','0','--content-dir',dirname(dirname(manifest))],{stdio:['ignore','pipe','inherit']});
  const exit=once(server,'exit');
  try {
    const [line]=await once(server.stdout,'data',{signal:AbortSignal.timeout(15000)});
    const site=line.toString().match(/http:\/\/127\.0\.0\.1:\d+\//)[0];
    return await withRouteTab(site,tab=>run(tab,pin));
  } finally {
    server.kill();
    await exit;
  }
}

export async function withRouteTab(site,run){
  const profile=await mkdtemp(join(tmpdir(),'osage-recovery-'));
  const chrome=spawn(process.env.CHROMIUM??'chromium',[
    '--headless=new','--disable-background-networking','--disable-component-update',
    '--disable-extensions','--disable-sync','--mute-audio','--disable-audio-output','--no-first-run','--disable-dev-shm-usage',
    '--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader',
    '--user-data-dir='+profile,'--remote-debugging-port=0','about:blank'
  ],{stdio:'ignore'});
  const exit=once(chrome,'exit');
  try {
    let port;
    for(let i=0;i<150 && !port;i++){
      try{port=(await readFile(join(profile,'DevToolsActivePort'),'utf8')).split('\n')[0];}
      catch{await pause(100);}
    }
    assert(port);
    const tab=await openTab('http://127.0.0.1:'+port,()=>{});
    try {
      await tab.call('Page.navigate',{url:site+'route/content.js'});
      await tab.waitFor("location.protocol==='http:' && document.readyState==='complete'");
      return await run(tab);
    } finally {await tab.close();}
  } finally {
    chrome.kill();
    await exit;
    await rm(profile,{recursive:true,force:true,maxRetries:5});
  }
}

export async function checkBrowser(manifest,poses,face,heading) {
  await withReplayBrowser(manifest,async(tab,pin)=>{
    const packet=({mode,phase,parts,tick})=>({mode,phase,parts,tick:String(tick)});
    const encode=p=>({...packet(p),held:p.held && packet(p.held)});
    const start=poses.findIndex(p=>p.mode>=3);
    const checkEntry=process.env.OSAGE_CHECK_MOVING_ENTRY==='1' || process.env.OSAGE_CHECK_ALTERNATING==='1';
    const approach=checkEntry?poses.slice(start-10,start).map(encode):[];
    const frames=poses.filter(p=>p.mode>=3).map(encode);
    const output=process.env.OSAGE_RECOVERY_FRAMES;
    const preset=process.env.OSAGE_RECOVERY_CITY;
    const city=preset==='1'?'day':preset;
    assert(!city || ['day','sun','sunset'].includes(city));
    const args=[pin,frames,face,heading,Boolean(output),city??null,approach].map(x=>JSON.stringify(x)).join(',');
    const {images,...result}=await tab.evaluate('('+render.toString()+')('+args+','+limbVertices.toString()+')');
    if(output) {
      assert.equal(images.length,frames.length);
      await mkdir(output,{recursive:true});
      for(const [i,image] of images.entries())
        await writeFile(join(output,String(i).padStart(3,'0')+'.png'),Buffer.from(image,'base64'));
    }
    console.log(JSON.stringify(result));
    if(checkEntry){
      console.log('entry-browser',JSON.stringify(result.entry));
      assert.equal(result.entry.length,3);
      for(const {peak,boundary,release,elbowStep,handLow,armLow} of result.entry){
        assert(peak<.002 && boundary<.001);
        assert(release<(process.env.OSAGE_CHECK_ALTERNATING==='1' ? .015 : .030));
        assert(elbowStep<.015 && handLow>=-.005 && armLow>=-.005);
        assert(Number.isFinite(handLow) && Number.isFinite(armLow));
      }
    }
    if(city){
      assert.equal(result.contacts.length,3);
      for(const {count,darker,extra,cast,brighter} of result.contacts){
        if(city!=='day')assert(cast>20);
        assert.equal(brighter,0);
        assert(count>0 && count<=15 && darker>0);
        assert.equal(extra,1);
      }
    }
    for(const row of result.skin) for(const limb of row) {
      assert(limb.vertices>0);
      assert(Number.isFinite(limb.minMm) && Number.isFinite(limb.travelMm));
      assert(Number.isFinite(limb.peakCentroidMps) && limb.peakCentroidMps>0);
      if(process.env.OSAGE_CHECK_ALTERNATING==='1' && limb.name.startsWith('hand_')){
        assert(limb.palmPairs>=2 && limb.intervals>=2);
        assert(limb.minMm>=-5 && limb.travelMm<5 && limb.peakCentroidMps<5);
      }
      if(process.env.OSAGE_CHECK_ALTERNATING==='1' && limb.name.startsWith('lowerarm_')){
        assert(limb.minMm>=-10 && limb.peakCentroidMps<5);
      }
      if(process.env.OSAGE_CHECK_MOVING_ENTRY==='1') {
        assert(limb.minMm>=-7);
        if(limb.name.startsWith('foot_')) assert(limb.intervals>=15 && limb.travelMm<55);
        else assert(limb.peakCentroidMps<5.5);
      }
    }
    for(const row of result.results) {
      assert(row.every(frame=>frame.count>300));
      assert(row.at(-1).height>row[0].height);
    }
  });
}
