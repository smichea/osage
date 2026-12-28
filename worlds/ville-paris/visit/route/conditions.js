// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as THREE from 'three';
import {streetJoints,projectCapsules} from './sun-capsules.mjs';
import {riverSlopes,riverWaves} from './river-slopes.mjs';
import {nightLandmark} from './eiffel-night.mjs';
import {islandStairs} from './cygnes-stairs.js';
import {cygnesLanterns} from './cygnes-lanterns.js';
import {cygnesGirders,bridgeLattice} from './cygnes-girders.js';
import {grenelleLatitude} from './content.js';
import {tradingHours} from './regional-weather.js';
import {passyWeather} from './passy-weather.js';
import {crownInput,crownCards,crownViews,prepareCrowns,upstreamRoots,upstreamCards} from './cygnes-cards.js';
import {Reflector} from 'three/addons/objects/Reflector.js';

// The split deck faces have one normal per plane. A top projection
// collapses the entire height of the slab when seen from the island.
function deckCoordinates(mesh,geometry,period,{bank=false,flip=false}={}){
  const {position,normal}=geometry.attributes;
  const point=new THREE.Vector3(),axis=new THREE.Vector3(),uv=[];
  const transform=new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
  for(let i=0;i<position.count;i++){
    point.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    if(normal)axis.fromBufferAttribute(normal,i).applyNormalMatrix(transform);
    if(!bank && Math.abs(axis.y)<.001 && (axis.x || axis.z)){
      const length=Math.hypot(axis.x,axis.z);
      uv.push((axis.z*point.x-axis.x*point.z)/(period*length),point.y/period);
    }else uv.push(point.x/period,(flip?-point.z:point.z)/period);
  }
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
}

// The island piers define the edge at -12.35 m. Keep the deck triangles
// and their UVs so the surface follows both the grade and local camber.
const bridgeFinishes=new WeakMap();
function bridgeFinish(root,textures){
  if(textures.length!==6)return;
  const rail=root.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='visual/Cygnes-rail');
  if(rail?.material.name!=='Cygnes iron' || rail.geometry.attributes.position.count!==96)return;
  const point=i=>new THREE.Vector3().fromBufferAttribute(rail.geometry.attributes.position,i)
    .applyMatrix4(rail.matrixWorld);
  const a=point(48),along=point(72).sub(a);
  if(Math.abs(along.length()-4)>.001 || Math.abs(along.y)>.001)return;
  along.normalize();
  const axis=new THREE.Vector3(along.z,-along.x,-12.35-a.x*along.z+a.z*along.x);
  // One metre past the first post, between the landing and the guide turn.
  const crossing=new THREE.Vector3(along.x,along.z,-1-a.x*along.x-a.z*along.z);
  return {axis,crossing,textures};
}

function paveBridge(material,finish){
  if(!finish)return;
  bridgeFinishes.set(material,finish);
  const prepare=material.onBeforeCompile,key=material.customProgramCacheKey();
  material.customProgramCacheKey=()=>key+'-bridge-walk-v2';
  material.onBeforeCompile=function(shader,renderer){
    prepare.call(this,shader,renderer);
    shader.uniforms.deckAxis={value:finish.axis};
    shader.uniforms.deckCrossing={value:finish.crossing};
    const maps=[
      ['map_fragment','map','vMapUv','sideBase'],
      ['normal_fragment_maps','normalMap','vNormalMapUv','sideSlope'],
      ['roughnessmap_fragment','roughnessMap','vRoughnessMapUv','sideArm']
    ];
    shader.vertexShader='uniform vec3 deckAxis,deckCrossing; varying vec3 deckSide;\n'+
      shader.vertexShader.replace('#include <begin_vertex>',`
        #include <begin_vertex>
        vec3 deckPoint=vec3((modelMatrix*vec4(position,1.)).xz,1.);
        deckSide=vec3(dot(deckAxis,deckPoint),normal.y,dot(deckCrossing,deckPoint));
      `);
    shader.fragmentShader=`
      varying vec3 deckSide;
      // Integral of 22 half-period stripes. Clamp at the first and last gap.
      float deckPaint(float x){
        float t=clamp(x/.9+10.75,0.,22.);
        return .9*(.5*floor(t)+min(fract(t),.5));
      }
      uniform sampler2D sideBase,sideSlope,sideArm;
    `+shader.fragmentShader.replace('#include <map_fragment>',`
      float sideDistance=abs(deckSide.x);
      vec2 halfPixel=max(.5*fwidth(deckSide.xz),vec2(.0001));
      bool onWalk=deckSide.y>.5 && sideDistance>=10.;
      vec2 sideDx=dFdx(vMapUv),sideDy=dFdy(vMapUv);
      #include <map_fragment>
      if(onWalk){
        // A pale granite edge with a narrow joint along the sidewalk.
        float rim=1.-smoothstep(10.16,10.18,sideDistance);
        float joint=1.-smoothstep(.006,.018,abs(sideDistance-10.18));
        diffuseColor.rgb*=mix(vec3(1.42,1.5,1.72),vec3(2.,2.15,2.52),rim)*(1.-.52*joint);
      }else if(deckSide.y>.5 && abs(deckSide.z)<1.8+halfPixel.y){
        float band=(deckPaint(deckSide.x+halfPixel.x)-deckPaint(deckSide.x-halfPixel.x))/(2.*halfPixel.x);
        float endCover=(min(1.8,deckSide.z+halfPixel.y)-max(-1.8,deckSide.z-halfPixel.y))/(2.*halfPixel.y);
        vec3 paint=vec3(.56,.55,.49)+.35*diffuseColor.rgb;
        diffuseColor.rgb=mix(diffuseColor.rgb,paint,clamp(band*endCover,0.,1.));
      }
    `);
    // Rain has already expanded the roughness chunk to add shelter.
    for(const [i,[chunk,map,uv,side]] of maps.entries()){
      shader.uniforms[side]={value:finish.textures[i+3]};
      const token='texture2D( '+map+', '+uv+' )';
      const source=shader.fragmentShader.replace('#include <'+chunk+'>',THREE.ShaderChunk[chunk]);
      if(!source.includes(token))throw Error('Missing deck sample '+map);
      shader.fragmentShader=source.replaceAll(token,
        '(onWalk ? textureGrad('+side+',vMapUv,sideDx,sideDy) : textureGrad('+map+','+uv+',sideDx,sideDy))');
    }
  };
}

const passyFinishes=new WeakMap();

// The three optional roles form one finish. Apply it before weather
// variants are cloned so rain and direct sun retain the same aggregate.
export async function finishRoad(content,root,renderer,signal) {
  const roles=['roadAlbedo','roadNormal','roadArm'];
  if(!content)return;
  const walk=['walkAlbedo','walkNormal','walkArm'];
  const mixed=walk.some(role=>content.has(role));
  if(!mixed && !roles.some(role=>content.has(role)))return;
  if(mixed && !walk.every(role=>content.has(role)))throw Error('Matériau de trottoir incomplet.');
  if(!roles.every(role=>content.has(role)))throw Error('Matériau de chaussée incomplet.');
  const targets=new Set(),streets=[];
  root.updateMatrixWorld(true);
  root.traverse(node=>{
    if(mixed && node.isMesh && ['visual/Passy-avenue','visual/Passy-blocks'].includes(node.userData.name))
      streets.push(node);
    if(node.userData.name==='collider/road')node.traverse(mesh=>{
      if(mesh.isMesh && mesh.material.isMeshStandardMaterial && !mesh.material.map)targets.add(mesh);
    });
  });
  if(!targets.size && !streets.length)return;
  if(streets.length)roles.push(...walk);
  const bytes=await Promise.all(roles.map(role=>content.file(role)));
  const textures=[],surfaces=[];
  function dispose(){
    for(const mesh of streets)passyFinishes.delete(mesh);
    for(const {mesh,geometry,material,projected,dry} of surfaces){
      projected.dispose();
      dry.dispose();
      mesh.geometry=geometry;
      mesh.material=material;
    }
    for(const texture of textures){
      texture.dispose();
      texture.image.close();
    }
  }
  try {
    for(const data of bytes){
      signal.throwIfAborted();
      const image=await createImageBitmap(new Blob([data],{type:'image/jpeg'}),
        {imageOrientation:'flipY',colorSpaceConversion:'none'});
      const texture=new THREE.Texture(image);
      textures.push(texture);
      if(image.width!==1024 || image.height!==1024)throw Error('Taille de chaussée incompatible.');
      texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
      texture.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
      texture.needsUpdate=true;
    }
    signal.throwIfAborted();
    const [map,normalMap,roughnessMap]=textures;
    map.colorSpace=THREE.SRGBColorSpace;
    if(streets.length){
      textures[3].colorSpace=THREE.SRGBColorSpace;
      const finish={textures};
      for(const mesh of streets)passyFinishes.set(mesh,finish);
    }
    const paving=bridgeFinish(root,textures);
    for(const mesh of targets){
      const geometry=mesh.geometry.clone(),material=mesh.material.clone();
      deckCoordinates(mesh,geometry,4,{flip:true});
      geometry.deleteAttribute('tangent');
      material.color.setHex(0xffffff);
      Object.assign(material,{map,normalMap,roughnessMap,roughness:1,metalness:0});
      material.normalScale.setScalar(.68);
      paveBridge(material,paving);
      surfaces.push({mesh,geometry:mesh.geometry,material:mesh.material,projected:geometry,dry:material});
      mesh.geometry=geometry;
      mesh.material=material;
    }
    signal.addEventListener('abort',dispose,{once:true});
  }catch(error){
    dispose();
    throw error;
  }
}

const wetSurfaces = new Set(['collider/road', 'collider/quay', 'collider/courtyard-floor']);
const palette = {
  sun: [0xcadfee, 0xd7e9ff, 0xa39e92, 1.32, 0xfff3de, 3.35],
  sunset: [0xffead1, 0xc3dcff, 0xa59c90, 1.36, 0xffdeac, 4.25],
  day: [0xafc4d3, 0xfff4dd, 0x96a6ad, 2.3, 0xfff0d6, 2.2],
  rain: [0x82929c, 0xd0dfec, 0x75858a, 1.45, 0xc9d5df, .62],
  night: [0x222c46, 0x9db4da, 0x525b70, .56, 0xc2cee8, .31],
};

// Day and night variants of a receiver share the same live uniforms.
// A cached program retains these objects across projection changes.
function coverReceiver(mesh,original,eligible){
  const uniforms={
    rainSlope:{value:new THREE.Vector2()},coverHeights:{value:null},
    coverGrid:{value:new THREE.Vector4()},coverUnit:{value:0}
  };
  function material(wet,variant='',decorate){
    wet.customProgramCacheKey=()=> 'grenelle-rain-cover-v3'+variant+(eligible??'');
    wet.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,uniforms);
      shader.uniforms.dryTint={value:original.color};
      shader.uniforms.dryRoughness={value:original.roughness};
      shader.vertexShader='varying vec3 rainPoint;\n'+shader.vertexShader.replace(
        '#include <project_vertex>','#include <project_vertex>\n rainPoint=(modelMatrix*vec4(transformed,1.)).xyz;');
      shader.fragmentShader=`
        varying vec3 rainPoint;
        uniform vec2 rainSlope;
        uniform sampler2D coverHeights;
        uniform vec4 coverGrid;
        uniform float coverUnit, dryRoughness;
        uniform vec3 dryTint;
        float covered(vec2 pixel,float threshold){
          return step(threshold,texelFetch(coverHeights,ivec2(pixel),0).r);
        }
        float shelter(){
          vec2 pos=(rainPoint.xz+rainPoint.y*rainSlope-coverGrid.xy)/coverGrid.z-.5;
          vec2 p=floor(pos),t=fract(pos);
          float h=(rainPoint.y+.25-coverGrid.w)/(255.*coverUnit);
          return mix(mix(covered(p,h),covered(p+vec2(1,0),h),t.x),
                     mix(covered(p+vec2(0,1),h),covered(p+vec2(1,1),h),t.x),t.y);
        }
      `+shader.fragmentShader.replace('#include <map_fragment>',`
        float roof=${eligible?'('+eligible+')?shelter():1.':'shelter()'};
        diffuseColor.rgb=mix(diffuseColor.rgb,dryTint,roof);
        #include <map_fragment>
      `).replace('#include <roughnessmap_fragment>',THREE.ShaderChunk.roughnessmap_fragment.replace(
        'float roughnessFactor = roughness;', 'float roughnessFactor = mix(roughness,dryRoughness,roof);'));
      decorate?.(shader);
    };
    return wet;
  }
  return {mesh,original,uniforms,material};
}

// Orthographic rain depth over the wet receivers, built once on first rain.
// A byte stores a height, not a wet flag: stacked decks share the same texel.
function rainCover(paving,slope){
  if(!paving.length)return;
  const box=new THREE.Box3();
  for(const {mesh,bounds} of paving){
    if(bounds)box.union(bounds);
    else box.expandByObject(mesh);
  }
  if(box.isEmpty())return;
  // XZ at y=0 along the rain ray. Bound both ends of each height interval.
  for(const axis of ['x','z']){
    const a=box.min.y*slope[axis],b=box.max.y*slope[axis];
    box.min[axis]+=Math.min(a,b);
    box.max[axis]+=Math.max(a,b);
  }
  const span=box.getSize(new THREE.Vector3());
  const step=Math.max(.2,span.x/1532,span.z/1532);
  const x0=box.min.x-2*step,z0=box.min.z-2*step;
  const width=Math.ceil(span.x/step)+4,height=Math.ceil(span.z/step)+4;
  const unit=Math.max(.05,(span.y+1)/254),base=box.min.y-unit;
  const data=new Uint8Array(width*height);
  const map=new THREE.DataTexture(data,width,height,THREE.RedFormat);
  map.needsUpdate=true;
  function collect(f){
    const col=(x)=>(x-x0)/step-.5,row=(z)=>(z-z0)/step-.5;
    const left=Math.max(0,Math.ceil(col(f.x+Math.min(0,f.ux,f.vx))));
    const right=Math.min(width-1,Math.floor(col(f.x+Math.max(0,f.ux,f.vx))));
    const top=Math.max(0,Math.ceil(row(f.z+Math.min(0,f.uz,f.vz))));
    const bottom=Math.min(height-1,Math.floor(row(f.z+Math.max(0,f.uz,f.vz))));
    for(let j=top;j<=bottom;j++){
      const dz=z0+(j+.5)*step-f.z;
      for(let i=left;i<=right;i++){
        const dx=x0+(i+.5)*step-f.x;
        const u=(dx*f.vz-dz*f.vx)/f.det,v=(f.ux*dz-f.uz*dx)/f.det;
        if(u<0 || v<0 || u+v>1)continue;
        const depth=Math.round((f.y+u*f.uy+v*f.vy-base)/unit);
        const k=j*width+i;
        data[k]=Math.max(data[k],Math.min(255,depth));
      }
    }
  }
  for(const {uniforms} of paving){
    uniforms.rainSlope.value.set(slope.x,slope.z);
    uniforms.coverHeights.value=map;
    uniforms.coverGrid.value.set(x0,z0,step,base);
    uniforms.coverUnit.value=unit;
  }
  return {collect,dispose:()=>map.dispose()};
}

