// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {components,types} from '@osage/sdk';
import {createFileRegistry,toBinary} from '@bufbuild/protobuf';

const component='paris.impact_limbs/1';
const mask=0xffffffffffffffffn;
const positive=id=>typeof id==='bigint' && id>0n && id<=mask;

// Once per welcome. The detail entity can leave and return with the same walker.
export function roadAudio(world,files) {
  if (!world.typeId(component)) return;
  const file=files.find(f=>f.package==='paris.impact.v1');
  const schema=file && createFileRegistry(file,()=>undefined).getMessage('paris.impact.v1.Limbs');
  if (!schema) return;
  const through=new Map();
  return (events,emit)=>{
    const updated=new Set(events.filter(e=>e.kind==='entered' || e.typeName===component).map(e=>e.entity));
    for (const id of updated) {
      const packet=world.get(id,component,schema);
      if (!packet) continue;
      const {walker,tick,onsets=[]}=packet;
      const previous=through.get(walker)??0n;
      if (!positive(walker) || !positive(tick) || tick<=previous || onsets.length>6) continue;
      let last=0n;
      const valid=onsets.every(o=>{
        if (!positive(o.vehicle) || o.vehicle===walker || !positive(o.tick) || o.tick<=last ||
            o.tick>tick || tick-o.tick>=6n || o.substep>=8 || o.part>=15 ||
            o.pointM.length!==3 || !o.pointM.every(Number.isFinite) ||
            !Number.isFinite(o.workJ) || o.workJ<0) return false;
        last=o.tick;
        return true;
      });
      if (!valid) continue;
      through.set(walker,tick);
      let first;
      for (const o of onsets) {
        if (o.tick<=previous) continue;
        first??=o.tick;
        const name='road/'+o.vehicle+'/'+walker+'/'+o.substep+'/'+o.part;
        // Anchor the earliest fresh tick to the next quantum, preserving
        // substeps and separation between contacts in the same packet.
        emit({
          id:[o.vehicle,walker,o.tick,o.substep].join('/'),
          tick:o.tick,name,
          strength:Math.fround(Math.sqrt(Math.fround(o.workJ/Math.fround(25+o.workJ)))),
          offset:Number(o.tick-first)*800+o.substep*100,
          // Steel plate touched by a soft sole, in the same order as the replay.
          material:[190,.7,1,.3,.08,0], point:o.pointM,
        });
      }
    }
  };
}

const passageType='paris.impact_passage/1', doorType='paris.door/1';

// Keep the walk predictor independent of optional contact acoustics.
export function roadPassages(world,files,doorSchema,load=()=>WebAssembly.instantiateStreaming(fetch('/route/passages.wasm'))) {
  if(!doorSchema || !world.typeId(doorType) || !world.typeId(passageType)) return;
  const file=files.find(f=>f.package==='paris.impact.v1');
  const schema=file && createFileRegistry(file,()=>undefined).getMessage('paris.impact.v1.Passage');
  if(!schema) return;
  return load().then(({instance:{exports:wasm}})=>{
    const present=new Set();
    function refresh(id) {
      const passage=world.get(id,passageType,schema);
      const door=passage && world.get(id,doorType,doorSchema);
      if(!door || !door.id || passage.doorId!==door.id) {
        if(present.delete(id)) wasm.passage_remove(id);
        return;
      }
      const bytes=toBinary(schema,passage);
      const address=wasm.passage_input(bytes.length);
      new Uint8Array(wasm.memory.buffer,address,bytes.length).set(bytes);
      if(wasm.passage_replace(id,door.open)) present.add(id);
      else present.delete(id);
    }
    // Read the latest state, including packets received during compilation.
    for(const id of world.entities()) refresh(id);
    return {
      update(events) {
        for(const e of events) if(e.kind!=='changed' || e.typeName===doorType || e.typeName===passageType)
          refresh(e.entity);
      },
      route(source,eye) {
        const address=wasm.passage_route(...source,...eye);
        if(!address) return;
        const values=new Float64Array(wasm.memory.buffer,address,6);
        return {relative:Array.from(values.subarray(0,3)),energy:Array.from(values.subarray(3))};
      }
    };
  });
}

export function remoteWalker(world,id,walkerSchema,identity) {
  const walker=walkerSchema && world.get(id,'paris.walker/1',walkerSchema);
  const owner=walker && !walker.passerBy && world.get(id,types.controller,components.ControllerSchema)?.perWorldId;
  return Boolean(owner && owner!==identity);
}

// Older visits only send poses. With regional contacts, never infer a second stride.
export function roadFootfalls(world,files) {
  const name='paris.impact_footfall/1';
  if(!world.typeId(name)) return;
  const file=files.find(f=>f.package==='paris.impact.v1');
  const schema=file && createFileRegistry(file,()=>undefined).getMessage('paris.impact.v1.Footfall');
  if(!schema) return;
  const through=new Map();
  return (events,emit)=>{
    for(const {entity,kind,typeName} of events) {
      if(kind==='left') {through.delete(entity);continue;}
      if(kind!=='entered' && typeName!==name) continue;
      const hit=world.get(entity,name,schema);
      if(!hit) continue;
      const {tick,sequence,speedMps:speed,feetM,paving}=hit;
      if(!positive(tick) || tick<= (through.get(entity)??0n) || tick>world.tick ||
         !sequence || !(speed>=.2 && speed<=5) || feetM.length!==3 || !feetM.every(Number.isFinite)) continue;
      through.set(entity,tick);
      if(kind==='entered' || world.tick-tick>=3n) continue;
      const [x,y,z]=feetM;
      emit(entity,{tick,sequence,speed,material:paving?'paving':'asphalt',pose:{translation:{x,y,z}}});
    }
  };
}

// Vehicle membership and the authored key are checked by the shared visit.
// A pose-only packet may move the source but cannot renew the solver clock.
export function roadMotor(world,schema) {
  const name='paris.road_sound/1';
  if(!schema || !world.typeId(name)) return;
  let previous;
  return id=>{
    if(id===undefined) {previous=undefined;return;}
    if(previous?.id!==id) previous=undefined;
    const value=world.get(id,name,schema);
    if(!value || !positive(id)) return;
    const {tick,speedMS:speed,lateralPowerW:power,wallPowerW:wall=0,wet}=value;
    if(!positive(tick) || (previous && tick<=previous.tick)) return previous;
    if(!(speed>=0 && speed<=150) || !Number.isFinite(power) || power<0 || !Number.isFinite(wall) || wall<0) return;
    const accel=previous ? (speed-previous.speed)*60/Number(tick-previous.tick) : 0;
    previous={id,tick,speed,power,wall,wet,accel,received:performance.now()};
    // Absence selects the legacy speed cue. Explicit false means release.
    if(typeof value.braking==='boolean')previous.braking=value.braking;
    return previous;
  };
}
