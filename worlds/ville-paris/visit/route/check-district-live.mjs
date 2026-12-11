// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {installGpuProfile} from './sport-viewport-profile.mjs';
import {openTab} from './browser-tab.mjs';
const [debug,site,gateway,digest,expected,output]=process.argv.slice(2);
const count=Number(expected), profile=process.env.OSAGE_DISTRICT_FRAME_PROFILE==='1';
const census=process.env.OSAGE_DISTRICT_DRAW_CENSUS==='1';
const tab=await openTab(debug),{evaluate,waitFor,call}=tab;
// Observe the application's own renderer and skinned draws without enabling the audit route.
async function watch(profile,census) {
  window.__THREE_DEVTOOLS__=new EventTarget();
  const state=window.quayMonitor={last:null,rows:[]};
  if(profile)window.renderWindow=state;
  const seen=new WeakSet();
  window.__THREE_DEVTOOLS__.addEventListener('observe',({detail:r})=>{
    if(!r.isWebGLRenderer)return;
    // Count the submissions that actually advance Three's WebGL counters.
    // One visible mesh can submit several groups or both material faces.
    if(census){
      state.sources={};
      const direct=r.renderBufferDirect;
      r.renderBufferDirect=function(camera,scene,geometry,material,object,group){
        if(!state.submissions)return direct.apply(this,arguments);
        const info=r.info.render, calls=info.calls, triangles=info.triangles;
        const result=direct.apply(this,arguments);
        if(info.calls>calls){
          const key=[object.id,geometry.id,material.id,material.side,group?.start??''].join('/');
          if(!state.sources[key]){
            const path=[];
            let actor=null;
            for(let node=object;node;node=node.parent){
              path.unshift(node.name||node.type);
              if(node.name.startsWith('district-passer/'))actor=node.name.slice('district-passer/'.length);
            }
            state.sources[key]={path,actor,mesh:object.name||object.type,skinned:Boolean(object.isSkinnedMesh),
              geometry:geometry.id,material:material.id,materialName:material.name,materialType:material.type,
              side:material.side,transparent:material.transparent,alphaTest:material.alphaTest,
              groupIndex:group?.materialIndex??null};
          }
          state.submissions.push([key,info.calls-calls,info.triangles-triangles]);
        }
        return result;
      };
    }
    const original=r.render;
    const gl=r.getContext(), info=gl.getExtension('WEBGL_debug_renderer_info');
    state.device=info&&gl.getParameter(info.UNMASKED_RENDERER_WEBGL);
    r.render=function(scene,camera){
      const at=performance.timeOrigin+performance.now(), ids=new Set(),pop={};
      const draws=state.draws={};
      state.drawn=ids;
      for(const root of scene.children.filter(n=>n.name.startsWith('district-passer/'))){
        const id=root.name.split('/')[1];
        let skinned=0;
        root.traverse(n=>{
          if(!n.isSkinnedMesh)return;
          skinned++;
          if(seen.has(n))return;
          seen.add(n);
          const orig=n.onAfterRender;
          n.onAfterRender=function(...args){
            state.drawn.add(id);
            if(profile){
              const index=this.geometry.index;
              const length=index?index.count:this.geometry.attributes.position.count;
              state.draws[id]=(state.draws[id]??0)+Math.min(length,this.geometry.drawRange.count)/3;
            }
            return orig.apply(this,args);
          };
        });
        const bone=root.getObjectByName('calf_l');
        pop[id]={skinned,feet:root.position.toArray(),leg:bone?.quaternion.toArray()};
      }
      const submissions=census&&state.recording?[]:null;
      if(census)state.submissions=submissions;
      const start=performance.now();
      const v=original.call(this,scene,camera);
      const submitMs=performance.now()-start;
      const row={at,pop,seen:[...ids],width:gl.drawingBufferWidth,height:gl.drawingBufferHeight,
        calls:r.info.render.calls,triangles:r.info.render.triangles,eye:camera.position.toArray()};
      if(submissions){row.submissions=submissions;state.submissions=null;}
      if(profile)Object.assign(row,{submitMs,draws,direction:camera.quaternion.toArray()});
      state.last=row;
      if(state.recording){
        state.rows.push(row);
        if(state.done && state.rows.length===40){
          state.recording=false;
          window.gpuProfile.active=false;
          state.done(true);
        }
      }
      return v;
    };
  });
}
try {
 await call('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});
 const url=new URL('/route.html',site);
 url.search=new URLSearchParams({transport:'websocket',world:gateway});
 await call('Page.navigate',{url:url.href});
 await waitFor("document.querySelector('#join-visit')?.hidden===false");
 await evaluate('('+watch.toString()+')('+JSON.stringify(profile)+','+JSON.stringify(census)+')');
 if(profile)await evaluate('('+installGpuProfile.toString()+')()');
 const point=await evaluate("(()=>{const r=document.querySelector('#join-visit button').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
 for(const [type,button,clickCount] of [['mousePressed','left',1],['mouseReleased','left',1]])await call('Input.dispatchMouseEvent',{type,button,clickCount,...point});
 await waitFor("document.querySelector('#status').textContent.includes('quartier chargés')");
 await evaluate("document.querySelector('#walk').style.cssText='position:fixed;inset:0;width:1280px;height:720px;max-width:none;z-index:1000';true");
 await waitFor(`quayMonitor.last?.width===1280 && quayMonitor.last?.height===720 && Object.keys(quayMonitor.last.pop).length===${count} && document.elementFromPoint(640,360)===document.querySelector('#walk')`);
 await evaluate('new Promise(done=>setTimeout(done,1100))');
 if(profile){
   await evaluate('new Promise(done=>{quayMonitor.done=done;quayMonitor.recording=true;gpuProfile.active=true})');
 } else {
   await evaluate('quayMonitor.recording=true;true');
   await evaluate('new Promise(done=>setTimeout(done,8000))');
 }
 const raw=await evaluate('(()=>{quayMonitor.recording=false;return {rows:quayMonitor.rows,device:quayMonitor.device,audit:Boolean(window.routeAudit),url:location.href,requests:performance.getEntriesByType("resource").map(e=>new URL(e.name).pathname)}})()');
 assert(!raw.audit && raw.device);
 if(process.env.OSAGE_DISTRICT_GPU==='system')assert.doesNotMatch(raw.device,/SwiftShader|llvmpipe|software rasterizer|softpipe/i);
 else assert.match(raw.device,/SwiftShader/i);
 assert(raw.requests.includes('/manifests/'+digest+'.json'));
 const frames=raw.rows, first=frames[0].pop,last=frames.at(-1).pop;
 assert(frames.length>=2 && frames.every(r=>r.width===1280&&r.height===720&&Object.keys(r.pop).length===count));
 if(profile){
   raw.gpu=await evaluate('gpuProfile.finish()');
   assert.equal(frames.length,40);
   if(raw.gpu.supported){
     assert.equal(raw.gpu.issued+raw.gpu.conflicts,frames.length);
     assert.equal(raw.gpu.samples.length+raw.gpu.disjoint+raw.gpu.unresolved,raw.gpu.issued);
   }
 }
 if(census){
   raw.sources=await evaluate('quayMonitor.sources');
   for(const row of frames){
     assert(row.submissions.every(([key])=>raw.sources[key]));
     assert.equal(row.submissions.reduce((n,item)=>n+item[1],0),row.calls);
     assert.equal(row.submissions.reduce((n,item)=>n+item[2],0),row.triangles);
     assert.equal(new Set(row.submissions.map(([key])=>raw.sources[key].actor).filter(Boolean)).size,count);
   }
 }
 const moved=Object.keys(first).filter(id=>Math.hypot(...first[id].feet.map((v,i)=>v-last[id].feet[i]))>.05);
 const animated=Object.keys(first).filter(id=>first[id].leg?.some((q,i)=>Math.abs(q-last[id].leg[i])>0.0001));
 const drawn=[...new Set(frames.flatMap(r=>r.seen))];
 if(count)assert(moved.length>=24 && animated.length>=24 && drawn.length>0 && Object.values(last).every(x=>x.skinned>0));
 const shot=Buffer.from((await call('Page.captureScreenshot',{format:'png',fromSurface:true})).data,'base64');
 assert.equal(shot.readUInt32BE(16),1280);assert.equal(shot.readUInt32BE(20),720);
 await writeFile(output+'/normal-'+digest+'.png',shot);
 console.log(JSON.stringify({digest,count,moved,animated,drawn,changed:animated.length,
   screenshotSha256:createHash('sha256').update(shot).digest('hex'),...raw},null,2));
} finally {await tab.close();}
