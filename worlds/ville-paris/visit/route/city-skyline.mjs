// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';

async function verified(read, key, extension, size) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('invalid city object key');
  const bytes = await read(key + extension);
  if (size !== undefined && bytes.byteLength !== size) throw Error('city object size mismatch');
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (Array.from(hash, b => b.toString(16).padStart(2, '0')).join('') !== key)
    throw Error('city object digest mismatch');
  return bytes;
}

async function payload(page, read) {
  const bytes = await verified(read, page.sha256, '.z', page.bytes);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Response(stream).json();
}

async function batch(page, read, material) {
  const ids = new Set();
  const rows = await payload(page, read);
  if (rows.length !== page.buildings) throw Error('wrong building count');
  const centre = [0,1,2].map(i => (page.bounds[i] + page.bounds[i+3]) / 2);
  const positions = [], indices = [], ranges = [];
  for (const [id, scale, points, order] of rows) {
    if (ids.has(id) || ![100,1000,10000,100000,1000000].includes(scale) ||
        !order.length || order.length % 3) throw Error('invalid skyline mesh');
    ids.add(id);
    const offset = positions.length / 3;
    ranges.push({id, start: indices.length, count: order.length});
    for (const point of points) {
      if (point.length !== 3 || !point.every(Number.isSafeInteger)) throw Error('invalid skyline vertex');
      for (let i=0; i<3; ++i) positions.push(point[i]/scale - centre[i]);
    }
    for (const index of order) {
      if (!Number.isInteger(index) || index < 0 || index >= points.length) throw Error('invalid skyline index');
      indices.push(offset + index);
    }
  }
  const geometry = new THREE.BufferGeometry();
  const bays=material.userData.wallBays?.(positions,indices,ranges);
  if(bays) geometry.setAttribute('bay',bays);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.fromArray(centre);
  mesh.userData.buildings = ranges;
  return mesh;
}

function crossingDescriptors(city, view, crossing) {
  const landmark = crossing.format === 'osage.paris.crossing/4';
  const textured = landmark || crossing.format === 'osage.paris.crossing/3';
  if (landmark && crossing.pages.filter(p => p.kind === 'landmark').length !== 1)
    throw Error('missing or duplicate landmark');
  const banks = textured || crossing.format === 'osage.paris.crossing/2';
  if ((!banks && crossing.format !== 'osage.paris.crossing/1') || crossing.horizontal !== city.crs ||
      crossing.vertical !== view.vertical || crossing.origin_en_m.join() !== city.origin_en_m.join() ||
      crossing.page_m !== view.page_m || !crossing.visit || crossing.visit !== view.source)
    throw Error('incompatible crossing frame or visit');
  const seen = new Set();
  return crossing.pages.map(page => {
    const water = page.kind === 'water';
    const tower = landmark && page.kind === 'landmark';
    if (tower && (page.object !== 'visual/Eiffel' || page.source_id !== 'Q243' ||
        page.role !== 'illustrative')) throw Error('invalid landmark identity');
    const bank = banks && page.kind === 'bank';
    if (bank && (page.role !== 'illustrative' || typeof page.object !== 'string' || !page.object))
      throw Error('invalid bank identity');
    if (water ? (page.tile.length !== 2 || !page.tile.every(Number.isSafeInteger))
              : ((!bank && !tower && page.kind !== 'bridge') || page.tile !== null)) throw Error('invalid crossing page');
    if (page.masonry_part !== undefined && (!textured || !bank ||
        page.object !== 'visual/Grenelle-riverbank' || !Number.isSafeInteger(page.masonry_part) ||
        page.masonry_part < 0 ||
        page.png_sha256 !== '781ee302db9144a6ded69c761c78ec35f779a96bdd319d9a114605971df1f357'))
      throw Error('invalid masonry descriptor');
    const key = water ? page.tile.join() : bank ? 'bank/' + page.object : page.kind;
    if (seen.has(key) || page.bounds.length !== 6 || !page.bounds.every(Number.isFinite))
      throw Error('duplicate or invalid crossing page');
    seen.add(key);
    return {...page, boundary:false, crossing:true, terrain:false, width:crossing.page_m};
  });
}

function canopyDescriptor(page,visit) {
  const vector = (v,n) => Array.isArray(v) && v.length === n && v.every(Number.isFinite);
  const middle = page.format === 'osage.paris.canopy/3' || page.format === 'osage.paris.canopy/4';
  if ((middle ? !Number.isInteger(page.middle_triangles) || page.middle_triangles < 1 ||
       page.middle_triangles > 6500 : page.format !== 'osage.paris.canopy/2') || page.proxy_triangles !== 92 || page.role !== 'illustrative' ||
      page.visit !== visit || page.instances !== 8 || !vector(page.origin,3) || !vector(page.bounds,6) ||
      !Number.isInteger(page.vertices) || page.vertices < 3 || page.vertices > 65536 ||
      !Number.isInteger(page.triangles) || page.triangles < 1 || page.triangles > 200000 ||
      !Number.isSafeInteger(page.bytes) || page.bytes <= 0 ||
      page.bounds.slice(0,3).some((v,i) => v > page.bounds[i+3])) throw Error('invalid island canopy');
  if (page.coarse !== undefined && (!/^[a-f0-9]{64}$/.test(page.coarse?.sha256) ||
      page.coarse.sha256 === page.sha256 || !Number.isSafeInteger(page.coarse.bytes) ||
      page.coarse.bytes <= 0 || page.coarse.bytes > 8192)) throw Error('invalid canopy proxy');
  return {...page,proxyOnly:false,middleCount:middle ? page.middle_triangles*3 : 0,kind:'canopy',crossing:true,terrain:false,boundary:false};
}

