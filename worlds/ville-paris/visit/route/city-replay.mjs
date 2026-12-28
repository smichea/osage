// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {cityDaylight} from './regional-weather.js';
import {verifiedBytes} from './content.js';
import {districtAt,traceReader} from './city-trace.mjs';
import {FrameStats} from './prediction.js';
import {loadCityAtlas} from './city-skyline.mjs';

const canvas = document.querySelector('canvas'), status = document.querySelector('#status');
const select = document.querySelector('select'), play = document.querySelector('button');
const seek = document.querySelector('input[type=range]'), time = document.querySelector('#time');
const lifetime = new AbortController(), {signal} = lifetime;
window.addEventListener('pagehide',() => lifetime.abort(),{once:true});
window.addEventListener('pageshow',event => { if (event.persisted) location.reload(); });
function fail(error) {
  if (signal.aborted) return;
  lifetime.abort();
  play.disabled = seek.disabled = select.disabled = true;
  status.textContent = 'Relecture interrompue · '+error.message;
  canvas.dataset.state = 'error';
}

// Both replay cameras are level. Keep whole latitude rows at the original density.
function daylightDome(map,camera) {
  const columns=96,rows=48;
  const half=Math.ceil(camera.getEffectiveFOV()*rows/360);
  const first=rows/2-half;
  const geometry=new T.SphereGeometry(2000,columns,2*half,0,2*Math.PI,
    first*Math.PI/rows,2*half*Math.PI/rows);
  // SphereGeometry maps its local theta interval onto the entire photograph.
  const uv=geometry.attributes.uv;
  for(let i=0;i<uv.count;++i)
    uv.setY(i,1-(first+Math.floor(i/(columns+1)))/rows);
  const dome=new T.Mesh(geometry,
    new T.MeshBasicMaterial({map,side:T.BackSide,depthWrite:false,fog:false}));
  dome.onBeforeRender=(_renderer,_scene,eye)=>{
    // The only other eye is the clipped mirror below the river.
    geometry.setDrawRange(0,eye===camera?geometry.index.count:geometry.index.count/2);
  };
  return dome;
}

