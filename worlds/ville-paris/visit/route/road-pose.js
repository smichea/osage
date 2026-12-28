// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {createFileRegistry} from '@bufbuild/protobuf';

const rootType='paris.impact_root/1',detailType='paris.impact_limbs/1';

// A companion can arrive before its walker, after the root, or leave on its own.
export function physicalRows(world,files) {
  const file=files.find(f=>f.package==='paris.impact.v1');
  if(!file || !world.typeId(rootType)) return;
  const registry=createFileRegistry(file,()=>undefined);
  const rootSchema=registry.getMessage('paris.impact.v1.Root');
  const detailSchema=world.typeId(detailType) && registry.getMessage('paris.impact.v1.Limbs');
  if(!rootSchema) return;
  const companions=new Map(),details=new Map();
  function update(events) {
    const affected=new Set();
    for(const {entity:id,typeName,kind} of events) {
      if(typeName===rootType) affected.add(id);
      if(kind==='left') delete details.get(id)?.complete;
      if(!detailSchema || (kind==='changed' && typeName!==detailType)) continue;
      const previous=companions.get(id);
      if(previous!==undefined) {
        if(details.get(previous)?.id===id) details.delete(previous);
        companions.delete(id);
        affected.add(previous);
      }
      const packet=world.get(id,detailType,detailSchema);
      if(!packet?.walker) continue;
      companions.set(id,packet.walker);
      details.set(packet.walker,{id,packet});
      affected.add(packet.walker);
    }
    return affected;
  }
  function read(id) {
    const detail=details.get(id);
    const root=world.get(id,rootType,rootSchema);
    if(!root || root.walker!==id || !id || root.mode<0 || root.mode>5 ||
       !(root.phase>=0 && root.phase<=1) || root.pelvis.length!==7 ||
       !root.pelvis.every(Number.isFinite) || Math.abs(Math.hypot(...root.pelvis.slice(3))-1)>.0001) {
      if(detail) delete detail.complete;
      return;
    }
    const packet=detail?.packet;
    const parts=[root.pelvis];
    if(packet?.tick===root.tick && packet.bodies.length===196) {
      const bytes=new DataView(packet.bodies.buffer,packet.bodies.byteOffset,196);
      for(let offset=0;offset<196;offset+=14) {
        const part=Array.from({length:7},(_,i)=>{
          const value=bytes.getInt16(offset+i*2,true);
          return i<3 ? root.pelvis[i]+value/1000 : value/32767;
        });
        if(Math.abs(Math.hypot(...part.slice(3))-1)>.0001) {parts.length=1;break;}
        parts.push(part);
      }
    }
    const pose={parts,mode:root.mode,phase:root.phase,tick:root.tick};
    // Keep an intact pair only while its companion remains in scope.
    // Camera and sound still follow the latest root and solver clock.
    if(parts.length===15) detail.complete=pose;
    else if(detail?.complete && root.tick===detail.complete.tick+2n &&
      (root.mode>=3 || (root.mode===2 && detail.complete.mode===2 &&
        root.pelvis.every((v,i)=>Math.abs(v-detail.complete.parts[0][i])<=.0001))))
      pose.held=detail.complete;
    else if(detail) delete detail.complete;
    return pose;
  }
  return {update,read};
}
