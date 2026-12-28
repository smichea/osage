// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {withReplayBrowser} from './recovery-browser.mjs';

// Emit a replacement block for review. During the first pass preserve
// the previous midpoints until the browser has replayed the new knots.
async function tables(knots,midpoints){
  const source=await readFile(new URL('./cygnes-legs.js',import.meta.url),'utf8');
  const start=source.indexOf('const pivotCurves=['),end=source.indexOf('\n];',start);
  assert(start>=0 && end>start);
  const rows=new Map();
  for(const [path,kind,count] of [[knots,'fit',24],[midpoints,'mid',28]]){
    if(!path)continue;
    const before=rows.size;
    for(const line of (await readFile(path,'utf8')).split(/\r?\n/)){
      const match=/^(posture|fit|mid) (\d+) (?:(-?1) )?(\[.*\])$/.exec(line);
      if(!match)continue;
      const [,type,look,sign,data]=match,pose=type==='posture';
      assert(pose || type===kind);
      assert.equal(sign===undefined,pose);
      const values=JSON.parse(data);
      assert.equal(values.length,pose?9:type==='fit'?30:32);
      assert(values.every(Number.isFinite));
      const field=pose?'pose':(sign==='1'?'positive':'negative')+(type==='mid'?'Mid':'');
      const key=look+'/'+field;
      assert(!rows.has(key),'duplicate '+key);
      if(type==='fit')values.unshift(0,0);
      rows.set(key,pose?values:values.map(x=>Math.round(x*1e6)));
    }
    assert.equal(rows.size-before,count,'incomplete '+kind+' log');
  }
  let look;
  const block=source.slice(start,end+3).replace(/\/\/ look (\d+)|\b(pose|positive(?:Mid)?|negative(?:Mid)?):\[[^\]]*\]/g,
    (original,id,field)=>{
      if(id!==undefined){look=id;return original;}
      const key=look+'/'+field,values=rows.get(key);
      if(!values){
        assert(!midpoints && (field.endsWith('Mid') || field==='pose' && ['87','47','70','64'].includes(look)),key);
        return original;
      }
      rows.delete(key);
      if(field==='pose')return 'pose:['+values.join(', ')+']';
      return field+':[\n        '+values.slice(0,16).join(',')+',\n        '+values.slice(16).join(',')+',\n      ]';
    });
  assert.equal(rows.size,0,'unexpected curve');
  console.log(block);
}

