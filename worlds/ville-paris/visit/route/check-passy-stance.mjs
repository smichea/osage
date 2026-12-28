// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,motion,direct){
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {installDistrictWalkers}=await import('/route/district-walkers.js');
  const {crossingStance}=await import('/route/passy-stance.js');
  const {limbVertices}=await import('/route/recovery-skin.mjs');
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const route=await content.json('route'),contact=await content.json('contact');
  const stance=crossingStance(route,contact);
  const road=contact.shapes.find(s=>s.name==='collider/passy-avenue');
  const a=route.passy_walk_xz[3],b=route.passy_walk_xz[4];
  const start=new T.Vector3(a[0],0,a[1]),direction=new T.Vector3(b[0],0,b[1]).sub(start).normalize();
  const ray=new T.Ray(new T.Vector3(),new T.Vector3(0,-1,0)),hit=new T.Vector3(),triangles=[];
  const point=i=>new T.Vector3().fromArray(road.positions,3*road.indices[i]);
  for(let i=0;i<road.indices.length;i+=3){
    const tri=[point(i),point(i+1),point(i+2)];
    const box=new T.Box3().setFromPoints(tri);
    if(box.distanceToPoint(start)<14)triangles.push({tri,box});
  }
  function floor(p){
    ray.origin.set(p.x,1,p.z);
    for(const {tri,box} of triangles){
      if(p.x<box.min.x || p.x>box.max.x || p.z<box.min.z || p.z>box.max.z)continue;
      if(ray.intersectTriangle(...tri,false,hit))return hit.y;
    }
    throw Error('missing support');
  }
  const camera=new T.PerspectiveCamera(),scene=new T.Scene(),errors=[];
  camera.position.copy(start).add(new T.Vector3(0,2,4));
  let now=0,tick=0n,send;
  const bind=direct?(await import("/route/passer-pose.js")).bindJointPlayer:undefined;
  const view=installDistrictWalkers({onDistrictWalker:f=>send=f},content,scene,stop.signal,
    e=>errors.push(e),false,false,()=>now,undefined,true,false,bind);
  const shadows=scene.getObjectByName('district-walker-contact-shadows');
  const matrix=new T.Matrix4(),v=new T.Vector3(),rows=[];
  for(const look of [0n,6n]){
    const id=look+1n;
    function put(at,sign,lateral=0){
      const translation=start.clone().addScaledVector(direction,at);
      translation.x+=lateral*direction.z;
      translation.z-=lateral*direction.x;
      translation.y=floor(translation);
      const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(-sign*direction.x,-sign*direction.z));
      send(id,{look,player:false,tick:++tick,pose:{translation,rotation}});
    }
    put(1,1);
    const slot=new Map(view.recoveryActors()).get(id);
    for(let i=0;i<1000 && !slot.instance;i++){
      if(errors.length)throw Error(errors.join());
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    if(slot.instance.direct!==direct)throw Error('wrong pose sampler');
    const soles=['l','r'].map(side=>limbVertices(slot.instance.body,'foot_'+side));
    function draw(){
      now+=1000/30;
      view.draw(camera,720);
      scene.updateMatrixWorld(true);
      return soles.map(shoe=>{
        let min=Infinity;
        for(const {mesh,j} of shoe){
          mesh.getVertexPosition(j,v).applyMatrix4(mesh.matrixWorld);
          min=Math.min(min,v.y-floor(v));
        }
        return min;
      });
    }
    if(motion){
      view.setCrossing(stance);
      const pelvis=slot.instance.body.getObjectByName('pelvis');
      const joints=['foot_l','foot_r','hand_l','hand_r'].map(n=>slot.instance.body.getObjectByName(n));
      for(const sign of [-1,1])for(const offset of [0,4,8,12]){
        let previous,previousFeet,ankle=0,wrist=0,slip=0,depth=0,settled=0,peak=0;
        let priorHip,hipStep=0,air=0;
        const support=[];
        const stopAt=26+offset,restart=stopAt+21;
        const target=sign===1?5.79:9.21;
        for(let i=0;i<restart+16;i++){
          const travel=(Math.min(0,i-stopAt+1)+Math.max(0,i-restart+1))*sign*1.4/30;
          put(target+travel,sign);
          const gaps=draw();
          const hip=pelvis.getWorldPosition(new T.Vector3());
          const positions=joints.map(j=>j.getWorldPosition(new T.Vector3()));
          const points=soles.map(shoe=>shoe.map(({mesh,j})=>mesh.getVertexPosition(j,new T.Vector3()).applyMatrix4(mesh.matrixWorld)));
          if(i>=stopAt && i<restart+9){
            if(i<restart){
              hipStep=Math.max(hipStep,hip.distanceTo(priorHip));
              const contact=points.map(shoe=>shoe.filter(p=>p.y-floor(p)<.012));
              const planted=contact.filter(sole=>sole.length);
              if(!planted.length)air++;
              if(planted.length===1){
                const offsets=planted[0].map(p=>(p.x-hip.x)*direction.z-(p.z-hip.z)*direction.x);
                support.push(Math.max(0,Math.min(...offsets),-Math.max(...offsets)));
              }
            }
            const jumps=positions.map((p,j)=>p.distanceTo(previous[j]));
            if(i===stopAt || i===restart){
              ankle=Math.max(ankle,...jumps.slice(0,2));
              wrist=Math.max(wrist,...jumps.slice(2));
            }
            peak=Math.max(peak,...jumps.slice(0,2));
            depth=Math.max(depth,...gaps.map(g=>-g));
            if(i>=restart-4 && i<restart)settled=Math.max(settled,...gaps.map(Math.abs));
            for(const [k,shoe] of points.entries())for(const [j,p] of shoe.entries()){
              const prior=previousFeet[k][j];
              if(p.y-floor(p)<.012 && prior.y-floor(prior)<.012)
                slip=Math.max(slip,Math.hypot(p.x-prior.x,p.z-prior.z));
            }
          }
          priorHip=hip;
          previous=positions;
          previousFeet=points;
        }
        rows.push({look:Number(look),sign,offset,ankle,wrist,peak,slip,depth,settled,hipStep,air,support});
      }
      send(id);
      continue;
    }
    for(const at of [.96,5.79,9.21,10.36])for(const sign of [-1,1]){
      view.setCrossing(undefined);
      put(at,sign);
      put(at,sign);
      const before=draw();
      view.setCrossing(stance);
      const after=draw();
      const pads=[];
      for(let j=0;j<shadows.count;j++){
        shadows.getMatrixAt(j,matrix);
        v.setFromMatrixPosition(matrix);
        pads.push(v.y-floor(v));
      }
      put(at+.04,sign);
      draw();
      if(!slot.stance.active)throw Error('lost foot fit at restart');
      put(5.79,sign,.95);
      draw();
      rows.push({look:Number(look),at,sign,before,after,pads,released:!slot.stance?.active});
    }
    send(id);
  }
  stop.abort();
  return rows;
}
await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  const motion=process.argv.includes('--motion'),direct=process.argv.includes('--direct');
  const rows=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+motion+','+direct+')');
  for(const row of rows)console.log(JSON.stringify(row));
  assert.equal(rows.length,16);
  if(motion){
    const worst=Object.fromEntries(['ankle','wrist','peak','slip','depth','settled'].map(k=>[k,Math.max(...rows.map(r=>r[k]))]));
    const distances=rows.flatMap(row=>row.support);
    const balance={mean:distances.reduce((a,b)=>a+b,0)/distances.length,max:Math.max(...distances),
      single:distances.length,air:rows.reduce((n,r)=>n+r.air,0),hipStep:Math.max(...rows.map(r=>r.hipStep))};
    console.log('worst',JSON.stringify(worst));
    console.log('balance',JSON.stringify(balance));
    // D-425 measured 117.89 mm over 208 single-support samples.
    assert(balance.single>=208 && balance.air===0);
    assert(balance.mean<.11789*.85 && balance.max<.259 && balance.hipStep<.032);
    assert(worst.ankle<.05 && worst.wrist<.09 && worst.peak<.2);
    assert(worst.slip<.02 && worst.depth<.001 && worst.settled<.015);
    return;
  }
  assert(rows.some(r=>r.before.some(g=>Math.abs(g)>.03)));
  for(const row of rows){
    assert(row.after.every(g=>Math.abs(g)<.015));
    assert(row.released);
    assert.equal(row.pads.length,2);
    assert(row.pads.every(g=>Math.abs(g-.006)<.001));
  }
});
