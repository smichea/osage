// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {checkFoliageReflection,foliageAreaThresholds} from '../../../../crates/osage-hologram/web/check-foliage-reflection.mjs';

async function setupFoliage(checkReflection,areaThresholds){
  const T=await import('three');
  const {cygnesSites,crossedGrove,crownResources}=await import('/route/conditions.js');
  const {crownInput}=await import('/route/cygnes-cards.js');
  const {directionalAtlas}=await import('/crates/osage-hologram/web/directional-atlas.mjs');
  const {foliageLayout}=await import('/crates/osage-hologram/web/foliage-layout.mjs');
  const {foliageViews}=await import('/crates/osage-hologram/web/foliage-views.mjs');
  const {replaceIndexedTail}=await import('/crates/osage-hologram/web/indexed-replacement.mjs');
  const {r,camera,scene,motion,bank}=window.passes,gl=r.getContext();
  const trees=scene.getObjectByName('Foliage views'),ground=trees.parent;
  const model=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes-tree-0');
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(n=>n.castShadow);
  const sites=cygnesSites(ground,model.geometry),{roots,start}=sites;
  const begin=performance.now(),resources=crownResources(model.geometry);
  const middle=performance.now(),input=crownInput(model.geometry),atlas=directionalAtlas(input);
  const end=performance.now();
  const crossed=crossedGrove(ground,sites,resources,replaceIndexedTail);
  const bytes=g=>g.index.array.byteLength+Object.values(g.attributes).reduce((s,a)=>s+a.array.byteLength,0);
  const original=ground.geometry,shadowMask=ground.layers.mask;
  if(shadowMask!==1<<30 || !sun.shadow.camera.layers.test(ground.layers) ||
     !ground.castShadow || trees.castShadow || !trees.receiveShadow)throw Error('Incorrect layer selection');
  crossed.mesh.visible=false;
  crossed.mesh.receiveShadow=true;
  ground.add(crossed.mesh);
  const pixels=motion.bytes();
  // Use the installed geometry and caster in all directional draws.
  // Only borrow the comparison batch's original half-cutoff material.
  const active=trees.material;
  if(!active.defines.FOLIAGE_FOOTPRINT)throw Error('Missing target cutoff');
  const fixed=foliageViews([roots[0].matrix],atlas,{base:ground,keep:start,tint:[.38,.72]});
  const reference=motion.bytes();
  function difference(){
    let changed=0,over16=0,peak=0;
    for(let i=0;i<pixels.length;i+=4){
      const error=Math.max(Math.abs(pixels[i]-reference[i]),Math.abs(pixels[i+1]-reference[i+1]),
                           Math.abs(pixels[i+2]-reference[i+2]));
      if(error)changed++;
      if(error>16)over16++;
      peak=Math.max(peak,error);
    }
    return {changed,over16,peak};
  }
  window.passes.compareTrees=async(label,eye,aim,condition,save)=>{
    if(document.querySelector('#visit-condition').value!==condition)bank.preset(condition);
    const draws={},images={},hashes={},counts={};
    const river=scene.getObjectsByProperty('isMesh',true).find(n=>n.material.userData?.seine).material.userData.seine;
    const buffer=r.renderBufferDirect,drawTrees=river.drawTrees,packed=trees.geometry;
    if(!drawTrees)throw Error('Missing reflection layer');
    let water;
    try{
      for(const [name,mesh] of [['crossed',crossed.mesh],['directional',trees],['footprint',trees],['sorted',trees]]){
        river.drawTrees=name==='sorted'?drawTrees:undefined;
        trees.material=name==='directional'?fixed.mesh.material:active;
        trees.visible=mesh===trees;
        crossed.mesh.visible=!trees.visible;
        sun.shadow.needsUpdate=true;
        const seen=counts[name]={main:0,mirror:0,shadow:0};
        r.renderBufferDirect=function(c,s,g,m,n){
          const result=buffer.apply(this,arguments);
          if(n===mesh){
            const pass=r.getRenderTarget()?'mirror':'main';
            if(m.isMeshDepthMaterial)throw Error('Proxy cast a shadow');
            seen[pass]++;
            if(n===trees){
              const uniforms=r.properties.get(m).uniforms;
              const value=uniforms.foliageSamples.value;
              const split=name==='sorted' && pass==='mirror';
              const over=split && seen.mirror===2;
              if((g!==packed)!==split || m.transparent!==over || m.depthWrite===over)
                throw Error('Wrong reflection layer');
              if(value!==(pass==='main' || over))throw Error('Wrong coverage in '+pass);
              if(!!uniforms.foliageSingleTarget?.value!==((name==='footprint' || split && !over) && pass==='mirror'))
                throw Error('Wrong footprint state in '+pass);
            }
          }
          if(n===ground && m.isMeshDepthMaterial){
            if(g!==original)throw Error('Shadow source changed');
            seen.shadow++;
          }
          return result;
        };
        draws[name]=motion.draw('auto',eye,aim,pixels);
        if(trees.geometry!==packed)throw Error('Lost packed geometry');
        if(name==='directional')reference.set(pixels);
        if(name==='footprint')water=difference();
        if(save)images[name]=r.domElement.toDataURL('image/png').split(',')[1];
        hashes[name]=await motion.hash(pixels);
        for(let i=3;i<pixels.length;i+=4)if(pixels[i]!==255)throw Error('Nonopaque canvas');
      }
    }finally{
      river.drawTrees=drawTrees;
      r.renderBufferDirect=buffer;
      trees.material=active;
      trees.visible=true;
      crossed.mesh.visible=false;
    }
    return {label,draws,counts,images,hashes,water,sortedWater:difference()};
  };

  window.passes.treeSamples=motionChecks=>{
    fixed.dispose();
    crossed.mesh.removeFromParent();
    const sample=new T.Scene(),eye=camera.clone(),n=8;
    sample.background=new T.Color(0);
    for(const light of scene.children.filter(m=>m.visible && m.isLight)){
      const copy=light.clone();
      copy.castShadow=false;
      sample.add(copy);
    }
    const full=new T.InstancedMesh(model.geometry,model.material,n);
    const matrices=roots.slice(0,n).map(row=>row.matrix),centre=new T.Vector3();
    for(let i=0;i<n;i++){
      full.setMatrixAt(i,matrices[i]);
      centre.addScaledVector(roots[i].root,1/n);
    }
    centre.y+=5;
    const axis=roots[6].root.clone().sub(roots[0].root).normalize(),up=new T.Vector3(0,1,0);
    const tint=[.38,.72];
    const nearest=foliageViews(matrices,atlas,{nearest:true,tint});
    const hard=foliageViews(matrices,atlas,{coverage:false,tint});
    const upright=foliageViews(matrices,directionalAtlas(input,false),{tint});
    const candidates={crossed:new T.Mesh(crossed.mesh.geometry,crossed.mesh.material),
      nearest:nearest.mesh,hard:hard.mesh,upright:upright.mesh,directional:new T.Mesh(trees.geometry,trees.material)};
    const alternatives={direct:{size:64},box:{size:64,filter:'box'},eight:{layers:8},
      eightDirect:{size:64,layers:8},eightBox:{size:64,layers:8,filter:'box'}};
    const reflected=(image,count=1,detailTarget)=>foliageViews(matrices.slice(0,count),image,
      {tint,sortedReflection:true,detailTarget});
    const footprint=image=>(target,count=1)=>foliageViews(matrices.slice(0,count),image,{tint,footprintTarget:t=>t===target});
    const layouts={directional:foliageLayout()},batches=[],reflections={footprint:footprint(atlas)};
    for(const [name,options] of Object.entries(alternatives)){
      const smaller=directionalAtlas(input,true,options);
      if(smaller.half!==atlas.half || ['axis','centre'].some(field=>smaller[field].some((v,i)=>v!==atlas[field][i])))
        throw Error('Placement changed with the atlas');
      layouts[name]=foliageLayout(options);
      const batch=foliageViews(matrices,smaller,{tint});
      batches.push(batch);
      candidates[name]=batch.mesh;
      reflections[name]=(_,count,detailTarget)=>reflected(smaller,count,detailTarget);
      if(smaller.layers===12)reflections[name+'Footprint']=footprint(smaller);
    }
    const {width,height}=motion;
    let w,h;
    function windowSize(count){
      w=count===1?192:Math.min(width,864);
      h=224;
      r.setSize(w,h,false);
      eye.setViewOffset(width,height,(width-w)/2,(height-h)/2,w,h);
      full.count=count;
      candidates.crossed.geometry.setDrawRange(start,count*18);
      for(const [name,m] of Object.entries(candidates))
        if(name!=='crossed')m.geometry.setDrawRange(name==='directional'?start:0,count*6);
    }
    // Opaque covered samples have the same colour in the two renders.
    // Only the uncovered fraction changes. Check all three channels
    // agree within one code value of rounding on each resolve.
    function render(mesh){
      sample.add(mesh);
      function read(colour){
        sample.background.setHex(colour);
        r.render(sample,eye);
        const data=new Uint8Array(4*w*h);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        if(gl.getError()!==gl.NO_ERROR || !r.info.render.calls)throw Error('Invalid sample');
        return data;
      }
      const rgb=read(0),white=read(0xffffff);
      sample.remove(mesh);
      const alpha=new Float32Array(w*h);
      let area=0;
      for(let j=0;j<w*h;j++){
        const q=j*4,red=white[q]-rgb[q];
        if(Math.abs(white[q+1]-rgb[q+1]-red)>2 || Math.abs(white[q+2]-rgb[q+2]-red)>2)
          throw Error('Background-dependent coverage');
        const a=alpha[j]=1-red/255;
        if(!a)continue;
        if(!j || j%w===0 || j%w===w-1 || j<w || j>=w*(h-1))throw Error('Clipped sample');
        area+=a;
      }
      if(!(area>0))throw Error('Empty image');
      return {alpha,rgb,area};
    }
    function score(ref,proxy,prev){
      let overlap=0,union=0,sum=0,refPixels=0,changed=0;
      const residual=new Float32Array(ref.alpha.length);
      for(let j=0;j<ref.alpha.length;j++){
        const a=ref.alpha[j],b=proxy.alpha[j],k=j*4;
        if(a>0)refPixels++;
        overlap+=Math.min(a,b);
        union+=Math.max(a,b);
        residual[j]=b-a;
        if(prev)changed+=Math.abs(residual[j]-prev.residual[j]);
        if(a || b)for(let q=k;q<k+3;q++)sum+=Math.abs(ref.rgb[q]-proxy.rgb[q]);
      }
      return {area:ref.area,residual,metrics:{iou:overlap/union,mae:sum/(3*refPixels),
        change:prev?2*changed/(prev.area+ref.area):0}};
    }
    function frame(prev){
      const ref=render(full),scores={};
      for(const [name,m] of Object.entries(candidates)){
        const measured=score(ref,render(m),prev?.[name]);
        scores[name]=measured.metrics;
        if(prev)prev[name]=measured;
      }
      return scores;
    }

    const still=[],moving=[],lateral=[],seams=[];
    let reflection;
    const range={...trees.geometry.drawRange};
    try{
      windowSize(n);
      for(const distance of [150,300,600])for(const degrees of [0,35]){
        const direction=axis.clone().cross(up).applyAxisAngle(up,degrees*Math.PI/180);
        eye.position.copy(centre).addScaledVector(direction,distance);
        eye.lookAt(centre);
        still.push({distance,degrees,...frame()});
      }
      if(motionChecks){
        windowSize(1);
        const pivot=new T.Vector3().fromArray(atlas.centre).applyMatrix4(matrices[0]);
        const yaw=Math.atan2(matrices[0].elements[8],matrices[0].elements[0]);
        for(const distance of [150,300,600])for(const degrees of [0,7.5,15,null,22.5,180]){
          const prev={},frames=[];
          // A lateral move at the nearest-view boundary. Move the
          // camera and target together by 1/4 of a pixel per step.
          const pitch=2*distance/(h*eye.projectionMatrix.elements[5]);
          for(let k=-4;k<=4;k++){
            const angle=yaw+(degrees===null?15:degrees+k*.25)*Math.PI/180;
            const aim=pivot.clone();
            if(degrees===null)aim.addScaledVector(new T.Vector3(Math.cos(angle),0,-Math.sin(angle)),k*.25*pitch);
            eye.position.set(Math.sin(angle),0,Math.cos(angle)).multiplyScalar(distance).add(aim);
            eye.lookAt(aim);
            frames.push(frame(prev));
          }
          if(degrees===null)lateral.push({distance,degrees:15,pitch,frames});
          else if(degrees===22.5 || degrees===180)seams.push({distance,degrees,frames});
          else moving.push({distance,degrees,frames});
        }
        const second=new T.Vector3().fromArray(atlas.centre).applyMatrix4(matrices[1]);
        const pair={pivot:pivot.clone().lerp(second,.5),yaw:Math.atan2(second.x-pivot.x,second.z-pivot.z)};
        reflection=checkReflection(T,r,sample,eye,full,(count,detailTarget)=>reflected(atlas,count,detailTarget),
          pivot,yaw,score,reflections,areaThresholds(atlas),pair);
      }
    }finally{
      trees.geometry.setDrawRange(range.start,range.count);
      r.setSize(width,height,false);
      full.dispose();
      for(const batch of [crossed,nearest,hard,upright,...batches])batch.dispose();
      resources.dispose();
    }
    bank.preset('day');
    if(trees.parent || ground.layers.mask!==1 || sun.shadow.camera.layers.mask!==1 ||
       ground.geometry!==original)throw Error('Bank restoration failed');
    return {still,moving,lateral,reflection,seams,layouts};
  };
  return {sites:roots.length,start,indices:trees.geometry.index.count,bytes:bytes(trees.geometry),
    crossed:bytes(crossed.mesh.geometry),base:atlas.rgba.byteLength,ms:[middle-begin,end-middle]};
}