async function canopyBatch(page,read,base) {
  const data = await verified(read,page.sha256,'.z',page.bytes);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate'));
  const buffer = await new Response(stream).arrayBuffer();
  const {instances,vertices,triangles,origin,bounds} = page;
  const proxyVertices = page.proxy_triangles*3, proxyStart = instances*64;
  const start = proxyStart+proxyVertices*15, offset = start+vertices*12, mid = offset+triangles*6;
  const colours = mid+page.middleCount*2;
  if (buffer.byteLength !== (page.proxyOnly ? start : colours+vertices*3)) throw Error('invalid canopy length');
  if (!page.proxyOnly && page.format === 'osage.paris.canopy/4') {
    // Restore in place with one reusable section copy. Never round float coordinates.
    const bytes = new Uint8Array(buffer);
    const scratch = new Uint8Array(Math.max(offset-start,colours-offset));
    scratch.set(bytes.subarray(start,offset));
    for (let lane=0;lane<12;lane++) {
      let value=0;
      for (let i=0;i<vertices;i++) {
        value=(value+scratch[lane*vertices+i])&255;
        bytes[start+i*12+lane]=value;
      }
    }
    scratch.set(bytes.subarray(offset,colours));
    const count=(colours-offset)/2;
    const target=new DataView(buffer,offset);
    let value=0;
    for (let i=0;i<count;i++) {
      const code=scratch[i] | (scratch[count+i]<<8);
      value=(value+((code>>>1)^-(code&1)))&65535;
      target.setUint16(2*i,value,true);
    }
  }
  const matrices = new Float32Array(buffer,0,instances*16);
  const proxyPositions = new Float32Array(buffer,proxyStart,proxyVertices*3);
  const positions = new Float32Array(buffer,start,page.proxyOnly ? 0 : vertices*3);
  const indices = page.proxyOnly ? new Uint16Array() : new Uint16Array(buffer,offset,triangles*3+page.middleCount);
  if (!positions.every(Number.isFinite) || !proxyPositions.every(Number.isFinite) || !matrices.every(Number.isFinite) ||
      indices.some(i => i >= vertices)) throw Error('invalid canopy data');
  const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
  const limit = new THREE.Box3(new THREE.Vector3().fromArray(bounds),
    new THREE.Vector3().fromArray(bounds,3)).expandByScalar(.001);
  const centre = new THREE.Vector3().fromArray(origin);
  for (let i=0;i<instances;++i) {
    matrix.fromArray(matrices,16*i);
    const m = matrix.elements;
    if (m[3] || m[7] || m[11] || m[15] !== 1 || !(matrix.determinant() > 0))
      throw Error('invalid canopy placement');
    for (const array of [positions,proxyPositions])
      for (let j=0;j<array.length;j+=3)
        if (!limit.containsPoint(point.fromArray(array,j).applyMatrix4(matrix).add(centre)))
          throw Error('canopy outside page');
  }
  const proxy = new THREE.BufferGeometry();
  proxy.setAttribute('position',new THREE.BufferAttribute(proxyPositions,3));
  proxy.setAttribute('color',new THREE.BufferAttribute(
    new Uint8Array(buffer,proxyStart+proxyVertices*12,proxyVertices*3),3,true));
  const material = base.side === THREE.DoubleSide ? base : base.clone();
  if (material !== base) material.side = THREE.DoubleSide;
  const far = new THREE.InstancedMesh(proxy,material,instances);
  far.instanceMatrix = new THREE.InstancedBufferAttribute(matrices,16);
  const root = page.proxyOnly ? far : new THREE.LOD();
  root.position.copy(centre);
  root.userData.crossing = {kind:'canopy',role:page.role,digest:page.sha256};
  root.userData.bufferBytes = buffer.byteLength;
  root.userData.ownsMaterial = material !== base;
  if (page.proxyOnly) return far;
  const grove = root;
  far.visible = false;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.BufferAttribute(new Uint8Array(buffer,colours),3,true));
  geometry.setIndex(new THREE.BufferAttribute(indices.subarray(0,triangles*3),1));
  const detail = new THREE.InstancedMesh(geometry,material,instances);
  if (page.middleCount) {
    const reduced = new THREE.BufferGeometry();
    reduced.setAttribute('position',geometry.attributes.position);
    reduced.setAttribute('color',geometry.attributes.color);
    reduced.setIndex(new THREE.BufferAttribute(indices.subarray(triangles*3),1));
    const middle = new THREE.InstancedMesh(reduced,material,instances);
    const near = new THREE.Group();
    near.add(detail,middle);
    grove.addLevel(near,0);
    splitCanopy(grove,far,detail,middle);
    grove.userData.bufferBytes += matrices.byteLength*2;
  } else {
    detail.instanceMatrix = far.instanceMatrix;
    grove.addLevel(detail,0);
  }
  grove.addLevel(far,90,.1);
  return grove;
}

// Keep the far batch immutable. Compact the two near batches only on a
// membership change, before Three.js visits the children of this LOD.
function splitCanopy(grove,far,detail,middle) {
  const update = grove.update;
  const eye = new THREE.Vector3(), foot = new THREE.Vector3(), matrix = new THREE.Matrix4();
  let previous = -1;
  grove.update = function(camera) {
    update.call(this,camera);
    if (far.visible) {
      previous = -1;
      return;
    }
    eye.setFromMatrixPosition(camera.matrixWorld);
    let mask = 0;
    for (let i=0;i<far.count;++i) {
      far.getMatrixAt(i,matrix);
      foot.setFromMatrixPosition(matrix).applyMatrix4(this.matrixWorld);
      const threshold = previous & (1<<i) ? 20 : 18;
      if (eye.distanceTo(foot) < threshold*camera.zoom) mask |= 1<<i;
    }
    if (mask === previous) return;
    previous = mask;
    detail.count = middle.count = 0;
    for (let i=0;i<far.count;++i) {
      const mesh = mask & (1<<i) ? detail : middle;
      far.getMatrixAt(i,matrix);
      mesh.setMatrixAt(mesh.count++,matrix);
    }
    for (const mesh of [detail,middle]) {
      mesh.visible = mesh.count > 0;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.boundingSphere = null;
      mesh.boundingBox = null;
    }
  };
}

function masonryPixels(encoded) {
  if (typeof encoded !== 'string' || encoded.length !== 87384) throw Error('invalid masonry size');
  const bytes = atob(encoded);
  if (bytes.length !== 256*256) throw Error('invalid masonry dimensions');
  const pixels = new Uint8Array(bytes.length*4);
  for (let i=0; i<bytes.length; ++i) {
    pixels.fill(bytes.charCodeAt(i),4*i,4*i+3);
    pixels[4*i+3] = 255;
  }
  return pixels;
}

function masonryMaterial(base, pixels) {
  const material = base.clone();
  const map = new THREE.DataTexture(pixels,256,256);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.flipY = false;
  map.needsUpdate = true;
  material.map = map;
  return material;
}

const courtObjects=['collider/courtyard-floor','collider/courtyard-passage',
  'furnish/porte-cochere','furnish/courtyard-casements'];

function passyDescriptors(walk,visit) {
  const names=['visual/Passy-avenue','visual/Passy-blocks'];
  if(walk.format!=='osage.paris.passy/1' || walk.visit!==visit || !/^[0-9a-f]{64}$/.test(walk.route) ||
     !Array.isArray(walk.pages) || walk.pages.length!==names.length) throw Error('invalid Passy walk');
  return walk.pages.map((page,i)=>{
    const b=page.bounds;
    if(page.object!==names[i] || !Array.isArray(b) || b.length!==6 || !b.every(Number.isFinite) ||
       b.slice(0,3).some((v,j)=>v>b[j+3]) || !Number.isSafeInteger(page.bytes) || page.bytes<=0 ||
       !Number.isSafeInteger(page.triangles) || page.triangles<=0 || !/^[0-9a-f]{64}$/.test(page.sha256))
      throw Error('invalid Passy page');
    return {kind:'passy',crossing:true,boundary:false,terrain:false,bounds:b,object:page.object,height:walk.height,
      role:'illustrative',sha256:page.sha256,triangles:page.triangles,bytes:page.bytes};
  });
}

function courtDescriptor(page,visit) {
  const b=page.bounds;
  if(page.format!=='osage.paris.courtyard/1' || page.visit!==visit ||
     page.building!=='BATIMENT0000000241922939' || !Array.isArray(b) || b.length!==6 ||
     !b.every(Number.isFinite) || b.slice(0,3).some((v,i)=>v>b[i+3]) ||
     !Number.isSafeInteger(page.bytes) || page.bytes<=0 || !Number.isSafeInteger(page.triangles) ||
     page.triangles<=0 || !/^[0-9a-f]{64}$/.test(page.sha256)) throw Error('invalid courtyard page');
  return {kind:'courtyard',crossing:true,boundary:false,terrain:false,bounds:b,
    sha256:page.sha256,triangles:page.triangles,bytes:page.bytes};
}

function courtPixels(encoded) {
  if(typeof encoded!=='string' || encoded.length!==349528) throw Error('invalid courtyard map size');
  const bytes=atob(encoded);
  if(bytes.length!==256*256*4) throw Error('invalid courtyard dimensions');
  return Uint8Array.from(bytes,c=>c.charCodeAt(0));
}

// Trim.box in courtyard_dressing.py emits six independent quads per
// solid. Its fifth face looks into the court, starting at lower right.
function casementUV(points,offset,uv) {
  if(points.length%24) throw Error('invalid casement boxes');
  for(let i=16;i<points.length;i+=24) {
    const [a,b,c,d]=points.slice(i,i+4);
    if(Math.abs(b[1]-a[1]-1.18)>.001 || Math.abs(c[1]-d[1]-1.18)>.001 ||
       Math.abs(Math.hypot(d[0]-a[0],d[2]-a[2])-.806)>.001)
      throw Error('invalid courtyard pane');
    const code=2*(1+Math.floor(i/24));
    for(let j=0;j<4;j++) {
      const k=2*(offset+i+j);
      uv[k]=j<2?.403:-.403;
      uv[k+1]=code+points[i+j][1]-a[1];
    }
  }
}

