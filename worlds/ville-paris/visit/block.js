// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const byId = id => document.getElementById(id);
const canvas = byId('district');
const duration = 20;
const params = new URLSearchParams(location.search);
const featuredId = 'BATIMENT0000000241922974';

// WGS84 tangent-plane scales at the bridge in metres per radian. East is +X,
// north is -Z and metres above the common display plane are +Y.
const origin = [2.28755943222, 48.8557191467];
const radian = Math.PI / 180;
const latitude = origin[1] * radian;
const eccentricity2 = 6.6943799901413165e-3;
const normal = Math.sqrt(1 - eccentricity2 * Math.sin(latitude) ** 2);
const eastScale = 6378137 / normal * Math.cos(latitude) * radian;
const northScale = 6378137 * (1 - eccentricity2) / normal ** 3 * radian;

function local(point) {
  return new THREE.Vector2((point[0] - origin[0]) * eastScale, (point[1] - origin[1]) * northScale);
}

function shapeFrom(rings) {
  const shape = new THREE.Shape(rings[0].map(local));
  shape.holes = rings.slice(1).map(ring => new THREE.Path(ring.map(local)));
  return shape;
}

function polygonParts(geometry) {
  return geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
}

async function load(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path + ' (' + response.status + ')');
  return response.json();
}

