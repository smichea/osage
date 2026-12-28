// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {recoveryCamera} from './recovery-view.js';
import {detailView} from './detail-view.js';
import {finishRoad,visitConditions} from './conditions.js';
import {strideAmount,boundedWalkStart,wakeWalkStart,frameWalkDue,WalkDeadline,FootstepCadence,FrameStats,WalkPrediction} from './prediction.js';
import {installTagView} from './tag-view.js';
import {installDoor} from '../door-mesh.js';
import {courtyardAdmission,nearDoorThreshold,DoorFeedback} from './door-motion.js';
import {createWalker, walkCamera, walkNear, pointOnRoute, speed, stepTime} from './walker.js';
import {soundCues} from './sound-cues.js';
import {nearbyFootsteps} from './passer-scope.js';

const canvas=document.querySelector('#walk');
const status=document.querySelector('#status');
const query=new URLSearchParams(location.search);
const walkSend=query.get('walk-send');
const deferRepeats=!walkSend && query.get('walk-worker')!=='1' && query.get('walk-pressure')==='defer';
const walkOptions={
  initialRecovery:query.get('walk-recovery')==='observed',
  pace:query.get('walk-clock')==='paced',
  deferRepeats,
  sendOnPose:deferRepeats && query.get('walk-send-on-pose')==='1',
  retryBlocked:deferRepeats && query.get('walk-retry')==='250',
  resumeAt:deferRepeats && query.get('walk-resume')==='24' ? 24 : 0,
  confirmedIdle:query.get('confirmed-idle')==='1',
  reuseClosed:deferRepeats && query.get('walk-reuse-closed')==='1',
  singleNeutral:deferRepeats && query.get('single-neutral')==='1',
  twoPackets:walkSend==='two-packets',
  pacedSuffix:walkSend==='paced-suffix',
  pacedFullPrefix:walkSend==='paced-full-prefix',
  admittedPrefix:walkSend==='admitted-prefix',
};
const audit=query.has('audit');
const frameStatsEnabled=query.get('frame-stats')==='1';
let visitSession, thread;
const keys=new Set();
const pressed=['KeyW','KeyZ','KeyS','KeyA','KeyQ','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'];

async function readJson(name, signal) {
  const r=await fetch('/route/data/'+name,{signal});
  if (!r.ok) throw Error('Ressource indisponible : '+name);
  return r.json();
}