// A falling point keeps (x + y * slope.x, z + y * slope.z) constant.
// Use the same coordinates for first impact, shelter and moving streaks.
function surfaceHeights(shapes,covers,slope) {
  const bins = new Map(), wide = [], cell = 8;
  const key = (x, z) => x + ',' + z;
  for (const {positions, indices, riverPlane} of shapes)
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
      const y=positions[a+1],uy=positions[b+1]-y,vy=positions[c+1]-y;
      const x=positions[a]+y*slope.x,z=positions[a+2]+y*slope.z;
      const ux=positions[b]-positions[a]+uy*slope.x,uz=positions[b+2]-positions[a+2]+uy*slope.z;
      const vx=positions[c]-positions[a]+vy*slope.x,vz=positions[c+2]-positions[a+2]+vy*slope.z;
      const det = ux * vz - uz * vx;
      if (Math.abs(det) < 1e-9) continue;
      const face = {x, y, z, ux, uz, vx, vz, riverPlane, uy, vy, det};
      for(const cover of covers)cover.collect(face);
      const x0 = Math.floor(Math.min(x, x + ux, x + vx) / cell),
            x1 = Math.floor(Math.max(x, x + ux, x + vx) / cell);
      const z0 = Math.floor(Math.min(z, z + uz, z + vz) / cell),
            z1 = Math.floor(Math.max(z, z + uz, z + vz) / cell);
      // A single large deck should cost one record rather than an unbounded grid allocation.
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 256) {
        wide.push(face);
        continue;
      }
      for (let row = z0; row <= z1; row++)
        for (let col = x0; col <= x1; col++) {
          const k = key(col, row);
          if (!bins.has(k)) bins.set(k, []);
          bins.get(k).push(face);
        }
    }
  return (x, z) => {
    let highest = -Infinity, face;
    for (const set of [wide, bins.get(key(Math.floor(x / cell), Math.floor(z / cell))) ?? []])
      for (const f of set) {
        const dx = x - f.x, dz = z - f.z;
        const u = (dx * f.vz - dz * f.vx) / f.det, v = (f.ux * dz - f.uz * dx) / f.det;
        if (u >= 0 && v >= 0 && u + v <= 1) {
          const y = f.y + u * f.uy + v * f.vy;
          if (y > highest) {
            highest = y;
            face = f;
          }
        }
      }
    if (!face) return;
    // Recover the world-space tangent for splash rings. A vertical wall
    // intercepts rain but cannot carry a horizontal ring.
    const gx=face.uy*face.vz-face.vy*face.uz,gz=face.ux*face.vy-face.vx*face.uy;
    const ground=face.det-gx*slope.x-gz*slope.z;
    return {
      floor:highest,riverPlane:face.riverPlane,span:face.riverPlane?14:7,
      dx:Math.abs(ground)<1e-9?Infinity:gx/ground,
      dz:Math.abs(ground)<1e-9?Infinity:gz/ground
    };
  };
}

const fallSpeed=6.4;
const rainSide=23,rainSpacing=.95;
function rainfall(scene, shapes, paving, streets, slope, impacts) {
  // The far bank must not increase the texel spacing at the passage.
  const covers=[paving.filter(row=>!row.island),streets,paving.filter(row=>row.island)]
    .map(group=>rainCover(group,slope)).filter(Boolean);
  const height = surfaceHeights(shapes,covers,slope);
  const side = rainSide, spacing = rainSpacing, count = side * side, columns = [];
  const ring = Array.from({length: 7}, (_, i) => [Math.cos(i * Math.PI / 3), Math.sin(i * Math.PI / 3)]);
  const coords =
      new THREE.BufferAttribute(new Float32Array(count * 14 * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const geo = new THREE.BufferGeometry().setAttribute('position', coords);
  const material =
      new THREE.LineBasicMaterial({color: 0xb8d3e3, transparent: true, opacity: .60, depthWrite: false});
  const mesh = new THREE.LineSegments(geo, material);
  mesh.name = 'visit-rain';
  mesh.frustumCulled = false;
  scene.add(mesh);
  let lastX, lastZ, lastSeconds;
  const noise = (x, z, salt) => {
    const h = Math.sin(x * 127.1 + z * 311.7 + salt) * 43758.5453123;
    return h - Math.floor(h);
  };
  return {
    mesh,slope,
    draw(camera, seconds) {
      const cx=Math.floor((camera.x+camera.y*slope.x)/spacing);
      const cz=Math.floor((camera.z+camera.y*slope.z)/spacing);
      if (cx === lastX && cz === lastZ && seconds === lastSeconds) return;
      lastSeconds = seconds;
      if (cx !== lastX || cz !== lastZ) {
        lastX = cx;
        lastZ = cz;
        columns.length = 0;
        for (let r = 0; r < side; r++)
          for (let c = 0; c < side; c++) {
            const gx = cx + c - (side >> 1), gz = cz + r - (side >> 1);
            const u=noise(gx,gz,1),v=noise(gx,gz,2);
            const x = (gx + u) * spacing, z = (gz + v) * spacing;
            const support = height(x, z);
            if (support)
              columns.push({x,z,u,v,slot:4*(r*side+c),...support,phase:noise(gx,gz,3),
                speed:slope.x || slope.z ? fallSpeed : 5.4 + noise(gx,gz,4)*2});
          }
      }
      const data=impacts?.map.image.data;
      if(data){
        data.fill(0);
        impacts.origin.set((cx-(side>>1))*spacing,(cz-(side>>1))*spacing,slope.x,slope.z);
        impacts.map.needsUpdate=true;
      }
      let next = columns.length * 2;
      columns.forEach(({x, z, floor, span, dx, dz, phase, speed, u, v, slot, riverPlane}, i) => {
        const fall = seconds * speed / span + phase;
        const y = floor + span * (1 - (fall - Math.floor(fall)));
        const tip=Math.max(floor,y-.25);
        coords.setXYZ(i*2,x-slope.x*y,y,z-slope.z*y);
        coords.setXYZ(i*2+1,x-slope.x*tip,tip,z-slope.z*tip);
        // A short expanding ripple marks the previous drop's impact on its actual surface.
        const age = (fall - Math.floor(fall)) * span / speed;
        if (age < .20 && Math.hypot(dx, dz) < 1) {
          const radius = .015 + .43 * age;
          if(data && riverPlane){
            data[slot]=Math.round(255*u);
            data[slot+1]=Math.round(255*v);
            data[slot+2]=Math.round(255*age/.20);
            data[slot+3]=255;
          }
          for (let k = 0; k < 6; k++)
            for (let j = k; j <= k + 1; j++) {
              const sx = radius * ring[j][0], sz = radius * ring[j][1];
              coords.setXYZ(next++, x - slope.x*floor + sx, floor + dx * sx + dz * sz + .008, z - slope.z*floor + sz);
            }
        }
      });
      geo.setDrawRange(0, next);
      mesh.userData.rainColumns = columns.length;
      coords.needsUpdate = true;
    },
    dispose() {
      for(const cover of covers)cover.dispose();
      geo.dispose();
      material.dispose();
    }
  };
}

// Each authored lantern has a small disconnected linen panel. Group its face corners
// in world space to recover the light position, including the glTF node placement.
function panelCentres(mesh) {
  const points = mesh.geometry.getAttribute('position'), clusters = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < points.count; i++) {
    p.fromBufferAttribute(points, i).applyMatrix4(mesh.matrixWorld);
    let box = clusters.find(c => c.distanceToPoint(p) < .25);
    if (!box) {
      box = new THREE.Box3();
      clusters.push(box);
    }
    box.expandByPoint(p);
  }
  return clusters.map(box => box.getCenter(new THREE.Vector3()));
}

// Illustrative distant elevations. Keep the photographed frontage and
// every surface which already has UVs or an authored material.
function bayTexture() {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 512;
  const ctx = tile.getContext('2d');
  const paint = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };
  paint(0, 0, 512, 512, '#fff');
  for (let row = 0; row < 4; row++) {
    const top = 128 * row;
    paint(0, top, 512, 5, '#bcbdc2');
    paint(0, top + 6, 512, 2, '#edeae6');
    for (let col = 0; col < 4; col++) {
      const x = col * 128 + 36, y = top + 21;
      paint(x - 4, y - 4, 64, 88, '#e1dedb');
      paint(x, y, 56, 80, '#3c4755');
      paint(x + 5, y + 7, 49, 71, ['#798ea1', '#597184', '#9aa8ad', '#475568'][(col * 3 + row * row) % 4]);
      if ((col + 2 * row) % 3 === 1) paint(x + 5, y + 7, 49, 34, '#c8cbc9');
      paint(x + 26, y, 4, 80, '#edece8');
      paint(x, y + 20, 56, 3, '#edece8');
      paint(x - 6, y + 80, 68, 4, '#fff');
      paint(x - 6, y + 84, 68, 6, '#a8a6a7');
      for (let i = 0; i < 10; i++) paint(x - 5 + i * 7, y + 62, 2, 18, '#34393c');
      paint(x - 6, y + 60, 70, 3, '#292d31');
    }
  }
  const texture = new THREE.CanvasTexture(tile);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.name = 'Illustrative bays';
  return texture;
}

// Only accept the paired indexed triangles of a vertical extrusion.
// A constant sample on the blank margin preserves roof and end caps.
function bayGeometry(source) {
  const {position: p, normal: n, uv} = source.attributes;
  if (!p || !n || uv || !source.index) return;
  const index = source.index.array, coords = new Float32Array(p.count * 2).fill(.025);
  let faces = 0;
  for (let i = 0; i + 5 < index.length; i += 3) {
    const a = index[i], b = index[i + 1], c = index[i + 2], d = index[i + 4];
    if (Math.abs(n.getY(a)) > .001 || index[i + 3] !== b || index[i + 5] !== c || p.getX(a) !== p.getX(c) ||
        p.getZ(a) !== p.getZ(c) || p.getX(b) !== p.getX(d) || p.getZ(b) !== p.getZ(d) ||
        Math.abs(p.getY(a) - p.getY(b)) > .001 || Math.abs(p.getY(c) - p.getY(d)) > .001)
      continue;
    const width = Math.hypot(p.getX(b) - p.getX(a), p.getZ(b) - p.getZ(a));
    const height = p.getY(c) - p.getY(a);
    if (width < 2.1 || height < 2.6) continue;
    const u = Math.round(width / 3.1) / 4, v = Math.round(height / 3.2) / 4;
    coords.set([0, 0], 2 * a);
    coords.set([u, 0], 2 * b);
    coords.set([0, v], 2 * c);
    coords.set([u, v], 2 * d);
    faces++;
    i += 3;
  }
  if (!faces) return;
  const geometry = source.clone();
  geometry.setAttribute('uv', new THREE.BufferAttribute(coords, 2));
  return geometry;
}

function sameBasis(a,b) {
  for (let i=0; i<12; i++) if (Math.abs(a[i]-b[i])>1e-10) return false;
  return true;
}

