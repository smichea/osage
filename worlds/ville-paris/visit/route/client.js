// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {visitConditions} from './conditions.js';
import {FootstepCadence,WalkPrediction} from './prediction.js';
import {installTagView} from './tag-view.js';
import {installDoor} from '../door-mesh.js';
import {createWalker, pointOnRoute, speed, stepTime} from './walker.js';

const canvas=document.querySelector('#walk');
const status=document.querySelector('#status');
const query=new URLSearchParams(location.search);
const walkSend=query.get('walk-send');
const walkOptions={
  confirmedIdle:query.get('confirmed-idle')==='1',
  twoPackets:walkSend==='two-packets',
  pacedSuffix:walkSend==='paced-suffix',
  pacedFullPrefix:walkSend==='paced-full-prefix',
  admittedPrefix:walkSend==='admitted-prefix',
};
const audit=query.has('audit');
let visitSession, thread;
const keys=new Set();
const pressed=['KeyW','KeyZ','KeyS','KeyA','KeyQ','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];

async function readJson(name, signal) {
  const r=await fetch('/route/data/'+name,{signal});
  if (!r.ok) throw Error('Ressource indisponible : '+name);
  return r.json();
}

async function start() {
  const loading = new AbortController();
  const {signal} = loading;
  // History can restore this same document after pagehide has stopped its
  // session, walk timer and audio contexts. Start a fresh visit on restoration.
  window.addEventListener('pageshow',event=>{
    if (event.persisted && signal.aborted) location.reload();
  });
  window.addEventListener('pagehide',()=>{
    loading.abort();
    visitSession?.stop();
  },{once:true});
  let content, doorSpec, doorLeaf, doorState, doorPanel, doorAvailable, prediction, courtyardAudio;
  let graphicsLost=false, actionEnabled=false, sceneStatus='', cameraActor;
  let previous=performance.now(), accumulator=0;
  const button=document.querySelector('#door-action');
  const soundButton=document.querySelector('#footstep-audio');
  const cadence=new FootstepCadence();
  let createAudio, audio;
  let soundEnabled=false, soundGeneration=0;
  const audible=()=>soundEnabled && !document.hidden && !graphicsLost && !signal.aborted;
  function resetSteps() {
    cadence.reset();
    audio?.reset();
    ++soundGeneration;
    thread?.footsteps(soundGeneration,audible() ? g=>audio.workerPort(g) : undefined);
  }
  function stepSound(before,after,moving) {
    if(!audible()) return;
    const id=cadence.advance(before,after,moving);
    if(id) audio.strike(id,cadence.speed,cadence.material);
  }
  function setSound(enabled) {
    soundEnabled=enabled;
    soundButton.setAttribute('aria-pressed',String(enabled));
    resetSteps();
  }
  function soundFailed(error) {
    if(signal.aborted) return;
    setSound(false);
    showSceneStatus('Son des pas indisponible. '+error.message);
  }
  soundButton.addEventListener('click',async()=>{
    soundButton.disabled=true;
    try {
      if (soundEnabled) {
        setSound(false);
        const old=audio;
        audio=undefined;
        await old.dispose();
      } else {
        if (!audio) {
          const voice=createAudio({onError:error=>{if (voice===audio) soundFailed(error);}});
          audio=voice;
        }
        if (await audio.activate() && !signal.aborted) setSound(true);
      }
    } catch (error) {
      soundFailed(error);
    } finally {
      soundButton.disabled=signal.aborted;
    }
  },{signal});
  signal.addEventListener('abort',()=>{soundButton.disabled=true;audio?.dispose();},{once:true});
  function showSceneStatus(message) {
    sceneStatus=message;
    if (!graphicsLost) status.textContent=message;
  }
  if (query.has('world') && query.has('manifest')) throw Error('Choisissez une visite partagée ou un manifeste de relecture.');
  if (query.has('world')) {
    const gateway = new URL(query.get('world'));
    if (!['ws:', 'wss:', 'https:'].includes(gateway.protocol) || gateway.username || gateway.password) {
      throw Error('Adresse de passerelle invalide.');
    }
    const transport = query.get('transport') || 'auto';
    if (!['auto','webtransport','websocket'].includes(transport)) throw Error('Transport inconnu.');
    const form = document.querySelector('#join-visit');
    const details = document.querySelector('#door-status');
    document.querySelector('#world-address').textContent = gateway.href;
    status.textContent = 'Rejoignez le monde pour charger son quartier.';
    form.hidden = false;
    const token = await new Promise(resolve => form.addEventListener('submit', event => {
      event.preventDefault();
      const field = document.querySelector('#credential');
      resolve(field.value.trim());
      field.value = '';
      form.hidden = true;
    }, {once:true}));
    document.querySelector('#shared-door').hidden = false;
    const {openContent, joinVisit} = await import('./shared.js');
    if (query.get('walk-worker')==='1') {
      const {walkThread}=await import('./walk-thread.js');
      thread=walkThread(signal);
    }
    visitSession = joinVisit(gateway.href, transport, token, update => {
      if (update.doorAvailable!==undefined) {
        doorAvailable=update.doorAvailable;
        button.hidden=!doorAvailable;
        doorPanel?.announce(doorAvailable);
      }
      doorState = update.state;
      doorPanel?.observe(doorState);
      courtyardAudio?.update();
      if (doorLeaf) {
        doorLeaf.visible = Boolean(doorState);
        if (doorState) doorLeaf.rotation.y = THREE.MathUtils.degToRad(doorState.open ? doorSpec.angle_deg : 0);
      }
      if (update.reloadRequired) {
        loading.abort();
        keys.clear();
        status.textContent = update.message;
        canvas.style.visibility = 'hidden';
        document.querySelector('#reload-visit').hidden = false;
      }
      actionEnabled = update.enabled;
      button.disabled = graphicsLost || !actionEnabled;
      button.textContent = update.receipt ? 'Vérifier la dernière action' : update.actionOpen ? 'Fermer la porte' : 'Ouvrir la porte';
      const label = doorState ? (doorState.open ? 'Ouverte' : 'Fermée')+' · révision '+doorState.revision : '';
      const receipt = update.confirmation ? 'Reçu · révision '+update.confirmation.revision+
        (update.sceneBehind ? ' · en attente de la scène' : '') : '';
      details.textContent = [label, update.message, receipt, update.transport].filter(Boolean).join(' · ');
      details.dataset.revision = doorState?.revision.toString() ?? '';
      details.dataset.receiptRevision = update.confirmation?.revision.toString() ?? '';
      details.dataset.receiptOpen = update.confirmation?.open.toString() ?? '';
      details.dataset.pending = String(update.pending);
      details.dataset.sceneBehind = String(update.sceneBehind);
      details.dataset.object = doorState?.id ?? '';
      details.dataset.entity = update.entity?.toString() ?? '';
      details.dataset.open = doorState?.open.toString() ?? '';
      details.dataset.manifest = update.digest ?? '';
    },thread?.open,{compactDisplay:query.get('tag-display')==='suffix',projectedDisplay:query.get('tag-display')==='projected'});
    button.onclick = visitSession.submit;
    document.querySelector('#reload-visit').onclick = () => location.reload();
    const {base, digest} = await visitSession.descriptor;
    content = await openContent(base, digest, signal);
  } else if (query.has('manifest')) {
    const {openReplay} = await import('./content.js');
    content = await openReplay(new URL(query.get('manifest'),location.href), signal);
  }
  if (content?.has('descent')) {
    const link = document.querySelector('#descent-link');
    const parameters = new URLSearchParams({manifest:content.url.href});
    if (['webgpu', 'webgpu-direct'].includes(query.get('renderer'))) parameters.set('renderer', query.get('renderer'));
    if (query.has('pages')) parameters.set('pages', new URL(query.get('pages'), location.href).href);
    link.querySelector('a').href = '/descent.html?' + parameters;
    link.hidden = false;
  }
  const [path,mesh,door] = await Promise.all(content
    ? [content.json('route'),content.json('contact'),content.json('door')]
    : [readJson('route-path.json',signal),readJson('contact.json',signal)]);
  let guidance;
  const guidanceLabel = document.querySelector('#courtyard-guidance');
  if (content?.has('courtyard')) {
    const {courtyardGuide} = await import('./courtyard-guide.js');
    guidance = courtyardGuide(path, await content.json('courtyard'));
    guidanceLabel.hidden = false;
    document.querySelector('h1').textContent = 'De la cour de Grenelle à la rive de Passy';
    document.querySelector('#walk-instructions').textContent =
      'Avancez avec les flèches ou ZQSD. Glissez pour regarder. Suivez la direction indiquée jusqu’à la cour, puis traversez le pont et revenez à la borne.';
  }
  doorSpec = door;
  let kernel, doorShape;
  if (visitSession && (content.has('bollard') || content.has('doorAcoustics'))) {
    const {loadBollardKernel}=await import('./bollard-motion.js');
    kernel=await loadBollardKernel(signal);
  }
  if (visitSession && content.has('doorAcoustics')) {
    const recipe=await content.json('doorAcoustics');
    if ((doorAvailable && !kernel) || recipe.version!==1 || recipe.door_id!==door.id ||
        recipe.door_sha256!==content.sha256('door') || recipe.source_contact_sha256!==content.sha256('contact')) {
      throw Error('Recette de collision de la porte incompatible.');
    }
    doorShape={module:kernel,spec:door,available:doorAvailable};
  }
  thread?.scene(path,mesh,walkOptions,doorShape);
  const walker=await createWalker(path,mesh,doorShape);
  doorPanel=walker.doorPanel;
  doorPanel?.announce(Boolean(doorAvailable));
  doorPanel?.observe(doorState);
  signal.throwIfAborted();
  const renderer=new THREE.WebGLRenderer({canvas,antialias:!audit,powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio,1.5));
  const scene=new THREE.Scene();
  const conditions=visitConditions(scene,mesh,query.get('condition') ?? 'day',document.querySelector('#visit-condition'),signal);
  // The small collision response is enough to draw an interim walking surface.
  const preview=new THREE.Group();
  const previewMaterials=new Map();
  for (const shape of mesh.shapes) {
    const colour=({'collider/road':0x50565a,'collider/quay':0xd1c9b9,'collider/rail':0x747c79})[shape.name] ?? 0xa99b83;
    if (!previewMaterials.has(colour)) previewMaterials.set(colour,new THREE.MeshLambertMaterial({color:colour,side:THREE.DoubleSide}));
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(shape.positions,3));
    geo.setIndex(shape.indices);
    geo.computeVertexNormals();
    preview.add(new THREE.Mesh(geo,previewMaterials.get(colour)));
  }
  scene.add(preview);
  if (doorSpec) {
    if (doorSpec.id !== 'grenelle-door') throw Error('Objet de porte incompatible.');
    doorLeaf = installDoor(scene, doorSpec);
    doorLeaf.visible = !visitSession || Boolean(doorState);
    if (doorState?.open) doorLeaf.rotation.y = THREE.MathUtils.degToRad(doorSpec.angle_deg);
    visitSession?.ready();
  }
  if (visitSession && content?.has('bollard')) {
    const {installBollard} = await import('./bollard-view.js');
    const apply = await installBollard(content,walker,scene,signal,thread,kernel);
    const panel = document.querySelector('#bollard'), detach = document.querySelector('#detach-bollard');
    const label = document.querySelector('#bollard-status');
    detach.onclick = () => visitSession.detachBollard();
    visitSession.onBollard(row => {
      apply(row);
      panel.hidden = !row;
      detach.disabled = !row?.enabled;
      if (row) label.textContent = [row.state.detached ? 'Borne détachée' : 'Borne ancrée', 'révision '+row.state.revision, row.reason, kernel ? '' : 'Prédiction de compatibilité'].filter(Boolean).join(' · ');
    });
  }
  const drawTag=visitSession && installTagView(visitSession,scene,canvas,signal);
  const district=visitSession && content?.has('districtWalkers') &&
    (await import('./district-walkers.js')).installDistrictWalkers(visitSession,content,scene,signal,
      error=>showSceneStatus('Affichage des piétons interrompu. '+error),audit);
  const camera=new THREE.PerspectiveCamera(64,1,.1,900);
  camera.rotation.order='YXZ';
  const forward=path.bridge_direction_xz;
  let yaw=Math.atan2(-forward[0],-forward[1]), pitch=.03;
  let visual=false;
  let current=walker.move(0,0), distance=0;
  function move(dx,dz) {
    const next=walker.move(dx,dz);
    stepSound(current,next,dx || dz);
    distance+=Math.hypot(next.x-current.x,next.z-current.z);
    current=next;
  }
  const names={'collider/road':'Chaussée du pont','collider/quay':'Passage du quai','collider/rail':'Tablier du métro','collider/courtyard-floor':'Passage de la cour'};
  function draw() {
    if (graphicsLost || signal.aborted) return;
    camera.rotation.set(pitch,yaw,0,'YXZ');
    camera.position.set(current.x,current.y+1.65,current.z);
    courtyardAudio?.update();
    conditions.draw(camera);
    drawTag?.(camera);
    district && district.draw(camera,canvas.height);
    renderer.render(scene,camera);
    if (guidance) {
      const text=guidance(current,yaw);
      if (guidanceLabel.textContent!==text) guidanceLabel.textContent=text;
    }
    const metres=Math.round(distance);
    document.querySelector('#distance').value=metres+' m parcouru'+(metres>1?'s':'');
    document.querySelector('#surface').textContent=!audit && visitSession?.supportsWalk && !prediction
      ? 'En attente du piéton' : names[current.support] || (current.support ? 'Bâtiment' : 'En l’air');
  }
  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    renderer.setSize(w,h,false);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    draw();
  }
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    if (signal.aborted) return;
    graphicsLost=true;
    drawTag?.(null);
    keys.clear();
    button.disabled=true;
    status.textContent='Affichage interrompu. La promenade reprendra à la restauration de l’image.';
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    if (signal.aborted) return;
    graphicsLost=false;
    previous=performance.now();
    accumulator=0;
    resize();
    status.textContent=sceneStatus;
    button.disabled=!actionEnabled;
  });
  const observer=new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  document.querySelector('#start').disabled=false;
  document.querySelector('#start').onclick=()=>location.reload();
  showSceneStatus('Appuis prêts. Chargement du décor du quartier…');
  async function loadVisual() {
    let bytes;
    if (content) {
      bytes = await content.file('visual');
    } else {
      const response = await fetch('/route/data/route.glb',{signal});
      if (!response.ok) throw Error('Fichier GLB indisponible.');
      bytes = await response.arrayBuffer();
    }
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    const hex=Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
    if (hex!==path.scene_sha256) throw Error('Le décor a changé. Revenez au départ pour reprendre le trajet.');
    signal.throwIfAborted();
    return new GLTFLoader().parseAsync(bytes,'/route/data/');
  }
  const load=loadVisual().then(async gltf=>{
    const setting=query.get('building-batches');
    const batchMetres=setting==='48' ? 48 : (setting==='spatial' || setting==='64' ? 64 : 0);
    const batching=batchMetres && await import('./building-batches.js');
    signal.throwIfAborted();
    scene.remove(preview);
    preview.children.forEach(child=>child.geometry.dispose());
    previewMaterials.forEach(material=>material.dispose());
    scene.add(gltf.scene);
    conditions.visual(gltf.scene);
    if(batching)batching.batchBuildings(gltf,signal,batchMetres);
    visual=true;
    showSceneStatus('Façade et quartier chargés.');
    draw();
  }).catch(error=>{
    if (!signal.aborted) showSceneStatus('Chargement du décor interrompu. '+error.message);
    throw error;
  });
  // A superseded generation can abort while the audit client is still joining.
  load.catch(()=>{});
  if (audit) {
    const rows=[];
    let travelled=0;
    const end=path.route.at(-1).distance_m;
    function walkerPixels(players,actor) {
      if (!district) return 0;
      draw();
      const gl=renderer.getContext(), w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
      const read=()=>{const bytes=new Uint8Array(w*h*4); gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,bytes);return bytes;};
      const withWalkers=read();
      try {
        district.visible(false,players,actor);
        renderer.render(scene,camera);
        const empty=read();
        let pixels=0;
        for(let i=0;i<empty.length;i+=4) if(empty[i]!==withWalkers[i] || empty[i+1]!==withWalkers[i+1] ||
          empty[i+2]!==withWalkers[i+2]) pixels++;
        return pixels;
      } finally {district.visible(true,players,actor);renderer.render(scene,camera);}
    }
    window.routeAudit={
      district:()=>{draw();return district ? district.sample() : [];},
      players:()=>{draw();return district ? district.sample(true) : [];},
      districtPixels:()=>walkerPixels(false),
      playerPixels:id=>walkerPixels(true,id),
      loaded:()=>visual,
      ready:()=>load.then(()=>true),
      fixture:{digest:path.scene_sha256, end, handoff:path.handoff_m, stops:path.stops,
               rapier:walker.version, render:renderer.getContext().getParameter(renderer.getContext().VERSION)},
      advance(until) {
        while (travelled < Math.min(until,end)-1e-8) {
          const next=Math.min(travelled+speed*stepTime, end);
          const b=pointOnRoute(path,next);
          const dx=b[0]-current.x, dz=b[1]-current.z;
          // Track the next footfall with walking input and limited speed reserve on slopes.
          const scale=Math.min(1,(speed+.15)*stepTime/Math.max(1e-8,Math.hypot(dx,dz)));
          move(dx*scale,dz*scale);
          travelled=next;
          rows.push([current.x,current.y,current.z,current.support,current.clearance,current.grounded,visual,
                     travelled,Math.hypot(current.x-b[0],current.z-b[1]),b[2],dx*scale,dz*scale]);
        }
        draw();
        return {ticks:rows.length, travelled,visual, support:current.support};
      },
      trace:()=>rows,
    };
    return;
  }
  // Older visit hosts may lack the audio runtime. Enable the gesture handler only
  // when its module is ready, so creating/resuming AudioContext still starts at the click.
  import('/sound/footsteps.js').then(({createFootstepAudio})=>{
    if(signal.aborted) return;
    createAudio=createFootstepAudio;
    soundButton.disabled=Boolean(thread && !thread.supportsFootsteps);
    if(soundButton.disabled) soundButton.title='Mettez à jour le module de marche pour activer le son.';
  }).catch(()=>{soundButton.title='Son des pas indisponible sur cette visite.';});
  if (visitSession && content?.has('doorAcoustics')) {
    const audioButton=document.querySelector('#courtyard-audio');
    Promise.all([import('./courtyard-audio.js'),import('/sound/footsteps.js'),content.json('doorAcoustics')])
      .then(([{courtyardPath,installCourtyardAudio},{createRemoteFootstepAudio},recipe])=>{
        signal.throwIfAborted();
        if (!createRemoteFootstepAudio) throw Error('Module audio indisponible.');
        const pathToListener=courtyardPath(recipe,doorSpec,content);
        courtyardAudio=installCourtyardAudio(audioButton,createRemoteFootstepAudio,()=>{
          if (document.hidden || graphicsLost || !doorState ||
              (visitSession.supportsWalk && (cameraActor===undefined || cameraActor!==prediction?.entity))) return;
          return pathToListener(camera.position.toArray(),camera.rotation.y,camera.rotation.x,doorState);
        },error=>showSceneStatus('Son du passage indisponible. '+error.message),signal);
      }).catch(error=>{
        if (!signal.aborted) showSceneStatus('Son du passage indisponible. '+error.message);
      });
  }
  let walkTimer, simTime, remainder;
  const held=(...codes)=>codes.some(c=>keys.has(c)) ? 1 : 0;
  function stride() {
    return {forward:held('KeyW','KeyZ','ArrowUp')-held('KeyS','ArrowDown'),
            right:held('KeyD','ArrowRight')-held('KeyA','KeyQ','ArrowLeft'),heading:yaw};
  }
  function sendInput() {thread?.input(stride());}
  function refreshWorker() {
    courtyardAudio?.update();
    if (graphicsLost || document.hidden) keys.clear();
    resetSteps();
    if (!thread) return;
    sendInput();
    thread.enable(!graphicsLost && !document.hidden);
  }
  document.addEventListener('visibilitychange',refreshWorker,{signal});
  canvas.addEventListener('webglcontextlost',refreshWorker,{signal});
  canvas.addEventListener('webglcontextrestored',refreshWorker,{signal});
  refreshWorker();
  function tickWalk() {
    const now=performance.now();
    remainder+=Math.min(.1,(now-simTime)/1000);
    simTime=now;
    if (graphicsLost || document.hidden) {remainder=0;return;}
    if (remainder<stepTime) return;
    const input=stride(), before=prediction.position;
    while (remainder>=stepTime) {
      const from=prediction.position;
      prediction.step(input);
      stepSound(from,prediction.position,input.forward || input.right);
      remainder-=stepTime;
    }
    distance+=Math.hypot(prediction.position.x-before.x,prediction.position.z-before.z);
    prediction.send(visitSession);
  }
  signal.addEventListener('abort',()=>clearInterval(walkTimer),{once:true});
  visitSession?.onWalk((actor,pose) => {
    const changed=prediction?.entity!==actor;
    if (changed) {cameraActor=undefined;courtyardAudio?.reset();keys.clear();sendInput();}
    if (thread) {
      thread.grant(actor);
      if(actor===undefined) {prediction=undefined;keys.clear();sendInput();}
      else prediction={entity:actor,display:()=>thread.latest?.display ?? pose};
      if(changed) resetSteps();
      return;
    }
    if(changed) resetSteps();
    if (actor === undefined) {
      clearInterval(walkTimer);
      prediction = undefined;
      keys.clear();
    } else if (prediction?.entity !== actor) {
      prediction = new WalkPrediction(walker, actor, pose, walkOptions);
      current = prediction.position;
      clearInterval(walkTimer);
      simTime = performance.now();
      remainder = 0;
      walkTimer = setInterval(tickWalk, 1000*stepTime);
    } else prediction.reconcile(pose);
  });
  canvas.addEventListener('keydown',event=>{
    if (graphicsLost || (visitSession?.supportsWalk && !prediction) || !pressed.includes(event.code)) return;
    keys.add(event.code);sendInput();
    event.preventDefault();
  });
  window.addEventListener('keyup',event=>{keys.delete(event.code);sendInput();});
  canvas.addEventListener('blur',()=>{keys.clear();sendInput();});
  window.addEventListener('blur',()=>{keys.clear();sendInput();});
  canvas.addEventListener('pointerdown',event=>{canvas.focus();canvas.setPointerCapture(event.pointerId)});
  canvas.addEventListener('pointermove',event=>{
    if (!graphicsLost && canvas.hasPointerCapture(event.pointerId)) {
      yaw-=event.movementX*.004;sendInput();
      pitch=THREE.MathUtils.clamp(pitch-event.movementY*.004,-1.45,1.45);
    }
  });
  function frame(t) {
    if (signal.aborted) return;
    if (graphicsLost) {
      requestAnimationFrame(frame);
      return;
    }
    const elapsed=Math.max(0,(t-previous)/1000);
    previous=t;
    if (prediction) {
      current=prediction.display(elapsed);
      cameraActor=prediction.entity;
      if(thread?.latest) distance=thread.latest.travelled;
    } else if (!visitSession?.supportsWalk) {
      accumulator+=Math.min(.15,elapsed);
      while (accumulator>=stepTime) {
        const {forward:f,right:r}=stride();
        const amount=speed*stepTime/Math.max(1,Math.hypot(f,r));
        move((-f*Math.sin(yaw)+r*Math.cos(yaw))*amount,(-f*Math.cos(yaw)-r*Math.sin(yaw))*amount);
        if (current.y < -12) {location.reload();return;}
        accumulator-=stepTime;
      }
    }
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
start().catch(error => {
  if (error.name === 'AbortError') return;
  visitSession?.stop();
  status.textContent = error.message;
  window.routeLoadError = error.message;
  const restart = document.querySelector('#start');
  restart.disabled = false;
  restart.textContent = 'Réessayer';
  restart.onclick = () => location.reload();
});