async function start() {
  const recoveryButton=document.querySelector('#watch-recovery');
  let recoveryAvailable=false;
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
  let renderOpening;
  let content, doorSpec, doorLeaf, doorState, doorPanel, doorAvailable, prediction, courtyardAudio, pathBetweenPlayers, admissionRecipe, doorAcousticsRecipe;
  let graphicsLost=false, actionEnabled=false, sceneStatus='', cameraActor,auditFrames=0;
  let previous=performance.now(), accumulator=0;
  const frameStats=frameStatsEnabled ? new FrameStats() : undefined;
  let frameStatsLabel, frameStatsUpdated=0;
  if(frameStats) {
    frameStatsLabel=document.createElement('output');
    frameStatsLabel.id='frame-stats';
    frameStatsLabel.setAttribute('aria-live','off');
    frameStatsLabel.textContent='Boucle de rendu (rAF) : mesure en cours…';
    document.querySelector('.game-viewport').append(frameStatsLabel);
    document.addEventListener('visibilitychange',()=>frameStats.reset(),{signal});
  }
  const button=document.querySelector('#door-action');
  const doorControls=document.querySelector('#shared-door');
  const joinPlayer=document.querySelector('#join-player');
  const cue=document.querySelector('#door-cue'), cueText=document.querySelector('#door-cue-text');
  let threshold, latestDoor, nearDoor=false;
  const feedback=new DoorFeedback();
  function showDoorCue() {
    const update=latestDoor;
    const show=Boolean(threshold && doorAvailable && !graphicsLost && !signal.aborted && (!guidance?.returning() || nearDoor));
    const near=show && nearDoor && Boolean(doorState);
    const control=near && (update?.observer ? joinPlayer : update?.writable ? button : undefined);
    for (const item of [button,joinPlayer]) {
      if (item===control && item.parentNode!==cue) cue.append(item);
      else if (item!==control && item.parentNode===cue) {
        doorControls.insertBefore(item,document.querySelector(item===button ? '#door-status' : '#reload-visit'));
      }
    }
    cue.hidden=!show;
    if (!show) return;
    cue.dataset.phase=doorState ? (near ? 'threshold' : 'approach') : 'waiting';
    cue.dataset.access=update?.observer ? 'observer' : update?.writable ? 'player' : 'waiting';
    cue.dataset.open=doorState?.open.toString() ?? '';
    let text;
    if (!doorState) text='En attente de l’état de la porte.';
    else if (!near) text='Rejoignez la porte de la cour.';
    else text=doorState.open ? 'La porte est ouverte. Vous pouvez traverser.' : 'La porte est fermée.';
    if (doorState && update.observer) {
      if (near && !doorState.open) {
        text+=guidance?.returning() ? (update.writable ? ' Ouvrez-la pour retourner au pont.' : ' Vous êtes dans la cour. Attendez qu’un joueur l’ouvre pour retourner au pont.') : ' Attendez qu’un joueur l’ouvre ou rejoignez la visite en joueur.';
      } else text+=' En observateur, vous pouvez suivre les actions des joueurs.';
    } else if (doorState && update.writable) {
      if (update.sceneBehind || (update.pending && !update.receipt)) text+=' Action en cours.';
      else if (update.receipt) text+=' Vérifiez la dernière action.';
      else if (near && !doorState.open) text+=guidance?.returning() ? ' Ouvrez-la pour retourner au pont.' : ' Ouvrez-la pour entrer dans la cour.';
      else if (!near) text+=' Vous pouvez aussi l’ouvrir dès maintenant.';
    }
    if (cueText.textContent!==text) cueText.textContent=text;
  }
  function updateDoorDistance(feet) {
    if (!threshold) return;
    const near=nearDoorThreshold(threshold,feet);
    if (near!==nearDoor) {nearDoor=near;showDoorCue();}
  }
  const soundButton=document.querySelector('#footstep-audio');
  const stepLabel=soundButton.textContent, stepHint=soundButton.title;
  const cadence=new FootstepCadence();
  let createAudio, createRemoteAudio, audio, remoteAudio, remoteSequence=0;
  const nearby=nearbyFootsteps();
  const cueControl=document.querySelector('#sound-cues');
  const soundCue=soundCues(document.querySelector('#sound-cue'),cueControl,signal);
  let audioCamera;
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
    nearby.reset();
    if(!enabled) remoteAudio?.resetRemote();
    soundButton.setAttribute('aria-pressed',String(enabled));
    resetSteps();
  }
  function soundFailed(error) {
    if(signal.aborted) return;
    setSound(false);
    const remote=remoteAudio; remoteAudio=undefined;
    void remote?.dispose();
    showSceneStatus('Son des pas indisponible. '+error.message);
  }
  soundButton.addEventListener('click',async()=>{
    soundButton.disabled=true;
    try {
      if (soundEnabled) {
        setSound(false);
        const old=audio;
        audio=undefined;
        const remote=remoteAudio; remoteAudio=undefined; nearby.reset();
        await Promise.all([old.dispose(),remote?.dispose()]);
      } else {
        if (!audio) {
          const voice=createAudio({onError:error=>{if (voice===audio) soundFailed(error);}});
          audio=voice;
        }
        if (await audio.activate() && !signal.aborted) {
          if(createRemoteAudio) {
            remoteAudio??=createRemoteAudio({banks:content?.has('roadVehicle')?'road':'nearby',onError:error=>{const failed=remoteAudio;remoteAudio=undefined;void failed?.dispose();nearby.reset();showSceneStatus('Pas distants indisponibles. '+error.message);}});
            try {await remoteAudio.activate();} catch(error) {const failed=remoteAudio;remoteAudio=undefined;await failed?.dispose();showSceneStatus('Pas distants indisponibles. '+error.message);}
          }
          nearby.reset();
          if(!signal.aborted) setSound(true);
        }
      }
    } catch (error) {
      soundFailed(error);
    } finally {
      soundButton.disabled=signal.aborted;
    }
  },{signal});
  signal.addEventListener('abort',()=>{soundButton.disabled=true;nearby.clear();audio?.dispose();const remote=remoteAudio;remoteAudio=undefined;remote?.dispose();},{once:true});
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
    const reloadButton=document.querySelector('#reload-visit');
    reloadButton.onclick = joinPlayer.onclick = () => location.reload();
    if (query.get('walk-worker')==='1') {
      const {walkThread}=await import('./walk-thread.js');
      thread=walkThread(signal);
    }
    visitSession = joinVisit(gateway.href, transport, token, update => {
      recoveryAvailable=Boolean(update.roadRecovery);
      if (update.roadImpacts!==undefined) {
        const cueLabel=document.querySelector('#sound-cues-label');
        const cueDescription=update.roadImpacts ? 'Indiquer les pas et chocs proches' : 'Indiquer les pas proches';
        if (cueLabel.textContent!==cueDescription) cueLabel.textContent=cueDescription;
        const label=update.roadImpacts ? 'Pas et chocs proches' : stepLabel;
        if (soundButton.textContent!==label) {
          soundButton.textContent=label;
          soundButton.title=update.roadImpacts ? 'Écouter les pas et les chocs à proximité.' : stepHint;
        }
      }
      if (update.doorAvailable!==undefined) {
        doorAvailable=update.doorAvailable;
        button.hidden=!doorAvailable;
        doorPanel?.announce(doorAvailable);
      }
      latestDoor=update;
      joinPlayer.hidden=!update.observer;
      doorState = update.state;
      doorPanel?.observe(doorState,latestDoor?.entity);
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
        reloadButton.hidden = false;
      }
      if (update.credentialRejected) {
        button.hidden=true;
        status.textContent=update.message;
        reloadButton.textContent='Saisir un autre justificatif';
        reloadButton.hidden=false;
      }
      actionEnabled = update.enabled;
      button.disabled = graphicsLost || !actionEnabled;
      const waiting=Boolean(update.writable && update.pending && !update.receipt);
      const action=update.receipt ? 'Vérifier la dernière action' : waiting ? 'Confirmation en attente…' :
        update.actionOpen ? 'Fermer la porte' : 'Ouvrir la porte';
      if(button.textContent!==action) {
        const text=document.createElement('span');
        text.textContent=action;
        text.setAttribute('elementtiming',waiting?'door-pending':update.receipt?'door-retry':
          update.actionOpen?'door-close':'door-open');
        button.replaceChildren(text);
      }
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
      showDoorCue();
    },thread?.open,{
      compactDisplay:query.get('tag-display')==='suffix',projectedDisplay:query.get('tag-display')==='projected',
      datagramReadAhead:!thread && query.get('walk-read')==='ahead',
      tracePrivateOpening:Boolean(globalThis.doorWireCapture),
      onPrivateOpening:!thread && ['observe','correct','frame'].includes(query.get('walk-opening')) ? row=>{
        renderOpening?.(row);
        const log=globalThis.doorPrivateOpenings??=[];
        if(log.length<4096)log.push(Object.fromEntries(Object.entries(row).map(([k,v])=>[k,typeof v==='bigint'?String(v):v])));
      }:undefined,
    });
    button.onclick = visitSession.submit;
    button.addEventListener('click',event=>{
      // Submission ran synchronously in onclick. Give its pending text
      // one paint opportunity without another stationary scene draw.
      if(event.isTrusted && nearDoor && latestDoor?.pending && !latestDoor.receipt && !keys.size)
        feedback.arm(doorState?.revision,yaw,pitch);
      // A pointer click on the threshold action is part of the walking flow.
      // Return focus to the canvas so the next real key press can continue the crossing.
      if (event.isTrusted && event.detail>0 && button.parentNode===cue) document.querySelector('#walk').focus({preventScroll:true});
    },{signal});
    try {
      const {base, digest} = await visitSession.descriptor;
      content = await openContent(base, digest, signal);
    } catch (error) {
      if (latestDoor?.credentialRejected) return;
      throw error;
    }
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
    admissionRecipe = await content.json('courtyard');
    if (content.has('doorAcoustics')) doorAcousticsRecipe=await content.json('doorAcoustics');
    threshold=doorAcousticsRecipe?.panel_corners_m.closed;
    guidance = courtyardGuide(path, admissionRecipe,{requireAdmission:Boolean(visitSession?.supportsWalk && threshold),doorway:threshold});
    guidanceLabel.hidden = false;
    document.querySelector('h1').textContent = 'Rejoindre la cour de Grenelle';
    document.querySelector('#walk-instructions').textContent =
      'Avancez avec les flèches ou ZQSD. Maintenez Maj pour courir. Glissez dans l’image pour regarder. Suivez la flèche jusqu’à la porte partagée. Ouvrez-la ou attendez qu’un joueur l’ouvre, puis entrez dans la cour.';
  }
  doorSpec = door;
  let kernel, doorShape, doorCorners;
  if (visitSession && (content.has('bollard') || content.has('doorAcoustics'))) {
    const {loadBollardKernel}=await import('./bollard-motion.js');
    kernel=await loadBollardKernel(signal);
  }
  if (visitSession && content.has('doorAcoustics')) {
    const recipe=doorAcousticsRecipe ?? await content.json('doorAcoustics');
    if ((doorAvailable && !kernel) || recipe.version!==1 || recipe.door_id!==door.id ||
        recipe.door_sha256!==content.sha256('door') || recipe.source_contact_sha256!==content.sha256('contact')) {
      throw Error('Recette de collision de la porte incompatible.');
    }
    doorCorners=recipe.panel_corners_m;
    threshold=doorCorners.closed;
    doorShape={module:kernel,spec:door,available:doorAvailable};
  }
  thread?.scene(path,mesh,walkOptions,doorShape);
  const kinematicReplay=!thread && walkOptions.reuseClosed && query.get('walk-replay')==='kinematic';
  const walker=await createWalker(path,mesh,doorShape,undefined,{kinematicReplay});
  let chordView,pacedView,openingView,extendOnPose,postNoticePath,restartReserve,approachReserve;
  let panelPrediction,panelFoot,panelRelease;
  if(!thread && doorShape && ['correct','frame'].includes(query.get('walk-opening'))) {
    const {WalkOpeningView,streetFootTest}=await import('./walk-drain-view.js');
    const camera=await createWalker(path,mesh,doorShape);
    const pathMode=query.get('walk-opening')==='frame' && query.get('walk-path');
    let pathWalker;
    if(pathMode==='direct'){
      const {directPathWalker}=await import('./walk-idle-sweep.js');
      pathWalker=directPathWalker(await createWalker(path,mesh,doorShape,undefined,{kinematicReplay:true}));
    }else if(['prefix','idle','ack','posted'].includes(pathMode)){
      pathWalker=await createWalker(path,mesh,doorShape);
    }
    openingView=new WalkOpeningView(camera,
      query.get('walk-opening')==='frame' ? streetFootTest(doorCorners,door) : undefined,pathWalker);
    if(openingView.pathWalker && query.get('walk-path')==='ack')
      ({extendOnPose}=await import('./walk-idle-sweep.js'));
    if(openingView.pathWalker && query.get('walk-path')==='posted')
      ({postNoticePath}=await import('./walk-idle-sweep.js'));
    if(openingView.pathWalker && pathMode!=='direct' && !postNoticePath && !extendOnPose && globalThis.requestIdleCallback &&
       (query.get('walk-sweep')==='idle' || (query.get('walk-path')==='idle' && query.get('walk-sweep')==='prefix'))){
      const {IdleSweepView}=await import('./walk-idle-sweep.js');
      const {walker,streetFoot}=openingView.travel;
      openingView.travel=new IdleSweepView(walker,streetFoot);
    }
    if(query.get('walk-opening')==='frame' && query.get('walk-restart')==='2') {
      const {WalkRestartReserve}=await import('./walk-restart-view.js');
      restartReserve=new WalkRestartReserve();
      if(query.get('walk-approach')==='2')approachReserve=new WalkRestartReserve();
    }
  }
  if(!thread && doorShape && !openingView && query.get('walk-display')==='paced') {
    const {WalkPacedView}=await import('./walk-drain-view.js');
    pacedView=new WalkPacedView(doorCorners.closed);
  }
  if(!thread && doorShape && !openingView && ['chord','expiring','combined'].includes(query.get('walk-display'))) {
    const {WalkChordView}=await import('./walk-chord-view.js');
    chordView=new WalkChordView(doorCorners.closed,query.get('walk-display'));
  }
  const panelView=!thread && doorShape && !openingView && query.get('walk-display')==='panel';
  if(!thread && doorShape && !openingView && ['release','project'].includes(query.get('walk-display'))) {
    const {WalkPanelRelease}=await import('./walk-chord-view.js');
    panelRelease=new WalkPanelRelease(doorCorners.closed,query.get('walk-display'));
  }
  doorPanel=walker.doorPanel;
  doorPanel?.announce(Boolean(doorAvailable));
  doorPanel?.observe(doorState,latestDoor?.entity);
  signal.throwIfAborted();
  const disableAA=openingView
    ? query.get('walk-opening')==='frame' && query.get('walk-aa')==='off'
    : query.get('operator-aa')==='off';
  const antialias=(!audit || ['sampling','landmark','island','access'].includes(query.get('audit'))) && !disableAA;
  const presentation=query.get('walk-present');
  if(openingView && disableAA && ['sync','desync','opaque'].includes(presentation)){
    // Vary one attribute from sync. Three reuses the context and
    // keeps its ordinary opaque clear in every arm.
    canvas.getContext('webgl2',{alpha:presentation!=='opaque',antialias,powerPreference:'low-power',
      desynchronized:presentation==='desync'});
  }
  const rate=query.get('walk-motion-budget');
  const budgetMs=rate==='60'?1000/60:rate==='30'?1000/30:0;
  const reconstruction=query.get('walk-reconstruct')??(budgetMs?'adaptive':null);
  const resolveMotion=['centre','bounded','linear','cross','cubic','hermite','adaptive','area','turn'].includes(reconstruction)
    ? await import('../../../../crates/osage-hologram/web/spatial-resolve.mjs')
      .then(m=>m.spatialResolve).catch(()=>undefined) : undefined;
  const timeMotion=budgetMs && resolveMotion
    ? await import('../../../../crates/osage-hologram/web/motion-resolution.mjs')
      .then(m=>m.motionResolution).catch(()=>undefined) : undefined;
  signal.throwIfAborted();
  const renderer=new THREE.WebGLRenderer({canvas,antialias,powerPreference:'low-power'});
  const detail=detailView(renderer,document.querySelector('#fine-detail'),signal);
  const resolve=resolveMotion?.(renderer,reconstruction);
  const sourceSize=resolve && new THREE.Vector2();
  if(resolve)signal.addEventListener('abort',resolve.dispose,{once:true});
  const fullPixelRatio=Math.min(window.devicePixelRatio || 1,1.5);
  const halfMotion=openingView && query.get('walk-opening')==='frame' && query.get('walk-motion-scale')==='50';
  const motionBudget=halfMotion?undefined:timeMotion?.(renderer.getContext(),budgetMs);
  if(motionBudget)signal.addEventListener('abort',motionBudget.dispose,{once:true});
  let motionScale=halfMotion ? .5 : .65;
  const motionPixelRatio=fullPixelRatio*motionScale;
  const canvasViewport=new THREE.Vector4();
  function alignCanvasViewport(){
    // r187 rounds the viewport on resize but floors the canvas and
    // the viewport on return from a reflection. Use that grid from
    // the first draw, without changing the logical canvas size.
    const view=renderer.getCurrentViewport(canvasViewport);
    if(view.z!==canvas.width || view.w!==canvas.height)renderer.setRenderTarget(null);
  }
  let displayWidth, displayHeight;
  function renderView(scene,camera,reduced){
    if(columnDensity && (canvas.width!==displayWidth || canvas.height!==displayHeight)){
      // Discard the previous display's density, even if the first
      // draw at the new size is a reduced or supersampled view.
      columnDensity.reset(camera);
      displayWidth=canvas.width;
      displayHeight=canvas.height;
    }
    if(reduced && motionScale<1){
      if(columnDensity){
        const grid=resolve.getSourceSize(camera,motionScale,sourceSize);
        if(grid && columnDensity.draw(camera,grid.x,grid.y,()=>resolve.draw(scene,camera,motionScale)))return;
      }else if(resolve?.draw(scene,camera,motionScale))return;
      // The resolver rechecks the viewport on submission. A direct
      // fallback is not a measurement of the smaller source.
      motionBudget?.pause();
    }
    resolve?.reset();
    // At rest a separate 2x target reads exact detail. Only the display
    // density carries over to the first reduced draw.
    if(columnDensity && canvas.width && canvas.height)
      columnDensity.draw(camera,canvas.width,canvas.height,()=>detail(scene,camera,reduced));
    else detail(scene,camera,reduced);
  }
  function drawMovingView(){
    renderView(scene,camera,true);
  }
  renderer.setPixelRatio(fullPixelRatio);
  alignCanvasViewport();
  const held=(...codes)=>codes.some(c=>keys.has(c)) ? 1 : 0;
  const motionHold=openingView && query.get('walk-motion-hold');
  const keepMotion=motionHold==='key' || motionHold==='ready';
  const motionQuality=document.querySelector('#motion-quality');
  document.querySelector('#motion-quality-control').hidden=audit;
  let reducedForMotion=false, motionLastChangedAt, motionReferencePosition, motionReferenceRotation;
  function setMotionResolution(reduced) {
    if (reducedForMotion===reduced) return;
    reducedForMotion=reduced;
    if(!reduced)motionBudget?.pause();
    if(!resolve){
      renderer.setPixelRatio(reduced ? motionPixelRatio : fullPixelRatio);
      alignCanvasViewport();
    }
  }
  function resetMotionResolution() {
    resolve?.reset();
    motionBudget?.reset();
    motionLastChangedAt=undefined;
    motionReferencePosition=motionReferenceRotation=undefined;
    setMotionResolution(false);
  }
  function motionSceneHeight() {
    if (motionQuality.checked && !audit && !document.hidden) {
      const now=performance.now();
      if (!motionReferencePosition) {
        motionReferencePosition=camera.position.clone();
        motionReferenceRotation=camera.quaternion.clone();
      } else if (camera.position.distanceTo(motionReferencePosition)>.015 || camera.quaternion.angleTo(motionReferenceRotation)>.002) {
        motionReferencePosition.copy(camera.position);
        motionReferenceRotation.copy(camera.quaternion);
        const starting=!reducedForMotion;
        setMotionResolution(true);
        // A synchronous resize can itself consume the entire idle delay.
        motionLastChangedAt=starting && motionHold==='ready' ? performance.now() : now;
      } else if (reducedForMotion && now-motionLastChangedAt>=500) {
        // A held walk can stall at a closed door. Avoid restoring the
        // full buffer just before the same gesture resumes through it.
        const input=keepMotion && stride();
        if (!input || (!input.forward && !input.right)) setMotionResolution(false);
      }
    }
    if(reducedForMotion && resolve){
      if(motionBudget)motionScale=motionBudget.select(canvas.width,canvas.height);
      if(motionScale===1)return canvas.height;
      const source=resolve.getSourceSize(camera,motionScale,sourceSize);
      if(!source)motionBudget?.pause();
      return source?.y??canvas.height;
    }
    return canvas.height;
  }
  motionQuality.addEventListener('change',()=>{
    resolve?.reset();
    motionBudget?.reset();
    motionLastChangedAt=undefined;
    motionReferencePosition=motionReferenceRotation=undefined;
    if (!motionQuality.checked) setMotionResolution(false);
  },{signal});
  document.addEventListener('visibilitychange',()=>{
    if (document.hidden) resetMotionResolution();
  },{signal});
  const scene=new THREE.Scene();
  const conditionSelect=document.querySelector('#visit-condition');
  if(reconstruction==='turn')conditionSelect.addEventListener('change',()=>resolve?.reset(),{signal});
  const treeMode=query.get('bridge-trees');
  const replaceTail=query.get('distant-trees')==='cards'
    ? await import('../../../../crates/osage-hologram/web/indexed-replacement.mjs')
      .then(m=>m.replaceIndexedTail).catch(()=>undefined) : undefined;
  const treeBudget=query.get('distant-trees')==='auto';
  const foliage=treeBudget || query.get('distant-trees')==='directional'
    ? await import('../../../../crates/osage-hologram/web/foliage-views.mjs').catch(()=>undefined) : undefined;
  const shadowReplacement=(replaceTail || foliage) && renderer.shadowMap.type!==THREE.VSMShadowMap
    ? await import('../../../../crates/osage-hologram/web/shadow-replacement.mjs')
      .then(m=>m.shadowReplacement).catch(()=>undefined) : undefined;
  const holograms=['hologram','flat'].includes(treeMode)
    ? (await import('../../../../crates/osage-hologram/web/depth-views.mjs')).depthViews : undefined;
  const lighting=query.get('surface-light');
  const profileMode=query.get('bridge-profiles');
  const surfaceDetail=query.get('surface-detail') ?? profileMode;
  const detailedLight=surfaceDetail==='full';
  const enabled=effect=>lighting==='all' || lighting===effect;
  const [useMeadow,useSkyGloss,useSkyFog,usePaintGrain]=await Promise.all([
    enabled('meadow') && import('../../../../crates/osage-procedural/web/meadow.mjs')
      .then(m=>m.useMeadow).catch(()=>undefined),
    enabled('gloss') && import('../../../../crates/osage-hologram/web/sky-gloss.mjs')
      .then(m=>m.useSkyGloss).catch(()=>undefined),
    enabled('fog') && import('../../../../crates/osage-hologram/web/sky-fog.mjs')
      .then(m=>m.useSkyFog).catch(()=>undefined),
    (lighting==='paint' || lighting==='all' && detailedLight) &&
      import('../../../../crates/osage-procedural/web/paint-grain.mjs')
        .then(m=>m.usePaintGrain).catch(()=>undefined),
  ]);
  let columnDensity;
  const profiles=['light','full'].includes(profileMode)
    ? await import('./viaduct-profiles.mjs')
      .then(m=>{
        if(resolve && query.get('walk-detail')==='stepped')columnDensity=m.columnDensity(profileMode);
        const options={poseRetention:!!motionBudget || !!columnDensity,presentation:columnDensity,
          paintMask:!!(useSkyGloss || usePaintGrain),
          shelter:!!useSkyGloss && (detailedLight || surfaceDetail==='balanced'),
          shelterQuality:detailedLight?'full':'light'};
        return (...args)=>m.viaductProfiles(...args,options);
      })
      .catch(()=>undefined) : undefined;
  const bankMode=query.get('river-masonry');
  const masonry=['light','full','auto'].includes(bankMode)
    ? await import('./river-masonry.mjs').then(m=>m.riverMasonry).catch(()=>undefined) : undefined;
  const roadMode=query.get('road-surface');
  const roadStream=['light','full'].includes(roadMode)
    ? await import('../../../../crates/osage-procedural/web/surface-stream.mjs')
      .catch(()=>undefined) : undefined;
  const reflectionWindow=query.get('reflection-window')==='auto'
    ? await import('../../../../crates/osage-hologram/web/reflection-window.mjs')
      .then(m=>m.reflectionWindow).catch(()=>undefined) : undefined;
  const earlyDepth=query.get('early-depth')==='auto'
    ? await import('../../../../crates/osage-hologram/web/early-depth.mjs')
      .then(m=>m.earlyDepth).catch(()=>undefined) : undefined;
  const sampleMode=query.get('reflection-samples');
  const sampleFilter=['auto','motion'].includes(sampleMode)
    ? await import('../../../../crates/osage-hologram/web/sample-filter.mjs')
      .then(m=>(source,meshes)=>m.sampleFilter(source,meshes,sampleMode==='motion'?'motion':'exact'))
      .catch(()=>undefined) : undefined;
  signal.throwIfAborted();
  const camera=new THREE.PerspectiveCamera(64,1,.1,900);
  const treeFilter=foliage && query.get('tree-filter')==='detail';
  let fourSamples=false;
  function checkTreeSamples(){
    if(!treeFilter)return;
    const gl=renderer.getContext();
    fourSamples=!renderer.getRenderTarget() && gl.getParameter(gl.SAMPLES)===4;
  }
  checkTreeSamples();
  const conditions=visitConditions(scene,mesh,query.get('condition') ?? 'day',conditionSelect,signal,renderer,visitSession,
    treeMode,holograms,query.get('reflection-detail')==='auto',
    {mode:query.get('sky-visibility'),axis:path.bridge_direction_xz,profiles,profileMode,masonry,bankMode,reflectionWindow,earlyDepth,
      useMeadow,useSkyGloss,useSkyFog,usePaintGrain,detailedLight,
      roadStream,roadMode,varyAggregate:query.get('road-grain')==='varied',
      roadFilter:roadMode==='full' && query.get('road-filter')==='5'?5:4,
      sampleFilter,replaceTail,foliage,treeBudget,shadowReplacement,view:camera,
      treeReflection:query.get('tree-reflection'),
      treeDetailTarget:treeFilter?target=>fourSamples && target===null:undefined,
      heightFilter:query.get('height-filter')==='paired'?'paired':'native',
      variedStone:query.get('stone-colour')==='varied'});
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
  document.querySelector('#sound-cues-control').hidden=!visitSession;
  const drawTag=visitSession && installTagView(visitSession,scene,canvas,signal);
  const district=visitSession && content?.has('districtWalkers') &&
    (await import('./district-walkers.js')).installDistrictWalkers(visitSession,content,scene,signal,
      error=>showSceneStatus('Affichage des piétons interrompu. '+error),audit,
      query.get('walker-animation')==='far-20hz' || query.get('walker-animation')==='far-20hz-offscreen',undefined,(id,row)=>{
        if(visitSession.regionalFootsteps) return;
        // Pose callbacks run on the WebSocket path, independently of a slow rAF.
        if(row?.player && (soundEnabled || cueControl.checked) && audioCamera) {
          const eye=listenerEye();
          emitNearbyFootstep(nearby.update(id,row,eye),eye);
        } else nearby.update(id,row);
      },query.get('walker-shadows')!=='off',query.get('walker-animation')==='far-20hz-offscreen',
      query.get('walker-poses')==='shared'?(await import('./passer-pose.js')).bindJointPlayer:undefined);
  if(district && path.passy_walk_xz?.[4]){
    const {crossingStance}=await import('./passy-stance.js');
    signal.throwIfAborted();
    district.setCrossing(crossingStance(path,mesh));
  }
  const cameraMotion=walkCamera(walker);
  const recovery=recoveryCamera(walker);
  function toggleRecovery() {
    if(recoveryButton.hidden || keys.size) return;
    recovery.toggle();
    canvas.focus();
  }
  recoveryButton.addEventListener('click',toggleRecovery,{signal});
  const follow=document.querySelector('#walk-follow');
  let avatar,cast;
  function localActors(module){
    return cast??=module.localCast(content,scene,signal,
      error=>showSceneStatus('Affichage des piétons interrompu. '+error));
  }
  if(!visitSession && !audit && path.support_ids?.includes('cygnes') && content?.has('districtWalkers')){
    let pending=false;
    const report=message=>showSceneStatus('Personnage local indisponible. '+message);
    async function prepareAvatar(){
      if(!follow.checked || pending || avatar || signal.aborted)return;
      pending=true;
      try{
        const models=await import('./district-walkers.js');
        signal.throwIfAborted();
        avatar=await localActors(models).player();
      }catch(error){if(!signal.aborted)report(error.message);}
      finally{pending=false;}
    }
    follow.addEventListener('change',prepareAvatar,{signal});
    if(query.get('vue')==='personnage')follow.checked=true;
    prepareAvatar();
  }
  audioCamera=new THREE.Object3D();
  camera.rotation.order='YXZ';
  const forward=path.bridge_direction_xz;
  let runHeld=false;
  const openingPitch=.03;
  let yaw=Math.atan2(-forward[0],-forward[1]), pitch=openingPitch;
  // Local replays may open at the shop. Never move a regional player.
  if(!visitSession && guidance && path.passy_walk_xz?.length){
    const link=document.querySelector('#passy-start');
    const local=new URL(location.href);
    const preview=query.get('depart')==='passy';
    if(path.support_ids.includes('cygnes')){
      const island=document.querySelector('#island-start'),url=new URL(local);
      if(query.get('depart')==='cygnes'){
        const {islandPath,islandPreviewStop}=await import('./cygnes-path.mjs');
        const {courtyardGuide}=await import('./courtyard-guide.js');
        const points=islandPath(path).path,[x,z]=points[islandPreviewStop],[u,v]=points[islandPreviewStop-1];
        walker.reset({x,y:-4.727,z});
        yaw=Math.atan2(x-u,z-v);
        guidance=courtyardGuide(path,admissionRecipe,{islandStart:true,pavedEdge:content?.has('walkAlbedo')});
        document.querySelector('h1').textContent='De l’île aux Cygnes à Passy';
        document.querySelector('#walk-instructions').textContent=
          'Suivez les flèches vers l’escalier puis les vitrines de Passy. Marchez avec les flèches ou ZQSD. Maintenez Maj pour courir.';
        url.searchParams.delete('depart');
        island.textContent='Départ à Grenelle';
      }else{
        url.searchParams.set('depart','cygnes');
        url.searchParams.set('condition','sun');
        island.textContent='Départ sur l’île';
      }
      island.href=url.href;
      island.hidden=false;
    }
    if(preview){
      const [x,z]=path.passy_walk_xz.at(-1),[u,v]=path.passy_walk_xz.at(-2);
      const length=Math.hypot(x-u,z-v);
      if(length<.1)throw Error('Dernière approche de Passy trop courte.');
      const dx=(x-u)/length,dz=(z-v)/length;
      walker.reset({x:x-1.9*dx,y:-.492,z:z-1.9*dz});
      yaw=Math.atan2(-dx,-dz);
      pitch=-.29;
      guidance=undefined;
      guidanceLabel.hidden=true;
      document.querySelector('h1').textContent='Les vitrines de Passy';
      document.querySelector('#walk-instructions').textContent=
        'Marchez avec les flèches ou ZQSD. Maintenez Maj pour courir. Glissez dans l’image pour regarder. Changez les conditions visuelles pour comparer la rue de jour et de nuit.';
      local.searchParams.delete('depart');
    }else{
      local.searchParams.set('depart','passy');
      local.searchParams.set('condition','night-rain');
    }
    link.textContent=preview?'Départ à Grenelle':'Départ à Passy';
    link.href=local.href;
    link.hidden=false;
  }
  let promenade,passers,traffic,oddStep=false;
  const crowd=document.querySelector('#bridge-crowd');
  if(!visitSession && !audit && guidance?.photoReady && content?.has('districtWalkers') && content.has('walkAlbedo')){
    const [{bridgePromenade,horizontalFaces},models]=await Promise.all([
      import('./passy-stance.js'),import('./district-walkers.js')
    ]);
    signal.throwIfAborted();
    promenade=bridgePromenade(path,mesh);
    if(promenade){
      crowd.parentElement.hidden=false;
      crowd.checked=query.get('passants')!=='off';
      passers=localActors(models).pedestrians(promenade);
      if(content.has('roadVehicle') && query.get('circulation')!=='off'){
        const {islandTraffic}=await import('./road-view.js');
        signal.throwIfAborted();
        traffic=islandTraffic(scene,walker,path,mesh,horizontalFaces);
        if(traffic){
          signal.addEventListener('abort',traffic.dispose,{once:true});
          soundButton.textContent='Pas et voiture';
          soundButton.title='Écouter les pas, le moteur et les pneus de la voiture du pont.';
        }
      }
      crowd.addEventListener('change',()=>{
        if(!crowd.checked)promenade.clear();
        canvas.focus({preventScroll:true});
      },{signal});
    }
  }
  let visual=false;
  let current=walker.move(0,0), distance=0;
  let auditEye,auditViewTarget,vehicle,motor,aboard=false,watching=false;
  const faceWaypoint=document.querySelector('#face-waypoint');
  const guidedVisit=Boolean(guidance && !visitSession && !audit);
  faceWaypoint.hidden=!guidedVisit;
  function faceNext(){
    if(!guidedVisit || graphicsLost || signal.aborted)return;
    const bearing=guidance.bearing(current);
    if(bearing===undefined)return;
    yaw=bearing;
    pitch=openingPitch;
    canvas.focus({preventScroll:true});
  }
  faceWaypoint.addEventListener('click',faceNext,{signal});
  // A local postcard copies the resolved frame before WebGL discards
  // its buffer. No screenshot of the page or persistent storage.
  let photoFrame,requestPhoto,photoWalk;
  if(guidedVisit && guidance.photoReady){
    const panel=document.querySelector('#photo-trip'),album=document.querySelector('#album');
    const label=panel.querySelector('span'),arrow=panel.querySelector('strong');
    const [shoot,followTrip,cancel]=panel.querySelectorAll('button');
    function pauseTrip(){
      photoWalk=undefined;
      followTrip.textContent='Suivre le guide';
    }
    followTrip.addEventListener('click',()=>{
      if(photoWalk)pauseTrip();
      else if(!graphicsLost && !document.hidden && !keys.size && !guidance.photoReady(current)){
        const follow=guidance.followPhoto();
        photoWalk=()=>{
          const step=follow(current,yaw,stepTime);
          if(!step)pauseTrip();
          return step;
        };
        followTrip.textContent='Arrêter la marche';
        pitch=openingPitch;
      }
      canvas.focus({preventScroll:true});
    },{signal});
    for(const event of ['pointerdown','keydown','webglcontextlost'])
      canvas.addEventListener(event,()=>{if(photoWalk)pauseTrip();},{signal});
    canvas.addEventListener('blur',event=>{
      if(photoWalk && event.relatedTarget!==followTrip)pauseTrip();
    },{signal});
    window.addEventListener('blur',pauseTrip,{signal});
    document.addEventListener('visibilitychange',pauseTrip,{signal});
    let pending=false;
    requestPhoto=()=>{
      if(graphicsLost || !visual || !guidance.photoReady(current))return;
      pauseTrip();
      pending=true;
      canvas.focus({preventScroll:true});
    };
    shoot.addEventListener('click',requestPhoto,{signal});
    function clear(){
      pending=false;
      pauseTrip();
      guidance.cancelPhotos();
      album.replaceChildren();
      album.hidden=panel.hidden=true;
    }
    cancel.addEventListener('click',()=>{
      clear();
      canvas.focus({preventScroll:true});
    },{signal});
    signal.addEventListener('abort',clear,{once:true});
    photoFrame=()=>{
      if(pending){
        pending=false;
        if(guidance.photoReady(current) && canvas.width && canvas.height && !graphicsLost){
          const image=document.createElement('canvas');
          const scale=Math.min(1,640/canvas.width,360/canvas.height);
          image.width=Math.max(1,Math.floor(canvas.width*scale));
          image.height=Math.max(1,Math.floor(canvas.height*scale));
          const ctx=image.getContext('2d');
          if(ctx){
            ctx.drawImage(canvas,0,0,image.width,image.height);
            const figure=document.createElement('figure'),caption=document.createElement('figcaption');
            caption.textContent=guidance.takePhoto(current);
            figure.append(image,caption);
            album.append(figure);
            album.hidden=false;
          }
        }
      }
      const n=album.childElementCount,ready=guidance.photoReady(current);
      const hideFollow=!n || n===3 || (ready && !photoWalk);
      if(followTrip.hidden!==hideFollow)followTrip.hidden=hideFollow;
      const hide=!n && !ready,hideCancel=!n || n===3;
      if(panel.hidden!==hide)panel.hidden=hide;
      if(hide)return;
      if(shoot.hidden===ready)shoot.hidden=!ready;
      if(cancel.hidden!==hideCancel)cancel.hidden=hideCancel;
      const direction=n && n<3 && !ready?' · Repère '+guidance.direction(current,yaw):'';
      if(arrow.textContent!==direction)arrow.textContent=direction;
      const text=!n?'Défi photo · 3 vues jusqu’à Passy':n===3?'3/3 · Album terminé sous la vue':
        n+'/3 · '+guidance.photoGoal();
      if(label.textContent!==text)label.textContent=text;
    };
  }
  const vehicleMode=document.querySelector('#vehicle-camera');
  vehicleMode.value='walk';
  const control=document.querySelector('#vehicle-control');
  control.hidden=true;
  if(visitSession && content?.has('roadVehicle')) {
    const [spec,{roadView}]=await Promise.all([content.json('roadVehicle'),import('./road-view.js')]);
    signal.throwIfAborted();
    if(spec.version!==1 || typeof spec.id!=='string' || !spec.id || spec.collider!=='collider/road')
      throw Error('Véhicule de visite incompatible.');
    vehicle=roadView(scene,walker);
    const change=()=>{
      keys.clear();
      follow.disabled=vehicleMode.value!=='walk';
      cameraMotion.reset();
      soundCue.clear();
      nearby.reset();
      remoteAudio?.resetRemote();
      courtyardAudio?.reset();
    };
    vehicleMode.addEventListener('change',()=>{change();sendInput();},{signal});
    visitSession.onRoadVehicle(spec.id,row=>{
      if(signal.aborted) return;
      const p=row?.pose?.translation;
      motor=row?.motor && p ? {...row.motor,point:[p.x,p.y,p.z]} : undefined;
      if(!motor) remoteAudio?.car?.();
      control.hidden=!vehicle.update(row);
      if(control.hidden && vehicleMode.value!=='walk') {
        vehicleMode.value='walk';
        aboard=false;
        change();
      }
    },vehicle.follower);
    signal.addEventListener('abort',()=>{visitSession.onRoadVehicle(undefined,undefined);vehicle.dispose();},{once:true});
  }
  function viewYaw(){return aboard || watching ? camera.rotation.y : yaw;}
  function viewPitch(){return aboard || watching ? camera.rotation.x : pitch;}
  function listenerEye() {
    if (audit && auditEye) return new THREE.Vector3().fromArray(auditEye);
    if(aboard || watching) return camera.position.clone();
    const eye=cameraMotion.position;
    return eye ? new THREE.Vector3().copy(eye) : new THREE.Vector3(current.x,current.y+1.65,current.z);
  }
  function placeListener(eye) {
    audioCamera.rotation.set(viewPitch(),viewYaw(),0,'YXZ');
    audioCamera.position.copy(eye);
  }
  function contactPath(source) {
    const eye=audioCamera.position.toArray();
    const graph=visitSession?.passages;
    if(!graph) return pathBetweenPlayers?.(source,eye,viewYaw(),viewPitch(),doorState);
    const path=graph.route(source,eye);
    if(!path) return;
    const relative=new THREE.Vector3(...path.relative).applyQuaternion(audioCamera.quaternion.clone().invert());
    return {relative:relative.toArray(),energy:path.energy,revision:String(doorState?.revision ?? 0)};
  }
  visitSession?.onRoadFootstep?.((id,target)=>{
    district?.land?.(id,target);
    if(!audioCamera || !(soundEnabled || cueControl.checked)) return;
    const eye=listenerEye(),p=target.pose.translation;
    if(eye.distanceTo(new THREE.Vector3(p.x,p.y,p.z))<=12) emitNearbyFootstep(target,eye);
  });
  visitSession?.onRoadImpact?.(hit=>{
    if (!hit) {soundCue.clear();remoteAudio?.resetRemote();return;}
    if (document.hidden || graphicsLost || signal.aborted) return;
    const eye=listenerEye();
    soundCue.show(true,hit.point,eye,viewYaw());
    if (!audible() || !remoteAudio?.impact || !audioCamera) return;
    placeListener(eye);
    const path=contactPath(hit.point);
    const relative=path?.relative ?? audioCamera.worldToLocal(new THREE.Vector3(...hit.point)).toArray();
    remoteAudio.impact({...hit,relative,energy:path?.energy ?? [1,1,1]});
  });
  function emitNearbyFootstep(target,eye) {
    if(!target || document.hidden || graphicsLost || signal.aborted) return;
    const p=target.pose.translation;
    const source=[p.x,Math.fround(p.y+Math.fround(.08)),p.z];
    soundCue.show(false,source,eye,viewYaw());
    if (!audible() || !remoteAudio || !audioCamera) return;
    placeListener(eye);
    remoteAudio.groundStep(++remoteSequence,target.speed,source,stepPath(source),target.sequence,target.material);
  }
  function stepPath(source) {
    return contactPath(source) ?? {
      relative:audioCamera.worldToLocal(new THREE.Vector3(...source)).toArray(),
      energy:[1,1,1]
    };
  }
  function moveGroundListener() {
    if(!remoteAudio || !audioCamera || !audible()) return;
    let placed=false;
    if(traffic){
      const control=traffic.motor(conditionSelect.value);
      if(motor && !control)remoteAudio.car();
      motor=control;
    }
    if(motor && performance.now()-motor.received<100) {
      placeListener(listenerEye());
      placed=true;
      remoteAudio.car(motor,stepPath(motor.point));
    }
    remoteAudio.updateGroundSteps(source=>{
      if(!placed) {placeListener(listenerEye());placed=true;}
      return stepPath(source);
    });
  }
  function move(dx,dz) {
    const encounters=promenade && visual && crowd.checked;
    if(encounters)[dx,dz]=promenade.clip(current,dx,dz,passers.hasActor);
    if(traffic && visual)[dx,dz]=traffic.clip(current,dx,dz);
    const next=walker.move(dx,dz);
    stepSound(current,next,dx || dz);
    if(follow.checked)avatar?.step(current,next,stepTime);
    distance+=Math.hypot(next.x-current.x,next.z-current.z);
    current=next;
    if(visual)traffic?.step(current);
    if(encounters){
      oddStep=!oddStep;
      if(!oddStep)promenade.step(current);
    }
    updateDoorDistance(current);
  }
  const names={'collider/passy-avenue':'Avenue du Président-Kennedy','collider/passy-frontage':'Vitrines de Passy','collider/road':'Chaussée du pont','collider/cygnes':'Allée des Cygnes','collider/quay':'Passage du quai','collider/rail':'Tablier du métro','collider/courtyard-floor':'Passage de la cour'};
  const distanceLabel=document.querySelector('#distance'), surfaceLabel=document.querySelector('#surface');
  let stairLinks;
  function draw(eye=current) {
    if (graphicsLost || signal.aborted) return;
    const setup=prediction?.recordDrawSetup;
    setup?.('entry');
    const roadTime=performance.now();
    if(vehicle)conditions.passyCrossing(vehicle.walkOpen(roadTime));
    aboard=vehicle?.draw(camera,audit && auditEye ? 'walk' : vehicleMode.value,roadTime) ?? false;
    const hideRecovery=!district || !recoveryAvailable || audit || aboard;
    if(recoveryButton.hidden!==hideRecovery) recoveryButton.hidden=hideRecovery;
    if(recoveryButton.hidden || keys.size) recovery.cancel();
    const before=watching;
    watching=recovery.armed && recovery.draw(camera,district.recoveryActors(),eye,yaw,performance.now());
    if(before!==watching) {
      cameraMotion.reset();
      nearby.reset();
      soundCue.clear();
      remoteAudio?.resetRemote();
      courtyardAudio?.reset();
    }
    const label=watching ? 'Revenir à pied (R)' : recovery.armed ? 'Annuler le suivi (R)' : 'Suivre un relevé (R)';
    if(recoveryButton.textContent!==label) {
      recoveryButton.textContent=label;
      recoveryButton.setAttribute('aria-pressed',String(recovery.armed));
    }
    if(audit && auditEye && auditViewTarget) {
      camera.position.fromArray(auditEye);
      camera.lookAt(...auditViewTarget);
    } else if(!aboard && !watching) {
      camera.rotation.set(pitch,yaw,0,'YXZ');
      if(audit && auditEye) camera.position.fromArray(auditEye);
      else camera.position.copy(cameraMotion.sample(eye,yaw,pitch,follow.checked,performance.now()));
    }
    const localLinks=avatar?.draw(follow.checked,eye,yaw,camera,performance.now());
    setup?.('camera');
    courtyardAudio?.update();
    moveGroundListener();
    setup?.('audio');
    // Choose this draw's resolution before projecting any detail budgets.
    const sceneHeight=motionSceneHeight();
    conditions.draw(camera,watching?recovery.occluders():localLinks,Boolean(localLinks),sceneHeight);
    setup?.('conditions');
    drawTag?.(camera);
    setup?.('tag');
    district && district.draw(camera,sceneHeight,prediction?.recordDistrictDraw,prediction?.recordRigWork);
    traffic?.draw();
    passers?.draw(camera,sceneHeight);
    conditions.lightWalkers(camera,localLinks,district,vehicle?.casters);
    stairLinks=!watching && !localLinks && district ? conditions.stairSun(district,camera) : undefined;
    setup?.('district');
    if(reducedForMotion && motionBudget)motionBudget.draw(drawMovingView);
    else renderView(scene,camera,reducedForMotion);
    if (guidance) {
      const text=guidance(current,yaw);
      if(visual)photoFrame?.();
      if(guidedVisit && !faceWaypoint.hidden && guidance.finished())faceWaypoint.hidden=true;
      if (guidanceLabel.textContent!==text) guidanceLabel.textContent=text;
    }
    const metres=Math.round(distance);
    const distanceText=metres+' m parcouru'+(metres>1?'s':'')+(stride().run?' · Course':'');
    if (distanceLabel.value!==distanceText) distanceLabel.value=distanceText;
    const surfaceText=watching ? 'Relevé du piéton' : recovery.armed ? 'En attente d’un relevé à proximité' : aboard ? 'Véhicule de la région · observation' : !audit && visitSession?.supportsWalk && !prediction
      ? 'En attente du piéton' : names[current.support] || (current.support ? 'Bâtiment' : 'En l’air');
    if (surfaceLabel.textContent!==surfaceText) surfaceLabel.textContent=surfaceText;
    return sceneHeight;
  }
  function resize() {
    const w=canvas.clientWidth,h=canvas.clientHeight;
    renderer.setSize(w,h,false);
    alignCanvasViewport();
    camera.aspect=w/h;
    camera.near=walkNear(camera.aspect,camera.fov);
    camera.updateProjectionMatrix();
    draw();
  }
  canvas.addEventListener('webglcontextlost',event=>{
    event.preventDefault();
    if (signal.aborted) return;
    graphicsLost=true;
    feedback.clear();
    resetMotionResolution();
    frameStats?.reset();
    showDoorCue();
    drawTag?.(null);
    keys.clear();
    button.disabled=true;
    status.textContent='Affichage interrompu. La promenade reprendra à la restauration de l’image.';
  });
  canvas.addEventListener('webglcontextrestored',()=>{
    if (signal.aborted) return;
    graphicsLost=false;
    checkTreeSamples();
    resetMotionResolution();
    frameStats?.reset();
    showDoorCue();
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
    const gltf=await new GLTFLoader().parseAsync(bytes,'/route/data/');
    await finishRoad(content,gltf.scene,renderer,signal);
    return gltf;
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
    if(batching)batching.batchBuildings(gltf,signal,batchMetres);
    conditions.visual(gltf.scene);
    if(district){
      const flight=gltf.scene.getObjectsByProperty('isMesh',true).find(m=>m.geometry.userData.treadEdges);
      if(flight){
        const {stairFlight}=await import('./cygnes-legs.js');
        signal.throwIfAborted();
        district.setStairs(stairFlight(flight));
      }
    }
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
    let walk;
    if(visitSession?.supportsWalk && query.get('audit')==='stairs'){
      // The audit branch returns before the interactive walk loop.
      // Use the ordinary session's acknowledged sequence here too.
      let actor,pose;
      visitSession.onWalk((id,value)=>{actor=id;pose=value;});
      walk={
        players:()=>district?.sample(true)??[],
        sample:()=>pose && {id:String(actor),seq:Number(pose.applied),x:pose.x,y:pose.y,z:pose.z},
        advance:(heading,run,count)=>{
          if(!pose || !Number.isFinite(heading) || !Number.isInteger(count) || count<1 || count>24)return false;
          const steps=Array.from({length:count},()=>({forward:1,right:0,run,heading}));
          return visitSession.sendWalk(actor,pose.applied+1n,steps)!==false;
        }
      };
    }
    window.routeAudit={
      walk,
      renderView:(reduced=reducedForMotion)=>renderView(scene,camera,reduced),
      district:()=>{draw();return district ? district.sample() : [];},
      players:()=>{draw();return district ? district.sample(true) : [];},
      setEye:position=>{auditEye=position ? position.map(Number) : undefined;draw();},
      setView:(position,target)=>{auditEye=position.map(Number);auditViewTarget=target.map(Number);draw();},
      frameCount:()=>auditFrames,
      districtPixels:()=>walkerPixels(false),
      playerPixels:id=>walkerPixels(true,id),
      contactShadows:value=>district?.contactShadows(value),
      freezeWalkers:value=>district?.freeze(value),
      compareContactShadows:(samePose=false,solar=false,caster=0)=>{
        if(solar && !stairLinks)throw Error('Missing stair caster');
        const offset=caster*120;
        if(solar && offset>=stairLinks.length)throw Error('Missing selected stair caster');
        const origin=stairLinks?.[offset];
        const gl=renderer.getContext(),width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
        const render=enabled=>{
          // Move only the shader's six-metre rejection centre away.
          if(solar)stairLinks[offset]=enabled?origin:origin+10000;
          else district.contactShadows(enabled);
          if(!samePose && !solar)district.draw(camera,canvas.height);
          renderer.render(scene,camera);
          const rgba=new Uint8Array(width*height*4);gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
          return {rgba,calls:renderer.info.render.calls,triangles:renderer.info.render.triangles};
        };
        let before,after;
        try{before=render(false);after=render(true);}
        finally{if(solar)stairLinks[offset]=origin;}
        let changedPixels=0,darker=0;
        for(let i=0;i<before.rgba.length;i+=4) if(before.rgba[i]!==after.rgba[i] || before.rgba[i+1]!==after.rgba[i+1] || before.rgba[i+2]!==after.rgba[i+2]){
          changedPixels++;
          if(before.rgba[i]+before.rgba[i+1]+before.rgba[i+2]>after.rgba[i]+after.rgba[i+1]+after.rgba[i+2])darker++;
        }
        renderer.render(scene,camera);
        return {width,height,changedPixels,darker,...(solar && {origin}),drawCallsBefore:before.calls,drawCallsAfter:after.calls,
          addedDrawCalls:after.calls-before.calls,addedTriangles:after.triangles-before.triangles};
      },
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
  import('/sound/footsteps.js').then(({createFootstepAudio,createRemoteFootstepAudio})=>{
    if(signal.aborted) return;
    createAudio=createFootstepAudio;
    createRemoteAudio=createRemoteFootstepAudio;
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
        pathBetweenPlayers=pathToListener.forSource;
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
  const walkClock=!thread && query.get('walk-clock');
  const deadline=walkClock==='deadline' ? new WalkDeadline(tickWalk) : undefined;
  const partialStart=walkClock==='partial';
  const frameStart=partialStart || walkClock==='frame';
  let frameDue;
  const wakeStart=frameStart || deadline!==undefined || walkClock==='wake';
  function cancelStart() {
    frameDue=undefined;
    deadline?.cancel();
  }
  const boundStart=wakeStart || walkClock==='bounded';
  function stride() {
    if(!control.hidden && vehicleMode.value!=='walk') return {forward:0,right:0,heading:yaw};
    const forward=held('KeyW','KeyZ','ArrowUp')-held('KeyS','ArrowDown');
    const right=held('KeyD','ArrowRight')-held('KeyA','KeyQ','ArrowLeft');
    return {forward,right,heading:yaw,run:runHeld && Boolean(forward || right)};
  }
  function sendInput() {
    if(deadline?.pending || frameDue!==undefined) {
      const input=stride();
      if(!input.forward && !input.right) cancelStart();
    }
    thread?.input(stride());
  }
  function refreshWorker() {
    courtyardAudio?.update();
    soundCue.clear();
    nearby.suspend(document.hidden || graphicsLost || signal.aborted);
    remoteAudio?.resetRemote();
    if (graphicsLost || document.hidden) {keys.clear();cancelStart();}
    resetSteps();
    if (!thread) return;
    sendInput();
    thread.enable(!graphicsLost && !document.hidden);
  }
  document.addEventListener('visibilitychange',refreshWorker,{signal});
  canvas.addEventListener('webglcontextlost',refreshWorker,{signal});
  canvas.addEventListener('webglcontextrestored',refreshWorker,{signal});
  refreshWorker();
  function tickWalk(source='interval') {
    const start=source==='key';
    const now=performance.now();
    if(start) {
      const credit=wakeWalkStart(simTime,remainder,now);
      if(frameStart) {
        frameDue=frameWalkDue(now,credit,partialStart);
        prediction.recordWalkCredit?.(simTime,remainder,now,credit,frameDue);
      }
      remainder=credit;
    } else remainder+=Math.min(.1,(now-simTime)/1000);
    simTime=now;
    if (graphicsLost || document.hidden) {cancelStart();remainder=0;return;}
    if (remainder<stepTime) {
      if(source==='deadline') deadline.arm(stepTime-remainder);
      return;
    }
    if(start) deadline?.arm();
    else cancelStart();
    if(wakeStart) prediction.timerSample={source,atUnixMs:performance.timeOrigin+now,armed:Boolean(deadline?.pending)};
    const input=stride(), before=prediction.position;
    if (prediction.pacer) remainder=prediction.pacer.trim(prediction,input,remainder);
    while (remainder>=stepTime) {
      const from=prediction.position, pending=prediction.pending.length;
      if(approachReserve && motionQuality.checked && !pending && input.forward && nearDoorThreshold(threshold,from))
        approachReserve.armApproach(prediction,visitSession.walkGrant,input);
      prediction.step(input);
      const reserve=approachReserve?.view?approachReserve:restartReserve;
      if(reserve?.view && prediction.pending.length>pending)
        reserve.sample(prediction,visitSession.walkGrant,motionQuality.checked,from,
          Math.round((performance.timeOrigin+performance.now())*1000));
      stepSound(from,prediction.position,input.forward || input.right);
      remainder-=stepTime;
    }
    distance+=Math.hypot(prediction.position.x-before.x,prediction.position.z-before.z);
    prediction.send(visitSession);
  }
  signal.addEventListener('abort',()=>{clearInterval(walkTimer);cancelStart();},{once:true});
  let admissionPrevious;
  const poseClock=query.get('walk-pose-clock');
  const preparedClock=openingView && ['prepared','prepared7'].includes(poseClock);
  const idlePath=openingView?.pathWalker && query.get('walk-path')==='idle'
    && globalThis.requestIdleCallback?.bind(globalThis);
  const prefixSweep=idlePath && query.get('walk-sweep')==='prefix';
  visitSession?.onWalk((actor,pose,preparedUs) => {
    if (actor===undefined) {
      admissionPrevious=undefined;
    } else if (!admissionPrevious || admissionPrevious.actor!==actor) {
      admissionPrevious={actor,feet:pose};
    } else if (admissionRecipe && courtyardAdmission(admissionRecipe,threshold,actor,pose,doorState?.open,admissionPrevious)) {
      guidance?.admit();
      admissionPrevious=undefined;
    } else admissionPrevious={actor,feet:pose};
    updateDoorDistance(actor===undefined ? undefined : pose);
    const changed=prediction?.entity!==actor;
    if (changed) {cameraMotion.reset();cameraActor=undefined;courtyardAudio?.reset();keys.clear();sendInput();}
    if (thread) {
      thread.grant(actor);
      if(actor===undefined) {prediction=undefined;keys.clear();sendInput();}
      else prediction={entity:actor,display:()=>thread.readDisplay(current,walker.sweepPanel) ?? pose};
      if(changed) resetSteps();
      return;
    }
    if(changed) {
      resetSteps();cancelStart();
      if(restartReserve)restartReserve.view=undefined;
      if(approachReserve)approachReserve.view=undefined;
    }
    const draining=restartReserve && !changed && prediction?.draining;
    if (actor === undefined) {
      clearInterval(walkTimer);
      prediction = undefined;
      keys.clear();
    } else if (prediction?.entity !== actor) {
      prediction = new WalkPrediction(walker, actor, pose, walkOptions);
      if(pacedView)prediction.replayFeet=[];
      current = prediction.position;
      clearInterval(walkTimer);
      simTime = performance.now();
      remainder = 0;
      walkTimer = setInterval(tickWalk, 1000*stepTime);
    } else if (prediction.sendOnPose && !signal.aborted && !graphicsLost && !document.hidden) {
      prediction.reconcileAndSend(pose,visitSession);
    } else prediction.reconcile(pose,visitSession.walkGrant);
    if(panelRelease && prediction && !changed)panelRelease.accept(prediction,pose,visitSession.walkGrant);
    if(chordView?.expiring && prediction && !changed)
      chordView.accept(prediction,pose,preparedUs,performance.timeOrigin+performance.now(),visitSession.walkGrant);
    if(pacedView && prediction && !changed)
      pacedView.accept(prediction,pose,preparedUs,performance.timeOrigin+performance.now(),visitSession.walkGrant);
    if(draining && !prediction.draining && motionQuality.checked && prediction.lastPose===pose)
      restartReserve.arm(prediction,visitSession.walkGrant,openingView.current);
    if(preparedClock && prediction && !changed)openingView.observePose(prediction,pose,preparedUs);
    if(extendOnPose && prediction && !changed && visitSession.walkGrant &&
       !signal.aborted && !graphicsLost && !document.hidden)
      extendOnPose(openingView,prediction,pose);
    if(idlePath && !prefixSweep && prediction && !changed && prediction.lastPose===pose && prediction.draining){
      const owner=prediction,grant=visitSession.walkGrant;
      openingView.schedulePath(owner,()=>grant && prediction===owner && visitSession.walkGrant===grant &&
        !signal.aborted && !graphicsLost && !document.hidden,idlePath);
    }
  });
  function changeKey(code,down,shiftKey) {
    const before=boundStart && prediction && stride();
    // Shift is a modifier. Holding it alone must leave idle actions available.
    runHeld=shiftKey;
    if(code==='ShiftLeft' || code==='ShiftRight') {
      if(keys.size) sendInput();
      return;
    }
    if(down) keys.add(code);
    else keys.delete(code);
    if(before && !before.forward && !before.right) {
      const after=stride();
      if(after.forward || after.right) {
        if(wakeStart) tickWalk('key');
        else simTime=boundedWalkStart(simTime,remainder,performance.now());
      }
    }
    sendInput();
  }
  canvas.addEventListener('keydown',event=>{
    if(event.code==='KeyP' && requestPhoto && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey){
      requestPhoto();
      event.preventDefault();
      return;
    }
    if(event.code==='KeyC' && guidedVisit && !event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey){
      faceNext();
      event.preventDefault();
      return;
    }
    if(event.code==='KeyR' && !event.repeat && !recoveryButton.hidden) {
      toggleRecovery();
      event.preventDefault();
      return;
    }
    if(event.code==='ShiftLeft' || event.code==='ShiftRight'){
      changeKey(event.code,true,event.shiftKey);
      return;
    }
    if(pressed.includes(event.code)) recovery.cancel();
    if (aboard || graphicsLost || (visitSession?.supportsWalk && !prediction) || !pressed.includes(event.code)) return;
    changeKey(event.code,true,event.shiftKey);
    event.preventDefault();
  });
  window.addEventListener('keyup',event=>changeKey(event.code,false,event.shiftKey));
  canvas.addEventListener('blur',()=>{keys.clear();sendInput();});
  window.addEventListener('blur',()=>{keys.clear();sendInput();});
  canvas.addEventListener('pointerdown',event=>{canvas.focus();canvas.setPointerCapture(event.pointerId)});
  canvas.addEventListener('pointermove',event=>{
    if (!aboard && !watching && !graphicsLost && canvas.hasPointerCapture(event.pointerId)) {
      yaw-=event.movementX*.004;sendInput();
      pitch=THREE.MathUtils.clamp(pitch-event.movementY*.004,-1.45,1.45);
    }
  });
  function openingEye(ordinary,trigger=false) {
    const stamp=Math.round((performance.timeOrigin+performance.now())*1000);
    const approach=approachReserve?.draw(prediction,visitSession.walkGrant,motionQuality.checked,undefined,ordinary,stamp);
    if(approach)prediction.recordApproachDisplay?.(approach);
    const row=openingView.draw(prediction,approach?.foot??ordinary,stamp,trigger,poseClock==='prepared7',visitSession.walkGrant);
    if(row)prediction.recordOpeningDisplay?.(row);
    const restart=restartReserve?.draw(prediction,visitSession.walkGrant,motionQuality.checked,row,ordinary,stamp);
    if(restart)prediction.recordRestartDisplay?.(restart);
    if(!trigger && !restart && row?.phase==='projected' && openingView.travel.schedule){
      const state=openingView.current,owner=prediction,grant=visitSession.walkGrant;
      // Only the door can change on this dedicated static camera walker.
      const live=()=>prediction===owner &&
        visitSession.walkGrant===grant && openingView.current===state && owner.draining &&
        owner.applied+BigInt(owner.pending.length)===state.head &&
        !document.hidden && !graphicsLost && !signal.aborted && state;
      if(prefixSweep)openingView.travel.schedulePrefix(openingView,live,idlePath);
      else openingView.travel.schedule(state.path[row.index],live,callback=>globalThis.requestIdleCallback(callback));
    }
    return restart?.foot??row?.foot??approach?.foot??ordinary;
  }
  if(openingView)renderOpening=notice=>{
    if(!prediction || graphicsLost || signal.aborted || document.hidden)return;
    const enter=performance.now();
    const nowUs=Math.round((performance.timeOrigin+enter)*1000);
    if(!openingView.accept(prediction,notice,nowUs))return;
    if(postNoticePath){
      const owner=prediction,grant=visitSession.walkGrant;
      const live=()=>grant && prediction===owner && visitSession.walkGrant===grant &&
        !signal.aborted && !graphicsLost && !document.hidden;
      const post=globalThis.scheduler?.postTask &&
        (run=>globalThis.scheduler.postTask(run,{priority:'background'}));
      postNoticePath(openingView,owner,notice,nowUs,live,post);
    }
    if(query.get('walk-suffix')==='opening')prediction.armOpeningSuffix(visitSession,notice);
    if(query.get('walk-opening')==='frame')return;
    const eye=openingEye(prediction.display(0),true);
    const start=performance.now();
    draw(eye);
    const end=performance.now();
    prediction.recordWalkFrame?.(enter,start,end,end,performance.now());
  };
  const holdPreview=query.get('walk-hold')==='preview';
  const nearPreview=holdPreview && query.get('walk-preview-ms')==='150';
  const frozenSetting=query.get('walk-frozen-ms');
  const frozenMs=holdPreview && ['33','60'].includes(frozenSetting) ? Number(frozenSetting) : 120;
  const holdClosed=openingView && query.get('walk-opening')==='frame' &&
    (holdPreview || query.get('walk-hold')==='closed');
  const idleMs=approachReserve && ['50','100'].includes(query.get('walk-idle-draw')) ? Number(query.get('walk-idle-draw')) : 0;
  const holdIdle=idleMs>0;
  function frame(t) {
    if(audit) auditFrames++;
    if (signal.aborted) return;
    if (graphicsLost) {
      requestAnimationFrame(frame);
      return;
    }
    const record=prediction?.recordWalkFrame;
    const enter=pacedView || record || holdClosed || holdIdle || frameDue!==undefined ? performance.now() : 0;
    if(frameDue!==undefined && enter>=frameDue) tickWalk('frame-entry');
    const idle=holdIdle && openingView.holdIdle(prediction,visitSession?.walkGrant,enter,yaw,pitch,
      motionQuality.checked && !keys.size && !document.hidden && !approachReserve.view &&
      !restartReserve.view && prediction && nearDoorThreshold(threshold,prediction.position),idleMs);
    const holdMs=nearPreview && prediction?.walker.doorPanel?.pose?.open ? 150 : frozenMs;
    const yieldFeedback=feedback.take(doorState?.revision,yaw,pitch,
      nearDoor && !keys.size && !aboard && !watching && !document.hidden && !audit);
    if(idle || yieldFeedback || (holdClosed && openingView.hold(prediction,enter,yaw,pitch,holdPreview,holdMs,
        nearPreview,visitSession?.walkGrant))) {
      if(!idle && !yieldFeedback)prediction.recordHeldFrame?.(enter,holdMs,district);
      requestAnimationFrame(frame);
      if(frameDue!==undefined && performance.now()>=frameDue)tickWalk('frame-exit');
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
        const input=photoWalk?.()??stride();
        yaw=input.heading;
        const {forward:f,right:r}=input;
        const amount=strideAmount(input,speed);
        move((-f*Math.sin(yaw)+r*Math.cos(yaw))*amount,(-f*Math.cos(yaw)-r*Math.sin(yaw))*amount);
        if (current.y < -12) {location.reload();return;}
        accumulator-=stepTime;
      }
    }
    const decision=chordView?.expiring?performance.timeOrigin+performance.now():undefined;
    let eye=chordView && prediction
      ? chordView.draw(prediction,current,stride(),visitSession.walkGrant,decision)
      : pacedView && prediction
      ? pacedView.draw(prediction,current,stride(),performance.timeOrigin+enter,visitSession.walkGrant)
      : openingView && prediction ? openingEye(current) : current;
    // A resumed position can arrive before the opening revision. Keep
    // the previous drawn foot separate from prediction and input replay.
    if(panelRelease && prediction) {
      eye=panelRelease.draw(prediction,current,stride(),visitSession.walkGrant);
      if(record)prediction.recordPanelDisplay?.(eye,panelRelease.marker);
    } else if(panelView) {
      if(prediction && prediction===panelPrediction && walker.doorPanel.pose.open===false &&
          Math.hypot(eye.x-panelFoot.x,eye.y-panelFoot.y,eye.z-panelFoot.z)<=1)
        eye=walker.sweepPanel(panelFoot,eye);
      panelPrediction=prediction;
      panelFoot=eye;
      if(record)prediction.recordPanelDisplay?.(eye);
    }
    if(chordView && record)prediction.recordChordDisplay?.(eye,chordView.last.active,
      chordView.expiring?{at:decision,held:chordView.last.held,
        ...(chordView.combined && {budget:chordView.last.budget,clipped:chordView.last.clipped})}:undefined);
    if(pacedView && record)prediction.recordPacedDisplay?.(eye,Boolean(pacedView.anchor),pacedView.last.pace);
    const drawStart=record && performance.now();
    const detailHeight=draw(eye);
    const drawEnd=record && performance.now();
    window.__THREE_DEVTOOLS__?.osageDrawReturned?.(canvas,detailHeight);
    if(frameStats && !document.hidden) {
      frameStats.add(t);
      if(t-frameStatsUpdated>=1000) {
        const stats=frameStats.summary(t);
        if(stats) frameStatsLabel.textContent=`Boucle de rendu (rAF) · ${stats.fps.toFixed(1)} FPS moyens · p95 ${stats.p95.toFixed(1)} ms · pire ${stats.worst.toFixed(1)} ms sur 10 s (${stats.samples} intervalles)`;
        frameStatsUpdated=t;
      }
    }
    requestAnimationFrame(frame);
    const leave=record || frameDue!==undefined ? performance.now() : 0;
    if(frameDue!==undefined && leave>=frameDue) tickWalk('frame-exit');
    if(record) record(enter,drawStart,drawEnd,leave,performance.now());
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
