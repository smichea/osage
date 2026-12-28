// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Shared by the local skin oracle and the browser replay. This function
// runs in both contexts so it must not capture module globals.
export function limbVertices(body,name){
  const root=body.getObjectByName(name);
  const bones=new Set(),vertices=[];
  root.traverse(bone=>bones.add(bone));
  body.traverse(mesh=>{
    if(!mesh.isSkinnedMesh)return;
    const {index,attributes:{skinIndex,skinWeight},drawRange:{start,count}}=mesh.geometry;
    const end=Math.min(start+count,index?.count??skinIndex.count);
    const used=new Set();
    for(let i=start;i<end;i++)used.add(index?index.getX(i):i);
    for(const j of used){
      let weight=0,owner;
      for(let k=0;k<4;k++){
        const w=skinWeight.getComponent(j,k);
        if(w>weight){
          weight=w;
          owner=mesh.skeleton.bones[skinIndex.getComponent(j,k)];
        }
      }
      if(bones.has(owner))vertices.push({mesh,j,owner});
    }
  });
  if(!vertices.length) throw Error('missing skin vertices for '+name);
  return vertices;
}
