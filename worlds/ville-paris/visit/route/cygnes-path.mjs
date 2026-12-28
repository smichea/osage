// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// First level waypoint beyond the foot of the ramp.
export const islandPreviewStop=4;
export function islandPath(route){
  const [u,v]=route.bridge_direction_xz,[ox,oz]=route.bridge_end_xz;
  const point=(s,t)=>[ox+s*v+t*u,oz-s*u+t*v];
  const entrance=point(-12.35,-122.130);
  // IGN BD TOPO, Licence Ouverte 2.0, 2026-12-07. Projected axes 193966, 193965 and 195660.
  const path=[route.route[0].xz,[1.242944,15.259450],entrance,[-12.718155,30.887361],
    [-18.265904,36.737958],[-120.295303,145.676278],[-176.161715,205.391070],
    [-227.868782,260.467420],[-335.437858,375.260785],[-336.724994,376.672001],
    [-339.595734,379.899227],[-345.936751,386.458212],[-465.389456,513.563298],
    [-473.611277,522.239664],[-478.062685,527.580933]];
  const last=path.at(-1),prev=path.at(-2);
  const norm=Math.hypot(last[0]-prev[0],last[1]-prev[1]);
  path[path.length-1]=last.map((x,i)=>x+(prev[i]-x)/norm);
  return {path,u,v,entrance};
}
