// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {withReplayBrowser} from './recovery-browser.mjs';

async function measure(pin,passy){
  const imports=document.createElement('script');
  imports.type='importmap';
  imports.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js',
    'three/addons/':'/three/examples/jsm/','@dimforge/rapier3d-compat':'/rapier/rapier.es.js'}});
  document.head.append(imports);
  const T=await import('three');
  const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
  const {openContent}=await import('/route/content.js');
  const {visitConditions}=await import('/route/conditions.js');
  const {installDistrictWalkers,localWalker}=await import('/route/district-walkers.js');
  const stop=new AbortController(),content=await openContent(location.origin+'/',pin,stop.signal);
  const [contact,bytes]=await Promise.all([content.json('contact'),content.file('visual')]);
  const {scene:root}=await new GLTFLoader().parseAsync(bytes,'');
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(48,1,.05,120);
  const renderer=new T.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(512,512);
  const gl=renderer.getContext();
  const select=document.createElement('select');
  for(const name of ['day','night','night-rain'])select.add(new Option(name,name));
  const session=passy?{weather:{tick:42300n,tickHz:30}}:undefined;
  const visit=visitConditions(scene,contact,'day',select,stop.signal,renderer,session);
  scene.add(root);
  visit.visual(root);
  const glass=root.getObjectByName('Cygnes lanterns'),reference=[];
  for(let i=0;i<glass.count;i++){
    const lamp=new T.PointLight(0xffbf79,15,7.5,2);
    const m=new T.Matrix4();
    glass.getMatrixAt(i,m);
    lamp.position.set(0,1.455,0).applyMatrix4(m).applyMatrix4(glass.matrixWorld);
    reference.push(lamp);
  }
  // Keep the real lighting and rigs. Isolate their pixels from the static receivers.
  root.visible=false;
  const errors=[];
  const report=e=>errors.push(String(e));
  let publish;
  const district=installDistrictWalkers({onDistrictWalker:f=>publish=f},content,scene,stop.signal,
    report,false,false,()=>0,undefined,false);
  const feet=new T.Vector3(-10.95,-4.13,28.89);
  const distant=feet.clone().addScalar(50);
  for(const [id,player] of [[1n,true],[2n,false],[3n,false]])
    publish(id,{look:6n,player,regional:player,tick:1n,pose:{translation:id===3n?distant:feet}});
  const local=await localWalker(content,scene,stop.signal,report);
  const slots=new Map(district.recoveryActors());
  for(let i=0;i<1000 && [...slots.values()].some(slot=>!slot.instance);i++){
    if(errors.length)throw Error(errors.join());
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  camera.position.copy(feet).add(new T.Vector3(-2,1.45,2.1));
  local.draw(true,feet,0,camera,0);
  camera.lookAt(feet.clone().add(new T.Vector3(0,1,0)));
  district.draw(camera,512);
  const actors=[scene.getObjectByName('island-local-walker'),
    ...[1n,2n,3n].map(id=>slots.get(id).instance.root)];
  const skins=actors.map(root=>root.getObjectsByProperty('isSkinnedMesh',true));
  const sources=skins.map(parts=>parts.map(m=>m.material));
  const original=i=>skins[i].every((m,j)=>m.material===sources[i][j]);
  const shared=sources[2].some(m=>sources[3].includes(m) && m.userData.districtTone!==undefined);
  if(!shared || !skins.every(parts=>parts.length>0))throw Error('missing shared outfit');
  function choose(name){
    select.value=name;
    select.dispatchEvent(new Event('change'));
    visit.draw(camera);
    visit.lightWalkers();
    const rain=scene.getObjectByName('visit-rain');
    if(rain)rain.visible=false;
  }
  function draw(){
    renderer.render(scene,camera);
    const pixels=new Uint8Array(512*512*4);
    gl.readPixels(0,0,512,512,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    return {pixels,calls:renderer.info.render.calls};
  }
  const rows=[];
  for(const preset of ['night','night-rain']){
    actors.forEach(a=>a.visible=true);
    choose(preset);
    if(!original(3))throw Error('distant outfit changed');
    for(let i=0;i<3;i++){
      actors.forEach((a,j)=>a.visible=i===j);
      const parts=skins[i],lit=parts.map(m=>m.material);
      if(original(i) || !lit.some(m=>m.userData.districtTone!==undefined))throw Error('missing lit clothing');
      const result=draw();
      parts.forEach((mesh,j)=>mesh.material=sources[i][j]);
      const plain=draw();
      scene.add(...reference);
      const exact=draw();
      scene.remove(...reference);
      parts.forEach((mesh,j)=>mesh.material=lit[j]);
      let changed=0,peak=0,total=0;
      for(let k=0;k<result.pixels.length;k+=4){
        if(result.pixels[k]-plain.pixels[k]>5)changed++;
        for(let c=k;c<k+3;c++){
          const diff=Math.abs(result.pixels[c]-exact.pixels[c]);
          peak=Math.max(peak,diff);
          total+=diff;
        }
      }
      rows.push({preset,actor:actors[i].name,changed,peak,mean:total/(512*512*3),
        calls:[plain.calls,result.calls,exact.calls]});
    }
    visit.lightWalkers();
    if(!original(0) || !original(1))throw Error('hidden walker retained lamps');
    actors[2].position.copy(distant);
    visit.lightWalkers();
    if(!original(2))throw Error('out of range');
    actors[2].position.copy(feet);
    visit.lightWalkers();
    if(original(2))throw Error('missing re-entry');
    choose('day');
    if(!actors.every((_,i)=>original(i)))throw Error('day changed outfits');
  }
  const {stairFlight}=await import('/route/cygnes-legs.js');
  const path=root.getObjectsByProperty('isMesh',true).find(m=>m.userData.name==='collider/cygnes');
  district.setStairs(stairFlight(path));
  const vertex=i=>new T.Vector3().fromBufferAttribute(path.geometry.attributes.position,i).applyMatrix4(path.matrixWorld);
  const left=vertex(0).lerp(vertex(1),.83),right=vertex(5).lerp(vertex(2),.83);
  for(const [id,player,t] of [[1n,true,.3],[2n,false,.7]]){
    const translation=left.clone().lerp(right,t);
    translation.y+=.008;
    publish(id,{look:6n,player,regional:player,tick:10001n,pose:{translation}});
  }
  const center=left.clone().lerp(right,.5);
  camera.position.copy(center).add(new T.Vector3(-2,4,2));
  camera.lookAt(center);
  district.draw(camera,512);
  actors[1].visible=actors[2].visible=true;
  actors[0].visible=actors[3].visible=false;
  choose('night');
  if(district.stairSun(camera)?.length!==120 || district.stairSun(camera,true)?.length!==240)
    throw Error('unexpected stair selection');
  const floor=new T.Mesh(path.geometry,path.material);
  path.matrixWorld.decompose(floor.position,floor.quaternion,floor.scale);
  scene.add(floor);
  function cast(player,passer){
    actors[1].visible=player;
    actors[2].visible=passer;
    visit.lightWalkers(camera,undefined,district);
    actors[1].visible=actors[2].visible=false;
    const result=draw();
    if(renderer.properties.get(floor.material).uniforms.lampWalkers.value!==Number(player)+Number(passer))
      throw Error('stale caster count');
    return result;
  }
  const both=cast(true,true),one=cast(true,false),two=cast(false,true),none=cast(false,false);
  function darker(a,b){
    let n=0;
    for(let i=0;i<a.pixels.length;i+=4)if(b.pixels[i]-a.pixels[i]>5)n++;
    return n;
  }
  const pair={dark:[darker(both,one),darker(both,two),darker(one,none),darker(two,none)],
    calls:[both,one,two,none].map(a=>a.calls)};
  scene.remove(floor);
  actors.forEach(a=>a.visible=true);
  choose('night');
  // Only the combined street fixture has both the island and these batches.
  const streetRows=[];
  let released=0;
  if(passy){
    const street=['visual/Passy-blocks','visual/Passy-avenue'].map(name=>
      root.getObjectsByProperty('isMesh',true).find(n=>n.userData.name===name));
    const sun=scene.getObjectByName('Grenelle simulated sun');
    // Another adapter already enabled one part. Its flag must survive.
    skins[3][0].receiveShadow=true;
    const before=skins.map(parts=>parts.map(m=>m.receiveShadow));
    const restored=i=>skins[i].every((m,j)=>m.receiveShadow===before[i][j]);
    let casts=0;
    for(const mesh of street)mesh.onBeforeShadow=()=>casts++;
    root.visible=true;
    camera.position.set(-162,3,-18);
    camera.lookAt(-162,0,-20);
    choose('hours');
    draw();
    if(casts!==2)throw Error('Missing Passy depth');
    root.visible=false;
    const direction=sun.position.clone().sub(sun.target.position).normalize();
    const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
    // Find a pair of solidly lit and occluded foot placements. Check
    // both shoulders and the centre at three heights above the road.
    const probes=[];
    const sides=street.map(m=>m.material.side);
    street.forEach(m=>m.material.side=T.DoubleSide);
    search:for(let z=-12;z>=-76;z-=3)for(let x=-178;x<=-122;x+=2){
      ray.set(new T.Vector3(x,4,z),down);
      const p=ray.intersectObjects(street,false)[0]?.point;
      if(!p || p.y<-.66 || p.y>-.49)continue;
      let hits=0;
      for(const h of [.12,1,1.9])for(const offset of [-.6,0,.6]){
        ray.set(p.clone().add(new T.Vector3(-direction.z*offset,h,direction.x*offset)),direction);
        if(ray.intersectObjects(street,false).length)hits++;
      }
      if(hits===9)probes[1]??=p;
      if(hits===0)probes[0]??=p;
      if(probes[0] && probes[1])break search;
    }
    street.forEach((m,i)=>m.material.side=sides[i]);
    if(!probes[0] || !probes[1])throw Error('Missing light control '+JSON.stringify(probes));
    for(const [shadow,p] of probes.entries()){
      camera.position.copy(p).addScaledVector(direction,3.8);
      camera.position.y+=1;
      camera.lookAt(p.clone().add(new T.Vector3(0,1,0)));
      camera.updateMatrixWorld();
      local.step(p.clone().add(new T.Vector3(.13,0,0)),p,.1);
      local.draw(true,p,0,camera,1000+100*shadow);
      camera.lookAt(p.clone().add(new T.Vector3(0,1,0)));
      for(let i=0;i<3;i++){
        actors.forEach((a,j)=>a.visible=i===j);
        actors[i].position.copy(p);
        visit.draw(camera);
        visit.lightWalkers(camera);
        if(!skins[i].every(m=>m.receiveShadow && !m.castShadow) || !original(i))
          throw Error('Receiver flags or clothing');
        const result=draw();
        for(const mesh of skins[i])mesh.receiveShadow=false;
        const plain=draw();
        for(const mesh of skins[i])mesh.receiveShadow=true;
        const power=sun.intensity;
        sun.intensity=0;
        const ambient=draw();
        sun.intensity=power;
        const direct=darker(ambient,plain),blocked=darker(result,plain);
        streetRows.push({actor:actors[i].name,shadow,point:p.toArray(),direct,blocked,
          calls:[result.calls,plain.calls,ambient.calls]});
      }
    }
    if(casts!==2)throw Error('Walking refreshed the static sun');
    // Keep the cached depth while isolating the lead and each packed tint.
    const {roadView}=await import('/route/road-view.js');
    const convoy=new T.Group();
    scene.add(convoy);
    const cars=roadView(convoy,{});
    const vehiclePose=(slot,p)=>({id:BigInt(slot+1),pose:{translation:p.clone().setY(p.y+.658),
      rotation:{x:0,y:0,z:0,w:1}}});
    const vehicles=[];
    actors.forEach(a=>a.visible=false);
    for(const [shadow,p] of probes.entries()){
      camera.position.copy(p).addScaledVector(direction,6);
      camera.position.y+=4;
      camera.lookAt(p.clone().setY(p.y+.7));
      for(let slot=0;slot<=7;slot++){
        const update=row=>slot?cars.follower(slot,row):cars.update(row);
        update(vehiclePose(slot,p));
        cars.draw(camera,'walk',1000);
        const meshes=[];
        convoy.traverseVisible(m=>{if(m.isMesh)meshes.push(m);});
        const lit=meshes.filter(m=>m.material.isMeshStandardMaterial);
        if(!lit.length || meshes.some(m=>m.castShadow || m.receiveShadow!==!!m.material.isMeshStandardMaterial))
          throw Error('Vehicle receiver flags '+meshes.map(m=>m.name));
        const result=draw();
        for(const m of lit)m.receiveShadow=false;
        const plain=draw();
        for(const m of lit)m.receiveShadow=true;
        const power=sun.intensity;
        sun.intensity=0;
        const ambient=draw();
        sun.intensity=power;
        const direct=darker(ambient,plain),blocked=darker(result,plain);
        vehicles.push({slot,shadow,direct,blocked,calls:result.calls});
        if(direct<1000 || (shadow?blocked<.6*direct:blocked>.05*direct))throw Error('Vehicle shade '+JSON.stringify(vehicles.at(-1)));
        if(plain.calls!==result.calls || ambient.calls!==result.calls || casts!==2)
          throw Error('Vehicle draw budget');
        update(undefined);
      }
    }
    // Check both the separate lead and the packed follower from each end.
    const lamps=[];
    for(const slot of [0,7])for(const end of [-1,1]){
      const update=row=>slot?cars.follower(slot,row):cars.update(row);
      const row=vehiclePose(slot,probes[0]);
      camera.position.copy(row.pose.translation);
      camera.position.z+=end*6;
      camera.lookAt(row.pose.translation);
      function light(accel,now,braking,received=1000){
        update({...row,motor:{id:row.id,received,accel,braking}});
        cars.draw(camera,'walk',now);
        return draw();
      }
      const idle=light(0,1000),braking=light(-2,1020),expired=light(-2,1500);
      const held=light(0,1510,true,1510),released=light(-2,1520,false,1520);
      if(!held.pixels.every((x,j)=>x===braking.pixels[j] && released.pixels[j]===idle.pixels[j]))
        throw Error('Explicit brake command');
      const red=darker(idle,braking);
      lamps.push({slot,end,red,calls:braking.calls});
      if((end<0?red<100:red!==0) || braking.calls!==idle.calls ||
         !idle.pixels.every((x,j)=>x===expired.pixels[j] && (end<0 || x===braking.pixels[j])))
        throw Error('Brake lamps '+JSON.stringify(lamps));
      update(undefined);
    }
    streetRows[0].lamps=lamps;
    // Two separated cars share each draw. Departure repacks the shaded car.
    const middle=probes[0].clone().lerp(probes[1],.5);
    camera.position.copy(middle).y+=19;
    camera.up.set(0,0,-1);
    camera.lookAt(middle);
    function packedCars(first,second){
      cars.follower(1,first?vehiclePose(1,probes[0]):undefined);
      cars.follower(7,second?vehiclePose(7,probes[1]):undefined);
      cars.draw(camera,'walk',1100);
      return draw();
    }
    const clearCar=packedCars(true,false),twoCars=packedCars(true,true);
    const darkCar=packedCars(false,true),noCar=packedCars(false,false);
    let carMismatch=0;
    for(let i=0;i<twoCars.pixels.length;i++){
      const expected=clearCar.pixels[i]===noCar.pixels[i]?darkCar.pixels[i]:clearCar.pixels[i];
      if(expected!==twoCars.pixels[i])carMismatch++;
    }
    if(carMismatch || casts!==2 || twoCars.calls!==clearCar.calls || twoCars.calls!==darkCar.calls ||
       darker(clearCar,noCar)<100 || darker(darkCar,noCar)<100)
      throw Error('Packed shadow control '+JSON.stringify({carMismatch,casts,calls:twoCars.calls}));
    streetRows[0].packedCars={carMismatch,calls:twoCars.calls};
    // Hide the convoy for colour only. Trace the real body independently.
    root.visible=true;
    convoy.visible=false;
    const aim=probes[0].clone().add(new T.Vector3(2,0,-.55));
    camera.position.copy(aim).y+=13;
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    function asphalt(){
      cars.draw(camera,'walk',1200);
      visit.lightWalkers(camera,undefined,undefined,cars.casters);
      return draw();
    }
    const clearRoad=asphalt(),sunPower=sun.intensity;
    sun.intensity=0;
    const unlit=asphalt();
    sun.intensity=sunPower;
    const samples=[];
    for(let y=4;y<512;y+=8)for(let x=4;x<512;x+=8){
      const index=(y*512+x)*4;
      if(clearRoad.pixels[index]-unlit.pixels[index]<=5)continue;
      ray.setFromCamera(new T.Vector2((x+.5)/256-1,(y+.5)/256-1),camera);
      const hit=ray.intersectObjects(street,false)[0];
      if(hit && hit.face.normal.y>.99)samples.push([index,hit.point]);
    }
    // Change only the source samples. Independent equal-weight grid cells
    // inside the circle approximate its integral on the same road crop.
    const lattice=[];
    for(let i=-11;i<=11;i+=2)for(let j=-11;j<=11;j+=2)
      if(i*i+j*j<144)lattice.push(`vec2(${i}.,${j}.)/12.`);
    const trafficMaterials=street.map(m=>[m.material,m.material.onBeforeCompile,m.material.customProgramCacheKey]);
    function discControl(points){
      for(const [material,prepare,cache] of trafficMaterials){
        const key=cache.call(material);
        material.customProgramCacheKey=()=>key+'-disc-'+points.length;
        material.onBeforeCompile=function(shader,renderer){
          prepare.call(this,shader,renderer);
          const pattern=/const vec2 carDisc\[8\]=[^;]+;/;
          if(!pattern.test(shader.fragmentShader))throw Error('Missing traffic disc');
          shader.fragmentShader=shader.fragmentShader.replace(pattern,
            `const vec2 carDisc[${points.length}]=vec2[](${points.join(',')});`);
        };
        material.needsUpdate=true;
      }
      const result=asphalt();
      for(const [material,prepare,cache] of trafficMaterials){
        material.onBeforeCompile=prepare;
        material.customProgramCacheKey=cache;
        material.needsUpdate=true;
      }
      return result;
    }
    const projections=[];
    for(const angle of [0,1.15]){
      const row=vehiclePose(0,probes[0]);
      row.pose.rotation=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),angle);
      cars.update(row);
      const shadow=asphalt();
      const lead=convoy.getObjectByName('Body panels').parent;
      lead.updateMatrixWorld(true);
      let both=0,miss=0,extra=0;
      for(const [index,point] of samples){
        ray.set(point,direction);
        const exact=ray.intersectObject(lead,true).length>0;
        const shaded=clearRoad.pixels[index]-shadow.pixels[index]>5;
        if(exact && shaded)both++;
        else if(exact)miss++;
        else if(shaded)extra++;
      }
      const hard=discControl(['vec2(0.)']),dense=discControl(lattice),repeat=asphalt();
      let hardError=0,softError=0,partial=0,drift=0,interior=0,checked=0;
      // Quantized edge pixels can round to the same byte as the centre ray.
      // Require a uniform neighbourhood in the binary mask for an interior.
      function inside(index){
        const blocked=hard.pixels[index]<clearRoad.pixels[index]-5;
        for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++){
          const j=index+4*(dy*512+dx);
          if(clearRoad.pixels[j]-unlit.pixels[j]<=5 ||
             (hard.pixels[j]<clearRoad.pixels[j]-5)!==blocked ||
             dense.pixels[j]!==hard.pixels[j])return false;
        }
        return true;
      }
      for(let i=0;i<shadow.pixels.length;i+=4){
        const expected=dense.pixels[i],actual=shadow.pixels[i];
        hardError+=Math.abs(expected-hard.pixels[i]);
        softError+=Math.abs(expected-actual);
        if(actual>unlit.pixels[i]+1 && actual<clearRoad.pixels[i]-1)partial++;
        const x=(i/4)%512,y=Math.floor(i/2048);
        if(expected===hard.pixels[i] && Math.abs(actual-expected)>1)drift++;
        if(x>=2 && y>=2 && x<510 && y<510 && inside(i)){
          checked++;
          if(Math.abs(actual-expected)>1)interior++;
        }
      }
      const stats={angle,both,miss,extra,hardError,softError,partial,drift,interior,checked,rays:lattice.length};
      if(softError>=.5*hardError || partial<100 || checked<10000 || interior!==0 ||
         !repeat.pixels.every((x,j)=>x===shadow.pixels[j]))throw Error('Traffic disc '+JSON.stringify(stats));
      cars.follower(1,row);
      const duplicate=asphalt();
      if(!duplicate.pixels.every((x,j)=>x===shadow.pixels[j]))throw Error('Double traffic occlusion');
      cars.follower(1,undefined);
      projections.push(stats);
      // Force the lead into row eight, then compact across a departure.
      for(let i=1;i<=7;i++){
        const far=probes[0].clone().add(new T.Vector3(30,0,6*i));
        cars.follower(i,vehiclePose(i,far));
      }
      const fleet=asphalt();
      if(cars.casters.count!==8 || !fleet.pixels.every((x,j)=>x===shadow.pixels[j]))
        throw Error('Lead projection at capacity');
      cars.follower(3,undefined);
      if(!asphalt().pixels.every((x,j)=>x===shadow.pixels[j]) || cars.casters.count!==7)
        throw Error('Lead projection after departure');
      for(let i=1;i<=7;i++)cars.follower(i,undefined);
      cars.update(undefined);
      cars.follower(7,row);
      const follower=asphalt();
      if(!follower.pixels.every((x,j)=>x===shadow.pixels[j]))throw Error('Follower projection');
      cars.follower(7,undefined);
      if(shadow.calls!==clearRoad.calls || casts!==2 || !asphalt().pixels.every((x,j)=>x===clearRoad.pixels[j]))
        throw Error('Traffic shadow cleanup');
    }
    if(projections.some(p=>p.both<100 || p.both/(p.both+p.miss+p.extra)<.9))
      throw Error('Traffic projection '+JSON.stringify(projections));
    streetRows[0].projections=projections;
    root.visible=false;
    cars.dispose();
    scene.remove(convoy);
    camera.up.set(0,1,0);
    streetRows[0].vehicles=vehicles;
    actors[2].visible=true;
    if(!restored(0) || !restored(1))throw Error('Hidden receiver');
    actors[2].removeFromParent();
    visit.lightWalkers(camera);
    if(!restored(2))throw Error('Detached receiver');
    scene.add(actors[2]);
    root.visible=true;
    const origin=probes[0];
    camera.position.copy(origin).add(new T.Vector3(1,6,0));
    const links=local.draw(true,origin,0,camera,1500);
    camera.lookAt(origin.clone().add(new T.Vector3(1,0,0)));
    actors[1].position.copy(origin).z-=1.2;
    actors[2].position.copy(origin).z+=1.2;
    function footprint(avatar,player,passer,extra){
      actors.forEach((a,i)=>a.visible=!![avatar,player,passer,extra][i]);
      visit.lightWalkers(camera,avatar?links:undefined,district);
      // Isolate only the receivers after sampling the rigs.
      actors.forEach(a=>a.visible=false);
      return draw();
    }
    const empty=footprint(),a=footprint(true),b=footprint(false,true),c=footprint(false,false,true);
    const ab=footprint(true,true),bc=footprint(false,true,true),clear=footprint();
    const power=sun.intensity;
    sun.intensity=0;
    const ambient=footprint(),masked=footprint(true,true);
    sun.intensity=power;
    actors[3].position.copy(origin).z+=2;
    const d=footprint(false,false,false,true);
    const group=footprint(true,true,true,true);
    const isolated=[a,b,c,d];
    const gains=isolated.map((one,i)=>darker(group,footprint(...isolated.map((_,j)=>j!==i))));
    let differences=0;
    for(let i=0;i<group.pixels.length;i+=4)
      if(Math.abs(group.pixels[i]-Math.min(...isolated.map(x=>x.pixels[i])))>1)differences++;
    const uniforms=renderer.properties.get(street[0].material).uniforms;
    const map=uniforms.streetJoints.value;
    map.addEventListener('dispose',()=>released++);
    if(gains.some(n=>n<100) || differences || group.calls!==empty.calls ||
       !footprint().pixels.every((x,j)=>x===empty.pixels[j]))
      throw Error('Crowd footprint '+JSON.stringify({gains,differences}));
    streetRows[0].crowd={gains,differences};
    const next=origin.clone();
    next.z-=.8;
    local.step(origin,next,.5);
    local.draw(true,next,0,camera,2000);
    camera.lookAt(origin.clone().add(new T.Vector3(1,0,0)));
    const moved=footprint(true);
    const motion=[darker(a,moved),darker(moved,a)];
    const counts=[darker(a,empty),darker(b,empty),darker(c,empty),
      darker(ab,a),darker(ab,b),darker(bc,b),darker(bc,c)];
    if(motion.some(n=>n<1000) || counts.some(n=>n<100) || casts!==2 || !clear.pixels.every((x,i)=>x===empty.pixels[i]) ||
       !ambient.pixels.every((x,i)=>x===masked.pixels[i]) ||
       [a,b,c,ab,bc,clear,moved].some(x=>x.calls!==empty.calls))
      throw Error('Street footprints '+JSON.stringify({counts,motion,casts,calls:empty.calls}));
    streetRows[0].footprints={counts,motion,calls:empty.calls};

    // Look down the late shadow, comparing only the broad-phase decision.
    session.weather={tick:43200n,tickHz:30};
    const target=next.clone().add(new T.Vector3(7.5,0,-1.3));
    camera.position.copy(target);
    camera.position.y+=5;
    camera.up.set(0,0,-1);
    camera.lookAt(target);
    visit.draw(camera);
    const low=footprint(true);
    const hooks=street.map(m=>[m.material,m.material.onBeforeCompile,m.material.customProgramCacheKey]);
    const guard='if(dot(offset,offset)>reach*reach)return 1.0;';
    function control(name,replace){
      for(const [material,prepare,cache] of hooks){
        const key=cache.call(material);
        material.customProgramCacheKey=()=>key+name;
        material.onBeforeCompile=function(shader,renderer){
          prepare.call(this,shader,renderer);
          if(!shader.fragmentShader.includes(guard))throw Error('Missing street rejection');
          shader.fragmentShader=shader.fragmentShader.replace(guard,replace);
        };
        material.needsUpdate=true;
      }
      return footprint(true);
    }
    const full=control('-full','');
    const sphere='if(dot(delta,delta)>36.0)return 1.0;';
    const old=control('-sphere',sphere);
    // Black out direct light at every candidate to count visible work.
    const open=footprint();
    const candidates=[sphere,guard,''].map((test,i)=>
      darker(control('-mask'+i,test+'return 0.0;'),open));
    for(const [material,prepare,cache] of hooks){
      material.onBeforeCompile=prepare;
      material.customProgramCacheKey=cache;
      material.needsUpdate=true;
    }
    const recovered=darker(low,old);
    let mismatch=0;
    for(let i=0;i<full.pixels.length;i++)if(full.pixels[i]!==low.pixels[i])mismatch++;
    const grazing={recovered,mismatch,candidates,casts,calls:[low.calls,full.calls,old.calls]};
    if(candidates[1]>=candidates[2] || recovered<100 || mismatch || casts!==4 || full.calls!==old.calls || low.calls!==full.calls+2)
      throw Error('Grazing sun '+JSON.stringify(grazing));
    streetRows[0].grazing=grazing;

    // Sample the same rig from an eye that sees it for the forced control.
    const facing=camera.clone();
    facing.lookAt(next);
    const offscreen=[];
    for(const i of [1,2]){
      actors[i].position.copy(next);
      actors[i].visible=true;
      if(district.deckSun(camera))throw Error('Control actor in frame');
      const pose=district.deckSun(facing);
      if(!pose || pose.length!==120)throw Error('Missing reference pose');
      actors[i].visible=false;
      visit.lightWalkers(camera,pose);
      const forced=draw();
      const selected=footprint(false,i===1,i===2);
      const pixels=darker(selected,open);
      if(pixels<100 || selected.calls!==open.calls || casts!==4 ||
         !forced.pixels.every((x,j)=>x===selected.pixels[j]))
        throw Error('Offscreen shadow '+JSON.stringify({i,pixels,casts}));
      offscreen.push(pixels);
    }
    // Pan past the silhouette boundary at a fixed solar angle.
    actors[2].visible=true;
    const reference=district.deckSun(facing);
    actors[2].visible=false;
    const pan=[];
    for(const fraction of [.25,.375,.5,.625,.75,.875,1]){
      const aim=next.clone().lerp(target,fraction);
      camera.position.copy(aim).y+=5;
      camera.lookAt(aim);
      const bare=footprint();
      visit.lightWalkers(camera,reference);
      const forced=draw();
      actors[2].visible=true;
      const inside=Boolean(district.deckSun(camera));
      const selected=footprint(false,false,true);
      const pixels=darker(selected,bare);
      if(pixels<100 || casts!==4 || !forced.pixels.every((x,j)=>x===selected.pixels[j]))
        throw Error('Pan mismatch '+JSON.stringify({fraction,pixels,inside,casts}));
      pan.push({inside,pixels});
    }
    if(!pan[0].inside || pan.at(-1).inside)throw Error('Missing frustum crossing');
    streetRows[0].pan=pan;
    const late=sun.position.clone().sub(sun.target.position).normalize();
    actors[1].visible=true;
    actors[1].position.copy(target).addScaledVector(late,-8);
    if(district.deckSun(camera,late,-.65))throw Error('Downwind admission');
    actors[1].position.copy(target).addScaledVector(late,36);
    if(district.deckSun(camera,late,-.65))throw Error('Range admission');
    actors[1].position.copy(next);
    actors[2].visible=true;
    actors[2].position.copy(target).y-=5;
    const ranked=district.deckSun(camera,late,-.65);
    if(ranked?.length!==240 || Math.abs(ranked[0]-target.x)>.5 ||
       Math.abs(ranked[120]-next.x)>.5)throw Error('Visible caster priority');
    streetRows[0].offscreen=offscreen;
    actors.forEach(a=>a.visible=false);
    const ids=Array.from({length:18},(_,i)=>BigInt(10+i));
    for(const id of ids)publish(id,{look:6n,player:false,tick:1n,pose:{translation:target}});
    const fresh=new Map(district.recoveryActors());
    for(let i=0;i<1000 && ids.some(id=>!fresh.get(id)?.instance);i++)
      await new Promise(resolve=>setTimeout(resolve,10));
    // Submit farther candidates first. Only the nearest fifteen fit beside the local rig.
    for(const [i,id] of ids.entries()){
      const actor=fresh.get(id).instance.root;
      actor.position.copy(target).x+=(18-i)*.12;
      actor.visible=true;
    }
    visit.lightWalkers(camera,links,district);
    const crowdUniforms=renderer.properties.get(street[0].material).uniforms;
    const rows=crowdUniforms.streetCount.value;
    const data=map.image.data;
    if(rows!==16 || crowdUniforms.streetJoints.value!==map || data[0]!==links[0] ||
       Array.from({length:15},(_,i)=>Math.abs(data[(i+1)*120]-target.x-(i+1)*.12)).some(v=>v>.06))
      throw Error('Crowd ranking '+JSON.stringify([rows,Array.from(data.filter((_,i)=>i%120===0))]));
    for(const id of ids)fresh.get(id).instance.root.visible=false;
    const packed=draw();
    // Only the last row can reach the pavement. Put the first fifteen below it.
    for(const [i,id] of ids.entries()){
      const actor=fresh.get(id).instance.root;
      actor.visible=i<16;
      actor.position.copy(i===15?next:target);
      if(i<15)actor.position.y-=5;
    }
    visit.lightWalkers(camera,undefined,district);
    if(crowdUniforms.streetCount.value!==16 || Math.abs(data[15*120]-next.x)>.5)
      throw Error('Missing final district row');
    for(const id of ids)fresh.get(id).instance.root.visible=false;
    const tail=draw();
    fresh.get(ids[15]).instance.root.visible=true;
    visit.lightWalkers(camera,undefined,district);
    fresh.get(ids[15]).instance.root.visible=false;
    const single=draw();
    const last=darker(tail,open);
    if(last<100 || !tail.pixels.every((x,j)=>x===single.pixels[j]))
      throw Error('Final row contribution '+last);
    streetRows[0].crowd.last=last;
    // Count actual joint transfers, excluding all other street textures.
    const rigs=ids.slice(0,16).map(id=>fresh.get(id).instance.root);
    const uploads=[],send=gl.texSubImage2D;
    gl.texSubImage2D=function(...args){
      if(args[8]===data)uploads.push([args[3],args[4]*args[5]*16]);
      return send.apply(this,args);
    };
    function stage(){
      for(const rig of rigs)rig.visible=true;
      visit.lightWalkers(camera,undefined,district);
      for(const rig of rigs)rig.visible=false;
      if(crowdUniforms.streetCount.value!==16)throw Error('Missing moving rig');
    }
    const traffic=[];
    function checkUpload(bytes){
      stage();
      const actual=draw();
      const sent=uploads.splice(0);
      if(sent.length!==Number(bytes>0) || (sent[0]?.[1]??0)!==bytes)
        throw Error('Joint transfer '+JSON.stringify({bytes,sent,traffic}));
      map.clearUpdateRanges();
      map.needsUpdate=true;
      const full=draw();
      if(uploads.length!==1 || uploads[0][1]!==7680 || actual.calls!==open.calls ||
         !actual.pixels.every((x,j)=>x===full.pixels[j]))throw Error('Joint transfer mismatch');
      uploads.length=0;
      traffic.push(bytes);
      return actual;
    }
    rigs.forEach((rig,i)=>{
      rig.position.copy(target);
      rig.position.x+=i%4*.8-1.6;
      rig.position.z+=Math.floor(i/4)*.85-1.25;
    });
    let groupFrame=checkUpload(7680);
    checkUpload(0);
    const closest=()=>rigs.reduce((a,b)=>a.position.distanceToSquared(camera.position)<
      b.position.distanceToSquared(camera.position)?a:b);
    const previous=closest();
    camera.position.x+=.7;
    if(previous===closest())throw Error('Missing rank change');
    checkUpload(0);
    camera.position.x-=.7;
    const substitute=fresh.get(ids[16]).instance.root;
    substitute.position.copy(target).z+=.4;
    const originalRig=rigs[4];
    rigs[4]=substitute;
    checkUpload(480);
    rigs[4]=originalRig;
    checkUpload(480);
    rigs[0].rotation.y+=.7;
    checkUpload(480);
    rigs[1].rotation.y+=.6;
    stage();
    rigs[2].rotation.y-=.6;
    groupFrame=checkUpload(7680);
    const movement=[];
    for(let i=0;i<5;i++){
      rigs.forEach((rig,j)=>rig.position.z+=(j%2?1:-1)*.075);
      const moving=checkUpload(7680);
      movement.push(darker(moving,groupFrame)+darker(groupFrame,moving));
      groupFrame=moving;
    }
    gl.texSubImage2D=send;
    if(movement.some(n=>n<100))throw Error('Missing moving footprints '+movement);
    streetRows[0].crowd.transfers={traffic,movement};
    for(const id of ids)publish(id,undefined);
    if(packed.calls!==open.calls || darker(packed,open)<100 || casts!==4 ||
       !footprint().pixels.every((x,j)=>x===open.pixels[j]))throw Error('Crowd cleanup');
    streetRows[0].crowd.rows=rows;
    actors[1].visible=false;
    root.visible=false;
    actors[2].visible=true;
    visit.lightWalkers(camera);
    choose('day');
    if(!actors.every((_,i)=>restored(i)))throw Error('Manual day retained reception');
    skins[3][0].receiveShadow=false;
    actors.forEach(a=>a.visible=true);
    choose('night');
  }
  publish(1n,undefined);
  visit.lightWalkers();
  if(actors[1].parent || !original(1))throw Error('stale district material');
  if(passy){
    choose('hours');
    if(!skins[0].every(mesh=>mesh.receiveShadow))throw Error('Receiver re-entry');
  }
  stop.abort();
  if(passy && released!==1)throw Error('Street joint texture leak');
  if(passy && skins.flat().some(mesh=>mesh.receiveShadow))throw Error('Receiver leak after abort');
  if(!actors.every((_,i)=>original(i)))throw Error('stale material on exit');
  renderer.dispose();
  return {rows,errors,pair,streetRows};
}

await withReplayBrowser(process.argv[2],async(tab,pin)=>{
  const passy=process.argv.includes('--passy');
  const {rows,errors,pair,streetRows}=await tab.evaluate('('+measure.toString()+')('+JSON.stringify(pin)+','+passy+')');
  if(passy){
    console.log(JSON.stringify(streetRows));
    assert.equal(streetRows.length,6);
    for(const row of streetRows){
      assert(row.direct>500 && new Set(row.calls).size===1);
      assert(row.shadow?row.blocked>.9*row.direct:row.blocked<.1*row.direct);
    }
  }
  assert.deepEqual(errors,[]);
  for(const row of rows)console.log(JSON.stringify(row));
  console.log(pair);
  assert(pair.dark.every(n=>n>100) && new Set(pair.calls).size===1);
  assert.equal(rows.length,6);
  for(const row of rows){
    assert(row.changed>500 && row.mean<1 && row.peak<=2);
    assert(new Set(row.calls).size===1);
  }
});
