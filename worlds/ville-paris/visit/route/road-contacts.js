// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import * as T from 'three';

const width=1.22,length=2.36,depth=.24,limit=256*3;
const planes=[['x',width],['x',-width],['z',length],['z',-length],['y',depth],['y',-depth]];

function footprint(){
  const data=new Uint8Array(64*128*4);
  for(let j=0;j<128;j++)for(let i=0;i<64;i++){
    const dx=Math.abs((i+.5)/32-1)*width,dz=Math.abs((j+.5)/64-1)*length;
    const body=.46*(1-T.MathUtils.smoothstep(dx,.42,width))*(1-T.MathUtils.smoothstep(dz,1.48,length));
    const tyre=.52*Math.max(0,1-((dx-.76)/.32)**2-((dz-1.28)/.32)**2)**2;
    data[4*(64*j+i)+1]=Math.round(255*(body+tyre));
  }
  const map=new T.DataTexture(data,64,128);
  map.minFilter=map.magFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

// Median splits store each receiver once, including long triangles spanning tiles.
function receivers(roads){
  function tree(list){
    const box=new T.Box3();
    for(const item of list)box.union(item.bounds);
    if(list.length<=12)return {box,list};
    const axis=box.max.x-box.min.x>box.max.z-box.min.z?'x':'z';
    list.sort((a,b)=>a.bounds.min[axis]-b.bounds.min[axis]);
    const mid=list.length>>1;
    return {box,left:tree(list.slice(0,mid)),right:tree(list.slice(mid))};
  }
  const list=[];
  for(const {positions,indices,name} of roads){
    for(let i=0;i<indices.length;i+=3){
      const points=[0,1,2].map(j=>new T.Vector3().fromArray(positions,3*indices[i+j]));
      const normal=new T.Triangle(...points).getNormal(new T.Vector3());
      if(Math.abs(normal.y)<=.9)continue;
      if(normal.y<0)points.reverse();
      list.push({points,name,bounds:new T.Box3().setFromPoints(points)});
    }
  }
  return tree(list);
}

export function roadContacts(scene,walker,colour=new T.Color(.008,.012,.02)){
  const geometry=new T.BufferGeometry();
  function buffer(name,size){
    const attr=new T.BufferAttribute(new Float32Array(8*limit*size),size).setUsage(T.DynamicDrawUsage);
    geometry.setAttribute(name,attr);
    return attr;
  }
  const position=buffer('position',3),uv=buffer('uv',2);
  const material=new T.MeshBasicMaterial({color:colour,alphaMap:footprint(),
    transparent:true,depthWrite:false});
  const mesh=new T.Mesh(geometry,material);
  mesh.name='Road contacts';
  mesh.visible=false;
  mesh.frustumCulled=false;
  scene.add(mesh);
  const x=new T.Vector3(),y=new T.Vector3(),z=new T.Vector3(),point=new T.Vector3();
  const basis=new T.Matrix4(),inverse=new T.Matrix4(),query=new T.Box3();
  const local=new T.Box3(new T.Vector3(-width,-depth,-length),new T.Vector3(width,depth,length));
  // Clipping a convex triangle by six half-spaces adds at most six vertices.
  const polygon=()=>Array.from({length:9},()=>new T.Vector3());
  let input=polygon(),output=polygon(),root,used,start,count,overflow;
  function emit(p){
    point.copy(p).applyMatrix4(basis);
    position.setXYZ(used,point.x,point.y+.009,point.z);
    uv.setXY(used++,p.x/(2*width)+.5,p.z/(2*length)+.5);
  }
  function clip(points){
    for(let i=0;i<3;i++)input[i].copy(points[i]).applyMatrix4(inverse);
    let n=3;
    for(const [axis,bound] of planes){
      let m=0,a=input[n-1],da=(a[axis]-bound)*Math.sign(bound);
      for(let i=0;i<n;i++){
        const b=input[i],db=(b[axis]-bound)*Math.sign(bound);
        if(da*db<0)output[m++].lerpVectors(a,b,da/(da-db));
        if(db<=0)output[m++].copy(b);
        a=b;
        da=db;
      }
      if(m<3)return;
      n=m;
      const swap=input;
      input=output;
      output=swap;
    }
    for(let i=2;i<n;i++){
      if(used-start>=limit){overflow=true;return;}
      emit(input[0]);
      emit(input[i-1]);
      emit(input[i]);
    }
  }
  function visit(node,name){
    if(!node.box.intersectsBox(query) || overflow)return;
    if(node.list){
      for(const item of node.list){
        if(overflow)return;
        if(item.name===name && item.bounds.intersectsBox(query))clip(item.points);
      }
    }else{
      visit(node.left,name);
      visit(node.right,name);
    }
  }
  function place(car){
    const floor=walker.roadBelow?.(car.position);
    if(!floor)return;
    y.copy(floor.normal).normalize();
    if(y.dot(z.set(0,1,0).applyQuaternion(car.quaternion))<.96)return;
    z.set(0,0,1).applyQuaternion(car.quaternion);
    x.crossVectors(y,z).normalize();
    z.crossVectors(x,y);
    basis.makeBasis(x,y,z).setPosition(car.position.x,car.position.y-floor.toi,car.position.z);
    inverse.copy(basis).invert();
    query.copy(local).applyMatrix4(basis);
    root??=receivers(floor.roads);
    overflow=false;
    start=used;
    visit(root,floor.name);
    // Drop an overflowing patch as a unit, preserving earlier cars.
    if(overflow)used=start;
    if(used>start)count++;
  }
  return {
    begin(){used=count=0;},
    place,
    finish(){
      mesh.userData.contacts=count;
      mesh.visible=used>0;
      geometry.setDrawRange(0,used);
      if(used)for(const attr of [position,uv]){
        attr.clearUpdateRanges();
        attr.addUpdateRange(0,used*attr.itemSize);
        attr.needsUpdate=true;
      }
    },
    dispose(){scene.remove(mesh);geometry.dispose();material.alphaMap.dispose();material.dispose();}
  };
}

// Passy's deck and zebra stripes are disjoint, coplanar faces. Clip in
// page space so neither a projected kerb nor an absent tile receives ink.
export function avenueContacts(avenue,group){
  const g=avenue.geometry,{position,color}=g.attributes;
  const deck=avenue.userData.finish.deckY,indices=[];
  const onDeck=i=>{
    if(Math.abs(position.getY(i)-deck)>.001)return false;
    const rgb=Math.round(color.getX(i)*255)*65536+Math.round(color.getY(i)*255)*256+Math.round(color.getZ(i)*255);
    return rgb===0x1e2022 || rgb===0xd6cdb1;
  };
  for(let i=0;i<g.index.count;i+=3){
    const a=g.index.getX(i),b=g.index.getX(i+1),c=g.index.getX(i+2);
    if(onDeck(a) && onDeck(b) && onDeck(c))indices.push(a,b,c);
  }
  if(!indices.length || !Number.isFinite(deck))throw Error('Missing Passy carriageway');
  const name='visual/Passy-avenue',normal=new T.Vector3(0,1,0);
  const roads=[{name,positions:position.array,indices}];
  const contacts=roadContacts(avenue,{roadBelow(p){
    const toi=p.y-deck;
    if(toi>=.53 && toi<=.79)return {normal,name,roads,toi};
  }},0x000000); // The unlit municipal asphalt can be darker than the detailed visit's blue tint.
  const local=new T.Matrix4(),rotation=new T.Quaternion(),pose=new T.Object3D();
  let released=false;
  const dispose=()=>{
    if(released)return;
    released=true;
    g.removeEventListener('dispose',dispose);
    contacts.dispose();
  };
  g.addEventListener('dispose',dispose);
  return {
    avenue,dispose,
    begin(){
      group.updateWorldMatrix(true,false);
      avenue.updateWorldMatrix(true,false);
      local.copy(avenue.matrixWorld).invert().multiply(group.matrixWorld);
      local.decompose(pose.position,rotation,pose.scale);
      contacts.begin();
    },
    place(car){
      pose.position.copy(car.position).applyMatrix4(local);
      pose.quaternion.multiplyQuaternions(rotation,car.quaternion);
      contacts.place(pose);
    },
    finish:contacts.finish
  };
}
