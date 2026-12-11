// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {openReplay} from './content.js';
import {descentEngine} from './descent-physics.js';

const status = document.querySelector('#status');
const select = document.querySelector('#route');
const replayButton = document.querySelector('button');
const originalCanvas = document.querySelector('canvas');
const routeNames = {rail:'Tablier du métro', road:'Chaussée sous le métro', roof:'Toit de la Maison du Japon'};
const query = new URLSearchParams(location.search);

function validate(replay) {
  const vector = v => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
  const integer = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
  if (replay.version !== 1 || !integer(replay.tick_hz, 1, 240) ||
      !(replay.vertical_fov_deg >= 1 && replay.vertical_fov_deg < 179) ||
      !(replay.gravity_m_s2 >= 0 && Number.isFinite(replay.gravity_m_s2)) ||
      !(replay.terminal_m_s > 0 && Number.isFinite(replay.terminal_m_s)) ||
      !Array.isArray(replay.routes) || !replay.routes.length) throw Error('Relecture incompatible.');
  const ids = new Set();
  for (const r of replay.routes) {
    if (!r.id || ids.has(r.id) || !integer(r.ticks, 1, 100000) || !vector(r.start_m) ||
        !vector(r.velocity_m_s) || r.bonnet || r.lift || r.ragdoll_activation ||
        !Array.isArray(r.camera) || r.camera[0]?.tick !== 0 || r.camera.at(-1)?.tick !== r.ticks ||
        !r.camera.every((k, i) => integer(k.tick, 0, r.ticks) && (!i || k.tick > r.camera[i-1].tick) &&
          vector(k.eye) && vector(k.aim))) throw Error('Trajectoire de capsule incompatible.');
    ids.add(r.id);
  }
}