// The visit polygon lies in local XZ with a translation to water level.
// Use Reflector only for the clipped view. Keep the existing lit surface.
function seine(mesh, prepareDetail, reflectionWindow, samples) {
  const slopes = riverSlopes();
  // Each repeated tile must advance by whole periods before the regional
  // clock wraps. Manual presets use the original continuous velocities.
  const waves=riverWaves;
  const drift=waves.map(([width,x,z])=>new THREE.Vector3(width,x,z));
  let period=0;
  function setPeriod(seconds=0){
    if(seconds===period)return;
    period=seconds;
    waves.forEach(([width,x,z],i)=>{
      const fit=v=>seconds?Math.round(v*seconds/width)*width/seconds:v;
      drift[i].set(width,fit(x),fit(z));
    });
  }
  const impacts={
    map:new THREE.DataTexture(new Uint8Array(4*rainSide*rainSide),rainSide,rainSide),
    origin:new THREE.Vector4(),strength:{value:0}
  };
  impacts.map.needsUpdate=true;
  const mirror = new Reflector(mesh.geometry, {textureWidth: 640, textureHeight: 360, multisample: 0});
  mirror.rotation.x = -Math.PI / 2;
  mirror.position.setFromMatrixPosition(mesh.matrixWorld);
  mirror.updateMatrixWorld();
  const material = mesh.material.clone(), time = {value: 0};
  const eye = new THREE.Matrix4(), lens = new THREE.Matrix4();
  const textureMatrix = mirror.material.uniforms.textureMatrix;
  const lookup = new THREE.Matrix4(), translation = new THREE.Matrix4();
  const previous = new THREE.Matrix4();
  const limit = reflectionWindow?.(mesh);
  let shifted = false, limited = false;
  const state = {time, samples, blend:{value:1}, sampledBlend:1, refreshes: 0, dirty: true,
    sampledAt: -1, pedestrianRange: 35, motion: 'full', windowed: !!limit, rejectEmpty: !!limit};
  // An invisible receiver bypasses the material hook. Keep the last actual
  // sample and force a fresh draw when the surface re-enters the view.
  const restoreCulling = limit?.installCulling(
    () => mesh.material === material && state.windowed && state.rejectEmpty,
    () => { state.dirty = true; });
  let detail;
  if(prepareDetail)prepareDetail().then(result=>{
    detail=result;
    if(result)state.dirty=true;
  });
  material.userData.seine = state;
  material.onBeforeRender = (renderer, scene, camera) => {
    // Accessibility can freeze the waves while regional light keeps changing.
    const clock=state.weatherSeconds??time.value;
    // Compare with the last actual mirror pass, not the last eye frame.
    const delta=Math.abs(state.blend.value-state.sampledBlend);
    const stable=delta===0 || (delta<1/128 && state.blend.value<1);
    // Impacts and short-step reprojection can reach outside the dry footprint.
    const restrict = state.windowed && limit && state.motion === 'full' && impacts.strength.value === 0;
    if (!state.dirty && (!limited || restrict) && stable &&
        Math.abs(clock - state.sampledAt) < .25 && lens.equals(camera.projectionMatrix)) {
      if (eye.equals(camera.matrixWorld)) {
        lookup.copy(textureMatrix.value);
        shifted = false;
        return;
      }
      const a = eye.elements, b = camera.matrixWorld.elements;
      const dx = a[12]-b[12], dz = a[14]-b[14];
      if (state.motion !== 'full' && b[13]-mirror.position.y >= 4 &&
          a[13] === b[13] && dx*dx+dz*dz < .025*.025 &&
          // Forward travel changes the apparent scale of nearby reflections.
          (state.motion!=='rain' || Math.abs(dx*b[8]+dz*b[10])<.003) &&
          !(shifted && previous.equals(camera.matrixWorld)) &&
          sameBasis(a,b)) {
        lookup.copy(textureMatrix.value);
        // The proxy's XY axes are world X and negative world Z.
        if(state.motion==='ray' || state.motion==='rain')
          lookup.multiply(translation.makeTranslation(dx,-dz,0));
        shifted = true;
        previous.copy(camera.matrixWorld);
        return;
      }
    }
    const reset = renderer.info.autoReset;
    // District roots are direct scene children. Keep nearby people in the
    // reflection and restore distant ones before drawing the main view.
    // A cached rain streak would outlive the drop and its splash.
    const hidden = scene.children.filter(n => n.visible && (n.name==='visit-rain' ||
        (n.name.startsWith('district-passer/') && n.position.distanceTo(camera.position)>state.pedestrianRange)));
    try {
      for (const n of hidden) n.visible = false;
      mesh.visible = false;
      renderer.info.autoReset = false;
      const target=mirror.getRenderTarget();
      const reflect=()=>mirror.onBeforeRender(renderer, scene, camera);
      const trees=state.drawTrees ? ()=>state.drawTrees(scene,target,reflect) : reflect;
      const render=state.samples ? ()=>state.samples.draw(scene,target,trees) : trees;
      const draw=detail ? ()=>detail.draw(camera,target,mirror.position.y,render) : render;
      if (restrict) {
        // The three filtered RG samples form a convex combination. Each
        // signed component is at most .625. The vertical term also includes
        // a dot with a unit eye ray. Cover every drift time until refresh.
        const slope=.625*Math.SQRT2, v=camera.matrixWorldInverse.elements;
        limit(camera,target,.085*slope,.2*slope*(1+Math.hypot(v[1],v[9])),draw);
      } else draw();
      limited = !!restrict;
      lookup.copy(textureMatrix.value);
      shifted = false;
      eye.copy(camera.matrixWorld);
      lens.copy(camera.projectionMatrix);
      state.sampledAt = clock;
      state.sampledBlend = state.blend.value;
      state.refreshes++;
      state.dirty = false;
    } finally {
      for (const n of hidden) n.visible = true;
      mesh.visible = true;
      renderer.info.autoReset = reset;
    }
  };
  material.onBeforeCompile = shader => {
    shader.uniforms.seineBlend = state.blend;
    shader.uniforms.seineTime = time;
    shader.uniforms.seineDrift = {value:drift};
    shader.uniforms.rainHits = {value:impacts.map};
    shader.uniforms.rainOrigin = {value:impacts.origin};
    shader.uniforms.rainStrength = impacts.strength;
    shader.uniforms.seineSlopes = {value: slopes};
    shader.uniforms.seineMap = mirror.material.uniforms.tDiffuse;
    shader.uniforms.seineMatrix = {value: lookup};
    shader.vertexShader = `
      varying vec4 riverUV;
      varying vec3 riverPoint;
      uniform mat4 seineMatrix;
    ` + shader.vertexShader.replace('#include <project_vertex>', `
      #include <project_vertex>
      riverPoint = (modelMatrix * vec4(transformed, 1.)).xyz;
      riverUV = seineMatrix * vec4(transformed.x, -transformed.z, 0., 1.);
    `);
    shader.fragmentShader = `
      varying vec4 riverUV;
      varying vec3 riverPoint;
      uniform float seineTime,seineBlend;
      uniform vec3 seineDrift[3];
      uniform sampler2D seineMap;
      uniform sampler2D rainHits;
      uniform vec4 rainOrigin;
      uniform float rainStrength;
      vec2 impactSlope(vec2 p,ivec2 cell) {
        if(any(lessThan(cell,ivec2(0))) || any(greaterThanEqual(cell,textureSize(rainHits,0))))return vec2(0.);
        vec4 hit=texelFetch(rainHits,cell,0);
        vec2 d=(p-vec2(cell)-hit.xy)*${rainSpacing};
        float r=length(d);
        float crest=.015+.086*hit.z;
        float band=1.-smoothstep(.0,.032,abs(r-crest));
        return d/max(r,.008)*(.24*band*(1.-hit.z)*hit.w);
      }
      uniform sampler2D seineSlopes;
      vec2 ripple(float scale, vec2 drift) {
        return 1.25 * (texture2D(seineSlopes, (riverPoint.xz + drift * seineTime) / scale).rg - .5);
      }
    ` + shader.fragmentShader.replace('#include <opaque_fragment>', `
      vec2 slope = .36 * ripple(seineDrift[0].x, seineDrift[0].yz)
                 + .34 * ripple(seineDrift[1].x, seineDrift[1].yz)
                 + .30 * ripple(seineDrift[2].x, seineDrift[2].yz);
      if(rainStrength>0.){
        vec2 p=(riverPoint.xz+rainOrigin.zw*riverPoint.y-rainOrigin.xy)/${rainSpacing};
        ivec2 c=ivec2(floor(p-.5));
        float nearWater=1.-smoothstep(.025,.12,length(fwidth(riverPoint.xz)));
        if(nearWater>0.){
          slope+=rainStrength*nearWater*(impactSlope(p,c)+impactSlope(p,c+ivec2(1,0))
              +impactSlope(p,c+ivec2(0,1))+impactSlope(p,c+ivec2(1,1)));
        }
      }
      vec3 wave = normalize(vec3(slope.x, 1., slope.y));
      vec3 eyeRay = normalize(cameraPosition - riverPoint);
      float incidence = clamp(dot(eyeRay, wave), 0., 1.);
      float fresnel = .021 + .979 * pow(1. - incidence, 5.);
      vec2 wobble = (viewMatrix * vec4(slope.x, 0., slope.y, 0.)).xy;
      wobble.y += dot(slope, eyeRay.xz);
      vec2 uv = riverUV.xy / riverUV.w + wobble * vec2(.085, .2);
      vec3 reflected = texture2D(seineMap, clamp(uv, .0015, .9985)).rgb;
      vec3 body = outgoingLight * vec3(.34, .48, .47) * (1. + slope.y);
      outgoingLight = mix(outgoingLight, mix(body, reflected, fresnel), seineBlend);
      #include <opaque_fragment>
    `);
  };
  return {mesh, day: mesh.material, order: mesh.renderOrder, material, time, mirror, slopes, impacts, setPeriod,
    restoreCulling,samples};
}

// Eight staggered courses. The relief and diffuse term share a linear
// tile, so mortar stays recessed as the filtering footprint grows.
export function cygnesStone(anisotropy) {
  const size=512, span=size/8, pixels=new Uint8Array(size*size*4);
  let seed=127;
  function random() {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return seed/4294967296;
  }
  const tone=Array.from({length:64},()=>.73+.21*random());
  for(let y=0;y<size;y++){
    const row=Math.floor(y/span);
    for(let x=0;x<size;x++){
      const s=(x+(row%2)*span/2)%size;
      const stone=tone[row*8+Math.floor(s/span)];
      const u=s%span+.5, v=y%span+.5;
      const edge=Math.min(2*u,2*(span-u),v,span-v)+random()*.75;
      const bevel=Math.min(1,Math.max(0,(edge-.65)/2.1));
      const speckle=(random()-.5)*.19;
      const value=.38+bevel*(stone-.38)+speckle;
      const i=4*(y*size+x);
      pixels[i]=Math.round(255*Math.min(1,value));
      pixels[i+1]=Math.round(255*Math.min(1,value*.98));
      pixels[i+2]=Math.round(255*Math.min(1,value*.94));
      pixels[i+3]=255;
    }
  }
  const tile=new THREE.DataTexture(pixels,size,size);
  tile.name='Cygnes limestone';
  tile.wrapS=tile.wrapT=THREE.RepeatWrapping;
  tile.generateMipmaps=true;
  tile.minFilter=THREE.LinearMipmapLinearFilter;
  tile.magFilter=THREE.LinearFilter;
  tile.anisotropy=Math.min(4,anisotropy);
  tile.needsUpdate=true;
  return tile;
}

// Sweep one shared section at each join of the cooked island wall.
// The horizontal outline is clockwise in x,z. Its left normal faces water.
export function cygnesCoping(ground,tile){
  const {capTriangles:cap,treesFirst}=ground.userData;
  const {index,attributes:{position}}=ground.geometry;
  if(!index || !Number.isInteger(cap) || cap<1)return;
  const count=cap+2,first=cap*3;
  if(treesFirst!==cap+2*count || index.count<first+6*count)return;
  const vertex=i=>new THREE.Vector3().fromBufferAttribute(position,index.getX(first+i));
  const ring=[],normals=[],lengths=[];
  let area=0;
  for(let i=0;i<count;i++){
    const a=vertex(i*6+5),b=vertex(i*6+2),base=vertex(i*6);
    if(!b.equals(vertex(((i+1)%count)*6+5)) || a.y!==b.y ||
       a.x!==base.x || a.z!==base.z || Math.abs(a.y-base.y-1.43)>.001)return;
    const dx=b.x-a.x,dz=b.z-a.z,length=Math.hypot(dx,dz);
    if(!(length>2))return;
    area+=a.x*b.z-b.x*a.z;
    ring.push(a);
    normals.push(new THREE.Vector3(-dz/length,0,dx/length));
    lengths.push(length);
  }
  if(!(area<0))return;
  // Outward offset, elevation relative to turf, tile row, linear tone.
  const profile=[
    [-.008,-.025,-.28,.48],[-.008,.065,-.06,.79],
    [.012,.085,0,1],[.282,.085,1,1],[.31,.057,1.08,.94],
    [.31,-.105,1.87,.78],[.286,-.129,2,.61],[.042,-.129,3,.42],
    [.042,-1.02,7,.68],[.042,-1.23,8,.32],[.042,-1.43,9,.22]
  ];
  const sections=[];
  for(let i=0;i<count;i++){
    const left=normals[(i+count-1)%count],right=normals[i];
    const join=left.clone().add(right);
    const scale=join.dot(right);
    if(!(scale>0) || join.length()>3.2*scale)return;
    join.divideScalar(scale);
    sections.push(profile.map(([out,y])=>ring[i].clone().addScaledVector(join,out).setY(ring[i].y+y)));
  }
  const positions=[],colors=[],uv=[],indices=[];
  let course=0;
  for(let i=0;i<count;i++){
    const next=(i+1)%count,a=sections[i],b=sections[next];
    const end=course+Math.round(lengths[i]/.65);
    for(let j=0;j<profile.length-1;j++){
      const start=positions.length/3;
      for(const [section,k,u] of [[a,j,course],[a,j+1,course],[b,j+1,end],[b,j,end]]){
        const {x,y,z}=section[k],tone=profile[k][3];
        positions.push(x,y,z);
        colors.push(.79*tone,.72*tone,.59*tone);
        uv.push(u/8,profile[k][2]/8);
      }
      indices.push(start,start+1,start+2,start,start+2,start+3);
    }
    course=end;
  }
  const geometry=new THREE.BufferGeometry();
  for(const [key,data,width] of [['position',positions,3],['color',colors,3],['uv',uv,2]])
    geometry.setAttribute(key,new THREE.Float32BufferAttribute(data,width));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({
    vertexColors:true,map:tile,bumpMap:tile,bumpScale:.42,roughness:.86
  }));
  mesh.name='Cygnes limestone coping';
  return mesh;
}

// The cooked model has baked light but no UVs. Keep the two vertical
// projections aligned and wrap each noise octave before interpolation.
function barkTile(){
  const size=256,data=new Uint8Array(size*size*4);
  let seed=482;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const grid=Float32Array.from({length:size*size},random);
  function patch(u,v,w,h){
    const x=u*w,y=v*h,i=Math.floor(x),j=Math.floor(y);
    const a=x-i,b=y-j;
    const start=i&(w-1),end=(i+1)&(w-1);
    const row=(j&(h-1))*size,next=((j+1)&(h-1))*size;
    return (grid[row+start]*(1-a)+grid[row+end]*a)*(1-b)
      +(grid[next+start]*(1-a)+grid[next+end]*a)*b;
  }
  for(let i=0;i<size*size;i++){
    const u=(i%size)/size,v=Math.floor(i/size)/size;
    const s=u+.09*patch(u,v,8,4)+.021*patch(u,v,32,16)+.006*patch(u,v,64,64);
    const ridge=patch(s,v,32,8),fine=patch(s,v,128,32);
    const fissure=Math.max(0,1-7*Math.abs(ridge-.5+.18*(fine-.5)));
    const fleck=patch(u,v,8,8)+.35*patch(s,v,32,32)+.16*random();
    const pale=THREE.MathUtils.smoothstep(fleck,.86,.96);
    const tone=100+47*(ridge-.5)+55*(fine-.5)+28*random()-67*fissure;
    data.set([tone+56*pale,tone+8+76*pale,tone+15+88*pale,255],4*i);
  }
  const tile=new THREE.DataTexture(data,size,size);
  tile.wrapS=tile.wrapT=THREE.RepeatWrapping;
  tile.generateMipmaps=true;
  tile.minFilter=THREE.LinearMipmapLinearFilter;
  tile.magFilter=THREE.LinearFilter;
  tile.needsUpdate=true;
  return tile;
}

