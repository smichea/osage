// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// One opportunity for the pending button text to paint. Consume even
// on a miss, so a later change of view cannot inherit a skipped draw.
export class DoorFeedback {
  arm(revision,yaw,pitch) {
    this.request={revision,yaw,pitch};
  }
  clear() {this.request=undefined;}
  take(revision,yaw,pitch,stationary) {
    const request=this.request;
    this.clear();
    return Boolean(request && stationary && revision===request.revision &&
      yaw===request.yaw && pitch===request.pitch);
  }
}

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
    this.entity=undefined;
  }

  observe(row,entity) {
    if (!this.available) return;
    if (!row) {this.pose=unknown;return;}
    if (row.id!=='grenelle-door' || typeof row.open!=='boolean' || typeof row.revision!=='bigint') return;
    // A scope exit hides the panel but keeps its revision fence. Only
    // changing the replicated entity starts a new revision history.
    const prev=this.entity===entity ? this.last : undefined;
    if (prev && (row.revision<prev.revision || (prev.ownerEpoch!==undefined &&
        (row.ownerEpoch===undefined || row.ownerEpoch<prev.ownerEpoch)) ||
        (row.revision===prev.revision && row.open!==prev.open))) return;
    this.entity=entity;
    if (prev && row.revision===prev.revision && row.ownerEpoch===prev.ownerEpoch) {
      this.pose=prev;
    } else {
      this.pose=this.last=Object.freeze({open:row.open,revision:row.revision,ownerEpoch:row.ownerEpoch});
    }
    return true;
  }
}

// Use the fixed doorway even when the leaf has swung into the passage.
export function nearDoorThreshold(corners,feet) {
  if (!feet) return false;
  const [[x,y,z],[endX,,endZ]]=corners;
  if (Math.abs(feet.y-y)>.75) return false;
  const dx=endX-x, dz=endZ-z;
  const along=Math.min(1,Math.max(0,((feet.x-x)*dx+(feet.z-z)*dz)/(dx*dx+dz*dz)));
  return Math.hypot(feet.x-x-along*dx,feet.z-z-along*dz)<=2;
}

// Admit only a short, observed street-to-courtyard step through the authored portal.
// The caller supplies poses from the local actor's authoritative walk stream.
export function courtyardAdmission(recipe, doorway, actor, feet, open, previous) {
  if (actor === undefined || !feet || !open || !previous || previous.actor!==actor || !doorway || doorway.length<2) return undefined;
  const route=recipe.route_xz, outside=route.at(-2), inside=route.at(-1);
  const dx=inside[0]-outside[0], dz=inside[1]-outside[1], length=Math.hypot(dx,dz);
  const wx=doorway[1][0]-doorway[0][0], wz=doorway[1][2]-doorway[0][2], width=Math.hypot(wx,wz);
  if (!Number.isFinite(length) || length<.01 || !Number.isFinite(width) || width<.5) return undefined;
  const nx=dx/length, nz=dz/length, mx=(doorway[0][0]+doorway[1][0])/2, mz=(doorway[0][2]+doorway[1][2])/2;
  const before=(previous.feet.x-mx)*nx+(previous.feet.z-mz)*nz;
  const after=(feet.x-mx)*nx+(feet.z-mz)*nz;
  if (!(before < 0 && after >= 0) || Math.hypot(feet.x-previous.feet.x,feet.z-previous.feet.z)>1.5 ||
      Math.abs(feet.y-previous.feet.y)>.5) return undefined;
  const t=-before/(after-before), x=previous.feet.x+t*(feet.x-previous.feet.x), z=previous.feet.z+t*(feet.z-previous.feet.z);
  const lateral=Math.abs((x-mx)*wx/width+(z-mz)*wz/width);
  const crossingY=previous.feet.y+t*(feet.y-previous.feet.y);
  return lateral<=recipe.authored_clear_width_m/2-.15 && crossingY>=doorway[0][1]-.2 &&
    crossingY<=doorway[2][1]+.1 ? {actor,feet} : undefined;
}

export function createDoorMotion({module,spec,available=true},radius,height,state=new DoorPanelState()) {
  let api;
  function prepare() {
    api=module && new WebAssembly.Instance(module,{}).exports;
    if (!api?.door_panel_init?.(...spec.hinge,...spec.size,spec.frame_yaw_deg,spec.angle_deg)) {
      throw Error('Moteur de contact de la porte incompatible.');
    }
  }
  state.announce(available);
  if (available) prepare();
  function constrain(open,from,to,margin) {
    if (!api) prepare();
    const ptr=api.door_panel_step(Number(open),from.x,from.y,from.z,to.x,to.y,to.z,radius+margin,height);
    if (!ptr) throw Error('Pas de collision de la porte invalide.');
    const [x,y,z]=new Float32Array(api.memory.buffer,ptr,3);
    // Keep the original candidate and its support when the f32 kernel accepts
    // the entire segment; do not introduce a second rounding far from the door.
    if (x===Math.fround(to.x) && y===Math.fround(to.y) && z===Math.fround(to.z)) return to;
    return {x,y,z};
  }
  return {state,step(from,to,pose,margin=0){
    if (pose===absent) return to;
    if (pose.open!==undefined) return constrain(pose.open,from,to,margin);
    // Before the first snapshot (and outside scope), both possible stops are
    // on this same segment. Advance only up to the closer of the two stops.
    const closed=constrain(false,from,to,margin), opened=constrain(true,from,to,margin);
    if (closed===to) return opened;
    if (opened===to) return closed;
    const squared=p=>(p.x-from.x)**2+(p.y-from.y)**2+(p.z-from.z)**2;
    return squared(closed)<=squared(opened) ? closed : opened;
  }};
}
