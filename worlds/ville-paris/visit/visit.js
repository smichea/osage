// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const byId = id => document.getElementById(id);
const canvas = byId('scene');
const loading = byId('loading');
const play = byId('play');
const timeline = byId('timeline');
const shot = byId('shot');
const doorButton = byId('door');
const doorStatus = byId('door-state');
const stops = Array.from(document.querySelectorAll('#stops button'));
const duration = 60;
const params = new URLSearchParams(location.search);
const requestedTime = Number(params.get('t'));
let seconds = Number.isFinite(requestedTime) ? THREE.MathUtils.clamp(requestedTime, 0, duration) : 0;
let playing = false;
let currentChapter = -1;
let ready = false;
let dirty = true;
let walking = false;
const keys = new Set();

// Each shot follows the local, metre-based geometry of fixtures/make_sector.py.
// Chapter cuts avoid a camera path through solid bridge decks or building walls.
const chapters = [
  {start: 0, title: 'La Seine · vue aérienne', keys: [
    [0, [-234, 600, 330], [65, 55, -167]],
    [7, [-153, 240, 218], [50, 48, -145]],
    [14, [-77, 64, 112], [42, 33, -120]]]},
  {start: 14, title: 'Tablier supérieur · métro', keys: [
    [14, [-47, 38, 55], [22, 16, -7]],
    [20, [-49, 23, 17], [23, 16, -2]],
    [23.5, [-46, 19.6, 1.8], [39, 16.8, 0]],
    [28, [-22, 18.2, 1.8], [67, 16.7, 0]]],
   walk: {eye: [-26, 17.72, 1.9], target: [5, 17.45, 1.9], x: [-115, 115], z: [-2.6, 2.6]}},
  {start: 28, title: 'Tablier inférieur · chaussée', keys: [
    [28, [-46, 12.8, 26], [-10, 10.6, 1]],
    [32, [-41, 10.3, 9.5], [-4, 10.0, 1.3]],
    [37, [-20, 9.75, 6.1], [28, 10.3, 0.6]],
    [44, [15, 9.75, 6.1], [64, 10.3, 0.6]]],
   walk: {eye: [-25, 9.72, 6.2], target: [6, 9.8, 5.6], x: [-115, 115], z: [4, 11]}},
  {start: 44, title: 'Grenelle · porte partagée', keys: [
    [44, [159, 18, -32], [189, 14, -67]],
    [50, [176, 10.8, -40], [184.664, 9, -57]],
    [55, [187.664, 6.6, -47], [184.664, 6.3, -56.75]]],
   walk: {x: [164, 212], z: [-55, -44]}}
];
const panoramaHint = 'Faites glisser la vue pour regarder autour du pont. Utilisez la molette pour zoomer.';
const walkingHint = 'Faites glisser pour regarder. Cliquez dans la vue puis marchez avec ZQSD, WASD ou les flèches.';

function togglePlay(value) {
  playing = value;
  play.textContent = value ? 'Pause' : seconds >= duration ? 'Revoir le parcours' : 'Lire le parcours';
  play.setAttribute('aria-pressed', String(value));
}

function setTime(value) {
  seconds = THREE.MathUtils.clamp(value, 0, duration);
  timeline.value = String(seconds);
  const elapsed = Math.floor(seconds);
  byId('time').value = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0') + ' / 1:00';
  const chapter = chapters.findLastIndex(ch => seconds >= ch.start);
  if (chapter !== currentChapter) {
    currentChapter = chapter;
    shot.textContent = chapters[chapter].title;
    byId('interaction').hidden = chapter !== 3;
    byId('tip').textContent = chapter === 0 ? panoramaHint : walkingHint;
    stops.forEach((button, index) => button.setAttribute('aria-current', String(index === chapter)));
  }
  drawTourPose();
  walking = false;
  controls.enabled = true;
  dirty = true;
}

let renderer, camera, controls, scene;
let doorLeaf, doorSpec, openAngle = 0;
let doorState = null, lastStateRequest = 0, writePending = false;
const first = new THREE.Vector3(), second = new THREE.Vector3();

function drawTourPose() {
  const frames = chapters[currentChapter].keys;
  const next = frames.findIndex((frame, i) => i > 0 && frame[0] >= seconds);
  const b = next < 0 ? frames.length - 1 : next;
  const a = Math.max(0, b - 1);
  const blend = THREE.MathUtils.clamp((seconds - frames[a][0]) / (frames[b][0] - frames[a][0] || 1), 0, 1);
  camera.position.lerpVectors(first.fromArray(frames[a][1]), second.fromArray(frames[b][1]), blend);
  controls.target.lerpVectors(first.fromArray(frames[a][2]), second.fromArray(frames[b][2]), blend);
  controls.update();
}

