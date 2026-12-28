// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Controlled moving-listener trial. No sound device or live region required.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

const [manifest,out]=process.argv.slice(2);
const dry=JSON.parse(await readFile(join(out,'drive.json')));
const wet=JSON.parse(await readFile(join(out,'drive.wet.json')));
const {frames,solids,crossings,speed,hz}=dry;
assert.deepEqual([dry.surface,dry.rolling_db,dry.friction],['dry-asphalt',0,Math.fround(.85)]);
assert.deepEqual([wet.surface,wet.rolling_db,wet.friction],['wet-asphalt',4,Math.fround(.48)]);
for(const field of ['hz','speed','crossings','solids']) assert.deepEqual(wet[field],dry[field]);
assert.equal(wet.frames.length,frames.length);
const seconds=frames.length/hz,rate=48000;
assert.equal(hz,60);
assert.equal(seconds,12);
const [x,y,z]=frames[0].center_m;
const [[, ,entry],[,,exit]]=solids[0];
const width=solids[1][0][0],height=solids[2][0][1];
const eye=[0,2.33,-5.4];
assert.deepEqual(crossings,[entry,exit].map(at=>frames.findIndex(f=>f.center_m[2]>=at)));
for(const [i,state] of frames.entries()){
  assert.equal(state.tick,frames[0].tick+i);
  const other=wet.frames[i];
  assert.equal(other.tick,state.tick);
  assert(other.wheel_contacts.every(Boolean) && other.wheel_loads_n.every(n=>n>0));
  assert.deepEqual(other.center_m,state.center_m);
  assert.deepEqual(other.rotation_xyzw,state.rotation_xyzw);
  assert(state.wheel_contacts.length===4 && state.wheel_contacts.every(Boolean));
  assert(Math.hypot(...state.center_m.map((v,k)=>v-[x,y,z+speed*i/hz][k]))<.005);
}

function acousticScene(covered,mode,road){
  const surfaces=[];
  function face(id,quadM){
    surfaces.push({id,quadM,acoustic:'concrete',collision:'road'});
  }
  face('floor',[[-width,0,-60],[-width,0,260],[width,0,260],[width,0,-60]]);
  if(covered){
    face('roof',[[-width,height,entry],[width,height,entry],[width,height,exit],[-width,height,exit]]);
    for(const a of [-width,width]){
      const quad=[[a,0,entry],[a,height,entry],[a,height,exit],[a,0,exit]];
      face(a<0?'west':'east',a<0?quad:quad.reverse());
    }
  }
  // The head looks down +Z. One shared motion drives the listener and
  // the existing tyre/engine voice, including the audio preroll.
  const pitch=Math.atan2(1.55,7.8);
  const reverb={secondsT60:mode==='fixed'||mode==='early'?[.65,.55,.4]:'fromFaces',
    gainDb:mode==='early'||(mode==='room'&&!covered)?-120:-9};
  if(mode==='room' && covered)
    reverb.room={minM:[-width,0,entry],maxM:[width,height,exit],fadeM:1};
  return {
    asset:{version:'2.0',extras:{
      osageObject:{version:1,id:'tunnel-drive',collisionMaterials:{road:{friction:road.friction,restitution:0}},
        acousticMaterials:{concrete:{absorption:[.03,.05,.08],transmission:[0,0,0],scattering:.15}}},
      osageSound:{version:0,contactSounds:{road:{hardness:.8}}}
    }},
    scene:0,scenes:[{nodes:[0],extras:{osageSound:{
      seconds,seed:18,loudnessLufs:-23,listener:{node:['street','vehicle','camera']},
      reverb,air:{celsius:20,humidityPercent:50}
    }}}],
    nodes:[
      {children:[1],extras:{osage:{id:'street'},osageSound:{surfaces}}},
      {children:[2],translation:[x,y,z],extras:{osage:{id:'vehicle'},osageSound:{
        motion:{alongM:[0,0,1],speedKmh:3.6*speed},
        emitters:[{id:'running',voice:'car',params:{rolling_db:road.rolling_db},positionM:[0,0,0],gainDb:0}]
      }}},
      {translation:eye,rotation:[0,Math.cos(pitch/2),Math.sin(pitch/2),0],extras:{osage:{id:'camera'}}}
    ]
  };
}

