// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {instanceDetail,presentationDensity} from '../../../../crates/osage-hologram/web/instance-detail.mjs';

// Illustrative cast section in metres. X runs along the deck. For each
// side, mirror a short list of offsets from the arris into the web.
const height = 5.2;
export function columnProfile(level,paintMask=false) {
  const fine = level === 0, far = level >= 2, envelope = level === 3;
  const points = [], colours = [], indices = [];
  const mask=paintMask?[]:null;
  const paint = new T.Color(0x647787), stone = new T.Color(0xa49a87);
  function vertex(side, u, y, d, colour, tone) {
    const index = points.length / 3;
    if (side >= 2) { u = -u; d = -d; }
    if (side % 2) points.push(d,y,-u);
    else points.push(u,y,d);
    mask?.push(colour===paint?255:0);
    colours.push(tone*colour.r,tone*colour.g,tone*colour.b);
    return index;
  }
  // [elevation, half-length, half-width, tone]. Each vertical ribbon
  // smooths along a curve and keeps a separate normal across the seam.
  function loft(rows, half, colour, outline) {
    const offsets = half.map(([x,d,t])=>[1,x,d,t]);
    const bands = [...half.map(([x,d,t])=>[-1,x,d,t]), ...offsets.reverse()];
    for (let side=0;side<4;side++) {
      for (let i=1;i<bands.length;i++) {
        let last;
        for (const [y,x,z,tone] of rows) {
          const w = side%2 ? z : x, depth = side%2 ? x : z;
          for (let j=i-1;j<=i;j++) {
            const [sign,inset,recess,weight] = bands[j];
            vertex(side,sign*(w-inset),y,depth-recess,colour,tone*weight);
          }
          const k = points.length/3-2;
          // One start vertex per strip in winding order, including recesses.
          if (outline && last===undefined) outline.push(k);
          if (last!==undefined) indices.push(last,last+1,k,k,last+1,k+1);
          last = k;
        }
      }
    }
  }
  const plain = [[0,0,1]];
  // A small burial covers the local grade at the wider foot.
  const simpleBase=far && !envelope;
  const plinth=simpleBase ? plain : [[0,0,.68],[.054,0,.96],[.078,.028,.78]];
  const base=[[-.028,.37,.37,.27],[.06,.37,.37,.84],[.292,.37,.37,1],
    [.33,.328,.328,1.19]];
  if (envelope) base.splice(1,1); // The colour break is coplanar.
  const outline=envelope ? [] : undefined;
  loft(base,plinth,stone,outline);
  // Fill the top of the plinth right to its recessed edges.
  const rim=plinth;
  const centre=vertex(0,0,.33,0,stone,.72);
  for(let side=0;side<4;side++) {
    let prev;
    for (const sign of [-1,1]) for(const [x,z] of sign<0 ? rim : [...rim].reverse()) {
      const current=vertex(side,sign*(.328-x),.33,.328-z,stone,1.06);
      if (prev!==undefined) indices.push(centre,prev,current);
      prev=current;
    }
  }
  if (!envelope) loft([[.326,.342,.342,.5],[.36,.342,.342,1.1],[.384,.316,.316,1.4]],plain,paint);

  const rows = [[.302,.318,.318,.57]];
  const n = [10,4,4,2][level];
  for (let i=0;i<=n;i++) {
    const f=i/n, r=.17+.144*(1-f)**3;
    rows.push([.38+.86*f,r,r,.78+.22*f]);
  }
  rows.push([3.32,.17,.17,1],[3.57,.196,.181,.94],[3.72,.24,.21,.9],[4.12,.24,.21,.84]);
  // Roll the shoulder into a broad horizontal bearing. The last ring is
  // embedded in the rail deck. Thickness across the road grows more slowly.
  for (let i=1;i<=n;i++) {
    const a=i/n*Math.PI/2;
    rows.push([4.12+.696*Math.sin(a),.24+.766*(1-Math.cos(a)),.21+.047*(1-Math.cos(a)),.84-.21*i/n]);
  }
  rows.push([4.84,1.43,.265,.65],[4.94,1.59,.295,.82],[height,1.59,.295,.56]);
  const flange = fine ? [[0,0,1.38],[.012,0,1.44],[.019,.008,1.13],
    [.056,.008,1.07],[.062,.043,.55],[.082,.05,.74],[.097,.05,.94]]
    : [[0,0,1.34],[.054,0,1.09],[.066,.045,.62],[.096,.045,.94]];
  if (envelope) {
    // Close the hidden ends. Keep the two physical dimensions of the
    // plinth. The narrow grooves are below the light map spacing.
    loft(rows,plain,paint);
    for (const [y,x,z] of [[-.028,.37,.37],[height,1.59,.295]]) {
      const k=points.length/3;
      for (const [a,b] of [[-x,-z],[x,-z],[x,z],[-x,z]]) vertex(0,a,y,b,paint,1);
      if (y<0) indices.push(k,k+1,k+2,k,k+2,k+3);
      else indices.push(k,k+2,k+1,k,k+3,k+2);
    }
  } else {
    // At a distance the thin longitudinal ribs merge. Spend the saved
    // faces on the shoulder curve and the three transverse collars.
    loft(rows,far ? [[0,0,.94]] : flange,paint);
    for (const [y,x,z] of [[1.14,.186,.186],[3.726,.253,.223],[5.01,1.604,.307]]) {
      loft([[y-.018,x-.012,z-.012,.61],[y,x,z,1.3],[y+.044,x,z,.95],
        [y+.061,x-.012,z-.012,1.34]],plain,paint);
    }
  }
  if (fine) {
    // Low domes follow the two flat strips above the shoe.
    for (let side=0;side<4;side++) for (const sign of [-1,1]) {
      for (let j=0;j<14;j++) {
        const u=sign*.132, y=1.305+j*.151;
        const k=vertex(side,u,y,.173,paint,1.32);
        for(let i=0;i<6;i++) {
          const a=i*Math.PI/3;
          vertex(side,u+.014*Math.cos(a),y+.014*Math.sin(a),.161,paint,.7);
          indices.push(k,k+1+i,k+1+(i+1)%6);
        }
      }
    }
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(points,3));
  if(mask)geometry.setAttribute('osageSkyGloss',new T.Uint8BufferAttribute(mask,1,true));
  if (outline) geometry.userData.foot={outline,top:Math.fround(base[1][0])};
  geometry.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

// Only the straight part below the bevel is a vertical solid. A tilted
// or sheared local up axis cannot be represented by this footprint.
function plinthSupport(geometry,matrix) {
  const e=matrix.elements;
  if (e[1] || e[4] || e[6] || e[9] || e[5]<=0 || e[0]*e[10]===e[2]*e[8]) return;
  const {outline,top}=geometry.userData.foot;
  const p=geometry.attributes.position,world=new T.Vector3();
  const support=new Float64Array(2+2*outline.length);
  support[0]=p.getY(outline[0])*e[5]+e[13];
  support[1]=top*e[5]+e[13];
  for (const [j,i] of outline.entries()) {
    world.fromBufferAttribute(p,i).applyMatrix4(matrix);
    support[2+2*j]=world.x;
    support[3+2*j]=world.z;
  }
  return support;
}

// The cooked iron has two parapets followed by 39 pairs of frames.
// Take membership from the index. A variant can retain vertices for
// entire bays omitted at the island landing.
export function columnLayout(iron) {
  const geo=iron?.geometry, p=geo?.attributes.position;
  if (iron?.material.name!=='iron' || p?.count!==8352 || !geo.index ||
      geo.drawRange.start || geo.drawRange.count<geo.index.count) return;
  const start=2736, stride=72, counts=new Uint16Array(78), retained=[];
  const a=geo.index.array;
  for (let k=0;k<a.length;k+=3) {
    const frame=i=>a[i]<start ? -1 : Math.floor((a[i]-start)/stride);
    const id=frame(k);
    if (frame(k+1)!==id || frame(k+2)!==id || id>=counts.length) return;
    if (id<0) retained.push(a[k],a[k+1],a[k+2]);
    else counts[id]++;
  }
  const point=i=>new T.Vector3().fromBufferAttribute(p,i);
  const matrices=[];
  for (let j=0;j<counts.length;j++) {
    if (!counts[j]) continue;
    if (counts[j]!==36) return;
    const i=start+stride*j;
    const foot=point(i).lerp(point(i+2),.5), head=point(i+4).lerp(point(i+6),.5);
    const x=point(i).sub(point(i+3)).setY(0);
    const up=new T.Vector3(0,1,0), z=point(i+1).sub(point(i)).setY(0);
    const length=head.y-foot.y;
    if (Math.abs(x.length()-.3511)>.001 || Math.abs(z.length()-.32)>.001 ||
        Math.abs(x.dot(z))>.0001 || length<4 || length>7 ||
        head.setY(foot.y).distanceTo(foot)>.001) return;
    x.normalize();
    z.crossVectors(x,up);
    matrices.push(new T.Matrix4().makeBasis(x,up.multiplyScalar(length/height),z).setPosition(foot));
  }
  if (matrices.length && retained.length) return {matrices,retained};
}

// The canopy has ten graded boxes. Each one keeps the same transverse
// width. Use their actual seams even when two of them fall in one bay.
export function bridgeSoffit(geometry, matrices, centres) {
  const pos=geometry?.attributes.position;
  if (pos?.count!==240) return;
  const point=i=>new T.Vector3().fromBufferAttribute(pos,i);
  const origin=point(3).lerp(point(2),.5);
  const across=point(2).sub(point(3));
  if (Math.abs(across.length()-7.6)>.001) return;
  across.normalize();
  const axis=new T.Vector3(across.z,0,-across.x);
  const distance=p=>p.sub(origin).dot(axis);
  const seam=[[0,origin.y]];
  for(let i=0;i<pos.count;i+=24) {
    const p=point(i).lerp(point(i+1),.5);
    const x=distance(p.clone());
    if(x<=seam.at(-1)[0] || Math.abs(distance(point(i+3))-seam.at(-1)[0])>.001) return;
    seam.push([x,p.y]);
  }
  const end=seam.at(-1)[0];
  const stations=matrices.map(m=>distance(new T.Vector3().setFromMatrixPosition(m)))
    .sort((a,b)=>a-b).filter((x,i,a)=>i===0 || x-a[i-1]>.01);
  if(stations[0]<0 || stations.at(-1)>end) return;
  if(centres)for(const [x,y] of seam)centres.push(origin.clone().addScaledVector(axis,x).setY(y));
  const p=[], colours=[], indices=[];
  const base=new T.Color(0x677e91);
  function ordinate(x) {
    const i=seam.findIndex(([s])=>s>=x);
    if(i===0) return origin.y;
    const [a,y]=seam[i-1],[b,z]=seam[i];
    return y+(z-y)*(x-a)/(b-a);
  }
  function beam(x0,z0,x1,z1,top,w,h,tone) {
    const dx=x1-x0,dz=z1-z0,half=.5*w/Math.hypot(dx,dz);
    const cuts=[0,1];
    if(dx>0)for(const [x] of seam)if(x>x0 && x<x1)cuts.push((x-x0)/dx);
    cuts.sort((a,b)=>a-b);
    for(let i=1;i<cuts.length;i++){
      const corners=[];
      for(const t of [cuts[i-1],cuts[i]]){
        const x=x0+t*dx,z=z0+t*dz;
        for(const [side,dy] of [[-1,0],[1,0],[1,-h],[-1,-h]]){
          const a=x-side*dz*half,b=z+side*dx*half;
          corners.push(origin.clone().addScaledVector(axis,a).addScaledVector(across,b)
            .setY(ordinate(Math.max(0,Math.min(end,a)))+top+dy));
        }
      }
      function face(a,b,c,d,light) {
        const k=p.length/3, scale=tone*light;
        for(const j of [a,b,c,d]) {
          corners[j].toArray(p,p.length);
          colours.push(base.r*scale,base.g*scale,base.b*scale);
        }
        indices.push(k,k+1,k+2,k,k+2,k+3);
      }
      face(0,1,5,4,1.22);
      face(1,2,6,5,.9);
      face(2,3,7,6,.76);
      face(3,0,4,7,1);
      if(i===1)face(3,2,1,0,.91);
      if(i===cuts.length-1)face(4,5,6,7,.91);
    }
  }
  // Support webs, bottom flanges and the exposed fascia on each side.
  for(const s of [-1,1]){
    for(const z of [1.05,3.1]){
      beam(0,s*z,end,s*z,.02,.10,.235,.73);
      beam(0,s*z,end,s*z,-.203,.26,.044,1.34);
    }
    beam(0,s*3.79,end,s*3.79,1.455,.08,1.56,.95);
    for(const y of [1.457,1.11,.095,-.081])
      beam(0,s*3.8,end,s*3.8,y,.175,.057,1.34);
  }
  function cross(x){
    beam(x,-3.78,x,3.78,.01,.09,.165,.86);
    beam(x,-3.78,x,3.78,-.15,.18,.036,1.25);
    for(const s of [-1,1])beam(x,s*3.73,x,s*3.87,1.42,.092,1.455,1.11);
  }
  for(const [i,x] of stations.entries()){
    cross(x);
    if(!i || x-stations[i-1]>7)continue;
    const prev=stations[i-1];
    cross((prev+x)*.5);
    for(const s of [-1,1])beam(prev,s*3.06,x,-s*3.06,s>0?-.048:-.098,.088,.048,1.05);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(p,3));
  g.setAttribute('color',new T.Float32BufferAttribute(colours,3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

// At 720p the extra margin near the horizontal edges lowers the error
// against full detail. The 1080p trial can spend fewer triangles.
export const columnProjection=mode=>mode==='light'?'mean':'radial';

export const columnDensity=mode=>presentationDensity(1.15,columnProjection(mode));

// A tilted slab or a horizontal shear cannot use this Y-up section.
// In those cases the caller keeps the constant sky estimate.
function worldShelter(centres,matrix,quality) {
  const e=matrix.elements;
  if(e[1] || e[4] || e[6] || e[9] || e[5]<=0)return;
  const x=Math.hypot(e[0],e[2]),z=Math.hypot(e[8],e[10]);
  if(!(x>0 && z>0) || Math.abs(x-z)>1e-6*x || Math.abs(e[0]*e[8]+e[2]*e[10])>1e-6*x*z)return;
  return {halfWidth:3.8*x,quality,centres:centres.map(p=>p.applyMatrix4(matrix))};
}

export function columnBatch(renderer,matrices,material,mode,projection=columnProjection(mode),{poseRetention=false,presentation,paintMask=false}={}) {
  const levels=[0,.014,.052].map((feature,i)=>({feature,geometry:columnProfile(i,paintMask)}));
  const mesh=instanceDetail(renderer,levels,matrices,material,
    {pixels:mode==='light'?1.15:1,shadow:1,projection,poseRetention,presentation});
  return {levels,mesh};
}

export function viaductProfiles(iron,renderer,mode,deck,options) {
  const layout=columnLayout(iron);
  if (!layout || !deck || !deck.matrixWorld.equals(iron.matrixWorld)) return;
  const {matrices,retained}=layout;
  const centres=options?.shelter ? [] : undefined;
  const ceiling=bridgeSoffit(deck.geometry,matrices,centres);
  if (!ceiling) return;
  const original=iron.geometry, rails=original.clone().setIndex(retained);
  const material=new T.MeshStandardMaterial({vertexColors:true,metalness:0,roughness:.48});
  const {levels,mesh}=columnBatch(renderer,matrices,material,mode,columnProjection(mode),options);
  if(options?.paintMask)ceiling.setAttribute('osageSkyGloss',
    new T.Uint8BufferAttribute(new Uint8Array(ceiling.attributes.position.count).fill(255),1,true));
  const beams=new T.Mesh(ceiling,material);
  beams.name='Viaduct beams';
  beams.castShadow=beams.receiveShadow=true;
  beams.visible=false;
  let envelope;
  mesh.name='Viaduct columns';
  mesh.visible=false;
  mesh.castShadow=mesh.receiveShadow=true;
  // Inherit exactly the iron's transform, even under a transformed parent.
  iron.add(mesh,beams);
  function active(value) {
    iron.geometry=value ? rails : original;
    mesh.visible=beams.visible=value;
  }
  return {
    active,material,
    shelter:centres && worldShelter(centres,iron.matrixWorld,options.shelterQuality),
    // Snapshot a fixed envelope before the asynchronous lighting
    // request. These meshes share the existing buffers and never draw.
    blockers(supports) {
      envelope??=columnProfile(3);
      iron.updateWorldMatrix(true,false);
      function snapshot(geometry,source,local) {
        const part=new T.Mesh(geometry,source);
        part.matrixAutoUpdate=false;
        part.matrix.copy(iron.matrixWorld);
        if (local) part.matrix.multiply(local);
        if (local && supports) {
          const support=plinthSupport(geometry,part.matrix);
          if (support) supports.push(support);
        }
        part.matrixWorldNeedsUpdate=true;
        return part;
      }
      return [snapshot(rails,iron.material),snapshot(ceiling,material),
        ...matrices.map(m=>snapshot(envelope,material,m))];
    },
    dispose() {
      active(false);
      mesh.removeFromParent();
      beams.removeFromParent();
      ceiling.dispose();
      envelope?.dispose();
      mesh.dispose();
      material.dispose();
      rails.dispose();
      for (const {geometry} of levels) geometry.dispose();
    },
  };
}
