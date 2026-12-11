// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Follow intermediate corners in order so the direction to the courtyard never points through a building.
export function courtyardGuide(path, recipe) {
  const point = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  if (!Array.isArray(recipe.route_xz) || recipe.route_xz.length < 2 || !recipe.route_xz.every(point) ||
      !point(recipe.passy_xz) || !point(recipe.arrival_xz))
    throw Error('Itinéraire de la cour incompatible.');
  const entrance = recipe.route_xz;
  const fork = path.route.findIndex(({xz})=>xz.every((x,i)=>Math.abs(x-entrance[0][i])<.01));
  if (fork<1 || Math.hypot(...entrance.at(-1).map((x,i)=>x-recipe.arrival_xz[i]))>.01)
    throw Error('Le passage de la cour ne rejoint pas la promenade.');
  const approach = path.route.slice(0,fork+1).map(node=>node.xz);
  const outward = [...approach.slice(1), ...entrance.slice(1)];
  const home = [...outward.slice(0,-1).reverse(),approach[0]];
  const stops = [
    ...outward.map(xz=>[xz,'Cour de Grenelle']),
    ...home.map(xz=>[xz,'Retour vers le pont']),
    [recipe.passy_xz,'Rive de Passy'], [approach[0],'Retour à la borne'],
  ];
  const arrows = ['↑','↗','→','↘','↓','↙','←','↖'];
  let next = 0;
  return (pose,yaw) => {
    while (next<stops.length && Math.hypot(stops[next][0][0]-pose.x,stops[next][0][1]-pose.z)<1.1) next++;
    if (next===stops.length) return 'Circuit terminé · Retour à Grenelle';
    const [[x,z],label] = stops[next];
    const dx=x-pose.x, dz=z-pose.z;
    const right=dx*Math.cos(yaw)-dz*Math.sin(yaw), front=-dx*Math.sin(yaw)-dz*Math.cos(yaw);
    const sector=(Math.round(Math.atan2(right,front)/(Math.PI/4))+8)%8;
    return label+' · '+arrows[sector]+' '+Math.round(Math.hypot(dx,dz))+' m';
  };
}
