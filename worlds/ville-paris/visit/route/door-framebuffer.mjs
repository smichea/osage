// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// The driver only frames the ordinary camera with trusted pointer and key input.
// A single verification frame is rendered three times with exactly the same camera.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {setTimeout as pause} from 'node:timers/promises';

export function installPixelProbe() {
  const state=window.doorPixelProbe={};
  state.rendered=(renderer,render,scene,camera,leaf)=>{
    state.camera={position:camera.position.toArray(),yaw:camera.rotation.y,pitch:camera.rotation.x};
    if(!state.request || !leaf?.visible)return;
    state.request=false;
    const gl=renderer.getContext(), w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
    function read() {
      const data=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
      if(gl.getError()!==gl.NO_ERROR)throw Error('Framebuffer read failed');
      return data;
    }
    const original=read();
    let hidden;
    try {leaf.visible=false;render.call(renderer,scene,camera);hidden=read();}
    finally {leaf.visible=true;render.call(renderer,scene,camera);}
    const restored=read(), samples=[];
    for(let i=0;i<original.length;i+=4) {
      if(original[i]!==restored[i]||original[i+1]!==restored[i+1]||original[i+2]!==restored[i+2])
        throw Error('Restoring the leaf changed the original framebuffer');
      const colours=Array.from(original.subarray(i,i+3)),background=Array.from(hidden.subarray(i,i+3));
      if(Math.max(...colours.map((v,k)=>Math.abs(v-background[k])))>=12)
        samples.push([i/4%w,h-1-Math.floor(i/4/w),...colours,...background]);
    }
    function png(data) {
      const c=document.createElement('canvas');c.width=w;c.height=h;
      const ctx=c.getContext('2d'),im=ctx.createImageData(w,h);
      for(let y=0;y<h;y++)im.data.set(data.subarray(4*w*(h-y-1),4*w*(h-y)),4*w*y);
      ctx.putImageData(im,0,0);
      return c.toDataURL('image/png').split(',')[1];
    }
    const rect=renderer.domElement.getBoundingClientRect();
    state.frame={w,h,angle:leaf.rotation.y,camera:camera.matrixWorld.toArray(),projection:camera.projectionMatrix.toArray(),
      rect:[rect.x,rect.y,rect.width,rect.height],normal:png(original),ablated:png(hidden),samples};
  };
}

async function drag(tab,dx,dy) {
  const centre=await tab.evaluate("(()=>{const c=document.querySelector('#walk');c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};})()");
  await tab.call('Input.dispatchMouseEvent',{type:'mouseMoved',...centre});
  await tab.call('Input.dispatchMouseEvent',{type:'mousePressed',...centre,button:'left',buttons:1,clickCount:1});
  await tab.call('Input.dispatchMouseEvent',{type:'mouseMoved',x:centre.x+dx,y:centre.y+dy,buttons:1,button:'left'});
  await tab.call('Input.dispatchMouseEvent',{type:'mouseReleased',x:centre.x+dx,y:centre.y+dy,button:'left',clickCount:1});
}

async function aim(tab,x,y,z) {
  const c=await tab.evaluate('doorPixelProbe.camera'), dx=x-c.position[0],dz=z-c.position[2];
  const dyaw=c.yaw-Math.atan2(-dx,-dz), dpitch=c.pitch-Math.atan2(y-c.position[1],Math.hypot(dx,dz));
  let mx=Math.round(Math.atan2(Math.sin(dyaw),Math.cos(dyaw))/.004),my=Math.round(dpitch/.004);
  while(mx||my) {
    const sx=Math.max(-100,Math.min(100,mx)),sy=Math.max(-80,Math.min(80,my));
    await drag(tab,sx,sy);mx-=sx;my-=sy;
  }
}

export async function frameDoor(tab,settings,out) {
  await tab.call('Page.bringToFront');
  await tab.waitFor("doorPixelProbe.camera && doorTrial.poses[doorTrial.actor] && document.querySelector('#status').textContent.includes('quartier chargés')");
  // This station is on the mapped bridge; the straight first leg fits the fixed walk grid.
  const [x,z]=settings.station;
  const position=()=>tab.evaluate('doorTrial.poses[doorTrial.actor]');
  const origin=await position();
  const key={key:'ArrowUp',code:'ArrowUp',windowsVirtualKeyCode:38};
  for(let attempt=0;attempt<3;attempt++){
    const start=await position(), distance=Math.hypot(x-start.x,z-start.z);
    if(distance<=1.5)break;
    await aim(tab,x,start.y+1.65,z);
    await tab.evaluate("document.querySelector('#walk').focus()");
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
    try {
      let nearest=distance,until=Date.now()+12000,recordAt=0;
      while(nearest>1.2){
        const p=await position(),d=Math.hypot(x-p.x,z-p.z);
        if(Date.now()>=recordAt) {
          await writeFile(join(out,'framing-progress.json'),JSON.stringify({origin,station:settings.station,pose:p,distance:d,
            camera:await tab.evaluate('doorPixelProbe.camera')})+'\n');
          recordAt=Date.now()+2500;
        }
        if(d<nearest-.2){nearest=d;until=Date.now()+4500;}
        if(d>nearest+1 || Date.now()>until)break;
        await pause(100);
      }
    } finally {await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...key});}
    await pause(250);
  }
  const arrived=await position();
  assert(Math.hypot(x-arrived.x,z-arrived.z)<2,'public SDK walker must reach the chosen bridge station');
  await aim(tab,...settings.target);
  await pause(300);
  return {station:settings.station,target:settings.target,origin,arrived,
    displacementM:Math.hypot(arrived.x-origin.x,arrived.z-origin.z),camera:await tab.evaluate('doorPixelProbe.camera')};
}