async function measure(pin,record,exportRig,calibrate,hz){
  const stride=hz/30,angleStep=8/stride;
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {installDistrictWalkers}=await import('/route/district-walkers.js');
  const {pivotLean,pivotPosture,matchPivot}=await import('/route/cygnes-legs.js');
  const {landmarks}=await import('/route/recovery-view.js');
  const {limbVertices}=await import('/route/recovery-skin.mjs');
  const {bindJointPlayer}=await import('/route/passer-pose.js');
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const camera=new T.PerspectiveCamera(),rows=[];
  camera.position.set(0,2,4);
  const frames=[],trials=[];
  const renderer=record?new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true}):undefined;
  if(renderer){
    renderer.setSize(480,600);
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFShadowMap;
    camera.aspect=.8;
    camera.fov=31;
    camera.position.set(-2.95,1.8,-2.8);
    camera.lookAt(0,.92,0);
    camera.updateProjectionMatrix();
  }
  const choices=calibrate?[false]:[false,true];
  const looks=calibrate&&hz===60?[0n,33n,56n,45n,5n,87n,28n,47n,22n,70n,113n,64n]:calibrate?[0n,33n,56n,45n,5n,28n,22n,113n]:[0n,6n,1n,3n,5n,8n];
  for(const direct of choices){
    const scene=new T.Scene(),errors=[];
    if(renderer){
      scene.background=new T.Color(0xd0e0ed);
      const sun=new T.DirectionalLight(0xffedcd,2.1);
      sun.position.set(-4,7,-2);
      sun.castShadow=true;
      sun.shadow.mapSize.set(1024,1024);
      sun.shadow.normalBias=.008;
      const road=new T.Mesh(new T.PlaneGeometry(60,60),new T.MeshStandardMaterial({color:0x505c68}));
      road.rotation.x=-Math.PI/2;
      road.receiveShadow=true;
      const grid=new T.GridHelper(12,48,0xb7c9d0,0x697580);
      grid.position.y=.001;
      scene.add(road,grid,new T.HemisphereLight(0xffffff,0x939393,2),sun,sun.target);
    }
    let now=0,tick=0n,send;
    const view=installDistrictWalkers({onDistrictWalker:f=>send=f},content,scene,stop.signal,
      e=>errors.push(e),false,false,()=>now,undefined,true,false,direct?bindJointPlayer:undefined);
    for(const shifted of choices)for(const look of looks)for(const sign of [-1,1])for(const fit of calibrate?[true]:[false,true]){
      const id=++tick;
      const origin=shifted?new T.Vector3(-18,1.35,27):new T.Vector3();
      const start=shifted ? -sign*.41 : 0;
      const put=(angle,physical,distance=0)=>{
        const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),start+angle);
        const translation=new T.Vector3(0,0,-distance).applyQuaternion(rotation).add(origin);
        send(id,{look,player:false,tick:++tick,pose:{translation,rotation},physical});
      };
      put(0);
      const slot=new Map(view.recoveryActors()).get(id);
      for(let i=0;i<1000 && !slot.instance;i++){
        if(errors.length)throw Error(errors.join());
        await new Promise(resolve=>setTimeout(resolve,10));
      }
      const {body,root}=slot.instance;
      if(slot.instance.direct!==direct)throw Error('wrong pose sampler');
      const capture=renderer && !shifted && !direct && sign===1 && (hz===60 ? look===8n && fit : look===0n || look===6n);
      if(capture)root.traverse(n=>{if(n.isMesh)n.castShadow=true;});
      const shoes=['l','r'].map(side=>limbVertices(body,'foot_'+side));
      const draw=(rate=30)=>{
        now+=1000/rate;
        view.draw(camera,720);
        scene.updateMatrixWorld(true);
      };
      // A root-only cooldown is sufficient to signal the end of physics.
      put(0,fit?{mode:5,phase:1,parts:[[0,.96,0,0,0,0,1]]}:undefined);
      draw();
      let previous,slip=0,air=0,depth=0,step=0,contact=0;
      const lifts=[0,0],support=[];
      const pelvis=body.getObjectByName('pelvis');
      // Inverse of physicalSkeleton's world-space binding. Use the
      // untouched template for both the rest delta and centre offset.
      const samples=[];
      let parts,posture,match;
      if(exportRig && fit){
        slot.instance.template.updateWorldMatrix(true,true);
        const binding=landmarks.map(([name,centre,q])=>{
          const rest=slot.instance.template.getObjectByName(name);
          const node=body.getObjectByName(name);
          const offset=new T.Vector3(...centre).sub(rest.getWorldPosition(new T.Vector3()));
          const inverse=rest.getWorldQuaternion(new T.Quaternion()).invert();
          return ()=>{
            const delta=node.getWorldQuaternion(new T.Quaternion()).multiply(inverse).normalize();
            const p=node.getWorldPosition(new T.Vector3()).sub(origin).add(offset.clone().applyQuaternion(delta));
            return [...p.toArray(),...delta.multiply(new T.Quaternion(...q)).normalize().toArray()];
          };
        });
        parts=()=>binding.map(read=>read());
        posture=[];
        trials.push({direct,look:Number(look),sign,shifted,samples,posture});
      }
      for(let i=0;i<=16*stride;i++){
        put(sign*i*angleStep*Math.PI/180);
        draw(hz);
        if(capture){
          renderer.render(scene,camera);
          frames.push(renderer.domElement.toDataURL('image/png').split(',')[1]);
        }
        if(root.position.distanceTo(origin)>1e-6)throw Error('moved root');
        const points=shoes.map(shoe=>shoe.map(({mesh,j})=>mesh.getVertexPosition(j,new T.Vector3()).applyMatrix4(mesh.matrixWorld).sub(origin)));
        const gaps=points.map(shoe=>Math.min(...shoe.map(p=>p.y)));
        const hip=pelvis.getWorldPosition(new T.Vector3()).sub(origin);
        const lateral=new T.Vector3(1,0,0).applyQuaternion(root.quaternion);
        const contacts=points.map(shoe=>shoe.filter(p=>p.y<.012)).filter(shoe=>shoe.length);
        const patch=contacts.flat().map(p=>p.dot(lateral));
        support.push({hip,lateral,patch,count:contacts.length});
        if(parts){
          if(i===0){
            posture.push(...pivotPosture(root,pelvis));
            match=matchPivot(posture,slot.instance.look.body);
          }
          // Recover the D-453 counterfactual without changing the displayed
          // skeleton. Undo only the rigid tilt about the first spine joint.
          const spine=body.getObjectByName('spine_01').getWorldPosition(new T.Vector3()).sub(origin);
          const rendered=parts(),raw=rendered.slice();
          const undo=pivotLean(sign*i*angleStep*Math.PI/180,Math.atan2(-lateral.z,lateral.x),match).invert();
          for(const j of [1,2,3,4,5,9,10,11]){
            const p=new T.Vector3().fromArray(rendered[j]).sub(spine).applyQuaternion(undo).add(spine);
            const q=new T.Quaternion().fromArray(rendered[j],3).premultiply(undo).normalize();
            raw[j]=[...p.toArray(),...q.toArray()];
          }
          samples.push({parts:rendered,raw,spine:spine.toArray(),
            feet:contacts.flat().map(p=>[p.x,p.z]),side:[lateral.x,lateral.z]});
        }
        if(Math.min(...gaps)>.012)air++;
        depth=Math.max(depth,-Math.min(...gaps));
        for(const [k,shoe] of points.entries()){
          if(gaps[k]>.025)lifts[k]++;
          if(previous)for(const [j,p] of shoe.entries()){
            const q=previous[k][j];
            step=Math.max(step,p.distanceTo(q));
            if(p.y<.012 && q.y<.012){
              contact++;
              slip=Math.max(slip,Math.hypot(p.x-q.x,p.z-q.z));
            }
          }
        }
        previous=points;
      }
      const misses=[],both=[];
      let hipStep=0;
      for(let i=1;i<support.length;i++){
        const {hip,lateral,patch}=support[i];
        const before=support[i-1].hip;
        hipStep=Math.max(hipStep,hip.distanceTo(before));
        if(!patch.length || i+1===support.length)continue;
        const acceleration=before.clone().add(support[i+1].hip).addScaledVector(hip,-2).multiplyScalar(hz*hz);
        const pressure=hip.dot(lateral)-hip.y*acceleration.dot(lateral)/9.81;
        (support[i].count===1?misses:both).push(Math.max(0,Math.min(...patch)-pressure,pressure-Math.max(...patch)));
      }
      let travel=0,release=0;
      // Use the six interval speeds measured by the fixed patrol oracle.
      // Also replay a stalled stream without sending another pose.
      for(const speed of [.225,.525,.825,1.125,1.375,1.4,...Array(12).fill(1.4)]){
        travel+=speed/30;
        if(sign>0)put(sign*128*Math.PI/180,undefined,travel);
        draw();
        const points=shoes.map(shoe=>shoe.map(({mesh,j})=>mesh.getVertexPosition(j,new T.Vector3()).applyMatrix4(mesh.matrixWorld).sub(origin)));
        for(const [k,shoe] of points.entries())for(const [j,p] of shoe.entries())
          release=Math.max(release,p.distanceTo(previous[k][j]));
        previous=points;
      }
      if(slot.pivot || slot.landingY!==undefined)throw Error('retained pivot');
      rows.push({direct,look:Number(look),sign,fit,slip,depth,air,lifts,step,contact,release,hipStep,misses,both,shifted});
      send(id);
    }
  }
  stop.abort();
  renderer?.dispose();
  return {rows,frames,trials};
}
if(process.argv[2]==='--tables'){
  assert(process.argv.length===4 || process.argv.length===5,'--tables knots.log [midpoints.log]');
  await tables(process.argv[3],process.argv[4]);
}else await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  const calibrate=process.argv.includes('--calibrate');
  const dense=process.argv.includes('--60hz');
  const output=calibrate?undefined:process.argv.slice(3).find(arg=>arg!=='--60hz');
  const destination=process.env.OSAGE_PIVOT_RIG;
  if(calibrate||dense)assert(destination,'set OSAGE_PIVOT_RIG to a separate trial file');
  const args=[pin,Boolean(output),Boolean(destination),calibrate,dense?60:30].map(x=>JSON.stringify(x));
  const {rows,frames,trials}=await tab.evaluate('('+measure.toString()+')('+args.join(',')+')');
  if(calibrate){
    assert.equal(trials.length,dense?24:16);
    await writeFile(destination,JSON.stringify(trials));
    return;
  }
  if(output){
    assert.equal(frames.length,dense?33:68);
    for(const [i,png] of frames.entries())
      await writeFile(output+'/'+i+'.png',Buffer.from(png,'base64'));
  }
  for(const row of rows)console.log(JSON.stringify(row));
  assert.equal(rows.length,96);
  for(const [i,row] of rows.entries())if(row.fit){
    assert.equal(row.misses.length,dense?28:12);
    assert.equal(row.both.length,3);
    if(!dense)assert(Math.max(...row.misses,...row.both)<.001);
    assert(row.hipStep<(dense ? .010:.019));
    assert(row.contact>0 && row.slip<rows[i-1].slip*.25);
    assert(row.step<(dense ? .065:.13) && row.release<(row.sign>0 ? .24 : .06));
    assert(row.air===0 && row.depth<.001 && row.lifts.every(n=>n>0));
  }
  if(destination){
    assert.equal(trials.length,48);
    await writeFile(destination,JSON.stringify(trials));
  }
});
