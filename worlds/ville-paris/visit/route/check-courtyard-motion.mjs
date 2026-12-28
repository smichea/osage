// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {openTab} from './browser-tab.mjs';

async function trial(manifestHash) {
  const {createWalker, stepTime} = await import('/route/walker.js');
  async function verifiedJSON(path, hash) {
    const response = await fetch(path);
    if (!response.ok) throw Error('Missing '+path);
    const bytes = await response.arrayBuffer();
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
                              x=>x.toString(16).padStart(2,'0')).join('');
    if (digest !== hash) throw Error('Digest mismatch: '+path);
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const manifest = await verifiedJSON('/manifests/'+manifestHash+'.json',manifestHash);
  const role = name => verifiedJSON('/'+manifest.files[name].path,manifest.files[name].sha256);
  const [route, contact, court] = await Promise.all(['route','contact','courtyard'].map(role));
  const start = court.route_xz[0];
  const join = route.route.findIndex(node=>node.xz.every((n,i)=>Math.abs(n-start[i])<1e-6));
  if (join < 1) throw Error('Courtyard has no published route junction');
  const approach = route.route.slice(1,join+1).map(node=>node.xz);
  const points = [...approach,...court.route_xz.slice(1),...court.route_xz.slice(0,-1).reverse()];
  const floor = 'collider/'+court.support_id;
  const passage = 'collider/courtyard-passage';
  function sealEntrance(shape) {
    const vertices = [];
    for (let i=0;i<shape.positions.length;i+=3) vertices.push(shape.positions.slice(i,i+3));
    const floorY = Math.min(...vertices.map(p=>p[1]));
    const low = [...new Map(vertices.filter(p=>p[1]===floorY).map(p=>[p.join(','),p])).values()];
    const start = court.route_xz.at(-2);
    low.sort((a,b)=>Math.hypot(a[0]-start[0],a[2]-start[1])-Math.hypot(b[0]-start[0],b[2]-start[1]));
    const [a,b] = low;
    const upper = p=>vertices.find(v=>v[0]===p[0] && v[2]===p[2] && v[1]>floorY);
    if (low.length<4 || !upper(a) || !upper(b)) throw Error('Cannot identify the entrance jambs');
    const offset = vertices.length;
    return {...shape,positions:[...shape.positions,...a,...b,...upper(b),...upper(a)],
            indices:[...shape.indices,...[0,1,2,0,2,3].map(i=>offset+i)]};
  }
  async function walk({omit,seal}={}) {
    const shapes = contact.shapes.filter(s=>s.name!==omit).map(s=>s.name===passage && seal ? sealEntrance(s) : s);
    const walker = await createWalker(route,{...contact,shapes});
    let step = 0, totalTravel = 0;
    const goals = [], counts = {}, events = [];
    let state = walker.move(0,0), lastSupport = state.support;
    for (const [index,goal] of points.entries()) {
      const distances = [];
      let offGround = 0;
      while (Math.hypot(goal[0]-state.x,goal[1]-state.z)>.018) {
        const dx = goal[0]-state.x, dz = goal[1]-state.z;
        const distance = Math.hypot(dx,dz);
        const scale = Math.min(1,1.4*stepTime/distance);
        const next = walker.move(dx*scale,dz*scale);
        totalTravel += Math.hypot(next.x-state.x,next.z-state.z);
        state = next;
        step++;
        if (state.support !== lastSupport) {
          events.push({step,index,from:lastSupport,to:state.support,x:state.x,z:state.z});
          lastSupport = state.support;
        }
        counts[state.support??'none'] = (counts[state.support??'none']??0)+1;
        if (!state.grounded) offGround++;
        distances.push(distance);
        let failure;
        if (!state.support) failure = 'support lost';
        if (distances.length>180 && distances.at(-181)-distance<.01) failure = 'goal blocked';
        if (step>30000) failure = 'step budget';
        if (failure) return {failure,step,goal,state,goals,totalTravel,counts,events};
      }
      goals.push({index,goal,step,state,offGround});
    }
    return {version:walker.version,step,goals,totalTravel,counts,events};
  }
  const positive = await walk();
  return {manifestHash,scene:route.scene_sha256,colliders:contact.shapes.length,
          recipe:court,approachPoints:approach.length,positive,withoutFloor:await walk({omit:floor}),
          closedEntrance:!positive.failure ? await walk({seal:true}) : undefined,
          withoutPassage:positive.failure ? await walk({omit:passage}) : undefined};
}

const [debug,site,manifest,out] = process.argv.slice(2);
const tab = await openTab(debug);
try {
  await tab.call('Page.navigate',{url:site+'/route.html?manifest='+manifest});
  await tab.waitFor("document.querySelector('script[type=importmap]') && location.pathname==='/route.html'");
  const result = await tab.evaluate('('+trial.toString()+')('+JSON.stringify(manifest)+')');
  await writeFile(out,JSON.stringify(result,null,2)+'\n');
  const positive = result.positive, court = result.recipe;
  assert(!positive.failure,JSON.stringify({failure:positive.failure,step:positive.step,goal:positive.goal,state:positive.state}));
  const inside = positive.goals[result.approachPoints+court.route_xz.length-2];
  assert.deepEqual(inside.goal,court.arrival_xz);
  assert.equal(inside.state.support,'collider/'+court.support_id);
  assert.deepEqual(positive.goals.at(-1).goal,court.route_xz[0]);
  assert(positive.goals.every(g=>g.offGround===0),'Capsule temporarily lacked grounded contacts');
  assert.equal(result.withoutFloor.failure,'support lost');
  assert(result.withoutFloor.goals.length>=result.approachPoints);
  assert(result.withoutFloor.goals.length<inside.index);
  assert.equal(result.closedEntrance.failure,'goal blocked');
  assert.deepEqual(result.closedEntrance.goal,court.arrival_xz);
  assert.equal(result.closedEntrance.state.support,'collider/'+court.support_id);
  console.log(JSON.stringify({steps:positive.step,travel:positive.totalTravel,arrival:inside.state,
                              returned:positive.goals.at(-1).state,withoutFloor:result.withoutFloor.step}));
} finally { await tab.close(); }
