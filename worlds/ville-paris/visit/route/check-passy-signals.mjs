// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,replay){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {visitConditions,finishRoad}=await import('/route/conditions.js');
  const content=await openContent(location.origin+'/',pin,new AbortController().signal);
  const [contact,bytes]=await Promise.all([content.json('contact'),content.file('visual')]);
  const {scene:root}=await new GLTFLoader().parseAsync(bytes,'');
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(256,256);
  const gl=renderer.getContext();
  if(!gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL).includes('SwiftShader'))
    throw Error('software renderer required');
  renderer.debug.onShaderError=(ctx,program,vertex,fragment)=>{
    throw Error(ctx.getShaderInfoLog(fragment)||ctx.getShaderInfoLog(vertex)||ctx.getProgramInfoLog(program));
  };
  const scene=new T.Scene(),stop=new AbortController(),select=new EventTarget();
  await finishRoad(content,root,renderer,stop.signal);
  const visit=visitConditions(scene,contact,'day',select,stop.signal,renderer);
  scene.add(root);
  const road=root.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='visual/Passy-avenue');
  const original=road.material;
  visit.visual(root);
  const {position,stopFace}=road.geometry.attributes;
  if(!stopFace)throw Error('missing signal coordinates');
  const point=i=>new T.Vector3().fromBufferAttribute(position,i).applyMatrix4(road.matrixWorld);
  const faces=[];
  let rims=0;
  for(let i=0;i<position.count;i++){
    if(stopFace.getY(i)===-1)rims++;
    if(stopFace.getY(i)<=0 || stopFace.getX(i)>=0 || stopFace.getY(i)>.1)continue;
    const center=point(i).lerp(point(i+2),.5);
    const normal=point(i+1).sub(point(i)).cross(point(i+2).sub(point(i))).normalize();
    const rim=point(i-4).lerp(point(i-2),.5);
    const side=point(i-3).sub(point(i-4)).cross(point(i-2).sub(point(i-4))).normalize();
    faces.push({center,normal,rim,side});
  }
  if(faces.length!==2 || rims!==40)throw Error('wrong panel count');
  const sample=new T.Scene(),street=new T.Mesh(road.geometry,original);
  road.matrixWorld.decompose(street.position,street.quaternion,street.scale);
  sample.add(street);
  const camera=new T.PerspectiveCamera(2.1,1,.05,30);
  function draw(){
    renderer.render(sample,camera);
    if(renderer.info.render.calls!==1)throw Error('street draw budget');
    const data=new Uint8Array(256*256*4);
    gl.readPixels(0,0,256,256,gl.RGBA,gl.UNSIGNED_BYTE,data);
    return data;
  }
  const rows=[],images=[];
  for(const name of ['day','rain','night','night-rain','day']){
    select.value=name;
    select.dispatchEvent(new Event('change'));
    sample.children.filter(n=>n.isLight).forEach(n=>sample.remove(n));
    for(const light of scene.children.filter(n=>n.isLight && n.visible))sample.add(light.clone());
    for(const [k,{center,normal,rim,side}] of faces.entries()){
      if(normal.dot(faces[1-k].center.clone().sub(center))<7)throw Error('outward signal');
      camera.position.copy(center).addScaledVector(normal,7.7).setY(center.y-.24);
      camera.lookAt(center);
      visit.draw(camera);
      street.material=road.material;
      const data=draw();
      const red=(x,y)=>data[(y*256+x)*4]-data[(y*256+x)*4+1];
      const on=[red(128,198),red(128,148),red(114,65),red(142,65)];
      const off=[red(128,178),red(128,65),red(57,198),red(199,55)];
      let lit=0;
      for(let i=0;i<data.length;i+=4)if(data[i]-data[i+1]>100)lit++;
      if(!k && name==='night')images.push(renderer.domElement.toDataURL());
      camera.fov=16;
      camera.updateProjectionMatrix();
      const wide=draw();
      let small=0;
      for(let i=0;i<wide.length;i+=4)if(wide[i]-wide[i+1]>100)small++;
      if(!k && name==='night')images.push(renderer.domElement.toDataURL());
      camera.fov=2.1;
      camera.updateProjectionMatrix();
      camera.position.copy(rim).addScaledVector(side,.4);
      camera.lookAt(rim);
      const edge=draw();
      const at=(128*256+128)*4;
      rows.push({name,k,on,off,lit,small,rim:edge[at]-edge[at+1]});
    }
  }
  const states=[];
  if(replay){
    camera.fov=5;
    camera.updateProjectionMatrix();
    for(const [step,open] of [...replay.changes,[null,undefined]]){
      visit.passyCrossing(open);
      select.value=step===481?'night-rain':'night';
      select.dispatchEvent(new Event('change'));
      for(const [k,{center,normal}] of faces.entries()){
        camera.position.copy(center).addScaledVector(normal,7.7).setY(center.y-.24);
        camera.lookAt(center.clone().add(new T.Vector3(0,-.165,0)));
        visit.draw(camera);
        street.material=road.material;
        const pixels=draw();
        let red=0,green=0,wrong=0;
        for(let i=0;i<pixels.length;i+=4){
          const d=pixels[i]-pixels[i+1];
          const upper=i>=128*256*4;
          if(d>100)upper?red++:wrong++;
          if(d< -100)upper?wrong++:green++;
        }
        states.push({step,k,red,green,wrong,walk:open===true});
        if(!k && (step===1 || step===481))images.push(renderer.domElement.toDataURL());
      }
    }
  }
  stop.abort();
  if(road.material!==original || road.geometry.attributes.stopFace)throw Error('signal cleanup');
  renderer.dispose();
  return {rows,images,states,bytes:stopFace.array.byteLength};
}
await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  const replay=process.argv[4]?JSON.parse(await readFile(process.argv[4],'utf8')):null;
  if(replay){
    assert.equal(replay.manifest,pin);
    assert(replay.cleared>600);
    assert.deepEqual(replay.changes,[[1,true],[481,false],[replay.cleared+1,true]]);
  }
  const {rows,images,states,bytes}=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+JSON.stringify(replay)+')');
  console.log({bytes});
  for(const row of rows)console.log(JSON.stringify(row));
  if(process.argv[3])for(const [i,name] of ['stop','crossing','walk','hold'].slice(0,images.length).entries())
    await writeFile(join(process.argv[3],name+'.png'),Buffer.from(images[i].split(',')[1],'base64'));
  if(replay){
    assert.equal(states.length,8);
    for(const state of states){
      console.log(JSON.stringify(state));
      assert.equal(state.wrong,0);
      assert(state.walk?state.green>700 && !state.red:state.red>700 && !state.green);
    }
  }
  for(const row of rows){
    assert(row.on.every(v=>v>100) && row.off.every(v=>Math.abs(v)<40));
    assert(row.small>60 && row.small<220 && Math.abs(row.rim)<40);
    assert(row.lit>4000 && row.lit<10000);
  }
  assert.deepEqual(rows.slice(0,2),rows.slice(-2));
});
