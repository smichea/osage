// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import {islandPath,islandPreviewStop} from './cygnes-path.mjs';

const arrows = ['↑','↗','→','↘','↓','↙','←','↖'];
function direction(x,z,pose,yaw) {
  const dx=x-pose.x, dz=z-pose.z;
  const right=dx*Math.cos(yaw)-dz*Math.sin(yaw), front=-dx*Math.sin(yaw)-dz*Math.cos(yaw);
  const sector=(Math.round(Math.atan2(right,front)/(Math.PI/4))+8)%8;
  return arrows[sector]+' '+Math.round(Math.hypot(dx,dz))+' m';
}

// The municipal street shares the detailed walk's lowered kerb targets.
export function passyGuide(path,recipe,walkOpen) {
  if(!Array.isArray(path?.route) || !Array.isArray(path.passy_walk_xz))
    throw Error('Itinéraire de Passy incompatible.');
  const stops=[path.route[0]?.xz,recipe?.passy_xz,...path.passy_walk_xz];
  if(stops.length<4 || !stops.every(p=>Array.isArray(p) && p.length===2 && p.every(Number.isFinite)))
    throw Error('Itinéraire de Passy incompatible.');
  // PassyDrive places the lane 7.5 m from the bridge-side kerb.
  const [a,b]=path.passy_walk_xz.slice(3,5);
  const length=a && b && Math.hypot(b[0]-a[0],b[1]-a[1]);
  if(walkOpen && !(Math.abs(length-11.4)<=.01)) throw Error('Itinéraire de Passy incompatible.');
  let next=1,step=1;
  const distance=(pose,index)=>Math.hypot(pose.x-stops[index][0],pose.z-stops[index][1]);
  const guide=(pose,yaw)=>{
    while(stops[next] && distance(pose,next)<.45) next+=step;
    if(next<0) return 'Retour à Bir-Hakeim · Arrivée sur le pont';
    if(next===stops.length) return 'Vitrines de Passy · Arrivée aux boutiques';
    const label=step<0?'Retour vers le pont':next===1?'Rive de Passy':'Vitrines de Passy';
    if(walkOpen && next===(step>0?6:5)) {
      const along=((pose.x-a[0])*(b[0]-a[0])+(pose.z-a[1])*(b[1]-a[1]))/length;
      // Once the player's disc has reached the lane, keep pointing to the exit.
      const entered=step*(7.5-along)<=1.5+.2;
      if(!entered && !walkOpen()) return label+' · Attendez le feu vert';
      return label+(entered?' · Continuez · ':' · Traversez · ')+direction(...stops[next],pose,yaw);
    }
    return label+' · '+direction(...stops[next],pose,yaw);
  };
  guide.finished=()=>!stops[next];
  guide.returning=()=>step<0;
  guide.bearing=pose=>stops[next] && Math.atan2(pose.x-stops[next][0],pose.z-stops[next][1]);
  guide.canReturn=pose=>!!pose && next===stops.length && distance(pose,next-1)<.9;
  guide.startReturn=pose=>{
    if(!guide.canReturn(pose)) return false;
    step=-1;
    next=stops.length-2;
    return true;
  };
  return guide;
}

