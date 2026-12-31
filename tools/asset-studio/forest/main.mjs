// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {forestTransition} from '../../../crates/osage-procedural/web/forest-transition.mjs';
import {forestPlan} from '../../../crates/osage-procedural/web/forest.mjs';
import {forestPages, forestBatch} from '../../../crates/osage-procedural/web/forest-pages.mjs';
import {treeSchema} from '../../../assets/procedural/trees/web/habit.mjs';
import {provenance} from '../trees/library.mjs';
import {wound} from '../trees/recipe.mjs';
import {landscape} from './landscape.mjs';
import {treePool, specimens} from './trees.mjs';
import {device, benchmark} from './benchmark.mjs';

const $ = id => document.getElementById(id);
const fmt = x => x.toLocaleString('fr-FR',{maximumFractionDigits:1});
const controlsFor = (id, value) => {
  for (const b of $(id).children) b.setAttribute('aria-pressed',String(b.id === value));
};
function save(data, name) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function fail(error) {
  console.error(error);
  $('loading').textContent = 'Affichage interrompu. Vérifiez que WebGL 2 est actif et ouvrez le fichier dans un navigateur récent.';
  $('loading').hidden = false;
  window.forestError = String(error);
}
async function decode() {
  const raw = atob($('pixels').textContent);
  $('pixels').remove();
  const encoded = new Uint8Array(raw.length);
  for (let i=0; i<raw.length; i++) encoded[i] = raw.charCodeAt(i);
  const stream = new Blob([encoded]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function start() {
  const begin = performance.now();
  const data = JSON.parse($('data').textContent);
  $('data').remove();
  const {library:{profiles,attribution}, seed} = data;
  const canvas = $('scene');
  const renderer = new T.WebGLRenderer({canvas,antialias:false,powerPreference:'high-performance'});
  const gl = renderer.getContext(), hardware = device(gl);
  renderer.debug.onShaderError = (ctx, program, vs, fs) => fail(Error(ctx.getShaderInfoLog(vs)+ctx.getShaderInfoLog(fs)));
  canvas.addEventListener('webglcontextlost',()=>fail(Error('WebGL context lost')));
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(48,1,.25,4000);
  const control = new OrbitControls(camera,canvas);
  control.minDistance = 2;
  control.maxDistance = 1650;
  control.maxPolarAngle = Math.PI/2-.022;
  control.minPolarAngle = .001;
  control.screenSpacePanning = false;
  control.rotateSpeed = .62;
  const mist = new T.Vector3(.822,.882,.872);
  const uniforms = {mist:{value:mist}, fogDensity:{value:.00112}};
  scene.fog = new T.FogExp2(new T.Color().setRGB(...mist.toArray(),T.SRGBColorSpace),.00112);
  const sun = new T.DirectionalLight(0xffedce,2.38);
  sun.position.set(-.57,.733,.383);
  scene.add(sun,new T.HemisphereLight(0xf0f6ff,0xdac6a3,1.94));
  const pixels = await decode();
  const world = landscape(scene,uniforms);
  let navigated = false;
  let entries, batch, plan, focused = false, drawing = false, busy = false, cancelled = false;
  let season = 'spring', mode = 'mixed', view = 'valley', stats, lastReport;
  let selected = Math.max(0,profiles.findIndex(p=>p.id === 'tg0006-base'));
  const styles = ['classic','current','budget','streamed','sparse'];
  const projected = new Float32Array(profiles.length);
  let version = 10, atlasBytes;
  const pool = treePool(data,()=>entries,invalidate,()=>version);
  let transition = forestTransition(pool,240,8);
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const names = {eco:'Éco', atlas:'Atlas', mixed:'Adaptatif', map:'Plan', valley:'Vallée',
    stream:'Rivière', ridge:'Cimes', detail:'Spécimen'};
  const hardwareLabel = hardware.software ? 'Rendu logiciel' : hardware.timerExtension ? 'Chronomètre GPU disponible' : 'Chronomètre GPU indisponible';
  $('hardware').textContent = hardwareLabel + ' · ' + hardware.renderer;
  $('totals').textContent = fmt(profiles.length)+' arbres · '+fmt(new Set(profiles.map(p=>p.name)).size)+' noms sources';
  $('credits').textContent = [attribution.treegen,attribution.revision,attribution.tallo,attribution.mit].join('\n\n');
  function rebuild(next, changeSeason = false) {
    transition.clear();
    if (batch) {
      batch.mesh.removeFromParent();
      batch.dispose();
    }
    mode = next;
    if (changeSeason) {
      entries = specimens(data,season);
      world.update(pixels,entries);
      const n = entries.filter(e=>e.dna.bloom?.peak === season).length;
      $('bloom').textContent = n ? fmt(n) + ' arbres en fleurs.' : 'Aucune floraison prévue.';
    }
    const pages = forestPages(pixels,entries,mode==='eco' ? 32 : version>=10 ? 'sparse' : version===9 ? 'streamed' : version===8 ? 'packed' : 64);
    atlasBytes = pages.bytes;
    batch = forestBatch(entries,pages,uniforms,version>=7 && mode!=='eco');
    scene.add(batch.mesh);
    controlsFor('style',styles[version-6]);
    controlsFor('levels',mode);
    controlsFor('seasons',season);
  }
  function position(next, yaw = 0) {
    view = next;
    focused = next === 'detail' || next === 'middle';
    const target = new T.Vector3(), eye = new T.Vector3();
    const fit = Math.max(1,1.24/camera.aspect);
    if (focused) {
      const e = entries[selected], size = Math.max(e.height,2*e.radius/camera.aspect);
      target.fromArray(e.position);
      target.y += e.height*.5;
      eye.set(-.13,.45,1).normalize().multiplyScalar(size*(view === 'middle' ? 3.35 : 1.76)).add(target);
    } else if (view === 'map') {
      eye.set(0,Math.max(595,758/camera.aspect),.5);
    } else if (view === 'stream') {
      target.set(1,12,26);
      eye.set(16,26,160);
    } else if (view === 'ridge') {
      target.set(-78,35,-86);
      eye.set(-150,62,7);
    } else {
      target.set(1,11,0);
      eye.set(98,196,325).multiplyScalar(Math.min(1.48,fit));
    }
    control.target.copy(target);
    camera.position.copy(eye).sub(target).applyAxisAngle(new T.Vector3(0,1,0),yaw).add(target);
    camera.near = focused ? .08 : .25;
    camera.updateProjectionMatrix();
    control.update();
    navigated = false;
    controlsFor('views',view);
    uniforms.fogDensity.value = scene.fog.density = view === 'map' ? .00024 : .00108;
    $('focus').textContent = view === 'detail' ? 'Retour' : 'Centrer';
    $('middle').setAttribute('aria-pressed',String(view === 'middle'));
  }
  function selectVisible(now = performance.now()) {
    camera.updateMatrixWorld();
    plan = forestPlan(entries,camera,{height:gl.drawingBufferHeight,
      full:mode === 'mixed' ? 1 : 0, reduced:mode === 'mixed' ? 3 : 0,
      active:pool.active,focus:focused ? selected : -1,projected:version>=9 && mode!=='eco' ? projected : undefined});
    if (focused) {
      // Cut away crowns in front of the selected specimen, at its
      // original world position. Retain the landscape behind it.
      const centre = new T.Vector3().fromArray(entries[selected].position);
      centre.y += entries[selected].height*.5;
      const axis = camera.position.clone().sub(centre).normalize();
      const p = new T.Vector3();
      plan.visible = plan.visible.filter(i=>{
        if (i === selected) return true;
        const e = entries[i];
        p.fromArray(e.position);
        p.y += e.height*.5;
        return p.sub(centre).dot(axis) < -entries[selected].radius*.86;
      });
      const keep = new Set(plan.visible);
      for (const i of plan.target.keys()) if (!keep.has(i)) plan.target.delete(i);
      if (view === 'middle' && mode === 'mixed' && keep.has(selected)) {
        plan.target = new Map([[selected,1]]);
      }
    }
    transition.update(plan.target,plan.visible,now,busy || version===6 || reducedMotion.matches);
  }
  function draw() {
    if (pool.error) throw pool.error;
    const cards = batch.select(plan.visible,pool.active,camera.position,{
      // Replaying the whole scene for each partial refill is especially
      // costly under software rasterization. Settle in a single draw there.
      projected, focus:focused ? selected : -1, limit:busy || hardware.software ? profiles.length : undefined,
    });
    let bytes = world.bytes + batch.bytes, triangles = 2*cards;
    const lod = [0,0,plan.visible.length-pool.active.size];
    const residents = [];
    for (const [i,{level,value,coverage=1}] of pool.active) {
      value.coverage.value = coverage;
      residents.push({id:profiles[i].id,level,coverage});
      if (!value.group.parent) scene.add(value.group);
      bytes += value.bytes;
      triangles += value.triangles;
      lod[level]++;
    }
    world.select(version>=10 && mode!=='eco' ? camera : null);
    renderer.render(scene,camera);
    const {calls,triangles:sceneTriangles} = renderer.info.render;
    stats = {visible:plan.visible.length,lod,calls,triangles,sceneTriangles,bytes,cards,residents,
      atlasBytes,single:batch.single,renderVersion:version,detail:batch.updates};
    $('visible').textContent = fmt(stats.visible)+' arbres dans le champ';
    $('led').classList.toggle('busy',pool.loading || transition.moving || batch.updates.pending>0);
    $('refinements').hidden = version<9 || mode==='eco';
    $('detailCount').textContent = fmt(batch.updates.refined)+' / '+fmt(cards);
    $('lod').textContent = lod.map(fmt).join(' · ');
    $('memory').textContent = fmt(bytes/1048576)+' Mio';
    $('atlasSize').textContent = fmt(atlasBytes/1048576)+' Mio';
    $('taps').textContent = fmt(batch.single)+' / '+fmt(cards);
    $('calls').textContent = fmt(calls);
    $('tris').textContent = fmt(triangles);
    return stats;
  }
  function invalidate() {
    if (drawing || busy) return;
    drawing = true;
    requestAnimationFrame(now=>{
      drawing = false;
      if (busy) return;
      try {
        selectVisible(now);
        draw();
        if (!window.forestError) $('loading').hidden = true;
        window.forestReady = !pool.loading && !transition.moving && !batch.updates.pending;
        if (transition.moving || batch.updates.pending) invalidate();
      } catch (e) { fail(e); }
    });
    window.forestReady = false;
  }
  function go(id) {
    if (busy) return;
    position(id);
    invalidate();
  }
  function resize() {
    if (busy) return;
    const w=canvas.clientWidth, h=canvas.clientHeight;
    if (!w || !h) return;
    const density = Math.min(window.devicePixelRatio || 1,1.5,1600/w,1050/h);
    renderer.setDrawingBufferSize(w,h,density);
    camera.aspect=w/h;
    camera.updateProjectionMatrix();
    if (entries && !navigated) position(view);
    invalidate();
  }
  function identity() {
    const p = profiles[selected];
    $('entry').value = String(selected);
    const latin = document.createElement('em');
    latin.textContent = p.botanicalName;
    $('identity').replaceChildren(latin, p.id+' · '+fmt(p.dna.growth.height)+' m');
    if (p.dna.life) {
      const label = {evergreen:'persistant',semi:'semi-persistant',deciduous:'caduc'};
      const habit = (p.dna.bloom ?? p.dna.life).habit;
      if (p.cycleSource==='inferred') $('identity').append(' · cycle estimé');
      $('identity').append(' · '+label[habit]+' · maturité '+Math.round(p.dna.life.maturity*100)+' %');
    }
  }
  function search() {
    const q = $('query').value.toLowerCase().trim();
    const options = [];
    profiles.forEach((p,i)=>{
      if ([p.name,p.botanicalName,p.id].some(x=>x.toLowerCase().includes(q)))
        options.push(new Option(p.name+' · '+p.id.split('-')[1],String(i)));
    });
    $('next').disabled = $('entry').disabled = !options.length;
    $('entry').replaceChildren(...(options.length ? options : [new Option('Aucun résultat','')]));
    if (options.some(o=>o.value === String(selected))) $('entry').value=String(selected);
    else if (options.length) {
      selected=Number(options[0].value);
    }
    if (!options.length) $('identity').replaceChildren();
    else identity();
    $('focus').disabled = $('middle').disabled = $('dna').disabled = !options.length;
  }
  function choose(i) {
    selected = i;
    identity();
    go('detail');
  }
  $('query').oninput = () => {
    if (focused) go('valley');
    search();
  };
  $('query').onkeydown = event => {
    if (event.key === 'Enter' && !$('entry').disabled) choose(Number($('entry').options[0].value));
  };
  $('entry').onchange = e=>choose(Number(e.target.value));
  $('next').onclick = () => {
    const input = $('entry');
    input.selectedIndex = (input.selectedIndex+1)%input.length;
    choose(Number(input.value));
  };
  $('focus').onclick = ()=>go(view === 'detail'?'valley':'detail');
  $('middle').onclick = ()=>{
    if (view !== 'middle' && mode !== 'mixed') rebuild('mixed');
    go(view === 'middle'?'valley':'middle');
  };
  for (const b of $('style').children) b.onclick = ()=>{
    const next = styles.indexOf(b.id)+6;
    if (version===next) return;
    transition.clear();
    version = next;
    transition = forestTransition(pool,240,version>=10 ? 8 : 4);
    $('result').hidden = true;
    $('hardware').textContent = hardwareLabel + ' · ' + hardware.renderer;
    rebuild(mode);
    invalidate();
  };
  $('dna').onclick = () => {
    const p = profiles[selected], {species,dna} = entries[selected];
    save({schema:treeSchema(dna),
      species,seed,detail:0,year:0,history:[wound],view:'tree',dna,origin:provenance(p,attribution)},p.id+'-'+season+'.json');
  };
  $('save').onclick = ()=>save({schema:'osage.forest/1',seed,season,attribution,
    trees:entries.map((e,i)=>({...profiles[i],dna:e.dna,position:e.position,yaw:e.yaw}))},'osage-foret-'+season+'.json');
  for (const b of $('views').children) b.onclick = ()=>go(b.id);
  for (const b of $('seasons').children) b.onclick = () => {
    if (season === b.id) return;
    season = b.id;
    $('result').hidden = true;
    $('hardware').textContent = hardwareLabel + ' · ' + hardware.renderer;
    rebuild(mode,true);
    invalidate();
  };
  for (const b of $('levels').children) b.onclick=()=>{
    if (b.id !== mode) rebuild(b.id);
    invalidate();
  };
  $('left').onclick = ()=>control.rotateLeft(Math.PI/10);
  $('right').onclick = ()=>control.rotateLeft(-Math.PI/10);
  $('in').onclick = ()=>control.dollyIn(.73);
  $('out').onclick = ()=>control.dollyOut(.73);
  $('home').onclick = ()=>go(view);
  let down;
  canvas.addEventListener('pointerdown', e=>{down=[e.clientX,e.clientY];});
  canvas.addEventListener('pointerup', e=>{
    if (busy || !down || e.button !== 0 || Math.hypot(e.clientX-down[0],e.clientY-down[1]) > 4) return;
    const rect=canvas.getBoundingClientRect();
    const v=new T.Vector3();
    let candidate=-1, best=Infinity;
    for (const i of plan.visible) {
      const entry=entries[i];
      v.fromArray(entry.position);
      v.y+=entry.height*.61;
      v.project(camera);
      if (v.z>1 || v.z<0) continue;
      const x=rect.left+(v.x+1)*rect.width/2, y=rect.top+(1-v.y)*rect.height/2;
      const distance = Math.hypot(x-e.clientX,y-e.clientY);
      if (distance<best && distance<42) { best=distance; candidate=i; }
    }
    if (candidate<0) return;
    $('query').value='';
    search();
    choose(candidate);
  });
  async function run(samples) {
    if (busy) return;
    const before = {mode,view,selected,navigated,target:control.target.clone(),eye:camera.position.clone()};
    busy = true;
    cancelled = false;
    control.enabled=false;
    $('settings').disabled=true;
    $('progress').hidden=false;
    $('bar').value=0;
    $('step').textContent='Préparation des vues…';
    $('stage').querySelectorAll('button:not(#cancel)').forEach(b=>b.disabled=true);
    try {
      selected=Math.max(0,profiles.findIndex(p=>p.id==='tg0006-base'));
      await nextPaint();
      const report = await benchmark({gl, change:rebuild,
        move:(v,turn)=>{position(v,turn); selectVisible();},
        ready:pool.ready,render:draw,season,seed,count:entries.length,samples,
        progress:(m,v,t)=>{
          $('bar').value=t;
          $('step').textContent=names[m]+' · '+names[v]+' · '+Math.round(100*t)+' %';
          return !cancelled;
        }});
      if (report) {
        report.renderVersion = version;
        lastReport=report;
        $('result').hidden=false;
        $('hardware').textContent=hardwareLabel+' · Vallée, temps médian de dessin synchronisé. '+
          report.results.filter(r=>r.view==='valley').map(r=>names[r.mode]+' '+fmt(r.medianMs)+' ms').join(' · ');
      }
      return report;
    } finally {
      selected=before.selected;
      busy=false;
      control.enabled=true;
      $('progress').hidden=true;
      $('settings').disabled=false;
      $('stage').querySelectorAll('button').forEach(b=>b.disabled=false);
      rebuild(before.mode);
      position(before.view);
      control.target.copy(before.target);
      camera.position.copy(before.eye);
      control.update();
      navigated=before.navigated;
      resize();
      invalidate();
    }
  }
  const nextPaint = () => new Promise(resolve=>requestAnimationFrame(resolve));
  $('cancel').onclick=()=>{cancelled=true;};
  $('bench').onclick=()=>run().catch(fail);
  $('result').onclick=()=>save(lastReport,'osage-mesures-v'+lastReport.renderVersion+'-'+lastReport.season+'.json');
  search();
  resize();
  rebuild(mode,true);
  position(view);
  control.addEventListener('change',()=>{ navigated = true; invalidate(); });
  new ResizeObserver(resize).observe(canvas);
  $('settings').disabled=false;
  window.forest = {run, get stats(){return stats;}, hardware:device(gl), initMs:performance.now()-begin};
  invalidate();
}
start().catch(fail);
