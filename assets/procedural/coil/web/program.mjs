// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** A widening spatial spiral. Shape study, without a species calibration. */
export const coil={
  id:'coil', revision:1, title:'Coquille', description:'Spirale • croissance continue',
  parameters:[
    {key:'turns',label:'Nombre de tours',values:[1.6,2.1,2.6]},
    {key:'aperture',label:'Ouverture',values:[.22,.34,.46]},
  ],
  seeds:Array.from({length:16},(_,i)=>i),
  events:[{label:'Bord intact',loss:0},{label:'Bord ébréché',loss:.035},{label:'Bord tronqué',loss:.08}],
  segments({turns,aperture},seed,{loss}) {
    const segments=[];
    const roll=(seed%4-1.5)*.11;
    const rise=.6+.24*Math.floor(seed/4);
    let last;
    for(let i=0;i<=Math.floor(160*(1-loss));i++) {
      const t=i/160;
      const theta=(t-1)*turns*2*Math.PI+roll;
      const r=Math.exp((t-1)*2.65);
      const point=[r*Math.cos(theta),r*Math.sin(theta)*(.84+.04*(seed%4)),rise*(1-t),r*aperture];
      if(last)segments.push([last,point]);
      last=point;
    }
    return segments;
  },
};
