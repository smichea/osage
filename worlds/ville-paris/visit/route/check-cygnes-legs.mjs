// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,hz,turn,district,crowd,peers,approach,reads){
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{'@dimforge/rapier3d-compat':'/rapier/rapier.es.js',three:'/three/build/three.module.js','three/addons/':'/three/examples/jsm/'}});
  document.head.append(map);
  const T=await import('three');
  const {openContent}=await import('/route/content.js');
  const {localWalker}=await import('/route/district-walkers.js');
  const {limbVertices}=await import('/route/recovery-skin.mjs');
  const {islandStairs}=await import('/route/cygnes-stairs.js');
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const shape=(await content.json('contact')).shapes.find(s=>s.name==='collider/cygnes');
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(shape.positions,3));
  geo.setIndex(shape.indices);
  geo.computeVertexNormals();
  if(!islandStairs(geo))throw Error('missing stairs');
  const stairs=new T.Mesh(geo),ray=new T.Raycaster();
  ray.ray.direction.set(0,-1,0);
  const p=new T.Vector3(),hit=new T.Vector3();
  const point=i=>new T.Vector3().fromBufferAttribute(geo.attributes.position,i);
  // Bin the rendered triangles along the flight for independent vertical rays.
  const bins=new Map(),index=geo.index.array;
  const station=v=>Math.floor(4*(v.z-v.x));
  for(let i=0;i<index.length;i+=3){
    const tri=[point(index[i]),point(index[i+1]),point(index[i+2])],span=tri.map(station);
    for(let n=Math.min(...span);n<=Math.max(...span);n++){
      if(!bins.has(n))bins.set(n,[]);
      bins.get(n).push(tri);
    }
  }
  function height(v){
    ray.ray.origin.copy(v);ray.ray.origin.y+=2;
    let y=-Infinity;
    for(const [a,b,c] of bins.get(station(v))??[]){
      if(ray.ray.intersectTriangle(a,b,c,true,hit))y=Math.max(y,hit.y);
    }
    if(!Number.isFinite(y))throw Error('outside stair footprint');
    return y;
  }
  // Check all edge intersections in plan, independently of the
  // solver's lip planes. Include the two bevel triangles and diagonals.
  function shoeEdges(vertices){
    const edges=[];
    for(const mesh of new Set(vertices.map(v=>v.mesh))){
      const lookup=new Map(vertices.filter(v=>v.mesh===mesh).map(v=>[v.j,v]));
      const seen=new Set(),geo=mesh.geometry,idx=geo.index;
      const {start,count}=geo.drawRange;
      const end=Math.min(start+count,idx?.count??geo.attributes.position.count);
      for(let j=start;j<end;j+=3){
        const face=[j,j+1,j+2].map(n=>lookup.get(idx?idx.getX(n):n));
        if(!face.every(Boolean))continue;
        for(let i=0;i<3;i++){
          const a=face[i],b=face[(i+1)%3];
          const key=Math.min(a.j,b.j)+':'+Math.max(a.j,b.j);
          if(seen.has(key))continue;
          seen.add(key);
          edges.push([a,b]);
        }
      }
    }
    return edges;
  }
  function edgeGap(edges){
    let gap=Infinity;
    for(const [a,b] of edges){
      const u=a.world,v=b.world,dx=v.x-u.x,dz=v.z-u.z;
      const lo=Math.min(station(u),station(v)),hi=Math.max(station(u),station(v));
      for(let n=lo;n<=hi;n++)for(const tri of bins.get(n)??[]){
        if(Math.min(u.y,v.y)>Math.max(tri[0].y,tri[1].y,tri[2].y)+.03)continue;
        for(let j=0;j<3;j++){
          const c=tri[j],d=tri[(j+1)%3],ex=d.x-c.x,ez=d.z-c.z;
          const det=dx*ez-dz*ex;
          if(Math.abs(det)<1e-14)continue;
          const t=((c.x-u.x)*ez-(c.z-u.z)*ex)/det;
          if(t<0 || t>1)continue;
          const k=((c.x-u.x)*dz-(c.z-u.z)*dx)/det;
          if(k<0 || k>1)continue;
          gap=Math.min(gap,u.y+t*(v.y-u.y)-c.y-k*(d.y-c.y));
        }
      }
    }
    return gap;
  }
  const start=point(0).lerp(point(5),.5),end=point(1).lerp(point(2),.5);
  const ramp=new T.Mesh(new T.BufferGeometry().setAttribute('position',
    new T.Float32BufferAttribute(shape.positions.slice(0,18),3)));
  const rows=[];
  if(district){
    const {installDistrictWalkers}=await import('/route/district-walkers.js');
    const {stairFlight}=await import('/route/cygnes-legs.js');
    const camera=new T.PerspectiveCamera(),errors=[];
    let now=0,tick=0n;
    const views=[false,true].map(fitted=>{
      const scene=new T.Scene();
      let publish;
      const view=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,stop.signal,
        e=>errors.push(e),false,false,()=>now);
      const flight=fitted?stairFlight(stairs):undefined;
      if(fitted)view.setStairs(flight);
      return {view,scene,publish,flight};
    });
    const actors=peers?peers.map(({actor,other,frames})=>({
      observer:actor,id:BigInt(other),player:true,look:BigInt(frames[0].look),frames
    })):[0n,6n].flatMap(look=>[true,false].map(player=>({look,player,id:look+BigInt(player)})));
    if(crowd)for(let i=4;i<16;i++)actors.push({...actors[i%4],id:BigInt(i+10)});
    function send(translation,rotation,physical){
      tick++;
      for(const {publish} of views)for(const {look,player,id} of actors)
        publish(id,{look,player,regional:player,tick,physical,pose:{translation,rotation}});
    }
    const outside=end.clone().addScaledVector(end.clone().sub(start),.3);
    send(outside);
    const slots=views.map(({view})=>new Map(view.recoveryActors()));
    for(let i=0;i<1000 && slots.some(group=>[...group.values()].some(s=>!s.instance));i++){
      if(errors.length)throw Error(errors.join());
      await new Promise(resolve=>setTimeout(resolve,10));
    }
    for(const actor of actors){
      actor.pair=slots.map(group=>group.get(actor.id));
      if(crowd)continue;
      actor.skins=actor.pair.map(({instance})=>['l','r'].map(side=>limbVertices(instance.body,'foot_'+side)));
      actor.edges=actor.skins.map(shoes=>shoes.map(shoeEdges));
    }
    if(crowd){
      // Instrument a separate process so method wrappers never affect
      // the reported CPU trials. The clones already exist at this point.
      let weightReads=0;
      const staticShoes=[];
      if(reads){
        // Count each template independently before installing counters.
        const templates=new Set(actors.map(({pair})=>pair[1].instance.template));
        for(const body of templates){
          const vertices=['foot_l','foot_r'].flatMap(name=>limbVertices(body,name));
          staticShoes.push(vertices.filter(v=>!v.mesh.geometry.morphAttributes.position?.length).length);
        }
        const weights=new Set(),geometries=new Set();
        for(const {pair} of actors)pair[1].instance.template.traverse(mesh=>{
          if(!mesh.isSkinnedMesh || geometries.has(mesh.geometry))return;
          geometries.add(mesh.geometry);
          const {skinIndex,skinWeight}=mesh.geometry.attributes;
          if(reads==='interleaved' && !skinIndex.isInterleavedBufferAttribute){
            const buffer=new T.InterleavedBuffer(skinIndex.array,skinIndex.itemSize);
            mesh.geometry.setAttribute('skinIndex',new T.InterleavedBufferAttribute(
              buffer,skinIndex.itemSize,0,skinIndex.normalized));
          }
          if(weights.has(skinWeight))return;
          weights.add(skinWeight);
          const component=skinWeight.getComponent.bind(skinWeight);
          skinWeight.getComponent=(index,k)=>{weightReads++;return component(index,k);};
        });
      }
      // Four lanes of four people. Alternate the order of the fitted
      // and control draws to distribute warm-up and collection costs.
      const timings=[[],[]],first=[],frames=180,warm=30;
      const entryCosts=[0,0],action=[0,0],sample=[0,0],calls=[0,0];
      const profile=[0,1].map(i=>(_player,_skip,count,elapsed,setup=0)=>{
        calls[i]+=count;
        sample[i]+=elapsed;
        action[i]+=setup;
      });
      const binds=[],flight=views[1].flight,bind=flight.bind;
      flight.bind=(...args)=>{
        const start=performance.now(),legs=bind(...args);
        binds.push(performance.now()-start);
        return legs;
      };
      const poses=new Float64Array(frames*actors.length*7*16);
      const joints=actors.map(({pair})=>['pelvis','thigh_l','calf_l','foot_l','thigh_r','calf_r','foot_r']
        .map(name=>pair[1].instance.body.getObjectByName(name)));
      let cursor=0;
      const delta=end.clone().sub(start).setY(0).normalize(),side=new T.Vector3(-delta.z,0,delta.x);
      const rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(-delta.x,-delta.z));
      const length=Math.hypot(start.x-end.x,start.z-end.z);
      camera.position.copy(start).add(new T.Vector3(0,2,0));
      camera.lookAt(end);
      const entry=new Float64Array(warm*actors.length*7*16),jobs=[];
      let prepared=0;
      if(approach){
        if(approach==='cold')flight.approach=undefined;
        const request=window.requestIdleCallback.bind(window);
        window.requestIdleCallback=callback=>request(deadline=>{
          if(approach==='interrupted'){
            // No spare time until the last offer. Allow one scan chunk
            // and then require ordinary first entry to finish the job.
            let polls=0;
            callback({timeRemaining:()=>jobs.length===31 && !polls++?8:0});
            jobs.push({cost:0,available:0});
            return;
          }
          const before=performance.now(),available=deadline.timeRemaining();
          callback(deadline);
          jobs.push({cost:performance.now()-before,available});
        });
        // Both profiles draw the same 32 approach poses at the top.
        // Yield until the browser has offered an idle period per draw.
        tick+=10000n;
        for(let i=0;i<32;i++){
          const feet=start.clone().addScaledVector(delta,-3+i/20);
          send(feet,rotation);
          draw(feet);
          await new Promise(resolve=>request(resolve));
          checkRestored();
          if(actors.some(({pair})=>pair[1].legs?.active))throw Error('early stair fit');
          if(binds.length-prepared>1)throw Error('multiple bindings per opportunity');
          prepared=binds.length;
        }
        window.requestIdleCallback=request;
        if(approach==='interrupted' && jobs.length!==32)throw Error('missing interrupted scan');
      }
      tick+=10000n;
      for(let frame=0;frame<frames+warm;frame++){
        if(frame%2===0){
          tick++;
          for(const [i,{id,player,look}] of actors.entries()){
            const metres=2+Math.floor(i/4)*1.25+frame*1.65/60;
            const translation=start.clone().lerp(end,metres/length).addScaledVector(side,(i%4-1.5)*.62);
            ray.ray.origin.copy(translation);ray.ray.origin.y+=1;
            translation.y=ray.intersectObject(ramp)[0].point.y+.008;
            for(const {publish} of views)publish(id,{look,player,regional:player,tick,pose:{translation,rotation}});
          }
        }
        for(const index of [frame%2,1-frame%2]){
          const {view,scene}=views[index],begin=performance.now();
          view.draw(camera,1080,undefined,frame===0?profile[index]:undefined);
          scene.updateMatrixWorld(true);
          const elapsed=performance.now()-begin;
          if(!frame)first[index]=elapsed;
          if(frame<warm)entryCosts[index]+=elapsed;
          if(frame>=warm)timings[index].push(elapsed);
        }
        now+=1000/60;
        if(frame<warm){
          let offset=frame*actors.length*7*16;
          for(const bones of joints)for(const bone of bones){
            bone.matrixWorld.toArray(entry,offset);
            offset+=16;
          }
        }
        if(frame>=warm){
          for(const [i,bones] of joints.entries()){
            const slot=actors[i].pair[1];
            if(!slot.legs || !views[1].flight.contains(slot.instance.root.position) || slot.instance.lod!=='full' || slot.clip!=='Walk_Loop')throw Error('missing crowd solve');
            for(const bone of bones){
              bone.matrixWorld.toArray(poses,cursor);
              cursor+=16;
            }
          }
        }
      }
      // Leave the flight for a draw, then present the same rigs back
      // on it. Measure the warm return separately from initial binding.
      const back=start.clone().lerp(end,.5),reentry=[];
      ray.ray.origin.copy(back);ray.ray.origin.y+=1;
      back.y=ray.intersectObject(ramp)[0].point.y+.008;
      for(const feet of [outside,back]){
        tick+=10000n;
        send(feet,rotation);
        for(const [index,{view,scene}] of views.entries()){
          const begin=performance.now();
          view.draw(camera,1080);
          scene.updateMatrixWorld(true);
          reentry[index]=performance.now()-begin;
        }
        now+=1000/60;
        if(feet===outside)checkRestored();
        for(const {pair} of actors){
          if(feet===back){
            const [plain,fitted]=pair.map(slot=>slot.instance.body.getObjectByName('foot_l').getWorldPosition(new T.Vector3()));
            if(plain.distanceTo(fitted)<1e-5)throw Error('missing fit on re-entry');
          }
          if(flight.contains(pair[1].instance.root.position)!==(feet===back))throw Error('wrong stair occupancy');
        }
      }
      if(binds.length!==actors.length)throw Error('unexpected number of stair bindings');
      if(errors.length || !poses.every(Number.isFinite))throw Error(errors.join() || 'invalid matrices');
      const entryDigest=await crypto.subtle.digest('SHA-256',entry);
      const entryHash=Array.from(new Uint8Array(entryDigest),n=>n.toString(16).padStart(2,'0')).join('');
      const digest=await crypto.subtle.digest('SHA-256',poses);
      const hash=Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
      stop.abort();
      return timings.map((times,i)=>{
        times.sort((a,b)=>a-b);
        return {fitted:Boolean(i),actors:actors.length,frames,
          ...(i && reads && {reads,weightReads,staticShoes}),
          ...(i && {entryHash,prepared,idleMs:jobs.reduce((sum,j)=>sum+j.cost,0),
            longest:Math.max(0,...jobs.map(j=>j.cost)),overruns:jobs.filter(j=>j.cost>j.available).length}),
          first:first[i],firstAction:action[i],firstSample:sample[i],evaluated:calls[i],
          first30:entryCosts[i],total:entryCosts[i]+times.reduce((a,b)=>a+b),reentry:reentry[i],bind:i?binds.reduce((a,b)=>a+b):0,p50:times[89],p95:times[170],
          mean:times.reduce((a,b)=>a+b)/frames,hash:i?hash:undefined};
      });
    }
    function draw(feet){
      camera.position.copy(feet).add(new T.Vector3(0,1.5,2));
      camera.lookAt(feet);
      for(const {view,scene} of views){
        view.draw(camera,1080);
        scene.updateMatrixWorld(true);
      }
      now+=1000/hz;
      for(const {pair:[control,fitted]} of actors){
        if(control.instance.root.position.distanceTo(fitted.instance.root.position)>1e-7 ||
           !control.instance.root.quaternion.equals(fitted.instance.root.quaternion) ||
           control.clip!==fitted.clip || control.instance.actionTime!==fitted.instance.actionTime)
          throw Error('district travel or playback changed');
      }
    }
    function checkRestored(){
      if(views[1].view.stairSun(camera))throw Error('stale district sun caster');
      for(const {pair:[control,fitted]} of actors){
        for(const name of ['pelvis','neck_01','foot_l','foot_r']){
          const world=slot=>slot.instance.body.getObjectByName(name).getWorldPosition(new T.Vector3());
          if(world(control).distanceTo(world(fitted))>1e-5)throw Error('district fit leaked');
        }
      }
    }
    function measureShoes({skins,pair,edges},row,idle){
      if(!pair[1].legs)throw Error('no district binding');
      const gaps=[];
      let support=Infinity,rawSupport=Infinity;
      for(const [role,shoes] of skins.entries())for(const [side,shoe] of shoes.entries()){
        let gap=Infinity;
        for(const v of shoe){
          v.mesh.getVertexPosition(v.j,p).applyMatrix4(v.mesh.matrixWorld);
          (v.world??=new T.Vector3()).copy(p);
          gap=Math.min(gap,p.y-height(p));
        }
        if(role){
          row.after=Math.max(row.after,-gap);
          const lip=edgeGap(edges[role][side]);
          row.edgeDepth=Math.max(row.edgeDepth,-lip);
          support=Math.min(support,gap,lip);
          gaps.push(Math.min(gap,lip));
          if(idle)row.gap=Math.max(row.gap,gap);
        }else{
          row.before=Math.max(row.before,-gap);
          rawSupport=Math.min(rawSupport,gap,edgeGap(edges[role][side]));
        }
      }
      if(peers && pair[1].clip==='Walk_Loop'){
        row.clearance=Math.max(row.clearance,support);
        if(support>.02)row.air++;
        if(rawSupport>.02)row.rawAir++;
        const side=new T.Vector3(end.z-start.z,0,start.x-end.x).normalize();
        const lateral=(slot,name)=>slot.instance.body.getObjectByName(name).getWorldPosition(p).dot(side);
        const delta=name=>lateral(pair[1],name)-lateral(pair[0],name);
        const shift=delta('pelvis'),lean=delta('neck_01')-shift;
        row.peakShift=Math.max(row.peakShift,Math.abs(shift));
        row.peakLean=Math.max(row.peakLean,Math.abs(lean));
        if(support<=.02 && Math.max(...gaps)>.04){
          const foot=lateral(pair[1],gaps[0]<gaps[1]?'ball_l':'ball_r');
          row.single++;
          for(const [name,raw,fit] of [['pelvis','hip0','hip'],['neck_01','neck0','neck']]){
            row[raw]+=Math.abs(foot-lateral(pair[0],name));
            row[fit]+=Math.abs(foot-lateral(pair[1],name));
          }
        }
      }
      for(const name of ['foot_l','foot_r']){
        const [a,b]=pair.map(slot=>slot.instance.body.getObjectByName(name).getWorldQuaternion(new T.Quaternion()).normalize());
        row.angle=Math.max(row.angle,a.angleTo(b));
      }
      row.samples++;
    }
    if(peers){
      const axis=end.clone().sub(start).setY(0);
      const station=p=>axis.dot(new T.Vector3().subVectors(p,start))/axis.lengthSq();
      for(const actor of actors){
        actor.packets=new Map(actor.frames.map(frame=>[Number(frame.tick),frame]));
        actor.turn=Number(actor.frames.reduce((a,b)=>a.translation.y<b.translation.y?a:b).tick);
        actor.directions=[1,-1].map(direction=>({observer:actor.observer,direction,hz,
          single:0,hip:0,hip0:0,neck:0,neck0:0,peakShift:0,peakLean:0,
          samples:0,walk:0,run:0,air:0,rawAir:0,clearance:0,shadows:0,missing:0,landings:0,before:0,after:0,edgeDepth:0,angle:0}));
        rows.push(...actor.directions);
      }
      const first=Math.min(...actors.map(a=>Number(a.frames[0].tick)));
      const last=Math.max(...actors.map(a=>Number(a.frames.at(-1).tick)));
      const eye=new T.Vector3();
      for(let stamp=first;stamp<=last;stamp++){
        for(const actor of actors){
          const frame=actor.packets.get(stamp);
          if(!frame)continue;
          const {translation,rotation,landing}=frame;
          eye.copy(translation);
          const id=actor.id;
          for(const {publish,view} of views){
            if(landing)view.land(id,{...landing,tick:BigInt(landing.tick)});
            publish(id,{look:actor.look,player:true,regional:true,tick:BigInt(stamp),pose:{translation,rotation}});
          }
          if(landing && station(translation)>.13 && station(translation)<.87 && views[1].flight.contains(translation))
            actor.directions[Number(stamp>actor.turn)].landings++;
        }
        for(let i=0;i<hz/30;i++){
          draw(eye);
          for(const actor of actors){
            const fitted=actor.pair[1],feet=fitted.instance.root.position;
            const t=station(feet);
            if(t<=.13 || t>=.87)continue;
            const lateral=Math.abs((feet.x-start.x)*axis.z-(feet.z-start.z)*axis.x)/axis.length();
            if(lateral>1.5)continue;
            if(!views[1].flight.contains(feet))throw Error('missing flight on recorded route');
            const row=actor.directions[Number(stamp>actor.turn)];
            if(fitted.clip==='Walk_Loop')row.walk++;
            if(fitted.clip==='Jog_Fwd_Loop')row.run++;
            measureShoes(actor,row,false);
            let count=0;
            fitted.legs.shadows((x,y,z,yaw,width,length)=>{
              count++;
              for(let j=0;j<16;j++){
                const angle=j*Math.PI/8;
                p.set(x+width*Math.cos(angle),y,z+length*Math.sin(angle));
                if(Math.abs(y-height(p)-.006)>.0001)throw Error('shadow crosses a tread');
              }
            });
            row.shadows+=count;
            if(!count && fitted.clip==='Walk_Loop')row.missing++;
          }
        }
      }
      stop.abort();
      if(errors.length)throw Error(errors.join());
      return rows;
    }
    for(const direction of [1,-1])for(const speed of [0,1.65,4]){
      // Large tick gaps keep the passer velocity below the idle
      // threshold across independent placements and teleports.
      tick+=10000n;
      send(outside);
      draw(outside);
      checkRestored();
      for(const actor of actors){
        const fitted=actor.pair[1];
        actor.row={player:actor.player,body:fitted.instance.look.body,direction,speed,hz,
          samples:0,before:0,after:0,edgeDepth:0,gap:0,angle:0};
        rows.push(actor.row);
      }
      const delta=end.clone().sub(start).setY(0).normalize().multiplyScalar(direction);
      const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.atan2(-delta.x,-delta.z));
      const length=Math.hypot(end.x-start.x,end.z-start.z);
      const count=speed?Math.floor(.74*length*hz/speed):32;
      for(let i=0;i<count;i++){
        const t=.13+(speed?Math.floor(i*30/hz)*speed/(30*length):.74*i/(count-1));
        const feet=start.clone().lerp(end,direction>0?t:1-t);
        ray.ray.origin.copy(feet);ray.ray.origin.y+=1;
        feet.y=ray.intersectObject(ramp)[0].point.y+.008;
        if(!speed || i%(hz/30)===0){
          if(!speed || !i)tick+=10000n;
          send(feet,q);
        }
        draw(feet);
        if(i===count-1){
          const view=views[1].view;
          const links=view.stairSun(camera);
          if(links?.length!==240 || !links.every(Number.isFinite))throw Error('invalid stair sun joints');
          const players=actors.filter(a=>a.player);
          for(const [index,actor] of players.entries()){
            const origin=new T.Vector3().fromArray(links,index*120);
            if(actor.pair[1].instance.body.getObjectByName('pelvis').getWorldPosition(p)
              .distanceTo(origin)>1e-5)throw Error('wrong stair sun pose');
            view.visible(false,true,actor.id);
            const single=view.stairSun(camera);
            if(single?.length!==120 || single.some((v,k)=>v!==links[(1-index)*120+k]))
              throw Error('single caster fallback');
            view.visible(true,true,actor.id);
          }
          view.visible(false,true);
          if(view.stairSun(camera))throw Error('hidden stair caster');
          view.visible(true,true);
          if(views[1].view.stairSun({position:outside.clone().addScalar(50)}))
            throw Error('distant stair sun caster');
        }
        for(const actor of actors){
          const {row,pair}=actor;
          const expected=!i || !speed?'Idle_Loop':speed>2.5?'Jog_Fwd_Loop':'Walk_Loop';
          if(pair[1].clip!==expected && i>=hz/30)throw Error('wrong district clip');
          measureShoes(actor,row,!speed);
        }
        if(i===count-1){
          // A single replicated pelvis part leaves leg tracks intact,
          // exposing any stale IK that a full ragdoll could overwrite.
          send(feet,q,{parts:[[feet.x,feet.y+.9,feet.z,0,0,0,1]],mode:1,phase:0});
          draw(feet);
          checkRestored();
          send(feet,q);
          draw(feet);
          const above=feet.clone();
          above.y+=2;
          send(above,q);
          draw(above);
          checkRestored();
        }
      }
    }
    stop.abort();
    if(errors.length)throw Error(errors.join());
    return rows;
  }

  for(const direction of [1,-1])for(const speed of (turn?[1.65,4]:[0,1.65,4])){
    const trial=new AbortController();
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const avatar=await localWalker(content,scene,trial.signal,msg=>{throw Error(msg);});
    const actor=scene.getObjectByName('island-local-walker');
    const shoes=['l','r'].map(side=>limbVertices(actor,'foot_'+side));
    for(const shoe of shoes)shoe.forEach((v,index)=>v.index=index);
    const edges=shoes.map(shoeEdges);
    const metrics={edgeCount:edges[0].length+edges[1].length,edgeDepth:0,edgeHits:0,hz,direction,speed,samples:0,before:0,after:0,gap:0};
    const delta=end.clone().sub(start).setY(0).normalize().multiplyScalar(direction);
    const yaw=Math.atan2(-delta.x,-delta.z);
    scene.add(stairs);
    const rawScene=new T.Scene();
    const raw=await localWalker(content,rawScene,trial.signal,msg=>{throw Error(msg);});
    const original=rawScene.getObjectByName(actor.name);
    const pelvis=actor.getObjectByName('pelvis'),rawPelvis=original.getObjectByName('pelvis');
    let lastDrop;
    const rotation=new T.Quaternion(),expected=new T.Quaternion();
    const pairs=['l','r'].map(side=>[actor,original].map(root=>root.getObjectByName('foot_'+side)));
    const originals=['l','r'].map(side=>limbVertices(original,'foot_'+side));
    const contacts=['l','r'].map(side=>({
      pad:actor.getObjectByName('ball_'+side),source:original.getObjectByName('ball_'+side)
    }));
    Object.assign(metrics,{touches:0,loaded:0,rawSlip:0,slip:0,stanceGap:0,repeatSlip:0,heldSlip:0,heldRaw:0,held:0,hipJump:0,padJump:0,rise:0,fall:0,rawRise:0,rawFall:0});
    for(const [side,shoe] of shoes.entries()){
      if(shoe.some(({j},i)=>j!==originals[side][i].j))throw Error('different sole samples');
    }
    const length=.86*Math.hypot(start.x-end.x,start.z-end.z);
    const route=[];
    if(turn){
      const cursor=start.clone().lerp(end,direction>0 ? .25 : .75);
      const side=new T.Vector3(-delta.z,0,delta.x);
      for(const [duration,forward,right] of [[43,1,0],[36,0,0],[18,1,0],[12,0,1],[12,0,-1],
            [18,-1,0],[36,0,0],[24,-1,0],[24,1,0],[36,0,0]]){
        const move=delta.clone().multiplyScalar(forward).addScaledVector(side,right).multiplyScalar(speed/60);
        for(let j=0;j<duration;j++)route.push({feet:cursor.add(move).clone(),move,idle:move.lengthSq()===0,age:j});
      }
      Object.assign(metrics,{unsupported:0,longest:0,stopDrift:0,turnDrift:0,stoppedGap:0,split:0,stopStep:0});
    }
    const count=turn?Math.ceil(route.length*hz/60):speed?Math.floor(length*hz/speed)+1:64;
    let previousTick=-1,flight=0;
    for(let i=0;i<count;i++){
      const tick=Math.floor(i*60/hz);
      const t=.07+.86*(speed?tick*speed/(60*length):i/63);
      const feet=turn?route[tick].feet:start.clone().lerp(end,direction>0?t:1-t);
      ray.ray.origin.copy(feet);ray.ray.origin.y+=1;
      feet.y=ray.intersectObject(ramp)[0].point.y+.008;
      camera.position.copy(feet).addScaledVector(delta,-2.2);
      const from=feet.clone().addScaledVector(delta,-speed/60);
      for(const player of [raw,avatar]){
        for(let step=previousTick+1;step<=tick;step++){
          if(turn){
            const entry=route[step];
            player.step(entry.feet.clone().sub(entry.move),entry.feet,1/60);
          }else player.step(from,feet,1/60);
        }
        player.draw(true,feet,yaw,camera,i*1000/hz);
      }
      previousTick=tick;
      const drop=rawPelvis.getWorldPosition(p).y-pelvis.getWorldPosition(hit).y;
      if(speed && lastDrop!==undefined)metrics.hipJump=Math.max(metrics.hipJump,Math.abs(drop-lastDrop));
      lastDrop=drop;
      for(const [leg,reference] of pairs){
        const angle=leg.getWorldQuaternion(rotation).normalize().angleTo(reference.getWorldQuaternion(expected).normalize());
        metrics.angle=Math.max(metrics.angle??0,angle);
        if(angle>1e-5)
          throw Error("shoe angle changed "+angle);
      }
      const supports=[],gaps=[];
      for(const [role,pair] of [['before',originals],['after',shoes]]){
        for(const [side,shoe] of pair.entries()){
          let gap=Infinity;
          const pad=contacts[side];
          const idle=turn && route[tick].idle;
          const loaded=role==='after' && speed &&
            (idle || pad.source.getWorldPosition(hit).y-feet.y <= (speed>2.5 ? .0225 : .035));
          const slip=(a,b)=>Math.hypot(a.x-b.x,a.z-b.z);
          for(const vertex of shoe){
            const {mesh,j}=vertex;
            mesh.getVertexPosition(j,p).applyMatrix4(mesh.matrixWorld);
            if(role==='after')(vertex.world??=new T.Vector3()).copy(p);
            const clearance=p.y-height(p);
            if(role==='before')vertex.raw=p.clone();
            else if((turn || loaded) && clearance<.01){
              const raw=originals[side][vertex.index].raw;
              if(!vertex.first){
                vertex.first=p.clone();vertex.firstTick=tick;
                vertex.control=raw;
              }else{
                metrics.held++;
                if(turn){
                  const key=idle?'stopDrift':'turnDrift';
                  if(slip(p,vertex.first)>metrics[key])metrics[key+'At']=[side,tick,vertex.firstTick];
                  metrics[key]=Math.max(metrics[key],slip(p,vertex.first));
                  if(idle)metrics.stopStep=Math.max(metrics.stopStep,slip(p,vertex.last));
                }
                metrics.heldSlip=Math.max(metrics.heldSlip,slip(p,vertex.first));
                metrics.heldRaw=Math.max(metrics.heldRaw,slip(raw,vertex.control));
              }
              if(turn)vertex.last=p.clone();
            }else vertex.first=undefined;
            gap=Math.min(gap,clearance);
          }
          metrics[role]=Math.max(metrics[role],-gap);
          if(role==='after'){
            const depth=-edgeGap(edges[side]);
            if(depth>0)metrics.edgeHits++;
            metrics.edgeDepth=Math.max(metrics.edgeDepth,depth);
            gaps.push(gap);
          }
          if(role==='after' && idle && route[tick].age>=30){
            metrics.stoppedGap=Math.max(metrics.stoppedGap,gap);
            supports.push(pad.pad.getWorldPosition(p).y);
          }
          if(role==='after' && speed){
            const raw=pad.source.getWorldPosition(new T.Vector3()),seen=pad.pad.getWorldPosition(new T.Vector3());
            // Include swing, touchdown and repeated presentation of a tick.
            if(pad.seen){
              const dy=seen.y-pad.seen.y,source=raw.y-pad.raw.y;
              if(dy>metrics.rise)metrics.riseAt=[side,tick];
              if(-dy>metrics.fall)metrics.fallAt=[side,tick];
              metrics.rise=Math.max(metrics.rise,dy);
              metrics.fall=Math.max(metrics.fall,-dy);
              metrics.rawRise=Math.max(metrics.rawRise,source);
              metrics.rawFall=Math.max(metrics.rawFall,-source);
            }
            pad.seen=seen;
            pad.raw=raw;
            // Use the uncorrected contact interval in both trials.
            if(loaded){
              if(!pad.first){
                pad.first=raw;pad.anchor=seen;metrics.touches++;
              }
              metrics.loaded++;
              if(pad.tick===tick)metrics.repeatSlip=Math.max(metrics.repeatSlip,slip(seen,pad.previous));
              pad.tick=tick;
              if(pad.previous)metrics.padJump=Math.max(metrics.padJump,Math.abs(seen.y-pad.previous.y));
              pad.previous=seen;
              metrics.rawSlip=Math.max(metrics.rawSlip,slip(raw,pad.first));
              metrics.slip=Math.max(metrics.slip,slip(seen,pad.anchor));
              metrics.stanceGap=Math.max(metrics.stanceGap,gap);
            }else pad.first=pad.previous=undefined;
          }
          if(role==='after' && !speed)metrics.gap=Math.max(metrics.gap,gap);
        }
      }
      if(turn && route[tick].idle){
        metrics.air=Math.max(metrics.air??0,Math.min(...gaps));
        if(route[tick].age>=8)metrics.airLater=Math.max(metrics.airLater??0,Math.min(...gaps));
      }
      if(supports.length===2 && Math.abs(supports[1]-supports[0])>.075)metrics.split++;
      if(turn && Math.min(...gaps)>.02){
        metrics.unsupported++;
        metrics.longest=Math.max(metrics.longest,++flight);
      }else flight=0;
      metrics.samples++;
    }
    const outside=end.clone().addScaledVector(end.clone().sub(start),.3);
    camera.position.copy(outside).addScaledVector(delta,-2.2);
    for(const player of [raw,avatar]){
      player.step(outside,outside,1/60);
      player.draw(true,outside,yaw,camera,count*1000/hz);
    }
    for(const [leg,reference] of pairs){
      if(leg.getWorldPosition(p).distanceTo(reference.getWorldPosition(hit))>1e-5)
        throw Error('leg correction leaked beyond the flight');
    }
    rows.push({...metrics,vertices:shoes[0].length+shoes[1].length});
    trial.abort();
  }
  stop.abort();
  return rows;
}
await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  const hz=Number(process.argv[3]??60);
  assert([30,60,120].includes(hz),'expected 30, 60 or 120 Hz');
  const turn=process.argv.includes('--turn');
  const approach=process.argv.includes('--approach')?'idle':
    process.argv.includes('--cold-approach')?'cold':
    process.argv.includes('--interrupted-approach')?'interrupted':null;
  const reads=process.argv.includes('--packed-reads')?'packed':
    process.argv.includes('--interleaved-reads')?'interleaved':null;
  const crowd=Boolean(approach || reads) || process.argv.includes('--crowd');
  if(crowd)assert.equal(hz,60,'crowd replay uses a 60 Hz display');
  const peerFile=process.argv.indexOf('--peers');
  const receipt=peerFile<0?null:JSON.parse(await readFile(process.argv[peerFile+1],'utf8'));
  if(receipt){
    assert.equal(receipt.manifest,pin);
    assert.equal(receipt.peers.length,2);
    for(const [i,peer] of receipt.peers.entries()){
      assert.equal(peer.other,receipt.peers[1-i].actor);
      assert.notEqual(peer.other,peer.actor);
      assert(peer.frames.length>1000);
      assert(peer.frames.every((f,j)=>f.look===peer.frames[0].look && (!j || BigInt(f.tick)>BigInt(peer.frames[j-1].tick))));
    }
  }
  const district=Boolean(receipt) || crowd || process.argv.includes('--district');
  const rows=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+hz+','+turn+','+district+','+crowd+','+JSON.stringify(receipt?.peers??null)+','+JSON.stringify(approach)+','+JSON.stringify(reads)+')');
  if(receipt){
    assert.equal(rows.length,4);
    for(const row of rows)console.log(JSON.stringify(row));
    for(const direction of [1,-1]){
      const group=rows.filter(r=>r.direction===direction);
      assert(group.some(r=>r.walk>hz*6) && group.some(r=>r.run>hz*2));
    }
    for(const row of rows){
      assert(row.samples>hz*2 && row.landings>2 && row.before>.05);
      if(row.walk){
        assert(row.single>.7*row.walk);
        assert(row.hip<.9*row.hip0 && row.neck<.85*row.neck0);
        assert(row.peakShift<=.022001 && row.peakLean>.003 && row.peakLean<.015);
      }
      assert.equal(row.air,0);
      assert.equal(row.missing,0);
      assert(row.shadows>0 && row.shadows<=2*row.samples);
      assert(row.after<.001 && row.edgeDepth<.001 && row.angle<1e-5);
    }
    return;
  }
  if(crowd){
    for(const row of rows)console.log(JSON.stringify(row));
    assert.equal(rows[1].actors,16);
    for(const row of rows){
      assert.equal(row.evaluated,row.actors);
      assert(row.total>=row.first30 && row.first30>=row.first);
    }
    if(reads){
      assert(rows[1].weightReads>0);
      if(pin==='a58bc4c921999f12e92a20b3c43e2b79934608b69777613d3f02ded293478297')
        assert.equal(rows[1].weightReads+4*rows[1].staticShoes.reduce((a,b)=>a+b,0),
          reads==='packed'?13480:75556);
    }
    assert.equal(rows[1].hash.length,64);
    assert.equal(rows[1].prepared,approach==='idle'?16:0);
    if(process.env.CYGNES_ENTRY_HASH)assert.equal(rows[1].entryHash,process.env.CYGNES_ENTRY_HASH);
    if(process.env.CYGNES_POSE_HASH)assert.equal(rows[1].hash,process.env.CYGNES_POSE_HASH);
    return;
  }
  if(district){
    assert.equal(rows.length,24);
    for(const row of rows)console.log(JSON.stringify(row));
    assert.equal(new Set(rows.map(r=>r.body)).size,2);
    for(const row of rows){
      assert(row.samples>=32 && row.before>.05 && row.after<.001 && row.edgeDepth<.001);
      assert(row.angle<1e-5 && row.gap<.025);
    }
    return;
  }
  for(const row of rows){
    console.log(JSON.stringify(row));
    assert.equal(row.edgeCount,2066);
    assert.equal(row.edgeHits,0);
    assert.equal(row.edgeDepth,0);
    if(row.speed){
      // Whole-trajectory limits include deliberate flight and the
      // source clip's rapid descent at jogging speed.
      assert(row.rawRise>0 && row.rawFall>0);
      const run=row.speed>2.5;
      assert(row.rise<(hz===30 ? (run ? .21 : .12) : (run ? .12 : .07)));
      assert(row.fall<(hz===30 ? (run ? .24 : .12) : (run ? .14 : .10)));
    }
  }
  if(turn){
    assert.equal(rows.length,4);
    for(const row of rows){
      assert.equal(row.samples,Math.ceil(259*hz/60));
      assert(row.vertices===800 && row.after<.001 && row.before>.1);
      assert(row.held>hz*20 && row.turnDrift<.035 && row.stopDrift<.036);
      // Count all frames with both shoes above 20 mm, including
      // genuine flight in the jogging clip. Bound consecutive gaps too.
      const run=row.speed>2.5;
      assert(row.unsupported/row.samples<(run ? .38 : .17));
      assert(row.longest/hz<=(run ? .37 : .14));
      assert(row.stopStep<.012 && row.stoppedGap<.02 && row.airLater<.02);
      assert(row.hipJump<(hz===30 ? .05 : .03) && row.padJump<(run ? .14 : .12));
      // Three 600 ms stops, with both feet on different steps in
      // the last 100 ms of each. Compare the ball-joint elevations.
      assert.equal(row.split,3*hz/10);
    }
    return;
  }
  assert.equal(rows.length,6);
  for(const row of rows){
    assert(row.samples>=64 && row.vertices===800 && row.before>.04 && row.after<.001 && row.gap<.025);
    if(!row.speed)continue;
    const run=row.speed>2.5;
    assert.equal(row.touches,run?9:22);
    assert(row.loaded>=(run?1.6:8)*hz && row.held>25*hz);
    assert(row.stanceGap<.016 && row.padJump<.035 && row.hipJump<.04);
    assert(row.repeatSlip<1e-5);
    assert(row.slip<row.rawSlip && row.slip<(run ? .011 : .023));
    assert(row.heldSlip<row.heldRaw && row.heldSlip<(run ? .010 : .014));
  }
});
