// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const unknown=Object.freeze({}), absent=Object.freeze({available:false});
export class DoorPanelState {
  pose=unknown;
  last=undefined;
  available=true;

  announce(available) {
    if (this.available===available) return;
    this.available=available;
    this.pose=available ? unknown : absent;
    this.last=undefined;
  }

  observe(row) {
    if (!this.available) return;
    if (!row) {this.pose=unknown;return;}
    if (row.id!=='grenelle-door' || typeof row.open!=='boolean' || typeof row.revision!=='bigint') return;
    const prev=this.last;
    if (prev && (row.revision<prev.revision || (prev.ownerEpoch!==undefined &&
        (row.ownerEpoch===undefined || row.ownerEpoch<prev.ownerEpoch)) ||
        (row.revision===prev.revision && row.open!==prev.open))) return;
    if (prev && row.revision===prev.revision && row.ownerEpoch===prev.ownerEpoch) {
      this.pose=prev;
    } else {
      this.pose=this.last=Object.freeze({open:row.open,revision:row.revision,ownerEpoch:row.ownerEpoch});
    }
  }
}

export function createDoorMotion({module,spec,available=true},radius,height) {
  let api;
  function prepare() {
    api=module && new WebAssembly.Instance(module,{}).exports;
    if (!api?.door_panel_init?.(...spec.hinge,...spec.size,spec.frame_yaw_deg,spec.angle_deg)) {
      throw Error('Moteur de contact de la porte incompatible.');
    }
  }
  const state=new DoorPanelState();
  state.announce(available);
  if (available) prepare();
  function constrain(open,from,to) {
    if (!api) prepare();
    const ptr=api.door_panel_step(Number(open),from.x,from.y,from.z,to.x,to.y,to.z,radius,height);
    if (!ptr) throw Error('Pas de collision de la porte invalide.');
    const [x,y,z]=new Float32Array(api.memory.buffer,ptr,3);
    // Keep the original candidate and its support when the f32 kernel accepts
    // the entire segment; do not introduce a second rounding far from the door.
    if (x===Math.fround(to.x) && y===Math.fround(to.y) && z===Math.fround(to.z)) return to;
    return {x,y,z};
  }
  return {state,step(from,to,pose){
    if (pose===absent) return to;
    if (pose.open!==undefined) return constrain(pose.open,from,to);
    // Before the first snapshot (and outside scope), both possible stops are
    // on this same segment. Advance only up to the closer of the two stops.
    const closed=constrain(false,from,to), opened=constrain(true,from,to);
    if (closed===to) return opened;
    if (opened===to) return closed;
    const squared=p=>(p.x-from.x)**2+(p.y-from.y)**2+(p.z-from.z)**2;
    return squared(closed)<=squared(opened) ? closed : opened;
  }};
}
