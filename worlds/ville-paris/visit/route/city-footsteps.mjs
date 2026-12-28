// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {nearbyFootsteps} from './passer-scope.js';
import {soundCues} from './sound-cues.js';
import {FootstepCadence,stepTime,strideAmount} from './prediction.js';

// Only use a bend if the entire accepted prefix fits the observed motion.
// Validate it before spending any stride distance. Never extrapolate poses.
function confirmedBend(before,after,inputs,count) {
  if(count<2 || count>6 || !inputs || inputs.length<count) return;
  const free=after.unimpededSteps;
  if(free!==undefined && (!Number.isInteger(free) || free<count || free>6)) return;
  const first=inputs[0];
  let changed=false;
  for(let i=1;i<count;i++) {
    const {forward,right,heading}=inputs[i];
    if(forward!==first.forward || right!==first.right || heading!==first.heading) changed=true;
  }
  if(!changed) return;
  // Without a regional suffix require a common 135° cone. A short
  // interior leg can turn away from the overall chord.
  let origin,low=0,high=0;
  const points=[];
  let {x,z}=before;
  for(let i=0;i<count;i++) {
    const {forward,right,heading}=inputs[i];
    const angle=Math.fround(heading),sin=Math.sin(angle),cos=Math.cos(angle);
    const scale=strideAmount(inputs[i]);
    const dx=(-forward*sin+right*cos)*scale,dz=(-forward*cos-right*sin)*scale;
    if(!forward && !right) return;
    const bearing=Math.atan2(dz,dx);
    origin??=bearing;
    const delta=T.MathUtils.euclideanModulo(bearing-origin+Math.PI,2*Math.PI)-Math.PI;
    low=Math.min(low,delta);
    high=Math.max(high,delta);
    if(!Number.isFinite(delta) || (free===undefined && high-low>3*Math.PI/4+1e-7)) return;
    x=Math.fround(x+dx);
    z=Math.fround(z+dz);
    points.push({x,y:before.y+(after.y-before.y)*(i+1)/count,z});
  }
  if(Math.hypot(x-after.x,z-after.z)>.0001) return;
  points[count-1]=after;
  return points;
}

// Only confirmed motion within this client's input window earns distance.
export class CityStride {
  cadence=new FootstepCadence();
  reset() {this.cadence.reset();}
  advance(before,after,offered,material,inputs) {
    if(!before || !after || after.applied<=before.applied) return;
    const steps=Number(after.applied-before.applied);
    const distance=Math.hypot(after.x-before.x,after.z-before.z);
    const seconds=steps*stepTime;
    if(after.applied>offered || steps>24 || !Number.isFinite(distance) ||
        distance>4*seconds+.001 || distance>=.75) {
      this.cadence.metres=0;
      return;
    }
    const bend=confirmedBend(before,after,inputs,steps);
    if(!bend) return this.segment(before,after,distance,seconds,material);
    // Even six running substeps cannot span two 0.75 m thresholds.
    let strike;
    for(const point of bend) {
      const length=Math.hypot(point.x-before.x,point.z-before.z);
      const hit=this.segment(before,point,length,stepTime,material);
      if(hit) strike=hit;
      before=point;
    }
    return strike;
  }
  segment(before,after,distance,seconds,material) {
    const id=this.cadence.advance(before,{...after,grounded:true},true);
    if(!id) return;
    const strike={id,speed:Math.min(4,distance/seconds)};
    if(material) {
      // The acknowledged endpoint can already be on the next surface.
      const t=1-this.cadence.metres/distance;
      strike.material=material({
        x:before.x+t*(after.x-before.x),
        y:before.y+t*(after.y-before.y),
        z:before.z+t*(after.z-before.z)
      });
    }
    return strike;
  }
}

export function groundVoice(contact,digest) {
  if(!digest || contact.scene_sha256!==digest) throw Error('Appuis incompatibles.');
  const ray=new T.Raycaster(new T.Vector3(),new T.Vector3(0,-1,0),0,.96);
  const surface=new T.MeshBasicMaterial({side:T.DoubleSide});
  const meshes=contact.shapes.map(({positions,indices,footstepMaterial='asphalt'})=>{
    if(!['asphalt','paving'].includes(footstepMaterial) || positions.length%3 || indices.length%3 ||
       !positions.every(Number.isFinite) || !indices.every(i=>Number.isSafeInteger(i) && i>=0 && i<positions.length/3))
      throw Error('Surface sonore incompatible.');
    const geometry=new T.BufferGeometry();
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
    geometry.setIndex(indices);
    const mesh=new T.Mesh(geometry,surface);
    mesh.userData.voice=footstepMaterial;
    return mesh;
  });
  return ({x,y,z})=>{
    ray.ray.origin.set(x,y+.87,z);
    return ray.intersectObjects(meshes,false)[0]?.object.userData.voice ?? 'asphalt';
  };
}

