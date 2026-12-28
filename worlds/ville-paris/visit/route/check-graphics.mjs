// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Drive two ordinary route tabs through a WebGL loss, a remote edit and a cache eviction.
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {openTab} from './browser-tab.mjs';

const [debug, site, gateway, transport, digest, angle] = process.argv.slice(2);
const route = new URL('/route.html', site);
route.search = new URLSearchParams({world:gateway,transport});
const door = "document.querySelector('#door-status')";
const button = "document.querySelector('#door-action')";
const pose = "window.presentedDoor";
const distance = "document.querySelector('#distance').value";

async function join(tab, credential) {
  await tab.call('Page.navigate',{url:route.href});
  await tab.waitFor("document.querySelector('#join-visit')?.hidden === false");
  // Record the panel orientation as the real scene graph updates its world matrices.
  await tab.evaluate(`(async()=>{
    const {Object3D}=await import('three');
    const update=Object3D.prototype.updateMatrixWorld;
    Object3D.prototype.updateMatrixWorld=function(force){
      if(this.name==='grenelle-door' && this.visible) window.presentedDoor=this.rotation.y;
      return update.call(this,force);
    };
  })()`);
  await tab.evaluate("document.querySelector('#credential').value="+JSON.stringify(credential)+
    ";document.querySelector('#join-visit').requestSubmit()");
  await tab.call('Page.bringToFront');
  await tab.waitFor(`!${button}.disabled && ${door}.dataset.manifest === ${JSON.stringify(digest)} &&
    document.querySelector('#status').textContent === 'Façade et quartier chargés.' && Number.isFinite(${pose})`);
  const state = await tab.evaluate(`({...${door}.dataset})`);
  assert.equal(state.object,'grenelle-door');
  assert.match(await tab.evaluate(`${door}.textContent`), new RegExp(transport));
  return state;
}

async function picture(tab) {
  const clip = await tab.evaluate(`(()=>{
    const r=document.querySelector('#walk').getBoundingClientRect();
    return {x:r.x+scrollX,y:r.y+scrollY,width:r.width,height:r.height,scale:1};
  })()`);
  const {data} = await tab.call('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:true});
  const image = await tab.evaluate(`(async()=>{
    const blob=new Blob([Uint8Array.fromBase64(${JSON.stringify(data)})],{type:'image/png'});
    const bitmap=await createImageBitmap(blob);
    const canvas=new OffscreenCanvas(bitmap.width,bitmap.height);
    const ctx=canvas.getContext('2d');
    ctx.drawImage(bitmap,0,0);
    const pixels=ctx.getImageData(0,0,bitmap.width,bitmap.height).data;
    const colours=new Set();
    let changed=0;
    for(let i=0;i<pixels.length;i+=4) {
      colours.add((pixels[i]<<16)|(pixels[i+1]<<8)|pixels[i+2]);
      if(window.previousPicture && Math.max(...[0,1,2].map(k=>Math.abs(pixels[i+k]-window.previousPicture[i+k])))>12) changed++;
    }
    const changedFraction=window.previousPicture ? changed/(pixels.length/4) : null;
    window.previousPicture=pixels;
    return {width:bitmap.width,height:bitmap.height,colours:colours.size,changedFraction};
  })()`);
  assert(image.colours>32,'visible district geometry after rendering');
  return image;
}

const viewer = await openTab(debug);
try {
  const writer = await openTab(debug);
  try {
    const first = await join(viewer,process.env.OSAGE_GRAPHICS_VIEWER);
    const other = await join(writer,process.env.OSAGE_VISIT_CREDENTIAL);
    assert.deepEqual(other,first);
    await viewer.call('Page.bringToFront');
    const before = await picture(viewer);
    const initialDistance = await viewer.evaluate(distance);
    await viewer.call('Network.enable');
    await viewer.call('Network.clearBrowserCache');
    const resources = "performance.getEntriesByType('resource').filter(e=>/\\/(manifests|objects)\\//.test(e.name))";
    const count = await viewer.evaluate(resources+'.length');
    await viewer.evaluate(`window.graphicsContext=document.querySelector('#walk').getContext('webgl2');
      window.loss=graphicsContext.getExtension('WEBGL_lose_context');loss.loseContext()`);
    await viewer.waitFor(`graphicsContext.isContextLost() && ${button}.disabled &&
      document.querySelector('#status').textContent.includes('Affichage interrompu')`);
    await viewer.evaluate("document.querySelector('#walk').focus()");
    const key = type=>viewer.call('Input.dispatchKeyEvent',{type,key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38});
    await key('keyDown');
    await writer.evaluate(`${button}.click()`);
    const revision = (BigInt(first.revision)+1n).toString();
    await viewer.waitFor(`${door}.dataset.revision === ${JSON.stringify(revision)}`);
    assert(await viewer.evaluate(`${button}.disabled && graphicsContext.isContextLost()`));
    const latest = await viewer.evaluate(`({...${door}.dataset})`);
    assert.equal(latest.entity,first.entity);
    assert.equal(latest.open,first.open==='true'?'false':'true');
    const expectedAngle = latest.open==='true' ? Number(angle)*Math.PI/180 : 0;
    await viewer.evaluate('loss.restoreContext()');
    await viewer.waitFor(`!graphicsContext.isContextLost() && !${button}.disabled &&
      Math.abs(${pose} - (${expectedAngle}))<1e-7 && document.querySelector('#status').textContent==='Façade et quartier chargés.'`);
    await pause(1000);
    assert.equal(await viewer.evaluate(distance),initialDistance,'input held through context loss moved the walker');
    await key('keyUp');
    const restored = await picture(viewer);
    assert(restored.changedFraction < .05,'recovered view differs from the stationary camera');
    const restoreContentRequests = await viewer.evaluate(resources+'.length') - count;
    assert.equal(restoreContentRequests,0,'restoring graphics fetched scene content again');
    await key('keyDown');
    await viewer.waitFor(`${distance}!==${JSON.stringify(initialDistance)}`);
    await key('keyUp');
    const walked = await viewer.evaluate(distance);

    const revisited = await join(viewer,process.env.OSAGE_GRAPHICS_VIEWER);
    assert.deepEqual(revisited,latest);
    const fresh = await viewer.evaluate(resources+'.reduce((n,e)=>n+e.transferSize,0)');
    assert(fresh>0,'evicted content must transfer on a new visit');
    assert(Math.abs(await viewer.evaluate(pose)-expectedAngle)<1e-7);
    console.log(JSON.stringify({transport,before,restored,previous:first,latest,revisited,walked,
      restoreContentRequests,evictedContentBytes:fresh}));
  } finally { await writer.close(); }
} finally { await viewer.close(); }