async function crossingBatch(page, read, material) {
  const rows = await payload(page, read);
  const centre = page.tile ? [page.tile[0]*page.width,0,page.tile[1]*page.width]
    : [0,1,2].map(i => (page.bounds[i]+page.bounds[i+3])/2);
  const positions = [], colours = [], indices = [], ranges = [];
  const palette = page.kind === 'bank' || page.kind === 'landmark' || page.kind === 'passy';
  const validRGB = rgb => Array.isArray(rgb) && rgb.length === 3 &&
    rgb.every(v => Number.isFinite(v) && v >= 0 && v <= 1);
  const court=page.kind==='courtyard', maps=[];
  if(court && [...new Set(rows.map(row=>row[0]))].join()!==courtObjects.join())
    throw Error('incomplete courtyard');
  const uv = [], mapped = page.masonry_part;
  let pixels;
  for (const [part, [id, colour, points, order, codes, coords, encoded]] of rows.entries()) {
    if (part === mapped || (court && part<2)) {
      if (!Array.isArray(coords) || coords.length !== points.length ||
          !coords.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(Number.isFinite)))
        throw Error(court?'invalid courtyard UVs':'invalid masonry UVs');
      if(court) {
        if(id!==courtObjects[part]) throw Error('unexpected courtyard map');
        maps.push(courtPixels(encoded));
      } else pixels = masonryPixels(encoded);
    } else if (coords !== undefined || encoded !== undefined) throw Error('unexpected masonry data');
    if (!id || !order.length || order.length % 3) throw Error('invalid crossing primitive');
    if (palette) {
      if (id !== page.object || !Array.isArray(codes) || codes.length !== points.length ||
          !Array.isArray(colour) || !colour.every(validRGB) ||
          !codes.every(k => Number.isSafeInteger(k) && k >= 0 && k < colour.length))
        throw Error('invalid bank palette or identity');
    } else if (codes !== (court && part<2 ? null : undefined) || !validRGB(colour)) throw Error('invalid crossing colour');
    const offset = positions.length/3;
    ranges.push({id,start:indices.length,count:order.length});
    for (const [j,point] of points.entries()) {
      if (point.length !== 3 || !point.every((v,i) => v >= page.bounds[i] && v <= page.bounds[i+3]))
        throw Error('invalid crossing position');
      for (let i=0; i<3; ++i) positions.push(point[i]-centre[i]);
      if (court || mapped !== undefined) uv.push(...(coords?.[j] ?? [0,0]));
      colours.push(...(palette ? colour[codes[j]] : colour));
    }
    if(court && id===courtObjects[3] && colour[0]===.17 && colour[1]===.28 && colour[2]===.32)
      casementUV(points,offset,uv);
    for (const index of order) {
      if (!Number.isInteger(index) || index < 0 || index >= points.length) throw Error('invalid crossing index');
      indices.push(offset+index);
    }
  }
  if (!indices.length || indices.length !== page.triangles*3) throw Error('crossing triangle count');
  if (mapped !== undefined && !pixels) throw Error('missing masonry data');
  const geometry = new THREE.BufferGeometry();
  if(court) {
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    geometry.addGroup(0,ranges[0].count,1);
    geometry.addGroup(ranges[1].start,ranges[1].count,2);
    geometry.addGroup(ranges[2].start,indices.length-ranges[2].start,0);
    material=[material,...maps.map(data=>masonryMaterial(material,data))];
  } else if (pixels) {
    geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
    const {start,count} = ranges[mapped];
    if (start) geometry.addGroup(0,start,0);
    geometry.addGroup(start,count,1);
    if (start+count < indices.length) geometry.addGroup(start+count,indices.length-start-count,0);
    material = [material,masonryMaterial(material,pixels)];
  }
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours,3));
  geometry.setIndex(indices);
  const mesh = new THREE.Mesh(geometry,material);
  mesh.position.fromArray(centre);
  mesh.userData.crossing = {kind:page.kind, ranges, digest:page.sha256};
  if(court) mesh.userData.finish={
    bytes:maps.reduce((total,map)=>total+map.byteLength,0),
    dispose(){for(const clone of material.slice(1)) {clone.map.dispose();clone.dispose();}}
  };
  if (palette) mesh.userData.crossing.role = page.role;
  if (page.kind === 'landmark') {
    mesh.userData.crossing.sourceId = page.source_id;
    if (material.side !== THREE.DoubleSide) {
      mesh.material = material.clone();
      mesh.material.side = THREE.DoubleSide;
      mesh.userData.ownsMaterial = true;
    }
  }
  return mesh;
}

function terrainDescriptors(city, view, ground, allowFixture) {
  const {data_kind: kind, visit} = ground.source;
  if (ground.format !== 'osage.paris.terrain/2' || ground.step_m !== 0.5 ||
      ground.tile_m !== city.tile_m || ground.horizontal !== city.crs ||
      ground.vertical !== view.vertical || ground.origin_en_m.join() !== city.origin_en_m.join() ||
      ground.first_center_xz.length !== 2 || !ground.first_center_xz.every(Number.isFinite) ||
      !visit || visit !== view.source) throw Error('incompatible terrain frame or visit');
  if (kind !== 'provider-response' && !(allowFixture === true && kind === 'georeferenced-fixture'))
    throw Error('unapproved terrain source');
  const tiles = new Set();
  return ground.pages.map(page => {
    const [x,z,endX,endZ] = page.bounds_xz;
    const key = page.tile.join();
    if (tiles.has(key) || page.tile.length !== 2 || !page.tile.every(Number.isSafeInteger) ||
        ![x,z,endX,endZ].every(Number.isFinite) || x >= endX || z >= endZ)
      throw Error('invalid terrain tile');
    tiles.add(key);
    return {...page, boundary:false, terrain: true, crossing:false, bounds:[x,0,z,endX,0,endZ]};
  });
}

async function terrainBatch(page, ground, read, material) {
  const [rows, starts, seams] = await payload(page, read);
  if (!starts.length || starts.length !== page.quads || new Set(starts).size !== starts.length ||
      rows.length !== page.vertices || seams.length !== page.seams)
    throw Error('invalid terrain inventory');
  const [ox,oz] = ground.first_center_xz;
  const step = ground.step_m;
  const positions = new Float32Array(rows.length*3), indices = [];
  const lookup = new Map();
  const key = (c,r) => c+','+r;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [i,[c,r,y]] of rows.entries()) {
    if (!Number.isSafeInteger(c) || !Number.isSafeInteger(r) || !Number.isFinite(Math.fround(y)) ||
        lookup.has(key(c,r))) throw Error('invalid terrain vertex');
    lookup.set(key(c,r), i);
    positions.set([c*step,y,r*step], i*3);
    left = Math.min(left,c);
    right = Math.max(right,c);
    top = Math.min(top,r);
    bottom = Math.max(bottom,r);
  }
  if ([ox+left*step,oz+top*step,ox+right*step,oz+bottom*step].some((v,i) => v !== page.bounds_xz[i]))
    throw Error('incorrect terrain bounds');
  for (const a of starts) {
    if (!Number.isInteger(a) || !rows[a]) throw Error('invalid quad start');
    const [c,r] = rows[a];
    if (Math.floor((ox+c*step)/ground.tile_m) !== page.tile[0] ||
        Math.floor((oz+r*step)/ground.tile_m) !== page.tile[1]) throw Error('wrong terrain owner');
    const b = lookup.get(key(c,r+1)), se = lookup.get(key(c+1,r+1)), d = lookup.get(key(c+1,r));
    if ([b,se,d].includes(undefined)) throw Error('incomplete terrain quad');
    indices.push(a,b,d,b,se,d);
  }
  const corrected = new Set();
  for (const [i,x,y,z] of seams) {
    if (!Number.isInteger(i) || !rows[i] || corrected.has(i) || !(y > 0) ||
        !(Math.abs(Math.hypot(x,y,z)-1) < 1e-9)) throw Error('invalid terrain normal');
    corrected.add(i);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  for (const [i,x,y,z] of seams) geometry.attributes.normal.setXYZ(i,x,y,z);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(ox,0,oz);
  mesh.userData.terrainTile = page.tile;
  return mesh;
}

