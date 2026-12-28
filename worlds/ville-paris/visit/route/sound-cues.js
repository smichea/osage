// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

const directions=['devant','devant à droite','à droite','derrière à droite',
  'derrière','derrière à gauche','à gauche','devant à gauche'];

// At onset, project onto the horizontal camera basis. Looking down should
// never turn a source ahead of the walker into a cue behind them.
export function soundCues(label,control,signal,clock=globalThis) {
  let timer,holdUntil=0;
  function clear() {
    clock.clearTimeout(timer);
    holdUntil=0;
    label.textContent='';
  }
  control.addEventListener('change',clear,{signal});
  signal.addEventListener('abort',clear,{once:true});
  function show(impact,point,eye,yaw) {
    if (!control.checked || signal.aborted) return;
    const now=clock.performance.now();
    if (!impact && now<holdUntil) return;
    const dx=point[0]-eye.x,dy=point[1]-eye.y,dz=point[2]-eye.z;
    const distance=Math.hypot(dx,dy,dz);
    if (!Number.isFinite(distance) || !Number.isFinite(yaw)) return;
    const bearing=Math.atan2(dx,-dz)+yaw;
    const sector=(Math.round(bearing*4/Math.PI)%8+8)%8;
    const direction=Math.hypot(dx,dz)<.5 ? 'ici' : directions[sector];
    const range=distance<1 ? 'moins de 1 m' : Math.round(distance)+' m';
    const text=[impact?'Choc':'Pas',direction,range].join(' · ');
    if (label.textContent!==text) label.textContent=text;
    clock.clearTimeout(timer);
    holdUntil=now+(impact?1800:500);
    timer=clock.setTimeout(clear,impact?1800:1100);
  }
  return {show,clear};
}
