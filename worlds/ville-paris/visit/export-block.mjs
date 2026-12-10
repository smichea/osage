// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

const origin = [2.28755943222, 48.8557191467];
const featuredId = 'BATIMENT0000000241922974';
const radians = Math.PI / 180;
const lat = origin[1] * radians;
const e2 = 6.6943799901413165e-3;
const normal = Math.sqrt(1 - e2 * Math.sin(lat) ** 2);
const east = 6378137 / normal * Math.cos(lat) * radians;
const north = 6378137 * (1 - e2) / normal ** 3 * radians;

function xy(point) {
  return new THREE.Vector2((point[0] - origin[0]) * east, (point[1] - origin[1]) * north);
}

function outline(rings) {
  const shape = new THREE.Shape(rings[0].map(xy));
  shape.holes = rings.slice(1).map(r => new THREE.Path(r.map(xy)));
  return shape;
}

function polygons(geometry) {
  return (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).map(outline);
}

function material(color) {
  return new THREE.MeshStandardMaterial({color, roughness:1, metalness:0});
}

export async function exportBlock(block, bridge) {
  const scene = new THREE.Scene();
  scene.name = 'Grenelle and Bir-Hakeim';
  scene.userData = {
    originWgs84:origin, axes:'X east, Y up, Z south', units:'metres',
    source:'IGN BD TOPO and Institut Paris Region, Licence Ouverte 2.0',
    extracted:block.retrieved, sourceResponses:block.sources,
    verticalModel:'Flat display ground. Modelled flat roofs use the BD TOPO height attribute.',
    collision:'Only buildings with a reported positive height have triangle colliders.'
  };
  const walls = material(0xc0b292), featured = material(0xb94e2f), unknown = material(0xad9f82);
  function add(name, geometry, surface, extras) {
    geometry.rotateX(-Math.PI/2);
    geometry.deleteAttribute('uv');
    const mesh = new THREE.Mesh(mergeVertices(geometry),surface);
    mesh.name = name;
    mesh.userData = extras;
    scene.add(mesh);
    return mesh;
  }
  const sw = xy(block.bounds.slice(0,2)), ne = xy(block.bounds.slice(2));
  const ground = new THREE.PlaneGeometry(ne.x-sw.x, ne.y-sw.y);
  ground.translate((sw.x+ne.x)/2,(sw.y+ne.y)/2,-.1);
  add('reference-ground',ground,material(0xf1e9d8),{role:'flat visual backdrop'});
  for (const feature of block.features) {
    const props = feature.properties;
    if (props.layer === 'batiment') {
      const shape = polygons(feature.geometry);
      const height = props.hauteur;
      const solid = Number.isFinite(height) && height > 0;
      const geometry = solid ? new THREE.ExtrudeGeometry(shape,{depth:height,bevelEnabled:false}) :
        new THREE.ShapeGeometry(shape);
      if (!solid) geometry.translate(0,0,.02);
      const prefix = solid ? 'collider/' : 'footprint/';
      add(prefix+feature.id,geometry,solid ? (feature.id === featuredId ? featured : walls) : unknown,
        {sourceId:feature.id,...props});
    } else if (props.layer === 'surface_hydrographique') {
      add('water/'+feature.id,new THREE.ShapeGeometry(polygons(feature.geometry)),material(0x7eb4ba),
        {sourceId:feature.id,role:'visual shoreline, full source polygon'});
    }
  }
  const plan = new THREE.ShapeGeometry(polygons(bridge.geometry));
  plan.translate(0,0,.1);
  add('footprint/'+bridge.id,plan,material(0x376c5e),{sourceId:bridge.id,role:'bridge outline, no deck elevations'});
  const landmark = block.features.find(f => f.properties.layer === 'poi');
  const ring = landmark.geometry.coordinates[0][0];
  const location = new THREE.Box2().setFromPoints(ring.map(xy)).getCenter(new THREE.Vector2());
  const height = block.features.find(f => f.id === featuredId).properties.hauteur;
  const roof = [location.x,height,-location.y];
  const aim = roof.map(n => Number(n.toFixed(4)));
  function offset(x,y,z) {return [aim[0]+x,aim[1]+y,aim[2]+z].map(n => Number(n.toFixed(4)));}
  const replay = {
    'SPDX-FileCopyrightText':'The osage contributors','SPDX-License-Identifier':'MIT OR Apache-2.0',
    version:1,tick_hz:60,gravity_m_s2:9.81,terminal_m_s:55,
    viewport:[1280,720],vertical_fov_deg:54,
    routes:[{id:'grenelle-roof',ticks:180,start_m:offset(0,12,0),velocity_m_s:[0,0,0],
      expected_support:featuredId,camera:[
        {tick:0,eye:offset(-95,120,95),aim},
        {tick:180,eye:offset(-38,44,40),aim}
      ]}]
  };
  const glb = await new GLTFExporter().parseAsync(scene,{binary:true});
  return {glb,replay};
}

if (typeof process === 'object' && process.versions?.node) {
  const {readFile,writeFile,mkdir} = await import('node:fs/promises');
  const {join} = await import('node:path');
  const {pathToFileURL} = await import('node:url');
  if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const out = process.argv[2];
    if (!out) throw new Error('Usage: node export-block.mjs OUTPUT_DIRECTORY');
    // GLTFExporter uses the browser FileReader API to build binary chunks.
    globalThis.FileReader ??= class {
      async readAsArrayBuffer(blob) {
        this.result = await blob.arrayBuffer();
        this.onloadend?.();
      }
    };
    const read = async name => JSON.parse(await readFile(new URL('reference/'+name,import.meta.url),'utf8'));
    const {glb,replay} = await exportBlock(await read('block.geojson'),await read('bridge.geojson'));
    await mkdir(out,{recursive:true});
    await writeFile(join(out,'grenelle.glb'),new Uint8Array(glb));
    await writeFile(join(out,'grenelle-replay.json'),JSON.stringify(replay,null,2)+'\n');
  }
}