// The streamed palette merges adjacent faces. Recover their orientation per fragment
// without rebuilding the detailed visit's split normals or secondary UV channel.
function towerNightMaterial() {
  const material = new THREE.MeshBasicMaterial({side:THREE.DoubleSide,vertexColors:true});
  material.customProgramCacheKey = () => 'osage-q243-wash-1';
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'varying vec3 towerLocal;\n'+shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\n towerLocal = position;');
    shader.fragmentShader = 'varying vec3 towerLocal;\n'+shader.fragmentShader.replace(
      '#include <opaque_fragment>', `
      // The 330 m mesh is centred on its bounds. The projected light direction
      // is the visit's local (0.8, 0, -0.6) after placement and reprojection.
      vec3 face = cross(dFdx(towerLocal), dFdy(towerLocal));
      face *= inversesqrt(max(dot(face,face),1e-18));
      float facing = abs(dot(face.xz,normalize(vec2(.98850088,.15024146))));
      float red = floor(vColor.r*255.0+.5);
      float member = red == 47.0 ? 1.0 : red == 65.0 ? .48 : .22;
      float h = clamp(towerLocal.y+165.0,0.0,330.0);
      float d = min(abs(h-57.0),min(abs(h-115.0),abs(h-276.0)));
      float rim = exp(-d*d*.25);
      float wash = .58+.28*cos(h*.113)+.33*exp(-d/12.0);
      float gain = min(1.0,(h>300.0 ? .35 : 1.0)*
        (wash*(.06+.91*member*(.14+.86*facing))+.46*rim));
      vec3 amber = vec3(255.0,88.0+75.0*rim,16.0+52.0*rim)/255.0;
      outgoingLight = .05*outgoingLight + .92*gain*amber;
      #include <opaque_fragment>
    `);
  };
  return material;
}

function boundaryDirectory(city) {
  const pages = new Map();
  let total = 0;
  for (const [x,z,count,bytes,sha256] of city.pages) {
    const key = [x,z].join();
    if (![x,z,count,bytes].every(Number.isSafeInteger) || count < 1 || count > 81 ||
        bytes < 1 || pages.has(key) || !/^[a-f0-9]{64}$/.test(sha256))
      throw Error('invalid municipal page');
    pages.set(key,{boundary:true,x,z,count,bytes,sha256});
    total += count;
  }
  if (!total || total !== city.tiles || city.area_unit !== 'mm2' ||
      city.tile_m !== 81 || city.page_side !== 9) throw Error('invalid municipal directory');
  return pages;
}

async function boundaryPage(page,read) {
  const raw = await verified(read,page.sha256,'.json',page.bytes);
  const rows = JSON.parse(new TextDecoder().decode(raw));
  if (!Array.isArray(rows) || rows.length !== page.count) throw Error('municipal tile count');
  const cells = new Map();
  for (const [x,z,parts] of rows) {
    const index = (z-9*page.z)*9+x-9*page.x;
    if (![x,z].every(Number.isSafeInteger) || Math.floor(x/9) !== page.x ||
        Math.floor(z/9) !== page.z || cells.has(index) || !parts.length || parts.length > 20)
      throw Error('misplaced or duplicate municipal tile');
    let area = 0;
    const districts = new Set();
    for (const [n,a] of parts) {
      if (!Number.isInteger(n) || n < 1 || n > 20 || districts.has(n) ||
          !Number.isSafeInteger(a) || a < 1) throw Error('invalid municipal contribution');
      districts.add(n);
      area += a;
    }
    if (area > 81*81*1e6+parts.length) throw Error('excess municipal area');
    cells.set(index,parts);
  }
  const offsets = new Uint16Array(82), values = [];
  for (let i=0;i<81;++i) {
    for (const [n,a] of cells.get(i) ?? []) values.push(n,a);
    offsets[i+1] = values.length;
  }
  return {offsets,parts:new Float64Array(values)};
}

function scheduleCameraBuild(step) {
  if (globalThis.requestIdleCallback && globalThis.cancelIdleCallback) {
    const id = globalThis.requestIdleCallback(step,{timeout:100});
    return () => globalThis.cancelIdleCallback(id);
  }
  const id = setTimeout(step,0);
  return () => clearTimeout(id);
}

