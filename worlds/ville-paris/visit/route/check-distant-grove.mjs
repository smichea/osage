// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';

async function setupGrove() {
  const T=await import('three');
  const {cygnesSites}=await import('/route/conditions.js');
  const {crownCards,crownViews}=await import('/route/cygnes-cards.js');
  const {scene,r,camera,motion,bank}=window.passes, gl=r.getContext();
  const trees=scene.getObjectByName('Distant grove'), ground=trees.parent;
  const model=scene.getObjectsByProperty('isMesh',true).find(n=>n.userData.name==='visual/Cygnes-tree-0');
  const sun=scene.getObjectsByProperty('isDirectionalLight',true).find(n=>n.castShadow);
  const original=ground.geometry, packed=trees.geometry, layer=ground.layers.mask;
  const {roots,start,stride}=cygnesSites(ground,model.geometry);
  const clone=original.clone(), count=clone.attributes.position.count;
  clone.setAttribute('groveSlot',new T.BufferAttribute(new Uint8Array(count),1));
  clone.setAttribute('uv',new T.BufferAttribute(new Float32Array(count*2),2));
  const {map,views}=crownViews(model.geometry);
  crownCards(clone,roots,start,stride,views);
  map.dispose();
  const bytes=g=>g.index.array.byteLength+Object.values(g.attributes).reduce((s,a)=>s+a.array.byteLength,0);
  const pixels=motion.bytes();
  if(layer!==1<<30 || !sun.shadow.camera.layers.test(ground.layers) ||
      !trees.receiveShadow || trees.castShadow || !ground.castShadow)throw Error('Incorrect pass selection');

  window.passes.groveView=async(label,eye,aim,condition,save)=>{
    if(document.querySelector('#visit-condition').value!==condition)bank.preset(condition);
    const draws={},images={},hashes={};
    try {
      for(const mode of ['solid','clone','packed']){
        trees.geometry=mode==='clone'?clone:packed;
        trees.visible=mode!=='solid';
        ground.layers.mask=trees.visible?layer:trees.layers.mask;
        // Force a real refresh. The two colour representations must never
        // change the shadow caster or its triangle count.
        sun.shadow.needsUpdate=true;
        const buffer=r.renderBufferDirect;
        let casters=0;
        r.renderBufferDirect=function(c,s,g,m,n){
          if(m.isMeshDepthMaterial && (n===trees || n===ground)){
            if(n!==ground || g!==original)throw Error('Wrong caster');
            casters++;
          }
          return buffer.apply(this,arguments);
        };
        try {draws[mode]=motion.draw('auto',eye,aim,pixels);}
        finally {r.renderBufferDirect=buffer;}
        if(casters!==1)throw Error('Missing or duplicated bank shadow');
        if(save && mode!=='clone')images[mode]=r.domElement.toDataURL('image/png').split(',')[1];
        hashes[mode]=await motion.hash(pixels);
      }
    } finally {
      ground.layers.mask=layer;
      trees.geometry=packed;
      trees.visible=true;
    }
    return {label,draws,images,hashes};
  };

  // Isolate eight consecutive sites against black. Use the same light,
  // position and camera for each mesh. No shadow or reflection can
  // contribute to the silhouette. Use resolved RGB including MSAA edges.
  window.passes.silhouettes=()=>{
    const sample=new T.Scene(),eye=camera.clone(),n=8;
    sample.background=new T.Color(0);
    for(const light of scene.children.filter(m=>m.visible && m.isLight)){
      const copy=light.clone();
      copy.castShadow=false;
      sample.add(copy);
    }
    const full=new T.InstancedMesh(model.geometry,model.material,n);
    const solid=new T.Mesh(original,ground.material),cards=new T.Mesh(packed,trees.material);
    const centre=new T.Vector3();
    for(let i=0;i<n;i++){
      full.setMatrixAt(i,roots[i].matrix);
      centre.addScaledVector(roots[i].root,1/n);
    }
    centre.y+=5;
    const axis=roots[6].root.clone().sub(roots[0].root).normalize();
    const up=new T.Vector3(0,1,0);
    const result=[];
    function render(mesh){
      sample.add(mesh);
      r.render(sample,eye);
      const data=motion.bytes();
      gl.readPixels(0,0,motion.width,motion.height,gl.RGBA,gl.UNSIGNED_BYTE,data);
      sample.remove(mesh);
      if(gl.getError()!==gl.NO_ERROR || !r.info.render.calls)throw Error('Invalid sample');
      return data;
    }
    function compare(ref,b){
      let overlap=0,union=0,error=0,reference=0;
      for(let i=0;i<ref.length;i+=4){
        const x=ref[i] || ref[i+1] || ref[i+2],y=b[i] || b[i+1] || b[i+2];
        if(!(x || y))continue;
        if(x)reference++;
        if(x && y)overlap++;
        union++;
        for(let k=i;k<i+3;k++)error+=Math.abs(ref[k]-b[k]);
      }
      if(!reference || !overlap)throw Error('Empty sample');
      return {iou:overlap/union,mae:error/(3*reference),reference};
    }
    const saved=[original,packed].map(g=>({...g.drawRange}));
    try {
      original.setDrawRange(start,n*stride);
      packed.setDrawRange(start,n*18);
      for(const distance of [150,300,600])for(const degrees of [0,35]){
        const direction=axis.clone().cross(up).applyAxisAngle(up,degrees*Math.PI/180);
        eye.position.copy(centre).addScaledVector(direction,distance);
        eye.lookAt(centre);
        const ref=render(full);
        result.push({distance,degrees,solid:compare(ref,render(solid)),cards:compare(ref,render(cards))});
      }
    } finally {
      full.dispose();
      clone.dispose();
      for(const [i,g] of [original,packed].entries())g.setDrawRange(saved[i].start,saved[i].count);
    }
    bank.preset('day');
    if(trees.parent || ground.layers.mask!==1 || sun.shadow.camera.layers.mask!==1 ||
        ground.geometry!==original)throw Error('Bank restoration failed');
    return result;
  };
  return {sites:roots.length,start,stride,source:bytes(original),packed:bytes(packed),
    clone:bytes(clone),indices:packed.index.count};
}

