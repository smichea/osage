// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {createWalker,walkCapsule} from './walker.js';

const manifest=process.argv[2];
const digest=data=>createHash('sha256').update(data).digest('hex');
const bytes=readFileSync(manifest);
assert.equal(basename(manifest),digest(bytes)+'.json');
const {files}=JSON.parse(bytes);
function read(role){
  const entry=files[role];
  const data=readFileSync(join(dirname(dirname(manifest)),entry.path));
  assert.equal(digest(data),entry.sha256);
  return JSON.parse(data);
}
const route=read('route'),mesh=read('contact');
assert.equal(route.passy_kerbs,'tapered-v1');
// First running correction on the inset chain from node 4 to 35.
await check({x:-171.15309143066406,y:-.65,z:-13.32189655303955},
  Math.atan2(-36.21813637067,42.83357772898),'collider/passy-avenue');
// Forward run on the full chain, correction before step 5118.
await check({x:32.53511428833008,y:-.8400774,z:50.22815704345703},
  -2.565852102314777,'collider/road');

// Delayed reverse run, just before step 262 on the terminal visit.
await check({x:-136.55511474609375,y:-.6549815040826796,z:-124.1265640258789},
  Math.atan2(-149.54573224866493+123.32821916768664,-135.80072382929518+112.23486081580494),
  'collider/passy-avenue');

async function check(start,angle,support){
  const heading=Math.fround(angle);
  const u=-Math.sin(heading),v=-Math.cos(heading);
  const point=(d,t,y)=>[start.x+d*u-t*v,y,start.z+d*v+t*u];
  const wall={name:'test/wall',indices:[0,1,2,0,2,3],positions:[
    point(.33,-1,-1),point(.33,1,-1),point(.33,1,2),point(.33,-1,2)].flat()};
  for(const blocked of [false,true]){
    const walker=await createWalker(route,blocked?{...mesh,shapes:[...mesh.shapes,wall]}:mesh);
    walker.reset(start);
    const p=walker.move(u*4/60,v*4/60);
    const progress=(p.x-start.x)*u+(p.z-start.z)*v;
    assert.equal(p.support,support);
    if(blocked)assert.ok(progress<=.33-walkCapsule.radius+.0001);
    else assert.ok(Math.abs(progress-4/60)<.0001);
    console.log({support,blocked,progress});
  }
}