function pcm(path){
  const bytes=execFileSync('ffmpeg',['-nostdin','-loglevel','error','-i',path,'-map','0:a:0','-f','s16le','-'],
    {maxBuffer:rate*seconds*4+65536});
  assert.equal(bytes.length,rate*seconds*4);
  return bytes;
}
async function renderSound(name,covered,mode,road=dry){
  const json=join(out,name+'.json'),wav=join(out,name+'.wav');
  await writeFile(json,JSON.stringify(acousticScene(covered,mode,road),null,2));
  const report=execFileSync('target/release/paris-soundscape',['render','--scene',json,'--out',wav,
    '--quality','reference','--gain-db','0'],{encoding:'utf8'});
  console.log(report);
  assert.match(report,/samples held at the limit: 0\b/);
  assert.match(report,/1\.0 voices a block/);
  const bytes=pcm(wav);
  for(let i=0;i<bytes.length;i+=2) assert(Math.abs(bytes.readInt16LE(i))<32767);
  return bytes;
}
async function compare(mode){
  const suffix=mode==='fixed'?'':'-'+mode;
  const open=await renderSound('open'+suffix,false,mode);
  const covered=await renderSound('tunnel'+suffix,true,mode);
  function measure(start,end){
    let a=0,b=0,d=0;
    for(let i=Math.round(start*rate)*4;i<Math.round(end*rate)*4;i+=2){
      const u=open.readInt16LE(i),v=covered.readInt16LE(i);
      a+=u*u;b+=v*v;d+=(u-v)**2;
    }
    assert(a>0 && b>0);
    return {start,end,gainDb:10*Math.log10(b/a),residualRms:Math.sqrt(d/((end-start)*rate*2))/32768};
  }
  const windows=[measure(1,2.5),measure(4,8.5),measure(10,11.5)];
  const bins=Array.from({length:seconds*20},(_,i)=>measure(i/20,(i+1)/20));
  const changes=bins.filter(b=>b.residualRms>windows[1].residualRms*.1);
  const onset=changes[0]?.start,release=changes.at(-1)?.end;
  const tolerance=Math.abs(eye[2])/speed+.1;
  const timing=Math.abs(onset-entry/speed)<=tolerance && Math.abs(release-exit/speed)<=tolerance;
  const contrast=windows.map(v=>20*Math.log10(v.residualRms/windows[1].residualRms));
  const sustained=changes.length>=3 && changes.every((v,i)=>!i || v.start===changes[i-1].end);
  return {windows,onset,release,tolerance,timing,contrast,sustained};
}
const fixed=await compare('fixed'),early=await compare('early'),faces=await compare('faces'),room=await compare('room');
console.log({fixed,early,faces,room});
for(const result of [room,early]){
  assert(result.timing && result.sustained);
  assert(result.windows[1].gainDb>=1);
  assert(result.contrast[0]<=-20 && result.contrast[2]<=-20);
}

// Both physics runs supply the same trajectory. Change the rolling
// gain at the source, keeping propagation and engine excitation fixed.
const dryAudio=pcm(join(out,'tunnel-room.wav'));
const wetAudio=await renderSound('tunnel-wet',true,'room',wet);
const rolling=room.windows.map(({start,end})=>{
  let a=0,b=0;
  for(let i=start*rate*4;i<end*rate*4;i+=2){
    a+=dryAudio.readInt16LE(i)**2;
    b+=wetAudio.readInt16LE(i)**2;
  }
  const gainDb=10*Math.log10(b/a);
  assert(gainDb>0 && gainDb<wet.rolling_db);
  return {start,end,gainDb};
});
console.log({rolling});

