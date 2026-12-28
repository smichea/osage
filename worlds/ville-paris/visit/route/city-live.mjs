// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {cityFootsteps} from './city-footsteps.mjs';
import {courtyardAdmission,nearDoorThreshold} from './door-motion.js';
import {CitySteps} from './city-steps.mjs';
import {joinVisit,openContent} from './shared.js';

// Follow the most recent accepted feet. Never extrapolate across an authority change.
export function liveCamera({atlas,scene,sky,sunlight,measure,passySun,passyRoute,shade,casters,exposure,courtSky,sunSlope,setPassage,invalidateMirror,setWalkers,setTraffic,canvas,play,status,time,signal,draw,fail}) {
  const gateway=new URL(new URLSearchParams(location.search).get('world'));
  if (!['ws:','wss:'].includes(gateway.protocol) || gateway.username || gateway.password)
    throw Error('Adresse de passerelle invalide.');
  let panel,sound,align,visit,project,heading,start,actor,pose,frame,timer,lost=false;
  // The WebGL loss event can run after queued draws and walk updates.
  const gl=canvas.getContext('webgl2');
  const suspended=()=>lost || gl.isContextLost();
  const join=document.querySelector('#city-join'),field=document.querySelector('#city-credential');
  const retry=document.querySelector('#city-rejoin');
  const cue=document.querySelector('#city-door'),action=document.querySelector('#city-door-action');
  const label=document.querySelector('#city-door-state');
  document.querySelector('#city-gateway').textContent=gateway.href;
  join.hidden=!setPassage || !(gateway.protocol==='wss:' || ['localhost','127.0.0.1','[::1]'].includes(gateway.hostname));
  retry.onclick=()=>location.reload();
  const upstream=new T.Vector3(0,1,0);
  let windX=0,windZ=0;
  let recipeDoor,doorView,makeGuide,guide,court,paving,wetness=0;
  const destination=new URLSearchParams(location.search).get('guide');
  const guided=destination==='courtyard';
  const passy=document.querySelector('#city-passy');
  let makePassy,atBridge;
  function startPassy() {
    if(lost || signal.aborted || passy.hidden || !atBridge?.(pose)) return;
    guide=makePassy();
    passy.hidden=true;
    face.hidden=false;
    orient();
    canvas.focus();
  }
  passy.addEventListener('click',startPassy,{signal});
  const face=document.querySelector('#city-face'),home=document.querySelector('#city-home');
  function returnToBridge() {
    if(lost || signal.aborted || !guide?.startReturn(pose)) return;
    home.hidden=true;
    face.hidden=false;
    orient();
    canvas.focus();
  }
  home.addEventListener('click',returnToBridge,{signal});
  function orient() {
    if(!guide || guide.finished() || lost || !pose || signal.aborted) return;
    heading=guide.bearing(pose);
    sound.listen(pose,heading);
    refresh();
  }
  face.addEventListener('click',()=>{orient();canvas.focus();},{signal});
  function showGuide() {
    if(!guide || !pose || lost || signal.aborted) return;
    const closed=!cue.hidden && doorView?.state?.open===false;
    const canOpen=!action.disabled && !doorView?.receipt && doorView?.actionOpen===false;
    time.textContent=guide(pose,heading,closed ? (canOpen?'Ouvrez la porte (E)':'Porte fermée') : undefined);
  }
  function showDoor() {
    const view=doorView,state=view?.state;
    const near=state && recipeDoor && state.id===recipeDoor.door_id &&
      nearDoorThreshold(recipeDoor.portal.corners_m,pose);
    cue.hidden=lost || signal.aborted || !near;
    action.hidden=cue.hidden || !view?.writable;
    action.disabled=action.hidden || !view?.enabled || view.sceneBehind || (view.pending && !view.receipt);
    if(cue.hidden) return;
    const text=state.open?'Porte ouverte':'Porte fermée';
    const feedback=view.sceneBehind?'Mise à jour en cours':view.message;
    const message=[text,feedback].filter(Boolean).join(' · ');
    if(label.textContent!==message) label.textContent=message;
    label.dataset.revision=String(state.revision);
    label.dataset.receipt=String(view.confirmation?.revision??'');
    const caption=view.receipt?'Vérifier la dernière action (E)':view.pending?'Confirmation en attente…':
      view.actionOpen?'Fermer la porte (E)':'Ouvrir la porte (E)';
    if(action.textContent!==caption) action.textContent=caption;
  }
  function operate() {
    if(!action.disabled && !cue.hidden && !signal.aborted) visit.submit();
  }
  action.addEventListener('click',operate,{signal});
  signal.addEventListener('abort',()=>{field.value='';showDoor();},{once:true});
  const steps=new CitySteps((first,inputs)=>visit.sendWalk(actor,first,inputs));
  function controls() {
    play.disabled=lost || !pose || steps.busy;
    if(pose) canvas.dataset.offered=String(steps.head);
  }
  function stopKeys() {
    clearInterval(timer);
    timer=undefined;
    steps.clear();
    if(visit) controls();
  }
  function pump() {
    if(lost || !pose || signal.aborted || document.hidden) return stopKeys();
    try {
      if(steps.advance(performance.now(),heading)) controls();
    } catch(error) {fail(error);}
  }
  play.textContent='Rejoindre';
  status.textContent='Paris · '+gateway.host;
  play.disabled=false;
  canvas.dataset.state='join';
  canvas.setAttribute('aria-label','Visite en direct. Flèches gauche et droite pour tourner, haut pour retrouver la direction du pont.');
  canvas.title='ZQSD / WASD · Maj pour courir · ← → Tourner · ↑ Direction initiale';
  canvas.setAttribute('aria-description',canvas.title);
  function refresh() {
    if (lost || signal.aborted || frame!==undefined || !pose) return;
    frame=requestAnimationFrame(()=>{
      frame=undefined;
      if (signal.aborted || !pose || suspended()) return;
      try {
        const {x,y,z,applied}=pose;
        const {xz,feet}=project(pose);
        const b=project({x:x-Math.sin(heading),y,z:z-Math.cos(heading)}).xz;
        align?.(pose,xz,feet,b);
        draw({xz,feet,a:xz,b},Number(applied%3600n)/60);
        if(suspended()) return;
        Object.assign(canvas.dataset,{actor:String(actor),applied:String(applied),local:JSON.stringify([x,y,z]),
          municipal:JSON.stringify([xz[0],feet,xz[1]])});
        if(guide) showGuide();
        else time.textContent='En direct · ZQSD / WASD · Maj pour courir';
        controls();
      } catch(error) {fail(error);}
    });
  }
  async function connect() {
    play.disabled=true;
    status.textContent='Connexion à '+gateway.host+'…';
    const credential=join.hidden?undefined:field.value.trim() || undefined;
    field.value='';
    join.hidden=true;
    visit=joinVisit(gateway.href,'websocket',credential,update=>{
      if(update.credentialRejected || update.reloadRequired) {
        retry.hidden=false;
        return fail(Error(update.message));
      }
      doorView=update;
      showDoor();
      showGuide();
      sound?.door(update.state);
      panel?.(update.state);
    });
    const {base,digest}=await visit.descriptor;
    signal.throwIfAborted();
    const content=await openContent(base,digest,signal);
    const binding=await atlas.bindWalker(content);
    if(passyRoute && content.has('walkAlbedo'))paving=content;
    project=binding.project;
    const [a,b]=binding.route;
    start=heading=Math.atan2(a.xz[0]-b.xz[0],a.xz[1]-b.xz[1]);
    signal.throwIfAborted();
    if (!visit.supportsWalk || !Number.isFinite(start)) throw Error('Marche indisponible.');
    const rainMotion=matchMedia('(prefers-reduced-motion: reduce)');
    if(passyRoute || sky?.userData.daylight)visit.onWetness(value=>{
      wetness=value;
      if(atlas.group.children.some(m=>m.visible && (m.userData.finish?.film || m.userData.finish?.paving)))refresh();
    },()=>{
      if(!rainMotion.matches && atlas.group.children.some(m=>m.visible && m.userData.finish?.fronts))refresh();
    },sky?.userData.daylight?refresh:undefined);
    const traffic=!!passyRoute && new URLSearchParams(location.search).get('traffic')==='passy';
    sound=cityFootsteps(content,signal,canvas,measure,visit,traffic);
    const hear=(id,row)=>{if(!visit.regionalFootsteps) sound.walker(id,row);};
    visit.onRoadFootstep((_id,hit)=>sound.emit(hit));
    const group=new T.Group(),eye=new T.PerspectiveCamera(),anchor=new T.Vector3();
    scene.add(group);
    signal.addEventListener('abort',()=>scene.remove(group),{once:true});
    align=({x,y,z},xz,feet,b)=>{
      const dx=xz[0]-b[0],dz=xz[1]-b[1],scale=Math.hypot(dx,dz);
      group.rotation.y=Math.atan2(dx,dz)-heading;
      group.scale.set(scale,1,scale);
      group.position.set(xz[0],feet,xz[1]).sub(anchor.set(x,y,z).multiply(group.scale).applyQuaternion(group.quaternion));
      eye.position.set(x,y+1.65,z);
      eye.rotation.set(0,heading,0);
    };
    let walkOpen=false;
    if(traffic){
      const [spec,{cityTraffic}]=await Promise.all([content.json('roadVehicle'),import('./road-view.js')]);
      signal.throwIfAborted();
      const drawTraffic=cityTraffic({spec,visit,group,atlas,sky,passySun,signal,refresh,onMotor:sound.motor});
      setTraffic(()=>{walkOpen=drawTraffic()===true;});
    }
    let contacts,guides,path;
    if(passyRoute || guided && setPassage && content.has('courtyard') && content.has('doorAcoustics')) {
      [guides,path,court]=await Promise.all([
        import('./courtyard-guide.js'),content.json('route'),content.json('courtyard')]);
      signal.throwIfAborted();
      if(passyRoute) {
        if(passyRoute!==content.sha256('route')) throw Error('Trajet de Passy incompatible.');
        makePassy=()=>guides.passyGuide(path,court,traffic?()=>walkOpen:undefined);
        const [x,z]=path.route[0].xz;
        atBridge=p=>!!p && Math.hypot(p.x-x,p.z-z)<.9;
        if(destination==='passy') makeGuide=makePassy;
      }
    }
    if(content.has('doorAcoustics')) {
      const [{installDoor},spec,recipe]=await Promise.all([
        import('../door-mesh.js'),content.json('door'),content.json('doorAcoustics')]);
      signal.throwIfAborted();
      if(recipe.door_id!==spec.id || recipe.door_sha256!==content.sha256('door'))
        throw Error('Porte incompatible avec le passage.');
      recipeDoor=recipe;
      if(guided && setPassage && court) makeGuide=()=>guides.courtyardGuide(path,court,{requireAdmission:true,finishInCourt:true,doorway:recipe.panel_corners_m.closed});
      let light;
      if(setPassage && recipe.exit) {
        const {passageLight,playerContacts}=await import('./city-passage-light.mjs');
        signal.throwIfAborted();
        if(new URLSearchParams(location.search).get('walkers')==='1') contacts=playerContacts();
        light=passageLight(recipe,project,signal,measure,courtSky,sunSlope,contacts);
        setPassage(light);
        group.addEventListener('childadded',({child})=>light.walker(child));
      }
      const leaf=installDoor(group,spec,{decorate:false}),frame=leaf.parent;
      if(exposure) {
        frame.traverse(exposure.install);
        group.addEventListener('childadded',({child})=>child.traverse(exposure.install));
      }
      frame.visible=false;
      panel=state=>{
        const visible=state?.id===spec.id;
        const angle=visible && state.open ? T.MathUtils.degToRad(spec.angle_deg) : 0;
        if(frame.visible===visible && leaf.rotation.y===angle) return;
        light?.door(!visible || state.open);
        frame.visible=visible;
        leaf.rotation.y=angle;
        invalidateMirror();
        refresh();
      };
      signal.addEventListener('abort',()=>frame.traverse(node=>{
        if(node.isMesh) {node.geometry.dispose();node.material.dispose();}
      }),{once:true});
    }
    if(new URLSearchParams(location.search).get('walkers')==='1') {
      const {installDistrictWalkers}=await import('./district-walkers.js');
      signal.throwIfAborted();
      if(shade) group.addEventListener('childadded',({child})=>{
        child.traverse(node=>{if(node.isSkinnedMesh) node.receiveShadow=true;});
      });
      const walkers=installDistrictWalkers(visit,content,group,signal,
        message=>{canvas.dataset.walkerError=message;},false,true,undefined,(id,row)=>{hear(id,row);refresh();});
      let draws,error;
      const previous=new WeakMap();
      const record=measure?(_name,slot,position)=>{
        const exact=project(position);
        const world=anchor.copy(position).applyMatrix4(group.matrixWorld);
        error=Math.max(error,Math.hypot(world.x-exact.xz[0],world.y-exact.feet,world.z-exact.xz[1]));
        canvas.dataset.walkerErrorM=String(error);
        canvas.dataset.walkerDraws=String(++draws);
        const leg=slot.instance.body.getObjectByName('calf_l')?.quaternion;
        if(!leg) return;
        const before=previous.get(slot);
        if(before && before.angleTo(leg)>.001) canvas.dataset.walkerMotion='1';
        previous.set(slot,leg.clone());
      }:undefined;
      const worldSun=casters && sunlight.clone().normalize();
      setWalkers(camera=>{
        eye.projectionMatrix.copy(camera.projectionMatrix);
        if(measure) {
          draws=error=0;
          canvas.dataset.walkerDraws='0';
        }
        walkers.draw(eye,canvas.height,record);
        contacts?.update(walkers,eye);
        if(casters) {
          group.updateWorldMatrix(true,false);
          casters.update(walkers.municipalSun(eye,casters.data,camera,worldSun));
        }
      });
    } else visit.onDistrictWalker(hear);
    play.textContent='Avancer';
    play.title='Maj + clic pour courir';
    visit.onWalk((id,next)=>{
      if(signal.aborted) return;
      const changed=!next || steps.grant!==visit.walkGrant;
      if(changed) {stopKeys();sound.reset();}
      const offered=changed?undefined:steps.head;
      // accept replaces the pending array when retiring an acknowledged prefix.
      const inputs=steps.pending;
      if(!steps.accept(next ? visit.walkGrant : undefined,next?.applied)) return;
      const active=!suspended();
      if(!changed && active && !document.hidden) sound.advance(pose,next,offered,inputs);
      if(makeGuide || makePassy) {
        if(changed || actor!==id) {
          guide=next?makeGuide?.():undefined;
        } else if(guide?.admit && !guide.finished()) {
          const threshold=recipeDoor.panel_corners_m.closed;
          const open=doorView?.state?.id===recipeDoor.door_id && doorView.state.open;
          if(courtyardAdmission(court,threshold,id,next,open,{actor,feet:pose})) guide.admit();
          // A retreat cancels guidance to the far end even if replication was lost.
          else if(courtyardAdmission(court,threshold,id,pose,true,{actor,feet:next})) guide.withdraw();
        }
        if(guide && !guide.finished()) guide(next,heading);
        face.hidden=!guide || guide.finished();
        home.hidden=!guide?.canReturn(next);
        passy.hidden=!atBridge?.(next) || !!guide && !(guide.finished() && guide.returning());
        if(!next) time.textContent='';
      }
      actor=id;
      pose=next;
      showDoor();
      if(!pose) {
        play.disabled=true;
        status.textContent='En attente du piéton…';
        return;
      }
      if(active) sound.listen(pose,heading);
      if(measure) {
        if(pose.unimpededSteps===undefined) delete canvas.dataset.unimpededSteps;
        else canvas.dataset.unimpededSteps=String(pose.unimpededSteps);
      }
      canvas.dataset.received=String(pose.applied);
      canvas.dataset.receivedXZ=JSON.stringify([pose.x,pose.z]);
      controls();
      refresh();
    });
    visit.ready();
  }
  play.addEventListener('click',event=>{
    if(lost) return;
    if(!visit) return void connect().catch(fail);
    try {
      if(pose && steps.batch(heading,!!event.shiftKey)) controls();
    } catch(error) {fail(error);}
  },{signal});
  canvas.addEventListener('keydown',event=>{
    if(lost || !pose || event.altKey || event.ctrlKey || event.metaKey) return;
    if(event.key.toLowerCase()==='p' && !passy.hidden) {
      event.preventDefault();
      if(!event.repeat) startPassy();
      return;
    }
    if(event.key.toLowerCase()==='r' && !home.hidden) {
      event.preventDefault();
      if(!event.repeat) returnToBridge();
      return;
    }
    if(event.key.toLowerCase()==='c' && guide && !guide.finished()) {
      event.preventDefault();
      if(!event.repeat) orient();
      return;
    }
    if(event.key.toLowerCase()==='e' && !cue.hidden) {
      event.preventDefault();
      if(!event.repeat) operate();
      return;
    }
    if(!event.repeat && steps.key(event.key.toLowerCase(),true,performance.now())) {
      event.preventDefault();
      if(steps.last!==undefined) timer??=setInterval(pump,1000/60);
      controls();
      return;
    }
    if(event.key==='ArrowUp') heading=start;
    else if(event.key==='ArrowLeft') heading+=Math.PI/12;
    else if(event.key==='ArrowRight') heading-=Math.PI/12;
    else return;
    event.preventDefault();
    sound.listen(pose,heading);
    refresh();
  },{signal});
  canvas.addEventListener('keyup',event=>{
    if(!steps.key(event.key.toLowerCase(),false,performance.now())) return;
    if(steps.last===undefined) {clearInterval(timer);timer=undefined;}
    controls();
  },{signal});
  canvas.addEventListener('blur',stopKeys,{signal});
  window.addEventListener('blur',stopKeys,{signal});
  document.addEventListener('visibilitychange',()=>{if(document.hidden) {stopKeys();sound?.reset();exposure?.pause();} else if(!lost) sound?.listen(pose,heading);},{signal});
  signal.addEventListener('abort',()=>{stopKeys();cancelAnimationFrame(frame);visit?.stop();},{once:true});
  return {refresh,get weather(){return visit?.weather;},get upstream(){
    const frame=visit?.weather;
    if(frame && (frame.rainWindX!==windX || frame.rainWindZ!==windZ)){
      // Project one second of rain travel at the fixed route datum.
      windX=frame.rainWindX;
      windZ=frame.rainWindZ;
      const [x,z]=project({x:0,y:0,z:0}).xz;
      const [a,b]=project({x:windX,y:0,z:windZ}).xz;
      upstream.set(x-a,6.4,z-b).normalize();
    }
    return upstream;
  },get paving(){return paving;},get wetness(){return wetness;},suspend(){lost=true;showDoor();stopKeys();sound?.reset();},resume(){
    lost=false;
    showDoor();
    exposure?.pause();
    sound?.listen(pose,heading);
    if(!visit) {play.disabled=false;canvas.dataset.state='join';status.textContent='Paris · '+gateway.host;}
    refresh();
  }};
}
