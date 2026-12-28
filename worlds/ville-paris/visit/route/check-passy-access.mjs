// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {islandPath,islandPreviewStop} from './cygnes-path.mjs';
import {courtyardGuide,passyGuide} from './courtyard-guide.js';
import {createWalker,speed,stepTime} from './walker.js';
import {strideAmount} from './prediction.js';

const manifest=process.argv[2], raw=await readFile(manifest);
const sha=b=>createHash('sha256').update(b).digest('hex');
assert.equal(basename(manifest),sha(raw)+'.json');
const {files}=JSON.parse(raw);
async function read(role,records=files,source=manifest) {
  const record=records[role], data=await readFile(join(dirname(dirname(source)),record.path));
  assert.equal(sha(data),record.sha256);
  return role==='walkHeights'?data:JSON.parse(data);
}
const [route,contact,grid,heights]=await Promise.all(['route','contact','walkHeader','walkHeights'].map(role=>read(role)));
assert.equal(route.scene_sha256,files.visual.sha256);
const cells=grid.rows*grid.columns;
const table=2*Math.ceil(cells/64);
function offset(id,data=heights,base=table){
  if(!grid.height_encoding)return id*4;
  return base+256*data.readUInt16LE(2*Math.floor(id/64))+4*(id%64);
}
if(grid.height_encoding){
  assert.equal(grid.height_encoding,'blocks64-v1');
  assert.equal((heights.length-table)%256,0);
}else assert.equal(heights.length,cells*4);
const arch=contact.shapes.some(s=>s.name==='collider/cygnes-arch');
const island=route.support_ids.includes('cygnes') ? islandPath(route).path : [];
// Optional control from --barriers. Verify every new sample under a
// wall and preserve every previously supported height bit-for-bit.
if(island.length && process.argv[3]){
  const source=process.argv[3], bytes=await readFile(source);
  assert.equal(basename(source),sha(bytes)+'.json');
  const records=JSON.parse(bytes).files;
  const {origin,columns,rows,...before}=await read('walkHeader',records,source);
  if(arch){
    assert.equal(before.street_barriers.length,33);
    assert.deepEqual(grid.street_barriers.slice(0,33),before.street_barriers);
    assert.deepEqual(files.walkHeights,records.walkHeights);
    assert.deepEqual(contact.shapes.filter(s=>s.name!=='collider/cygnes-arch'),
      (await read('contact',records,source)).shapes);
    assert.deepEqual({...before,origin,columns,rows,street_barriers:grid.street_barriers},grid);
  }else assert.deepEqual({...before,origin:grid.origin,columns:grid.columns,rows:grid.rows},grid);
  const [dx,dz]=origin.map((v,i)=>(v-grid.origin[i])/grid.cell);
  assert([dx,dz].every(Number.isInteger) && dx>=0 && dz>=0 && dx+columns<=grid.columns && dz+rows<=grid.rows);
  const old=await read('walkHeights',records,source), base=2*Math.ceil(columns*rows/64);
  let preserved=0;
  for(let id=0;id<columns*rows;id++){
    const a=offset(id,old,base);
    if(!Number.isFinite(old.readFloatLE(a)))continue;
    const b=offset((Math.floor(id/columns)+dz)*grid.columns+dx+id%columns);
    assert.equal(old.readUInt32LE(a),heights.readUInt32LE(b));
    preserved++;
  }
  assert(preserved>0 && heights.length<1024*1024);
  console.log({preserved});
}else if(process.argv[3]){
  const source=process.argv[3], bytes=await readFile(source);
  assert.equal(basename(source),sha(bytes)+'.json');
  const records=JSON.parse(bytes).files;
  const {raised_strips,...base}=grid;
  if(raised_strips)assert.equal(raised_strips.length,157);
  assert.deepEqual(await read('walkHeader',records,source),base);
  const old=await read('walkHeights',records,source);
  const walls=grid.street_barriers.filter(b=>b.depth<.003);
  assert.equal(walls.length,12);
  const pad=grid.cell/Math.SQRT2-.1;
  let added=0;
  for(let id=0;id<cells;id++){
    const a=offset(id,old),b=offset(id);
    if(old.readUInt32LE(a)===heights.readUInt32LE(b))continue;
    assert(Number.isNaN(old.readFloatLE(a)) && heights.readFloatLE(b)===-.5);
    const x=grid.origin[0]+(id%grid.columns+.5)*grid.cell;
    const z=grid.origin[1]+(Math.floor(id/grid.columns)+.5)*grid.cell;
    assert(walls.some(({start:[u,v],width,yaw_deg})=>{
      const angle=yaw_deg*Math.PI/180,c=Math.cos(angle),s=Math.sin(angle);
      const along=(x-u)*c-(z-v)*s, across=(x-u)*s+(z-v)*c;
      return along>=-pad && along<=width+pad && Math.abs(across)<=pad;
    }));
    added++;
  }
  assert(added>0);
  console.log({added});
}
const courtyard=await read('courtyard');
assert.equal(contact.scene_sha256,files.visual.sha256);
assert.equal((await read('bollard')).contact_sha256,files.contact.sha256);
const path=[route.route[0].xz,courtyard.passy_xz,...route.passy_walk_xz];
{
  for(const invalid of [null,{},'xz',[[0,0]],[[0,1],[0,NaN]]])
    assert.throws(()=>passyGuide({...route,passy_walk_xz:invalid},courtyard),/Itinéraire de Passy/);
  assert.throws(()=>passyGuide(route,{}),/Itinéraire de Passy/);
  const shops=passyGuide(route,courtyard);
  const positions=path.map(([x,z])=>({x,z}));
  let green=false;
  const signal=passyGuide(route,courtyard,()=>green);
  const [a,b]=positions.slice(5,7);
  const at=t=>({x:a.x+(b.x-a.x)*t/11.4,z:a.z+(b.z-a.z)*t/11.4});
  const crossing=(start,edge,sign)=>{
    assert.match(signal(start,0),/Attendez le feu vert$/);
    green=true;
    assert.match(signal(start,signal.bearing(start)),/Traversez · ↑ 11 m$/);
    green=false;
    assert.match(signal(at(edge-sign*.01),0),/Attendez le feu vert$/);
    assert.match(signal(at(edge+sign*.01),0),/Continuez/);
    assert.match(signal(at(edge+sign*3.5),0),/Continuez/);
  };
  for(const p of positions.slice(0,5))signal(p,0);
  crossing(a,5.8,1);
  for(const p of positions.slice(6))assert.doesNotMatch(signal(p,0),/Attendez|Traversez|Continuez/);
  assert.ok(signal.startReturn(positions.at(-1)));
  for(const p of positions.slice(7,-1).reverse())signal(p,0);
  crossing(b,9.2,-1);
  assert.match(signal(a,0),/^Retour vers le pont · [^A-Z]/);
  const last=positions.at(-1);
  assert.equal(shops.startReturn(last),false);
  assert.match(shops(last,0),/^Rive de Passy/);
  for(const [i,p] of positions.slice(0,-1).entries()) {
    const next=positions[i+1];
    assert.match(shops(p,0),i?/^Vitrines de Passy/:/^Rive de Passy/);
    assert.equal(shops.bearing(p),Math.atan2(p.x-next.x,p.z-next.z));
  }
  assert.match(shops({...last,x:last.x+.46},0),/^Vitrines de Passy/);
  assert.equal(shops.finished(),false);
  assert.match(shops({...last,x:last.x+.44},0),/Arrivée aux boutiques/);
  assert.equal(shops.bearing(last),undefined);
  assert.equal(shops.startReturn(positions[0]),false);
  assert.ok(shops.startReturn(last));
  assert.equal(shops.startReturn(last),false);
  for(let i=positions.length-1;i>0;i--) {
    const p=positions[i],next=positions[i-1];
    assert.match(shops(p,0),/Retour vers le pont/);
    assert.equal(shops.bearing(p),Math.atan2(p.x-next.x,p.z-next.z));
  }
  assert.match(shops(positions[0],0),/Arrivée sur le pont/);
  assert.ok(shops.finished() && shops.returning());
  assert.equal(shops.canReturn(last),false);
}
const guide=courtyardGuide(route,courtyard);
if(files.doorAcoustics) {
  const doorway=(await read('doorAcoustics')).panel_corners_m.closed;
  const options={requireAdmission:true,finishInCourt:true,doorway};
  assert.throws(()=>courtyardGuide(route,courtyard,{...options,requireAdmission:false}));
  assert.throws(()=>courtyardGuide(route,courtyard,{...options,islandStart:true}));
  const short=courtyardGuide(route,courtyard,options);
  const [x,z]=courtyard.arrival_xz;
  const goal={x,z};
  assert.equal(short.startReturn(goal),false);
  const fork=route.route.findIndex(node=>Math.hypot(...node.xz.map((v,i)=>v-courtyard.route_xz[0][i]))<.01);
  for(const [x,z] of [...route.route.slice(0,fork).map(node=>node.xz),...courtyard.route_xz.slice(0,-1)])
    short({x,z},0);
  const panel={x:(doorway[0][0]+doorway[1][0])/2,z:(doorway[0][2]+doorway[1][2])/2};
  const bearing=short.bearing(panel);
  assert.match(short(panel,0,'Ouvrez la porte (E)'),/Ouvrez/);
  assert.match(short(panel,0,'Porte fermée'),/Porte fermée/);
  assert.equal(short.bearing(panel),bearing);
  assert.match(short(panel,0),/Franchissez/);
  assert.match(short(goal,0),/Franchissez/);
  assert.ok(!short.finished());
  short.admit();
  assert.match(short(panel,0),/Porte franchie/);
  assert.match(short(panel,Math.PI),/Porte franchie/);
  short.withdraw();
  assert.match(short(panel,Math.PI),/Franchissez/);
  assert.match(short(goal,0),/Franchissez/);
  assert.ok(!short.finished());
  short.admit();
  assert.match(short({x:x+.46,z},0),/Porte franchie/);
  assert.match(short({x:x+.44,z},0),/Arrivée dans la cour/);
  assert.ok(short.finished() && !short.returning());
  short.withdraw();
  assert.match(short(panel,0),/Arrivée dans la cour/);
  assert.equal(short.bearing(goal),undefined);
  assert.equal(short.startReturn(panel),false);
  assert.equal(short.startReturn(goal),true);
  assert.equal(short.startReturn(goal),false);
  assert.ok(short.returning() && !short.finished());
  const home=[...route.route.slice(0,fork).map(node=>node.xz),...courtyard.route_xz.slice(0,-1)]
    .reverse().map(([x,z])=>({x,z}));
  assert.match(short(panel,0,'Ouvrez la porte (E)'),/Retour vers le pont · Ouvrez/);
  assert.match(short(panel,0,'Porte fermée'),/Retour vers le pont · Porte fermée/);
  assert.match(short(home[0],0),/Franchissez/);
  assert.equal(short.bearing(goal),Math.atan2(x-home[0].x,z-home[0].z));
  short.withdraw();
  assert.match(short(home[0],0),/Retour vers le pont/);
  short.admit();
  assert.match(short(home[0],0),/Franchissez/);
  short.withdraw();
  assert.equal(short.bearing(goal),Math.atan2(x-home[0].x,z-home[0].z));
  for(const [i,p] of home.slice(0,-1).entries()) {
    assert.match(short(p,0),/Retour vers le pont/);
    const next=home[i+1];
    assert.equal(short.bearing(p),Math.atan2(p.x-next.x,p.z-next.z));
  }
  const end=home.at(-1);
  assert.match(short({...end,x:end.x+.46},0),/Retour vers le pont/);
  assert.match(short({...end,x:end.x+.44},0),/Arrivée sur le pont/);
  assert.equal(short.startReturn(goal),false);
  assert.equal(short.bearing(end),undefined);
}
if(island.length){
  assert.throws(()=>courtyardGuide(route,courtyard,{islandStart:true,requireAdmission:true}));
  assert.equal(guide.takePhoto,undefined);
  const pose=([x,z])=>({x,z});
  const trip=courtyardGuide(route,courtyard,{islandStart:true});
  const start=pose(island[islandPreviewStop]),bridge=pose(island[0]),shop=pose(path.at(-1));
  assert.equal(trip.takePhoto(bridge),undefined);
  assert.equal(trip.takePhoto(start),'Île aux Cygnes');
  assert.equal(trip.takePhoto(start),undefined);
  assert.equal(trip.takePhoto(shop),undefined);
  assert.equal(trip.takePhoto(bridge),undefined);
  for(let i=islandPreviewStop-1;i>=0;i--)trip(pose(island[i]),0);
  assert.match(trip(bridge,0),/Cadrez/);
  assert.equal(trip.takePhoto(start),undefined);
  assert.equal(trip.takePhoto(bridge),'Pont de Bir-Hakeim');
  assert.equal(trip.takePhoto(bridge),undefined);
  for(const xz of path.slice(1))trip(pose(xz),0);
  assert.match(trip(shop,0),/Cadrez/);
  assert.equal(trip.takePhoto(shop),'Vitrines de Passy');
  assert.equal(trip.takePhoto(shop),undefined);
  for(const xz of path.slice(0,-1).reverse())trip(pose(xz),0);
  assert(trip.finished());
  const cancel=courtyardGuide(route,courtyard,{islandStart:true});
  cancel.takePhoto(start);
  for(let i=islandPreviewStop-1;i>=0;i--)cancel(pose(island[i]),0);
  cancel.cancelPhotos();
  assert.match(cancel(bridge,0),/^Rive de Passy/);
  const preview=courtyardGuide(route,courtyard,{islandStart:true});
  for(let i=islandPreviewStop;i>=0;i--){
    const [x,z]=island[i];
    const pose={x,z};
    const label=preview(pose,0);
    const bearing=preview.bearing(pose);
    assert.equal(preview.bearing(pose),bearing);
    const [u,v]=i?island[i-1]:courtyard.passy_xz;
    assert(Math.abs(Math.atan2(x-u,z-v)-bearing)<1e-8);
    assert.match(preview(pose,bearing),/ · ↑ /);
    assert(preview(pose,bearing).endsWith(preview.direction(pose,bearing)));
    assert.match(label,i?/^Remontée vers le pont/:/^Rive de Passy/);
  }
}
const fork=route.route.findIndex(q=>Math.hypot(q.xz[0]-courtyard.route_xz[0][0],q.xz[1]-courtyard.route_xz[0][1])<.01);
const approach=[...route.route.slice(0,fork+1).map(q=>q.xz),...courtyard.route_xz.slice(1)];
for(const [x,z] of [...approach,...approach.slice(0,-1).reverse()])guide({x,z},0);
const walker=await createWalker(route,contact);
let p=walker.move(0,0),length=0,maxError=0,steps=0;
const supports=[],directions=new Set(),album=[];
let photos,departure;
const islandReturn=island.slice(0,-1).reverse();
let returning=false;
for(const stop of [...island.slice(1),...islandReturn,...path.slice(1),...path.slice(0,-1).reverse()]){
  const [x,z]=stop;
  const distance=()=>Math.hypot(x-p.x,z-p.z);
  const limit=Math.ceil(distance()*60)+120;
  for(let i=0;distance()>.025;i++){
    assert(i<limit,JSON.stringify({stuck:p,x,z,steps}));
    const prev=p,scale=1.4/60/distance();
    p=walker.move((x-p.x)*scale,(z-p.z)*scale);
    steps++;
    directions.add(guide(p,0).split(" · ")[0]);
    if(photos){
      photos(p,0);
      if(photos.photoReady(p))album.push([photos.takePhoto(p),length-departure]);
    }
    length+=Math.hypot(p.x-prev.x,p.z-prev.z);
    assert(p.support && Math.abs(p.clearance)<.09,JSON.stringify({p,steps}));
    if(supports.at(-1)!==p.support)supports.push(p.support);
    const col=Math.floor((p.x-grid.origin[0])/grid.cell),row=Math.floor((p.z-grid.origin[1])/grid.cell);
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const height=heights.readFloatLE(offset((row+dz)*grid.columns+col+dx));
      assert(Number.isFinite(height),JSON.stringify({p,steps,col,row,dx,dz}));
      if(!dx&&!dz)maxError=Math.max(maxError,Math.abs(height-p.y));
    }
  }
  if(stop===island.at(-1))returning=true;
  if(returning && !photos && stop===island[islandPreviewStop]){
    departure=length;
    photos=courtyardGuide(route,courtyard,{islandStart:true});
    album.push([photos.takePhoto(p),0]);
  }
}
if(island.length){
  assert.deepEqual(album.map(([name])=>name),['Île aux Cygnes','Pont de Bir-Hakeim','Vitrines de Passy']);
  assert(photos.finished());
  console.log({album});
}
assert.equal(guide.bearing(p),undefined);
assert.deepEqual([...directions],[...(island.length?['Allée des Cygnes','Remontée vers le pont']:[]),'Rive de Passy','Vitrines de Passy','Retour au pont','Retour à la borne','Circuit terminé']);
assert.deepEqual(supports,['collider/road',...(island.length?['collider/cygnes','collider/road']:[]),'collider/passy-avenue','collider/passy-frontage','collider/passy-avenue','collider/road']);
assert(island.length ? length>2040 && maxError<.09 : length>540 && maxError<.04);
const [x,z]=path.at(-1),[u,v]=path.at(-2);
const norm=Math.hypot(x-u,z-v),dx=(x-u)/norm,dz=(z-v)/norm;
function push(a,b){
  walker.reset({x:a,y:-.492,z:b});
  for(let i=0;i<100;i++){
    p=walker.move(dx*.023,dz*.023);
    assert(p.support && Math.abs(p.clearance)<.09);
  }
  return (p.x-a)*dx+(p.z-b)*dz;
}
const wall=push(x,z);
assert(wall>.6 && wall<.9,'wall travel '+wall);
// At 65 cm the base top and narrower post bottom share one centre.
const points=contact.shapes.find(s=>s.name==='collider/passy-kerbs').positions;
const corners=[];
for(let i=0;i<points.length;i+=3){
  if(Math.abs(points[i+1]-.15)<.001 && Math.hypot(points[i]-x,points[i+2]-z)<19)
    corners.push([points[i],points[i+2]]);
}
assert.equal(corners.length,8);
const centre=k=>corners.reduce((sum,q)=>sum+q[k],0)/corners.length;
const post=push(centre(0)-.66*dx,centre(1)-.66*dz);
assert(post>.08 && post<.36,'lamp travel '+post);
const slides=[-1,1].map(side=>{
  walker.reset({x,y:-.492,z});
  for(let i=0;i<100;i++){
    p=walker.move(.018*dx-side*.014*dz,.018*dz+side*.014*dx);
    assert(p.support && Math.abs(p.clearance)<.09);
  }
  return [(p.x-x)*dx+(p.z-z)*dz,side*((p.z-z)*dx-(p.x-x)*dz)];
});
// Keep the browser references in walk/street.rs current for the guarded fixture.
if(grid.street_barriers){
  assert.equal(grid.street_barriers.length,arch?37:33);
  for(const [i,[normal,along]] of slides.entries()){
    const [n,t]=[[.73639,1.39298],[.75232,1.40635]][i];
    assert(along>1.35 && Math.hypot(normal-n,along-t)<.001,
      'check the native slide comparison after a browser controller change');
  }
  assert(Math.abs(wall-.74184)<.001 && Math.abs(post-.19195)<.001,
    'check the native stop comparison after a browser controller change '+JSON.stringify({wall,post}));
}
console.log(JSON.stringify({steps,length,maxError,supports,wall,post,slides,bytes:heights.length}));