function checkCutoffs({rows,holdout,levels,paired}){
  assert.equal(levels.length,8);
  assert.equal(levels[0],.5);
  assert(levels.every(v=>v>0 && v<=1));
  for(const [sample,field] of [[rows,'frames'],[holdout,'frames'],[holdout,'finer'],
    [paired,'frames'],[paired,'finer']]){
    const distances=sample===rows?[150,300,600]:[212,424,600];
    assert.equal(sample.length,12);
    if(sample===paired)assert(sample.every(row=>row.shared>0),'Missing occlusion in paired test');
    for(const distance of distances){
      const selected=sample.filter(row=>row.distance===distance);
      assert.equal(new Set(selected.map(row=>row.degrees)).size,4);
      for(const row of selected)assert.equal(row[field].length,5);
      const frames=selected.flatMap(row=>row[field]);
      for(const frame of frames){
        assert(Number.isFinite(frame.area) && frame.area>0);
        for(const key of Object.keys(frame)){
          if(key==='area')continue;
          const {bias,iou,change,mae}=frame[key];
          assert([bias,iou,change,mae].every(Number.isFinite));
          assert(iou>=0 && iou<=1 && bias>=-1 && change>=0 && mae>=0);
        }
      }
      const area=key=>frames.reduce((s,f)=>s+Math.abs(f[key].bias),0)/frames.length;
      const overlap=key=>frames.reduce((s,f)=>s+f[key].iou,0)/frames.length;
      const peak=key=>Math.max(...frames.map(f=>f[key].change));
      assert(overlap('meshMS')>0);
      if(sample!==paired)assert(overlap('mipArea')>0);
      for(const [base,option] of [['native','footprint'],['box','boxFootprint'],['direct','directFootprint']]){
        if(distance===150){
          for(const frame of frames)assert.deepEqual(frame[option],frame[base]);
        }else{
          assert(area(option)<area(base),option+' area at '+distance);
          assert(overlap(option)>=overlap(base),option+' overlap at '+distance);
        }
        const sorted=base+'Over';
        assert(overlap(base+'MS')>0);
        if(sample!==rows){
          const detail=base+'DetailMS',plain=base+'MS';
          assert(overlap(detail)>overlap(plain),detail+' overlap at '+distance);
          assert(area(detail)<area(plain),detail+' area at '+distance);
          if(distance>=424)assert(area(detail)<area(plain)/2,detail+' distant coverage at '+distance);
        }
        assert(overlap(sorted)>=Math.max(overlap(base),overlap(option)),sorted+' overlap at '+distance);
        if(distance===600)assert(area(sorted)<area(base),sorted+' area at '+distance);
        if(distance===424)
          assert(peak(sorted)<Math.min(peak(base),peak(option)),sorted+' peak at '+distance);
      }
      // D-1171 uses the original full atlas and poses. Keep the extra
      // tracks independent, including their measured motion regressions.
      if(sample===rows)assert(peak('footprint')<=peak('native'),'Peak change at '+distance);
      console.log('Mirror',sample===paired?'pair':'one',field,distance,area('native'),area('footprint'),
        area('nativeOver'),peak('native'),peak('footprint'),peak('nativeMS'),peak('nativeOver'));
    }
  }
}

