// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {observeDistrictDraws} from './district-draw-census.mjs';
const [debug,site,gateway,digest,expected,output]=process.argv.slice(2);

function watch(observe){
  performance.setResourceTimingBufferSize(2048);
  const state=window.buildingProbe={};
  window.__THREE_DEVTOOLS__=new EventTarget();
  __THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    observe(r,state);
    const previous=r.render;
    r.render=function(scene,camera){
      Object.assign(state,{r,scene,camera});
      return previous.call(this,scene,camera);
    };
  });
}

async function compare(digest,batchMode){
  const THREE=await import('three');
  const {createWalker,pointOnRoute,speed,stepTime}=await import('/route/walker.js');
  const state=window.buildingProbe,{scene,r,camera}=state;
  if(window.routeAudit)throw Error('ordinary page required');
  const moduleFetched=performance.getEntriesByType('resource').some(entry=>new URL(entry.name).pathname==='/route/building-batches.js');
  if(moduleFetched!==batchMode)throw Error('unexpected batch module loading');
  const manifest=await (await fetch('/manifests/'+digest+'.json')).json();
  async function role(name){
    const part=manifest.files[name], bytes=await (await fetch('/'+part.path)).arrayBuffer();
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('');
    if(hash!==part.sha256)throw Error(name+' digest mismatch');
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  const route=await role('route'), contact=await role('contact');
  // Use precisely the renderer baseline camera and the bootstrapped SDK scene.
  const originals=new Map(),batches=[],authoredBuildings=[];
  scene.traverse(n=>{
    if(n.userData.layer==='batiment')authoredBuildings.push([n.name,n.userData.sourceId,n.type]);
    if(n.isMesh && n.userData.layer==='batiment' && n.name==='collider'+n.userData.sourceId)originals.set(n.userData.sourceId,n);
    if(n.userData.buildingSourceIds)batches.push(n);
  });
  const summary={moduleFetched,authoredBuildings,originalIds:[...originals.keys()],batches:batches.map(b=>b.userData.buildingSourceIds),
    route:manifest.files.route.sha256,contacts:manifest.files.contact.sha256,visual:manifest.files.visual.sha256};
  if(!batchMode){if(batches.length)throw Error('default enabled batching');}
  else if(!batches.length)throw Error('no building clusters');
  const memberIds=batches.flatMap(b=>b.userData.buildingSourceIds);
  if(new Set(memberIds).size!==memberIds.length || memberIds.some(id=>!originals.has(id)))throw Error('unbound or repeated building ID');
  const end=route.route.at(-1),eye=new THREE.Vector3(end.xz[0],end.y+1.65,end.xz[1]);
  // Intersect the eye-height plane with mapped wall triangles. Pick the closest
  // slice midpoint in the actor's contact data, avoiding a view aimed at an edge.
  let wall;
  for(const s of contact.shapes){
    const id=s.name.split('/')[1];if(!originals.has(id))continue;
    for(let i=0;i<s.indices.length;i+=3){
      const v=s.indices.slice(i,i+3).map(k=>new THREE.Vector3().fromArray(s.positions,3*k)), points=[];
      for(let j=0;j<3;j++){
        const a=v[j],b=v[(j+1)%3];
        if((a.y<eye.y)!==(b.y<eye.y))points.push(a.clone().lerp(b,(eye.y-a.y)/(b.y-a.y)));
      }
      if(points.length!==2 || points[0].distanceTo(points[1])<1)continue;
      const mid=points[0].add(points[1]).multiplyScalar(.5);
      const normal=v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
      if(Math.abs(normal.y)>.1 || normal.dot(eye.clone().sub(mid))<=0)continue;
      const distance=eye.distanceTo(mid);
      if(!wall || distance<wall.distance)wall={mid,normal,distance,id};
    }
  }
  if(!wall)throw Error('no mapped facing building wall');
  // Run the normal controller along the full nine-segment route. Separately
  // push its capsule against this visible wall for 14 fixed inputs. Ground
  // support and the ability of a wall to block a horizontal sweep are distinct.
  const walker=await createWalker(route,contact);
  let feet=walker.move(0,0),progress=0;
  const routeFeet=[],wallFeet=[];
  while(progress<end.distance_m-1e-8){
    progress=Math.min(end.distance_m,progress+speed*stepTime);
    const next=pointOnRoute(route,progress),dx=next[0]-feet.x,dz=next[1]-feet.z;
    const scale=Math.min(1,(speed+.15)*stepTime/Math.max(1e-8,Math.hypot(dx,dz)));
    feet=walker.move(dx*scale,dz*scale);
    routeFeet.push([feet.x,feet.y,feet.z,feet.support,feet.grounded]);
  }
  if(routeFeet.some(f=>!f[4]) || Math.hypot(feet.x-end.xz[0],feet.z-end.xz[1])>.025)
    throw Error('walk did not reach the mapped quay on uninterrupted support');
  const start=wall.mid.clone().addScaledVector(wall.normal,.42);start.y=end.y;
  walker.reset(start);
  for(let i=0;i<14;i++){
    feet=walker.move(-wall.normal.x*.025,-wall.normal.z*.025);
    wallFeet.push([feet.x,feet.y,feet.z,feet.support,feet.grounded]);
  }
  const distance=wall.normal.dot(new THREE.Vector3(feet.x,wall.mid.y,feet.z).sub(wall.mid));
  if(distance<.28 || distance>.34)throw Error('mapped wall failed to stop walking capsule: '+distance);
  const supports=[...new Set(routeFeet.map(f=>f[3]))];
  if(!supports.includes('collider/road') || !supports.includes('collider/quay'))throw Error('missing grounded route support');
  const bytes=new TextEncoder().encode(JSON.stringify({routeFeet,wallFeet}));
  summary.walk={routeSteps:routeFeet.length,grounded:routeFeet.filter(f=>f[4]).length,supports,final:routeFeet.at(-1),
    wall:wall.id,wallMid:wall.mid.toArray(),wallNormal:wall.normal.toArray(),start:start.toArray(),wallSteps:wallFeet,
    finalDistance:distance,sha256:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),x=>x.toString(16).padStart(2,'0')).join('')};
  if(!batchMode)return summary;

  const gl=r.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const dev=gl.getExtension('WEBGL_debug_renderer_info');
  summary.device=dev?gl.getParameter(dev.UNMASKED_RENDERER_WEBGL):null;
  const entrance=camera.clone(),street=camera.clone();street.position.copy(eye);street.lookAt(wall.mid);
  const ray=new THREE.Raycaster(eye,wall.mid.clone().sub(eye).normalize(),0,street.far);
  const hit=ray.intersectObjects([...originals.values()],false)[0];
  if(!hit || hit.distance>wall.distance+.01)throw Error('street centre ray did not meet a building');
  summary.streetHit={id:hit.object.userData.sourceId,distance:hit.distance,point:hit.point.toArray()};
  if(!memberIds.includes(summary.streetHit.id))throw Error('street occluder is not a batched building');
  function set(active){
    for(const batch of batches){
      batch.visible=active;
      for(const id of batch.userData.buildingSourceIds)originals.get(id).visible=!active;
    }
  }
  function draw(cam,active){
    set(active);state.submissions=[];
    r.render(scene,cam);
    const rgba=new Uint8Array(w*h*4);gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    const totals={allCalls:r.info.render.calls,allTriangles:r.info.render.triangles,
      buildingCalls:0,buildingTriangles:0,submitted:[],actors:[]};
    let calls=0,tris=0;
    for(const [key,n,t] of state.submissions){
      const s=state.sources[key];calls+=n;tris+=t;
      if(s.actor&&!totals.actors.includes(s.actor))totals.actors.push(s.actor);
      if(s.mesh.startsWith('building-batch/')||s.mesh.startsWith('colliderBATIMENT')){
        totals.buildingCalls+=n;totals.buildingTriangles+=t;totals.submitted.push(s.mesh);
      }
    }
    state.submissions=null;
    if(calls!==totals.allCalls||tris!==totals.allTriangles)throw Error('uncounted WebGL submission');
    return {rgba,totals,png:r.domElement.toDataURL('image/png')};
  }
  // All four draws are synchronous: SDK, animation and camera cannot advance.
  summary.views={};
  try{
    for(const [name,cam] of [['entrance',entrance],['occluded-street',street]]){
      const before=draw(cam,false),after=draw(cam,true);
      let changed=0,maxDelta=0;
      for(let i=0;i<before.rgba.length;i+=4){
        let d=0;for(let j=i;j<i+4;j++)d=Math.max(d,Math.abs(before.rgba[j]-after.rgba[j]));
        if(d)changed++;maxDelta=Math.max(maxDelta,d);
      }
      summary.views[name]={w,h,eye:cam.position.toArray(),orientation:cam.quaternion.toArray(),fov:cam.fov,changed,maxDelta,
        before:before.totals,after:after.totals,beforePng:before.png,afterPng:after.png};
    }
  }finally{set(true);r.render(scene,camera);}
  return summary;
}