async function visit(signal) {
  if (!query.get('manifest')) throw Error('Ouvrez la descente depuis une visite munie d’une trajectoire enregistrée.');
  const content = await openReplay(new URL(query.get('manifest'), location.href), signal);
  const [replay, contactBytes] = await Promise.all([content.json('descent'), content.file('contact')]);
  validate(replay);
  const contact = JSON.parse(new TextDecoder().decode(contactBytes));
  if (content.sha256('visual') !== contact.scene_sha256) {
    throw Error('Le décor et ses collisions proviennent de versions différentes.');
  }
  const scene = new THREE.Scene();
  const requested = query.get('renderer');
  let canvas = originalCanvas, gpu;
  if (requested === 'webgpu' || requested === 'webgpu-direct') {
    try {
      const {webGPUView} = await import('./descent-webgpu.js');
      gpu = await webGPUView(canvas, requested === 'webgpu');
    } catch (error) {
      gpu = {reason:error.message};
    }
  }
  if (signal.aborted) {
    await gpu?.dispose?.();
    signal.throwIfAborted();
  }
  function replaceCanvas(next) {
    next.style.cssText = canvas.style.cssText;
    canvas.replaceWith(next);
    canvas = next;
  }
  if (gpu?.surface) replaceCanvas(gpu.surface);
  let renderer = gpu?.renderer ?? new THREE.WebGLRenderer({canvas, antialias:true});
  signal.addEventListener('abort', () => gpu?.renderer ? gpu.dispose() : renderer.dispose(), {once:true});
  function explainFallback(reason) {
    const message = document.createElement('p');
    message.textContent = 'WebGPU indisponible. La visite utilise WebGL2.';
    message.title = reason;
    status.before(message);
  }
  if (gpu?.reason) explainFallback(gpu.reason);
  async function loadScene() {
    if (query.has('pages')) {
      const {streamedDescent} = await import('./descent-pages.js');
      return streamedDescent(new URL(query.get('pages'), location.href), contact.scene_sha256, scene, signal, gpu?.prepare);
    }
    const visual = await content.file('visual');
    const gltf = await new GLTFLoader().parseAsync(visual, content.url.href);
    gpu?.prepare?.(gltf.scene);
    scene.add(gltf.scene);
  }
  const [engine, pages] = await Promise.all([descentEngine(contactBytes, signal), loadScene()]);
  signal.throwIfAborted();
  scene.background = new THREE.Color(0xafc4d3);
  scene.add(new THREE.HemisphereLight(0xfff4dd, 0x96a6ad, 2.3));
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.2);
  sun.position.set(-80, 140, 35);
  scene.add(sun);
  const marker = new THREE.Mesh(new THREE.CapsuleGeometry(.28, 1.2),
    new THREE.MeshStandardMaterial({color: 0xdb5b23}));
  scene.add(marker);
  const camera = new THREE.PerspectiveCamera(replay.vertical_fov_deg, 1, .1, 1600);
  const b = new THREE.Vector3(), aim = new THREE.Vector3();
  let route, tick, key = 0, firstContact, last, remainder, frame;
  let lost = false;
  const intervals = query.has('audit') ? [] : null;
  function draw() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height || lost) return;
    if (canvas.width !== width || canvas.height !== height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    const sample = engine.pose();
    marker.position.fromArray(sample);
    marker.quaternion.fromArray(sample, 3);
    while (key + 2 < route.camera.length && route.camera[key+1].tick < tick) key++;
    const from = route.camera[key], to = route.camera[key+1];
    const t = (tick-from.tick) / (to.tick-from.tick);
    camera.position.fromArray(from.eye).lerp(b.fromArray(to.eye), t);
    camera.lookAt(aim.fromArray(from.aim).lerp(b.fromArray(to.aim), t));
    pages?.update([sample[0], sample[1] - .88, sample[2]], camera.position.toArray());
    renderer.render(scene, camera);
  }
  function advance(now) {
    if (signal.aborted || lost) return;
    if (last !== undefined && tick < route.ticks) {
      intervals?.push(now-last);
      remainder += Math.min(0.25, (now-last)/1000);
    }
    last = now;
    while (tick < route.ticks && remainder >= 1/replay.tick_hz) {
      const surface = engine.advance();
      tick++;
      remainder -= 1/replay.tick_hz;
      if (surface >= 0 && !firstContact) {
        firstContact = {tick, surface: contact.shapes[surface].name, point: Array.from(engine.pose().subarray(7,10))};
      }
    }
    draw();
    if (tick < route.ticks || pages?.pending) frame = requestAnimationFrame(advance);
    else {
      status.textContent = firstContact
        ? 'Premier contact à ' + (firstContact.tick / replay.tick_hz).toLocaleString('fr-FR', {maximumFractionDigits:2}) + ' s.'
        : 'Trajectoire terminée sans contact.';
      const visualPages = pages?.snapshot();
      if (visualPages?.errors.length) status.textContent += ' Certaines pages détaillées sont indisponibles.';
      if (intervals) {
        const ordered = [...intervals].sort((a, b) => a-b);
        canvas.dataset.result = JSON.stringify({route:route.id, tick, firstContact, manifest:content.digest, visualPages,
          eye:camera.position.toArray(), aim:aim.toArray(), triangles:renderer.isWebGLRenderer ? renderer.info.render.triangles : undefined,
          backend:renderer.isWebGLRenderer ? 'webgl2' : 'webgpu', viewport:[canvas.width, canvas.height], frameIntervals:intervals.length,
          frameP95Ms:ordered[Math.ceil(ordered.length * .95) - 1]});
      }
    }
  }
  function startRoute() {
    cancelAnimationFrame(frame);
    route = replay.routes[select.selectedIndex];
    pages?.retry();
    engine.start(replay, route);
    key = tick = remainder = 0;
    if (intervals) intervals.length = 0;
    firstContact = last = undefined;
    delete canvas.dataset.result;
    status.textContent = 'Descente en cours.';
    frame = requestAnimationFrame(advance);
  }
  for (const r of replay.routes) select.add(new Option(routeNames[r.id] ?? r.id, r.id));
  const initial = replay.routes.find(r => r.id === query.get('route'));
  if (initial) select.value = initial.id;
  select.disabled = replayButton.disabled = false;
  select.onchange = startRoute;
  replayButton.form.onsubmit = e => { e.preventDefault(); startRoute(); };
  originalCanvas.addEventListener('webglcontextlost', e => {
    e.preventDefault(); lost = true; cancelAnimationFrame(frame);
    status.textContent = 'Affichage interrompu.';
  });
  originalCanvas.addEventListener('webglcontextrestored', () => {
    lost = false; last = undefined;
    if (!signal.aborted) frame = requestAnimationFrame(advance);
  });
  const resized = new ResizeObserver(() => { if (route && !signal.aborted) draw(); });
  if (gpu?.renderer) {
    gpu.lost.then(info => {
      if (signal.aborted || !gpu) return;
      cancelAnimationFrame(frame);
      resized.disconnect();
      const previous = gpu;
      gpu = null;
      previous.dispose().catch(error => console.warn(error));
      replaceCanvas(originalCanvas);
      try {
        renderer = new THREE.WebGLRenderer({canvas, antialias:true});
        renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
        camera.coordinateSystem = THREE.WebGLCoordinateSystem;
        camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
        camera.updateProjectionMatrix();
        explainFallback(info.message);
        last = undefined;
        resized.observe(canvas);
        frame = requestAnimationFrame(advance);
      } catch (error) {
        lost = true;
        select.disabled = replayButton.disabled = true;
        status.textContent = error.message;
        status.dataset.failed = 'true';
      }
    });
  }
  resized.observe(canvas);
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame); resized.disconnect();
  }, {once:true});
  startRoute();
}
const controller = new AbortController();
addEventListener('pagehide', () => controller.abort(), {once:true});
visit(controller.signal).catch(error => {
  if (controller.signal.aborted) return;
  controller.abort();
  status.textContent = error.message;
  status.dataset.failed = 'true';
});