export async function cityPaths(content,visit) {
  let through;
  if(content.has('doorAcoustics')) {
    const [{courtyardPath},recipe,door]=await Promise.all([
      import('./courtyard-audio.js'),content.json('doorAcoustics'),content.json('door')]);
    through=courtyardPath(recipe,door,content).forSource;
  }
  const inverse=new T.Quaternion(),offset=new T.Vector3();
  return (point,eye,yaw,state)=>{
    const graph=visit.passages;
    const routed=graph?.route(point,eye);
    if(!graph && through) {
      const room=through(point,eye,yaw,0,state);
      if(room) return room;
    }
    inverse.setFromAxisAngle(T.Object3D.DEFAULT_UP,-yaw);
    if(routed) offset.fromArray(routed.relative);
    else offset.set(point[0]-eye[0],point[1]-eye[1],point[2]-eye[2]);
    return {relative:offset.applyQuaternion(inverse).toArray(),energy:routed?.energy??[1,1,1]};
  };
}

// One moving voice, with the same distance floor as SpeakerPath.
export function convoyVoices(rows,path,current,now){
  const ranked=[];
  let best=0,lead;
  for(const [slot,row] of rows.entries()){
    if(!row)continue;
    const {id,motor,pose}=row,p=pose?.translation;
    if(!motor || motor.id!==id || !p || ![p.x,p.y,p.z].every(Number.isFinite) ||
       !(now>=motor.received && now-motor.received<100))continue;
    const route=path([p.x,p.y,p.z]);
    const [x,y,z]=route.relative,r2=x*x+y*y+z*z;
    const score=route.energy[1]/Math.max(1,r2);
    if(!(score>0 && score<=1 && r2<=686*686))continue;
    if(slot===0)lead=score;
    best=Math.max(score,best);
    const lane=current.indexOf(id);
    ranked.push({slot,motor,route,score,lane,priority:lane<0?score:2*score});
  }
  ranked.sort((a,b)=>b.priority-a.priority || b.lane-a.lane || a.slot-b.slot);
  const winners=ranked.slice(0,current.length),lanes=new Array(current.length).fill(undefined);
  for(const item of winners)if(item.lane>=0)lanes[item.lane]=item;
  for(const item of winners)if(item.lane<0)lanes[lanes.indexOf(undefined)]=item;
  // Only a displaced, still eligible identity may drain in-flight samples.
  for(const [lane,item] of lanes.entries()){
    if(item && item.lane<0 && ranked.some(row=>row.lane===lane))item.retire=current[lane];
  }
  return {lanes,best,lead};
}

