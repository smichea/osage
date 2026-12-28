// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {shopTrial} from './shop-trial.mjs';

function measure({T,root,scene,camera,renderer,conditions,select,session,wall,outward,render,blocks}){
  const sun=scene.getObjectByName('Grenelle simulated sun');
  const street=[blocks,root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Passy-avenue')];
  const saved=street.map(m=>[m.castShadow,m.receiveShadow,m.material.shadowSide,m.customDepthMaterial]);
  const target=wall.clone().addScaledVector(outward,7);
  camera.position.copy(target).setY(13);
  camera.up.set(0,0,-1);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const ray=new T.Raycaster(),samples=[];
  for(let y=10;y<540;y+=20)for(let x=10;x<960;x+=20){
    ray.setFromCamera(new T.Vector2((x+.5)/480-1,(y+.5)/270-1),camera);
    const hit=ray.intersectObjects(street,false)[0];
    if(hit && hit.face.normal.y>.99 && (Math.abs(hit.point.y+.5)<.015 || Math.abs(hit.point.y+.65)<.015))
      samples.push({point:hit.point,index:4*(y*960+x)});
  }
  let casts=0,disposed=0,depthDisposed=0;
  for(const mesh of street)mesh.onBeforeShadow=()=>casts++;
  const rows=[],shapes=[];
  function capture(tick){
    session.weather={tick:BigInt(tick),tickHz:30};
    conditions.draw(camera);
    casts=0;
    const fresh=render('room');
    const draws=casts;
    conditions.draw(camera);
    const cached=render('room');
    if(casts!==draws || draws!==2 || fresh.calls-cached.calls!==2)throw Error('Shadow updates '+[draws,casts,fresh.calls,cached.calls]);
    if(!fresh.pixels.every((x,i)=>x===cached.pixels[i]))throw Error('Unstable shadow');
    for(const mesh of street)mesh.receiveShadow=false;
    const plain=render('room');
    for(const mesh of street)mesh.receiveShadow=true;
    const direction=sun.position.clone().sub(sun.target.position).normalize();
    const mask=new Set();
    for(let i=0;i<plain.pixels.length;i+=4)
      if(plain.pixels[i+1]-cached.pixels[i+1]>3)mask.add(i);
    const sides=street.map(mesh=>mesh.material.side);
    for(const mesh of street)mesh.material.side=T.DoubleSide;
    let shaded=0,clear=0,miss=0,extra=0;
    for(const {point,index} of samples){
      const hits=[[0,0],[.35,0],[-.35,0],[0,.35],[0,-.35]].map(([x,z])=>{
        ray.set(point.clone().add(new T.Vector3(x,.025,z)),direction);
        return ray.intersectObjects(street,false).length>0;
      });
      if(hits.every(Boolean)){shaded++;if(!mask.has(index))miss++;}
      if(hits.every(hit=>!hit)){clear++;if(mask.has(index))extra++;}
    }
    street.forEach((mesh,i)=>mesh.material.side=sides[i]);
    shapes.push(mask);
    rows.push({tick,draws,eye:cached.calls,changed:mask.size,shaded,clear,miss,extra});
  }
  capture(27000);
  const map=sun.shadow.map;
  blocks.customDepthMaterial.addEventListener('dispose',()=>depthDisposed++);
  map.addEventListener('dispose',()=>disposed++);
  capture(33750);
  capture(40500);
  capture(42300);
  const moved=[...shapes[0]].filter(i=>!shapes[2].has(i)).length+[...shapes[2]].filter(i=>!shapes[0].has(i)).length;
  function reset(){
    if(renderer.shadowMap.enabled || sun.castShadow || street.some((m,i)=>
      m.castShadow!==saved[i][0] || m.receiveShadow!==saved[i][1] || m.material.shadowSide!==saved[i][2] || m.customDepthMaterial!==saved[i][3]))
      throw Error('Street shadow flags leaked');
  }
  camera.position.x+=500;
  conditions.draw(camera);
  reset();
  camera.position.x-=500;
  conditions.draw(camera);
  render('room');
  if(sun.shadow.map!==map)throw Error('Depth target replaced');
  select.value='day';
  select.dispatchEvent(new Event('change'));
  reset();
  return ()=>({rows,moved,disposed,depthDisposed,samples:samples.length,span:sun.shadow.camera.right*2,size:map.width});
}

const result=await shopTrial(process.argv[2],measure,'hours',27000);
console.log(JSON.stringify(result));
assert.equal(result.disposed,1);
assert.equal(result.depthDisposed,1);
assert(result.samples>500);
assert(result.rows.reduce((s,r)=>s+r.miss+r.extra,0)<20);
assert(result.moved>1000);
assert(result.rows.some(row=>row.shaded>50));
for(const row of result.rows){
  assert(row.changed>1000 && row.clear>10);
  assert(row.miss+row.extra<.05*(row.shaded+row.clear));
}
