// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Offline presentation gate for the datagram fixture and the opt-in private
// component. The live camera gate lives in walk-drain-view.js.
import {BinaryReader,BinaryWriter} from '@bufbuild/protobuf/wire';

const fields=['session','door','ownerEpoch','openRevision','restart','tail','admittedUs'];
const positive=v=>typeof v==='bigint' && v>0n && v<(1n<<64n);

export function encodeOpeningNotice(notice) {
  const writer=new BinaryWriter();
  for(const [i,key] of fields.entries()){
    if(!positive(notice[key]))throw new RangeError(key);
    writer.uint32(8*(i+1)).uint64(notice[key]);
  }
  return writer.finish();
}

// A private companion has its own entity admission. Carry the public
// walker ID explicitly in the absolute value delivered on that stream.
export function encodePrivateOpening(actor,notice) {
  if(!positive(actor))throw new RangeError('actor');
  return new BinaryWriter().uint32(8).uint64(actor).uint32(18).bytes(encodeOpeningNotice(notice)).finish();
}

function decode(bytes) {
  if(!(bytes instanceof Uint8Array) || bytes.length>64)return;
  const reader=new BinaryReader(bytes), notice={};
  try {
    for(const [i,key] of fields.entries()){
      if(reader.uint32()!==8*(i+1))return;
      notice[key]=BigInt(reader.uint64());
    }
    const canonical=encodeOpeningNotice(notice);
    if(reader.pos!==reader.len || canonical.length!==bytes.length || !canonical.every((b,i)=>b===bytes[i]))return;
    return notice;
  }catch{return;}
}

// One instance per frozen head. Inspect the decoded envelope before World.apply.
// This yields presentation evidence only. Never advance an acknowledgement or
// overwrite the reliable door replica with the contents of an older datagram.
export class OpeningNotice {
  constructor(type,anchor) {
    if(!Number.isInteger(type) || type<=0 || type>0xffffffff ||
       !anchor.realm || !Number.isSafeInteger(anchor.generation) || anchor.generation<1 ||
       !['actor','session','door','ownerEpoch','revision','applied','head','preparedUs'].every(k=>positive(anchor[k])) ||
       !anchor.available || anchor.open!==false || !anchor.draining ||
       anchor.head<=anchor.applied || anchor.head-anchor.applied>48n)throw Error('invalid opening anchor');
    this.type=type;
    this.anchor=Object.freeze({...anchor});
  }

  // Call only from the negotiated session listener after entry ordering,
  // never from the transport decode observer or a snapshot.
  inspectChange(envelope,current,nowUs) {
    const m=envelope.message;
    if(m?.case!=='componentChanged' || m.value.removed || m.value.projectsTransform ||
       m.value.component?.type!==this.type)return;
    const {entity,component}=m.value;
    if(!positive(entity) || entity===this.anchor.actor || entity===this.anchor.door ||
       !(component.value instanceof Uint8Array) || component.value.length>77)return;
    try {
      const reader=new BinaryReader(component.value);
      if(reader.uint32()!==8)return;
      const actor=BigInt(reader.uint64());
      if(actor!==this.anchor.actor || reader.uint32()!==18)return;
      const bytes=reader.bytes();
      const n=decode(bytes);
      if(!n || reader.pos!==reader.len)return;
      const canonical=encodePrivateOpening(actor,n);
      if(canonical.length!==reader.len || !canonical.every((b,i)=>b===component.value[i]))return;
      return this.#accept(actor,n,current,nowUs);
    }catch{return;}
  }

  inspect(envelope,current,nowUs) {
    const m=envelope.message;
    if(m?.case!=='state')return;
    const items=m.value.values.filter(v=>v.component?.type===this.type);
    if(items.length===1)return this.#accept(items[0].entity,decode(items[0].component.value),current,nowUs);
  }

  #accept(actor,n,current,nowUs) {
    const a=this.anchor;
    if(this.accepted || actor!==a.actor || !positive(nowUs) ||
       ['realm','generation','session','actor','door','ownerEpoch','applied','head'].some(k=>a[k]!==current[k]) ||
       !current.draining || !current.available ||
       !(current.open===false && current.revision===a.revision ||
         current.open===true && current.revision===a.revision+1n))return;
    if(!n || n.session!==a.session || n.door!==a.door || n.ownerEpoch!==a.ownerEpoch ||
       n.openRevision!==a.revision+1n || n.restart!==a.applied+1n ||
       n.tail<n.restart || n.tail>a.head || n.admittedUs<a.preparedUs || n.admittedUs>nowUs)return;
    this.accepted=true;
    return Object.freeze(n);
  }
}