// A directory revision is immutable. Keep descriptor identity and admission
// order independent of the order in which spatial branches are visited.
export function cityCameraIndex(descriptors,schedule=scheduleCameraBuild) {
  let nodes = 0, tests = 0, remaining = 256, flatQueries = 0;
  const deferred = Boolean(schedule) && descriptors.length > 512;
  const groups = [];
  let groupedQueries = 0;
  function* envelope(ids,begin=0) {
    let x0=Infinity, y0=Infinity, z0=Infinity, x1=-Infinity, y1=-Infinity, z1=-Infinity;
    let terrain = false;
    for (let i=begin;i<ids.length;++i) {
      if (!--remaining) { remaining = 256; yield; }
      const page = descriptors[ids[i]], b = page.bounds;
      terrain ||= page.terrain;
      x0 = Math.min(x0,b[0]);
      y0 = Math.min(y0,b[1]);
      z0 = Math.min(z0,b[2]);
      x1 = Math.max(x1,b[3]);
      y1 = Math.max(y1,b[4]);
      z1 = Math.max(z1,b[5]);
    }
    return {bounds:[x0,y0,z0,x1,y1,z1],terrain};
  }
  function* build(ids) {
    ++nodes;
    const {bounds,terrain} = yield* envelope(ids);
    if (ids.length <= 8) return {bounds,terrain,ids};
    const axis = bounds[3]-bounds[0] >= bounds[5]-bounds[2] ? 0 : 2;
    const split = bounds[axis]+bounds[axis+3];
    let left = [], right = [];
    for (const id of ids) {
      if (!--remaining) { remaining = 256; yield; }
      const b = descriptors[id].bounds;
      (b[axis]+b[axis+3] < split ? left : right).push(id);
    }
    // A wide landmark or coincident centres must not produce a deep chain.
    if (4*Math.min(left.length,right.length) < ids.length) {
      const mid = ids.length >> 1;
      left = [];
      right = [];
      for (let i=0;i<ids.length;++i) {
        if (!--remaining) { remaining = 256; yield; }
        (i < mid ? left : right).push(ids[i]);
      }
    }
    return {bounds,terrain,left:yield* build(left),right:yield* build(right)};
  }
  function* prepare() {
    const ids = [];
    for (let i=0;i<descriptors.length;++i) {
      if (!--remaining) { remaining = 256; yield; }
      ids.push(i);
      if (deferred && (ids.length%32 === 0 || ids.length === descriptors.length)) {
        const begin = groups.at(-1)?.end ?? 0;
        const group = yield* envelope(ids,begin);
        // Keep a partial group in the exact suffix until its bounds are complete.
        groups.push({...group,end:ids.length});
      }
    }
    return yield* build(ids);
  }

  let root, cancel, pending, disposed = false, slices = 0, longestMs = 0;
  function step(deadline) {
    if (disposed) return;
    cancel = undefined;
    const start = performance.now();
    ++slices;
    // Timed-out callbacks and timers still advance by at least one chunk.
    do {
      const result = pending.next();
      if (result.done) {
        root = result.value;
        groups.length = 0;
        pending = undefined;
        break;
      }
    } while (performance.now()-start < 2 && (!deadline || deadline.timeRemaining() > .5));
    longestMs = Math.max(longestMs,performance.now()-start);
    if (pending) cancel = schedule(step);
  }
  if (descriptors.length > 32) {
    pending = prepare();
    if (deferred) cancel = schedule(step);
    else {
      let result;
      do { result = pending.next(); } while (!result.done);
      root = result.value;
      pending = undefined;
    }
  }
  function dispose() {
    disposed = true;
    cancel?.();
    cancel = pending = root = undefined;
    groups.length = 0;
  }
  let boxes = 0;
  function projection(camera) {
    if (camera?.isArrayCamera) throw Error('nested camera array');
    if (!camera?.isCamera || camera.coordinateSystem !== THREE.WebGLCoordinateSystem)
      throw Error('expected a WebGL city camera');
    camera.updateWorldMatrix(true,false);
    const clip = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(clip,camera.coordinateSystem,camera.reversedDepth);
    const extent = new THREE.Box3(), corner = new THREE.Vector3();
    for (const x of [-1,1]) for (const y of [-1,1]) for (const z of [-1,1]) {
      corner.set(x,y,z).unproject(camera);
      if (!Number.isFinite(corner.lengthSq())) throw Error('invalid camera projection');
      extent.expandByPoint(corner);
    }
    return {frustum,extent,hits:[]};
  }
  function select(local,camera,cameraPaddingM=0) {
    if (disposed) throw Error('camera index disposed');
    const cameras = camera?.isArrayCamera ? camera.cameras : [camera];
    if (!cameras?.length) throw Error('empty camera array');
    const pages = new Set(local);
    // Keep masks positive even at the last eye of a large camera rig.
    for (let start=0;start<cameras.length;start+=30)
      collect(pages,cameras.slice(start,start+30).map(projection),.01+cameraPaddingM);
    return pages;
  }
  function collect(pages,views,padding) {
    const all = (1 << views.length)-1;
    const box = new THREE.Box3();
    function visible(item,mask,id) {
      ++boxes;
      box.min.fromArray(item.bounds);
      box.max.fromArray(item.bounds,3);
      box.expandByScalar(padding);
      let surviving = 0;
      while (mask) {
        const bit = mask & -mask;
        mask ^= bit;
        const view = views[31-Math.clz32(bit)];
        if (item.terrain) {
          // Restore each eye's Y range independently. Branches also enclose
          // every known height even when it lies outside the clip corners.
          const {min,max} = view.extent;
          box.min.y = (id < 0 ? Math.min(item.bounds[1],min.y) : min.y)-padding;
          box.max.y = (id < 0 ? Math.max(item.bounds[4],max.y) : max.y)+padding;
        }
        ++tests;
        if (!view.frustum.intersectsBox(box)) continue;
        if (id >= 0) {
          view.hits.push(id);
          break;
        }
        surviving |= bit;
      }
      return surviving;
    }
    function visit(node,mask) {
      mask = visible(node,mask,-1);
      if (!mask) return;
      if (node.ids) {
        for (const id of node.ids) {
          const page = descriptors[id];
          if (!pages.has(page)) visible(page,mask,id);
        }
      } else {
        visit(node.left,mask);
        visit(node.right,mask);
      }
    }
    if (root) visit(root,all);
    else {
      let i = 0;
      function scan(end,mask) {
        while (i < end) {
          const id = i++, page = descriptors[id];
          if (!pages.has(page)) visible(page,mask,id);
        }
      }
      if (groups.length) ++groupedQueries;
      else ++flatQueries;
      for (const group of groups) {
        const mask = visible(group,all,-1);
        if (mask) scan(group.end,mask);
        else i = group.end;
      }
      scan(descriptors.length,all);
    }
    for (const {hits} of views) {
      if (root) hits.sort((a,b) => a-b);
      for (const id of hits) pages.add(descriptors[id]);
    }
  }
  return {select,dispose,stats:() => ({nodes,tests,boxes,flatQueries,groupedQueries,covered:groups.at(-1)?.end ?? 0,slices,longestMs,pending:Boolean(pending)})};
}

