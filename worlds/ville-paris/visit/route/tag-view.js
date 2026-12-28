// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

export function installTagView(visit,scene,canvas,signal) {
  const panel=document.querySelector('#tag-game'), button=document.querySelector('#tag-action');
  const score=document.querySelector('#tag-score'), status=document.querySelector('#tag-status');
  const aim=document.querySelector('#tag-aim'), group=new THREE.Group(), meshes=new Map();
  const box=new THREE.BoxGeometry(1,1,1), avatar=new THREE.CapsuleGeometry(.2,1.45,4,10);
  const gateMaterial=new THREE.MeshLambertMaterial({color:0xe39124});
  const playerMaterial=new THREE.MeshLambertMaterial({color:0x136b90});
  const direction=new THREE.Vector3();
  let game, frame, seen=false, feedbackFrame=false, lastSent=false;
  group.name='sporting-visit';
  scene.add(group);
  function paint() {
    const data=game?.status();
    panel.hidden=!game && !seen;
    aim.hidden=!game;
    if (!game) {
      button.disabled=true;
      if (seen) status.textContent='Jeu déconnecté · reconnexion en cours';
      return;
    }
    seen=true;
    const state=data.state;
    score.textContent=state ? 'Tags reçus : '+state.timesTagged : 'En attente du joueur';
    score.dataset.revision=String(state?.lastTagRevision??'');
    button.textContent=data.pending && !data.sent ? 'Vérifier mon dernier tag' : 'Marquer (espace)';
    button.disabled=!visit.tagReady || !data.canWrite || data.sent || (!data.pending && (!frame || frame.actor!==game.actor || !state));
    if (!feedbackFrame || data.sent) {
      status.textContent=data.message || (data.canWrite ? '' : 'Un justificatif de joueur est nécessaire pour marquer.');
      status.dataset.decision=String(data.last?.decision??'');
      status.dataset.target=String(data.last?.target??'');
      status.dataset.revision=String(data.last?.revision??'');
      status.dataset.tick=String(data.last?.commitTick??'');
    }
    if (data.sent && !lastSent) {
      feedbackFrame=true;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{feedbackFrame=false; if (!signal.aborted) paint();}));
    }
    lastSent=data.sent;
  }
  visit.onTag((next,connected)=>{
    if (connected && !next) seen=false;
    if (next!==game) {frame=undefined; lastSent=false;}
    game=next;
    paint();
  });
  button.addEventListener('click',()=>visit.tag(frame),{signal});
  canvas.addEventListener('keydown',event=>{
    if (event.code==='Space' && game && !event.repeat) {
      event.preventDefault();
      if (!button.disabled) visit.tag(frame);
    }
  },{signal});
  signal.addEventListener('abort',()=>{
    scene.remove(group);
    box.dispose(); avatar.dispose(); gateMaterial.dispose(); playerMaterial.dispose();
  },{once:true});
  return camera=>{
    if (!camera) {frame=undefined; paint(); return;}
    const image=game?.displayed();
    for (const [id,m] of meshes) {
      if (!image?.objects.has(id) || game.actor===id) {group.remove(m); meshes.delete(id);}
    }
    if (!game || !image) {
      const hadFrame=Boolean(frame);
      frame=undefined;
      if (hadFrame) paint();
      return;
    }
    for (const [id,entity] of image.objects) {
      if (id===game.actor) continue;
      const isGate=Boolean(entity.gate);
      let m=meshes.get(id);
      if (!m || m.userData.gate!==isGate) {
        if (m) group.remove(m);
        m=new THREE.Mesh(isGate ? box : avatar,isGate ? gateMaterial : playerMaterial);
        m.name=(isGate ? 'tag-gate/' : 'tag-player/')+id;
        m.userData.gate=isGate;
        meshes.set(id,m); group.add(m);
      }
      if (game.regional) m.userData.viewTick=String(image.tick);
      const t=entity.transform, p=t.translation;
      m.position.set(p.x,p.y+(isGate ? 0 : .925),p.z);
      if (t.rotation) m.quaternion.set(t.rotation.x,t.rotation.y,t.rotation.z,t.rotation.w);
      else m.quaternion.identity();
      if (isGate) {
        const e=entity.gate.halfExtents;
        m.scale.set(2*e.x*(t.scale?.x??1),2*e.y*(t.scale?.y??1),2*e.z*(t.scale?.z??1));
      }
    }
    const old=frame?.actor;
    const feet=image.objects.get(game.actor)?.transform.translation;
    if (game.actor && game.epoch && image.tick && (!game.regional || feet)) {
      if (game.regional) camera.position.set(feet.x,feet.y+1.65,feet.z);
      if (game.regional) group.userData.viewTick=String(image.tick);
      camera.getWorldDirection(direction);
      frame={actor:game.actor,epoch:game.epoch,tick:image.tick,generation:image.generation,assembledAt:image.assembledAt,
             origin:{x:camera.position.x,y:camera.position.y,z:camera.position.z},
             direction:{x:direction.x,y:direction.y,z:direction.z}};
    } else frame=undefined;
    if (old!==frame?.actor) paint();
  };
}
