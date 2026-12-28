// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';
import {bakeSurface, surfaceMaps, usePairedChannels} from '../../../../crates/osage-procedural/web/surface-maps.mjs';
import {finish} from '../../../../crates/osage-procedural/web/surface-recipes.mjs';
import {useMetricRelief} from '../../../../crates/osage-procedural/web/surface-relief.mjs';
import {useMasonryColour} from '../../../../crates/osage-procedural/web/surface-masonry.mjs';
import {surfaceStream} from '../../../../crates/osage-procedural/web/surface-stream.mjs';
import {surfaceView} from '../../../../crates/osage-procedural/web/surface-view.mjs';

// The bank is one continuous finish. Adjacent spans use the same local
// origin in metres, including the terminal face with reversed winding.
export const bankRecipe = Object.freeze({version:1, room:127, material:'limestone', surface:0});

function outline(source) {
  const {position:p, color:c} = source.attributes;
  const count = 25, end = count*8;
  if (p?.count!==end+4 || c?.count!==p.count || source.index?.count!==(2*count+1)*6 ||
      source.groups.length || source.drawRange.start || source.drawRange.count<source.index.count) return;
  for (let i=0; i<source.index.count; ++i) {
    if (source.index.getX(i)!==4*Math.floor(i/6)+[0,1,2,0,2,3][i%6]) return;
  }
  const at = i => new T.Vector3().fromBufferAttribute(p,i);
  const top = at(0).y, foot = at(4).y;
  const base = v => v.clone().setY(foot);
  const turf = [], points = [at(0)];
  for (let i=0; i<end; i+=8) {
    const a=at(i), b=at(i+1);
    if (!points.at(-1).equals(a) || b.y!==top || !at(i+4).equals(base(a)) ||
        !at(i+5).equals(base(b)) || !at(i+6).equals(b) || !at(i+7).equals(a)) return;
    const edge=b.clone().sub(a);
    const outward=new T.Vector3(-edge.z,0,edge.x);
    if (!(outward.dot(at(i+3).sub(a))<0 && outward.dot(at(i+2).sub(b))<0)) return;
    points.push(b);
    turf.push(i,i+1,i+2,i,i+2,i+3);
  }
  const last = at(end+2);
  if (!at(end+1).equals(points.at(-1)) || !at(end).equals(base(points.at(-1))) ||
      last.y!==top || !at(end+3).equals(base(last))) return;
  points.push(last);
  return {points,turf,top,foot,stone:new T.Color(c.getX(4),c.getY(4),c.getZ(4))};
}

function joins(points, inset, lip) {
  const normals=[], length=[0], offsets=[];
  for (let i=1; i<points.length; ++i) {
    const {x,z}=points[i].clone().sub(points[i-1]);
    const d=Math.hypot(x,z);
    if (!(d>0 && Number.isFinite(d))) return;
    length.push(length.at(-1)+d);
    normals.push(new T.Vector3(-z/d,0,x/d));
  }
  for (let i=0; i<points.length; ++i) {
    const right=normals[i]??normals.at(-1);
    const miter=right.clone().add(normals[i-1]??right);
    const scale=miter.dot(right);
    if (!(scale>0) || miter.length()>3.2*scale) return;
    offsets.push(miter.divideScalar(scale));
    if (i===0) continue;
    // The short straight reach is safe if *both* extreme offsets keep
    // positive length. All the intermediate spans are affine in offset.
    const delta=offsets[i].clone().sub(offsets[i-1]);
    const n=normals[i-1], slope=delta.x*n.z-delta.z*n.x;
    const run=length[i]-length[i-1];
    if (Math.min(run+inset*slope,run+lip*slope)<=0) return;
  }
  return {length,offsets};
}