// read functions return Uint8Array objects. The caller owns the supplied material.
export async function loadCitySkyline({footprint, skyline, survey, atlas, landmarkRange, cameraPaddingM=0, cacheBytes=0, readBoundary, readSkyline, windowXZ, material,
    terrain, readTerrain, terrainMaterial, allowFixture = false, crossing, readCrossing, crossingMaterial, bridgeFinish, passyFinish}) {
  if (!Number.isFinite(cameraPaddingM) || cameraPaddingM < 0) throw RangeError('invalid camera padding');
  if (!Number.isSafeInteger(cacheBytes) || cacheBytes < 0) throw RangeError('invalid page cache budget');
  const root = async (read, key) => JSON.parse(new TextDecoder().decode(await verified(read, key, '.json')));
  const [city, view] = await Promise.all([root(readBoundary, footprint), root(readSkyline, skyline)]);
  function checkFrame(view) {
    if (city.format !== 'osage.paris.footprint/1' || view.format !== 'osage.paris.skyline/1' ||
        city.crs !== 'EPSG:2154' || city.crs !== view.horizontal || view.vertical !== 'NGF-IGN69' ||
        city.axes.join() !== 'east,south' || view.axes.join() !== 'east,up,south' ||
        city.tile_m * city.page_side !== view.page_m || city.origin_en_m.join() !== view.origin_en_m.join())
      throw Error('incompatible city frames');
  }
  checkFrame(view);
  if (survey && (view.source !== survey.visit || survey.block !== survey.graph.source.block ||
      city.source.sha256 !== survey.boundary || city.tile_m !== survey.cell ||
      survey.graph.crs !== city.crs || survey.graph.page_m !== view.page_m ||
      survey.graph.origin_en_m.join() !== city.origin_en_m.join()))
    throw Error('mixed survey revisions or frames');
  if (atlas && (atlas.visit !== view.source || atlas.boundary_source.sha256 !== city.source.sha256 ||
      atlas.cell_m !== city.tile_m || atlas.tiles !== city.tiles)) throw Error('mixed atlas revisions');
  const directory = atlas && boundaryDirectory(city);
  landmarkRange ??= 2*view.page_m;
  if (!Number.isFinite(landmarkRange) || landmarkRange < 0) throw RangeError('invalid landmark range');
  let skylineBounds=view.bounds;
  let descriptors = view.pages.map(page => ({...page, terrain:false, crossing:false, boundary:false}));
  let canopy, coarse;
  if (crossing !== undefined) {
    if (!crossingMaterial?.vertexColors || !readCrossing) throw Error('expected crossing reader and vertex colours');
    descriptors.push(...crossingDescriptors(city, view, await root(readCrossing, crossing)));
    if (atlas?.passy_walk) descriptors.push(...passyDescriptors(atlas.passy_walk,atlas.visit));
    if (atlas?.courtyard) descriptors.push(courtDescriptor(atlas.courtyard,atlas.visit));
    if (atlas?.canopy) {
      canopy = canopyDescriptor(atlas.canopy,atlas.visit);
      descriptors.push(canopy);
      if (canopy.coarse) coarse = {...canopy,proxyOnly:true,
        sha256:canopy.coarse.sha256,bytes:canopy.coarse.bytes};
    }
  }
  let ground;
  if (terrain !== undefined) {
    if (!terrainMaterial || !readTerrain) throw Error('missing terrain reader or material');
    ground = await root(readTerrain, terrain);
    descriptors.push(...terrainDescriptors(city, view, ground, allowFixture));
  }
  const group = new THREE.Group(), loaded = new Map(), visible = new Set();
  let target, flight, closed = false, running = false;
  let bytes = 0, peakBytes = 0, reads = 0;
  let dark = false, renderRevision = 0;
  const lighting = new WeakMap();
  function light(mesh) {
    if (mesh.userData.crossing?.kind !== 'landmark') return;
    if (dark && !lighting.has(mesh))
      lighting.set(mesh,{day:mesh.material,night:towerNightMaterial()});
    const pair = lighting.get(mesh);
    if (pair) mesh.material = dark ? pair.night : pair.day;
  }
  function setLandmarkNight(value) {
    if (closed) throw Error('skyline disposed');
    if (typeof value !== 'boolean') throw TypeError('expected boolean landmark lighting');
    if (dark !== value) ++renderRevision;
    dark = value;
    for (const page of visible) if (page.crossing) light(loaded.get(page));
  }
  // The caller retains the base material. Dispose only page-owned clones.
  function releaseMesh(mesh) {
    if (mesh.offsets) return;
    const pair = lighting.get(mesh);
    if (pair) {
      mesh.material = pair.day;
      pair.night.dispose();
      lighting.delete(mesh);
    }
    if (mesh.isLOD) {
      mesh.traverse(level => {
        if (!level.isInstancedMesh) return;
        level.dispose();
        level.geometry.dispose();
      });
      if (mesh.userData.ownsMaterial) mesh.children[1].material.dispose();
      return;
    }
    if (mesh.isInstancedMesh) mesh.dispose();
    mesh.geometry.dispose();
    if (mesh.userData.ownsMaterial) mesh.material.dispose();
    if (mesh.userData.finish) mesh.userData.finish.dispose();
    else if (mesh.userData.crossing && Array.isArray(mesh.material)) {
      mesh.material[1].map.dispose();
      mesh.material[1].dispose();
    }
  }
  const bufferBytes = mesh => mesh.offsets ? mesh.offsets.byteLength+mesh.parts.byteLength :
    mesh.userData.bufferBytes !== undefined ? mesh.userData.bufferBytes : mesh.geometry.attributes.position.array.byteLength +
    mesh.geometry.index.array.byteLength + (mesh.geometry.attributes.normal?.array.byteLength ?? 0) +
    (mesh.geometry.attributes.color?.array.byteLength ?? 0) +
    (mesh.geometry.attributes.uv?.array.byteLength ?? 0) +
    (mesh.geometry.attributes.bay?.array.byteLength ?? 0) +
    (mesh.userData.finish?.bytes ?? (mesh.userData.crossing && Array.isArray(mesh.material) ? mesh.material[1].map.image.data.byteLength : 0));

  const residents=new Map();
  function account(mesh,sign){
    bytes+=sign*bufferBytes(mesh);
    const finish=mesh.userData?.finish;
    if(finish?.shared)accountShared(finish.shared,sign);
    if(finish?.concrete)accountShared(finish.concrete,sign);
  }
  function accountShared(shared,sign){
    const users=residents.get(shared)??0;
    if(users===0)bytes+=shared.bytes;
    if(users+sign===0){
      bytes-=shared.bytes;
      residents.delete(shared);
    }else residents.set(shared,users+sign);
  }

  function releaseExcept(keep) {
    for (const [page, mesh] of loaded) {
      if (keep.has(page)) continue;
      loaded.delete(page);
      account(mesh,-1);
      if (!page.boundary) group.remove(mesh);
      releaseMesh(mesh);
    }
  }

  function commit(pages) {
    const ids = new Set();
    for (const page of pages) {
      if (page.terrain || page.crossing || page.boundary) continue;
      for (const {id} of loaded.get(page).userData.buildings) {
        if (ids.has(id)) throw Error('duplicate skyline building');
        ids.add(id);
      }
    }
    releaseExcept(pages);
    visible.clear();
    for (const page of pages) {
      const mesh = loaded.get(page);
      if (page.crossing) light(mesh);
      if (!page.boundary && mesh.parent !== group) group.add(mesh);
      visible.add(page);
    }
    ++renderRevision;
  }

  // Keep encoded objects private to this directory revision. Decoded meshes
  // still retire on commit. Even a cache hit passes through the usual verifier.
  const cache = new Map();
  let retained = 0, peak = 0, hits = 0, evictions = 0, readBytes = 0;
  const cacheStats = () => ({budget:cacheBytes,retained,peak,hits,evictions,readBytes});
  async function load(page, signal) {
    const source = page.boundary ? readBoundary : page.terrain ? readTerrain :
      page.crossing ? readCrossing : readSkyline;
    let copy = cache.get(page);
    const read = async name => {
      if (copy) {
        ++hits;
        cache.delete(page);
        cache.set(page,copy);
        return copy;
      }
      ++reads;
      const data = await source(name,signal);
      readBytes += data.byteLength;
      if (data.byteLength > 0 && data.byteLength <= cacheBytes && !signal.aborted) {
        copy = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer,data.byteOffset,data.byteLength).slice()
          : new Uint8Array(data).slice();
        return copy;
      }
      return data;
    };
    const mesh = await (page.boundary ? boundaryPage(page,read) :
      page.terrain ? terrainBatch(page,ground,read,terrainMaterial) :
      page.crossing && page.kind === 'canopy' ? canopyBatch(page,read,crossingMaterial) :
      page.crossing ? crossingBatch(page,read,crossingMaterial) : batch(page,read,material));
    if (passyFinish && page.kind==='passy') {
      try {
        mesh.userData.finish=await passyFinish(mesh,page.height,page.object,signal,bytes=>{ ++reads; readBytes+=bytes; });
      } catch(error) {
        mesh.geometry.dispose();
        throw error;
      }
    }
    if (bridgeFinish && page.crossing && page.kind==='bridge') {
      try {
        mesh.userData.finish=await bridgeFinish(mesh,signal,bytes=>{ ++reads; readBytes+=bytes; });
      } catch(error) {
        mesh.geometry.dispose();
        throw error;
      }
    }
    if (copy && !closed && !signal.aborted && !cache.has(page)) {
      while (retained+copy.byteLength > cacheBytes) {
        const oldest = cache.keys().next().value;
        retained -= cache.get(oldest).byteLength;
        cache.delete(oldest);
        ++evictions;
      }
      cache.set(page,copy);
      retained += copy.byteLength;
      peak = Math.max(peak,retained);
    }
    return mesh;
  }

  // Reload only the independent skyline. The other layers pin a common visit.
  function reload(key, window) {
    if(closed) return Promise.reject(Error('skyline disposed'));
    if(atlas || survey || crossing!==undefined || terrain!==undefined)
      return Promise.reject(Error('cannot replace a linked skyline'));
    if(!Array.isArray(window) || window.length!==4 || !window.every(Number.isFinite) ||
        window[0]>window[2] || window[1]>window[3])
      return Promise.reject(Error('invalid city window'));
    return enqueue({pages:new Set(), replacement:{key,window:[...window]}});
  }

  async function stageDirectory(request,signal) {
    const edit=request.replacement;
    const next=await root(name=>readSkyline(name,signal),edit.key);
    if(signal.aborted) return;
    checkFrame(next);
    const validBox=b=>Array.isArray(b) && b.length===6 && b.every(Number.isFinite) &&
      b[0]<=b[3] && b[1]<=b[4] && b[2]<=b[5];
    if(!validBox(next.bounds) || !next.pages?.length) throw Error('invalid skyline directory');
    const previous=new Map(descriptors.map(p=>[p.sha256,p]));
    const seen=new Set();
    const [x0,z0,x1,z1]=edit.window;
    const union=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
    edit.bounds=next.bounds;
    edit.descriptors=next.pages.map(page=>{
      if(!validBox(page.bounds) || !/^[a-f0-9]{64}$/.test(page.sha256) || seen.has(page.sha256) ||
          !Number.isSafeInteger(page.bytes) || page.bytes<=0 ||
          !Number.isSafeInteger(page.buildings) || page.buildings<=0)
        throw Error('invalid skyline page descriptor');
      for(let i=0;i<3;i++) {
        union[i]=Math.min(union[i],page.bounds[i]);
        union[i+3]=Math.max(union[i+3],page.bounds[i+3]);
      }
      seen.add(page.sha256);
      const old=previous.get(page.sha256);
      const entry=old && old.bytes===page.bytes && old.buildings===page.buildings &&
        old.bounds.every((v,i)=>v===page.bounds[i]) ? old :
        {...page,terrain:false,crossing:false,boundary:false};
      const [x,,z,endX,,endZ]=entry.bounds;
      if(x<=x1 && z<=z1 && endX>=x0 && endZ>=z0) request.pages.add(entry);
      return entry;
    });
    if(union.some((v,i)=>v!==next.bounds[i])) throw Error('inconsistent skyline bounds');
    request.missing=missingPages(request.pages);
  }

  function publishDirectory(edit) {
    descriptors=edit.descriptors;
    skylineBounds=edit.bounds;
    selection=undefined;
    cameraIndex?.dispose();
    cameraIndex=undefined;
    const active=new Set(descriptors);
    for(const [page,copy] of cache) if(!active.has(page)) {
      retained-=copy.byteLength;
      cache.delete(page);
    }
  }

  async function pump() {
    running = true;
    try {
      while (target) {
        const request = target;
        let missing;
        try {
          if(!request.missing) {
            flight={controller:new AbortController()};
            await stageDirectory(request,flight.controller.signal);
            continue;
          }
          missing=request.missing.next().value;
          if (!missing) {
            commit(request.pages);
            if(request.replacement) publishDirectory(request.replacement);
            target = undefined;
            request.resolve(true);
            break;
          }
          const controller = new AbortController();
          flight = {page: missing, controller};
          const mesh = await load(missing, controller.signal);
          account(mesh,1);
          peakBytes = Math.max(bytes, peakBytes);
          if (!target?.pages.has(missing) || controller.signal.aborted) {
            account(mesh,-1);
            releaseMesh(mesh);
          } else {
            loaded.set(missing, mesh);
          }
        } catch (error) {
          // A replacement may still need the same in-flight page.
          if (target && (target === request ||
              (target.pages.has(missing) && !flight?.controller.signal.aborted))) {
            const failed = target;
            target = undefined;
            releaseExcept(visible);
            failed.reject(error);
          }
        } finally {
          flight = undefined;
        }
      }
    } finally {
      running = false;
    }
  }

  function* missingPages(pages) {
    for (const page of pages) if (!loaded.has(page)) yield page;
  }

  // The maximum signed axis gap can change by at most the largest
  // window-edge displacement. Always measure from the last full scan.
  let selection, scans = 0, reused = 0;
  const landmarks = descriptors.filter(p => p.crossing && p.kind === 'landmark');
  function select(x0,z0,x1,z1) {
    const left = Math.floor(x0/729), right = Math.floor(x1/729);
    const top = Math.floor(z0/729), bottom = Math.floor(z1/729);
    const near = ({bounds:[x,,z,endX,,endZ]}) =>
      Math.hypot(Math.max(0,x-x1,x0-endX),Math.max(0,z-z1,z0-endZ)) <= landmarkRange;
    const last = selection;
    if (last && (!directory || (last.left === left && last.right === right &&
        last.top === top && last.bottom === bottom)) &&
        Math.max(Math.abs(x0-last.x0),Math.abs(z0-last.z0),
          Math.abs(x1-last.x1),Math.abs(z1-last.z1)) < last.margin &&
        landmarks.every(page => near(page) === last.pages.has(page))) {
      ++reused;
      return last.pages;
    }
    ++scans;
    const pages = new Set();
    let margin = Infinity;
    for (const page of descriptors) {
      if (page.crossing && page.kind === 'landmark') {
        if (near(page)) pages.add(page);
        continue;
      }
      const [x,,z,endX,,endZ] = page.bounds;
      const gap = Math.max(x-x1,z-z1,x0-endX,z0-endZ);
      if (gap <= 0) pages.add(page);
      margin = Math.min(margin,Math.abs(gap));
    }
    if (directory) {
      for (const page of directory.values())
        if (page.x >= left && page.x <= right && page.z >= top && page.z <= bottom) pages.add(page);
    }
    selection = {pages,x0,z0,x1,z1,left,right,top,bottom,margin};
    return pages;
  }

  let cameraIndex;
  function withCamera(local,camera) {
    cameraIndex ??= cityCameraIndex(descriptors);
    const pages = cameraIndex.select(local,camera,cameraPaddingM);
    if (!coarse || !pages.has(canopy)) return pages;
    // Refine ahead of the 90 m draw switch. Use the latest requested
    // resolution in the transition band, including an in-flight upgrade.
    const threshold = (target?.pages ?? visible).has(canopy) ? 135 : 110;
    const origin = new THREE.Vector3().fromArray(canopy.origin);
    const eye = new THREE.Vector3();
    const cameras = camera.isArrayCamera ? camera.cameras : [camera];
    if (cameras.every(c => eye.setFromMatrixPosition(c.matrixWorld).distanceTo(origin) > threshold*c.zoom)) {
      pages.delete(canopy);
      pages.add(coarse);
    }
    return pages;
  }

  function update([x0,z0,x1,z1],camera) {
    if (closed) return Promise.reject(Error('skyline disposed'));
    if (![x0,z0,x1,z1].every(Number.isFinite) || x1 < x0 || z1 < z0)
      return Promise.reject(Error('invalid city window'));
    const local = select(x0,z0,x1,z1);
    let pages;
    try {
      pages = camera === undefined ? local : withCamera(local,camera);
    } catch (error) {
      return Promise.reject(error);
    }
    const previous = target?.replacement ? visible : target?.pages ?? visible;
    if (pages.size === previous.size && [...pages].every(page => previous.has(page))) {
      if(target?.replacement) {
        target.resolve(false);
        target=undefined;
        flight?.controller.abort();
        releaseExcept(visible);
      }
      return target?.promise ?? Promise.resolve(true);
    }
    return enqueue({pages, missing:missingPages(pages)});
  }

  function enqueue(request) {
    const {pages}=request;
    target?.resolve(false);
    request.promise = new Promise((resolve, reject) => Object.assign(request, {resolve, reject}));
    target = request;
    releaseExcept(new Set([...visible, ...pages]));
    if (flight && !pages.has(flight.page)) flight.controller.abort();
    if (!running) void pump();
    return request.promise;
  }

  function dispose() {
    closed = true;
    selection = undefined;
    cameraIndex?.dispose();
    cameraIndex = undefined;
    cache.clear();
    retained = 0;
    target?.resolve(false);
    target = undefined;
    flight?.controller.abort();
    visible.clear();
    releaseExcept(visible);
  }

  function lookup(x,z) {
    if (closed || !directory || !Number.isFinite(x) || !Number.isFinite(z))
      throw Error('invalid municipal query');
    const i = Math.floor(x/81), j = Math.floor(z/81);
    const page = directory.get([Math.floor(i/9),Math.floor(j/9)].join());
    if (!page) return [];
    if (!visible.has(page)) return null;
    const {offsets,parts} = loaded.get(page);
    const key = (j-9*page.z)*9+i-9*page.x, result = [];
    for (let k=offsets[key];k<offsets[key+1];k+=2) result.push([parts[k],parts[k+1]]);
    return result;
  }

  const snapshot = () => ({pages: visible.size, buffers: bytes, peakBuffers: peakBytes,
    reads, pending: Boolean(flight)});
  try {
    await update(windowXZ);
    return {group, update, reload, snapshot, dispose, setLandmarkNight, cacheStats,
      renderRevision:() => renderRevision,
      selectionStats:() => ({scans,reused}), visibleDigests:() => Array.from(visible,p => p.sha256),
      lookup:directory && lookup, boundsXZ: city.bounds_xz_exclusive.map(v => v*city.tile_m),
      get skylineBounds() {return skylineBounds;}, originEN: city.origin_en_m, terrainSource: ground?.source};
  } catch (error) {
    dispose();
    throw error;
  }
}

