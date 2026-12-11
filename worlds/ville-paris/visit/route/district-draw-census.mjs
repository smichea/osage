// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Counts actual WebGL submissions and binds each one to its scene object.
export function observeDistrictDraws(r,state){
  state.sources={};
  const direct=r.renderBufferDirect;
  r.renderBufferDirect=function(camera,scene,geometry,material,object,group){
    if(!state.submissions)return direct.apply(this,arguments);
    const info=r.info.render, calls=info.calls, triangles=info.triangles;
    const result=direct.apply(this,arguments);
    if(info.calls>calls){
      const key=[object.id,geometry.id,material.id,material.side,group?.start??''].join('/');
      if(!state.sources[key]){
        const path=[];
        let actor=null;
        for(let node=object;node;node=node.parent){
          path.unshift(node.name||node.type);
          if(node.name.startsWith('district-passer/'))actor=node.name.slice('district-passer/'.length);
        }
        state.sources[key]={path,actor,mesh:object.name||object.type,skinned:Boolean(object.isSkinnedMesh),
          geometry:geometry.id,material:material.id,materialName:material.name,materialType:material.type,
          side:material.side,transparent:material.transparent,alphaTest:material.alphaTest,
          groupIndex:group?.materialIndex??null};
      }
      state.submissions.push([key,info.calls-calls,info.triangles-triangles]);
    }
    return result;
  };
}
