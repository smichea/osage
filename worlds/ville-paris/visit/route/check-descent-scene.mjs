// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

// Reject silent software fallback during an explicitly requested hardware trial.
export function checkAdapter(graphics, adapter) {
  const software=graphics!=='hardware';
  if (typeof adapter==='string') {
    assert(adapter.length>0, 'Missing WebGL2 renderer name');
    assert.equal(/swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(adapter),software,adapter);
    if (software) assert.match(adapter,/swiftshader/i);
  } else {
    assert(adapter, 'Missing WebGPU adapter information');
    assert.equal(adapter.fallback,software,JSON.stringify(adapter));
    if (software) assert.equal(adapter.architecture,'swiftshader');
  }
}

// Observe Three's actual scene graph just before rendering. A fine group must
// replace precisely its indexed parent children on every captured draw.
export function observeReplacements(tiles) {
  const tools = window.__THREE_DEVTOOLS__ = new EventTarget();
  const audit=window.pageDraws={count:0,withFine:0,combined:0,issues:[],last:null,owners:{parent:null,tiles:{}}};
  const issue=s=>{if (audit.issues.length<10) audit.issues.push(s);};
  tools.addEventListener('observe',({detail:renderer})=>{
    if (!renderer.isWebGLRenderer && !renderer.isWebGPURenderer) return;
    const render=renderer.render;
    renderer.render=function(scene,camera) {
      const parents=scene.children.filter(g=>g.name==='osage/visual-parent');
      const fine=scene.children.filter(g=>g.name.startsWith('osage/visual-tile/'));
      const ids=fine.map(g=>g.name.slice('osage/visual-tile/'.length));
      const keys=[...new Set(ids)].sort();
      if (parents.length!==1 || !parents[0]?.visible) issue('missing/duplicate visible parent');
      if (keys.length!==fine.length || fine.some(g=>!g.visible)) issue('duplicate or invisible fine group');
      const nodes=g=>g.children.map(child=>child.userData.osage_source_node);
      if (parents[0] && !audit.owners.parent) audit.owners.parent=nodes(parents[0]);
      fine.forEach((group,i)=>{
        const ownerIds=nodes(group),key=ids[i], prior=audit.owners.tiles[key];
        if (!ownerIds.every(Number.isInteger)) issue('missing source owner '+key);
        if (prior && (ownerIds.length!==prior.length || ownerIds.some((n,j)=>n!==prior[j]))) issue('owner changed on reload '+key);
        if (!prior) audit.owners.tiles[key]=ownerIds;
      });
      const hidden=new Set();
      for (const key of keys) {
        const t=tiles[key];
        if (!t) { issue('unknown tile '+key); continue; }
        for(let i=t.first;i<t.first+t.count;i++) {
          if (hidden.has(i)) issue('overlapping placement '+i);
          hidden.add(i);
        }
      }
      const children=parents[0]?.children??[];
      if ([...hidden].some(i=>i<0||i>=children.length)) issue('parent range missing from render tree');
      if (children.some((child,i)=>child.visible===hidden.has(i))) issue('double or missing tile replacement');
      audit.count++;
      if (fine.length) audit.withFine++;
      if (fine.length && children.length>hidden.size) audit.combined++;
      audit.last={tiles:keys,hidden:hidden.size,parentSize:children.length};
      return render.call(this,scene,camera);
    };
  });
}

export async function capture(tab,out,id) {
  const dom = await tab.evaluate(`(()=>{
    const canvas = document.querySelector('canvas'), r = canvas.getBoundingClientRect();
    if (JSON.parse(canvas.dataset.result || '{}').backend==='webgpu') {
      const gpu=canvas.getContext('webgpu');
      return {clip:{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1},
        buffer:[gpu.canvas.width,gpu.canvas.height],renderer:window.gpuDraws?.adapter};
    }
    const gl = canvas.getContext('webgl2'), ext = gl?.getExtension('WEBGL_debug_renderer_info');
    return {clip:{x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1},
      buffer:[gl?.drawingBufferWidth,gl?.drawingBufferHeight], contextLost:gl?.isContextLost(),
      renderer:ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)};
  })()`);
  if (dom.contextLost !== undefined) assert.equal(dom.contextLost,false);
  assert.deepEqual(dom.buffer,[1280,720]);
  const picture = await tab.call('Page.captureScreenshot',{format:'png',fromSurface:true,clip:dom.clip,captureBeyondViewport:true});
  const bytes = Buffer.from(picture.data,'base64');
  const pixels = await tab.evaluate(`(async()=>{
    const png = new Blob([Uint8Array.fromBase64(${JSON.stringify(picture.data)})],{type:'image/png'});
    const bitmap = await createImageBitmap(png);
    const ctx = new OffscreenCanvas(80,45).getContext('2d');
    ctx.drawImage(bitmap,0,0,80,45);
    const rgb = ctx.getImageData(0,0,80,45).data, counts = new Map();
    for (let i=0;i<rgb.length;i+=4) {
      const key=(rgb[i]<<16)|(rgb[i+1]<<8)|rgb[i+2];
      counts.set(key,(counts.get(key)??0)+1);
    }
    return {width:bitmap.width,height:bitmap.height,sampleColours:counts.size,
            nonModalSamples:80*45-Math.max(...counts.values())};
  })()`);
  const file=id+'.png';
  await writeFile(join(out,file),bytes);
  if (pixels.sampleColours<=16 || pixels.nonModalSamples<=40) {
    const diagnostics=await tab.evaluate("({gpu:window.gpuDraws,result:document.querySelector('canvas').dataset.result})");
    throw Error('Canvas screenshot lacks scene variation: '+JSON.stringify({pixels,diagnostics}));
  }
  return {file,sha256:createHash('sha256').update(bytes).digest('hex'),...pixels,...dom};
}
