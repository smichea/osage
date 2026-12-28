// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Self-contained so the browser oracle can install it before page scripts.
export function clearanceProbe(){
  function zone(mesh,i){
    if(!mesh.isSkinnedMesh)return 'other';
    const {skinIndex,skinWeight}=mesh.geometry.attributes;
    let k=0;
    for(let j=1;j<4;j++)if(skinWeight.getComponent(i,j)>skinWeight.getComponent(i,k))k=j;
    const name=mesh.skeleton.bones[skinIndex.getComponent(i,k)].name.toLowerCase();
    const side=name.endsWith('_l')?'L':'R';
    if(/hand|index|middle|pinky|ring|thumb/.test(name))return 'hand'+side;
    if(/arm|clavicle/.test(name))return 'arm'+side;
    if(/foot|ball/.test(name))return 'foot'+side;
    if(/thigh|calf/.test(name))return 'leg'+side;
    if(/head|neck/.test(name))return 'head';
    return 'torso';
  }
  const topology=new WeakMap(),facets=new WeakMap();
  function skin(root){
    const groups=new Map();
    let triangles=0,vertices=0;
    root.traverseVisible(mesh=>{
      if(!mesh.isMesh)return;
      const geometry=mesh.geometry,{index,attributes,drawRange}=geometry;
      const end=Math.min(index?.count??attributes.position.count,drawRange.start+drawRange.count);
      let layout=topology.get(mesh);
      if(layout?.geometry!==geometry || layout.index!==index || layout.start!==drawRange.start || layout.end!==end){
        const members=new Map(),ids=new Set();
        for(let j=drawRange.start;j+2<end;j+=3){
          const key=zone(mesh,index?index.getX(j):j);
          if(!members.has(key))members.set(key,new Set());
          const group=members.get(key);
          for(let k=j;k<j+3;k++){
            const i=index?index.getX(k):k;
            group.add(i);
            ids.add(i);
          }
        }
        layout={geometry,index,start:drawRange.start,end,ids:[...ids],members};
        topology.set(mesh,layout);
      }
      const points=[];
      for(const i of layout.ids){
        const p=mesh.getVertexPosition(i,root.position.clone()).applyMatrix4(mesh.matrixWorld);
        if(!Number.isFinite(p.x+p.y+p.z))throw Error('Invalid animated vertex');
        points[i]=p;
      }
      for(const [name,ids] of layout.members){
        if(!groups.has(name))groups.set(name,[]);
        const group=groups.get(name);
        for(const i of ids)group.push(points[i]);
      }
      vertices+=layout.ids.length;
      triangles+=Math.floor((end-layout.start)/3);
    });
    if(!triangles)throw Error('No visible passer triangles');
    return {groups,triangles,vertices};
  }

  function triangleBoxes(geometry){
    if(facets.has(geometry))return facets.get(geometry);
    const {index,attributes:{position},boundingBox}=geometry;
    const boxes=[],p=boundingBox.min.clone();
    for(let i=0;i<(index?.count??position.count);i+=3){
      const box=boundingBox.clone().makeEmpty();
      for(let j=i;j<i+3;j++)box.expandByPoint(p.fromBufferAttribute(position,index?index.getX(j):j));
      boxes.push(box);
    }
    facets.set(geometry,boxes);
    return boxes;
  }

  function distance(a,b){
    const dx=Math.max(0,a.min.x-b.max.x,b.min.x-a.max.x);
    const dy=Math.max(0,a.min.y-b.max.y,b.min.y-a.max.y);
    const dz=Math.max(0,a.min.z-b.max.z,b.min.z-a.max.z);
    return Math.sqrt(dx*dx+dy*dy+dz*dz);
  }

  function measure(actor,lead,batches,slot){
    const matrix=lead.matrixWorld.clone();
    if(slot)batches[0].getMatrixAt(slot-1,matrix);
    const inverse=matrix.clone().invert();
    const pieces=lead.getObjectsByProperty('isMesh',true);
    if(pieces.length!==batches.length)throw Error('Incomplete vehicle');
    const boxes=pieces.map((piece,i)=>{
      if(slot)batches[i].getMatrixAt(slot-1,matrix);
      else matrix.copy(piece.matrixWorld);
      const geometry=piece.geometry;
      if(!geometry.boundingBox)geometry.computeBoundingBox();
      const local=matrix.clone().premultiply(inverse);
      return {box:geometry.boundingBox.clone().applyMatrix4(local),local,geometry};
    });
    const facet=boxes[0].box.clone(),point=lead.position.clone();
    const gaps={},regions=[];
    for(const [name,points] of actor.groups){
      const bounds=facet.clone().makeEmpty();
      for(const p of points)bounds.expandByPoint(point.copy(p).applyMatrix4(inverse));
      regions.push({name,bounds});
      gaps[name]=Infinity;
    }
    let metres=Infinity,coarse=Infinity,part,region;
    for(const [i,{box,local,geometry}] of boxes.entries()){
      const candidates=regions.filter(({name,bounds})=>{
        const lower=distance(bounds,box);
        coarse=Math.min(coarse,lower);
        return lower<gaps[name];
      });
      if(!candidates.length)continue;
      // Static panels are already in chassis space. Account for rounding
      // in the instance matrices by retaining the actual relative transform.
      for(const triangle of triangleBoxes(geometry)){
        facet.copy(triangle).applyMatrix4(local);
        for(const {name,bounds} of candidates){
          const gap=distance(bounds,facet);
          gaps[name]=Math.min(gaps[name],gap);
          if(gap<metres){
            metres=gap;
            part=pieces[i].name||'Tyre';
            region=name;
          }
        }
      }
    }
    if(!Number.isFinite(metres) || metres+1e-6<coarse)throw Error('Invalid refined clearance');
    return {metres,coarse,slot,part,region,gaps};
  }
  // Project into one fixed frame for the whole interval. At any common
  // time, each of the six directed gaps is bounded below by its chord.
  function minimumGap(a,b,c,d){
    const lines=[];
    for(const axis of ['x','y','z']){
      lines.push([a.min[axis]-b.max[axis],c.min[axis]-d.max[axis]]);
      lines.push([b.min[axis]-a.max[axis],d.min[axis]-c.max[axis]]);
    }
    const at=t=>Math.max(0,...lines.map(([p,q])=>p+(q-p)*t));
    // The maximum of affine functions has its minimum at an endpoint
    // or a crossing. Including zero clamps negative overlap to zero.
    let gap=Math.min(at(0),at(1));
    for(let i=0;i<lines.length;i++)for(let j=0;j<i;j++){
      const left=lines[i][0]-lines[j][0],right=lines[i][1]-lines[j][1];
      if(left*right<0)gap=Math.min(gap,at(left/(left-right)));
    }
    return gap;
  }

  // The wheel and rim share a local X axis. Their radial envelope
  // includes every wheel angle, even if a full turn goes unobserved.
  const envelopes=new WeakMap();
  function envelope(lead){
    if(envelopes.has(lead))return envelopes.get(lead);
    const parts=lead.getObjectsByProperty('isMesh',true);
    if(parts.length!==14)throw Error('Unexpected car template');
    const base=parts[0].geometry;
    if(!base.boundingBox)base.computeBoundingBox();
    const box=base.boundingBox.clone().makeEmpty(),v=lead.position.clone();
    const inverse=lead.matrixWorld.clone().invert();
    for(const part of parts){
      const wheel=part.parent.isMesh?part.parent:part;
      const roll=wheel.geometry.type==='CylinderGeometry';
      const transform=roll?wheel.matrixWorld.clone().invert():inverse;
      const local=transform.clone().multiply(part.matrixWorld);
      const positions=part.geometry.attributes.position;
      for(let i=0;i<positions.count;i++){
        v.fromBufferAttribute(positions,i).applyMatrix4(local);
        if(roll){
          const radius=Math.hypot(v.y,v.z),x=wheel.position.x+v.x;
          box.expandByPoint(v.set(x,wheel.position.y-radius,wheel.position.z-radius));
          box.expandByPoint(v.set(x,wheel.position.y+radius,wheel.position.z+radius));
        }else box.expandByPoint(v);
      }
    }
    box.expandByScalar(.0001);
    const radius=Math.hypot(...['x','y','z'].map(k=>Math.max(-box.min[k],box.max[k])));
    const result={box,radius};
    envelopes.set(lead,result);
    return result;
  }

  function sweep(previous,current,lead){
    const {box,radius}=envelope(lead);
    const inverse=previous.frame.clone().invert(),relative=inverse.clone().multiply(current.frame);
    const p=lead.position.clone();
    function bounds(actor){
      const result=box.clone().makeEmpty();
      for(const points of actor.groups.values())for(const point of points)
        result.expandByPoint(p.copy(point).applyMatrix4(inverse));
      return result;
    }
    const angle=lead.quaternion.clone().setFromRotationMatrix(relative).normalize().angleTo(
      lead.quaternion.clone().identity());
    // Each rotating corner's second derivative is at most r * angle²
    // over normalized time. Linear interpolation error is at most M/8.
    const margin=radius*angle*angle/8;
    const raw=minimumGap(bounds(previous.actor),box,bounds(current.actor),box.clone().applyMatrix4(relative));
    const metres=Math.max(0,raw-margin);
    if(!Number.isFinite(metres))throw Error('Invalid sweep');
    return {metres,angle,margin};
  }

  const history=new WeakMap();
  function interval(root,actor,lead,batches,slot,frame){
    const matrix=lead.matrixWorld.clone();
    if(slot)batches[0].getMatrixAt(slot-1,matrix);
    if(!history.has(root))history.set(root,[]);
    const rows=history.get(root),prior=rows[slot];
    const point=root.position.clone().applyMatrix4(matrix.clone().invert());
    const current={actor,frame:matrix,step:frame,lead,batch:batches[0],along:point.z};
    rows[slot]=current;
    if(prior?.step+1!==frame || prior.lead!==lead || prior.batch!==current.batch)return;
    return {...sweep(prior,current,lead),passed:prior.along>0 && current.along<=0};
  }
  return {skin,measure,interval};
}
