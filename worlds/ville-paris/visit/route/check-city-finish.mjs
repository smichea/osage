// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import * as T from 'three';
import {loadCityAtlas} from './city-skyline.mjs';
import {finishBridge,roadColour} from './city-finish.mjs';

const path=process.argv[2],report=JSON.parse(await readFile(path));
const material=new T.MeshLambertMaterial();
const crossingMaterial=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
const far=[5000,5000,5020,5020],near=[990,-1010,1010,-990];
for(const albedoOnly of [false,true]) {
  const maps=albedoOnly?1:3;
  let reads=0,closed=0,disposed=0,mode='bad-size',gate;
  const read=(layer,name,signal)=>readFile(join(dirname(path),layer,name),{signal});
  const atlas=await loadCityAtlas({inventory:basename(path,'.json'),material,crossingMaterial,
    windowXZ:far,read,bridgeFinish:async (mesh,signal,count)=>{
      const finish=await finishBridge(mesh,async role=>{
        const item=report.asphalt[role];
        const bytes=await read('',item.path,signal);
        assert.equal(createHash('sha256').update(bytes).digest('hex'),item.sha256);
        assert.equal(item.bytes,bytes.length);
        ++reads;
        count(bytes.length);
        return bytes;
      },signal,4,{albedoOnly,decode:async blob=>{
        assert.equal(blob.type,'image/jpeg');
        if(mode==='abort') await new Promise(resolve=>{gate=resolve;});
        return {width:1024,height:mode==='bad-size'?512:1024,close:()=>++closed};
      }});
      assert.equal(finish.bytes,maps*1024*1024*4);
      const [base,road,iron]=mesh.material;
      assert.equal(base,crossingMaterial);
      assert.ok(road.isMeshStandardMaterial && iron.isMeshStandardMaterial);
      assert.equal(road.map.colorSpace,T.SRGBColorSpace);
      for(const texture of [road.normalMap,road.roughnessMap]) {
        if(albedoOnly) assert.equal(texture,null);
        else assert.equal(texture.colorSpace,T.NoColorSpace);
      }
      const geometry=mesh.geometry;
      let offset=0;
      for(const group of geometry.groups) {
        assert.equal(group.start,offset);
        offset+=group.count;
      }
      assert.equal(offset,geometry.index.count);
      assert.equal(geometry.attributes.uv.count,geometry.attributes.position.count);
      for(const item of [road,iron,road.map,road.normalMap,road.roughnessMap])
        item?.addEventListener('dispose',()=>++disposed);
      return finish;
    }});
  const empty=atlas.snapshot();
  assert.equal(reads,0);
  await assert.rejects(atlas.update(near),/Taille/);
  assert.equal(closed,1);
  assert.equal(atlas.snapshot().buffers,empty.buffers);
  mode='abort';
  const pending=atlas.update(near);
  for(let i=0;!gate && i<1000;++i) await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(gate,'bridge decode did not start');
  const revert=atlas.update(far);
  gate();
  assert.equal(await pending,false);
  await revert;
  assert.equal(closed,2);
  assert.equal(atlas.snapshot().buffers,empty.buffers);
  mode='ok';
  for(let i=0;i<2;++i){
    await atlas.update(near);
    assert.ok(atlas.snapshot().buffers>=maps*1024*1024*4);
    await atlas.update(near);
    assert.equal(reads,2+(i+1)*maps);
    if(!i) {
      await atlas.update(far);
      assert.equal(atlas.snapshot().buffers,empty.buffers);
      assert.equal(closed,2+maps);
      assert.equal(disposed,2+maps);
    }
  }
  atlas.dispose();
  assert.equal(atlas.snapshot().buffers,0);
  assert.equal(closed,2+2*maps);
  assert.equal(disposed,2*(2+maps));
  console.log({albedoOnly,reads,closed,disposed});
}

