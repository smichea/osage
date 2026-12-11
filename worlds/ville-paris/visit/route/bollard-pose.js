// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Both browser predictors consume the geometry already authenticated by the content reader.
export function bollardPlacement(walker, shape, present) {
  const {spec,vertices,indices} = shape;
  const motion = shape.module && walker.installBollardMotion(shape);
  const collider = walker.movableMesh(spec.id, vertices, indices);
  let revision;
  return row => {
    if (!row) {
      revision = undefined;
      collider.hide();
      motion?.select(undefined);
      present?.();
      return;
    }
    const {state, anchor, model} = row;
    if (model !== spec.model_sha256 || Math.hypot(...[anchor.x,anchor.y,anchor.z].map((v,i)=>v-spec.anchor_m[i])) > .001) {
      throw Error('La borne publiée diffère de sa géométrie locale.');
    }
    if (revision === state.revision) return;
    const [x,y,z] = state.detached ? spec.detached_pivot_m : spec.anchor_m;
    const [qx,qy,qz,qw] = state.detached ? spec.detached_rotation_xyzw : [0,0,0,1];
    const pos = {x,y,z}, rot = {x:qx,y:qy,z:qz,w:qw};
    collider.place(pos,rot);
    motion?.select(state.detached);
    revision = state.revision;
    present?.(pos,rot,revision);
  };
}