export function cityFootsteps(content,signal,canvas,measure,visit,traffic=false) {
  const button=document.querySelector('#local-sound'),cue=document.querySelector('#local-stride');
  const stride=new CityStride();
  const nearby=nearbyFootsteps(),eye=new T.Vector3();
  const control=document.querySelector('#nearby-cues'),label=document.querySelector('#nearby-label');
  const captions=soundCues(label,control,signal);
  document.querySelector('#nearby-control').hidden=false;
  let factory,voice,remote,material,enabled=false,timer,attacks=0;
  let route,state,queued=false;
  const cars=[undefined,undefined];
  const rows=new Array(8);
  const inactive=traffic?'Activer les pas et la circulation':'Activer les pas';
  button.textContent=inactive;
  function mixCar(){
    queued=false;
    if(!enabled || !remote || !listening || document.hidden || signal.aborted)return;
    const {lanes,best,lead}=convoyVoices(rows,path,cars,performance.now());
    for(const [lane,item] of lanes.entries()){
      if(item && remote.car(item.motor,item.route,lane,item.retire))cars[lane]=item.motor.id;
      else if(cars[lane]!==undefined){
        remote.car(undefined,undefined,lane);
        cars[lane]=undefined;
      }
    }
    if(measure)canvas.dataset.motor=JSON.stringify({best,lead,
      lanes:lanes.map((item,i)=>item && cars[i]!==undefined?
        {slot:item.slot,score:item.score,relative:item.route.relative}:null)});
  }
  function schedule(){
    if(!traffic || queued || !enabled || !remote || !listening)return;
    queued=true;
    queueMicrotask(mixCar);
  }
  function motor(slot,row){
    rows[slot]=row;
    schedule();
  }
  let listening=false,yaw=0,sequence=0,accepted=0;
  function path(point) {
    return route(point,eye.toArray(),yaw,state);
  }
  function door(next) {
    state=next;
    if(listening && enabled) remote?.updateGroundSteps(path);
    schedule();
  }
  function listen(pose,heading) {
    if(!pose || document.hidden || signal.aborted) return;
    listening=true;
    yaw=heading;
    eye.set(pose.x,pose.y+1.65,pose.z);
    if(enabled) remote?.updateGroundSteps(path);
    schedule();
  }
  function emit(hit) {
    if(!hit || !listening || document.hidden || signal.aborted) return;
    const p=hit.pose.translation;
    if(Math.hypot(p.x-eye.x,p.y-eye.y,p.z-eye.z)>12) return;
    const source=[p.x,p.y+.08,p.z];
    captions.show(false,source,eye,yaw);
    if(!enabled || !remote) return;
    const initial=path(source);
    if(remote.groundStep(++sequence,hit.speed,source,initial,hit.sequence,hit.material??material(p)) && measure)
      canvas.dataset.nearbyPath=JSON.stringify(initial.relative);
  }
  function walker(id,row) {
    if(!listening || document.hidden || signal.aborted) return;
    emit(nearby.update(id,row,eye));
  }
  function reset() {
    listening=false;
    cars.fill(undefined);
    rows.fill(undefined);
    nearby.clear();
    captions.clear();
    remote?.resetRemote();
    stride.reset();
    clearTimeout(timer);
    cue.textContent='';
    voice?.reset();
  }
  function closeRemote() {
    cars.fill(undefined);
    const distant=remote;
    remote=undefined;
    void distant?.dispose()?.catch(()=>{});
  }
  function mute(error) {
    enabled=false;
    closeRemote();
    const previous=voice;
    voice=undefined;
    void previous?.dispose()?.catch(()=>{});
    button.setAttribute('aria-pressed','false');
    button.textContent=error?'Son indisponible':inactive;
    if(error) button.title=error.message;
  }
  signal.addEventListener('abort',()=>{reset();mute();},{once:true});
  button.hidden=cue.hidden=false;
  import('/sound/footsteps.js').then(module=>{
    if(signal.aborted) return;
    factory=module;
    button.disabled=false;
  }).catch(mute);
  button.addEventListener('click',async()=>{
    if(enabled) return mute();
    button.disabled=true;
    try {
      const current=factory.createFootstepAudio({
        onError:error=>{if(voice===current) mute(error);},
        onStrike:event=>{
          if(measure && voice===current && enabled) Object.assign(canvas.dataset,
            {attacks:String(++attacks),voice:event.material,attackId:String(event.id)});
        }
      });
      voice=current;
      const other=factory.createRemoteFootstepAudio({banks:traffic?'convoy':'nearby',
        onError:error=>{if(remote===other) {closeRemote();button.title='Pas distants indisponibles. '+error.message;}},
        onStrike:event=>{
          if(measure && remote===other && enabled && event.type==='ground-result')
            canvas.dataset.nearbyAccepted=String(++accepted);
        }
      });
      remote=other;
      const [ready,remoteReady,paths,lookup]=await Promise.all([
        current.activate(),other.activate().catch(()=>false),route || cityPaths(content,visit),material ||
        content.json('contact').then(data=>groundVoice(data,content.sha256('visual')))]);
      if(signal.aborted || current!==voice) return;
      if(!ready) return mute();
      if(!remoteReady) closeRemote();
      route=paths;
      material=lookup;
      enabled=true;
      button.title=remote?'':'Pas distants indisponibles.';
      schedule();
      button.textContent=traffic?'Couper les pas et la circulation':'Couper les pas';
      button.setAttribute('aria-pressed','true');
    } catch(error) {if(!signal.aborted) mute(error);}
    finally {button.disabled=false;}
  },{signal});
  return {reset,listen,door,walker,emit,motor,advance(before,after,offered,inputs){
    const step=stride.advance(before,after,offered,enabled?material:undefined,inputs);
    if(!step) return;
    cue.textContent=step.speed>2.5?'Course':'Pas';
    clearTimeout(timer);
    timer=setTimeout(()=>{cue.textContent='';},280);
    if(measure) canvas.dataset.strides=String(Number(canvas.dataset.strides??0)+1);
    if(enabled) voice.strike(step.id,step.speed,step.material);
  }};
}