async function matchesScreenshot(base64) {
  const image=await createImageBitmap(await (await fetch('data:image/png;base64,'+base64)).blob());
  const canvas=document.createElement('canvas');canvas.width=image.width;canvas.height=image.height;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const rgba=ctx.getImageData(0,0,image.width,image.height).data, f=doorPixelProbe.frame;
  const [rx,ry,rw,rh]=f.rect;
  let visible=0,matched=0;
  for(const [x,y,r,g,b,br,bg,bb] of f.samples) {
    const xx=Math.floor((rx+(x+.5)*rw/f.w)*devicePixelRatio),yy=Math.floor((ry+(y+.5)*rh/f.h)*devicePixelRatio);
    if(xx<0||xx>=image.width||yy<0||yy>=image.height)continue;
    visible++;
    const i=(yy*image.width+xx)*4;
    const normal=Math.max(Math.abs(r-rgba[i]),Math.abs(g-rgba[i+1]),Math.abs(b-rgba[i+2]));
    const ablated=Math.max(Math.abs(br-rgba[i]),Math.abs(bg-rgba[i+1]),Math.abs(bb-rgba[i+2]));
    if(normal<=4 && ablated>=8)matched++;
  }
  return {visible,matched};
}

export async function capturePixels(tab,out,name) {
  await tab.call('Page.bringToFront');
  await tab.evaluate("document.querySelector('#walk').scrollIntoView({block:'center'});doorPixelProbe.frame=null;doorPixelProbe.request=true");
  await tab.waitFor('doorPixelProbe.frame');
  const frame=await tab.evaluate('doorPixelProbe.frame');
  const {data}=await tab.call('Page.captureScreenshot',{format:'png',fromSurface:true});
  const composited=await tab.evaluate('('+matchesScreenshot.toString()+')('+JSON.stringify(data)+')');
  const normal=Buffer.from(frame.normal,'base64'),ablated=Buffer.from(frame.ablated,'base64');
  const result={width:frame.w,height:frame.h,angle:frame.angle,camera:frame.camera,projection:frame.projection,rect:frame.rect,
    changed:frame.samples.length,composited,origin:'top-left',threshold:12,coordinates:frame.samples.map(s=>s.slice(0,2)),
    normalSha256:createHash('sha256').update(normal).digest('hex'),ablatedSha256:createHash('sha256').update(ablated).digest('hex')};
  await Promise.all([writeFile(join(out,name+'-screen.png'),Buffer.from(data,'base64')),
    writeFile(join(out,name+'-frame.png'),normal),writeFile(join(out,name+'-ablated.png'),ablated),
    writeFile(join(out,name+'-pixels.json'),JSON.stringify(result)+'\n')]);
  assert(result.changed>=16 && composited.matched>=16 && composited.matched>=.7*composited.visible,
    'door-attributed colour must survive browser compositing: '+JSON.stringify([result.changed,composited]));
  return result;
}

export function comparePixels(before,held,after) {
  let maxCameraDifference=0;
  for(const sample of [held,after]) {
    maxCameraDifference=Math.max(maxCameraDifference,...sample.camera.map((x,i)=>Math.abs(x-before.camera[i])));
    // WebGL uploads the camera as floats. The CPU prediction can finish converging
    // by a few double-precision ULPs even when the exact rendered image is unchanged.
    assert.deepEqual(sample.camera.map(Math.fround),before.camera.map(Math.fround),'same camera at WebGL uniform precision');
    assert.deepEqual(sample.projection,before.projection,'same ordinary camera projection');
    assert.equal(sample.ablatedSha256,before.ablatedSha256,'unchanged background after removing only moving door leaf');
  }
  assert.deepEqual(held.coordinates,before.coordinates);
  assert.equal(held.normalSha256,before.normalSha256);
  assert.notEqual(after.normalSha256,before.normalSha256);
  const closed=new Set(before.coordinates.map(p=>p.join(',')));
  const opened=new Set(after.coordinates.map(p=>p.join(',')));
  const difference=[...closed].filter(p=>!opened.has(p)).length+[...opened].filter(p=>!closed.has(p)).length;
  assert(difference>=16,'opening the door must visibly move its silhouette');
  return {maxCameraDifference,changedMaskPixels:difference,closed:before.changed,held:held.changed,open:after.changed,
    screenshotMatches:[before,held,after].map(s=>s.composited.matched)};
}
