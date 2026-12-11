// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';

const [debug,site,gateway,digest,expected,output]=process.argv.slice(2);
const tab=await openTab(debug);
const {evaluate,call,waitFor}=tab;

function install() {
  window.__THREE_DEVTOOLS__=new EventTarget();
  const lens=window.districtLens={};
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:renderer})=>{
    if(!renderer.isWebGLRenderer)return;
    const render=renderer.render;
    renderer.render=function(scene,camera){
      Object.assign(lens,{renderer,scene,camera});
      return render.call(this,scene,camera);
    };
  });
}

function comparePixels(label) {
  const {renderer,scene,camera}=window.districtLens;
  const gl=renderer.getContext(), w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
  const roots=scene.children.filter(n=>n.name.startsWith('district-passer/'));
  const meshes=[];
  for(const root of roots)root.traverse(mesh=>{
    if(mesh.isSkinnedMesh)meshes.push({mesh,initial:mesh.geometry,pair:mesh.userData.districtGeometry,root});
  });
  const coarse=new Set(meshes.filter(m=>m.pair && m.initial===m.pair.coarse && m.initial!==m.pair.full).map(m=>m.root));
  if(!coarse.size)throw Error('No active reduced geometry at '+label);
  function draw(){
    renderer.render(scene,camera);
    const rgba=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    return {rgba,triangles:renderer.info.render.triangles,png:renderer.domElement.toDataURL('image/png')};
  }
  const visible=roots.map(n=>n.visible);
  try {
    // Isolate the reduced actors in the actual district, retaining lighting and occlusion.
    for(const root of roots)root.visible=false;
    const empty=draw();
    for(const root of coarse)root.visible=true;
    const selected=draw();
    for(const {mesh,pair,root} of meshes)if(pair && coarse.has(root))mesh.geometry=pair.full;
    const full=draw();
    let reference=0,reduced=0,intersection=0,union=0,sumRgb=0;
    const mask=new Uint8Array(w*h);
    for(let p=0;p<w*h;p++){
      const i=p*4;
      let refDelta=0,lowDelta=0,rgb=0;
      for(let k=0;k<3;k++){
        refDelta=Math.max(refDelta,Math.abs(full.rgba[i+k]-empty.rgba[i+k]));
        lowDelta=Math.max(lowDelta,Math.abs(selected.rgba[i+k]-empty.rgba[i+k]));
        rgb+=Math.abs(selected.rgba[i+k]-full.rgba[i+k]);
      }
      const ref=refDelta>2, low=lowDelta>2;
      mask[p]=(ref?1:0)|(low?2:0);
      if(ref)reference++; if(low)reduced++; if(ref&&low)intersection++;
      if(ref||low){union++;sumRgb+=rgb;}
    }
    let missingBeyondOnePx=0,extraBeyondOnePx=0;
    for(let p=0;p<mask.length;p++){
      if(mask[p]!==1&&mask[p]!==2)continue;
      const other=mask[p]===1?2:1, x=p%w, y=Math.floor(p/w);
      let found=false;
      for(let j=Math.max(0,y-1);j<=Math.min(h-1,y+1);j++){
        for(let i=Math.max(0,x-1);i<=Math.min(w-1,x+1);i++){
          if(mask[j*w+i]&other)found=true;
        }
      }
      if(!found){if(other===2)missingBeyondOnePx++;else extraBeyondOnePx++;}
    }
    return {label,w,h,camera:camera.position.toArray(),direction:camera.quaternion.toArray(),coarse:[...coarse].map(r=>r.name),reference,reduced,intersection,union,
      iou:intersection/union,meanAbsoluteRgb:sumRgb/(3*union),missingBeyondOnePx,extraBeyondOnePx,
      selectedTriangles:selected.triangles,fullTriangles:full.triangles,staticTriangles:empty.triangles,
      images:{full:full.png,selected:selected.png}};
  } finally {
    for(const {mesh,initial} of meshes)mesh.geometry=initial;
    roots.forEach((r,i)=>{r.visible=visible[i];});
    renderer.render(scene,camera);
  }
}

