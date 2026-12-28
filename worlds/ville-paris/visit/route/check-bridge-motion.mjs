// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import * as T from 'three';

export async function film(tab,out,run){
  const bases=(await tab.evaluate('passes.matrices.map(m=>m.slice(12,15))')).map(p=>new T.Vector3(...p));
  const start=new T.Vector3(-59.25,.514,-91.03);
  const post=bases.findIndex(p=>p.distanceTo(new T.Vector3(-54.29,-1.14,-89.995))<.01);
  assert(post>=0 && post+2<bases.length);
  const along=bases[post+2].clone().sub(bases[post]).setY(0).normalize();
  const across=bases[post+1].clone().sub(bases[post]).setY(0).normalize();
  assert(Math.abs(along.dot(across))<.001);
  const left=new T.Vector3(along.z,0,-along.x);
  const axis=Math.atan2(along.z,along.x);
  const smooth=t=>.5-.5*Math.cos(Math.PI*T.MathUtils.clamp(t,0,1));
  run.fps=30;
  const count=10*run.fps;
  const prefix=run.original?'before':'after';
  for(let i=0;i<count;i++){
    const t=i/(count-1),travel=t-.82*Math.sin(2*Math.PI*t)/(2*Math.PI);
    const p=start.clone().addScaledVector(along,14.4*travel).addScaledVector(left,.5*smooth(t));
    const yaw=T.MathUtils.lerp(.206,axis,smooth((t-.05)/.72));
    const pitch=.163+.086*smooth(t/.35)-.235*smooth((t-.35)/.60);
    const eye=p.toArray(),target=p.add(new T.Vector3(Math.cos(yaw),Math.tan(pitch),Math.sin(yaw))).toArray();
    const {png,...row}=await tab.evaluate('('+frame+')(...'+JSON.stringify([eye,target])+')');
    if(run.original)assert.equal(row.main.profiles,0);
    else assert(row.main.profiles>0 && row.main.beams>0);
    run.views.push({i,eye,target,...row});
    await writeFile(join(out,prefix+'-'+String(i).padStart(3,'0')+'.png'),Buffer.from(png,'base64'));
    if(i%30===0)console.log(prefix,i,row.main.profiles);
  }
  assert.equal(new Set(run.views.map(v=>v.hash)).size,count);
}

async function frame(eye,target){
  const {draw,bytes,hash}=passes.motion, pixels=bytes();
  const row=draw('auto',eye,target,pixels);
  const png=passes.r.domElement.toDataURL('image/png').split(',')[1];
  return {...row,png,hash:await hash(pixels)};
}

// Run inside the isolated visit. Keep scene order, shadow geometry and
// shader state fixed. Only the selected geometry IDs differ between draws.
async function install(mode){
  const THREE=await import('three');
  const {r,motion,camera}=window.passes;
  const {draw,bytes,hash,mesh,select,placements,kit,width}=motion;
  const active=kit.columnProjection(mode),controls={};
  for(const name of ['view','radial','mean']){
    if(name===active)continue;
    controls[name]=kit.columnBatch(r,placements,mesh.material,mode,name);
  }
  const fine=bytes(),current=bytes(),held=bytes(),history={};
  let recorded,mirror;
  mesh.onBeforeRender=function(...args){
    const option=passes.mode,target=r.getRenderTarget();
    const pass=args[2]===camera?'main':'mirror';
    if(pass==='main'){
      if(target)throw Error('Main eye rendered to an unexpected target');
    }else{
      mirror??=args[2];
      if(args[2]!==mirror || target?.width!==640 || target.height!==360)
        throw Error('Unexpected secondary view');
    }
    if(option===active){
      select.apply(this,args);
    }else{
      const control=controls[option]?.mesh;
      if(control){
        control.matrixWorld.copy(mesh.matrixWorld);
        control.onBeforeRender(...args);
      }
      for(let i=0;i<mesh.instanceCount;i++){
        const id=control?control.getGeometryIdAt(i):option[pass]?.[i]??0;
        if(mesh.getGeometryIdAt(i)!==id)mesh.setGeometryIdAt(i,id);
      }
      THREE.BatchedMesh.prototype.onBeforeRender.apply(this,args);
    }
    if(recorded){
      if(recorded[pass])throw Error('Duplicate column pass for '+pass);
      recorded[pass]={
        ids:Array.from({length:mesh.instanceCount},(_,i)=>mesh.getGeometryIdAt(i)),
        visible:new Set(mesh._indirectTexture.image.data.subarray(0,mesh._multiDrawCount))
      };
    }
  };
  function capture(option,eye,target,dst){
    recorded={};
    const row=draw(option,eye,target,dst);
    const selection=recorded;
    recorded=null;
    for(const pass of ['main','mirror']){
      if((selection[pass]?.visible.size??0)!==(row[pass]?.ranges??0))
        throw Error('Inconsistent submitted ID count for '+pass);
    }
    // The light usually has a cached shadow after setup.
    if(row.shadow && (row.shadow.shapes?.[1124]!==mesh.instanceCount ||
        row.shadow.ranges!==mesh.instanceCount))throw Error('Unexpected depth selection');
    return {row,selection};
  }
  function checkSelection(expected,actual,levels){
    for(const pass of ['main','mirror']){
      const a=expected[pass],b=actual[pass];
      if(!a && !b)continue;
      if(!a || !b || a.visible.size!==b.visible.size ||
          [...a.visible].some(i=>!b.visible.has(i)) ||
          b.ids.some((id,i)=>id!==(levels?.[pass]??a.ids)[i]))
        throw Error('Unexpected geometry replay for '+pass);
    }
  }
  function difference(b){
    let over16=0,edge=0,peak=0,total=0;
    for(let i=0;i<b.length;i+=4){
      if(current[i+3]!==b[i+3])throw Error('Alpha changed');
      const d=Math.max(Math.abs(current[i]-b[i]),Math.abs(current[i+1]-b[i+1]),
        Math.abs(current[i+2]-b[i+2]));
      if(d>16){
        over16++;
        if(Math.abs(i/4%width+.5-width/2)>.4*width)edge++;
      }
      peak=Math.max(peak,d);
      total+=d;
    }
    return {over16,edge,peak,total};
  }
  motion.test=async(eye,target,closing,prime)=>{
    const {row:reference}=capture('full',eye,target,fine);
    const result={full:reference,hash:await hash(fine)};
    for(const name of ['view','radial','mean']){
      const warm=prime && capture(name,eye,target,held);
      const {row,selection:next}=capture(name,eye,target,current);
      if(warm)checkSelection(warm.selection,next);
      row.error=difference(fine);
      if(closing)row.hash=await hash(current);
      const previous=history[name],override={};
      let changed=0;
      for(const pass of ['main','mirror']){
        const now=next[pass],last=previous?.[pass];
        let switches=0,common=0;
        if(now){
          override[pass]=now.ids.slice();
          if(last)for(const i of now.visible){
            // Entering or leaving the frustum is not a switch. Keep all
            // newly admitted slots at their current levels for the replay.
            if(!last.visible.has(i))continue;
            common++;
            if(now.ids[i]!==last.ids[i]){
              override[pass][i]=last.ids[i];
              switches++;
            }
          }
        }
        changed+=switches;
        row[pass+'Changes']={common,switches};
      }
      if(changed){
        const replay=capture(override,eye,target,held);
        checkSelection(next,replay.selection,override);
        row.replacement=difference(held);
      }
      history[name]=next;
      result[name]=row;
    }
    return result;
  };
  motion.release=()=>{
    mesh.onBeforeRender=select;
    for(const {mesh,levels} of Object.values(controls)){
      mesh.dispose();
      for(const {geometry} of levels)geometry.dispose();
    }
  };
  return active;
}