async function capture(batchMode){
  const tab=await openTab(debug);
  try{
    await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    const url=new URL('/route.html',site);url.search=new URLSearchParams({world:gateway,transport:'websocket'});
    if(batchMode)url.searchParams.set('building-batches','spatial');
    await tab.call('Page.navigate',{url:url.href});await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
    await tab.evaluate('('+watch.toString()+')('+observeDistrictDraws.toString()+')');
    const point=await tab.evaluate("(()=>{const r=document.querySelector('#join-visit button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    for(const type of ['mousePressed','mouseReleased'])await tab.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
    await tab.waitFor("document.querySelector('#status').textContent.includes('quartier chargés')");
    await tab.evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
    await tab.waitFor(`buildingProbe.r.domElement.width===1280 && buildingProbe.r.domElement.height===720 && buildingProbe.scene.children.filter(n=>n.name.startsWith('district-passer/')&&n.getObjectByProperty('isSkinnedMesh',true)).length===${Number(expected)}`);
    return await tab.evaluate('('+compare.toString()+')('+JSON.stringify(digest)+','+batchMode+')');
  }finally{await tab.close();}
}
const reference=await capture(false), candidate=await capture(true);
assert.equal(candidate.walk.sha256,reference.walk.sha256);
assert.deepEqual(candidate.originalIds,reference.originalIds);
assert.deepEqual(candidate.authoredBuildings,reference.authoredBuildings);
assert.equal(new Set(candidate.authoredBuildings.map(b=>b[1])).size,reference.authoredBuildings.length);
assert.match(candidate.device,/SwiftShader/i);
for(const [name,view] of Object.entries(candidate.views)){
  for(const stage of ['before','after']){
    const key=stage+'Png',png=Buffer.from(view[key].split(',')[1],'base64');
    assert.equal(png.readUInt32BE(16),1280);assert.equal(png.readUInt32BE(20),720);
    await writeFile(join(output,name+'-'+stage+'.png'),png);delete view[key];
  }
  assert.deepEqual(new Set(view.before.actors),new Set(view.after.actors));
}
await writeFile(join(output,'building-batches.json'),JSON.stringify({digest,reference,candidate},null,2)+'\n');
assert.equal(candidate.views.entrance.before.actors.length,Number(expected));
for(const view of Object.values(candidate.views)){
  assert.equal(view.changed,0,'paired pixels changed at '+view.eye);
  assert(view.before.buildingCalls>view.after.buildingCalls,'no reduction in building calls at '+view.eye);
}
console.log(JSON.stringify({digest,geometryGroups:candidate.batches.length,walk:candidate.walk.sha256,views:candidate.views},null,2));
