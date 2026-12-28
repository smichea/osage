// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Render an exported 60 Hz lateral trial through the software visit browser.
import {withReplayBrowser} from './recovery-browser.mjs';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';

async function setup(shapes,frames,rounded){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(imports);
  const T=await import('three');
  const {RoundedBoxGeometry}=await import(URL.createObjectURL(new Blob([rounded],{type:'text/javascript'})));
  const {roadBody}=await import('/route/road-body.js');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(33,16/9,.05,30);
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(960,540);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFShadowMap;
  scene.background=new T.Color(0xb9c9d2);
  scene.fog=new T.Fog(0xb9c9d2,5,16);
  const sun=new T.DirectionalLight(0xffeed9,3);
  sun.position.set(5,7,3);
  sun.castShadow=true;
  sun.shadow.mapSize.set(1024,1024);
  Object.assign(sun.shadow.camera,{left:-3,right:3,bottom:-3,top:3,near:1,far:16});
  sun.shadow.normalBias=.002;
  sun.shadow.bias=-.00015;
  scene.add(sun,new T.HemisphereLight(0xe4f0ff,0xb3a396,1.65));
  const {car}=roadBody();
  scene.add(car);
  car.visible=true;
  const finish=(color,metalness=.1)=>new T.MeshStandardMaterial({color,metalness,roughness:.55});
  const dark=finish(0x1d2632),gold=finish(0xf19c20),steel=finish(0x869398,.55);
  const lamp=new T.MeshBasicMaterial({color:0xb6ffff});
  function mesh(parent,geometry,mat,x=0,y=0,z=0){
    const node=new T.Mesh(geometry,mat);
    node.position.set(x,y,z);
    parent.add(node);
    return node;
  }
  const box=(parent,w,h,d,r,mat,...pos)=>mesh(parent,new RoundedBoxGeometry(w,h,d,2,r),mat,...pos);
  const road=finish(0x606465,0);
  const noise=new Uint8Array(256*256*4);
  let seed=48;
  for(let i=0;i<noise.length;i+=4){
    seed=Math.imul(seed,1664525)+1013904223|0;
    noise.fill(175+(seed>>>26),i,i+3);
    noise[i+3]=255;
  }
  road.map=new T.DataTexture(noise,256,256);
  road.map.wrapS=road.map.wrapT=T.RepeatWrapping;
  road.map.repeat.set(28,28);
  road.map.needsUpdate=true;
  const ground=mesh(scene,new T.PlaneGeometry(34,34),road);
  ground.rotation.x=-Math.PI/2;
  const stripe=finish(0xdcd6c4,0);
  for(let i=-6;i<=6;i++)mesh(scene,new T.BoxGeometry(.07,.001,.7),stripe,2.1,0,i*1.6);
  const nodes=shapes.map(([radius,half],i)=>{
    const node=new T.Group();
    scene.add(node);
    if(i===0){
      // Bind Y runs down the length of the trunk. Negative local Z is up.
      box(node,.30,.90,.24,.065,dark);
      box(node,.31,.76,.14,.05,gold,0,0,-.077);
      box(node,.255,.132,.16,.04,dark,0,.427,-.015);
      for(const x of [-.076,.076])mesh(node,new T.CylinderGeometry(.026,.026,.008,20),lamp,x,.495,-.04);
      for(let j=0;j<6;j++)box(node,.16,.012,.008,.003,dark,0,-.28+j*.035,-.148);
      for(const x of [-.155,.155])for(const y of [-.31,.31]){
        mesh(node,new T.CylinderGeometry(.076,.076,.084,24).rotateZ(Math.PI/2),dark,x,y);
        mesh(node,new T.CylinderGeometry(.047,.047,.09,24).rotateZ(Math.PI/2),steel,x,y);
      }
    }else{
      const length=2*(half+radius);
      const upper=i%2===1;
      box(node,upper ? .076 : .058,length,upper ? .09 : .055,.022,dark);
      box(node,upper ? .083 : .064,length*.57,upper ? .095 : .061,.017,upper?gold:steel);
      if(upper){
        mesh(node,new T.CylinderGeometry(.056,.056,.104,24).rotateZ(Math.PI/2),dark,0,length/2);
        mesh(node,new T.CylinderGeometry(.033,.033,.108,24).rotateZ(Math.PI/2),steel,0,length/2);
      }else mesh(node,new T.SphereGeometry(radius,20,12),dark,0,half);
    }
    return node;
  });
  scene.traverse(n=>{if(n.isMesh){n.castShadow=n!==ground;n.receiveShadow=true;}});
  const place=(node,[pos,rot])=>{node.position.fromArray(pos);node.quaternion.fromArray(rot).normalize();};
  const lift=frames.findIndex(f=>f[0]==='rise');
  const walk=frames.findIndex(f=>f[0]==='crawl');
  window.draw=i=>{
    const [,vehicle,parts]=frames[i];
    place(car,vehicle);
    nodes.forEach((node,j)=>place(node,parts[j]));
    const move=T.MathUtils.smoothstep(i,lift-25,walk+65);
    const follow=T.MathUtils.smoothstep(i,walk,frames.length-1);
    camera.position.set(3.96-.95*move,1.24-.38*move,1.35-.32*move+.28*follow);
    camera.lookAt(1.33-.02*move,.37+.025*move,-.16+.33*follow);
    camera.updateMatrixWorld();
    for(const node of nodes){
      const p=node.position.clone().project(camera);
      if(Math.max(Math.abs(p.x),Math.abs(p.y),Math.abs(p.z))>=1)throw Error('cropped pose '+i);
    }
    renderer.render(scene,camera);
    return renderer.domElement.toDataURL('image/jpeg',.95).split(',')[1];
  };
  return [lift,walk];
}

const [manifest,trace,output,...samples]=process.argv.slice(2);
const rounded=await readFile(new URL(import.meta.resolve('three/addons/geometries/RoundedBoxGeometry.js')),'utf8');
const [shapes,frames]=JSON.parse(await readFile(trace,'utf8'));
assert.equal(shapes.length,9);
assert(frames.every(f=>f[2].length===9));
await mkdir(output,{recursive:true});
await withReplayBrowser(manifest,async tab=>{
  const [lift,walk]=await tab.evaluate('('+setup.toString()+')('+JSON.stringify(shapes)+','+JSON.stringify(frames)+','+JSON.stringify(rounded)+')');
  assert(lift>0 && walk===lift+150);
  console.log({lift,walk,frames:frames.length});
  const ticks=samples.length?samples.map(Number):Array.from({length:Math.ceil(frames.length/2)},(_,i)=>i*2);
  for(const tick of ticks){
    const data=await tab.evaluate('window.draw('+tick+')');
    await writeFile(join(output,String(tick/2).padStart(4,'0')+'.jpg'),Buffer.from(data,'base64'));
  }
});