// Coordinates are bank-local metres. Only the lip projects beyond the
// source. At and below the water line the wall stays on the original edge.
export function bankProfile(source, water) {
  const {metres:[width,height], variation}=finish(bankRecipe);
  const shape=outline(source);
  if (!shape) return;
  const {points,turf,top,foot,stone}=shape;
  if (!(water>foot && water<top-1.6)) return;
  const inset=-.03, lip=.31;
  const edge=joins(points,inset,lip);
  if (!edge) return;
  const {length,offsets}=edge;
  if (length.at(-1)>1100) return;
  // Outward offset, elevation, developed tile ordinates, linear tint.
  const profile=[
    [inset,top-.016,-.71,.56],[inset,top+.06,-.63,.88],
    [0,top+.09,-.59,1.18],[.28,top+.09,-.31,1.18],
    [lip,top+.06,-.27,1.06],[lip,top-.115,-.095,.94],
    [.28,top-.145,-.055,.68],[0,top-.145,.225,.36],
    [0,top-.24,.32,.72],[0,top-.64,.72,1],
    [0,water+.86,top-water-.78,.95],[0,water+.22,top-water-.14,.68],
    [0,water,top-water+.08,.39],[0,foot,top-foot+.08,.26],
  ];
  const positions=[], colours=[], uv=[], indices=[];
  function section(i) {
    return {p:points[i], offset:offsets[i], s:length[i]};
  }
  function vertex({p,offset,s},j,cap=false) {
    const [out,y,v,tone]=profile[j];
    const patch=variation(s/11,2);
    const runoff=Math.max(0,variation(s/2.5,7));
    const damp=j>=11 ? .6+.35*patch : 0;
    const rise=j===11 ? .16*patch+.15*runoff : 0;
    const tint=tone*(.97+.1*patch-runoff*(j===8 || j===10 ? .36 : .14));
    positions.push(p.x+offset.x*out,y+rise,p.z+offset.z*out);
    colours.push(stone.r*tint*(1-.45*damp),stone.g*tint*(1-.16*damp),stone.b*tint*(1-.33*damp));
    if (cap) uv.push(out/width,(y-top)/height);
    else uv.push(s/width,(rise-v)/height);
  }
  for (let i=1; i<points.length; ++i) {
    const a=section(i-1), b=section(i), spans=Math.ceil((b.s-a.s)/2.5);
    for (let j=1; j<=7; ++j) {
      const q=positions.length/3;
      vertex(a,j-1); vertex(a,j); vertex(b,j); vertex(b,j-1);
      indices.push(q,q+1,q+2,q,q+2,q+3);
    }
    // Both rows are in the original vertical plane. Fan out from one
    // coarse upper edge to every wet-weather sample without T junctions.
    const start=positions.length/3;
    vertex(a,7);
    vertex(b,7);
    const rows=[];
    for (let k=0; k<=spans; ++k) {
      const t=k/spans;
      const row=k===0 ? a : k===spans ? b : {
        p:a.p.clone().lerp(b.p,t), offset:a.offset.clone().lerp(b.offset,t), s:a.s+t*(b.s-a.s),
      };
      rows.push(row);
      vertex(row,8);
      if (k) indices.push(start,start+k+1,start+k+2);
    }
    indices.push(start,start+spans+2,start+1);
    for (const row of rows) {
      for (let j=9; j<profile.length; ++j) {
        const q=positions.length/3, prev=q-2*(profile.length-9);
        vertex(row,j-1);
        vertex(row,j);
        if (row!==a) indices.push(prev,prev+1,q+1,prev,q+1,q);
      }
    }
  }
  // Close the projecting lip at both open ends, with independent normals.
  for (const i of [0,points.length-1]) {
    const first=positions.length/3;
    for (const j of [2,3,4,5,6,7,0,1]) vertex(section(i),j,true);
    for (let j=1; j<7; ++j) {
      const v=first+j;
      if (i===0) indices.push(first,v+1,v);
      else indices.push(first,v,v+1);
    }
  }
  const wall=new T.BufferGeometry();
  for (const [name,data,size] of [['position',positions,3],['color',colours,3],['uv',uv,2]])
    wall.setAttribute(name,new T.Float32BufferAttribute(data,size));
  wall.setIndex(indices);
  wall.computeVertexNormals();
  // Retain every position, in order, for the bank tree layout.
  const grass=source.clone().setIndex(turf);
  return {grass,wall,points,top,foot};
}

export function bankBounds({points,top,foot}) {
  const bounds=[];
  for (let i=1; i<points.length; ++i) {
    const a=points[i-1], b=points[i], d=a.distanceTo(b), spans=Math.ceil(d/8);
    // Include the longest accepted miter and the top of the coping.
    const radius=.5*Math.hypot(d/spans,top+.09-foot)+.31*3.2;
    for (let j=0; j<spans; ++j) {
      const centre=a.clone().lerp(b,(j+.5)/spans).setY((top+.09+foot)/2);
      bounds.push(new T.Sphere(centre,radius));
    }
  }
  return bounds;
}