// The fixture reuses roof, window and beam primitives thousands of times.
// Batch identical geometry/material pairs to retain the detail at street level.
function instanceDistrict(root) {
  const batches = new Map();
  root.updateMatrixWorld(true);
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    const key = mesh.geometry.uuid + '/' + mesh.material.uuid;
    if (!batches.has(key)) batches.set(key, {source: mesh, matrices: []});
    batches.get(key).matrices.push(mesh.matrixWorld);
  });
  for (const {source, matrices} of batches.values()) {
    const batch = new THREE.InstancedMesh(source.geometry, source.material, matrices.length);
    matrices.forEach((matrix, i) => batch.setMatrixAt(i, matrix));
    batch.computeBoundingSphere();
    scene.add(batch);
  }
}

function installDoor(spec) {
  const frame = new THREE.Group();
  frame.position.fromArray(spec.hinge);
  scene.add(frame);
  doorLeaf = new THREE.Group();
  frame.add(doorLeaf);
  for (const part of spec.parts) {
    const [red, green, blue] = part.rgb;
    const color = new THREE.Color().setRGB(red / 255, green / 255, blue / 255, THREE.SRGBColorSpace);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...part.size), new THREE.MeshStandardMaterial({color}));
    mesh.position.fromArray(part.center);
    (part.leaf ? doorLeaf : frame).add(mesh);
  }
}

function showState(state) {
  if (state.id !== doorSpec.id || typeof state.open !== 'boolean' || !Number.isSafeInteger(state.revision)) {
    throw new Error('État de porte invalide');
  }
  doorState = state;
  openAngle = state.open ? THREE.MathUtils.degToRad(doorSpec.angle_deg) : 0;
  doorButton.textContent = state.open ? 'Fermer la porte' : 'Ouvrir la porte';
  doorButton.disabled = writePending;
  const label = 'Porte ' + (state.open ? 'ouverte' : 'fermée') + ' · révision ' + state.revision;
  if (doorStatus.textContent !== label) doorStatus.textContent = label;
  dirty = true;
}

async function syncDoor(write = false) {
  if (writePending || (write && !doorState)) return;
  if (write) writePending = true;
  const request = ++lastStateRequest;
  if (write) doorButton.disabled = true;
  try {
    const options = {cache: 'no-store', signal: AbortSignal.timeout(5000)};
    if (write) {
      options.method = 'POST';
      options.headers = {'Content-Type': 'application/json'};
      options.body = JSON.stringify({open: !doorState.open});
    }
    const response = await fetch(write ? '/door' : '/state', options);
    if (!response.ok) throw new Error(String(response.status));
    const state = await response.json();
    if (request === lastStateRequest) showState(state);
  } catch {
    if (request === lastStateRequest) {
      doorStatus.textContent = 'Connexion à la porte interrompue · nouvelle tentative en cours';
      doorState = null;
      doorButton.disabled = true;
    }
  } finally {
    if (write) {
      writePending = false;
      doorButton.disabled = !doorState;
    }
  }
}

function walk(dt) {
  const spot = chapters[currentChapter].walk;
  if (!spot || keys.size === 0) return;
  if (!walking) {
    togglePlay(false);
    camera.position.fromArray(spot.eye);
    controls.target.fromArray(spot.target);
    controls.update();
    controls.enabled = false;
    walking = true;
  }
  const forward = Number(keys.has('w') || keys.has('z') || keys.has('arrowup')) - Number(keys.has('s') || keys.has('arrowdown'));
  const right = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('q') || keys.has('arrowleft'));
  const dir = first.subVectors(controls.target, camera.position);
  dir.y = 0;
  dir.normalize();
  const side = second.crossVectors(dir, camera.up).normalize();
  dir.multiplyScalar(forward).addScaledVector(side, right).normalize().multiplyScalar(4 * dt);
  dir.x = THREE.MathUtils.clamp(camera.position.x + dir.x, ...spot.x) - camera.position.x;
  dir.z = THREE.MathUtils.clamp(camera.position.z + dir.z, ...spot.z) - camera.position.z;
  camera.position.add(dir);
  controls.target.add(dir);
  controls.update();
  dirty = true;
}

