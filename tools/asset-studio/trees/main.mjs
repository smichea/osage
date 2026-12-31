// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: LicenseRef-osage-AGPL-3.0-or-later-with-exceptions

import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {treeGLB} from '../../../crates/osage-procedural/web/tree-export.mjs';
import {tree, treeBlade} from '../../../assets/procedural/trees/web/tree.mjs';
import {flowerHead, seasonalGreen} from '../../../assets/procedural/trees/web/flowers.mjs';
import {habits} from '../../../assets/procedural/trees/web/habit.mjs';
import {editor} from './editor.mjs';
import {librarySchemas} from './library.mjs';
import {validSeed, views, wound, years} from './recipe.mjs';

window.arborReady = false;
const $ = id => document.getElementById(id);
const state = {schema: 'osage.tree/1', species: 'birch', seed: 1253, detail: matchMedia('(max-width: 850px)').matches ? 0 : 1,
  history: [wound], year: 0, view: 'tree'};
const number = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 2});
const canvas = $('scene');

function message(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function fileName() {
  return 'osage-' + (state.origin ? state.origin.id + '-' : '') + state.species + '-' + state.seed + '-an' + state.year +
    (state.dna?.bloom || state.dna?.life ? '-' + (state.dna.bloom ?? state.dna.life).season : '');
}

function dispose(root) {
  const resources = new Set();
  root.traverse(node => {
    if (!node.isMesh) return;
    if (node.isInstancedMesh) resources.add(node);
    resources.add(node.geometry);
    for (const material of [node.material].flat()) {
      resources.add(material);
      for (const value of Object.values(material)) if (value?.isTexture) resources.add(value);
    }
  });
  root.removeFromParent();
  for (const resource of resources) resource.dispose();
}

function specimen() {
  if (state.view === 'flower') {
    const geometry = flowerHead(state.dna.bloom, 1);
    return new T.Mesh(geometry, new T.MeshStandardMaterial({roughness: .78, side: T.DoubleSide, vertexColors: true}));
  }
  const geometry = treeBlade(state, 2);
  if (state.dna?.frond) {
    // Show one leaflet, or the whole blade in a fan. Instance length
    // varies with its address, so label this as a shape study.
    const width = {palm: .11, fern: .28, fan: 1.12}[state.species];
    geometry.scale(width, 1, 1);
  }
  const material = new T.MeshStandardMaterial({
    color: state.dna?.bloom || state.dna?.life ? seasonalGreen(state.dna) : state.dna?.green ?? habits[state.species].green, roughness: .75, side: T.DoubleSide, vertexColors: geometry.hasAttribute('color'),
  });
  return new T.Mesh(geometry, material);
}

function triangleCount(model) {
  let total = 0;
  model.traverseVisible(node => {
    if (!node.isMesh) return;
    const g = node.geometry;
    total += (g.index ?? g.attributes.position).count / 3 * (node.isInstancedMesh ? node.count : 1);
  });
  return total;
}

function start() {
  const renderer = new T.WebGLRenderer({canvas, alpha: true, antialias: true});
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NeutralToneMapping;
  Object.assign(renderer.shadowMap, {enabled: true, type: T.PCFShadowMap, autoUpdate: false});

  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, .001, 100);
  const controls = new OrbitControls(camera, canvas);
  controls.minZoom = .32;
  controls.maxZoom = 15;
  controls.rotateSpeed = .72;
  const sun = new T.DirectionalLight(0xffedce, 3.2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1536, 1536);
  sun.shadow.radius = 3.5;
  sun.shadow.bias = -.00012;
  const rim = new T.DirectionalLight(0xffefcf, 1.35);
  rim.position.set(.5, .7, -1);
  const sky = new T.HemisphereLight(0xe4f2ff, 0xdbc7a8, 1.8);
  const ground = new T.Mesh(new T.PlaneGeometry(1, 1),
    new T.ShadowMaterial({color: 0x203826, opacity: .31, depthWrite: false}));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(sun, sun.target, rim, sky, ground);

  // Retain a single tree and its isolated blade between views. Orbit,
  // pan and zoom only change the camera. The shadow map stays valid.
  let treeModel, leafModel, model, bounds;
  let frameWidth, frameHeight, home, direction;
  let frame = 0, dirty = true, recenter = true, lost = false;
  let exporting = false;
  let width = 0, height = 0;

  function wholeTree() {
    if (!treeModel) {
      const {species, seed, detail, year, history, dna, origin} = state;
      treeModel = tree(species, seed, detail, history, year, dna);
      if (origin) treeModel.userData.origin = origin;
    }
    return treeModel;
  }

  function prepare() {
    const {view, seed} = state;
    const close = view === 'trunk', single = view === 'leaf' || view === 'flower';
    model?.removeFromParent();
    if (single) {
      leafModel ??= specimen();
      model = leafModel;
    } else {
      model = wholeTree();
      for (const mesh of model.children) if (mesh.isInstancedMesh) mesh.visible = view === 'tree' && mesh.count > 0;
    }
    scene.add(model);
    bounds = new T.Box3().setFromObject(model);
    const size = bounds.getSize(new T.Vector3());
    if (!Number.isFinite(size.length()) || bounds.isEmpty()) throw Error('Invalid model bounds');
    home = bounds.getCenter(new T.Vector3());
    direction = new T.Vector3(.32, .13, 1);
    // The full envelope, including the hidden canopy, keeps a common
    // reference frame for the tree and its bare branch structure.
    frameWidth = 1.13 * Math.max(size.x, size.z);
    frameHeight = 1.13 * (size.y + .08 * frameWidth);
    controls.maxPolarAngle = Math.PI / 2 - .01;
    if (single) {
      if (view === 'flower') {
        direction.set(.22, .58, 1);
        frameWidth = frameHeight = 1.12 * size.length();
      } else {
        direction.set(-.16, .08, 1);
        frameWidth = 1.27 * (size.x + .16 * size.z);
        frameHeight = 1.21 * (size.y + .08 * size.z);
      }
      controls.maxPolarAngle = Math.PI - .01;
    } else if (close) {
      const {focus, radius} = model.getObjectByName('trunk').userData;
      home.fromArray(focus);
      direction.set(0, 0, 1);
      frameHeight = Math.max(.94, 3.3 * radius);
      frameWidth = Math.max(.6, 2.45 * radius);
      controls.maxPolarAngle = Math.PI - .01;
    }
    const span = Math.max(size.x, size.y, size.z);
    ground.visible = !single && !close;
    ground.scale.setScalar(span * 25);
    const lit = close ? frameHeight * 1.8 : size.length() * .56;
    sun.target.position.copy(home);
    sun.position.set(-.85, close ? .58 : 1.25, close ? .93 : .66)
      .normalize().multiplyScalar(2 * span).add(home);
    Object.assign(sun.shadow.camera, {left: -lit, right: lit, top: lit, bottom: -lit,
      near: .001, far: span * 4});
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.normalBias = lit * .001;
    renderer.shadowMap.needsUpdate = true;

    const metric = view === 'flower' ? 'Forme de la fleur' : single && state.dna?.frond ? 'Forme normalisée'
      : single ? number.format(size.y * 100) + ' cm'
      : close ? 'À 1,80 m du sol' : number.format(size.y) + ' m';
    const width = single || close ? '' : ' × ' + number.format(size.x) + ' m';
    $('stats').textContent = metric + width + ' · ' + number.format(triangleCount(model)) + ' triangles';
    if (view === 'tree' && state.dna?.bloom) {
      const heads = model.getObjectByName('flowers')?.count ?? 0;
      $('stats').textContent += ' · ' + number.format(heads) + (heads > 1 ? ' fleurs' : ' fleur');
    }
    canvas.setAttribute('aria-label', $('title').textContent + ' · ' + $(view).textContent +
      ' · graine ' + seed + ' · ' + metric);
  }

  function fit() {
    const aspect = canvas.clientWidth / canvas.clientHeight;
    const h = Math.max(frameHeight, frameWidth / aspect) / 2;
    const distance = bounds.getSize(new T.Vector3()).length() * 2;
    Object.assign(camera, {left: -h * aspect, right: h * aspect, top: h, bottom: -h,
      far: distance * 3, near: .001, zoom: 1});
    if (state.view === 'trunk') {
      // Keep low branches between the observer and the wound out of frame.
      const radius = model.getObjectByName('trunk').userData.radius;
      camera.near = Math.max(.001, distance - 1.65 * radius);
    }
    camera.position.copy(direction).normalize().multiplyScalar(distance).add(home);
    controls.target.copy(home);
    camera.updateProjectionMatrix();
    controls.update();
  }

  function render() {
    try {
      if (lost || !canvas.clientWidth || !canvas.clientHeight) return;
      if (dirty) prepare();
      if (recenter) fit();
      renderer.render(scene, camera);
      if (renderer.getContext().isContextLost()) return;
      if (dirty) message('');
      recenter = dirty = false;
      window.arborReady = true;
      $('export').disabled = false;
      $('glb').disabled = exporting;
    } catch (error) {
      console.error(error);
      message('Impossible de dessiner ce modèle. Essayez un autre réglage.', true);
    } finally {
      frame = 0;
    }
  }

  function draw() {
    window.arborReady = false;
    if (!frame && !lost) frame = requestAnimationFrame(render);
  }

  function update(patch, reset = false) {
    const previous = {...state};
    Object.assign(state, patch);
    if (!state.dna?.bloom && state.view === 'flower') state.view = 'tree';
    const change = previous.species !== state.species || previous.seed !== state.seed || previous.dna !== state.dna;
    if ((change || previous.view !== state.view) && leafModel) {
      dispose(leafModel);
      leafModel = null;
    }
    if (treeModel && (change || previous.detail !== state.detail || previous.year !== state.year)) {
      dispose(treeModel);
      treeModel = null;
    }
    if (!treeModel && !leafModel) model = null;
    const sameFrame = view => view === 'structure' ? 'tree' : view;
    recenter ||= reset || change || sameFrame(previous.view) !== sameFrame(state.view);
    dirty = true;
    $('export').disabled = true;
    $('glb').disabled = true;
    $('seed').value = state.seed;
    panel.refresh();
    $('leaf').textContent = state.species === 'fan' ? 'Éventail' : state.species === 'fern' ? 'Pinnule'
      : state.species === 'palm' ? 'Foliole' : 'Feuille';
    $('title').textContent = document.body.classList.contains('blooming') && state.origin
      ? state.origin.name : $(state.species).title || $(state.species).textContent;
    $('history').hidden = state.view !== 'trunk';
    const chosen = [state.species, state.view, (state.dna?.bloom ?? state.dna?.life)?.season, 'detail' + state.detail,
      Object.keys(years).find(key => years[key] === state.year)];
    for (const button of document.querySelectorAll('#species button,.segment button')) {
      button.setAttribute('aria-pressed', String(chosen.includes(button.id)));
    }
    for (const button of $('quality').children) button.disabled = ['leaf', 'flower'].includes(state.view);
    $('description').textContent = state.view === 'flower' ? 'Fleur isolée et agrandie, visible en toute saison.'
      : state.view === 'leaf' ? 'Spécimen isolé au niveau de détail 2.'
      : state.view === 'trunk' ? 'Comparez la même blessure à 1,80 m du sol, de face.'
      : state.detail ? 'Géométrie fine pour observer les branches et l’écorce.' : 'Géométrie allégée pour une exploration plus fluide.';
    message('Préparation du modèle…');
    draw();
  }

  controls.addEventListener('change', draw);
  const panel = editor(state, update);
  for (const view of views) $(view).onclick = () => update({view});
  for (const [id, year] of Object.entries(years)) $(id).onclick = () => update({year});
  for (const detail of [0, 1]) $('detail' + detail).onclick = () => update({detail});
  $('nextSeed').onclick = () => update({seed: (state.seed + 1) >>> 0});
  $('seed').onchange = e => {
    const seed = e.target.valueAsNumber;
    if (validSeed(seed)) update({seed});
    else {
      e.target.value = state.seed;
      message('Choisissez un entier entre 0 et 4 294 967 295.', true);
    }
  };
  $('seed').onkeydown = event => {
    if (event.key === 'Enter') event.target.blur();
  };
  $('zoomIn').onclick = () => controls.dollyIn(.8);
  $('zoomOut').onclick = () => controls.dollyOut(.8);
  $('left').onclick = () => controls.rotateLeft(Math.PI / 10);
  $('right').onclick = () => controls.rotateLeft(-Math.PI / 10);
  $('reset').onclick = () => {
    recenter = true;
    draw();
  };
  canvas.ondblclick = () => $('reset').click();
  canvas.onkeydown = e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const id = {ArrowLeft: 'left', ArrowRight: 'right', '+': 'zoomIn', '-': 'zoomOut', Home: 'reset'}[e.key];
    if (id) {
      e.preventDefault();
      $(id).click();
    }
  };

  $('export').onclick = () => {
    download(new Blob([JSON.stringify(state, null, 2)], {type: 'application/json'}), fileName() + '.json');
  };
  $('glbMode').onchange = () => {
    $('glbNote').hidden = $('glbMode').value !== 'portable';
  };
  $('glb').onclick = async () => {
    const mode = $('glbMode').value;
    const name = fileName() + '-d' + state.detail + '-' + mode + '.glb';
    exporting = $('glb').disabled = $('glbMode').disabled = true;
    message('Export de l’arbre entier en cours…');
    try {
      const bytes = await treeGLB(wholeTree(), mode);
      download(new Blob([bytes], {type: 'model/gltf-binary'}), name);
      if (!dirty) message('');
    } catch (error) {
      console.error(error);
      message('Export GLB impossible. Essayez le format compact ou le niveau léger.', true);
    } finally {
      exporting = $('glbMode').disabled = false;
      $('glb').disabled = dirty;
    }
  };
  $('open').onclick = () => $('file').click();
  $('file').onchange = async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 4 * 1024 ** 2) throw Error('Oversize tree input');
      const data = JSON.parse(await file.text());
      if (file.size > 16384 && !librarySchemas.includes(data?.schema)) throw Error('Oversize tree recipe');
      panel.open(data);
    } catch {
      message('Fichier incompatible. Choisissez une recette Osage ou un catalogue ADN au format JSON.', true);
    }
  };

  function resize() {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const density = Math.min(window.devicePixelRatio || 1, 1.75);
    if (canvas.clientWidth === width && canvas.clientHeight === height && density === renderer.getPixelRatio()) return;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setDrawingBufferSize(width, height, density);
    recenter = true;
    draw();
  }
  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
    window.arborReady = false;
    message('Le rendu 3D a été interrompu.', true);
  });
  canvas.addEventListener('webglcontextrestored', () => {
    lost = false;
    dirty = true;
    renderer.shadowMap.needsUpdate = true;
    draw();
  });
  new ResizeObserver(resize).observe(canvas);
  resize();
  panel.start();
}

try {
  start();
} catch (error) {
  console.error(error);
  message('Cet atelier nécessite un navigateur avec WebGL 2.', true);
}
