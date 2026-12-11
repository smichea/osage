// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Cook alternate index buffers for the installed Quaternius skin; no vertex or material is synthesized.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';

const [assets,out,...names]=process.argv.slice(2);
const require=createRequire(resolve(assets,'../package.json'));
const {MeshoptSimplifier:simplifier}=await import(pathToFileURL(require.resolve('meshoptimizer')));
const three=await import(pathToFileURL(resolve(require.resolve('three'),'../three.module.js')));
await simplifier.ready;
const {Matrix4,Vector3,Quaternion}=three;
const errorM=.025;
const specs={5121:[Uint8Array,1],5123:[Uint16Array,2],5125:[Uint32Array,4],5126:[Float32Array,4]};
const widths={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16};
const typeMap={translation:3,rotation:4,scale:3};

const inputs={};
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function gltf(name) {
  const b=await readFile(join(assets,'quaternius',name));
  inputs[name]=sha(b);
  let doc,raw;
  if(name.endsWith('.glb')) {
    assert.equal(b.readUInt32LE(0),0x46546c67);
    const j=b.readUInt32LE(12);
    doc=JSON.parse(b.subarray(20,20+j));
    raw=b.subarray(28+j);
  } else {
    doc=JSON.parse(b);
    assert.equal(doc.buffers.length,1);
    const uri=doc.buffers[0].uri;
    assert.match(uri,/^[\w. -]+$/);
    const bufferName=name.split('/')[0]+'/'+uri;
    raw=await readFile(join(assets,'quaternius',bufferName));
    inputs[bufferName]=sha(raw);
  }
  function values(i) {
    const a=doc.accessors[i],view=doc.bufferViews[a.bufferView], [T,bytes]=specs[a.componentType], width=widths[a.type];
    assert.ok(!a.sparse && (view.buffer===0) && (!view.byteStride || view.byteStride===width*bytes));
    const offset=(view.byteOffset??0)+(a.byteOffset??0),size=a.count*width*bytes;
    assert.ok(Number.isSafeInteger(size) && offset+size<=raw.length && (a.byteOffset??0)+size<=view.byteLength);
    return new T(raw.buffer,raw.byteOffset+offset,a.count*width);
  }
  return {doc,values};
}

const clips=await gltf('moves/UAL1_Standard.glb');
function channels(name,phase) {
  const clip=clips.doc.animations.find(a=>a.name===name);
  const tracks=clip.channels.map(c=>{
    const {input,output,interpolation}=clip.samplers[c.sampler];
    assert.equal(interpolation,'LINEAR');
    return {name:clips.doc.nodes[c.target.node].name,key:c.target.path,t:clips.values(input),v:clips.values(output)};
  });
  const time=phase*Math.max(...tracks.map(c=>c.t.at(-1)));
  const result=new Map();
  for(const {name,key,t,v} of tracks) {
    const n=typeMap[key];
    assert.ok(n);
    let i=0;
    while(i+1<t.length && t[i+1]<=time) i++;
    const j=Math.min(i+1,t.length-1),f=j===i?0:Math.max(0,(time-t[i])/(t[j]-t[i]));
    const a=v.subarray(i*n,(i+1)*n),b=v.subarray(j*n,(j+1)*n);
    const value=n===4 ? new Quaternion().fromArray(a).slerp(new Quaternion().fromArray(b),f).toArray()
      : Array.from(a,(x,k)=>x*(1-f)+b[k]*f);
    if(!result.has(name)) result.set(name,{});
    result.get(name)[key]=value;
  }
  return result;
}
const frames=[new Map(), ...['Idle_Loop','Walk_Loop','Jog_Fwd_Loop'].flatMap(clip=>[.12,.42,.73].map(p=>channels(clip,p)))];
function boneMatrices(model,skin,frame) {
  const {doc}=model, mats=[];
  function traverse(i,parent) {
    const n=doc.nodes[i],pose={...n,...frame.get(n.name)};
    assert.ok(!n.matrix);
    const m=new Matrix4().compose(new Vector3().fromArray(pose.translation??[0,0,0]),
      new Quaternion().fromArray(pose.rotation??[0,0,0,1]),new Vector3().fromArray(pose.scale??[1,1,1]));
    mats[i]=parent.clone().multiply(m);
    for(const c of n.children??[]) traverse(c,mats[i]);
  }
  for(const i of doc.scenes[doc.scene??0].nodes) traverse(i,new Matrix4());
  const inv=model.values(skin.inverseBindMatrices);
  return skin.joints.map((j,i)=>mats[j].clone().multiply(new Matrix4().fromArray(inv,i*16)).elements);
}
function poseVertices(pos,joints,weights,mats) {
  const v=new Float32Array(pos.length);
  for(let i=0;i<pos.length/3;i++){
    const [x,y,z]=pos.subarray(3*i,3*i+3);
    let sum=0;
    for(let k=0;k<4;k++) {
      const w=weights[4*i+k], e=mats[joints[i*4+k]];
      assert.ok(e && w>=0 && w<=1);
      sum+=w;
      for(let a=0;a<3;a++) v[3*i+a]+=w*(e[a]*x+e[4+a]*y+e[8+a]*z+e[12+a]);
    }
    assert.ok(Math.abs(sum-1)<.001);
  }
  return v;
}