export async function measureGrove(tab,out,run,poses){
  await tab.waitFor("passes.bank.bank.getObjectByName('River masonry')?.visible && passes.scene.getObjectByName('Distant grove')?.visible");
  const stats=run.grove=await tab.evaluate('('+setupGrove+')()');
  console.log(stats);
  assert.equal(stats.sites,110);
  assert.equal(stats.indices,stats.start+stats.sites*18);
  assert(stats.packed<.15*stats.clone && 18<.1*stats.stride);
  for(const [label,e,a,condition] of poses.filter(p=>['return','outward','sunset'].includes(p[0]))){
    const args=JSON.stringify([label,e,a,condition,run.height===720]);
    const {images,...view}=await tab.evaluate('passes.groveView(...'+args+')');
    for(const [name,data] of Object.entries(images))
      await writeFile(join(out,label+'-'+name+'.png'),Buffer.from(data,'base64'));
    run.views.push(view);
    const {hashes,draws:{packed,solid}}=view;
    assert.equal(hashes.packed,hashes.clone);
    assert.notEqual(hashes.packed,hashes.solid);
    assert.deepEqual(packed.shadow,solid.shadow);
    for(const pass of ['main','mirror']){
      assert.equal(packed[pass].calls,solid[pass].calls);
      assert.equal(solid[pass].triangles-packed[pass].triangles,stats.sites*(stats.stride/3-6));
    }
  }
  const scores=run.silhouettes=await tab.evaluate('passes.silhouettes()');
  console.log(run.height,'silhouettes',JSON.stringify(scores));
  for(const key of ['iou','mae']){
    const mean=mode=>scores.reduce((sum,row)=>sum+row[mode][key],0)/scores.length;
    assert(key==='iou'?mean('cards')>mean('solid'):mean('cards')<mean('solid'));
  }
}