// The exact three-sweep replay depends on the terminal mesh layout.
if(process.argv.includes('--terminals')){
  await check({x:-62.51151,y:-1.14,z:-84.669395},.5678901672363281,'collider/road');
  await check({x:87.10983,y:-.16081093,z:108.061226},-.36808696389198303,'collider/quay');
  // A delayed correction on the level deck. The third sweep lost grounding
  // despite two witnesses on the same road plane.
  const crossing=await createWalker(route,mesh);
  // The axis lands within 0.1 micrometre of an avenue triangle edge.
  for(const [x,y,z,dx,dz,tx,tz] of [
    [-63.8267822265625,.2218431830406189,-141.18685913085938,.015466229993148853,-.017471124012022443,-63.811317443847656,-141.20433044433594],
    [-167.14480590820312,.22198234498500824,-18.062320709228516,-.015065862811931272,.01781752570298443,-167.1598663330078,-18.044506072998047]
  ]){
    crossing.reset({x,y:y-walkCapsule.foot,z});
    const p=crossing.move(dx,dz);
    assert.equal(p.x,tx);
    assert.equal(p.z,tz);
    assert.equal(p.support,'collider/passy-avenue');
    assert.ok(p.grounded && Math.abs(p.y+.65-p.clearance)<1e-6);
  }
  // The capsule straddles a real slot. Neither triangle covers the axis.
  const slot={name:'collider/passy-avenue',positions:[],indices:[]};
  for(const [a,b] of [[998,999.99],[1000.01,1002]]){
    const i=slot.positions.length/3;
    slot.positions.push(a,0,-1,a,0,1,b,0,1,b,0,-1);
    slot.indices.push(i,i+1,i+2,i,i+2,i+3);
  }
  const gap=await createWalker(route,{...mesh,shapes:[...mesh.shapes,slot]});
  gap.reset({x:1000,y:.002,z:0});
  const over=gap.move(0,.01);
  assert.ok(over.grounded && Math.abs(over.x-1000)<.01);
  assert.equal(over.support,null);
  assert.equal(over.clearance,null);
  // Delayed tour input 8096 previously dropped 12.725 mm despite contact.
  const drop={x:-35.43480682373047,y:-1.14,z:-53.989654541015625};
  crossing.reset(drop);
  const held=crossing.move(.037205774400931244,.05531884665890508);
  assert.ok(held.grounded && Math.abs(held.clearance-walkCapsule.skin)<.0001);
  await check(drop,Math.atan2(-.037205774400931244,-.05531884665890508),'collider/road');
  crossing.reset({x:-63.013523,y:-1.14,z:-85.456276});
  const direction=.5678901672363281;
  for(const [x,z] of [[-63.04938,-85.51248],[-63.08524,-85.56869]]){
    const step=crossing.move(-Math.sin(direction)/15,-Math.cos(direction)/15);
    assert.ok(step.grounded && step.support==='collider/road' && step.clearance>=0);
    assert.ok(Math.hypot(step.x-x,step.z-z)<.0001);
  }
  await check({x:-63.013523,y:-1.14,z:-85.456276},direction,'collider/road');
  // Both filtered chains share this partial stride at step 4575.
  const approach={x:9.85074,y:-1.14,z:1.6901144};
  const strideX=.03666640092197272,strideZ=.05567781863429638;
  crossing.reset(approach);
  let before;
  for(let i=0;i<3;i++)before=crossing.move(strideX,strideZ);
  const end=crossing.move(strideX,strideZ);
  assert.ok(Math.hypot(end.x-9.997408,end.z-1.9128255)<.0001);
  assert.ok(end.grounded && end.support==='collider/road');
  await check(before,Math.atan2(-strideX,-strideZ),'collider/road');
  const deck={x:-35.054886,y:-1.1400001,z:-53.42357};
  const dx=.037171198662883806,dz=.05534208556251625;
  const step=Math.hypot(dx,dz),u=dx/step,v=dz/step;
  const point=(d,t,h)=>[deck.x+d*u-t*v,deck.y+h,deck.z+d*v+t*u];
  const front=2*step+walkCapsule.radius+.02;
  const roof=2*walkCapsule.foot+.004;
  const wall=[point(front,-1,-1),point(front,1,-1),point(front,1,2),point(front,-1,2)];
  const ceiling=[point(-1,-1,roof),point(1,-1,roof),point(1,1,roof),point(-1,1,roof)];
  for(const shape of [null,wall,ceiling]){
    const obstacle=shape && {name:'test/obstruction',indices:[0,1,2,0,2,3],positions:shape.flat()};
    const walker=await createWalker(route,obstacle?{...mesh,shapes:[...mesh.shapes,obstacle]}:mesh);
    walker.reset(deck);
    let p;
    for(let i=0;i<3;i++)p=walker.move(dx,dz);
    const progress=(p.x-deck.x)*u+(p.z-deck.z)*v;
    console.log({progress,lift:p.y-deck.y,grounded:p.grounded});
    if(shape===wall)assert.ok(progress<=front-walkCapsule.radius+.0001);
    else if(shape===ceiling)assert.ok(p.y-deck.y<=.0041);
    else{
      assert.ok(p.grounded);
      assert.ok(Math.abs(progress-3*step)<.0001);
      assert.ok(Math.abs(p.clearance-walkCapsule.skin)<.0001);
    }
  }
}