// Keep every existing open or non-manifold edge, including the two sides of UV seams.
function borders(indices) {
  const edges=new Map();
  for(let i=0;i<indices.length;i+=3) for(let k=0;k<3;k++) {
    const a=indices[i+k], b=indices[i+(k+1)%3], key=Math.min(a,b)*65536+Math.max(a,b);
    edges.set(key,(edges.get(key)??0)+1);
  }
  return new Map([...edges].filter(([,n])=>n!==2));
}

// Components and Euler characteristic use the source indices: UV seams remain separate.
function topology(indices,vertices) {
  const parent=Array.from({length:vertices},(_,i)=>i), used=new Set(), edges=new Set();
  function root(i) {
    while(parent[i]!==i) {parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  for(let i=0;i<indices.length;i+=3) for(let k=0;k<3;k++) {
    const a=indices[i+k],b=indices[i+(k+1)%3];
    assert.notEqual(a,b,'repeated triangle corner');
    used.add(a);
    edges.add(Math.min(a,b)*65536+Math.max(a,b));
    parent[root(a)]=root(b);
  }
  return {components:new Set(Array.from(used,root)).size,euler:used.size-edges.size+indices.length/3};
}

// Sample the opaque surface coverage in four directions. A mismatching pixel further than two
// pixels from the OTHER mask includes interior holes as well as an eroded outline.
function silhouettes(pos,full,coarse,yaw) {
  const density=100, xs=[],ys=[];
  let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
  for(let i=0;i<pos.length;i+=3) {
    const x=density*(pos[i]*Math.cos(yaw)+pos[i+2]*Math.sin(yaw)),y=density*pos[i+1];
    xs.push(x);ys.push(y);
    xmin=Math.min(xmin,x); xmax=Math.max(xmax,x); ymin=Math.min(ymin,y); ymax=Math.max(ymax,y);
  }
  const w=Math.ceil(xmax-xmin)+3,h=Math.ceil(ymax-ymin)+3;
  for(let i=0;i<xs.length;i++) {xs[i]-=xmin-1;ys[i]-=ymin-1;}
  function raster(index) {
    const mask=new Uint8Array(w*h);
    for(let i=0;i<index.length;i+=3) {
      const a=index[i],b=index[i+1],c=index[i+2], x=xs[a],y=ys[a],bx=xs[b]-x,by=ys[b]-y,cx=xs[c]-x,cy=ys[c]-y;
      const det=bx*cy-by*cx;
      if(!det) continue;
      for(let v=Math.ceil(Math.min(y,ys[b],ys[c]));v<=Math.max(y,ys[b],ys[c]);v++)
        for(let u=Math.ceil(Math.min(x,xs[b],xs[c]));u<=Math.max(x,xs[b],xs[c]);u++) {
          const r=((u-x)*cy-(v-y)*cx)/det,s=(bx*(v-y)-by*(u-x))/det;
          if(r>=0 && s>=0 && r+s<=1) mask[v*w+u]=1;
        }
    }
    return mask;
  }
  const a=raster(full),b=raster(coarse);
  let changed=0,coverage=0,unsupported=0;
  for(let i=0;i<a.length;i++) {
    coverage+=a[i];
    if(a[i]===b[i]) continue;
    changed++;
    const other=a[i]?b:a,x=i%w,y=Math.floor(i/w);
    let adjacent=false;
    for(let dy=-2;dy<=2&&!adjacent;dy++) for(let dx=-2;dx<=2;dx++)
      if(dx*dx+dy*dy<=5 && x+dx>=0 && x+dx<w && y+dy>=0 && y+dy<h && other[(y+dy)*w+x+dx]) adjacent=true;
    if(!adjacent) unsupported++;
  }
  return {changed,coverage,unsupported};
}

// A deliberately missing triangle must fail the coverage test and expose different edges.
const square=new Float32Array([0,0,0, 1,0,0, 1,1,0, 0,1,0]);
const complete=Uint32Array.from([0,1,2,0,2,3]), cut=complete.subarray(0,3);
assert.equal(silhouettes(square,complete,complete,0).changed,0);
assert.ok(silhouettes(square,complete,cut,0).unsupported>1000);
assert.notDeepEqual(borders(complete),borders(cut));

async function cook(name) {
  const model=await gltf(name);
  const indexChunks=[],primitives=[];
  let start=0;
  for(const [mesh,m] of model.doc.meshes.entries()) {
    const node=model.doc.nodes.find(n=>n.mesh===mesh),skin=model.doc.skins[node.skin];
    const matrices=frames.map(frame=>boneMatrices(model,skin,frame));
    for(const [primitive,p] of m.primitives.entries()) {
      assert.equal(p.mode??4,4);
      const attr=n=>model.values(p.attributes[n]),pos=attr('POSITION'),normal=attr('NORMAL'),uv=attr('TEXCOORD_0');
      const js=attr('JOINTS_0'),ws=attr('WEIGHTS_0'),vertices=pos.length/3;
      assert.ok([...pos,...normal,...uv,...ws].every(Number.isFinite));
      assert.ok(normal.length===pos.length && uv.length===vertices*2 && js.length===vertices*4 && ws.length===vertices*4);
      assert.ok(model.doc.materials[p.material].doubleSided && (model.doc.materials[p.material].alphaMode??'OPAQUE')==='OPAQUE');
      const full=Uint32Array.from(model.values(p.indices));
      assert.ok(vertices<65536 && [...full].every(i=>i<vertices) && full.length%3===0);
      const poses=matrices.map(mats=>poseVertices(pos,js,ws,mats));
      const attributes=new Float32Array(vertices*14);
      for(let i=0;i<vertices;i++) {
        attributes.set(normal.subarray(i*3,i*3+3),i*14);
        attributes.set(uv.subarray(i*2,i*2+2),i*14+3);
        // Encode signed displacement of the same weighted skin in three different gait poses.
        [4,6,8].forEach((pose,k)=>{for(let j=0;j<3;j++) attributes[i*14+5+3*k+j]=poses[pose][3*i+j]-pos[3*i+j];});
      }
      const border=borders(full), lock=new Uint8Array(vertices);
      for(const key of border.keys()) {lock[Math.floor(key/65536)]=1;lock[key%65536]=1;}
      const weights=[.015,.015,.015,.03,.03,...Array(9).fill(.25)];
      let reduced,error;
      for(let round=0;round<5;round++) {
        [reduced,error]=simplifier.simplifyWithAttributes(full,pos,3,attributes,14,weights,lock,
          3*Math.ceil(full.length/3*.30), errorM, ['LockBorder','ErrorAbsolute']);
        const after=borders(reduced), changed=new Set();
        for(const key of new Set([...border.keys(),...after.keys()])) if(border.get(key)!==after.get(key)) {
          changed.add(Math.floor(key/65536)); changed.add(key%65536);
        }
        if(!changed.size) break;
        // Pin the original one-ring of a collapse that would introduce a non-manifold edge.
        for(let i=0;i<full.length;i+=3)
          if(changed.has(full[i]) || changed.has(full[i+1]) || changed.has(full[i+2]))
            for(let j=0;j<3;j++) lock[full[i+j]]=1;
        if(round===4) {reduced=full;error=0;}
      }
      assert.ok(error<=errorM+1e-5 && reduced.length>0 && [...reduced].every(i=>i<vertices));
      assert.deepEqual(borders(reduced),border,'open edge or non-manifold edge changed');
      const structure=topology(full,vertices);
      assert.deepEqual(topology(reduced,vertices),structure,`${name}/${mesh}: skin topology changed`);
      const proof={samples:0,changed:0,coverage:0,unsupported:0};
      for(const pose of poses) for(const yaw of [0,Math.PI/4,Math.PI/2,3*Math.PI/4]) {
        const mask=silhouettes(pose,full,reduced,yaw);
        proof.samples++;
        for(const k of ['changed','coverage','unsupported']) proof[k]+=mask[k];
      }
      assert.equal(proof.unsupported,0,`${name}/${mesh}: unsupported silhouette pixels`);
      primitives.push({mesh,primitive,start,count:reduced.length,vertices,full:full.length,error,structure,proof});
      const bytes=Buffer.alloc(reduced.length*4);
      reduced.forEach((v,i)=>bytes.writeUInt32LE(v,i*4));
      start+=reduced.length;indexChunks.push(bytes);
    }
  }
  const basename=name.split('/').at(-1)+'.indices';
  await writeFile(join(out,basename),Buffer.concat(indexChunks));
  return {basename,primitives};
}
const models={};
for(const name of names) models[name]=await cook(name);
console.log(JSON.stringify({version:1,errorM,models,inputs,method:'meshoptimizer.simplifyWithAttributes',
  simplifierVersion:JSON.parse(await readFile(resolve(require.resolve('meshoptimizer'),'../package.json'))).version,
  silhouette:{pixelsPerMetre:100,maxNeighbourPx:Math.sqrt(5),yawDegrees:[0,45,90,135],
    clips:['Idle_Loop','Walk_Loop','Jog_Fwd_Loop'],phases:[.12,.42,.73],includesBindPose:true}}));
