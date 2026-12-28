// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openTab} from './browser-tab.mjs';
import {observeDistrictDraws} from './district-draw-census.mjs';

function install(observe){
  const events=window.__THREE_DEVTOOLS__=new EventTarget();
  events.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    const state=window.bridgeCost={r};
    observe(r,state);
    const render=r.render;
    r.render=function(scene,camera){
      if(camera.isPerspectiveCamera)Object.assign(state,{camera,scene});
      return render.apply(this,arguments);
    };
  });
}

async function pair(eye,aims){
  const THREE=await import('three');
  const state=window.bridgeCost,{r}=state,gl=r.getContext();
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  const pixels=new Uint8Array(width*height*4);
  const views=aims.map(aim=>{
    const unit=new THREE.Vector3(0,0,-1).applyQuaternion(new THREE.Quaternion(...aim));
    const target=unit.add(new THREE.Vector3(...eye)).toArray();
    return {target,ms:[]};
  });
  function sample(view){
    const start=performance.now();
    routeAudit.setView(eye,view.target);
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const ms=performance.now()-start;
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR || !pixels.some(x=>x))
      throw Error('Invalid readback');
    if(state.camera.position.distanceTo(new THREE.Vector3(...eye))>1e-5)throw Error('Incorrect eye');
    return ms;
  }
  routeAudit.freezeWalkers(true);
  for(const view of views){
    sample(view);
    state.submissions=[];
    sample(view);
    view.submissions=state.submissions;
    delete state.submissions;
    const {calls,triangles}=r.info.render;
    view.calls=calls;
    view.triangles=triangles;
    view.rgba='';
    for(let i=0;i<pixels.length;i+=16384)view.rgba+=String.fromCharCode(...pixels.subarray(i,i+16384));
    view.rgba=btoa(view.rgba);
    view.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)),
      x=>x.toString(16).padStart(2,'0')).join('');
  }
  for(let i=0;i<8;i++){
    for(const n of [i%2,1-i%2])views[n].ms.push(sample(views[n]));
  }
  return {eye,width,height,antialias:gl.getContextAttributes().antialias,views};
}

// Keep the new camera for both draws. Only roll back the tree selection.
async function crossing(eyes,aim,mode,turn=false){
  const THREE=await import('three');
  const {scene,r}=bridgeCost,gl=r.getContext();
  const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
  if(width!==427 || height!==252 || !gl.getContextAttributes().antialias)
    throw Error('Unexpected crossing output');
  const pixels=new Uint8Array(width*height*4),held=new Uint8Array(pixels.length);
  const direction=new THREE.Vector3(0,0,-1).applyQuaternion(new THREE.Quaternion(...aim));
  const trees=scene.getObjectsByProperty('isMesh',true).filter(m=>m.name.startsWith('bridge-cards/'));
  if(trees.length!==(mode==='original'?0:14))throw Error('wrong bridge inventory');
  const objects=trees.flatMap(card=>[card,scene.getObjectByName(card.name.slice('bridge-cards/'.length))]);
  const selection=()=>objects.map(m=>({visible:m.visible,material:m.material}));
  const apply=state=>objects.forEach((m,i)=>Object.assign(m,state[i]));
  function read(bytes){
    gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    if(gl.isContextLost() || gl.getError()!==gl.NO_ERROR)throw Error('invalid crossing frame');
  }
  routeAudit.freezeWalkers(true);
  let previous;
  const steps=[];
  const last=turn?24:(eyes.length-1)*20;
  const up=new THREE.Vector3(0,1,0);
  for(let i=0;i<=last;i++){
    const leg=Math.min(Math.floor(i/20),eyes.length-2);
    const eye=turn?new THREE.Vector3(...eyes[0]):
      new THREE.Vector3(...eyes[leg]).lerp(new THREE.Vector3(...eyes[leg+1]),i/20-leg);
    const ray=turn?direction.clone().applyAxisAngle(up,(i%24)*Math.PI/12):direction;
    routeAudit.setView(eye.toArray(),eye.add(ray).toArray());
    read(pixels);
    const current=selection();
    const changes=previous?current.filter((v,j)=>v.visible!==previous[j].visible || v.material!==previous[j].material).length:0;
    const {triangles,calls}=r.info.render;
    const step={i,triangles,calls,changes,changed:0,over16:0,peak:0,total:0};
    if(turn){
      let bytes='';
      for(let j=0;j<pixels.length;j+=16384)bytes+=String.fromCharCode(...pixels.subarray(j,j+16384));
      step.rgba=btoa(bytes);
    }
    if(i===0 || i===last)
      step.sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels)),
        x=>x.toString(16).padStart(2,'0')).join('');
    if(changes){
      apply(previous);
      r.render(scene,bridgeCost.camera);
      read(held);
      apply(current);
      for(let j=0;j<pixels.length;j+=4){
        let delta=0;
        for(let c=0;c<3;c++){
          const d=Math.abs(pixels[j+c]-held[j+c]);
          step.total+=d;
          delta=Math.max(delta,d);
        }
        if(delta)step.changed++;
        if(delta>16)step.over16++;
        step.peak=Math.max(step.peak,delta);
      }
    }
    previous=current;
    steps.push(step);
  }
  return {steps,worst:Math.max(...steps.map(s=>s.over16)),
    changes:steps.filter(s=>s.changes).length,triangles:steps.reduce((n,s)=>n+s.triangles,0)};
}