// Resolve the pinned horizontal survey only. No elevation or travel rights are implied.
async function surveyGeometry(graph, island, read) {
  const {route} = island;
  const pages = new Map(), points = [], stations = [];
  let node = route.start, cost = 0, bytes = 0, length = 0;
  if (route.mode !== 'survey' || route.surface_verified !== false || !route.links.length)
    throw Error('expected unverified survey');
  for (const [id,direction] of route.links) {
    const edge = graph.edges[id];
    if (!Array.isArray(edge) || !['forward','reverse'].includes(direction))
      throw Error('unknown survey link');
    const [a,b,weight,,number] = edge;
    const reverse = direction === 'reverse';
    if (node !== (reverse ? b : a) || !Number.isSafeInteger(weight) || weight <= 0)
      throw Error('invalid survey traversal');
    const page = graph.pages[number];
    if (!pages.has(number)) {
      if (!island.shared_pages.includes(page.sha256)) throw Error('unexpected street page');
      const rows = await payload(page,read);
      const lines = new Map(rows);
      if (lines.size !== rows.length || rows.some(([key]) => graph.edges[key]?.[4] !== number))
        throw Error('inconsistent street inventory');
      pages.set(number,lines);
      bytes += page.bytes;
    }
    const line = pages.get(number).get(id);
    if (!Array.isArray(line) || line.length < 2 ||
        !line.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)))
      throw Error('invalid street axis');
    const oriented = reverse ? line.slice().reverse() : line;
    const start = length;
    for (const [i,p] of oriented.entries()) {
      if (points.length) {
        const last = points.at(-1), step = Math.hypot(p[0]-last[0],p[1]-last[1]);
        if (!i && step) throw Error('disconnected street chain');
        if (!step) continue;
        length += step;
      }
      points.push(p);
      stations.push(length);
    }
    // Python rounds each edge upwards to micrometres. Allow for summation order.
    const delta = weight - (length-start)*1e6;
    if (length === start || delta < -1e-4 || delta > 1.0001) throw Error('street length mismatch');
    cost += weight;
    node = reverse ? a : b;
  }
  if (node !== route.end || cost !== route.distance_um || bytes !== island.shared_page_bytes ||
      pages.size !== island.shared_pages.length) throw Error('survey summary mismatch');

  function at(metres) {
    if (!Number.isFinite(metres) || metres < 0 || metres > length) throw RangeError('invalid station');
    let lo = 0, hi = stations.length-1;
    while (lo+1 < hi) {
      const mid = (lo+hi)>>1;
      if (stations[mid] <= metres) lo = mid;
      else hi = mid;
    }
    const t = (metres-stations[lo])/(stations[hi]-stations[lo]);
    return points[lo].map((x,i) => x+(points[hi][i]-x)*t);
  }
  return {length,at};
}