async function start() {
  renderer = new THREE.WebGLRenderer({canvas, antialias: true, powerPreference: 'low-power'});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xc8dde3);
  scene.fog = new THREE.FogExp2(0xd2e0dc, .00075);
  camera = new THREE.PerspectiveCamera(53, 1, .12, 4600);
  controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.minDistance = 1.4;
  controls.maxDistance = 1100;
  controls.maxPolarAngle = Math.PI * .965;
  controls.addEventListener('change', () => {dirty = true;});
  controls.addEventListener('start', () => {togglePlay(false); walking = false;});
  scene.add(new THREE.HemisphereLight(0xeaf4ff, 0xc7b79d, 1.95));
  const sun = new THREE.DirectionalLight(0xffedcf, 2.0);
  sun.position.set(-110, 145, 93);
  scene.add(sun);

  const [model, spec] = await Promise.all([
    new GLTFLoader().loadAsync('/assets/bir-hakeim.glb'),
    fetch('/door.json').then(response => {
      if (!response.ok) throw new Error('porte ' + response.status);
      return response.json();
    })
  ]);
  doorSpec = spec;
  chapters[3].keys.push([duration, spec.eye, spec.target]);
  chapters[3].walk.eye = [spec.eye[0], 5.92, spec.eye[2]];
  chapters[3].walk.target = [spec.target[0], 5.92, spec.target[2]];
  instanceDistrict(model.scene);
  installDoor(spec);
  function resize() {
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    camera.aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  setTime(seconds);
  togglePlay(params.get('play') === '1' && seconds < duration);
  play.disabled = false; timeline.disabled = false;
  stops.forEach(button => button.disabled = false);
  shot.hidden = false;
  ready = true;
  loading.hidden = true;
  let previous = performance.now();
  function frame(now) {
    const elapsed = Math.max(0, (now - previous) / 1000);
    previous = now;
    if (!document.hidden) {
      if (playing) {
        setTime(seconds + elapsed);
        if (seconds >= duration) togglePlay(false);
      }
      walk(Math.min(elapsed, .12));
      if (Math.abs(openAngle - doorLeaf.rotation.y) > .0001) {
        doorLeaf.rotation.y = THREE.MathUtils.damp(doorLeaf.rotation.y, openAngle, 12, Math.min(elapsed, .15));
        dirty = true;
      }
      if (dirty) {renderer.render(scene, camera); dirty = false;}
    }
    requestAnimationFrame(frame);
  }
  document.addEventListener('visibilitychange', () => {previous = performance.now(); keys.clear();});
  requestAnimationFrame(frame);
  async function poll() {
    await syncDoor();
    window.setTimeout(poll, document.hidden ? 4000 : 900);
  }
  poll();
}

play.addEventListener('click', () => {
  if (seconds >= duration || walking) setTime(seconds >= duration ? 0 : seconds);
  togglePlay(!playing);
});
timeline.addEventListener('input', () => {setTime(Number(timeline.value)); togglePlay(false);});
for (const button of stops) button.addEventListener('click', () => {setTime(Number(button.dataset.start)); togglePlay(false);});
doorButton.addEventListener('click', () => syncDoor(true));
canvas.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if (ready && currentChapter > 0 && ['w','z','s','a','q','d','arrowup','arrowdown','arrowleft','arrowright'].includes(key)) {
    event.preventDefault(); keys.add(key);
  }
});
canvas.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
canvas.addEventListener('blur', () => keys.clear());
let lookPointer = null;
canvas.addEventListener('pointerdown', event => {
  if (!walking || lookPointer !== null) return;
  lookPointer = event.pointerId;
  canvas.setPointerCapture(lookPointer);
});
canvas.addEventListener('pointermove', event => {
  if (!walking || event.pointerId !== lookPointer) return;
  const angles = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
  angles.y -= event.movementX * .004;
  angles.x = THREE.MathUtils.clamp(angles.x - event.movementY * .004, -1.4, 1.4);
  camera.quaternion.setFromEuler(angles);
  camera.getWorldDirection(first);
  controls.target.copy(camera.position).addScaledVector(first, 8);
  dirty = true;
});
canvas.addEventListener('lostpointercapture', () => {lookPointer = null;});
start().catch(error => {
  loading.textContent = 'Impossible d’afficher la maquette 3D. Vérifiez WebGL et rechargez la page.';
  console.error(error);
});
