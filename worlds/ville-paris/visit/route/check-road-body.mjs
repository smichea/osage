// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(reference){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(imports);
  const T=await import('three');
  const {roadBody}=await import('/route/road-view.js');
  const {car}=roadBody();
  car.visible=true;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(26,1.8,.05,30);
  const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  r.setSize(900,500);
  const key=new T.DirectionalLight(0xffefd7,2.4);
  key.position.set(4,7,3);
  const rim=new T.DirectionalLight(0xe4eeff,1.8);
  rim.position.set(-4,2,-3);
  scene.background=new T.Color(0xd0d8dd);
  scene.add(car,key,rim,new T.HemisphereLight(0xeef5ff,0xd7c9b8,1.6));
  const results=[];
  const canvas=new OffscreenCanvas(900,500),ctx=canvas.getContext('2d',{willReadFrequently:true});
  for(const [name,x,y,z] of [['front',4.2,1.65,4.7],['side',6.3,.35,0],['rear',-4.2,1.45,-4.7]]){
    camera.position.set(x,y,z);
    camera.lookAt(0,.1,0);
    r.render(scene,camera);
    const {calls,triangles}=r.info.render;
    let changed;
    if(reference){
      const image=await createImageBitmap(await (await fetch(reference[name])).blob());
      ctx.drawImage(image,0,0);
      const old=ctx.getImageData(0,0,900,500).data;
      image.close();
      ctx.drawImage(r.domElement,0,0);
      const next=ctx.getImageData(0,0,900,500).data;
      changed=0;
      for(let i=0;i<next.length;i+=4)
        if(Math.abs(old[i]-next[i])+Math.abs(old[i+1]-next[i+1])+Math.abs(old[i+2]-next[i+2])>45)changed++;
    }
    results.push({name,calls,triangles,changed,png:r.domElement.toDataURL()});
  }
  r.dispose();
  return results;
}

const [manifest,out,before]=process.argv.slice(2);
await mkdir(out,{recursive:true});
await withReplayBrowser(manifest,async tab=>{
  let reference;
  if(before){
    reference={};
    for(const name of ['front','side','rear'])
      reference[name]='data:image/png;base64,'+(await readFile(join(before,name+'.png'))).toString('base64');
  }
  const rows=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(reference)+')');
  for(const {png,...row} of rows){
    console.log(row);
    await writeFile(join(out,row.name+'.png'),Buffer.from(png.split(',')[1],'base64'));
    assert(row.calls<=19 && row.triangles<=6000);
    if(before)assert(row.changed>10000);
  }
});