async function inventorySource(inventory,read) {
  const report = JSON.parse(new TextDecoder().decode(await verified(name => read('',name),inventory,'.json')));
  if (report.format !== 'osage.paris.inventory/3') throw Error('unsupported city inventory');
  const {manifests} = report;
  const reader = layer => async (name,signal) => {
    const data = await read(layer,name,signal);
    if (name === manifests[layer].sha256+'.json' && manifests[layer].bytes !== data.byteLength)
      throw Error('city directory size mismatch');
    return data;
  };
  const scene = {
    footprint:manifests.footprint.sha256, skyline:manifests.buildings.sha256,
    crossing:manifests.crossing.sha256, readBoundary:reader('footprint'),
    readSkyline:reader('buildings'), readCrossing:reader('crossing')
  };
  return {report,reader,scene};
}

// Same f64 visit linearization and IGN Lambert-93 constants as pilot_scene.py and pilot_crop.py.
async function walkerFrame(content,visit,[east,north]) {
  if (content.digest!==visit || !content.frame || ![east,north].every(Number.isFinite))
    throw Error('incompatible walker frame');
  const {route}=await content.json('route'); // Compare the verified route datum before accepting poses.
  const {latitude_deg:lat,longitude_deg:lon,origin_height_m:height}=content.frame;
  const rad=Math.PI/180,e2=6.6943799901413165e-3;
  const normal=Math.sqrt(1-e2*Math.sin(lat*rad)**2);
  const xScale=6378137*Math.cos(lat*rad)/normal*rad;
  const zScale=6378137*(1-e2)/normal**3*rad;
  const n=.725607765,e=.08181919112;
  const project=({x,y,z})=>{
    const longitude=lon+x/xScale,latitude=lat-z/zScale;
    if (![x,y,z].every(Number.isFinite) || Math.abs(longitude)>180 || Math.abs(latitude)>=90)
      throw RangeError('invalid walker coordinates');
    const sine=Math.sin(latitude*rad);
    const radius=11754255.426*Math.exp(-n*(Math.atanh(sine)-e*Math.atanh(e*sine)));
    const angle=n*(longitude-3)*rad;
    const xz=[700000+radius*Math.sin(angle)-east,north-(12655612.050-radius*Math.cos(angle))];
    if (!xz.every(Number.isFinite)) throw RangeError('invalid projected coordinates');
    return {xz,feet:height+y};
  };
  return {project,route};
}

export async function loadCityAtlas({inventory,read,material,crossingMaterial,bridgeFinish,passyFinish,windowXZ,landmarkRange,cameraPaddingM,cacheBytes}) {
  const {report,scene} = await inventorySource(inventory,read);
  const layers = new Map();
  for (const [layer,cells] of Object.entries(report.present_xz)) {
    for (const [x,z] of cells) {
      const key = [x,z].join();
      if (!layers.has(key)) layers.set(key,[]);
      layers.get(key).push(layer);
    }
  }
  const view = await loadCitySkyline({...scene,atlas:report,landmarkRange,cameraPaddingM,cacheBytes,material,crossingMaterial,bridgeFinish,passyFinish,windowXZ});
  // Membership describes the entire cell, even when the point lies outside its occupied part.
  function cell(x,z) {
    const parts = view.lookup(x,z);
    if (parts === null) return null;
    const tile = [Math.floor(x/report.cell_m),Math.floor(z/report.cell_m)];
    return {tile,parts,layers:parts.length ? [...(layers.get(tile.join()) ?? [])] : []};
  }
  const bindWalker=content=>walkerFrame(content,report.visit,view.originEN);
  return {...view,cell,bindWalker,checkpoints:report.checkpoints,reviewXZ:report.review_xz,
    source:report.boundary_source};
}

export async function loadCitySurvey({inventory,read,material,crossingMaterial,halfWidth,start=0,landmarkRange,cacheBytes}) {
  if (!Number.isFinite(halfWidth) || halfWidth <= 0) throw RangeError('invalid survey window');
  const {report,reader,scene} = await inventorySource(inventory,read);
  const {manifests,island_path:island} = report;
  if (!island) throw Error('missing island route');
  if (manifests.streets.sha256 !== island.route.directory) throw Error('street revision mismatch');
  const streetRead = reader('streets');
  const graph = JSON.parse(new TextDecoder().decode(await verified(streetRead,island.route.directory,'.json')));
  if (graph.format !== 'osage.paris.streets/1') throw Error('incompatible streets');
  const {length,at} = await surveyGeometry(graph,island,streetRead);
  const window = ([x,z]) => [x-halfWidth,z-halfWidth,x+halfWidth,z+halfWidth];
  const view = await loadCitySkyline({...scene,landmarkRange,cacheBytes,
    survey:{visit:report.visit,block:report.street_source.block,graph,
      boundary:report.boundary_source.sha256,cell:report.cell_m},
    material,crossingMaterial,windowXZ:window(at(start))
  });
  let revision = 0;
  async function move(metres) {
    const point = at(metres), request = ++revision;
    const committed = await view.update(window(point));
    return committed && request === revision ? point : null;
  }
  return {name:island.name,length,at,move,group:view.group,snapshot:view.snapshot,cacheStats:view.cacheStats,
    setLandmarkNight:view.setLandmarkNight,
    dispose:() => { ++revision; view.dispose(); }};
}
