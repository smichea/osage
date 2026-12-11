// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {observeDistrictDraws} from './district-draw-census.mjs';
const [debug,site,gateway,digest,expected,output,selectedPath]=process.argv.slice(2);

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

async function compare(digest,cell,entry,selected){
  const batchMode=Boolean(cell);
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
  const summary={cell,moduleFetched,authoredBuildings,originalIds:[...originals.keys()],batches:batches.map(b=>b.userData.buildingSourceIds),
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
  if(entry){entrance.position.fromArray(entry.eye);entrance.quaternion.fromArray(entry.orientation);}
  const ray=new THREE.Raycaster(eye,wall.mid.clone().sub(eye).normalize(),0,street.far);
  const hit=ray.intersectObjects([...originals.values()],false)[0];
  if(!hit || hit.distance>wall.distance+.01)throw Error('street centre ray did not meet a building');
  summary.streetHit={id:hit.object.userData.sourceId,distance:hit.distance,point:hit.point.toArray()};
  if(!memberIds.includes(summary.streetHit.id))throw Error('street occluder is not a batched building');
  const rear=camera.clone();
  const rearStep=2954,rearMetres=rearStep*speed*stepTime, rearFeet=routeFeet[rearStep-1];
  const station=route.route.findIndex(s=>s.distance_m>=rearMetres);
  const a=route.route[station-1].xz,b=route.route[station].xz;
  rear.position.set(rearFeet[0],rearFeet[1]+1.65,rearFeet[2]);
  rear.rotation.set(.03,Math.atan2(a[0]-b[0],a[1]-b[1])+Math.PI,0,'YXZ');
  summary.rear={step:rearStep,metres:rearMetres,station};
  const layouts=new Map([[cell,batches]]);
  function set(size){
    for(const m of originals.values())m.visible=true;
    for(const [metres,nodes] of layouts){
      for(const mesh of nodes){
        mesh.visible=metres===size;
        if(mesh.visible)for(const id of mesh.userData.buildingSourceIds)originals.get(id).visible=false;
      }
    }
  }
  // In the admitted 48 m scene, construct the reference 64 m draws as well.
  // All variants then share the exact same live actor roots, light and camera.
  const cleanup=new AbortController();
  if(cell===48){
    const {batchBuildings}=await import('/route/building-batches.js');
    set(0);
    batchBuildings({scene},cleanup.signal,64);
    const reference=[];
    scene.traverseVisible(n=>{if(n.userData.buildingSourceIds)reference.push(n);});
    layouts.set(64,reference);
    summary.alternate64=reference.map(n=>n.userData.buildingSourceIds);
  }
  function draw(cam,size){
    set(size);state.submissions=[];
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
  function difference(before,after){
    let changed=0,maxDelta=0;
    for(let i=0;i<before.length;i+=4){
      let d=0;
      for(let j=i;j<i+4;j++)d=Math.max(d,Math.abs(before[j]-after[j]));
      if(d)changed++;
      maxDelta=Math.max(maxDelta,d);
    }
    return {changed,maxDelta};
  }
  // Synchronous draws within each comparison prohibit simulation or animation advances.
  function preregisteredViews(){
    const scheduled=Object.entries(selected);
    return scheduled.map(([name,pose])=>{
      const sampled=routeFeet[pose.step-1];
      const cam=camera.clone();
      cam.position.set(sampled[0],sampled[1]+1.65,sampled[2]);
      if(cam.position.distanceTo(new THREE.Vector3(...pose.eye))>1e-6)throw Error('preregistered eye was not on the replayed walk');
      cam.rotation.set(pose.pitch,pose.yaw,0,'YXZ');
      return [name,cam];
    });
  }
  summary.views={};
  try{
    for(const [name,cam] of selected?preregisteredViews(): [['entrance',entrance],['occluded-street',street],['rear-2954',rear]]){
      const before=draw(cam,0),after=draw(cam,cell);
      const view={w,h,eye:cam.position.toArray(),orientation:cam.quaternion.toArray(),fov:cam.fov,
        ...difference(before.rgba,after.rgba),before:before.totals,after:after.totals,beforePng:before.png,afterPng:after.png};
      if(cell===48){
        const alternate=draw(cam,64);
        view.alternate64={...difference(before.rgba,alternate.rgba),...alternate.totals};
        view.alternate64Png=alternate.png;
      }
      summary.views[name]=view;
    }
  }finally{
    cleanup.abort();
    if(cell===48)layouts.delete(64);
    set(cell);
    r.render(scene,camera);
  }
  return summary;
}

async function capture(cell,entry=null,selected=null){
  const tab=await openTab(debug);
  try{
    await tab.call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
    const url=new URL('/route.html',site);url.search=new URLSearchParams({world:gateway,transport:'websocket'});
    if(cell)url.searchParams.set('building-batches',cell===64?'spatial':String(cell));
    await tab.call('Page.navigate',{url:url.href});await tab.waitFor("document.querySelector('#join-visit')?.hidden===false");
    await tab.evaluate('('+watch.toString()+')('+observeDistrictDraws.toString()+')');
    const point=await tab.evaluate("(()=>{const r=document.querySelector('#join-visit button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
    for(const type of ['mousePressed','mouseReleased'])await tab.call('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...point});
    await tab.waitFor("document.querySelector('#status').textContent.includes('quartier chargés')");
    await tab.evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
    await tab.waitFor(`buildingProbe.r.domElement.width===1280 && buildingProbe.r.domElement.height===720 && buildingProbe.scene.children.filter(n=>n.name.startsWith('district-passer/')&&n.getObjectByProperty('isSkinnedMesh',true)).length===${Number(expected)}`);
    return await tab.evaluate('('+compare.toString()+')('+JSON.stringify(digest)+','+cell+','+JSON.stringify(entry)+','+JSON.stringify(selected)+')');
  }finally{await tab.close();}
}
async function saveImages(visit,name,view){
  for(const stage of visit.cell===48?['before','after','alternate64']:['before','after']){
    const key=stage+'Png',png=Buffer.from(view[key].split(',')[1],'base64');delete view[key];
    assert.equal(png.readUInt32BE(16),1280);assert.equal(png.readUInt32BE(20),720);
    const prefix=visit.cell===48?'48m-':'';
    await writeFile(join(output,prefix+name+'-'+stage+'.png'),png);
    assert.deepEqual(new Set(view.before.actors),new Set(view[stage].actors));
  }
}

if(selectedPath){
  const bytes=await readFile(selectedPath),selection=JSON.parse(bytes);
  assert.equal(selection.manifest,digest);
  assert.deepEqual(new Set(Object.keys(selection.selections)),new Set(['empty48','costly48']));
  const visit=await capture(48,null,selection.selections);
  assert.match(visit.device,/SwiftShader/i);
  assert.equal(visit.walk.sha256,selection.walkHash);
  for(const [name,view] of Object.entries(visit.views)){
    await saveImages(visit,name,view);
    assert.deepEqual([view.before,view.after,view.alternate64].map(x=>[x.buildingCalls,x.buildingTriangles]),
                     selection.selections[name].counts);
    assert.equal(view.changed,0);
    assert.equal(view.alternate64.changed,0);
  }
  const receipt={digest,selectionSha256:createHash('sha256').update(bytes).digest('hex'),selection,visit};
  await writeFile(join(output,'selected-webgl.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify({selectionSha256:receipt.selectionSha256,views:visit.views},null,2));
}else{await checkThreeAdmissions();}

async function checkThreeAdmissions(){
  const reference=await capture(0),candidate=await capture(64);
  const {eye,orientation}=candidate.views.entrance;
  const comparison48=await capture(48,{eye,orientation});
  assert.deepEqual(comparison48.alternate64,candidate.batches);
  assert.equal(candidate.batches.length,8);
  assert.equal(comparison48.batches.length,10);
  assert.equal(new Set(reference.authoredBuildings.map(b=>b[1])).size,reference.authoredBuildings.length);
  for(const visit of [candidate,comparison48]){
    assert.equal(visit.walk.sha256,reference.walk.sha256);
    assert.deepEqual(visit.originalIds,reference.originalIds);
    assert.deepEqual(visit.authoredBuildings,reference.authoredBuildings);
    assert.match(visit.device,/SwiftShader/i);
    for(const [name,view] of Object.entries(visit.views)){
      await saveImages(visit,name,view);
      if(visit.cell===48){
        const actual64=candidate.views[name];
        assert.deepEqual(view.eye,actual64.eye);
        assert.deepEqual(view.orientation,actual64.orientation);
        assert.deepEqual([...view.alternate64.submitted].sort(),[...actual64.after.submitted].sort());
        assert.equal(view.alternate64.buildingTriangles,actual64.after.buildingTriangles);
      }
    }
  }
  await writeFile(join(output,'building-batches.json'),JSON.stringify({digest,reference,candidate,comparison48},null,2)+'\n');
  for(const visit of [candidate,comparison48]){
    assert.equal(visit.views.entrance.before.actors.length,Number(expected));
    for(const view of Object.values(visit.views)){
      assert.equal(view.changed,0,'paired pixels changed at '+view.eye);
      if(view.alternate64)assert.equal(view.alternate64.changed,0,'64 m reference changed at '+view.eye);
      assert(view.before.buildingCalls>view.after.buildingCalls,'no reduction in building calls at '+view.eye);
    }
  }
  const rear= comparison48.views['rear-2954'];
  assert.deepEqual([rear.before,rear.after,rear.alternate64].map(v=>[v.buildingCalls,v.buildingTriangles]),
                  [[9,708],[6,1240],[5,1180]]);
  console.log(JSON.stringify({digest,walk:reference.walk.sha256,views:comparison48.views},null,2));
}