async function stage({solids,eye,width,height,entry,exit}){
  const map=document.createElement('script');
  map.type='importmap';
  map.textContent=JSON.stringify({imports:{three:'/three/build/three.module.js'}});
  document.head.append(map);
  const T=await import('three');
  const {roadBody}=await import('/route/road-view.js');
  const renderer=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
  renderer.setSize(768,432);
  const gl=renderer.getContext();
  const backend=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  if(!backend.includes('SwiftShader')) throw Error(backend);
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(58,16/9,.08,230);
  scene.background=new T.Color(0x9ebad2);
  scene.fog=new T.FogExp2(0xc0cddb,.009);
  const sky=new T.HemisphereLight(0xfffaf3,0x8094ac,1.8);
  const sun=new T.DirectionalLight(0xffe6bb,2.1);
  sun.position.set(6,9,-3);
  scene.add(sky,sun);
  // Keep lighting inside the covered section local to the moving car.
  const batches=new Map(),matrix=new T.Matrix4();
  function box(x,y,z,w,h,d,color,lit=false){
    const key=color+(lit?0x1000000:0);
    if(!batches.has(key)) batches.set(key,[]);
    batches.get(key).push(matrix.makeScale(w,h,d).setPosition(x,y,z).clone());
  }
  for(const [lo,hi] of solids){
    const c=lo.map((v,k)=>(v+hi[k])/2),size=hi.map((v,k)=>v-lo[k]);
    box(...c,...size,0x767f87);
  }
  const span=exit-entry,mid=(exit+entry)/2;
  for(const [a,b,color] of [[-60,entry,0x48515b],[entry,exit,0x242631],[exit,260,0x48515b]]){
    box(0,-.1,(a+b)/2,2*width,.2,b-a,color);
    for(const sign of [-1,1]){
      box(sign*5.25,.006,(a+b)/2,.12,.012,b-a,0xe3e0cc);
      box(sign*5.78,.16,(a+b)/2,.44,.32,b-a,0x858889);
    }
  }
  for(let z=-10;z<260;z+=6) box(0,.009,z,.16,.018,3,0xf5ebcf);
  for(const sign of [-1,1]){
    box(sign*5.96,1.75,mid,.08,3,span,0x494e5c);
    box(sign*5.9,1.18,mid,.045,.13,span,0xffb263,true);
    box(sign*5.9,1,mid,.045,.04,span,0xe5ddd0);
    box(sign*3,height-.08,mid,.42,.16,span,0x212732);
    for(let z=entry+2;z<exit;z+=5){
      box(sign*3,height-.18,z,.24,.055,2.7,0xffedbe,true);
      box(sign*5.86,2.35,z,.12,4.25,.15,0x5d6570);
      box(sign*5.78,.62,z,.06,.14,.26,0xffe1ae,true);
    }
    for(const portal of [entry,exit]){
      box(sign*6.9,2.6,portal,1.8,5.2,.9,0xc0b29d);
      box(sign*3.1,4.8,portal-.36,1.7,.45,.05,0x263646);
      box(sign*3.1,4.8,portal-.4,.62,.1,.05,0x50f7bc,true);
    }
    for(let z=-15;z<256;z+=12){
      if(z>entry-5 && z<exit+5) continue;
      box(sign*6.5,.4,z,.15,.8,11.98,0x858585);
      box(sign*6.5,.9,z,.12,.12,12,0x434956);
      box(sign*6.5,3.8,z,.11,7.6,.11,0x424957);
      box(sign*5.6,7.6,z,1.9,.12,.22,0x424957);
      box(sign*4.9,7.49,z,.55,.09,.21,0xfff0cc,true);
    }
  }
  // An authored quayside background outside the driveable strip.
  box(24,-1.2,90,35,.1,340,0x40758a);
  for(const sign of [-1,1]){
    const x=sign<0?-15:53;
    for(let n=0;n<28;n++){
      const z=10*n-15,floors=4+(n*7)%3;
      box(x,1.5*floors-.5,z,10,3*floors+1,9.95,[0xe6d4b8,0xbcae9c,0xdbcdbb][n%3]);
      box(x,3*floors+1,z,10.2,2,10,0x465269);
      for(let f=0;f<floors;f++){
        box(x-sign*5,3*f+2.9,z,.44,.14,10,0xffefcd);
        for(let i=-3;i<=3;i+=2) box(x-sign*5,3*f+1.6,z+i,.12,1.9,1.04,0x3e5264);
      }
    }
  }
  const unit=new T.BoxGeometry();
  for(const [key,transforms] of batches){
    const color=key&0xffffff;
    const material=key>0xffffff?new T.MeshBasicMaterial({color}):new T.MeshLambertMaterial({color});
    const mesh=new T.InstancedMesh(unit,material,transforms.length);
    transforms.forEach((m,i)=>mesh.setMatrixAt(i,m));
    scene.add(mesh);
  }
  const {car,wheels}=roadBody();
  car.visible=true;
  scene.add(car);
  const shadow=new T.Mesh(new T.PlaneGeometry(2.05,4.4),new T.MeshBasicMaterial({color:0x10121a,transparent:true,opacity:.58}));
  shadow.rotation.x=-Math.PI/2;
  scene.add(shadow);
  const lamps=new T.PointLight(0xffd69a,0,9);
  scene.add(lamps);
  const boxes=solids.map(([lo,hi])=>new T.Box3(new T.Vector3(...lo),new T.Vector3(...hi)));
  const aim=new T.Vector3(),v=new T.Vector3();
  globalThis.frame=state=>{
    car.position.fromArray(state.center_m);
    car.quaternion.fromArray(state.rotation_xyzw).normalize();
    const z=car.position.z;
    for(const wheel of wheels){
      wheel.position.y=.30-car.position.y;
      wheel.rotation.x=z/.30;
    }
    shadow.position.set(car.position.x,.022,z);
    camera.position.fromArray(eye).add(car.position);
    camera.lookAt(aim.set(0,.78,2.4).add(car.position));
    const under=T.MathUtils.smoothstep(z,entry-1,entry+1)-T.MathUtils.smoothstep(z,exit-1,exit+1);
    // Only the foreground should dim. The street beyond the portal stays sunlit.
    car.traverse(o=>{if(o.isMesh && o.material.isMeshStandardMaterial){
      o.material.userData.original??=o.material.color.clone();
      o.material.color.copy(o.material.userData.original).multiplyScalar(1-.72*under);
    }});
    lamps.position.set(car.position.x,height-.3,z-1.6);
    lamps.intensity=under*(9+3*Math.cos(2*Math.PI*(z-entry-2)/5));
    let clearance=Infinity;
    for(let i=0;i<=32;i++){
      v.lerpVectors(camera.position,aim,i/32);
      clearance=Math.min(clearance,v.y,...boxes.map(b=>b.distanceToPoint(v)));
    }
    renderer.render(scene,camera);
    return {clearance,png:renderer.domElement.toDataURL().split(',')[1]};
  };
  return backend;
}
const images=join(out,'images');
await mkdir(images,{recursive:true});
let clearance=Infinity;
const backend=await withReplayBrowser(manifest,async tab=>{
  const config={solids,eye,width,height,entry,exit};
  const backend=await tab.evaluate('('+stage.toString()+')('+JSON.stringify(config)+')');
  for(let i=0;i<frames.length;i+=2){
    const result=await tab.evaluate('frame('+JSON.stringify(frames[i])+')');
    clearance=Math.min(clearance,result.clearance);
    await writeFile(join(images,String(i/2).padStart(3,'0')+'.png'),Buffer.from(result.png,'base64'));
  }
  return backend;
});
assert(clearance>.2);
const video=join(out,'tunnel.mp4');
execFileSync('ffmpeg',['-nostdin','-loglevel','error','-y','-framerate','30','-i',join(images,'%03d.png'),
  '-i',join(out,'tunnel-room.wav'),'-frames:v',String(frames.length/2),'-threads','3',
  '-c:v','libx264','-pix_fmt','yuv420p','-crf','16','-c:a','alac','-movflags','+faststart',video]);