// Cross the page boundary in both directions. Compare residency with the
// identical bridge UV and page geometry, excluding only the shared bitmap.
if(report.passy_walk){
  const street=[819,-1050,825,-1040],both=[925,-1100,925,-1100];
  const read=(layer,name,signal)=>readFile(join(dirname(path),layer,name),{signal});
  const config={inventory:basename(path,'.json'),material,crossingMaterial,windowXZ:far,read};
  const reference=await loadCityAtlas({...config,bridgeFinish:mesh=>{
    const g=mesh.geometry;
    g.setAttribute('uv',new T.Float32BufferAttribute(new Float32Array(g.attributes.position.count*2),2));
    return {bytes:0,dispose(){}};
  }});
  let decoded=0,closed=0,reads=0,disposed=0;
  const decode=async()=>{
    decoded++;
    return {width:1024,height:1024,close:()=>closed++};
  };
  const acquire=roadColour(16,decode);
  let pavingReads=0,pavingClosed=0,pavingDisposed=0;
  const concrete=roadColour(4,async()=>({width:1024,height:1024,close:()=>pavingClosed++}),'walkAlbedo');
  const reader=(signal,count)=>async key=>{
    assert.equal(key,'roadAlbedo');
    const item=report.asphalt[key],data=await read('',item.path,signal);
    assert.equal(createHash('sha256').update(data).digest('hex'),item.sha256);
    reads++;
    count(data.length);
    return data;
  };
  const atlas=await loadCityAtlas({...config,
    bridgeFinish:(mesh,signal,count)=>finishBridge(mesh,reader(signal,count),signal,16,{decode,acquire,albedoOnly:true}),
    passyFinish:async(mesh,height,id,signal,count)=>{
      const tile=await concrete(async key=>{
        assert.equal(key,'walkAlbedo');
        pavingReads++;
        return new Uint8Array(1);
      },signal);
      if(tile.shared.users===1)tile.shared.texture.addEventListener('dispose',()=>pavingDisposed++);
      const colour=id==='visual/Passy-avenue'?await acquire(reader(signal,count),signal):null;
      return {shared:colour?.shared,concrete:tile.shared,bytes:0,dispose(){tile.release();colour?.release();}};
    }});
  for(const [first,last] of [[near,street],[street,near]]){
    let texture;
    for(const window of [first,both,last,both,first]){
      await reference.update(window);
      await atlas.update(window);
      const tiles=atlas.group.children.map(m=>m.userData.finish?.concrete).filter(Boolean);
      assert.equal(tiles.length,window===near?0:2);
      if(tiles.length){
        assert.equal(tiles[0],tiles[1]);
        assert.equal(tiles[0].users,2);
        assert.equal(tiles[0].texture.colorSpace,T.SRGBColorSpace);
        assert.equal(pavingReads,pavingClosed+1);
      }else assert.equal(pavingReads,pavingClosed);
      assert.equal(atlas.snapshot().buffers-reference.snapshot().buffers,4194304*(tiles.length?2:1));
      const leases=atlas.group.children.map(m=>m.userData.finish?.shared).filter(Boolean);
      assert.equal(leases.length,window===both?2:1);
      if(!texture){
        texture=leases[0].texture;
        texture.addEventListener('dispose',()=>disposed++);
      }
      for(const lease of leases){
        assert.equal(lease.users,leases.length);
        assert.equal(lease.texture,texture);
        assert.equal(texture.anisotropy,8);
      }
      assert.equal(reads,closed+1);
    }
    await atlas.update(far);
    assert.equal(closed,decoded);
    assert.equal(disposed,closed);
  }
  assert.equal(reads,2);
  reference.dispose();atlas.dispose();
  assert.equal(pavingReads,3);
  assert.equal(pavingClosed,pavingReads);
  assert.equal(pavingDisposed,pavingReads);
  console.log({shared:true,reads,decoded,disposed,closed,pavingReads,pavingClosed,pavingDisposed});
}

// A cancelled bridge must not close a colour still sampled by the street.
{
  let closed=0,reads=0;
  const control=new AbortController();
  const decode=async()=>({width:1024,height:1024,close:()=>closed++});
  const acquire=roadColour(4,decode);
  const street=await acquire(async()=>{reads++;return new Uint8Array(1);},control.signal);
  const ranges=['collider/road','collider/rail',...Array(4).fill('visual/viaduct')].map(id=>({id}));
  const bridge={userData:{crossing:{ranges}}};
  await assert.rejects(finishBridge(bridge,async role=>{
    assert.equal(role,'roadNormal');
    control.abort();
    return new Uint8Array(1);
  },control.signal,4,{acquire,decode}),{name:'AbortError'});
  assert.equal(street.shared.users,1);
  assert.equal(closed,0);
  street.release();
  street.release();
  assert.equal(closed,1);
  assert.equal(reads,1);
}