export async function measure(tab,at,run){
  run.active=await tab.evaluate('('+install+')('+JSON.stringify(run.mode)+')');
  assert.equal(run.active,run.height===720?'mean':'radial');
  const start=new T.Vector3(...at(37).eye),end=new T.Vector3(...at(38).eye);
  const forward=new T.Vector3(0,0,-1).applyQuaternion(new T.Quaternion(...at(38).aim));
  const up=new T.Vector3(0,1,0);
  for(const path of ['turn','walk']){
    const steps=path==='turn'?36:20;
    for(let i=0;i<=steps;i++){
      const eye=path==='turn'?start:start.clone().lerp(end,i/steps);
      const ray=path==='turn'?forward.clone().applyAxisAngle(up,2*Math.PI*(i%steps)/steps):forward;
      const pose=[eye.toArray(),ray.clone().add(eye).toArray()];
      const closing=path==='turn' && (i===0 || i===steps);
      const result=await tab.evaluate('passes.motion.test(...'+JSON.stringify([...pose,closing,i===0])+')');
      for(const name of ['view','radial','mean']){
        const row=result[name];
        for(const pass of ['main','mirror']){
          assert.equal(row[pass]?.calls,result.full[pass]?.calls);
          if(path==='turn' && name!=='view')assert.equal(row[pass+'Changes'].switches,0);
        }
      }
      run.views.push({path,i,pose,...result});
      if(i%5===0)console.log(run.mode,path,i,...['view','radial','mean'].map(k=>result[k].error.over16));
    }
    if(path==='turn'){
      const first=run.views[0],last=run.views.at(-1);
      assert.equal(first.hash,last.hash);
      for(const key of ['radial','mean'])assert.equal(first[key].hash,last[key].hash);
    }
    // Count each of the 36 distinct headings once and all 20 new eyes.
    const views=run.views.slice(-steps);
    const summary=run[path]={};
    for(const key of ['view','radial','mean']){
      const rows=views.map(v=>v[key]);
      const sum=f=>rows.reduce((s,v)=>s+f(v),0);
      summary[key]={
        main:sum(v=>v.main?.profiles??0),mirror:sum(v=>v.mirror?.profiles??0),
        switches:sum(v=>v.mainChanges.switches),mirrorSwitches:sum(v=>v.mirrorChanges.switches),
        spatial:sum(v=>v.error.over16),edge:sum(v=>v.error.edge),
        worst:Math.max(...rows.map(v=>v.error.over16)),
        replaced:sum(v=>v.replacement?.over16??0),
        worstReplaced:Math.max(...rows.map(v=>v.replacement?.over16??0)),
      };
    }
    console.log(run.mode,path,JSON.stringify(summary));
    if(path==='turn'){
      const active=summary[run.active];
      assert(summary.view.switches>0 && summary.view.worstReplaced>0);
      assert(active.main+active.mirror<=summary.view.main+summary.view.mirror);
      assert(active.worst<run.height**2*16/9*.001);
    }else assert(summary[run.active].switches>0,'Missing approach transitions');
  }
  await tab.evaluate('passes.motion.release()');
}