async function main() {
  const [block, bridge] = await Promise.all([load('/reference/block.geojson'), load('/reference/bridge.geojson')]);
  const renderer = new THREE.WebGLRenderer({canvas, antialias:true, powerPreference:'low-power'});
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.5));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe3ece5);
  const sw = local(block.bounds.slice(0,2));
  const ne = local(block.bounds.slice(2));
  renderer.clippingPlanes = [
    new THREE.Plane(new THREE.Vector3(1,0,0), -sw.x),
    new THREE.Plane(new THREE.Vector3(-1,0,0), ne.x),
    new THREE.Plane(new THREE.Vector3(0,0,-1), -sw.y),
    new THREE.Plane(new THREE.Vector3(0,0,1), ne.y)
  ];
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(ne.x - sw.x, ne.y - sw.y),
    new THREE.MeshBasicMaterial({color:0xf1e9d8}));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((sw.x + ne.x) / 2, -.1, -(sw.y + ne.y) / 2);
  scene.add(ground);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x87928e, 1.65));
  const sunlight = new THREE.DirectionalLight(0xfff0d1, 1.8);
  sunlight.position.set(-160, 230, 105);
  scene.add(sunlight);
  const water = new THREE.MeshBasicMaterial({color:0x7eb4ba});
  const bridgeFill = new THREE.MeshBasicMaterial({color:0x376c5e});
  const wall = new THREE.MeshStandardMaterial({color:0xc0b292});
  const highlight = new THREE.MeshStandardMaterial({color:0xb94e2f});
  const low = new THREE.MeshBasicMaterial({color:0xb1a68c});
  const roofEdges = new THREE.LineBasicMaterial({color:0x766c58});
  const roads = new THREE.LineBasicMaterial({color:0x7c8178});
  const site = new Map();
  const surfaces = [];
  let selected = null;

  function fill(rings, material, height = 0, offset = 0) {
    const shape = shapeFrom(rings);
    const geometry = height > 0 ?
      new THREE.ExtrudeGeometry(shape, {depth:height, bevelEnabled:false}) : new THREE.ShapeGeometry(shape);
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry,material);
    mesh.position.y = offset;
    scene.add(mesh);
    return mesh;
  }
  function line(points, height, material) {
    const vertices = points.map(point => {
      const xy = local(point);
      return new THREE.Vector3(xy.x, height, -xy.y);
    });
    scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(vertices),material));
  }

  for (const f of block.features) {
    const type = f.properties.layer;
    if (type === 'surface_hydrographique') {
      for (const rings of polygonParts(f.geometry)) fill(rings,water,0,.02);
    } else if (type === 'troncon_de_route') {
      const segments = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.coordinates;
      for (const segment of segments) line(segment,.4,roads);
    } else if (type === 'batiment') {
      const height = f.properties.hauteur ?? 0;
      const meshes = [], box = new THREE.Box3();
      for (const rings of polygonParts(f.geometry)) {
        const mesh = fill(rings,height > 0 ? wall : low,height,.16);
        mesh.userData.id = f.id;
        surfaces.push(mesh); meshes.push(mesh);
        box.expandByObject(mesh);
        for (const ring of rings) line(ring,height + .21,roofEdges);
      }
      site.set(f.id,{f,meshes,centre:box.getCenter(new THREE.Vector3())});
    }
  }
  for (const rings of polygonParts(bridge.geometry)) fill(rings,bridgeFill,0,.25);

  const landmark = block.features.find(f => f.properties.layer === 'poi');
  const ring = polygonParts(landmark.geometry)[0][0];
  const centre = new THREE.Box2().setFromPoints(ring.map(local)).getCenter(new THREE.Vector2());
  const poi = new THREE.Vector3(centre.x, site.get(featuredId).f.properties.hauteur + 2, -centre.y);
  const bridgeAnchor = new THREE.Vector3(0,1,0);
  const bridgeLabel = byId('bridge-label'), poiLabel = byId('poi-label');
  const fly = byId('fly'), progress = byId('progress');
  const camera = new THREE.OrthographicCamera(-200,200,200,-200,.1,2800);
  const controls = new OrbitControls(camera,canvas);
  controls.enablePan = true;
  controls.minZoom = .5;
  controls.maxZoom = 14;
  controls.maxPolarAngle = Math.PI * .46;
  let playing = false;
  let time = 0;
  let dirty = true;
  controls.addEventListener('change', () => {dirty = true;});
  controls.addEventListener('start', () => {play(false);});

  function select(id) {
    if (selected) {
      const prior = site.get(selected);
      for (const mesh of prior.meshes) mesh.material = prior.f.properties.hauteur > 0 ? wall : low;
    }
    selected = id;
    const entry = site.get(id), p = entry.f.properties;
    for (const mesh of entry.meshes) mesh.material = highlight;
    byId('name').textContent = id === featuredId ? 'Bâtiment au repère de la Maison de la Culture du Japon' :
      'Bâtiment de Grenelle · ' + p.usage_1;
    const format = n => n.toLocaleString('fr-FR',{maximumFractionDigits:2});
    const height = p.hauteur == null ? 'Hauteur non renseignée' : 'Hauteur IGN ' + format(p.hauteur) + ' m';
    const accuracy = p.precision_altimetrique > 0 ? ' · précision altimétrique indiquée ' + format(p.precision_altimetrique) + ' m' : '';
    byId('measure').textContent = height + accuracy + ' · ' + (p.methode_d_acquisition_altimetrique ?? 'Méthode non renseignée') + ' · ' + id;
    dirty = true;
  }

  const target = site.get(featuredId).centre;
  const tour = [
    {s:0, aim:[15,0,23], offset:[-146,520,160], zoom:1},
    {s:7, aim:[55,3,52], offset:[-180,290,170], zoom:1.35},
    {s:14, aim:[target.x - 13,8,target.z - 9], offset:[-150,210,145], zoom:2.6},
    {s:20, aim:[target.x,target.y,target.z], offset:[-95,165,105], zoom:5}
  ];
  const a = new THREE.Vector3(), b = new THREE.Vector3();
  function pose(seconds) {
    time = THREE.MathUtils.clamp(seconds,0,duration);
    const hi = tour.findIndex((p,i) => i > 0 && p.s >= time);
    const right = tour[hi < 0 ? tour.length-1 : hi], left = tour[(hi < 0 ? tour.length-1 : hi)-1];
    let weight = (time-left.s) / (right.s-left.s);
    weight = weight*weight*(3-2*weight);
    controls.target.lerpVectors(a.fromArray(left.aim),b.fromArray(right.aim),weight);
    camera.position.lerpVectors(a.fromArray(left.offset),b.fromArray(right.offset),weight).add(controls.target);
    camera.zoom = THREE.MathUtils.lerp(left.zoom,right.zoom,weight);
    camera.updateProjectionMatrix(); controls.update();
    progress.value = String(time);
    byId('clock').value = Math.floor(time) + ' / 20 s';
    dirty = true;
  }
  function play(value) {
    playing = value;
    fly.textContent = playing ? 'Pause' : time >= duration ? 'Revoir le survol' : 'Survoler l’îlot';
    fly.setAttribute('aria-pressed',String(value));
  }

  function resize() {
    const width = canvas.clientWidth, height = Math.max(1,canvas.clientHeight);
    renderer.setSize(width,height,false);
    const half = Math.max(215,185*height/width);
    camera.left = -half*width/height;
    camera.right = -camera.left;
    camera.top = half; camera.bottom = -half;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(canvas);
  resize();
  select(featuredId);
  const requested = Number(params.get('t'));
  pose(Number.isFinite(requested) ? requested : 0);
  play(params.get('play') === '1' && time < duration);
  fly.addEventListener('click', () => {
    if (time >= duration) pose(0);
    select(featuredId); play(!playing);
  });
  progress.addEventListener('input', () => {select(featuredId); pose(Number(progress.value)); play(false);});
  byId('plan').addEventListener('click', () => {
    play(false); controls.target.set((sw.x+ne.x)/2,0,-(sw.y+ne.y)/2);
    camera.position.copy(controls.target).add(new THREE.Vector3(0,500,.01));
    camera.zoom = 1; camera.updateProjectionMatrix(); controls.update();
    dirty = true;
  });
  byId('focus').addEventListener('click', () => {
    play(false);
    if (selected === featuredId) {pose(duration); play(false); return;}
    const p = site.get(selected).centre;
    controls.target.copy(p); camera.position.copy(p).add(new THREE.Vector3(-95,165,105));
    camera.zoom = 5; camera.updateProjectionMatrix(); controls.update();
  });

  const picker = new THREE.Raycaster();
  let down = null;
  canvas.addEventListener('pointerdown', e => {down = [e.clientX,e.clientY];});
  canvas.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX-down[0],e.clientY-down[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    picker.setFromCamera(new THREE.Vector2((e.clientX-r.left)/r.width*2-1,-(e.clientY-r.top)/r.height*2+1),camera);
    const hit = picker.intersectObjects(surfaces,false).find(i =>
      i.point.x >= sw.x && i.point.x <= ne.x && -i.point.z >= sw.y && -i.point.z <= ne.y);
    if (hit) select(hit.object.userData.id);
  });
  function placeLabel(el, point) {
    const projected = a.copy(point).project(camera);
    const x = (projected.x+1)*canvas.clientWidth/2, y = (1-projected.y)*canvas.clientHeight/2;
    el.hidden = Math.abs(projected.x)>.95 || Math.abs(projected.y)>.94;
    el.style.transform = 'translate('+x+'px,'+y+'px) translate(-50%,-115%)';
  }
  byId('north').hidden = false;
  for (const button of [fly,progress,byId('plan'),byId('focus')]) button.disabled = false;
  byId('loading').hidden = true;
  let previous = performance.now();
  document.addEventListener('visibilitychange', () => {previous = performance.now();});
  function frame(now) {
    const elapsed = (now-previous)/1000;
    previous = now;
    if (playing && !document.hidden) {
      pose(time+elapsed);
      if (time >= duration) play(false);
    }
    if (dirty && !document.hidden) {
      renderer.render(scene,camera);
      placeLabel(bridgeLabel,bridgeAnchor);
      placeLabel(poiLabel,poi);
      byId('north').firstElementChild.style.transform = 'rotate('+controls.getAzimuthalAngle()+'rad)';
      dirty = false;
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

main().catch(error => {
  byId('loading').textContent = 'Impossible d’afficher le secteur. Vérifiez WebGL et les fichiers de carte.';
  console.error(error);
});