/** Leave the original visible until the first complete texture pair.
 * The fixed presets remain controls for the adaptive path. */
export function riverMasonry(bank, river, renderer, mode, signal, dirty, light=false, heightFilter='native',
    variedStone=false) {
  if (!bank?.material?.isMeshStandardMaterial || !river || !['light','full','auto'].includes(mode)) return;
  if (signal.aborted) return;
  const source=bank.geometry;
  const water=bank.worldToLocal(river.getWorldPosition(new T.Vector3())).y;
  const auto=mode==='auto', full=auto ? !light : mode==='full', job=new AbortController();
  const {reliefMetres,metres}=finish(bankRecipe);
  let profile=auto ? bankProfile(source,water) : undefined;
  if (auto && !profile) return;
  const pool=auto && surfaceStream(renderer,{
    maxSize:full?512:128, detailed:full, maxBytes:full ? 3*1024*1024 : 128*1024, fadeBase:full,
  });
  const handle=auto && pool.acquire(bankRecipe);
  let active=false, surface;
  function show(value) {
    active=value;
    if (!surface) return;
    surface.mesh.visible=value && !!surface.maps;
    bank.geometry=surface.mesh.visible ? surface.grass : source;
  }
  function dispose() {
    signal.removeEventListener('abort',dispose);
    if (job.signal.aborted) return;
    job.abort();
    show(false);
    if (auto) pool.dispose();
    else surface?.maps.dispose();
    surface?.mesh.removeFromParent();
    surface?.mesh.material.dispose();
    profile?.grass.dispose();
    profile?.wall.dispose();
    surface=undefined;
  }
  signal.addEventListener('abort',dispose,{once:true});
  function attach(maps,{colour,relief}) {
    const material=new T.MeshStandardMaterial({
      vertexColors:true, shadowSide:T.BackSide, map:maps.map,
      // Preserve the dry stone's distant albedo under a unit tint.
      color:new T.Color(255/colour[0],255/colour[1],255/colour[2]),
      bumpMap:maps.relief, roughnessMap:maps.relief,
      roughness:full ? 1 : relief[1]/255,
    });
    const bounds=(variedStone || auto) && bankBounds(profile);
    if(variedStone)useMasonryColour(material,bankRecipe,{geometry:profile.wall,bounds});
    if(full) {
      if(heightFilter==='paired')usePairedChannels(material);
      useMetricRelief(material,reliefMetres,heightFilter);
      if(auto)material.bumpScale=reliefMetres*maps.reliefScale;
    }
    const mesh=new T.Mesh(profile.wall,material);
    mesh.name='River masonry';
    if (auto) {
      const pixels=surfaceView(bounds,metres);
      mesh.onBeforeRender=(r,scene,camera)=>{
        handle.request(pixels(r,camera,mesh.matrixWorld));
      };
    }
    mesh.castShadow=mesh.receiveShadow=true;
    surface={maps,mesh,grass:profile.grass};
    bank.add(mesh);
    show(active);
    if (active) dirty();
  }
  function advance() {
    // Keep a base ready while the preset is active. The fallback mesh
    // has no UVs and cannot submit the first request itself.
    if (active) handle.request(1);
    if (!pool.advance()) return;
    const maps=handle.current;
    if (!surface) {
      if (maps) attach(maps,maps.mean);
      return;
    }
    const changed=!!surface.maps!==!!maps;
    if(full && maps)surface.mesh.material.bumpScale=reliefMetres*maps.reliefScale;
    if (surface.maps!==maps) {
      surface.maps=maps;
      const {material}=surface.mesh;
      material.map=maps?.map ?? null;
      material.roughnessMap=material.bumpMap=maps?.relief ?? null;
      if (changed) show(active);
    }
    if (active) dirty(changed);
  }
  if (auto) return {active:show, dispose, advance};
  bakeSurface(bankRecipe,full?512:128,job.signal).then(tile=>{
    if (job.signal.aborted) return;
    profile=bankProfile(source,water);
    if (!profile) return;
    attach(surfaceMaps(tile,renderer.capabilities.getMaxAnisotropy(),full),tile.levels.at(-1));
  }).catch(error=>{
    if (!job.signal.aborted) console.warn('River masonry unavailable', error);
  });
  return {active:show, dispose};
}