function lensTrip(compare) {
  const {camera,scene}=window.districtLens, original=camera.fov;
  const rows=()=>window.routeAudit.district();
  const first=rows().filter(r=>r.lodReady && r.errorPx>0 && r.lod==='coarse').sort((a,b)=>b.errorPx-a.errorPx)[0];
  if(!first)throw Error('No reduced actor in calibrated view');
  const root=scene.getObjectByName('district-passer/'+first.id), bone=root.getObjectByName('calf_l');
  const checkpoints=[];
  let edge;
  try {
    for(const wanted of [.75,1.25,1.75,1.25,.75]){
      camera.fov=2*Math.atan(Math.tan(original*Math.PI/360)*first.errorPx/wanted)*180/Math.PI;
      camera.updateProjectionMatrix();
      const row=rows().find(r=>r.id===first.id);
      checkpoints.push({wanted,fov:camera.fov,lod:row.lod,errorPx:row.errorPx,tick:row.tick,
        actionTime:row.actionTime,look:row.look,clip:row.clip,feet:row.feet,
        sameRoot:scene.getObjectByName(root.name)===root,sameBone:root.getObjectByName('calf_l')===bone});
      if(wanted===1.25 && row.lod==='coarse')edge=compare('switch-band');
    }
    return {id:first.id,checkpoints,edge};
  } finally {
    camera.fov=original;camera.updateProjectionMatrix();rows();
  }
}

async function matched(label){
  const row=await evaluate('('+comparePixels.toString()+')('+JSON.stringify(label)+')');
  return saveView(row);
}

async function saveView(row){
  const {label}=row;
  row.pngSha256={};
  for(const [variant,data] of Object.entries(row.images)){
    const png=Buffer.from(data.split(',')[1],'base64');
    assert.equal(png.readUInt32BE(16),1280);assert.equal(png.readUInt32BE(20),720);
    await writeFile(join(output,label+'-'+variant+'.png'),png);
    row.pngSha256[variant]=createHash('sha256').update(png).digest('hex');
  }
  delete row.images;
  assert(row.reference>50 && row.fullTriangles>row.selectedTriangles && row.w===1280 && row.h===720);
  return row;
}

try {
  await call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
  const url=new URL('/route.html',site);url.search=new URLSearchParams({audit:'1',transport:'websocket',world:gateway});
  await call('Page.navigate',{url:url.href});
  await waitFor("document.querySelector('#join-visit')?.hidden===false");
  await evaluate('('+install.toString()+')()');
  await evaluate("document.querySelector('#join-visit').requestSubmit()");
  await waitFor('window.routeAudit?.loaded()');
  await evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
  await waitFor(`routeAudit.district().filter(r=>r.lodReady).length===${Number(expected)} && districtLens.renderer.getContext().drawingBufferWidth===1280`);
  const a=await matched('bridge');
  const trip=await evaluate('('+lensTrip.toString()+')('+comparePixels.toString()+')');
  const edge=await saveView(trip.edge);delete trip.edge;
  assert.deepEqual(trip.checkpoints.map(c=>c.lod),['coarse','coarse','full','full','coarse']);
  assert(trip.checkpoints.every(c=>c.sameRoot && c.sameBone && Math.abs(c.errorPx-c.wanted)<.05));
  const snapshots=trip.checkpoints;
  assert(snapshots.every(c=>c.tick===snapshots[0].tick && c.look===snapshots[0].look &&
                            c.feet.every((v,i)=>v===snapshots[0].feet[i])));
  const b=await matched('bridge-next-pose');
  const advance=await evaluate('routeAudit.advance(15)');
  await evaluate('routeAudit.district()');
  const approach=await matched('approach');
  assert(Math.hypot(...a.camera.map((v,i)=>v-approach.camera[i]))>10);
  const result={digest,views:[a,edge,b,approach],trip,advance};
  console.log(JSON.stringify(result,null,2));
  for(const v of result.views){
    assert(v.iou>=.90,'silhouettes at '+v.label);
    assert((v.missingBeyondOnePx+v.extraBeyondOnePx)/v.union<=.005,'contour deviations at '+v.label);
    assert(v.meanAbsoluteRgb<=8,'foreground RGB error at '+v.label);
  }
} finally {await tab.close();}