if(island.length){
  const pavedEdge=Boolean(files.walkAlbedo);
  const guide=courtyardGuide(route,courtyard,{islandStart:true,pavedEdge});
  assert.throws(()=>courtyardGuide(route,courtyard,{pavedEdge:true}));
  const [u,v]=route.bridge_direction_xz,[ox,oz]=route.bridge_end_xz;
  const offset=p=>(p.x-ox)*v-(p.z-oz)*u;
  const [x,z]=island[islandPreviewStop];
  walker.reset({x,y:-4.727,z});
  let pose=walker.move(0,0),yaw=Math.PI,ticks=0,metres=0,turn=0;
  assert.equal(guide.followPhoto()(pose,yaw,stepTime),undefined);
  assert.equal(guide.takePhoto(pose),'Île aux Cygnes');
  const stalled=guide.followPhoto();
  for(let i=0;i<185;i++)stalled(pose,yaw,stepTime);
  assert.equal(stalled(pose,yaw,stepTime),undefined);
  const stripes=new Set();
  let worstCrossing=0;
  let edgeSteps=0,minOffset=Infinity,maxOffset=-Infinity;
  for(const name of ['Pont de Bir-Hakeim','Vitrines de Passy']){
    const follow=guide.followPhoto();
    while(true){
      const step=follow(pose,yaw,stepTime);
      if(!step)break;
      assert(++ticks<18000);
      turn=Math.max(turn,Math.abs(step.heading-yaw));
      yaw=step.heading;
      const amount=step.forward*strideAmount(step,speed);
      const next=walker.move(-Math.sin(yaw)*amount,-Math.cos(yaw)*amount);
      assert(next.support && Math.abs(next.clearance)<.09);
      const along=(next.x-ox)*u+(next.z-oz)*v;
      if(pavedEdge && name==='Pont de Bir-Hakeim' && Math.abs(offset(next))<10 && next.support==='collider/road'){
        worstCrossing=Math.max(worstCrossing,Math.abs(along+123.13));
        const phase=offset(next)/.9;
        if(Math.abs(phase-Math.floor(phase)-.5)<.2)stripes.add(Math.floor(phase));
      }
      if(pavedEdge && next.support==='collider/road' && (name==='Pont de Bir-Hakeim'?along> -122:along> -252)){
        edgeSteps++;
        minOffset=Math.min(minOffset,offset(next));
        maxOffset=Math.max(maxOffset,offset(next));
        assert(offset(next)>10.4 && offset(next)<11.5,JSON.stringify({next,along,side:offset(next)}));
      }
      metres+=Math.hypot(next.x-pose.x,next.z-pose.z);
      pose=next;
    }
    assert.equal(follow(pose,yaw,stepTime),undefined);
    assert.equal(guide.takePhoto(pose),name,JSON.stringify({name,pose,metres}));
    console.log({name,seconds:ticks*stepTime,metres,turn:turn*180/Math.PI});
  }
  if(pavedEdge){
    console.log({edgeSteps,minOffset,maxOffset,worstCrossing,stripes:stripes.size});
    assert.equal(stripes.size,22);
    assert(worstCrossing+.30<1.8);
    assert(edgeSteps>9000);
    const edge=point=>point.map((c,i)=>c+(10.95-offset({x:point[0],z:point[1]}))*[v,-u][i]);
    let back=0;
    for(const [x,z] of [...route.passy_walk_xz.slice(0,-1).reverse(),edge(courtyard.passy_xz),edge(route.route[0].xz)]){
      while(Math.hypot(x-pose.x,z-pose.z)>.03){
        assert(++back<14000);
        const scale=speed*stepTime/Math.hypot(x-pose.x,z-pose.z);
        pose=walker.move((x-pose.x)*scale,(z-pose.z)*scale);
        assert(pose.support && Math.abs(pose.clearance)<.09);
        guide(pose,0);
      }
    }
    assert(guide.finished());
    console.log({returnSteps:back});
  }
  assert(turn<=Math.PI/90+1e-10);
  assert.equal(guide.followPhoto()(pose,yaw,stepTime),undefined);
}
