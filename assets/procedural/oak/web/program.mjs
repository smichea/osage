// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

/** A dormant, leafless projection of the native asset. Axes are a finite
 * set of exact Rust seed samples. Anisotropic growth and axis thickness
 * are authoring parameters, separate from the seed and cut hypotheses. */
export function oak(catalogue) {
  if(catalogue.version!==1) throw new RangeError('Unsupported catalogue');
  const trees=new Map(catalogue.trees.map(({seed,axes})=>[seed,axes]));
  return {
    id:'oak', revision:1, title:'Chêne', description:'Axes ramifiés • sans feuillage',
    parameters:[
      {key:'spread',label:'Envergure',values:[.72,1,1.3]},
      {key:'girth',label:'Épaisseur',values:[.8,1,1.4]},
    ],
    seeds:[...trees.keys()],
    events:[{label:'Aucune coupe',cut:null}, ...Array.from({length:8},(_,slot)=>({
      label:'Branche '+(slot+1)+' absente',cut:[slot],
    }))],
    segments({spread,girth},seed,event) {
      const axes=trees.get(seed);
      if(!axes)throw new RangeError('Unknown profile');
      const segments=[];
      for(const [path,x,y,z,r,m,n,p,u,v,w,s] of axes) {
        if(event.cut && path.split('.')[0]===String(event.cut[0]))continue;
        const a=[spread*x,y,spread*z,girth*r];
        const b=[spread*m,n,spread*p,girth*(r+s)*.5];
        const c=[spread*u,v,spread*w,girth*s];
        segments.push([a,b],[b,c]);
      }
      return segments;
    },
  };
}