const pts=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v','-show_entries',
  'frame=best_effort_timestamp_time','-of','json',video])).frames;
assert.equal(pts.length,frames.length/2);
assert(pts.every((f,i)=>Math.abs(Number(f.best_effort_timestamp_time)-i/30)<1e-6));
const audio=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a','-show_entries',
  'stream=start_time,sample_rate,channels','-of','json',video])).streams;
assert.equal(audio.length,1);
assert.equal(Number(audio[0].start_time),0);
assert.equal(Number(audio[0].sample_rate),rate);
assert.equal(audio[0].channels,2);
assert(pcm(video).equals(pcm(join(out,'tunnel-room.wav'))));
// Reuse the identical coasting poses for the listening comparison.
const wetVideo=join(out,'tunnel-wet.mp4');
execFileSync('ffmpeg',['-nostdin','-loglevel','error','-y','-i',video,'-i',join(out,'tunnel-wet.wav'),
  '-map','0:v:0','-map','1:a:0','-c:v','copy','-c:a','alac','-movflags','+faststart',wetVideo]);
assert(pcm(wetVideo).equals(wetAudio));
const receipt={backend,seconds,frames:pts.length,entry,exit,clearance,windows:room.windows,room,fixed,early,faces,rolling};
await writeFile(join(out,'receipt.json'),JSON.stringify(receipt,null,2));
console.log({video,clearance,frames:pts.length,seconds});