export function cygnesBark(trees){
  const originals=new Map(),variants=new Map();
  let tile;
  for(const tree of trees){
    const base=tree.material;
    if(!base.isMeshStandardMaterial || !base.vertexColors || base.map ||
       !tree.geometry.attributes.color || !tree.geometry.attributes.normal)continue;
    if(!variants.has(base)){
      tile??=barkTile();
      const material=base.clone();
      material.customProgramCacheKey=()=>'cygnes-bark-v1';
      material.onBeforeCompile=shader=>{
        shader.uniforms.barkTile={value:tile};
        const vary='varying vec4 barkPoint; varying vec3 barkAxis;\n';
        shader.vertexShader=vary+shader.vertexShader.replace('#include <begin_vertex>',`
          #include <begin_vertex>
          barkPoint=vec4((modelMatrix*vec4(position,1.)).xyz,step(color.g,color.r));
          barkAxis=mat3(modelMatrix)*normal;`);
        shader.fragmentShader=vary+'uniform sampler2D barkTile;\n'+
          shader.fragmentShader.replace('#include <color_fragment>',`
          #include <color_fragment>
          if(barkPoint.w>.5){
            vec3 p=barkPoint.xyz*.65;
            vec3 w=barkAxis*barkAxis;
            w*=w;
            w/=max(dot(w,vec3(1.)),.00001);
            vec3 grain=w.x*texture2D(barkTile,p.zy).rgb
                      +w.y*texture2D(barkTile,p.xz).rgb
                      +w.z*texture2D(barkTile,p.xy).rgb;
            diffuseColor.rgb*=mix(grain*2.,vec3(1.),smoothstep(10.,25.,length(vViewPosition)));
          }`);
      };
      variants.set(base,material);
    }
    originals.set(tree,base);
    tree.material=variants.get(base);
  }
  return ()=>{
    for(const [tree,base] of originals)tree.material=base;
    for(const material of variants.values())material.dispose();
    tile?.dispose();
  };
}

// The pinned access kit has a horizontal triangulated cap followed by
// bank walls and tree proxies. Work in a 32 x 64 m frame at the bridge.
export function cygnesVerge(ground,walk,wall,roots) {
  const shape=ground.geometry, cap=ground.userData.capTriangles;
  if(!cap || !shape.index || roots.length!==8)return;
  const path=walk.geometry.attributes.position;
  const x0=(path.getX(0)+path.getX(5))/2, z0=(path.getZ(0)+path.getZ(5))/2;
  const dx=(path.getX(1)+path.getX(2))/2-x0,dz=(path.getZ(1)+path.getZ(2))/2-z0;
  const length=Math.hypot(dx,dz),u=dx/length,v=dz/length;
  const local=(x,z)=>[16+(x-x0)*v-(z-z0)*u,4+(x-x0)*u+(z-z0)*v];
  const geometry=shape.clone(),p=geometry.attributes.position;
  const uv=new THREE.BufferAttribute(new Float32Array(p.count*2),2);
  geometry.setAttribute('uv',uv);
  const height=p.getY(shape.index.getX(0));
  const banks=[],exclude=[];
  function gather(mesh,count,list){
    const pos=mesh.attributes.position;
    for(let i=0;i<count;i+=3){
      const ids=[i,i+1,i+2].map(j=>mesh.index.getX(j));
      const [[a,b],[c,d],[e,f]]=ids.map(j=>local(pos.getX(j),pos.getZ(j)));
      if(list===banks)ids.forEach(j=>{
        const [s,t]=local(pos.getX(j),pos.getZ(j));
        uv.setXY(j,s/32,t/64);
      });
      if(Math.min(b,d,f)>65)continue;
      const det=(c-a)*(f-b)-(e-a)*(d-b);
      if(Math.abs(det)<1e-7)continue;
      list.push((s,t)=>{
        const m=((s-a)*(f-b)-(t-b)*(e-a))/det;
        const n=((t-b)*(c-a)-(s-a)*(d-b))/det;
        return m>=0 && n>=0 && m+n<=1;
      });
    }
  }
  gather(shape,3*cap,banks);
  for(const mesh of [walk,wall])gather(mesh.geometry,mesh.geometry.index.count,exclude);
  const bases=roots.map(n=>local(n.position.x,n.position.z));
  const width=512,rows=1024,rgba=new Uint8Array(width*rows*4);
  let seed=127;
  const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const grid=Float32Array.from({length:257*513},random);
  function patch(s,t){
    const x=Math.floor(s),y=Math.floor(t),i=x+257*y,a=s-x,b=t-y;
    return (grid[i]*(1-a)+grid[i+1]*a)*(1-b)+(grid[i+257]*(1-a)+grid[i+258]*a)*b;
  }
  const clamp=x=>Math.min(1,Math.max(0,x));
  const positions=[],colors=[],normals=[];
  const free=(s,t)=>banks.some(test=>test(s,t))&&!exclude.some(test=>test(s,t));
  for(let y=0;y<rows;y++)for(let x=0;x<width;x++){
    const s=(x+.5)/16,t=(y+.5)/16;
    const blend=clamp(Math.min(s,32-s,t,64-t)/3);
    const noise=.5*patch(s*.55,t*.55)+.3*patch(s*2,t*2)+.2*patch(s*7,t*7);
    let radius=Infinity;
    for(const [a,b] of bases)radius=Math.min(radius,(s-a)**2+(t-b)**2);
    const bare=clamp(1.3-radius*.68+(noise-.5)*1.8);
    const green=clamp(.24+.78*noise+.28*(random()-.5));
    const i=4*(y*width+x);
    rgba[i]=255*(1-blend*(1-green*(1-.18*bare)));
    rgba[i+1]=255*(1-blend*(1-green*(1-.62*bare)));
    rgba[i+2]=255*(1-blend*(1-green*(1-.5*bare)));
    rgba[i+3]=255;
    // Leave room for the blade tips and fade density at the patch boundary.
    const density=.026+.126*Math.exp(-((t-17)**2)/105);
    if(random()>density*blend*(1-bare)*noise || !free(s,t) ||
       !free(s+.09,t)||!free(s-.09,t)||!free(s,t+.09)||!free(s,t-.09))continue;
    if(positions.length>=39996*9)continue;
    const px=x0+(s-16)*v+(t-4)*u,pz=z0-(s-16)*u+(t-4)*v;
    const h=(.05+.087*random())*(.5+noise),tone=.54+.6*random();
    for(let k=0;k<4;k++){
      const angle=Math.PI*2*random(),a=Math.cos(angle),b=Math.sin(angle);
      const lean=.019+.052*random(),w=.009+.01*random();
      positions.push(px-w*b,height,pz+w*a,px+w*b,height,pz-w*a,
        px+lean*a,height+h*(.62+.38*random()),pz+lean*b);
      colors.push(.052,.073,.018,.052,.073,.018,.28*tone,.42*tone,.083*tone);
      for(let j=0;j<3;j++)normals.push(0,1,0);
    }
  }
  const map=new THREE.DataTexture(rgba,width,rows);
  map.name='Cygnes verge';
  map.generateMipmaps=true;
  map.minFilter=THREE.LinearMipmapLinearFilter;
  map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const material=ground.material.clone();
  material.shadowSide=THREE.BackSide;
  material.map=map;
  const blades=new THREE.BufferGeometry();
  for(const [key,data] of [['position',positions],['normal',normals],['color',colors]])
    blades.setAttribute(key,new THREE.Float32BufferAttribute(data,3));
  const grass=new THREE.Mesh(blades,new THREE.MeshStandardMaterial({
    vertexColors:true,side:THREE.DoubleSide,roughness:1,emissive:0x363c14,
  }));
  grass.name='Cygnes grass';
  grass.receiveShadow=true;
  return {grass,map,surface:{mesh:ground,geometry,material,original:shape,day:ground.material}};
}

// Each aligned 4 x 4 block contains all sixteen ranks. At every
// quarter of the transition each 2 x 2 quadrant gains one pixel.
export function groveRanks(){
  let seed=127;
  function permutation(){
    const row=[0,1,2,3];
    for(let i=3;i>0;i--){
      seed=(Math.imul(seed,1664525)+1013904223)>>>0;
      const j=Math.floor(seed*(i+1)/4294967296);
      [row[i],row[j]]=[row[j],row[i]];
    }
    return row;
  }
  const pixels=new Uint8Array(64*64);
  for(let y=0;y<64;y+=4)for(let x=0;x<64;x+=4){
    const order=Array.from({length:4},permutation);
    for(let q=0;q<4;q++){
      const cells=permutation();
      for(let group=0;group<4;group++){
        const cell=cells[group];
        const dx=2*(q%2)+cell%2,dy=2*(q>>1)+(cell>>1);
        pixels[(y+dy)*64+x+dx]=4*group+order[group][q];
      }
    }
  }
  return pixels;
}