function difference(base,rgba){
  let changed=0,peak=0,total=0,over16=0;
  for(let j=0;j<rgba.length;j+=4){
    let delta=0;
    for(let c=0;c<3;c++){
      const d=Math.abs(rgba[j+c]-base[j+c]);
      delta=Math.max(delta,d);
      total+=d;
    }
    if(delta)changed++;
    if(delta>16)over16++;
    peak=Math.max(peak,delta);
  }
  return {changed,peak,total,over16,mean:total/(3*rgba.length/4)};
}

const [debug,site,digest,out,file,trial]=process.argv.slice(2);
const turns=trial==='turns';
const bytes=await readFile(file),receipt=JSON.parse(bytes);
assert.equal(receipt.manifest_sha256,digest);
assert.equal(receipt.pathMode,'courtyard-passy');
assert.equal(receipt.stations.length,58);
const tab=await openTab(debug);
try{
  await tab.call('Page.enable');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:480,height:360,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.addScriptToEvaluateOnNewDocument',{source:'('+install+')('+observeDistrictDraws+')'});
  const runs=[],reference=new Map();
  for(const mode of (turns?['original','blend','radial','angular','cards']:['original','cards','blend'])){
    await tab.call('Page.navigate',{url:site+'/route.html?audit=sampling&bridge-trees='+mode+'&manifest=/manifests/'+digest+'.json'});
    await tab.waitFor("window.routeAudit && document.querySelector('#status')?.textContent.includes('quartier charg')");
    if(mode!=='original')await tab.waitFor("!!window.bridgeCost?.scene?.getObjectByName('bridge-cards/visualCygnes-tree-0')");
    const report={mode,manifest:digest,receipt:createHash('sha256').update(bytes).digest('hex'),pairs:[]};
    const aims=[37,38].map(i=>receipt.stations[i].camera.aim);
    if(turns){
      report.turns=[];
      for(const i of [37,32,27,22]){
        const eye=receipt.stations[i].camera.eye;
        const args=JSON.stringify([[eye],aims[1],mode,true]);
        const turn=await tab.evaluate('('+crossing+')(...'+args+')');
        assert.equal(turn.steps.length,25);
        assert.equal(turn.steps[0].sha256,turn.steps[24].sha256);
        for(const step of turn.steps){
          const key=i+'-'+step.i;
          const rgba=Buffer.from(step.rgba,'base64');
          delete step.rgba;
          assert.equal(rgba.length,427*252*4);
          if(mode==='original')reference.set(key,rgba);
          else step.fullDetail=difference(reference.get(key),rgba);
        }
        console.log(mode,i,turn.changes,turn.worst);
        report.turns.push({station:i,...turn});
      }
    }else for(const i of [37,32,27,22]){
      const {eye}=receipt.stations[i].camera;
      const row=await tab.evaluate('('+pair+')('+JSON.stringify(eye)+','+JSON.stringify(aims)+')');
      assert(row.antialias && row.width===427 && row.height===252,JSON.stringify([row.antialias,row.width,row.height]));
      assert.notEqual(row.views[0].sha256,row.views[1].sha256);
      for(const [index,view] of row.views.entries()){
        const key=i+'-'+index;
        const rgba=Buffer.from(view.rgba,'base64');
        delete view.rgba;
        assert.equal(rgba.length,row.width*row.height*4);
        assert.equal(createHash('sha256').update(rgba).digest('hex'),view.sha256);
        if(mode==='original')reference.set(key,rgba);
        else view.difference=difference(reference.get(key),rgba);
        assert.equal(view.submissions.reduce((sum,v)=>sum+v[1],0),view.calls);
        assert.equal(view.submissions.reduce((sum,v)=>sum+v[2],0),view.triangles);
        const sorted=view.ms.toSorted((a,b)=>a-b);
        view.median=(sorted[3]+sorted[4])/2;
      }
      console.log(i,row.views.map(v=>[v.calls,v.triangles,v.median.toFixed(1)]));
      report.pairs.push({station:i,...row});
    }
    {
      const eyes=receipt.stations.slice(37).map(s=>s.camera.eye);
      report.crossing=await tab.evaluate('('+crossing+')('+JSON.stringify(eyes)+','+JSON.stringify(aims[1])+','+JSON.stringify(mode)+')');
      const {worst,changes,triangles}=report.crossing;
      console.log(mode,{worst,changes,triangles});
    }
    report.sources=await tab.evaluate('bridgeCost.sources');
    runs.push(report);
  }
  for(const run of runs){
    assert.equal(run.crossing.steps.length,401);
    assert(run.crossing.steps.every(s=>s.calls>0 && s.triangles>0));
  }
  if(turns){
    await writeFile(join(out,'bridge-turns.json'),JSON.stringify(runs)+'\n');
    const [original,blend,radial,angular,binary]=runs;
    assert(blend.turns.some(t=>t.worst>0));
    assert(radial.crossing.triangles<=blend.crossing.triangles);
    for(const run of [angular,radial]){
      assert(run.crossing.worst>0 && run.crossing.worst*2<=binary.crossing.worst);
      assert(run.turns.every(t=>t.changes===0 && t.worst===0));
      assert(run.crossing.triangles<original.crossing.triangles);
      assert.equal(run.crossing.steps[400].sha256,original.crossing.steps[400].sha256);
    }

  }else{
    for(const [i,row] of runs[1].pairs.entries()){
      for(const [j,view] of row.views.entries()){
        const base=runs[0].pairs[i].views[j];
        if(j===0 || row.station===22)assert.equal(view.sha256,base.sha256);
        if(row.station===37 && j===1){
          assert(view.triangles<base.triangles/2);
          assert(view.difference.changed>0 && view.difference.changed<row.width*row.height*.01);
        }
      }
    }
    await writeFile(join(out,'bridge-cost.json'),JSON.stringify(runs)+'\n');
    const [original,binary,blend]=runs.map(run=>run.crossing);
    assert.equal(original.changes,0);
    assert(blend.triangles<original.triangles);
    assert(blend.worst>0);
    assert.equal(original.steps[400].sha256,blend.steps[400].sha256);
    assert.notEqual(original.steps[0].sha256,blend.steps[0].sha256);
    assert.equal(runs[2].pairs[0].views[1].sha256,runs[1].pairs[0].views[1].sha256);
    assert(binary.worst>0 && blend.worst*2<=binary.worst && blend.changes>binary.changes);
    for(const i of [0,400])assert.equal(binary.steps[i].sha256,blend.steps[i].sha256);
  }
} finally {await tab.close();}