// Follow intermediate corners in order so the direction to the courtyard never points through a building.
export function courtyardGuide(path, recipe, {requireAdmission=false,finishInCourt=false,doorway,islandStart=false,pavedEdge=false}={}) {
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  if (!Array.isArray(recipe.route_xz) || recipe.route_xz.length < 2 || !recipe.route_xz.every(point) ||
      !point(recipe.passy_xz) || !point(recipe.arrival_xz))
    throw Error('Itinéraire de la cour incompatible.');
  if(finishInCourt && (!requireAdmission || !doorway || doorway.length<2 || islandStart))
    throw Error('Seuil de la cour indisponible.');
  const entrance = recipe.route_xz;
  const fork = path.route.findIndex(({xz})=>xz.every((x,i)=>Math.abs(x-entrance[0][i])<.01));
  if (fork<1 || Math.hypot(...entrance.at(-1).map((x,i)=>x-recipe.arrival_xz[i]))>.01)
    throw Error('Le passage de la cour ne rejoint pas la promenade.');
  const approach = path.route.slice(0,fork+1).map(node=>node.xz);
  let entry=entrance.at(-1);
  if (doorway?.length>=2) {
    const [outside,inside]=entrance.slice(-2),dx=inside[0]-outside[0],dz=inside[1]-outside[1],length=Math.hypot(dx,dz);
    if (length>.01) {
      const x=(doorway[0][0]+doorway[1][0])/2,z=(doorway[0][2]+doorway[1][2])/2;
      // Keep the final waypoint just inside the leaf so the cue remains directional
      // until the visitor has crossed, rather than disappearing at its near edge.
      entry=[x+dx/length*.9,z+dz/length*.9];
    }
  }
  const outward = [...approach.slice(1), ...entrance.slice(1,-1), entry];
  const home = [...outward.slice(0,-1).reverse(),approach[0]];
  const shops=path.passy_walk_xz??[];
  if(!Array.isArray(shops)||!shops.every(point)||(shops.length && shops.length<2))
    throw Error('Itinéraire de Passy incompatible.');
  const island=shops.length && path.support_ids?.includes('cygnes') ? islandPath(path).path : [];
  let bridge=approach[0],passy=recipe.passy_xz;
  const climb=island.slice(0,-1).reverse();
  if(pavedEdge){
    if(!islandStart || requireAdmission || !island.length)throw Error('Trottoir du pont indisponible.');
    const [u,v]=path.bridge_direction_xz,[ox,oz]=path.bridge_end_xz;
    function edge([x,z]){
      const along=(x-ox)*u+(z-oz)*v;
      return [ox+10.95*v+along*u,oz-10.95*u+along*v];
    }
    bridge=edge(bridge);
    passy=edge(passy);
    // Cross once at the stair landing before turning along the rail.
    climb.splice(-1,1,edge(island[1]),bridge);
  }
  const stops = outward.map(xz=>[xz,'Cour de Grenelle']);
  if(finishInCourt) stops.push([recipe.arrival_xz,'Cour de Grenelle · Porte franchie',.45]);
  else stops.push(
    ...home.map(xz=>[xz,'Retour vers le pont']),
    ...island.slice(1).map(xz=>[xz,'Allée des Cygnes',.45]),
    ...climb.map(xz=>[xz,'Remontée vers le pont',.45]),
    [passy,'Rive de Passy',pavedEdge ? .45 : 1.1],
    ...shops.map(xz=>[xz,'Vitrines de Passy',.45]),
    ...(shops.length?[...shops.slice(0,-1).reverse(),passy].map(xz=>[xz,'Retour au pont',.45]):[]),
    [bridge,pavedEdge?'Retour sur le pont':'Retour à la borne'],
  );
  let next = 0, admitted = !requireAdmission, homeward=false, outside=false;
  if(islandStart){
    if(requireAdmission || !island.length)throw Error('Départ sur l’île indisponible.');
    // Begin on the return leg and aim for the previous waypoint.
    next=stops.findLastIndex(([xz])=>xz===island[islandPreviewStop-1]);
    if(next<0)throw Error('Retour vers le pont indisponible.');
  }
  // The return crosses the same coordinates. Bind photos to ordered
  // stops so a shortcut cannot earn a view from the wrong leg.
  const shots=islandStart ? [
    [next,island[islandPreviewStop],'Île aux Cygnes'],
    [stops.findIndex(([xz],i)=>i>=next && xz===bridge),bridge,'Pont de Bir-Hakeim'],
    [stops.findIndex(([xz])=>xz===shops.at(-1)),shops.at(-1),'Vitrines de Passy']
  ] : [];
  let taken=0;
  const waiting=()=>taken>0 && shots[taken]?.[0]===next;
  const target = instruction => homeward && !outside
    ? [home[0],'Retour vers le pont · '+(instruction??'Franchissez la porte')]
    : next===outward.length && !admitted
    ? [entry,'Cour de Grenelle · '+(instruction??'Franchissez la porte partagée')] : stops[next];
  function advance(pose){
    if(homeward && !outside) return;
    while (next<stops.length && !waiting() && Math.hypot(stops[next][0][0]-pose.x,stops[next][0][1]-pose.z)<(stops[next][2]??1.1) &&
        (next<outward.length || admitted)) next++;
  }
  const guide = (pose,yaw,instruction) => {
    advance(pose);
    if (next===stops.length && homeward) return 'Retour à Bir-Hakeim · Arrivée sur le pont';
    if (next===stops.length) return finishInCourt?'Cour de Grenelle · Arrivée dans la cour':'Circuit terminé · Retour à Grenelle';
    if(waiting() && guide.photoReady(pose))return 'Cadrez votre photo · '+shots[taken][2];
    const [,label] = target(instruction);
    const confirmation=!finishInCourt && admitted && next===outward.length ? ' · Cour rejointe' : '';
    return label+confirmation+' · '+guide.direction(pose,yaw);
  };
  guide.direction=(pose,yaw)=>{
    const stop=target();
    if(!stop)return '';
    const [[x,z]]=stop;
    return direction(x,z,pose,yaw);
  };
  if(islandStart){
    // Track closing distance to this corner, including time spent
    // turning. Never advance on a chord through the next corner.
    guide.followPhoto=()=>{
      let best=Infinity,previous=-1,stalled=0;
      return (pose,yaw,dt)=>{
        if(!taken || !shots[taken])return;
        advance(pose);
        const [[x,z]]=target();
        const distance=Math.hypot(pose.x-x,pose.z-z);
        if(waiting() && distance<.45)return;
        if(next!==previous || distance<best-.05){
          previous=next;
          best=distance;
          stalled=0;
        }else if((stalled+=dt)>=3)return;
        const delta=guide.bearing(pose)-yaw;
        const angle=Math.atan2(Math.sin(delta),Math.cos(delta)),limit=dt*Math.PI/1.5;
        return {heading:yaw+Math.min(limit,Math.max(-limit,angle)),
          forward:Math.abs(angle)<=limit?1:0,right:0,run:false};
      };
    };
    guide.photoReady=pose=>{
      const shot=shots[taken];
      return shot?.[0]===next && Math.hypot(pose.x-shot[1][0],pose.z-shot[1][1])<=1.5;
    };
    guide.photoGoal=()=>shots[taken]?.[2];
    guide.takePhoto=pose=>{
      if(!guide.photoReady(pose))return;
      if(taken)next++;
      return shots[taken++][2];
    };
    guide.cancelPhotos=()=>{taken=0;};
  }
  // Reading the bearing never consumes a waypoint.
  guide.finished = () => next===stops.length;
  guide.bearing = pose => {
    const stop=target();
    if(!stop)return;
    const [[x,z]]=stop;
    return Math.atan2(pose.x-x,pose.z-z);
  };
  guide.admit = () => {
    if(homeward) {
      if(!guide.finished()) {
        outside=false;
        next=stops.length-home.length;
      }
      return;
    }
    admitted=true;
    next=Math.max(next,outward.length);
  };
  if(finishInCourt) {
    guide.withdraw = () => {
      if(guide.finished()) return;
      if(homeward) outside=true;
      else admitted=false;
    };
    guide.canReturn = pose => !homeward && guide.finished() && !!pose &&
      Math.hypot(pose.x-recipe.arrival_xz[0],pose.z-recipe.arrival_xz[1])<.9;
    guide.startReturn = pose => {
      if(!guide.canReturn(pose)) return false;
      homeward=true;
      stops.push(...home.map((xz,i)=>[xz,'Retour vers le pont',i===home.length-1 ? .45 : 1.1]));
      return true;
    };
  }
  guide.returning = () => homeward || (!finishInCourt && (next > outward.length || (requireAdmission && admitted && next === outward.length)));
  return guide;
}