async function start() {
  const descriptor = await fetch('/city.json',{signal,redirect:'error'});
  if (!descriptor.ok) throw Error('Parcours indisponible');
  const {inventory,trace,directory,live=false,city_origin=location.origin} = await descriptor.json();
  const base = new URL('/city/',city_origin);
  if (base.origin!==city_origin || !['http:','https:'].includes(base.protocol))
    throw Error('Origine du décor invalide.');
  const bytes = key => verifiedBytes(base,key+'.json',key,undefined,signal);
  const [header,data] = await Promise.all([bytes(inventory),live?null:bytes(directory)]);
  const parse = bytes => JSON.parse(new TextDecoder().decode(bytes));
  const report = parse(header), walk = live?null:parse(data);
  const reader = live?null:traceReader(walk,trace,report,base,signal);
  const first = live?null:await reader.pose(walk.runs[0],0);
  for (const [i,run] of walk?.runs.entries() ?? []) {
    const label = run.route==='grid-walk' ? 'Marche' : run.route==='grid-run' ? 'Course' : run.route;
    select.add(new Option(label+' · '+(run.direction === 'forward' ? 'aller' : 'retour'),i));
  }
  async function read(layer,name,abort) {
    if (!layer) return new Uint8Array(header);
    const response = await fetch(new URL(layer+'/'+name,base),{redirect:'error',credentials:'omit',
      signal:abort ? AbortSignal.any([signal,abort]) : signal});
    if (!response.ok) throw Error('Page indisponible · '+layer);
    return new Uint8Array(await response.arrayBuffer());
  }
  const renderer = new T.WebGLRenderer({canvas,antialias:true});
  const scene = new T.Scene();
  scene.background = new T.Color(0xb9d7e8);
  const hemisphere=new T.HemisphereLight(0xfff8ea,0x82929a,1.9);
  scene.add(hemisphere);
  const sun = new T.DirectionalLight(0xffedcd,2.1);
  const sunlight=new T.Vector3(-5,8,3);
  sun.position.copy(sunlight);
  scene.add(sun);
  const options=new URLSearchParams(location.search);
  const residency=options.get('measure-residency')==='1';
  const measure=options.get('measure-frames')==='1';
  const shadows=options.get('bridge-shadow')==='1';
  const albedoOnly=options.get('bridge-finish')==='albedo';
  let bridge,shadowPasses=0;
  if (shadows) {
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFShadowMap;
    scene.add(sun.target);
    Object.assign(sun.shadow.camera,{left:-156,right:156,top:156,bottom:-156,near:1,far:520});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.mapSize.set(2048,2048);
    sun.shadow.autoUpdate=false;
    sun.shadow.bias=-.0005;
    sun.shadow.radius=1.4;
  }
  function updateBridge() {
    const mesh=atlas.group.children.find(m=>m.userData.crossing?.kind==='bridge');
    if (bridge===mesh) return;
    bridge=mesh;
    sun.castShadow=Boolean(mesh);
    if (!mesh) return;
    sun.target.position.copy(mesh.position);
    sun.position.copy(sunlight).setLength(260).add(mesh.position);
    mesh.castShadow=mesh.receiveShadow=true;
    mesh.onBeforeShadow=(_renderer,_mesh,_camera,_light,_geometry,_depth,group)=>{
      if (!group || group.start===0) ++shadowPasses;
    };
    sun.shadow.needsUpdate=true;
  }
  const material = new T.MeshLambertMaterial({flatShading:true,color:0xdecfba,side:T.DoubleSide});
  const crossingMaterial = new T.MeshLambertMaterial({flatShading:true,vertexColors:true,side:T.DoubleSide});
  const camera = new T.PerspectiveCamera(64,1,.1,2500);
  const left = camera.clone(), right = camera.clone(), rig = new T.ArrayCamera([camera,left,right]);
  const windowAt = ([x,z]) => [x-70,z-70,x+70,z+70];
  let atlas, frame, observer, sky, river, passySun, paving;
  signal.addEventListener('abort',() => {
    cancelAnimationFrame(frame);
    observer?.disconnect();
    atlas?.dispose();
    material.dispose();
    crossingMaterial.dispose();
    passySun?.dispose();
    paving?.shower.dispose();
    paving?.cover.dispose();
    river?.dispose();
    if (sky) {
      const cloud=sky.userData.daylight?.map.value;
      cloud?.image.close();
      cloud?.dispose();
      sky.material.map.image.close();
      sky.material.map.dispose();
      sky.material.dispose();
      sky.geometry.dispose();
    }
    sun.shadow.dispose();
    renderer.dispose();
  },{once:true});
  let lost=false,suspend,resume;
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    lost=true;
    passySun?.release();
    paving?.cover.release();
    suspend?.();
    play.disabled=seek.disabled=select.disabled=true;
    canvas.dataset.state='lost';
    status.textContent='Affichage interrompu. En attente du retour de WebGL…';
  },{signal});
  canvas.addEventListener('webglcontextrestored',()=>{
    if (!lost) return;
    lost=false;
    river?.invalidate();
    if (bridge) sun.shadow.needsUpdate=true;
    resume?.();
  },{signal});
  async function panorama(item,width,limit){
    if(!Number.isSafeInteger(item.bytes) || item.bytes<=0 || item.bytes>limit ||
        item.path!=='objects/'+item.sha256+'.bin') throw Error('Panorama incompatible.');
    const data=await verifiedBytes(base,item.path,item.sha256,item.bytes,signal);
    const image=await createImageBitmap(new Blob([data],{type:'image/jpeg'}),
      {imageOrientation:'flipY',colorSpaceConversion:'none'});
    if (signal.aborted || image.width!==width || image.height!==width/2) {
      image.close();
      signal.throwIfAborted();
      throw Error('Dimensions du panorama incompatibles.');
    }
    const map=new T.Texture(image);
    map.colorSpace=T.SRGBColorSpace;
    map.wrapS=T.RepeatWrapping;
    map.needsUpdate=true;
    return map;
  }
  if(report.daylight) {
    const {image:item,sun:direction,overcast}=report.daylight;
    if (!Array.isArray(direction) || direction.length!==3 || !direction.every(Number.isFinite) ||
        Math.abs(Math.hypot(...direction)-1)>1e-6 || direction[1]<=0 || direction[1]>=1)
      throw Error('Panorama incompatible.');
    const map=await panorama(item,2048,524288);
    sky=daylightDome(map,camera);
    sky.rotation.y=Math.atan2(direction[2],direction[0])-Math.atan2(sunlight.z,sunlight.x);
    const referenceSlope=Math.hypot(sunlight.x,sunlight.z)/sunlight.y;
    sunlight.fromArray(direction).applyQuaternion(sky.quaternion);
    if(shadows) {
      const slope=Math.hypot(sunlight.x,sunlight.z)/sunlight.y;
      sun.shadow.bias=-Math.min(.0007,.0005*slope/referenceSlope);
    }
    sun.position.copy(sunlight);
    sky.renderOrder=1;
    scene.add(sky);
    canvas.dataset.skyBytes=item.bytes;
    if(live && overcast){
      cityDaylight(sky,await panorama(overcast.image,1024,131072),hemisphere,sun);
      canvas.dataset.overcastBytes=overcast.image.bytes;
    }
    const mode=options.get('river');
    if(mode==='sky' || mode==='mirror') {
      const {cityWater}=await import('./city-water.mjs');
      const Reflector=mode==='mirror' ? (await import('/three/examples/jsm/objects/Reflector.js')).Reflector : undefined;
      signal.throwIfAborted();
      river=cityWater(crossingMaterial,sky,Reflector);
    }
  }
  if(options.get('facades')==='bays') {
    const {finishWalls}=await import('./city-finish.mjs');
    signal.throwIfAborted();
    finishWalls(material);
  }
  const walkerShade=live && options.get('walkers')==='1' && options.get('walker-shadows');
  const joints=walkerShade==='project' && ((shadows && report.asphalt) || report.passy_walk) &&
    await import('./sun-capsules.mjs');
  signal.throwIfAborted();
  const casters=joints?joints.streetJoints(renderer):null;
  if(casters)signal.addEventListener('abort',casters.dispose,{once:true});
  const surfaces=report.asphalt && live && report.passy_walk && await import('./city-finish.mjs');
  signal.throwIfAborted();
  const anisotropy=renderer.capabilities.getMaxAnisotropy();
  const acquire=surfaces ? surfaces.roadColour(anisotropy) : undefined;
  const asphaltReader=(abort,count)=>async role=>{
    const item=report.asphalt[role];
    if(!item || !Number.isSafeInteger(item.bytes) || item.bytes<=0 || item.bytes>2097152 ||
        item.path!=='objects/'+item.sha256+'.bin')throw Error('Matériau de chaussée incompatible.');
    const data=await verifiedBytes(base,item.path,item.sha256,item.bytes,abort);
    count(data.byteLength);
    return data;
  };
  const bridgeFinish=report.asphalt && (async (mesh,abort,count)=>{
    const {finishBridge}=surfaces || await import('./city-finish.mjs');
    abort.throwIfAborted();
    const finish=await finishBridge(mesh,asphaltReader(abort,count),abort,anisotropy,{albedoOnly,acquire});
    if(casters && shadows) {
      const road=mesh.material[1];
      road.userData.casters=casters;
      road.customProgramCacheKey=()=> 'paris-deck-capsules-2';
      road.onBeforeCompile=shader=>joints.projectCapsules(shader,casters,true);
    }
    return finish;
  });
  signal.throwIfAborted();
  let passyFinish,controller;
  if(Number.isFinite(report.passy_walk?.height)){
    const {cityPassyFinish,cityPassySun,cityPaving,cityShower}=await import('./passy-weather.js');
    if(live)passySun=cityPassySun(renderer,sunlight);
    passyFinish=async(mesh,height,object,abort,count)=>{
      let colour,concrete,finish;
      try{
        if(acquire && object==='visual/Passy-avenue')colour=await acquire(asphaltReader(abort,count),abort);
        const content=controller?.paving;
        if(content){
          if(!paving){
            const {roadColour}=surfaces || await import('./city-finish.mjs');
            paving=cityPaving(roadColour(anisotropy,createImageBitmap,'walkAlbedo'),renderer);
            paving.shower=cityShower(scene,paving.cover);
          }
          concrete=await paving.acquire(async role=>{
            const data=await content.file(role,{signal:abort});
            count(data.byteLength);
            return data;
          },abort);
        }
        abort.throwIfAborted();
        finish=cityPassyFinish(mesh,height,object,live?(sky??scene.background):undefined,colour?.shared.texture);
        if(concrete){
          paving.install(mesh.material,concrete.shared.texture);
          finish.paving=paving;
        }
        if(passySun){
          passySun.install(mesh.material,casters);
          if(casters)finish.casters=casters;
          finish.sun=passySun;
        }
        if(!colour && !concrete)return finish;
        return {...finish,shared:colour?.shared,concrete:concrete?.shared,
          dispose(){finish.dispose();colour?.release();concrete?.release();}};
      }catch(error){
        finish?.dispose();
        colour?.release();
        concrete?.release();
        throw error;
      }
    };
  }
  signal.throwIfAborted();
  atlas = await loadCityAtlas({inventory,read,material,crossingMaterial,bridgeFinish,passyFinish,
    windowXZ:live?[1e5,1e5,1e5,1e5]:windowAt(first.xz),cacheBytes:8192});
  if (signal.aborted) return atlas.dispose();
  scene.add(atlas.group);
  const stats = new FrameStats();
  let yaw=0;
  const reduced=matchMedia("(prefers-reduced-motion: reduce)");
  let run, playing = false, previous, tick = 0, revision = 0, pendingFrames = 0;
  let paints=0,drawWalkers,drawTraffic,passage,exposure;
  function paint(district) {
    if (sky) sky.position.copy(camera.position);
    if(sky?.userData.daylight?.bind(controller?.weather?.cloud))river?.invalidate();
    passage?.bind(atlas.group);
    if(drawWalkers) drawWalkers(camera);
    if(drawTraffic) drawTraffic(camera);
    if(passyFinish && controller){
      const pages=atlas.group.children;
      if(passySun?.bind(pages))river?.invalidate();
      if(paving?.cover.cast(pages,controller.upstream))river?.invalidate();
      paving?.shower.bind(camera,controller.weather,reduced.matches,
        pages.find(m=>m.visible && m.userData.finish?.fronts)?.userData.finish.fronts);
      if(paving && paving.wet.value!==controller.wetness){
        paving.wet.value=controller.wetness;
        river?.invalidate();
      }
      const film=pages.find(m=>m.visible && m.userData.finish?.film)?.userData.finish.film;
      if(film && film.bind(controller.wetness,pages))river?.invalidate();
    }
    if(drawWalkers || drawTraffic) river?.invalidate();
    river?.bind(atlas.group,atlas.renderRevision());
    if (shadows) updateBridge();
    if(exposure && passage) {
      atlas.group.traverseVisible(exposure.install);
      if(exposure.paint(passage.meter(camera.position),reduced.matches)) controller.refresh();
    }
    renderer.render(scene,camera);
    canvas.dataset.paints=++paints;
    canvas.dataset.mirrorPasses=river?.passes ?? 0;
    canvas.dataset.shadowPasses=shadowPasses;
    const snapshot = atlas.snapshot(), timing = stats.summary(performance.now());
    if (snapshot.pending) ++pendingFrames;
    if (residency && !live && !snapshot.pending) {
      canvas.dataset.residency=JSON.stringify({
        visible:atlas.visibleDigests().sort(),block:reader.stats().digest,
        cached:atlas.cacheStats().retained,...renderer.info.memory,
      });
    }
    canvas.dataset.district = district || "";
    status.textContent = (district ? 'Paris '+district+' · ' : '')+snapshot.pages+' pages · '+
      snapshot.reads+' lectures'+(timing ? ' · '+timing.fps.toFixed(1)+' i/s' : '');
    Object.assign(canvas.dataset,{state:snapshot.pending ? 'loading' : 'ready',pages:snapshot.pages,
      traceBytes:live?0:data.byteLength+reader.stats().bytes,traceBuffer:live?0:reader.stats().resident+reader.stats().staged,
      reads:snapshot.reads,readBytes:atlas.cacheStats().readBytes,buffers:snapshot.buffers,
      calls:renderer.info.render.calls,triangles:renderer.info.render.triangles,pendingFrames,
      p95:timing?.p95 ?? '',samples:timing?.samples ?? 0});
  }
  function draw() {
    if (lost) return;
    canvas.dataset.state = 'loading';
    drawPose(++revision,Math.floor(tick)).catch(fail);
  }
  async function drawPose(current,i) {
    if (measure) canvas.dispatchEvent(new CustomEvent('pose-demand',{detail:{tick:i,at:performance.now()}}));
    const pose = await reader.pose(run,i);
    if (!pose || current !== revision || signal.aborted) return;
    if (measure) canvas.dataset.poseReady=performance.now();
    if (playing) reader.ahead(run,i);
    seek.value = i;
    time.textContent = (i/60).toFixed(1)+' / '+(run.ticks/60).toFixed(1)+' s';
    renderPose(current,pose,i*walk.step_s,districtAt(run,i));
  }
  function renderPose(current,pose,seconds,district) {
    const {xz:[x,z],a,b,feet} = pose;
    const y = feet+1.65;
    camera.position.set(x,y,z);
    camera.lookAt(x+b[0]-a[0],y,z+b[1]-a[1]);
    camera.rotateY(yaw);
    if (river) river.time.value=reduced.matches?0:seconds;
    left.copy(camera).rotateY(Math.PI/3);
    right.copy(camera).rotateY(-Math.PI/3);
    const update = atlas.update(windowAt(pose.xz),rig);
    const pending = atlas.snapshot().pending;
    paint(district);
    update.then(ok => {
      if (ok && pending && !signal.aborted && current === revision) paint(district);
    }).catch(fail);
  }
  function pause() {
    reader.cancelAhead();
    playing = false;
    previous = undefined;
    cancelAnimationFrame(frame);
    play.textContent = 'Lire';
  }
  function advance(now) {
    if (!playing || signal.aborted) return;
    if (previous !== undefined) tick = Math.min(run.ticks,tick+(now-previous)/1000/walk.step_s);
    previous = now;
    stats.add(now);
    draw();
    if (tick >= run.ticks) pause();
    else frame = requestAnimationFrame(advance);
  }
  function choose() {
    pause();
    stats.reset();
    run = walk.runs[select.selectedIndex];
    seek.max = run.ticks;
    tick = 0;
    draw();
  }
  if (live) {
    const {liveCamera}=await import('./city-live.mjs');
    signal.throwIfAborted();
    select.hidden=seek.hidden=true;
    document.title='Paris · Visite en direct';
    if(report.courtyard && options.get('exposure')==='passage') {
      const {passageCamera}=await import('./city-exposure.mjs');
      signal.throwIfAborted();
      exposure=passageCamera(renderer,canvas,measure);
      if(sky) exposure.install(sky);
    }
    controller=liveCamera({atlas,scene,sky,sunlight,measure,passySun,passyRoute:report.passy_walk?.route,casters,exposure,shade:shadows && (!!casters || walkerShade==='receive'),
      courtSky:report.courtyard?.sky && {...report.courtyard.sky,building:report.courtyard.building},sunSlope:Math.hypot(sunlight.x,sunlight.z)/sunlight.y,
      setPassage:report.courtyard ? value=>{passage=value;} : undefined,
      setTraffic:fn=>{drawTraffic=fn;},invalidateMirror:()=>river?.invalidate(),setWalkers:fn=>{drawWalkers=fn;},canvas,play,status,time,signal,fail,
      draw:(pose,seconds)=>renderPose(++revision,pose,seconds,0)});
    suspend=()=>{++revision;controller.suspend();};
    resume=()=>{resize();controller.resume();};
    if(lost) {suspend();play.disabled=true;}
    reduced.addEventListener('change',controller.refresh,{signal});
    resize();
    observer=new ResizeObserver(()=>{resize();controller.refresh();});
    observer.observe(canvas);
    return;
  }
  reduced.addEventListener('change',draw,{signal});
  canvas.addEventListener('keydown',event=>{
    if(lost || event.altKey || event.ctrlKey || event.metaKey) return;
    if(!['ArrowLeft','ArrowUp','ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    yaw=event.key==='ArrowLeft'?Math.PI/2:event.key==='ArrowRight'?-Math.PI/2:0;
    draw();
  },{signal});
  select.addEventListener('change',choose,{signal});
  play.addEventListener('click',() => {
    if (playing) return pause();
    if (tick >= run.ticks) tick = 0;
    playing = true;
    stats.reset();
    play.textContent = 'Pause';
    frame = requestAnimationFrame(advance);
  },{signal});
  seek.addEventListener('input',() => { reader.cancelAhead(); tick = seek.valueAsNumber; previous = undefined; draw(); },{signal});
  document.addEventListener('visibilitychange',() => { if (document.hidden) pause(); },{signal});
  function resize() {
    if (lost) return;
    const w = Math.max(1,canvas.clientWidth), h = Math.max(1,canvas.clientHeight);
    renderer.setSize(w,h,false);
    camera.aspect = w/h;
    camera.updateProjectionMatrix();
    if (run) draw();
  }
  suspend=()=>{
    ++revision;
    if (playing) {
      reader.cancelPending();
      tick=seek.valueAsNumber;
    }
    pause();
    stats.reset();
  };
  resume=()=>{
    resize();
    play.disabled=seek.disabled=select.disabled=false;
  };
  resize();
  choose();
  observer = new ResizeObserver(resize);
  observer.observe(canvas);
  play.disabled = seek.disabled = select.disabled = lost;
}
start().catch(fail);