export async function measureFoliage(tab,out,run,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible && passes.scene.getObjectByName('Foliage views')?.visible");
  const stats=run.foliage=await tab.evaluate('('+setupFoliage+')('+checkFoliageReflection+','+foliageAreaThresholds+')');
  console.log(stats);
  assert.equal(stats.sites,110);
  assert.equal(stats.indices,stats.start+stats.sites*6);
  assert(stats.bytes<stats.crossed && stats.base<=786432);
  for(const [label,e,a,condition] of poses.filter(p=>['return','outward','sunset'].includes(p[0]))){
    const args=JSON.stringify([label,e,a,condition,run.height===720]);
    const {images,...view}=await tab.evaluate('passes.compareTrees(...'+args+')');
    for(const [name,data] of Object.entries(images))
      await writeFile(join(out,label+'-'+name+'.png'),Buffer.from(data,'base64'));
    run.views.push(view);
    const {hashes,counts,draws:{directional,crossed,footprint,sorted}}=view;
    assert.equal(hashes.directional!==hashes.footprint,view.water.changed>0);
    assert.equal(hashes.directional!==hashes.sorted,view.sortedWater.changed>0);
    assert.notEqual(hashes.directional,hashes.crossed);
    assert.deepEqual(directional.shadow,crossed.shadow);
    for(const pass of ['main','mirror','shadow'])assert.deepEqual(footprint[pass],directional[pass]);
    for(const pass of ['main','shadow'])assert.deepEqual(sorted[pass],directional[pass]);
    assert.deepEqual(sorted.mirror,{...directional.mirror,calls:directional.mirror.calls+1});
    for(const [name,row] of Object.entries(counts))assert.deepEqual(row,{main:1,mirror:name==='sorted'?2:1,shadow:1});
    for(const pass of ['main','mirror']){
      assert.equal(directional[pass].calls,crossed[pass].calls);
      assert.equal(crossed[pass].triangles-directional[pass].triangles,stats.sites*4);
    }
  }
  const {layouts,seams,reflection:trial,...scores}=await tab.evaluate('passes.treeSamples('+(run.height===720)+')');
  const reflection=trial?.rows;
  if(trial){
    await writeFile(join(out,'target-cutoffs.json'),JSON.stringify(trial));
    checkCutoffs(trial);
    for(const row of reflection)for(const frame of row.frames){
      for(const name of ['mesh','mipArea','footprint','directFootprint','boxFootprint'])delete frame[name];
      for(const name of Object.keys(frame))if(name.endsWith('MS') || name.endsWith('Over'))delete frame[name];
    }
  }
  // Keep the historical main and mirror scores directly comparable.
  await writeFile(join(out,'layouts-'+run.height+'.json'),
    JSON.stringify({layouts,seams,reflection,...scores}));
  const variants=Object.keys(layouts).filter(k=>k!=='directional');
  assert.equal(variants.length,5);
  assert.equal(seams.length,run.height===720?6:0);
  assert.equal(scores.still.length,6);
  assert.equal(scores.moving.length,run.height===720?9:0);
  assert.equal(scores.lateral.length,run.height===720?3:0);
  const mean=(key,m)=>scores.still.reduce((a,b)=>a+b[key][m],0)/scores.still.length;
  for(const key of ['crossed','nearest','hard','upright',...Object.keys(layouts)])
    console.log(run.height,key,mean(key,'iou'),mean(key,'mae'));
  assert(mean('directional','iou')>mean('crossed','iou'));
  assert(mean('directional','mae')<mean('crossed','mae'));
  // Both twelve-view reductions can be selected by the pool. The
  // eight-view variants and extra seam probes are diagnostic only.
  const reduced=['direct','box'];
  for(const key of reduced){
    assert(mean(key,'iou')>mean('directional','iou')-.01,key+' overlap');
    assert(mean(key,'mae')<=mean('directional','mae')*1.05,key+' colour');
  }
  if(run.height===720)for(const kind of ['moving','lateral']){
    for(const distance of [150,300,600]){
      const rows=scores[kind].filter(r=>r.distance===distance);
      assert.equal(rows.length,kind==='moving'?3:1);
      for(const row of rows)assert.equal(row.frames.length,9);
      const peak=name=>Math.max(...rows.flatMap(row=>row.frames.slice(1).map(frame=>frame[name].change)));
      const crossed=peak('crossed'),nearest=peak('nearest'),directional=peak('directional');
      console.log('Peak motion residual',kind,distance,crossed,nearest,directional,...reduced.map(peak));
      assert(directional<Math.min(crossed,nearest),kind+' peak at '+distance+' m');
      for(const key of reduced)
        assert(peak(key)<crossed && peak(key)<=1.05*directional,key+' '+kind+' peak at '+distance+' m');
    }
  }
  function checkFrame(frame){
    for(const key of variants){
      assert(Object.values(frame[key]).every(Number.isFinite));
      assert(frame[key].iou>0 && frame[key].iou<=1);
      delete frame[key];
    }
  }
  scores.still.forEach(checkFrame);
  for(const row of [...scores.moving,...scores.lateral,...seams,...(reflection??[])])row.frames.forEach(checkFrame);
  if(run.height===720){
    assert.equal(reflection.length,12);
    for(const row of reflection){
      assert.equal(row.frames.length,5);
      for(const frame of row.frames){
        assert.deepEqual(frame.native,frame['0.5']);
        for(const key of ['0.375','0.4375','0.5','0.5625'])
          assert(Object.values(frame[key]).every(Number.isFinite));
      }
    }
    await writeFile(join(out,'reflection-scores.json'),JSON.stringify(reflection));
  }
  Object.assign(run,scores);
  await writeFile(join(out,'scores-'+run.height+'.json'),JSON.stringify(scores));
}