// Both visible meshes use the same ordered screen mask. Sampling object-space
// noise separately would leave gaps where the two silhouettes overlap.
function groveMask(material,levels,detailed,ranks,crowns) {
  material.customProgramCacheKey=()=>detailed?'cygnes-tree':'cygnes-proxy';
  material.onBeforeCompile=shader=>{
    if(crowns){
      shader.uniforms.crowns={value:crowns};
      shader.fragmentShader='uniform highp sampler2DArray crowns; flat in float crownView;\n'+
        shader.fragmentShader.replace('#include <map_fragment>',`
          if(crownView>0.){
            vec4 leaf=texture(crowns,vec3(${material.map?'vMapUv':'vUv'},crownView-1.),.5);
            if(leaf.a<.5)discard;
            // Shelter the wood under the crown more than the outer foliage.
            float foliage=smoothstep(.0,.06,(leaf.g-leaf.r)/leaf.a);
            diffuseColor.rgb*=leaf.rgb/leaf.a*mix(.38,.72,foliage);
          }else{
            #include <map_fragment>
          }
        `).replace('#include <normal_fragment_begin>',`
          #include <normal_fragment_begin>
          if(crownView>0. && !gl_FrontFacing)normal=-normal;
        `).replace('#include <lights_fragment_end>',`
          #include <lights_fragment_end>
          // The planes have no leaf-scale normals for the direct highlight.
          if(crownView>0.)reflectedLight.directSpecular=vec3(0.);
        `);
    }
    shader.uniforms.groveLevels={value:levels};
    shader.uniforms.groveRanks={value:ranks};
    shader.vertexShader=`
      uniform float groveLevels[9];
      ${detailed?'':'attribute float groveSlot; attribute float crownLayer; flat out float crownView;'}
      flat out float groveCoverage;
    `+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      ${detailed?'':'crownView=crownLayer;'}
      groveCoverage=groveLevels[${detailed?'gl_InstanceID+1':'int(groveSlot)'}];
    `);
    shader.fragmentShader='uniform highp sampler2D groveRanks; flat in float groveCoverage;\n'+shader.fragmentShader.replace(
      '#include <alphatest_fragment>',`
      #include <alphatest_fragment>
      if(groveCoverage>0. && groveCoverage<16.){
        ivec2 cell=ivec2(gl_FragCoord.xy) & ivec2(63);
        float rank=round(texelFetch(groveRanks,cell,0).r*255.);
        if(rank ${detailed?'>=':'<'} groveCoverage)discard;
      }else if(groveCoverage${detailed?'==0.':'==16.'})discard;
    `);
  };
}

export function crownResources(model){
  const {map,views}=crownViews(model);
  const levels=new Float32Array(9);
  const ranks=new THREE.DataTexture(groveRanks(),64,64,THREE.RedFormat);
  ranks.needsUpdate=true;
  return {map,views,levels,ranks,dispose(){ranks.dispose();map.dispose();}};
}

// Both visual bundles use the same irregular trunk rings.
export function cygnesSites(mesh,model,original=mesh.geometry) {
  const start=3*mesh.userData.treesFirst,stride=3*92;
  const index=original.index?.array,p=original.attributes.position;
  const count=mesh.userData.trees-8;
  if(count!==110 || !(start>0) || !Number.isInteger(mesh.userData.treesFirst) ||
     index?.length!==start+stride*count || p?.itemSize!==3 || !model)return;
  if(!model.boundingBox)model.computeBoundingBox();
  const bounds=model.boundingBox;
  const roots=[];
  for(let i=0;i<count;i++){
    const offset=start+i*stride;
    // The octagon has unequal radial lengths. Intersect two diameters
    // instead of averaging the vertices of the irregular trunk.
    const bottom=k=>new THREE.Vector3().fromBufferAttribute(p,index[offset+k*6]);
    const root=bottom(0),b=bottom(2);
    const d=bottom(4).sub(root),e=bottom(6).sub(b);
    const cross=(a,b)=>a.x*b.z-a.z*b.x;
    if(!(Math.abs(cross(d,e))>1e-6))return;
    root.addScaledVector(d,cross(b.sub(root),e)/cross(d,e));
    let top=root.y;
    for(let j=offset;j<offset+stride;j++)top=Math.max(top,p.getY(index[j]));
    const scale=(top-root.y)/(bounds.max.y-bounds.min.y);
    if(!(scale>0) || !Number.isFinite(scale+root.x+root.y+root.z))return;
    const matrix=new THREE.Matrix4().makeRotationY((i+8)*2.4);
    matrix.scale(new THREE.Vector3(scale,scale,scale));
    matrix.setPosition(root.x,root.y-bounds.min.y*scale,root.z);
    roots.push({root,matrix,near:false,level:0});
  }
  return {start,stride,roots};
}

// The city bundle has no island access. Keep the original as the fixed
// shadow caster. Camera and reflection see the packed replacement child.
export function crossedGrove(mesh,sites,resources,replaceTail){
  const {start,roots}=sites;
  const material=mesh.material.clone();
  material.defines.USE_UV='';
  groveMask(material,resources.levels,false,resources.ranks,resources.map);
  const batch=upstreamCards(roots,resources.views,material);
  const packed=replaceTail(mesh.geometry,start,batch.geometry);
  batch.geometry.dispose();
  if(!packed){material.dispose();return;}
  batch.geometry=packed;
  batch.name='Distant grove';
  return {mesh:batch,dispose(){batch.removeFromParent();packed.dispose();material.dispose();}};
}

// The access GLB stores one trunk ring and a crown per proxy. Preserve
// the cap and banks and suppress complete proxy ranges only on the clone.
export function cygnesGrove(surface,source,shared) {
  const {mesh,geometry,original}=surface;
  const model=source?.geometry;
  const sites=cygnesSites(mesh,model,original);
  if(!sites)return;
  const {start,stride,roots}=sites,count=roots.length;
  const index=original.index.array,p=original.attributes.position;
  const trees=new THREE.InstancedMesh(model,source.material.clone(),8);
  const resources=shared??crownResources(model);
  const {levels,ranks,map:crowns,views}=resources;
  const slots=new THREE.BufferAttribute(new Uint8Array(p.count),1);
  geometry.setAttribute('groveSlot',slots);
  groveMask(trees.material,levels,true,ranks);
  trees.name='Cygnes grove';
  trees.receiveShadow=true;
  trees.count=0;
  trees.visible=false;
  const faces=crownCards(geometry,roots,start,stride,views);
  groveMask(surface.material,levels,false,ranks,crowns);
  // Only the sun sees layer 30. Keep the cap and banks in its depth
  // pass, independent of the visible proxy index buffer.
  const layer=30;
  const bank=new THREE.BufferGeometry();
  bank.setAttribute('position',p.clone());
  bank.setIndex(new THREE.BufferAttribute(index.slice(0,start),1));
  const banks=new THREE.Mesh(bank,surface.material);
  banks.name='Cygnes bank shadow';
  const casters=new THREE.InstancedMesh(model,source.material,count);
  casters.name='Cygnes tree shadows';
  casters.count=0;
  for(const node of [banks,casters]){
    node.layers.set(layer);
    node.visible=false;
    node.castShadow=true;
  }
  const sphere=new THREE.Sphere();
  if(!model.boundingSphere)model.computeBoundingSphere();
  let light,mask;
  function active(value,sun){
    if(light){
      light.shadow.camera.layers.mask=mask;
      light=null;
    }
    banks.visible=casters.visible=value;
    if(!value)return;
    light=sun;
    mask=sun.shadow.camera.layers.mask;
    sun.shadow.camera.layers.enable(layer);
    sun.updateWorldMatrix(true,false);
    sun.target.updateWorldMatrix(true,false);
    sun.shadow.updateMatrices(sun);
    const volume=sun.shadow.getFrustum();
    casters.updateWorldMatrix(true,false);
    casters.count=0;
    for(const {matrix} of roots){
      sphere.copy(model.boundingSphere).applyMatrix4(matrix).applyMatrix4(casters.matrixWorld);
      if(volume.intersectsSphere(sphere))casters.setMatrixAt(casters.count++,matrix);
    }
    casters.instanceMatrix.needsUpdate=true;
    casters.computeBoundingSphere();
    sun.shadow.needsUpdate=true;
  }
  const viewer=new THREE.Vector3();
  function update(position){
    let selected=0;
    for(const entry of roots){
      entry.distance=position?entry.root.distanceToSquared(position):Infinity;
      entry.next=entry.distance<(entry.near?22**2:20**2);
      if(entry.next)selected++;
    }
    if(selected>8){
      const nearest=roots.filter(entry=>entry.next).sort((a,b)=>a.distance-b.distance);
      for(const entry of nearest.slice(8))entry.next=false;
    }
    let layout=false,changed=false;
    for(const entry of roots){
      const level=entry.next?Math.min(16,Math.max(0,Math.round((20-Math.sqrt(entry.distance))*4))):0;
      if(entry.next!==entry.near || (level===16)!==(entry.level===16))layout=true;
      if(entry.level!==level)changed=true;
      entry.near=entry.next;
      entry.level=level;
    }
    if(!changed && !layout)return false;
    if(layout)slots.array.fill(0);
    let used=0,cursor=start;
    for(let i=0;i<count;i++){
      const entry=roots[i];
      const from=i*18;
      if(entry.near){
        if(layout)trees.setMatrixAt(used,entry.matrix);
        levels[++used]=entry.level;
        if(layout && entry.level<16){
          for(let j=from;j<from+18;j++)slots.array[faces[j]]=used;
        }
      }
      if(layout && entry.level<16){
        geometry.index.array.set(faces.subarray(from,from+18),cursor);
        cursor+=18;
      }
    }
    if(!layout)return true;
    slots.needsUpdate=true;
    geometry.index.needsUpdate=true;
    geometry.setDrawRange(0,cursor);
    trees.count=used;
    trees.visible=used>0;
    trees.instanceMatrix.needsUpdate=true;
    trees.computeBoundingSphere();
    return true;
  }
  return {trees,levels,update,active,banks,casters,views,
    dispose(){
      active(false);
      banks.removeFromParent();
      bank.dispose();
      casters.removeFromParent();
      casters.dispose();
      if(!shared)resources.dispose();
      trees.material.dispose();
      trees.removeFromParent();
      trees.dispose();
    },
    draw(camera){
      camera.getWorldPosition(viewer);
      return update(mesh.parent.worldToLocal(viewer));
    },
  };
}

// Integrate a five-texel box using bilinear pairs. See the fixed sun
// trial for the derivation and the stock r187 PCF comparison.
function islandShadow(material){
  const chunk=THREE.ShaderChunk.shadowmap_pars_fragment;
  const pcf=chunk.indexOf('float getShadow( sampler2DShadow');
  const start=chunk.indexOf('vec2 texelSize',pcf);
  const end=chunk.indexOf(') * 0.2;',start);
  if(pcf<0 || start<0 || end<0)throw Error('Unsupported PCF shader');
  const filtered=chunk.slice(0,start)+`
    vec2 grid=shadowCoord.xy*shadowMapSize-.5;
    vec2 f=fract(grid);
    vec2 centre=floor(grid)+.5;
    vec2 weights[3]=vec2[3](2.-f,vec2(2.),1.+f);
    vec2 offsets[3]=vec2[3](-2.+1./weights[0],vec2(.5),2.+f/weights[2]);
    shadow=0.;
    for(int y=0;y<3;y++){
      for(int x=0;x<3;x++){
        vec2 uv=(centre+vec2(offsets[x].x,offsets[y].y))/shadowMapSize;
        shadow+=weights[x].x*weights[y].y*texture(shadowMap,vec3(uv,shadowCoord.z));
      }
    }
    shadow*=.04;
  `+chunk.slice(end+') * 0.2;'.length);
  material.customProgramCacheKey=()=>'cygnes-box-pcf';
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <shadowmap_pars_fragment>',filtered);
  };
}

// Evaluate the watched pedestrian only on road fragments under direct sun.
// A shader variant keeps the ordinary visit free of the capsule loop.
function roadSun(root,finishes){
  const roads=new Set(),island=new Set(),variants=new Map(),links={value:null};
  root.traverse(node=>{
    const stairs=node.userData.name==='collider/cygnes';
    if(stairs || node.userData.name==='collider/road')node.traverse(mesh=>{
      if(mesh.isMesh && mesh.material.isMeshStandardMaterial){
        roads.add(mesh);
        if(stairs)island.add(mesh);
      }
    });
  });
  function shade(source,pair){
    const material=source.clone();
    const stone=source.customProgramCacheKey()==='cygnes-box-pcf';
    const finish=finishes?.get(source);
    const key=pair?'cygnes-capsules-pair-v1':stone?'cygnes-capsules-v1':'grenelle-capsules-v1';
    material.customProgramCacheKey=()=>finish?source.customProgramCacheKey()+'-'+key:key;
    material.onBeforeCompile=function(shader,renderer){
      if(finish)source.onBeforeCompile.call(this,shader,renderer);
      else if(stone)source.onBeforeCompile(shader);
      projectCapsules(shader,links,pair);
    };
    finish?.include(material);
    paveBridge(material,bridgeFinishes.get(source));
    return material;
  }
  function draw(data,local=false,stairsOnly=false){
    links.value=data;
    for(const mesh of roads){
      let row=variants.get(mesh);
      if(!data || (!local && island.has(mesh)) || (stairsOnly && !island.has(mesh))){
        if(row && (mesh.material===row.shaded || mesh.material===row.pair))mesh.material=row.base;
        continue;
      }
      if(!row){
        row={base:mesh.material};
        variants.set(mesh,row);
      }
      const pair=stairsOnly && data.length===240;
      const key=pair?'pair':'shaded';
      mesh.material=row[key]??=shade(row.base,pair);
    }
  }
  return {draw,dispose(){
    draw(null);
    for(const row of variants.values()){row.shaded?.dispose();row.pair?.dispose();}
  }};
}

// Bind the metric fixture to a static lighting patch. The raised paint
// receives the road's light and must not cast a second shadow on the road.
async function bridgeSky(root,{mode,axis},signal,columns){
  const meshes=root.getObjectsByProperty('isMesh',true);
  const road=meshes.find(m=>m.userData.name==='collider/road');
  const deck=meshes.find(m=>m.userData.name==='collider/rail');
  if(!road || !deck || !axis || signal.aborted)return null;
  const structure=meshes.filter(m=>m.parent?.userData.name==='visual/viaduct');
  const supports=[];
  const blockers=structure.filter(m=>['iron','edge'].includes(m.material.name))
    .flatMap(m=>columns && m.material.name==='iron' ? columns.blockers(supports) : [m]);
  const paint=structure.filter(m=>m.material.name==='mark');
  const budget=mode==='light'?{columns:1024,rows:192,samples:96}:{columns:2048,rows:192,samples:256};
  const {prepareSky}=await import('../../../../crates/osage-hologram/web/sky-layer.mjs');
  return prepareSky({receivers:[road],blockers:[deck,...blockers],surfaces:[road,...paint],
    supports:supports.length?supports:undefined,axis,...budget},signal);
}

// cygnes.py emits a separate set of vertices for each turf or stone
// face. Decline a mixed triangle instead of interpolating onto the wall.
function passyMeadowMask(geometry){
  const color=geometry.attributes.color, index=geometry.index;
  if(!color || !index || !color.normalized || color.itemSize!==4)return;
  const mask=new Uint8Array(color.count);
  for(let i=0;i<mask.length;i++){
    const r=Math.round(color.getX(i)*255),g=Math.round(color.getY(i)*255),b=Math.round(color.getZ(i)*255);
    if(r===62 && g===83 && b===35)mask[i]=255;
    else if(r!==119 || g!==105 || b!==78)return;
  }
  for(let i=0;i<index.count;i+=3){
    const value=mask[index.getX(i)];
    if(value!==mask[index.getX(i+1)] || value!==mask[index.getX(i+2)])return;
  }
  if(mask.includes(255))return new THREE.Uint8BufferAttribute(mask,1,true);
}

// Fixed sun and static casters for the mapped bridge. The shadow map stays
// in world coordinates when the visitor moves, including across the deck.
function bridgeSun(scene, renderer, sun, root, river, verge, skyPatch, signal, reduced, hemisphere) {
  // The island and its banks share a double-sided surface. Exclude the
  // sun-facing cap from the depth pass without changing thin leaf casters.
  const kit = root.getObjectsByProperty('isMesh', true)
    .find(n => n.userData.name === 'visual/Cygnes')?.material;
  const originalSide = kit?.shadowSide;
  const paving=skyPatch?.roadStream && new Map();
  const projected=roadSun(root,paving);
  const columns=skyPatch?.profiles?.(root.getObjectsByProperty('isMesh',true)
    .find(m=>m.parent?.userData.name==='visual/viaduct' && m.material.name==='iron'),renderer,skyPatch.profileMode,
      root.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='collider/rail'));
  let shelter;
  if(skyPatch?.mode==='full' || skyPatch?.mode==='light'){
    bridgeSky(root,skyPatch,signal,columns).then(layer=>{
      if(!layer || signal.aborted)return;
      shelter=layer;
      if(river)river.material.userData.seine.dirty=true;
    }).catch(()=>{}); // The original sky remains available without the optional module.
  }
  function selectRoad(...args){
    shelter?.restore();
    projected.draw(...args);
    shelter?.apply();
    if(shelter && paving)for(const {mesh,material} of decks)
      paving.get(material).include(mesh.material);
    depth?.update(true);
  }
  const shadow = sun.shadow;
  Object.assign(shadow.camera, {left: -156, right: 156, top: 156, bottom: -156, near: 1, far: 520});
  shadow.camera.updateProjectionMatrix();
  shadow.mapSize.set(2048, 2048);
  shadow.normalBias = .055;
  shadow.bias = -.00012;
  shadow.radius = 1.4;
  shadow.autoUpdate = false;
  shadow.needsUpdate = true;

  const horizon = new THREE.Color(0xffead1), zenith = new THREE.Color(0x4782b0);
  // The skyline variant extends the visible bank to the 600 m landmark.
  // Keep the near-only district's calibrated comparison unchanged.
  const skyline = root.getObjectsByProperty('isMesh', true).some(n => n.userData.sourceId === 'Q243');
  const fog = new THREE.FogExp2(horizon, skyline ? .00135 : .0037);
  const dome = new THREE.SphereGeometry(750, 48, 48);
  const position = dome.getAttribute('position'), colors = [], noon = [];
  const blue = new THREE.Color(0xcadfee), highZenith = new THREE.Color(0x397bb0);
  for (let i = 0; i < position.count; i++) {
    const altitude = Math.max(0, position.getY(i) / 750);
    const color = horizon.clone().lerp(zenith, 1 - Math.exp(-5.5 * altitude));
    colors.push(color.r, color.g, color.b);
    const high = blue.clone().lerp(highZenith, 1 - Math.exp(-5.5 * altitude));
    noon.push(high.r, high.g, high.b);
  }
  dome.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const domeColors = dome.getAttribute('color');
  const sky = new THREE.Mesh(
      dome,
      new THREE.MeshBasicMaterial({vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false}));
  sky.name = 'bridge-sky';
  const zenithColour=zenith.clone();
  // Calibrate the participating surfaces together against a shaded
  // grey card, one stop below 18 percent in the same daylight.
  const haze={horizon:fog.color,zenith:zenithColour,contrastReference:.09};
  if(skyPatch?.useSkyFog){
    // Reflector uses a second eye. Centre the dome before Three computes
    // this pass's model-view matrix. The dome is a direct scene child.
    sky.onBeforeRender=(_renderer,_scene,camera)=>sky.matrixWorld.copyPosition(camera.matrixWorld);
  }
  // The light variant retains the constant estimate. At full detail
  // the reflected lobe sees the two openings under the graded deck.
  const glossLight=()=>({sky:columns.shelter ? hemisphere.color : hemisphere.color.clone().multiplyScalar(.45),
    shelter:columns.shelter,
    ground:hemisphere.groundColor,intensity:hemisphere.intensity/Math.PI,masked:true});
  const gloss=columns && skyPatch?.useSkyGloss
    ? skyPatch.useSkyGloss(columns.material,glossLight()) : undefined;
  const paintGrain=columns && skyPatch?.usePaintGrain
    ? skyPatch.usePaintGrain(columns.material,{seed:127,masked:true}) : undefined;
  // Distant fragments can quantize to the clear depth. Let them
  // overwrite the sky even at the last representable depth.
  sky.renderOrder = -1;
  scene.add(sky);

  // The mapped road has no UV stream. Project a repeatable linear
  // reflectance tile onto its XZ coordinates, retaining the road slope.
  const size = 512, pixels = new Uint8Array(size * size * 4);
  let seed = 127;
  for (let i = 0; i < pixels.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = 95 + (seed >>> 25);
    pixels[i]=pixels[i+1]=pixels[i+2]=value;
    pixels[i+3]=255;
  }
  const grain = new THREE.DataTexture(pixels, size, size);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.magFilter = THREE.LinearFilter;
  grain.generateMipmaps = true;
  grain.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  grain.needsUpdate = true;
  const surfaces = [], flags = [], bays = bayTexture();
  const decks=[];
  const detailed=skyPatch?.roadMode==='full', maxSize=detailed?512:128;
  const recipe={version:1,room:127,material:'aggregate'};
  let pool,handle;
  root.traverseVisible(node => {
    if(skyPatch?.useMeadow && node.isMesh && node.userData.name==='visual/Passy-bank' &&
        node.material.isMeshStandardMaterial && !node.material.transparent){
      const mask=passyMeadowMask(node.geometry);
      if(mask){
        const geometry=node.geometry.clone(),material=node.material.clone();
        geometry.setAttribute('osageMeadow',mask);
        material.shadowSide=THREE.BackSide;
        const detach=skyPatch.useMeadow(material,{seed:127,quality:skyPatch.detailedLight?'full':'light'});
        surfaces.push({mesh:node,geometry,material,original:node.geometry,day:node.material,detach});
      }
    }
    if(skyPatch?.useSkyFog && node.isMesh && node.userData.sourceId==='Q243' &&
        node.material.isMeshStandardMaterial && !node.material.transparent){
      const material=node.material.clone(),detach=skyPatch.useSkyFog(material,haze);
      surfaces.push({mesh:node,geometry:node.geometry,material,original:node.geometry,day:node.material,detach});
    }
    if (node.isMesh && (node.userData.layer === 'batiment' || node.userData.buildingSourceIds) &&
        node.material.isMeshStandardMaterial && !node.material.map && !node.material.transparent &&
        !node.material.name) {
      const geometry = bayGeometry(node.geometry);
      if (geometry) {
        const material = node.material.clone();
        material.map = bays;
        const detach=skyPatch?.useSkyFog && skyPatch.useSkyFog(material,haze);
        surfaces.push({mesh: node, geometry, material, original: node.geometry, day: node.material,detach});
      }
    }
    const water = node.isMesh && node.userData.sourceId === 'SURF_EAU0000000000144775';
    if (node.isMesh && node!==verge?.grass && node!==verge?.upstream && !node.isSkinnedMesh && !node.material.transparent) {
      flags.push({node, water, cast: node.castShadow, receive: node.receiveShadow});
    }
    const road = node.userData.name === 'collider/road';
    const bank = node.userData.name === 'reference-ground';
    if (!road && !bank) return;
    node.traverse(mesh => {
      if (!mesh.isMesh || !mesh.material.isMeshStandardMaterial || mesh.material.map) return;
      const geometry = mesh.geometry.clone(), material = mesh.material.clone();
      deckCoordinates(mesh,geometry,5,{bank});
      if (bank) material.color.setHex(0x918b77);
      if(road && paving && !material.bumpMap && !material.roughnessMap &&
          !material.normalMap && !material.transparent && !material.alphaTest &&
          !material.alphaHash && !material.alphaToCoverage && !material.transmission){
        if(!pool){
          pool=skyPatch.roadStream.surfaceStream(renderer,{
            maxSize,detailed,packed:true,fadeBase:true,fadeFrames:reduced.matches?0:8,
            maxBytes:detailed?2*1024*1024:64*1024,maxAnisotropy:skyPatch.roadFilter,
          });
          handle=pool.acquire(recipe);
        }
        paving.set(material,skyPatch.roadStream.surfaceVariants(material,recipe,detailed,
          {varyAggregate:skyPatch.varyAggregate}));
        decks.push({mesh,material});
      }else{
        material.map = grain;
        material.roughness = .81;
      }
      surfaces.push({mesh, geometry, material, original: mesh.geometry, day: mesh.material});
    });
  });
  const meshes=root.getObjectsByProperty('isMesh',true);
  const named=name=>meshes.find(mesh=>mesh.userData.name===name);
  const ground=named('visual/Cygnes');
  const masonry=skyPatch?.masonry?.(named('visual/Eiffel-bank'),named('water/SURF_EAU0000000000144775'),
    renderer,skyPatch.bankMode,signal,(geometry=true)=>{
      if(geometry)shadow.needsUpdate=true;
      if(river)river.material.userData.seine.dirty=true;
    },skyPatch.mode==='light' || skyPatch.profileMode==='light',skyPatch.heightFilter,skyPatch.variedStone);
  let grove;
  if(verge){
    // Isolate the moving grove index and crown shader from the static verge.
    const surface={mesh:ground,geometry:ground.geometry.clone(),material:ground.material.clone(),
      original:ground.geometry,day:ground.material};
    surfaces.push(surface);
    grove=cygnesGrove(surface,named('visual/Cygnes-tree-0'),verge.crowns);
    if(grove)ground.parent.add(grove.trees,grove.banks,grove.casters);
  }
  const depth=skyPatch?.earlyDepth?.(named('collider/road'),renderer);
  return {
    active(value, high=false) {
      columns?.active(value);
      masonry?.active(value);
      shelter?.restore();
      projected.draw(null);
      if(!value)grove?.update(null);
      renderer.shadowMap.enabled = value;
      sun.castShadow = value;
      if (kit) kit.shadowSide = value ? THREE.BackSide : originalSide;
      if (value) {
        // The courtyard lies farther from the axis in the high sun projection.
        const span = high ? 214 : 156;
        Object.assign(shadow.camera, {left:-span, right:span, top:span, bottom:-span});
        shadow.camera.updateProjectionMatrix();
        shadow.needsUpdate = true;
        if (high) sun.position.set(-128, 224, 56);
        else sun.position.set(-215, 130, 62);
        domeColors.array.set(high ? noon : colors);
        domeColors.needsUpdate = true;
        fog.color.copy(high ? blue : horizon);
        zenithColour.copy(high ? highZenith : zenith);
        gloss?.update(glossLight());
      } else sun.position.set(-80, 140, 35);
      grove?.active(value,sun);
      scene.fog = value ? fog : null;
      sky.visible = value;
      for (const {node, water, cast, receive} of flags) {
        // The level river receives shadows from the banks and bridge.
        // Writing its own depth creates a repeating PCF pattern on the water.
        node.castShadow = value ? !water && !(grove && node===ground) : cast;
        node.receiveShadow = value || receive;
      }
      for (const {mesh, geometry, material, original, day} of surfaces) {
        mesh.geometry = value ? geometry : original;
        mesh.material = value ? material : day;
      }
      depth?.update(value);
    },
    stairSun(district,camera){
      if(!sky.visible)return;
      const links=district.stairSun(camera);
      if(links)selectRoad(links,true,true);
      return links;
    },
    draw(camera,links,local) {
      masonry?.advance?.();
      if(pool){
        // The walking surface extends under the observer. Share one
        // request across both views and all cuts in this material.
        if(sky.visible)handle.request(maxSize);
        if(pool.advance()){
          for(const group of paving.values())group.update(handle.current);
          if(sky.visible && river)river.material.userData.seine.dirty=true;
        }
      }
      if(sky.visible){
        if(shelter?.advance(performance.now(),reduced.matches) && river)
          river.material.userData.seine.dirty=true;
        selectRoad(links,local);
      }
      if(sky.visible && grove?.draw(camera)){
        if(river)river.material.userData.seine.dirty=true;
      }
      sky.position.copy(camera.position);
    },
    dispose() {
      this.active(false);
      depth?.dispose();
      scene.remove(sky);
      dome.dispose();
      sky.material.dispose();
      // A disposed source already released its programs. Remove the
      // callback afterwards so the hook does not dispose it twice.
      columns?.dispose();
      paintGrain?.();
      gloss?.();
      masonry?.dispose();
      projected.dispose();
      if(pool){
        for(const group of paving.values())group.dispose();
        pool.dispose();
      }
      grain.dispose();
      grove?.dispose();
      bays.dispose();
      shadow.dispose();
      for (const {geometry, material, original, detach} of surfaces) {
        if(geometry!==original)geometry.dispose();
        material.dispose();
        if(detach)detach();
      }
    }
  };
}

// Keep one UV frame and tile through all lighting and weather transitions.
function dressIsland(mesh,wall,tile) {
  const shape=mesh.geometry, plain=mesh.material;
  const geometry=shape.clone(), material=plain.clone();
  const stairs=!wall && islandStairs(geometry);
  if(stairs)material.vertexColors=true;
  const {position,normal}=geometry.attributes, v=new THREE.Vector3(),uv=[];
  for(let i=0;i<position.count;i++){
    v.fromBufferAttribute(position,i).applyMatrix4(mesh.matrixWorld);
    const along=-.664*v.x+.748*v.z, across=.748*v.x+.664*v.z;
    if((wall || stairs) && Math.abs(normal.getY(i))<.5){
      const end=Math.abs(-.664*normal.getX(i)+.748*normal.getZ(i))>.7;
      uv.push((end?across:along)/5.2,(v.y+.23)/1.92);
    }else uv.push(across/4,along/2.4);
  }
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));
  material.map=material.bumpMap=tile;
  material.bumpScale=.42;
  material.roughness=.81;
  islandShadow(material);
  mesh.geometry=geometry;
  mesh.material=material;
  return ()=>{
    mesh.geometry=shape;
    mesh.material=plain;
    geometry.dispose();
    material.dispose();
  };
}

// As on the Passy shops, draw the local legend once. The rest of
// the arch samples a white margin of the same tile.
function archInscription(mesh){
  const original=mesh.material;
  const canvas=new OffscreenCanvas(2048,96),ctx=canvas.getContext('2d');
  ctx.fillStyle='white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.font='bold 72px serif';
  ctx.textAlign='center';
  const legend='V I A D U C   D E   P A S S Y     1 9 0 3 – 1 9 0 5';
  ctx.fillStyle='#fffbec';
  ctx.fillText(legend,1026,76,1840);
  ctx.fillStyle='#493622';
  ctx.fillText(legend,1024,73,1840);
  const texture=new THREE.CanvasTexture(canvas);
  texture.name='Viaduc de Passy';
  texture.colorSpace=THREE.SRGBColorSpace;
  texture.flipY=false;
  const material=original.clone();
  material.map=texture;
  mesh.material=material;
  return ()=>{
    mesh.material=original;
    material.dispose();
    texture.dispose();
  };
}

// Fit a rotation-independent orthographic volume to the two static batches.
// A camera step inside the neighbourhood never changes the light projection.
function passySun(root,renderer,light){
  if(!renderer?.shadowMap)return;
  const meshes=['visual/Passy-avenue','visual/Passy-blocks'].map(name=>
    root.getObjectsByProperty('isMesh',true).find(mesh=>mesh.userData.name===name));
  if(meshes.some(mesh=>!mesh?.material?.isMeshStandardMaterial))return;
  const bounds=new THREE.Box3();
  for(const mesh of meshes)bounds.expandByObject(mesh,true);
  const sphere=bounds.getBoundingSphere(new THREE.Sphere());
  const r=Math.ceil(sphere.radius)+1;
  if(!Number.isFinite(r) || r<=1)return;
  light.target.position.copy(sphere.center);
  light.target.updateMatrixWorld(true);
  const shadow=light.shadow;
  Object.assign(shadow.camera,{left:-r,right:r,top:r,bottom:-r,near:1,far:2*r+2});
  shadow.camera.updateProjectionMatrix();
  shadow.mapSize.set(1024,1024);
  shadow.normalBias=.045;
  shadow.bias=-.0001;
  shadow.radius=1.2;
  shadow.autoUpdate=false;
  // The pavement and roadway share the two batches with the buildings.
  // Exclude the receiver layers through the top of the kerb.
  const depth=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking});
  depth.onBeforeCompile=shader=>{
    shader.vertexShader='varying float streetHeight;\n'+shader.vertexShader.replace(
      '#include <project_vertex>','#include <project_vertex>\nstreetHeight=position.y;');
    shader.fragmentShader='varying float streetHeight;\n'+shader.fragmentShader.replace(
      '#include <clipping_planes_fragment>','#include <clipping_planes_fragment>\nif(streetHeight<=-.499)discard;');
  };
  let previous,enabled;
  const restore=[],walkers=new Map();
  function release(actor,parts){
    for(const mesh of parts)mesh.receiveShadow=false;
    walkers.delete(actor);
  }
  const links=streetJoints(renderer),data=links.data,afterLocal=data.subarray(120);
  links.cars={value:new Float32Array(64)};
  links.carCount={value:0};
  const direction=new THREE.Vector3();
  function updateWalkers(scene,camera,local,district,cars){
    if(!light.castShadow)return;
    links.carCount.value=cars?.count??0;
    if(cars)links.cars.value=cars.poses;
    direction.subVectors(light.position,light.target.position).normalize();
    if(local)data.set(local);
    const nearby=camera?district?.deckSun?.(camera,direction,bounds.min.y,local?afterLocal:data):0;
    links.update((local?1:0)+(nearby??0));
    for(const [actor,parts] of walkers)
      if(!actor.visible || actor.parent!==scene)release(actor,parts);
    for(const actor of scene.children){
      if(!actor.visible || walkers.has(actor) || !(actor.name==='island-local-walker' ||
         actor.name.startsWith('district-player/') || actor.name.startsWith('district-passer/')))continue;
      // Detail changes replace geometry on the same meshes. Record only flags we change.
      const parts=[];
      actor.traverse(mesh=>{
        if(mesh.isSkinnedMesh && !mesh.receiveShadow){
          mesh.receiveShadow=true;
          parts.push(mesh);
        }
      });
      walkers.set(actor,parts);
    }
  }
  function off(){
    if(!light.castShadow)return;
    for(const [actor,parts] of walkers)release(actor,parts);
    for(const {mesh,cast,receive,material,side,custom,prepare,cache} of restore){
      material.onBeforeCompile=prepare;
      material.customProgramCacheKey=cache;
      material.needsUpdate=true;
      mesh.customDepthMaterial=custom;
      mesh.castShadow=cast;
      mesh.receiveShadow=receive;
      material.shadowSide=side;
    }
    restore.length=0;
    light.castShadow=false;
    renderer.shadowMap.enabled=enabled;
    previous=undefined;
  }
  return {
    off,updateWalkers,distance:r+1,
    draw(camera,arc){
      if(arc===null || bounds.distanceToPoint(camera.position)>80)return off();
      if(!light.castShadow){
        enabled=renderer.shadowMap.enabled;
        renderer.shadowMap.enabled=true;
        light.castShadow=true;
        for(const mesh of meshes){
          const material=mesh.material;
          const prepare=material.onBeforeCompile,cache=material.customProgramCacheKey;
          const key=cache.call(material);
          restore.push({mesh,cast:mesh.castShadow,receive:mesh.receiveShadow,material,
            side:material.shadowSide,custom:mesh.customDepthMaterial,prepare,cache});
          material.customProgramCacheKey=()=>key+'-passy-walkers-v5';
          material.onBeforeCompile=function(shader,renderer){
            prepare.call(this,shader,renderer);
            projectCapsules(shader,links,true,true);
          };
          material.needsUpdate=true;
          mesh.castShadow=mesh.receiveShadow=true;
          mesh.customDepthMaterial=depth;
          material.shadowSide=THREE.BackSide;
        }
      }
      if(previous!==arc)shadow.needsUpdate=true;
      previous=arc;
    },
    dispose(){
      off();links.dispose();depth.dispose();shadow.dispose();
    }
  };
}

// Reuse the planted bank's atlas and material. Keep the GLB meshes in
// place for close views and for all passes involving mirrors or shadows.
export function bridgeTrees(meshes,model,views,material,ranks,radial=false,angular=false){
  // Each partial material has a fixed threshold. Different trees can
  // share one program without mutating its uniforms during a draw.
  const variants=new Map();
  function partial(source,level,detail){
    if(!variants.has(source))variants.set(source,new Map());
    const cache=variants.get(source);
    if(cache.has(level))return cache.get(level);
    const copy=source.clone();
    copy.defines={...source.defines};
    copy.customProgramCacheKey=()=>source.customProgramCacheKey()+'-bridge-'+detail;
    copy.onBeforeCompile=(shader,renderer)=>{
      source.onBeforeCompile(shader,renderer);
      shader.uniforms.bridgeRanks={value:ranks};
      shader.uniforms.bridgeLevel={value:level};
      shader.fragmentShader='uniform highp sampler2D bridgeRanks; uniform float bridgeLevel;\n'+
        shader.fragmentShader.replace('#include <clipping_planes_fragment>',`
          #include <clipping_planes_fragment>
          float bridgeRank=round(texelFetch(bridgeRanks,ivec2(gl_FragCoord.xy)&ivec2(63),0).r*255.);
          if(bridgeRank ${detail?'>=':'<'} bridgeLevel)discard;
        `);
    };
    cache.set(level,copy);
    return copy;
  }
  const cards=upstreamCards([{matrix:new THREE.Matrix4()}],views,material);
  const rows=[];
  for(const tree of meshes){
    if(tree.geometry!==model || !tree.visible || !/^visual\/(Cygnes|Grenelle)-tree-\d+$/.test(tree.userData.name))continue;
    const card=new THREE.Mesh(cards.geometry,material);
    card.name='bridge-cards/'+tree.name;
    card.visible=false;
    card.matrixAutoUpdate=false;
    card.matrix.copy(tree.matrix);
    tree.parent.add(card);
    const box=model.boundingBox.clone().applyMatrix4(tree.matrixWorld);
    rows.push({tree,card,source:tree.material,level:16,center:box.getCenter(new THREE.Vector3()),height:box.max.y-box.min.y});
  }
  const point=new THREE.Vector3();
  return {
    draw(camera,bufferHeight){
      const scale=camera && bufferHeight*camera.projectionMatrix.elements[5]*.5;
      const halfAngle=angular && camera ? Math.atan(1/camera.projectionMatrix.elements[0]) : 0;
      const depthScale=halfAngle ? Math.sin(halfAngle)/halfAngle : 1;
      if(camera){
        camera.updateWorldMatrix(true,false);
        if(radial)point.setFromMatrixPosition(camera.matrixWorld);
      }
      for(const row of rows){
        const {tree,card,center,height,source}=row;
        const depth=!camera?0:radial?point.distanceTo(center)*depthScale:-point.copy(center).applyMatrix4(camera.matrixWorldInverse).z;
        const far=depth>(card.visible?100:110) && height*scale/depth<(card.visible?36:32);
        const fraction=ranks && depth>0
          ? THREE.MathUtils.clamp(Math.max((110-depth)/10,(height*scale/depth-32)/4),0,1)
          : far?0:1;
        const level=Math.round(16*fraction);
        if(level===row.level)continue;
        row.level=level;
        const mixed=level>0 && level<16;
        tree.material=mixed?partial(source,level,true):source;
        card.material=mixed?partial(material,level,false):material;
        card.visible=level<16;
        tree.visible=level>0;
      }
    },
    dispose(){
      for(const {tree,card,source} of rows){
        tree.visible=true;
        tree.material=source;
        card.removeFromParent();
      }
      for(const cache of variants.values())for(const variant of cache.values())variant.dispose();
      cards.geometry.dispose();
    },
  };
}

export function visitConditions(scene, contact, initial, select, signal, renderer, session, bridgeMode, holograms, reflectionDetail=false, skyPatch) {
  let bridge;
  const angular=bridgeMode==='angular';
  const radial=angular || bridgeMode==='radial';
  const blend=bridgeMode==='blend' || radial;
  const cards=bridgeMode==='cards' || blend;
  let regional=session?.weather;
  if(regional)select.add(new Option('Météo du monde','world'));
  let hours=tradingHours(regional),hoursOption;
  if(hours){
    hoursOption=new Option('Heure simulée','hours');
    select.add(hoursOption);
  }
  function showHours(){
    const digits=n=>String(n).padStart(2,'0');
    hoursOption.text='Heure simulée · '+digits(Math.floor(hours.minute/60))+' h '+digits(hours.minute%60);
  }
  const sky = new THREE.HemisphereLight(), sun = new THREE.DirectionalLight();
  sun.position.set(-80, 140, 35);
  scene.background = new THREE.Color();
  scene.add(sky, sun);
  const moving=new THREE.DirectionalLight(palette.day[4]);
  moving.name='Grenelle simulated sun';
  moving.visible=false;
  scene.add(moving);
  const tilt=THREE.MathUtils.degToRad(grenelleLatitude);
  let streetSun;
  function solarLight({arc,night}){
    sun.visible=night>0;
    sun.color.setHex(palette.night[4]);
    sun.intensity=palette.night[5]*night;
    moving.visible=arc!==null;
    moving.intensity=palette.day[5]*(1-night);
    if(moving.visible){
      // East, up, south. The inclined noon vector is orthogonal to east.
      const angle=Math.PI*arc,h=Math.sin(angle);
      moving.position.set(Math.cos(angle),h*Math.cos(tilt),h*Math.sin(tilt))
        .multiplyScalar(streetSun?.distance??165).add(moving.target.position);
    }
  }
  const lamps = [], glass = [], paving = [], passy = [], restoreIsland=[];
  function registerPaving(mesh,island){
    const row=coverReceiver(mesh,mesh.material);
    row.island=island;
    row.wet=row.material(row.original.clone());
    paveBridge(row.wet,bridgeFinishes.get(row.original));
    paving.push(row);
    return row.original;
  }
  let stone,verge,lanterns,distant,drawTrees;
  let condition, rain, visual, daylight, landmark, water, river;
  function mirrorTrees(){
    return visual.getObjectsByProperty('isMesh',true).filter(mesh=>
      mesh.geometry===crownModel && /^visual\/(Cygnes|Grenelle)-tree-\d+$/.test(mesh.userData.name));
  }
  async function prepareMirror(){
    if(!crownModel || signal.aborted)return null;
    const sources=mirrorTrees();
    try {
      const {prepareReflection}=await import('../../../../crates/osage-hologram/web/reflection-detail.mjs');
      return await prepareReflection(crownModel,sources,signal);
    }catch{
      // The full geometry is already resident on clients without this module.
      return null;
    }
  }
  function reflect(active) {
    if (active && water && renderer?.extensions.has('EXT_color_buffer_float'))
      river ??= seine(water,reflectionDetail?prepareMirror:undefined,skyPatch?.reflectionWindow,
        crownModel && skyPatch?.sampleFilter?.(crownModel,mirrorTrees()));
    if (!river) return;
    river.material.userData.seine.drawTrees=drawTrees;
    water.material = active ? river.material : river.day;
    water.renderOrder = active ? 1 : river.order;
    river.material.userData.seine.dirty = true;
    river.material.userData.seine.blend.value=1;
  }
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const tint=new THREE.Color();
  // Interpolate the emitted RGB product, keeping the scalar intensity
  // separate for Three's hemisphere and directional light interfaces.
  function twilight(weight){
    const blend=(color,i,power)=>{
      const day=power?(1-weight)*palette.day[power]:1-weight;
      const night=power?weight*palette.night[power]:weight;
      color.setHex(palette.day[i]).multiplyScalar(day)
        .add(tint.setHex(palette.night[i]).multiplyScalar(night)).multiplyScalar(1/(day+night));
      return day+night;
    };
    blend(scene.background,0);
    sky.intensity=blend(sky.color,1,3);
    blend(sky.groundColor,2,3);
    if(river)river.material.userData.seine.blend.value=weight;
    for(const light of lamps)light.intensity=6.5*weight;
    for(const row of glass)row.lit.emissiveIntensity=2.2*weight;
    for(const row of passy)row.fade(weight);
    lanterns?.fade(weight);
    landmark?.fade(weight);
  }
  function sampleWeather(frame){
    const {cloud,rainMmH,wetness}=frame;
    const blend=(color,i)=>color.setHex(palette.day[i]).lerp(tint.setHex(palette.rain[i]),cloud);
    blend(scene.background,0);
    blend(sky.color,1);
    blend(sky.groundColor,2);
    blend(sun.color,4);
    sky.intensity=THREE.MathUtils.lerp(palette.day[3],palette.rain[3],cloud);
    sun.intensity=THREE.MathUtils.lerp(palette.day[5],palette.rain[5],cloud);
    sun.position.set(frame.sunX,frame.sunY,frame.sunZ).multiplyScalar(165);
    rain.mesh.visible=rainMmH>0;
    if(river)river.impacts.strength.value=Math.min(1,rainMmH/12);
    rain.mesh.material.opacity=.6*Math.min(1,rainMmH/12);
    for(const {original,wet} of paving){
      wet.color.copy(original.color).multiplyScalar(1-.37*wetness);
      wet.roughness=THREE.MathUtils.lerp(original.roughness,Math.min(.28,original.roughness),wetness);
    }
    for(const row of passy)row.apply('rain',wetness);
  }
  function apply(value) {
    bridge?.draw(null);
    const timed=value==='hours' && hoursOption;
    const follow=value==='world' && regional;
    const late=value==='late' || value==='late-rain';
    const requested=value;
    streetSun?.off();
    moving.visible=false;
    sun.visible=true;
    if(timed){
      regional=session.weather??regional;
      hours=tradingHours(regional)??hours;
      showHours();
      value=hours.night>0?'night':'day';
    }else if(follow)value='rain';
    else if(late)value=value==='late'?'night':'night-rain';
    const storm = value === 'night-rain';
    const raining = storm || value === 'rain', dark = storm || value === 'night';
    if (!storm && !Object.hasOwn(palette, value)) value = 'day';
    condition = select.value = timed || follow || late ? requested : value;
    if(hoursOption && !timed)hoursOption.text='Heure simulée';
    const [bg, up, down, hemi, direct, power] = palette[storm ? 'night' : value];
    scene.background.setHex(bg);
    sky.color.setHex(up);
    sky.groundColor.setHex(down);
    sky.intensity = hemi;
    sun.color.setHex(direct);
    sun.intensity = power;
    const sunny = value === 'sunset' || value === 'sun';
    lanterns?.off();
    if (!sunny) daylight?.active(false);
    reflect(dark || sunny || raining);
    if (river) river.impacts.strength.value=raining?1:0;
    if (river) river.material.userData.seine.motion = dark ? 'ray' : raining && !follow ? 'rain' : 'full';
    landmark?.apply(dark);
    for (const row of passy) row.apply(value,1,timed?hours.open:!late);
    for (const row of paving) row.mesh.material = raining ? row.wet : row.original;
    if (sunny && visual && renderer && !daylight) {
      verge?.plant?.();
      daylight = bridgeSun(scene, renderer, sun, visual, river, verge, skyPatch, signal, reduced, sky);
    }
    if (sunny) daylight?.active(true, value === 'sun');
    distant?.active(sunny);
    for (const light of lamps) light.visible = dark;
    for (const row of glass) row.mesh.material = dark ? row.lit : row.original;

    const slope={x:(follow?regional.rainWindX??0:0)/fallSpeed,z:(follow?regional.rainWindZ??0:0)/fallSpeed};
    if(raining && rain && (rain.slope.x!==slope.x || rain.slope.z!==slope.z)){
      scene.remove(rain.mesh);
      rain.dispose();
      rain=undefined;
    }
    if (raining && !rain) {
      const shapes = [...contact.shapes, ...passy.map(row=>row.surface())];
      if (water?.geometry.index) {
        const points = water.geometry.attributes.position.clone().applyMatrix4(water.matrixWorld);
        shapes.push({positions: points.array, indices: water.geometry.index.array, riverPlane: true});
      }
      rain = rainfall(scene, shapes, paving, passy.map(row=>row.receiver).filter(Boolean), slope, river?.impacts);
    }
    if (rain) {
      rain.mesh.visible=raining;
      rain.mesh.material.opacity=.6;
    }
    if(follow)sampleWeather(regional);
    else {
      if(!sunny)sun.position.set(-80,140,35);
      for(const {original,wet} of paving){
        wet.color.copy(original.color).multiplyScalar(.63);
        wet.roughness=Math.min(.28,original.roughness);
      }
    }
    if(dark){
      lanterns?.on();
      twilight(timed?hours.night:1);
    }
    if(timed)solarLight(hours);
  }
  let crownModel;
  function prepare(){
    if(crownModel && !daylight && !verge?.plant)prepareCrowns(crownModel,signal);
  }
  select.addEventListener('pointerenter',prepare,{signal});
  select.addEventListener('focus',prepare,{signal});
  select.addEventListener('change', () => apply(select.value), {signal});
  apply(initial);
  select.disabled = false;
  signal.addEventListener('abort', () => {
    streetSun?.dispose();
    scene.remove(moving);
    lanterns?.dispose();
    daylight?.dispose();
    reflect(false);
    river?.restoreCulling?.();
    river?.samples?.dispose();
    river?.mirror.dispose();
    river?.slopes.dispose();
    river?.impacts.map.dispose();
    river?.material.dispose();
    rain?.dispose();
    landmark?.dispose();
    for (const row of passy) row.dispose();
    for (const row of glass) row.lit.dispose();
    for (const row of paving) row.wet.dispose();
    for (const restore of restoreIsland) restore();
    stone?.dispose();
    for (const light of lamps) scene.remove(light);
    if (rain) scene.remove(rain.mesh);
  }, {once: true});
  return {
    passyCrossing(open){for(const row of passy)row.crossing(open);},
    visual(root) {
      visual = root;
      crownModel=undefined;
      root.updateMatrixWorld(true);
      if(hoursOption)streetSun=passySun(root,renderer,moving);
      root.traverse(node => {
        const name = node.userData.name;
        if (node.isMesh) {
          if (name === 'water/SURF_EAU0000000000144775' &&
              node.material.isMeshStandardMaterial) water = node;
          if (node.userData.sourceId === 'Q243') landmark = nightLandmark(node);
          if(name==='collider/cygnes-arch' && node.geometry.attributes.uv)
            restoreIsland.push(archInscription(node));
          const weather = passyWeather(node,coverReceiver,passyFinishes.get(node));
          // Prepare the shared street light map before its frontage receiver.
          if(weather){
            if(name==='visual/Passy-avenue')passy.unshift(weather);
            else passy.push(weather);
          }
        }
        if (name==='visual/Cygnes-tree-0' && node.isMesh)crownModel=node.geometry;
        const island=name==='collider/cygnes' || name==='collider/cygnes-wall';
        if (island || wetSurfaces.has(name))
          node.traverse(mesh => {
            if (!mesh.isMesh || !mesh.material.isMeshStandardMaterial) return;
            if(island && !mesh.material.map){
              stone??=cygnesStone(renderer?.capabilities.getMaxAnisotropy()??1);
              restoreIsland.push(dressIsland(mesh,name==='collider/cygnes-wall',stone));
            }
            registerPaving(mesh,island);
          });
        if (name === 'furnish/porte-cochere')
          node.traverse(mesh => {
            if (!mesh.isMesh || mesh.material.name !== 'Courtyard linen') return;
            const original = mesh.material, lit = original.clone();
            lit.emissive.setHex(0xffc177);
            lit.emissiveIntensity = 2.2;
            glass.push({mesh, original, lit});
            for (const centre of panelCentres(mesh)) {
              const lamp = new THREE.PointLight(0xffbd76, 6.5, 7, 2);
              lamp.name = 'courtyard-lantern';
              lamp.position.copy(centre);
              scene.add(lamp);
              lamps.push(lamp);
            }
          });
      });
      if(stone){
        const meshes=root.getObjectsByProperty('isMesh',true);
        const named=name=>meshes.find(mesh=>mesh.userData.name===name);
        const ground=named('visual/Cygnes'),walk=named('collider/cygnes'),wall=named('collider/cygnes-wall');
        const rail=named('visual/Cygnes-rail');
        const girders=rail && cygnesGirders(rail);
        if(girders){
          const iron=meshes.find(m=>m.parent?.userData.name==='visual/viaduct' && m.material.name==='iron');
          const lattice=bridgeLattice(rail,iron);
          for(const batch of [girders,lattice]){
            if(!batch)continue;
            rail.parent.add(batch);
            restoreIsland.push(()=>{
              batch.removeFromParent();
              batch.dispose();
              batch.geometry.dispose();
              batch.material.dispose();
            });
          }
        }
        const trees=meshes.filter(mesh=>mesh.userData.name?.startsWith('visual/Cygnes-tree-'));
        verge=ground && walk && wall && cygnesVerge(ground,walk,wall,trees);
        if(verge){
          restoreIsland.push(cygnesBark(trees));
          const {surface,grass,map}=verge;
          ground.geometry=surface.geometry;
          ground.material=surface.material;
          ground.parent.add(grass);
          const bank=named('visual/Eiffel-bank');
          if(renderer && crownModel && bank){
            if(!crownModel.boundingBox)crownModel.computeBoundingBox();
            const roots=upstreamRoots(bank,rail,named('visual/Eiffel'),crownModel.boundingBox);
            if(roots.length){
              // A fast sun selection can consume the pending job first.
              verge.plant=()=>{
                if(signal.aborted || verge.upstream)return;
                const resources=verge.crowns=crownResources(crownModel);
                const material=surface.material.clone();
                groveMask(material,resources.levels,false,resources.ranks,resources.map);
                const batch=verge.upstream=upstreamCards(roots,resources.views,material);
                bank.add(batch);
                if(cards){
                  bridge=bridgeTrees(meshes,crownModel,resources.views,material,
                    blend?resources.ranks:null,radial,angular);
                  restoreIsland.unshift(()=>bridge.dispose());
                }
                if(river)river.material.userData.seine.dirty=true;
                restoreIsland.push(()=>{
                  batch.removeFromParent();
                  batch.geometry.dispose();
                  material.dispose();
                  resources.dispose();
                });
              };
            }
          }
          if(walk.geometry.userData.islandRisers===32)
            lanterns=cygnesLanterns(wall,[walk,wall,ground,grass]);
          const coping=cygnesCoping(ground,stone);
          if(coping){
            ground.parent.add(coping);
            const dry=registerPaving(coping,true);
            restoreIsland.push(()=>{
              coping.removeFromParent();
              coping.geometry.dispose();
              dry.dispose();
            });
          }
          restoreIsland.push(()=>{
            ground.geometry=surface.original;
            ground.material=surface.day;
            surface.geometry.dispose();
            surface.material.dispose();
            grass.removeFromParent();
            grass.geometry.dispose();
            grass.material.dispose();
            map.dispose();
          });
        }
      }
      if(holograms && crownModel){
        const sources=root.getObjectsByProperty('isMesh',true).filter(mesh=>
          mesh.geometry===crownModel && /^visual\/(Cygnes|Grenelle)-tree-\d+$/.test(mesh.userData.name));
        bridge=holograms(renderer,sources.slice(0,16),[sky,sun],{
          minDistance:70,warp:bridgeMode==='hologram',reuseOnResize:true,
        });
        restoreIsland.unshift(()=>bridge.dispose());
      }
      // The distant island and bridge can use the same three projections.
      // Only select the static replacement when there is no walkable island.
      const pack=skyPatch?.replaceTail,foliage=skyPatch?.foliage;
      const meshes=skyPatch?.shadowReplacement && (pack || foliage) && !verge && crownModel && root.getObjectsByProperty('isMesh',true);
      const bank=meshes && !meshes.some(m=>m.userData.name==='collider/cygnes') &&
        meshes.find(m=>m.userData.name==='visual/Cygnes');
      const sites=bank && bank.material.isMeshStandardMaterial && !bank.material.map &&
        !bank.material.transparent && bank.material.vertexColors && cygnesSites(bank,crownModel);
      function installGrove(batch){
        if(!batch)return;
        const layer=skyPatch.shadowReplacement(bank,batch.mesh,{
          shadowCamera:sun.shadow.camera,view:skyPatch.view,layer:30,release:batch.dispose,
        });
        distant=layer;
        layer.active(condition==='sun' || condition==='sunset');
        drawTrees=batch.drawReflection;
        if(river){
          const state=river.material.userData.seine;
          state.drawTrees=drawTrees;
          state.dirty=true;
        }
        restoreIsland.unshift(()=>layer.dispose());
      }
      if(sites && foliage){
        const light=skyPatch.mode==='light' || skyPatch.profileMode==='light';
        const budget=foliage.foliageBudget({
          maxTextureBytes:skyPatch.treeBudget && light ? 256*1024 : 1024*1024,
        });
        const sortedReflection=skyPatch.treeReflection==='sorted';
        const footprintTarget=sortedReflection || skyPatch.treeReflection==='footprint'
          ? target=>target===river?.mirror.getRenderTarget() : undefined;
        foliage.prepareFoliageBatch(crownInput(crownModel),sites.roots.map(r=>r.matrix),
          signal,budget,installGrove,{base:bank,keep:sites.start,tint:[.38,.72],footprintTarget,sortedReflection,
            detailTarget:skyPatch.treeDetailTarget})
          .catch(error=>console.warn('Foliage installation failed',error));
      }
      if((cards || (pack && sites)) && crownModel && !verge?.plant){
        const model=crownModel;
        prepareCrowns(model,signal,()=>{
          if(signal.aborted)return;
          const resources=crownResources(model);
          restoreIsland.push(()=>resources.dispose());
          if(cards){
            const material=new THREE.MeshStandardMaterial({side:THREE.DoubleSide});
            material.defines.USE_UV='';
            groveMask(material,resources.levels,false,resources.ranks,resources.map);
            bridge=bridgeTrees(root.getObjectsByProperty('isMesh',true),model,resources.views,material,
              blend?resources.ranks:null,radial,angular);
            restoreIsland.unshift(()=>{bridge.dispose();material.dispose();});
          }
          if(pack && sites)installGrove(crossedGrove(bank,sites,resources,pack));
        });
      }
      // A rain URL may have built the collider-only index before the GLB arrived.
      if (rain && (water || passy.length || paving.length)) {
        scene.remove(rain.mesh);
        rain.dispose();
        rain = undefined;
      }
      apply(condition);
      if(verge?.plant && !verge.upstream)prepareCrowns(crownModel,signal,verge.plant);
    },
    lightWalkers(camera,local,district,cars){
      streetSun?.updateWalkers(scene,camera,local,district,cars);
      lanterns?.updateWalkers(scene,camera,local,district);
    },
    stairSun:(district,camera)=>daylight?.stairSun(district,camera),
    draw(camera,links,local,height) {
      if(bridge && condition==='day')bridge.draw(camera,height??renderer.domElement.height);
      if(condition==='hours'){
        const frame=session.weather,next=tradingHours(frame);
        if(next){
          regional=frame;
          if((next.night>0)!==(hours.night>0) || next.open!==hours.open)apply('hours');
          else {
            if(next.night!==hours.night)twilight(next.night);
            if(next.arc!==hours.arc || next.night!==hours.night)solarLight(next);
            const changed=next.minute!==hours.minute;
            hours=next;
            if(changed)showHours();
          }
        }
        streetSun?.draw(camera,hours.arc);
      }else if(condition==='world'){
        const frame=session.weather;
        if(frame && frame!==regional){
          const changed=frame.rainWindX!==regional.rainWindX || frame.rainWindZ!==regional.rainWindZ;
          regional=frame;
          if(changed)apply('world');
          else sampleWeather(frame);
        }
      }
      daylight?.draw(camera,links,local);
      if(river || rain?.mesh.visible){
        const frame=condition==='world'||condition==='hours'?regional:undefined;
        const seconds=reduced.matches?0:(frame?.seconds??performance.now()*.001);
        if(river){
          river.time.value=seconds;
          river.setPeriod(frame?.periodSeconds);
          river.material.userData.seine.weatherSeconds=frame?.seconds;
        }
        if(rain?.mesh.visible)rain.draw(camera.position,seconds);
      }
    },
  };
}