if(process.argv.includes('--island')){
  // D-666 reverse commands after the bridge and avenue resets.
  const deck={x:10.151847839355469,y:-1.14,z:2.1486620903015137};
  const avenue={x:-154.63323974609375,y:-.65,z:-32.85920715332031};
  await check(deck,Math.atan2(.036666581678089075,.055677699597670764),'collider/road');
  await check(avenue,Math.atan2(.04303894029615293,-.05090916743895561),'collider/passy-avenue');
  const crossing=await createWalker(route,mesh);
  crossing.reset(deck);
  const first=crossing.move(-.036666581678089075,-.055677699597670764);
  assert.ok(Math.abs(first.clearance-walkCapsule.skin)<.0001);
  const second=crossing.move(-.036665775242413004,-.05567823066798457);
  assert.ok(Math.hypot(second.x-10.078515,second.z-2.0373063)<.001);
  // D-668 delayed run, the bridge lip and a zero-progress ramp sweep.
  for(const [x,y,z,dx,dz] of [
    [-2.304201602935791,-.26500949263572693,19.061786651611328,-.045476274814492436,.04874696957931968],
    [-7.188055515289307,-2.0021424293518066,24.600177764892578,-.04403028629208728,.05005715726990597],
  ]){
    const origin={x,y:y-walkCapsule.foot,z};
    const length=Math.hypot(dx,dz),u=dx/length,v=dz/length;
    const corner=(t,h)=>[x+.33*u-t*v,origin.y+h,z+.33*v+t*u];
    const barrier={name:'test/crest-wall',indices:[0,1,2,0,2,3],positions:[
      corner(-1,-1),corner(1,-1),corner(1,2),corner(-1,2)].flat()};
    for(const blocked of [false,true]){
      const walker=await createWalker(route,blocked?{...mesh,shapes:[...mesh.shapes,barrier]}:mesh);
      walker.reset(origin);
      const p=walker.move(dx,dz);
      if(blocked)assert.ok((p.x-x)*u+(p.z-z)*v<=.33-walkCapsule.radius+.0001);
      else{
        assert.ok(p.grounded && p.support==='collider/cygnes');
        assert.ok(Math.hypot(p.x-x-dx,p.z-z-dz)<.0001 && p.y<=origin.y+.0001);
      }
    }
  }
  // The fixed-heading request reaches the exact rounded float32 descent.
  const fixed=await createWalker(route,mesh);
  const from={x:-2.393993854522705,y:-.27467894554138184-walkCapsule.foot,z:19.15854835510254};
  fixed.reset(from);
  const down=fixed.move(-.045476225796791156,.04874789566456906);
  assert.ok(down.grounded && down.support==='collider/cygnes');
  assert.ok(Math.abs(from.y-down.y-.019915059)<1e-6);
  // The last full running stride before the fractional stop on the Cygnes ramp.
  const start={x:-2.3867151737213135,y:-.27455732226371765-walkCapsule.foot,z:19.15070152282715};
  const dx=-.04547648148905399,dz=.04874765713160145;
  const length=Math.hypot(dx,dz),u=dx/length,v=dz/length;
  const point=(t,y)=>[start.x+.33*u-t*v,start.y+y,start.z+.33*v+t*u];
  const wall={name:'test/ramp-wall',indices:[0,1,2,0,2,3],positions:[
    point(-1,-1),point(1,-1),point(1,2),point(-1,2)].flat()};
  for(const blocked of [false,true]){
    const walker=await createWalker(route,blocked?{...mesh,shapes:[...mesh.shapes,wall]}:mesh);
    walker.reset(start);
    const p=walker.move(dx,dz);
    const progress=(p.x-start.x)*u+(p.z-start.z)*v;
    assert.equal(p.support,'collider/cygnes');
    if(blocked)assert.ok(progress<=.33-walkCapsule.radius+.0001);
    else{
      assert.ok(p.grounded && p.y-start.y<-.015 && p.y-start.y>-.020);
      assert.ok(progress>=.95*length && progress<=length+.0001);
    }
    console.log({blocked,progress,descent:start.y-p.y});
  }
}
