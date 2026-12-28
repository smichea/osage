// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import * as T from 'three';
import {shopLightMap} from './passy-shops.js';

// Midpoint quadrature over the actual pane. Independently test occlusion
// by intersecting the segment to each sample with the front wall.
function reference(x,z,half){
  if(z<=-.18)return 0;
  let value=0;
  const du=2*half/1200,dy=2.4/1200;
  for(let i=0;i<1200;i++){
    const u=(i+.5)*du-half;
    if(Math.abs(u)<.036 || (z>0 && Math.abs(x+(u-x)*z/(z+.18))>half))continue;
    for(let j=0;j<1200;j++){
      const y=(j+.5)*dy;
      if(y<.68 || Math.abs(y-1.91)<.04)continue;
      if(z>.88 && y*(z-.88)/(z+.18)>1.88)continue;
      const r2=(u-x)**2+(z+.18)**2+y*y;
      value+=y*(z+.18)/(r2*r2);
    }
  }
  const t=Math.max(0,Math.min(1,(x*x+z*z-16)/20));
  return value*du*dy*(1-t*t*(3-2*t));
}

function read({map,uv},point){
  const {width,height,data}=map.image;
  const {x,y}=point.clone().applyMatrix3(uv).multiply(new T.Vector2(width,height)).addScalar(-.5);
  const a=Math.floor(x),b=Math.floor(y);
  const line=j=>T.MathUtils.lerp(data[j*width+a],data[j*width+a+1],x-a);
  return T.MathUtils.lerp(line(b),line(b+1),y-b)/255;
}

const centre=new T.Vector2(110,-210),half=1.2;
const rows=[];
for(const [x,z] of [[0,-.09],[0,-.01],[0,.01],[0,.22],[0,.44],[0,1.16],[0,1.39],[0,1.41],[0,2.1],[0,3.8],
                    [1.18,.44],[1.35,.44],[1.55,.44],[2.98,.44],[0,-.4],[0,5.25],[0,6.25]]){
  rows.push({x,z,target:reference(x,z,half),coarse:0,fine:0});
}
for(const angle of [0,.62,2.9]){
  const along=new T.Vector2(Math.cos(angle),Math.sin(angle));
  const outward=new T.Vector2(-along.y,along.x);
  // A second, distant shop rotates the map away from the test wall.
  const other=centre.clone().addScaledVector(along,20).addScaledVector(outward,3);
  for(const [name,step] of [['coarse',.5],['fine',.125]]){
    const light=shopLightMap([{centre,along,half},{centre:other,along,half}],step);
    for(const row of rows){
      const p=centre.clone().addScaledVector(along,row.x).addScaledVector(outward,row.z);
      row[name]=Math.max(row[name],Math.abs(row.target-read(light,p)));
    }
    light.map.dispose();
  }
}
console.table(rows);
for(const row of rows){
  if(row.target>.04)assert(row.fine<.1*row.target);
  else assert(row.fine<.005);
}
const jamb=rows.find(row=>row.x===1.35);
assert(jamb.fine<jamb.coarse);
