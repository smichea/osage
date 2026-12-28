// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {Matrix4,Vector3,Vector4,Quaternion} from 'three';

const position=node=>new Vector3().setFromMatrixPosition(node.matrixWorld);
const rotation=node=>node.getWorldQuaternion(new Quaternion()).normalize();

// The sections of this convex flight never cross. Test signed horizontal
// distance to their vertical planes, including a short approach to each lip.
function flight(mesh){
  mesh.updateWorldMatrix(true,false);
  const point=i=>new Vector3().fromBufferAttribute(mesh.geometry.attributes.position,i).applyMatrix4(mesh.matrixWorld);
  const a=point(0),b=point(1),c=point(2),d=point(5);
  const plane=(from,to)=>{
    const dx=to.x-from.x,dz=to.z-from.z,n=Math.hypot(dx,dz);
    const distance=p=>((p.z-from.z)*dx-(p.x-from.x)*dz)/n;
    distance.shift=(p,s)=>{p.x-=dz*s/n;p.z+=dx*s/n;};
    return distance;
  };
  const top=plane(a,d),bottom=plane(b,c),left=plane(b,a),right=plane(d,c);
  const lips=mesh.geometry.userData.treadEdges.map(pair=>pair.map(p=>p.clone().applyMatrix4(mesh.matrixWorld)));
  const edges=lips.map(pair=>plane(...pair));
  const bevels=mesh.geometry.userData.treadBevels.map(pair=>plane(...pair.map(p=>p.clone().applyMatrix4(mesh.matrixWorld))));
  const rise=(a.y-b.y)/edges.length;
  return {
    approach:p=>top(p)>-6 && bottom(p)<6 && left(p)>-2 && right(p)>-2,
    near:p=>top(p)>-.7 && bottom(p)<.7 && left(p)>-.4 && right(p)>-.4,
    height(p,contact,vertex){
      // Consecutive samples usually lie between the same two lips.
      // Only narrow the search after testing the current position.
      const prior=vertex?.tread;
      let lo=0,hi=edges.length;
      if(prior!==undefined){
        if(prior && edges[prior-1](p)<=0)hi=prior-1;
        else if(prior<hi && edges[prior](p)>0)lo=prior+1;
        else lo=hi=prior;
      }
      while(lo<hi){
        const mid=(lo+hi)>>1;
        if(edges[mid](p)>0)lo=mid+1;
        else hi=mid;
      }
      if(vertex)vertex.tread=lo;
      if(contact)return a.y-rise*lo;
      const t=lo?Math.min(1,edges[lo-1](p)/.065):1;
      return a.y-rise*(lo-1+t*t*(3-2*t));
    },
    shadow(shoe,place){
      // Centre the footprint on low samples of the closest tread.
      let gap=.12,tread;
      for(const v of shoe){
        if(v.clearance<gap){gap=v.clearance;tread=v.tread;}
      }
      if(tread===undefined)return;
      let x=0,z=0,total=0;
      for(const v of shoe){
        if(v.tread!==tread || v.clearance>=gap+.05)continue;
        const w=gap+.05-v.clearance;
        x+=v.world.x*w;
        z+=v.world.z*w;
        total+=w;
      }
      const p={x:x/total,z:z/total};
      // Signed distances to all four sides bound an inscribed disc,
      // including on the tapered treads at the ends of the flight.
      const back=edges[tread-1]??top,front=bevels[tread]??bottom;
      const size=.135*Math.min(1,(.12-gap)/.10);
      // A toe can rest on the bevel itself. Keep part of the penumbra
      // on the flat surface instead of collapsing it at the lip.
      const inset=Math.min(.065,size);
      back.shift(p,Math.max(0,inset-back(p)));
      front.shift(p,Math.min(0,-inset-front(p)));
      const radius=Math.min(size,back(p),-front(p),left(p),right(p))-.004;
      if(radius>.005)place(p.x,a.y-rise*tread+.006,p.z,0,radius,radius);
    },
    edgeLift(u,v){
      // A horizontal step has an affine clearance along any edge.
      // Check the outer lip at its drawn height below the bevel.
      let lift=-Infinity;
      for(let i=u.tread;i<v.tread;i++){
        const da=edges[i](u.world),db=edges[i](v.world);
        const y=u.world.y+(v.world.y-u.world.y)*da/(da-db);
        lift=Math.max(lift,lips[i][0].y-y);
      }
      return lift;
    }
  };
}

// Rotate the two rigid links in world coordinates, then undo their
// combined rotation at the ankle. Preserve the authored knee plane.
function solve([hip,knee,ankle],delta,x=0,z=0){
  if(Math.hypot(x,delta,z)<1e-7)return;
  const h=position(hip),k=position(knee),e=position(ankle);
  const upper=k.sub(h),lower=e.sub(h).sub(upper);
  const a=upper.length(),b=lower.length();
  const axis=upper.clone().add(lower),old=axis.clone().normalize();
  axis.x+=x;axis.y+=delta;axis.z+=z;
  const length=Math.max(Math.abs(a-b)+1e-6,Math.min(a+b,axis.length()));
  axis.normalize();
  const pole=upper.clone().addScaledVector(old,-upper.dot(old));
  if(pole.lengthSq()<1e-10)pole.set(0,0,1).applyQuaternion(rotation(hip)).projectOnPlane(old);
  pole.normalize().applyQuaternion(new Quaternion().setFromUnitVectors(old,axis));
  const along=(length*length+a*a-b*b)/(2*length);
  const thigh=axis.clone().multiplyScalar(along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
  const shin=axis.multiplyScalar(length).sub(thigh);
  const q=(from,to,node)=>new Quaternion().setFromUnitVectors(from.normalize(),to.normalize()).multiply(rotation(node));
  const first=q(upper,thigh,hip),second=q(lower,shin,knee),shoe=rotation(ankle);
  hip.quaternion.copy(rotation(hip.parent).invert().multiply(first));
  knee.quaternion.copy(first.invert().multiply(second));
  ankle.quaternion.copy(second.invert().multiply(shoe));
}

// Read the unmodified clip before the pelvis is lowered. A new
// touchdown during release inherits the remaining horizontal offset.
function plant(leg,root,speed){
  const toe=position(leg.toe);
  // The display may resample the exact same fixed-step pose. Avoid
  // feeding the result of a previous fit into the next identical solve.
  leg.repeat=leg.anchor && leg.lastToe.distanceToSquared(toe)<1e-16 && speed>.2 && leg.speed===speed;
  if(leg.repeat)return 1;
  leg.lastToe.copy(toe);
  leg.speed=speed;
  const height=toe.y-root.position.y;
  const band=speed>2.5 ? .0225 : .035;
  if(speed<=.2){
    leg.anchor=undefined;
    leg.weight=0;
    leg.offset.set(0,0,0);
    return 1;
  }
  if(height<=band){
    leg.anchor??=toe.clone().add(leg.offset);
    leg.offset.subVectors(leg.anchor,toe).setY(0).clampLength(0,.12);
    leg.release.copy(leg.offset);
    leg.weight=1;
    return 1;
  }
  leg.anchor=undefined;
  const t=Math.min(1,(height-band)/.04);
  const low=1-t*t*(3-2*t);
  leg.weight=Math.min(leg.weight,low);
  leg.offset.copy(leg.release).multiplyScalar(leg.weight);
  return low;
}

// SkeletonUtils clones share geometry, bind space and bone order.
// Keep only immutable inputs in the template. World positions, matrices
// and planted points belong to one actor.
function* shoeLayouts(body,meshes){
  // The scan yields only between triangles. Each point finishes its
  // palette before the next point overwrites the decoded weights.
  const weights=new Float64Array(4);
  const owners=new Map();
  const layouts=['l','r'].map(side=>{
    const layout={points:[],links:[],palette:[]};
    body.getObjectByName('foot_'+side).traverse(node=>owners.set(node,layout));
    return layout;
  });
  for(const [meshIndex,mesh] of meshes.entries()){
    const {index,drawRange,attributes,morphAttributes}=mesh.geometry;
    const {position,skinWeight,skinIndex}=attributes;
    const end=Math.min(drawRange.start+drawRange.count,index?.count??position.count);
    const bones=mesh.skeleton.bones.map(b=>owners.get(b));
    if(!bones.some(Boolean))continue;
    const slots=new Map(layouts.map(layout=>[layout,new Map()]));
    const points=new Array(position.count),seen=new Set();
    // Most of a body has no foot influence. Packed joint indices
    // can reject those vertices without fetching any weights.
    const ids=skinIndex.itemSize===4 && !skinIndex.normalized &&
      !skinIndex.isInterleavedBufferAttribute &&
      (skinIndex.array instanceof Uint16Array || skinIndex.array instanceof Uint8Array)
      ?skinIndex.array:null;
    const indices=index && !index.normalized && index.itemSize===1 &&
      !index.isInterleavedBufferAttribute ? index.array : null;
    function point(i){
      const j=indices?indices[i]:index?index.getX(i):i;
      if(points[j]!==undefined)return points[j];
      const base=4*j;
      if(ids && !bones[ids[base]] && !bones[ids[base+1]] &&
         !bones[ids[base+2]] && !bones[ids[base+3]])return points[j]=null;
      let best=0,layout;
      for(let k=0;k<4;k++){
        const w=skinWeight.getComponent(j,k);
        weights[k]=w;
        if(w>best){
          best=w;
          layout=bones[skinIndex.getComponent(j,k)];
        }
      }
      if(!layout)return points[j]=null;
      const id=layout.points.length;
      const v={meshIndex,j};
      if(!morphAttributes.position?.length){
        v.base=new Vector4(position.getX(j),position.getY(j),position.getZ(j),1).applyMatrix4(mesh.bindMatrix);
        v.weights=[];
        const palette=slots.get(layout);
        for(let k=0;k<4;k++){
          const weight=weights[k];
          if(!weight)continue;
          const bone=skinIndex.getComponent(j,k);
          if(!palette.has(bone)){
            palette.set(bone,layout.palette.length);
            layout.palette.push({meshIndex,bone});
          }
          v.weights.push({slot:palette.get(bone),weight});
        }
      }
      layout.points.push(v);
      return points[j]={layout,id,j};
    }
    function link(a,b){
      if(a.j>b.j)[a,b]=[b,a];
      const key=a.j*position.count+b.j;
      if(seen.has(key))return;
      seen.add(key);
      a.layout.links.push(a.id,b.id);
    }
    for(let i=drawRange.start;i+2<end;i+=3){
      if(i>drawRange.start && (i-drawRange.start)%768===0)yield;
      const a=point(i),b=point(i+1),c=point(i+2);
      if(!a || a.layout!==b?.layout || a.layout!==c?.layout)continue;
      link(a,b);link(b,c);link(c,a);
    }
  }
  if(layouts.some(layout=>!layout.points.length))throw Error('missing shoe vertices');
  return layouts;
}

// The renderer uploads its skeleton later. Keep only the matrices
// referenced by this shoe, at the precision of the CPU pose.
function shoeSampler(shoe,meshes,layout){
  const tmp=new Vector4();
  const palette=layout.palette.map(({meshIndex,bone})=>{
    const {skeleton}=meshes[meshIndex];
    return {matrix:new Matrix4(),bone:skeleton.bones[bone],inverse:skeleton.boneInverses[bone]};
  });
  return ()=>{
    for(const {matrix,bone,inverse} of palette)matrix.multiplyMatrices(bone.matrixWorld,inverse);
    for(const v of shoe){
      const {world,mesh,point}=v;
      if(point.weights){
        world.set(0,0,0);
        for(const {slot,weight} of point.weights)
          world.addScaledVector(tmp.copy(point.base).applyMatrix4(palette[slot].matrix),weight);
        world.applyMatrix4(mesh.bindMatrixInverse);
      }else mesh.getVertexPosition(point.j,world);
      world.applyMatrix4(mesh.matrixWorld);
    }
  };
}

export function stairFlight(mesh){
  return supportRig(flight(mesh));
}

export function supportRig(stairs){
  const layouts=new WeakMap(),pending=new WeakMap();
  function prepare(template,deadline){
    if(layouts.has(template))return true;
    if(!pending.has(template))
      pending.set(template,shoeLayouts(template,template.getObjectsByProperty('isSkinnedMesh',true)));
    const scan=pending.get(template);
    const until=deadline?performance.now()+3:Infinity;
    do{
      const result=scan.next();
      if(result.done){
        layouts.set(template,result.value);
        pending.delete(template);
        return !deadline || (performance.now()<until && deadline.timeRemaining()>=5);
      }
    }while(!deadline || (performance.now()<until && deadline.timeRemaining()>=5));
    return false;
  }
  return {
    prepare,
    approach:p=>stairs.approach(p) && Math.abs(p.y-stairs.height(p,true))<.8,
    contains:p=>stairs.near(p) && Math.abs(p.y-stairs.height(p,true))<.35,
    bind(body,template=body,ground,profile){
      const meshes=body.getObjectsByProperty('isSkinnedMesh',true);
      prepare(template);
      const surface=stairs.pivot?{...stairs,profile,height:()=>ground}:stairs;
      return stairLegs(surface,body,meshes,layouts.get(template));
    }
  };
}

// D-468. Root-relative positions in metres and X,Z rotations in
// microradians. The four original anchors also store the 30 Hz knots.
const pivotCurves=[
  [
    { // look 0
      pose:[-0.021414, 0.649787, 0.08929, 0.34246, 0.019608, 0.100725, -0.297881, 0.043348, -0.100009],
      negative:[
        0,0,61085,42106,114615,73848,162091,94977,204675,108744,219524,93498,243066,76293,270153,60699,
        296915,49234,300000,20843,286862,-1945,259672,-16477,221179,-18567,154295,-41070,96747,-47587,45831,-34726,
      ],
      negativeMid:[
        31269,21697,88734,59435,138982,85560,184182,102108,211189,103587,230468,84845,256527,68172,283387,55737,
        299699,34079,295491,8700,274735,-10563,242297,-19451,186905,-29706,124465,-46587,70676,-43703,21934,-18813,
      ],
      positive:[
        0,0,43565,-24753,95025,-29393,153831,-13794,222531,20229,272200,18574,298643,30700,300000,49985,
        277149,73424,238323,82211,208765,96561,189956,114917,186460,134715,161062,107384,120146,78581,65308,43350,
      ],
      positiveMid:[
        20433,-13711,68290,-29681,123258,-24264,186405,2887,249716,17904,288454,23205,302565,39817,290558,60771,
        256268,78007,222467,89063,197743,105528,186267,127162,175895,121913,142383,93586,94320,62206,33009,22084,
      ],
    },
    { // look 33
      pose:[-0.027083, 0.645502, 0.113252, 0.327675, 0.003975, 0.127508, -0.281809, 0.029093, -0.064221],
      negative:[
        0,0,61786,32918,114832,54621,161520,65934,203132,70090,218759,48331,242947,25010,270495,3855,
        297461,-12446,299661,-41089,285265,-62855,257014,-74895,218231,-72850,149155,-84612,91101,-78309,41709,-50862,
      ],
      negativeMid:[
        31840,17299,89277,45320,138813,61533,183203,68277,210060,61770,230036,36859,256664,14371,283820,-3358,
        299862,-27578,294534,-52518,272561,-70049,239364,-75841,182706,-78705,118858,-83744,65543,-67182,19486,-27130,
      ],
      positive:[
        0,0,37776,-27647,86359,-35232,145491,-22015,217290,10564,268772,12546,296891,28785,300000,52042,
        279116,78755,239568,91578,209373,108818,190149,128717,186761,148661,158651,118456,116765,87328,62647,48262,
      ],
      positiveMid:[
        17345,-15050,60845,-33990,114550,-31171,179797,-6177,245962,10347,285875,19271,301671,39957,291660,64333,
        258014,85268,223311,99767,198093,118405,186385,140813,174584,133914,139362,103354,91148,69052,31453,24454,
      ],
    },
    { // look 56
      pose:[-0.022288, 0.649127, 0.09299, 0.343102, 0.021486, 0.098141, -0.29854, 0.044899, -0.10204],
      negative:[
        0,0,64949,37176,120688,63458,169108,78987,211741,87308,225101,73956,246780,58989,271922,45905,
        297134,37105,300000,12830,286923,-6490,260069,-18489,222154,-19198,156884,-39331,99804,-45107,48047,-32900,
      ],
      negativeMid:[
        33416,19055,93891,51810,145653,72353,191305,82952,217548,82607,235133,66348,259235,52050,284277,41938,
        299790,23729,295471,2456,274946,-13791,242848,-21022,188749,-29263,127424,-44386,73477,-41407,23198,-18042,
      ],
      positive:[
        0,0,40715,-26858,90806,-34384,149623,-22360,219634,7478,269725,2369,297198,16905,300000,38166,
        278978,62873,241360,72337,212899,86780,194820,104483,191617,122770,165354,95366,123442,71558,67207,40504,
      ],
      positiveMid:[
        18870,-14620,64720,-33052,119025,-30778,182797,-7715,246944,2859,286481,8052,301806,27157,291402,49633,
        258625,67804,226053,79215,202260,95381,191294,115703,180572,109215,146240,83707,97002,57322,34041,20767,
      ],
    },
    { // look 45
      pose:[-0.028154, 0.644404, 0.117788, 0.328407, 0.004685, 0.123652, -0.281336, 0.029863, -0.065876],
      negative:[
        0,0,62310,34416,115567,58128,162104,71756,203443,78671,218285,60009,241921,40250,269298,23036,
        296626,10929,300000,-16285,287147,-37123,260478,-49045,223055,-47737,155899,-64828,97802,-64699,46166,-43951,
      ],
      negativeMid:[
        32033,17897,89902,47659,139450,65973,183581,75214,209893,71614,229183,49964,255438,31200,282714,17558,
        299549,-3818,295573,-27535,275209,-44499,243506,-50573,188705,-56430,125829,-67189,71397,-57028,22009,-23684,
      ],
      positive:[
        0,0,38952,-23627,88253,-27412,147835,-10575,219947,25458,270240,30637,297429,48660,300000,73165,
        279141,100706,237750,114064,205904,130983,185287,149651,180923,167429,152229,134162,110938,98206,58709,53704,
      ],
      positiveMid:[
        17845,-13028,62292,-28063,116555,-21562,182178,6967,247927,26880,286767,38337,301826,60518,291545,85935,
        257062,107640,220625,122274,193880,140156,180968,160888,168286,151396,133047,116901,86010,77329,29264,27204,
      ],
    },
  ],
  [
    { // look 5
      pose:[-0.021983, 0.649341, 0.091701, 0.343195, 0.020765, 0.09819, -0.298219, 0.044417, -0.101658],
      negative:[
        0,0,60607,42449,114497,74076,162777,94660,206358,107455,222198,93148,245243,78060,271084,65616,
        296589,58396,300000,33411,288122,12127,262449,-3015,225151,-7968,159867,-33029,101998,-42173,49115,-32028,
      ],
      negativeMid:[
        30928,21998,88428,59824,139302,85627,185416,101404,213692,102462,233146,85453,258217,71409,283749,62605,
        299520,45192,296087,22278,276807,3508,245682,-7240,191889,-20480,130071,-39844,75077,-39623,23685,-17544,
      ],
      positive:[
        0,0,46070,-20471,98928,-21846,157990,-4386,225509,30058,272232,29849,297812,43398,300000,63299,
        279763,87435,242586,96761,213632,110287,194187,126348,188626,142534,161157,113600,119329,83111,64478,45670,
      ],
      positiveMid:[
        21970,-11592,71869,-23525,127693,-15405,190406,12634,251043,28234,287999,35449,302022,52890,291798,74381,
        259843,92264,227186,103202,202477,118070,189623,136434,176826,128470,141966,98850,93427,65512,32519,23248,
      ],
    },
    { // look 87
      pose:[-0.02094, 0.650288, 0.08727, 0.336308, 0.012328, 0.115861, -0.292885, 0.036418, -0.08424],
      negativeMid:[
        32186,19894,91344,52666,142753,72948,188511,82994,216046,80685,235081,62935,259433,48173,284177,38680,
        299549,21913,295916,725,276342,-16470,245082,-25851,191488,-36153,129789,-50712,74847,-45983,23596,-19749,
      ],
      positiveMid:[
        19622,-13818,66367,-30266,121292,-26541,185617,-2515,248093,12248,285655,20925,301022,41503,292615,65534,
        261249,86230,227695,100272,202427,117006,189159,136041,175324,128230,139398,99305,90839,67035,31342,24060,
      ],
    },
    { // look 28
      pose:[-0.027982, 0.644587, 0.117061, 0.328296, 0.005101, 0.124278, -0.281796, 0.030046, -0.065763],
      negative:[
        0,0,62910,32626,117345,53486,165218,63314,207784,65443,224130,44051,247387,22306,273158,3837,
        298344,-8566,300000,-33490,286165,-53363,258896,-65592,221010,-65897,153636,-79194,95490,-74573,44415,-48965,
      ],
      negativeMid:[
        32408,17229,91160,44631,142026,59624,187416,64516,215359,56673,235162,32944,260321,12539,285625,-2008,
        300430,-22011,295076,-44102,273966,-60730,241649,-67882,186475,-73001,123475,-79341,69196,-64475,20904,-26266,
      ],
      positive:[
        0,0,41043,-24535,91215,-29962,150396,-15878,220673,16272,269166,20470,296201,37322,300000,60676,
        281647,87535,243985,101472,214517,118589,194739,137022,189606,154548,158738,123562,115720,91185,61500,50387,
      ],
      positiveMid:[
        19276,-13565,65151,-29677,119668,-25327,184169,-420,247567,16987,285541,27669,301137,48590,292798,73065,
        261642,94692,228282,109852,203140,127715,190209,147772,175674,138957,138750,108053,89900,72134,30725,25610,
      ],
    },
    { // look 47
      pose:[-0.028355, 0.643943, 0.118655, 0.333298, 0.011768, 0.110781, -0.285892, 0.035918, -0.079337],
      negativeMid:[
        31975,18605,90290,49334,141160,67685,186747,75833,214756,70808,234468,49281,259609,30868,284945,17945,
        300105,-1284,295344,-23473,274803,-40749,242806,-49324,188111,-56860,125466,-67051,70968,-56747,21775,-23641,
      ],
      positiveMid:[
        20082,-12936,67183,-27748,122166,-22265,185900,3497,248446,20106,286275,30207,301410,49874,292261,73386,
        260874,93854,227867,107815,202884,124752,189758,143877,175644,134738,139710,105431,90953,69999,31282,24876,
      ],
    },
    { // look 22
      pose:[-0.021892, 0.649437, 0.091312, 0.342953, 0.021041, 0.099105, -0.298589, 0.044492, -0.101441],
      negative:[
        0,0,64047,39095,119941,66522,168978,82352,212353,90015,227004,77106,248523,63257,272723,51889,
        296783,45528,300000,23392,287894,4243,262085,-9561,224809,-14109,160347,-35822,102844,-42906,49803,-31861,
      ],
      negativeMid:[
        30878,21712,88313,59753,139169,85555,185262,100966,213483,102116,232903,85412,258028,71343,283557,62530,
        299455,45036,295955,22255,276757,3385,245557,-7106,191937,-20492,130105,-39955,75163,-39662,23805,-17772,
      ],
      positive:[
        0,0,42805,-25866,94049,-32917,152929,-21220,221685,7646,269325,4745,296295,19740,300000,41426,
        281174,66822,244934,77996,216632,92917,197562,109744,192168,125942,163942,99919,121266,74938,65463,42298,
      ],
      positiveMid:[
        21819,-11586,71675,-23522,127549,-15420,190071,12472,250626,27881,287853,35472,301835,52781,291613,74371,
        259694,92260,227098,103169,202414,118039,189649,136218,176842,128419,141943,98947,93451,65489,32563,23296,
      ],
    },
    { // look 70
      pose:[-0.020814, 0.65036, 0.086739, 0.336924, 0.013014, 0.114566, -0.293488, 0.036932, -0.083923],
      negativeMid:[
        32420,19770,91538,52780,142977,73091,188796,82932,216365,80734,235136,63325,259434,48658,284168,39114,
        299575,22359,295786,1323,276202,-15915,244933,-25512,191359,-35753,129671,-50233,74774,-45670,23515,-19731,
      ],
      positiveMid:[
        19750,-13825,66543,-30308,121421,-26700,185639,-2763,248139,11821,285649,20316,301025,40863,292547,64878,
        261040,85524,227644,99493,202353,116147,189162,135075,175499,127323,139492,98689,90958,66564,31288,23938,
      ],
    },
    { // look 113
      pose:[-0.027548, 0.645024, 0.115223, 0.328097, 0.003994, 0.125537, -0.2814, 0.029274, -0.064553],
      negative:[
        0,0,61265,36174,114717,60712,161999,74189,204237,79833,220646,61473,244323,42513,270809,26526,
        296838,16208,300000,-8634,287549,-29067,261436,-42545,224314,-44843,157991,-62675,99727,-63193,47269,-43148,
      ],
      negativeMid:[
        31512,19007,88991,50024,139079,68687,184016,77219,211822,72652,231859,51781,257595,34020,283730,21808,
        299712,2917,295795,-19443,275973,-36967,244648,-45708,190484,-54090,127937,-65348,72935,-55858,22551,-23341,
      ],
      positive:[
        0,0,40692,-23367,90986,-27413,150755,-11647,221930,22537,269792,29129,296222,47553,299609,72192,
        281072,99982,240974,115448,209274,133111,187753,151148,181390,167199,150929,134792,109051,99109,57377,54475,
      ],
      positiveMid:[
        19057,-13019,64848,-27849,119703,-21992,184968,4833,248536,24624,285849,37148,300926,59472,292288,85083,
        259879,108004,224125,124179,196980,142116,182580,161350,167691,151373,131372,117698,84322,78154,28494,27664,
      ],
    },
    { // look 64
      pose:[-0.028487, 0.643828, 0.119211, 0.332817, 0.011036, 0.111745, -0.285255, 0.035479, -0.079842],
      negativeMid:[
        31872,18642,90248,49063,141131,67298,186651,75307,214711,70156,234495,48430,259647,29908,284934,16954,
        299968,-2244,295436,-24434,275332,-41446,242616,-50032,188064,-57480,125539,-67690,71031,-57184,21958,-23599,
      ],
      positiveMid:[
        19916,-13001,66985,-27872,121927,-22392,185852,3320,248480,20024,286170,29968,301359,49857,292200,73416,
        260936,93883,228108,107886,203731,125030,189854,144280,175808,135444,139779,105467,90999,70181,31449,24997,
      ],
    },
  ],
];
function periodic(plan,i,x,stride=1,axis=0){
  const count=plan.length/stride;
  const at=j=>plan[((i+j+count)%count)*stride+axis];
  const a=at(-1),b=at(0),c=at(1),d=at(2);
  return b+.5*x*(c-a+x*(2*a-5*b+4*c-d+x*(3*(b-c)+d-a)));
}

// World-space offsets from the pelvis, expressed in root axes.
// Measuring the displayed joints also works when a clip has been blended.
export function pivotPosture(root,pelvis){
  const origin=position(pelvis),inverse=rotation(root).invert();
  return ['Head','hand_l','hand_r'].flatMap(name=>
    position(root.getObjectByName(name)).sub(origin).applyQuaternion(inverse).toArray());
}

// Project once onto the nearest segment of the closed idle loop.
// Hold this mixture through the whole pivot, including repeated draws.
function projectPose(posture,loop){
  let best=Infinity,match;
  for(const [i,a] of loop.entries()){
    const b=loop[(i+1)%loop.length];
    let length=0,dot=0;
    for(const [j,start] of a.pose.entries()){
      const delta=b.pose[j]-start;
      length+=delta*delta;
      dot+=delta*(posture[j]-start);
    }
    const t=length?Math.max(0,Math.min(1,dot/length)):0;
    let cost=0;
    for(const [j,start] of a.pose.entries()){
      const error=posture[j]-start-t*(b.pose[j]-start);
      cost+=error*error;
    }
    if(cost<best){
      best=cost;
      match={a,b,t};
    }
  }
  return match;
}

function mixAngle({a,b,t},key,i){
  return (1-t)*a[key][i]+t*b[key][i];
}

function chord(match,key,i){
  return .5*(mixAngle(match,key,i)+mixAngle(match,key,(i+2)%32));
}

// Interpolate the midpoint deviation independently so adding examples
// cannot move a validated 30 Hz knot.
export function matchPivot(posture,profile){
  const loop=pivotCurves[profile===1?1:0],anchors=loop.filter(p=>p.positive);
  const base=projectPose(posture,anchors),fine=projectPose(posture,loop);
  const left=projectPose(fine.a.pose,anchors),right=projectPose(fine.b.pose,anchors);
  const curve=key=>{
    const result=[];
    for(let i=0;i<32;i+=2){
      result.push(mixAngle(base,key,i),mixAngle(base,key,i+1));
      for(const j of [i,i+1]){
        const a=fine.a[key+'Mid'][j]-chord(left,key,j);
        const b=fine.b[key+'Mid'][j]-chord(right,key,j);
        result.push(chord(base,key,j)+(1-fine.t)*a+fine.t*b);
      }
    }
    return result;
  };
  return {positive:curve('positive'),negative:curve('negative')};
}

export function pivotLean(travel,yaw,match){
  const curve=travel<0?match.negative:match.positive;
  const phase=Math.abs(travel)/(4*Math.PI/180),i=Math.floor(phase),t=phase-i;
  const angleAt=axis=>periodic(curve,i,t,2,axis)*1e-6;
  const x=angleAt(0),z=angleAt(1);
  const c=Math.cos(yaw),s=Math.sin(yaw);
  const axis=new Vector3(c*x+s*z,0,c*z-s*x);
  const angle=axis.length();
  return new Quaternion().setFromAxisAngle(axis.normalize(),angle);
}

// A level recovery landing has no stair mesh. Preserve a whole ankle
// frame in world space while the other shoe steps around the root.
function turningFeet(legs,pelvis,profile){
  const up=new Vector3(0,1,0),arc=32*Math.PI/180;
  let previous,travel=0,plans,match;
  return (root,yaw)=>{
    if(previous===undefined){
      previous=yaw;
      match=matchPivot(pivotPosture(root,pelvis),profile);
      plans=[-arc,arc].map(angle=>pivotPlan(legs,root,position(pelvis),yaw,angle));
      for(const leg of legs){
        const ankle=leg.joints[2];
        leg.origin=position(ankle).sub(root.position);
        leg.orientation=rotation(ankle);
      }
    }
    travel+=Math.atan2(Math.sin(yaw-previous),Math.cos(yaw-previous));
    previous=yaw;
    const phase=Math.abs(travel)/arc;
    const index=Math.floor(phase),t=phase-index;
    const swing=(index+(travel<0?1:0))%2;
    // Ramp angular speed over the first and last tenth. A cubic ease
    // over the entire swing drives the toe too fast at mid-step.
    const blend=(t<.1 ? 5*t*t : t>.9 ? .9-5*(1-t)**2 : t-.05)/.9;
    for(const [i,leg] of legs.entries()){
      const ankle=leg.joints[2];
      const from=Math.max(0,index-1);
      const target=i===swing ? from+(index+1-from)*blend : index;
      const turn=new Quaternion().setFromAxisAngle(up,Math.sign(travel)*target*arc);
      leg.offset.copy(leg.origin).applyQuaternion(turn).add(root.position).sub(position(ankle)).setY(0);
      leg.lift=i===swing ? .05*Math.sin(Math.PI*t) : 0;
      ankle.quaternion.copy(rotation(ankle.parent).invert()).multiply(turn).multiply(leg.orientation);
      ankle.updateMatrixWorld(true);
      leg.sampleShoe();
    }
    const plan=plans[travel<0?0:1];
    const u=4*t,i=4*(index%2)+Math.floor(u),x=u%1;
    const shift=Math.max(-.012,Math.min(.012,periodic(plan,i,x)));
    return {shift,lean:pivotLean(travel,yaw,match)};
  };
}

// A swing spans four 30 Hz intervals. Project the eight pressure
// constraints of a repeating pair onto the seven free pelvis offsets.
// Both feet touch at phases 0 and 4, with zero shift at phase 0.
function pivotPlan(legs,root,hip,yaw,arc){
  const patches=legs.map(({shoe})=>{
    let bottom=Infinity;
    for(const v of shoe)bottom=Math.min(bottom,v.world.y);
    return shoe.filter(v=>v.world.y<bottom+.009).map(v=>v.world.clone().sub(root.position));
  });
  const bands=Array.from({length:8},(_,i)=>{
    let lo=Infinity,hi=-Infinity;
    const planted=(i<4)===(arc>0) ? 1 : 0;
    const project=(foot,age)=>{
      const angle=yaw+age*arc/4,c=Math.cos(angle),s=Math.sin(angle);
      for(const p of patches[foot]){
        const x=p.x*c-p.z*s;
        lo=Math.min(lo,x);
        hi=Math.max(hi,x);
      }
    };
    project(planted,i%4);
    if(i%4===0)project(1-planted,4);
    if(!Number.isFinite(lo))return [-Infinity,Infinity];
    const margin=Math.min(.012,(hi-lo)/2);
    return [lo+margin,hi-margin];
  });
  hip.sub(root.position);
  const k=hip.y*30*30/9.81;
  // Project adjacent shifts onto the middle pose's lateral axis.
  const a=1+2*k,b=k*Math.cos(arc/4);
  const bias=(a-2*b)*(hip.x*Math.cos(yaw)-hip.z*Math.sin(yaw));
  const d=new Float64Array(8);
  for(let pass=0;pass<256;pass++){
    let worst=0;
    for(let i=0;i<8;i++){
      const l=(i+7)%8,r=(i+1)%8;
      const pressure=bias+a*d[i]-b*(d[l]+d[r]);
      const [lo,hi]=bands[i];
      const error=Math.max(lo,Math.min(hi,pressure))-pressure;
      if(!error)continue;
      worst=Math.max(worst,Math.abs(error));
      // Nearest correction along the row normal, excluding fixed phase 0.
      const norm=(i?a*a:0)+(l?b*b:0)+(r?b*b:0);
      if(i)d[i]+=a*error/norm;
      if(l)d[l]-=b*error/norm;
      if(r)d[r]-=b*error/norm;
    }
    if(worst<.0001)break;
  }
  return d;
}

function stairLegs(stairs,body,meshes,layouts){
  const sample=new Vector3();
  const legs=['l','r'].map((side,i)=>{
    const joints=['thigh','calf','foot'].map(name=>body.getObjectByName(name+'_'+side));
    const shoe=layouts[i].points.map(point=>({mesh:meshes[point.meshIndex],point,world:new Vector3(),tread:undefined,clearance:0,pin:undefined}));
    const edges=layouts[i].links;
    const sampleShoe=shoeSampler(shoe,meshes,layouts[i]);
    return {joints,sampleShoe,toe:body.getObjectByName('ball_'+side),offset:new Vector3(),lastToe:new Vector3(),release:new Vector3(),weight:0,
      save:joints.map(()=>new Quaternion()),shoe,edges};
  });
  let pivot;
  function correction({shoe,edges},contact,offset){
    let lift=-Infinity;
    for(const vertex of shoe){
      const {world}=vertex;
      if(offset)world.add(offset);
      vertex.clearance=world.y-stairs.height(world,contact,vertex);
      lift=Math.max(lift,-vertex.clearance);
    }
    if(!offset)for(let i=0;i<edges.length;i+=2){
      const a=shoe[edges[i]],b=shoe[edges[i+1]];
      if(a.tread===b.tread)continue;
      lift=Math.max(lift,a.tread<b.tread?stairs.edgeLift(a,b):stairs.edgeLift(b,a));
    }
    return lift+.003;
  }
  // Among points staying near the tread, centre the two extreme
  // displacements on each horizontal axis. Limit roll compensation
  // relative to the primary joint anchor.
  function patch(leg,limit,reach=.12){
    let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
    for(const v of leg.shoe){
      if(!v.pin)continue;
      const x=v.pin.x-v.world.x,z=v.pin.z-v.world.z;
      x0=Math.min(x0,x);x1=Math.max(x1,x);
      z0=Math.min(z0,z);z1=Math.max(z1,z);
    }
    if(x0===Infinity)return;
    const target=sample.set((x0+x1)/2,0,(z0+z1)/2);
    target.sub(leg.offset).clampLength(0,limit);
    leg.offset.add(target).clampLength(0,reach);
    leg.release.copy(leg.offset);
  }
  function remember(shoe,pin,checked){
    let gap=Infinity;
    for(const v of shoe){
      if(!checked)v.clearance=v.world.y-stairs.height(v.world,true,v);
      const clearance=v.clearance;
      gap=Math.min(gap,clearance);
      if(pin){
        if(clearance<.012)v.pin??=v.world.clone();
        else v.pin=undefined;
      }
    }
    return Math.max(0,gap-.003);
  }
  let active=false,previous,lastDrop=0,heading,braking,moving=false;
  function transfer(yaw,speed,dt){
    const turn=heading===undefined ? 0 : Math.atan2(Math.sin(yaw-heading),Math.cos(yaw-heading));
    const changed=Math.abs(turn)>1e-5;
    heading=heading===undefined ? yaw : heading+turn;
    if(moving && speed<=.2){
      // Move the higher foot first. The opposite toe remains the pivot
      // until the first foot has settled into the idle stance.
      const first=legs[0].gap>legs[1].gap?0:1;
      braking=0;
      for(const [i,leg] of legs.entries()){
        leg.start=leg.last.clone();
        leg.brakeShift??=new Vector3();
        leg.brakeShift.set(0,0,0);
        leg.delay=i===first?0:.24;
        leg.initialGap=leg.gap;
        // A running stop can begin in flight. Bring the landing foot
        // under its hip before locking it to a tread.
        leg.landing=leg.delay && leg.gap>.035 ? position(leg.joints[0]) : undefined;
      }
    }
    const restarting=!moving && speed>.2 && legs[0].last;
    moving=speed>.2;
    if(moving)braking=undefined;
    else if(braking!==undefined){
      braking+=dt;
      if(braking>=.48)braking=undefined;
    }
    for(const leg of legs){
      leg.lift=moving ? .055*(1-leg.low) : 0;
      if(!moving){
        leg.pivot=leg.swing=undefined;
        if(braking===undefined)continue;
        const t=Math.max(0,Math.min(1,(braking-leg.delay)/.24));
        const blend=t*t*(3-2*t);
        leg.offset.copy(leg.start);
        if(leg.landing){
          const u=Math.min(1,braking/.12);
          leg.offset.lerp(leg.landing,.65*u*u*(3-2*u));
        }
        leg.offset.sub(leg.lastToe).setY(0).multiplyScalar(1-blend);
        // The idle blend rolls the supporting shoe around its toe.
        // Follow the same sole points until takeoff, then release
        // their accumulated correction over the second step.
        if(leg.delay && !leg.landing && t===0){
          leg.anchor=leg.start;
          const before=leg.offset.clone();
          patch(leg,.035,Infinity);
          const change=leg.offset.sub(before).sub(leg.brakeShift);
          leg.brakeShift.add(change.clampLength(0,dt*.35));
          leg.offset.copy(before).add(leg.brakeShift);
        }else leg.offset.addScaledVector(leg.brakeShift,1-blend);
        leg.lift=Math.max(0,1-braking/.12)*leg.initialGap+.085*Math.sin(Math.PI*t);
        continue;
      }
      // Pivot on the displayed foot. Lift before a large yaw change
      // can drag the heel around the fixed ball of the foot.
      if((changed || restarting) && leg.last && leg.gap<.025 && !leg.pivot && leg.swing===undefined){
        leg.pivot=leg.last.clone();
        leg.pivotYaw=heading;
      }
      if(leg.pivot){
        const offset=leg.pivot.clone().sub(leg.lastToe).setY(0);
        if(!leg.contact || offset.length()>.23 || Math.abs(heading-leg.pivotYaw)>.55){
          leg.swing=0;
          leg.pivot=undefined;
          leg.takeoff=offset.clampLength(0,.32);
          leg.anchor=undefined;
        }else{
          leg.offset.copy(offset);
          leg.anchor=leg.pivot;
          patch(leg,.18,.32);
        }
      }
      if(leg.swing!==undefined){
        const t=Math.min(1,leg.swing+dt/.12);
        leg.offset.copy(leg.takeoff).multiplyScalar(1-t*t*(3-2*t));
        leg.lift=Math.max(leg.lift,.09*Math.sin(Math.PI*t));
        leg.weight=0;
        leg.swing=t<1?t:undefined;
        leg.anchor=undefined;
        // A forced step can begin and end inside one low clip band.
        // Never inherit a planted patch from before that flight.
        for(const v of leg.shoe)v.pin=undefined;
        if(t===1 && leg.contact)leg.anchor=leg.lastToe.clone();
      }
    }
  }
  const base=new Vector3(),shift=new Vector3(),side=new Vector3(),roll=new Vector3();
  const pelvis=body.getObjectByName('pelvis');
  const spine=['spine_01','spine_02','spine_03'].map(name=>({
    joint:body.getObjectByName(name),save:new Quaternion()
  }));
  function balance(root,speed,dt,yaw,stanceShift){
    for(const {joint,save} of spine)save.copy(joint.quaternion);
    side.set(Math.cos(yaw),0,-Math.sin(yaw));
    let target=0,limit=.022;
    if(stairs.stopBalance && braking!==undefined){
      // Lead the change of support by one response time. Ease back
      // to the idle pose as the second shoe reaches the ground.
      const ramp=start=>{
        const t=Math.max(0,Math.min(1,(braking-start)/.12));
        return t*t*(3-2*t);
      };
      const handoff=ramp(.135),release=1-ramp(.36);
      const hip=position(pelvis);
      limit=.045;
      for(const leg of legs){
        const across=sample.copy(leg.lastToe).add(leg.offset).sub(hip).dot(side);
        const weight=leg.delay ? 1-handoff : handoff;
        target+=weight*release*Math.max(-limit,Math.min(limit,.55*across));
      }
    }else if(speed>.2 && speed<=2.5){
      const hip=position(pelvis);
      for(const leg of legs){
        if(!leg.contact || leg.lift>.01)continue;
        const across=sample.copy(leg.lastToe).add(leg.offset).sub(hip).dot(side);
        target+=Math.max(-.022,Math.min(.022,.32*across));
      }
    }
    const gain=1-Math.exp(-dt/.065);
    if(stanceShift!==undefined)shift.copy(side).multiplyScalar(stanceShift);
    else shift.lerp(side.multiplyScalar(Math.max(-limit,Math.min(limit,target))),gain);
    if(shift.lengthSq()<1e-12){shift.set(0,0,0);return;}
    body.position.add(sample.copy(shift).applyQuaternion(rotation(root).invert()));
    // Roll about the same world axis at all three spine joints.
    roll.set(shift.z,0,-shift.x).normalize();
    for(const {joint} of spine){
      const axis=sample.copy(roll).applyQuaternion(rotation(joint.parent).invert());
      joint.quaternion.premultiply(new Quaternion().setFromAxisAngle(axis,shift.length()*.5));
    }
  }
  function reset(){
    if(!previous)return;
    previous=undefined;
    shift.set(0,0,0);
    lastDrop=0;
    heading=braking=pivot=undefined;
    moving=false;
    for(const leg of legs)leg.pivot=leg.swing=leg.last=undefined;
    for(const {shoe} of legs)for(const v of shoe)v.pin=undefined;
    for(const leg of legs){
      leg.weight=0;
      leg.anchor=undefined;
      leg.offset.set(0,0,0);
    }
  }
  return {
    reset,
    prime(){
      // Sample only the current matrices. Never persist an approach
      // tread, anchor, joint rotation or source pose into the first fit.
      for(const leg of legs){
        leg.sampleShoe();
        correction(leg,true);
        for(const v of leg.shoe)v.tread=undefined;
      }
    },
    get active(){return active;},
    get shoeGaps(){return active?legs.map(leg=>leg.shoe.reduce((gap,v)=>Math.min(gap,v.clearance),Infinity)):undefined;},
    shadows(place){
      if(active)for(const leg of legs)stairs.shadow(leg.shoe,place);
    },
    restore(){
      if(active){
        body.position.copy(base);
        for(const {joint,save} of spine)joint.quaternion.copy(save);
      }
      if(active)for(const {joints,save} of legs)joints.forEach((j,i)=>j.quaternion.copy(save[i]));
      active=false;
    },
    apply(root,speed,dt,yaw=root.rotation.y){
      if(!stairs.near(root.position))return reset();
      if(previous && (previous.distanceTo(root.position)>.35 || dt>.12))reset();
      previous??=new Vector3();
      previous.copy(root.position);
      root.updateMatrixWorld(true);
      active=true;
      base.copy(body.position);
      let drop=0;
      for(const leg of legs){
        const {joints,save,shoe}=leg;
        joints.forEach((j,i)=>save[i].copy(j.quaternion));
        leg.sampleShoe();
        leg.sourceY=leg.lastToe.y;
        leg.low=plant(leg,root,speed);
        leg.contact=leg.low===1;
        if(leg.anchor){
          if(!leg.repeat)patch(leg,speed>2.5 ? .010 : .022);
        }else if(speed>.2)for(const v of shoe)v.pin=undefined;
      }
      transfer(yaw,speed,dt);
      let stance;
      if(stairs.pivot && !moving){
        pivot??=turningFeet(legs,pelvis,stairs.profile);
        stance=pivot(root,yaw);
      }
      balance(root,speed,dt,yaw,stance?.shift);
      if(stance){
        const {joint}=spine[0],parent=rotation(joint.parent);
        joint.quaternion.premultiply(parent.clone().invert().multiply(stance.lean).multiply(parent));
      }
      for(const leg of legs){
        if(!moving && !leg.anchor)for(const v of leg.shoe)v.pin=undefined;
        const {joints,low}=leg;
        const floor=correction(leg,leg.contact,leg.offset);
        const lift=floor+leg.lift;
        leg.delta=Math.min(.29,lift<0?Math.max(-.14,lift)*low:lift);
        if(moving && leg.last && dt>0 && leg.lift>.01){
          // Limit the optional swing arc in world space. A draw can
          // consume an entire 60 Hz simulation tick even at 120 Hz.
          // Keep clearance and allow a faster authored landing.
          const priorOffset=leg.last.y-leg.lastToe.y;
          const budget=Math.max(dt,1/60)*(speed>2.5 ? 7 : 3.5);
          leg.delta=Math.max(floor,Math.min(priorOffset+budget,leg.delta));
          const descent=Math.max(budget,leg.sourceY-leg.lastToe.y);
          leg.delta=Math.max(leg.delta,priorOffset-descent);
        }
        if(leg.delta<0 || leg.offset.lengthSq()>0 || shift.lengthSq()>0){
          const [h,k,e]=joints.map(position);
          const length=h.distanceTo(k)+k.distanceTo(e);
          e.add(leg.offset).sub(shift);
          const reach=Math.sqrt(Math.max(0,length*length-(h.x-e.x)**2-(h.z-e.z)**2));
          const required=h.y-e.y-leg.delta-reach;
          if(leg.lift>1e-5 && required>lastDrop+dt*.75)leg.delta+=required-lastDrop-dt*.75;
          drop=Math.max(drop,h.y-e.y-leg.delta-reach);
        }
      }
      // Leave room for the supporting knee before the second shoe lands.
      const reserve=speed>2.5 || braking!==undefined ? .012 : stance ? .005 : 0;
      drop=Math.max(drop,lastDrop-dt,Math.min(reserve,lastDrop+dt*.45));
      lastDrop=drop;
      if(drop>0 || shift.lengthSq()>0){
        body.position.y-=drop;
        body.updateMatrixWorld(true);
      }
      for(const leg of legs){
        const {joints,delta,shoe,offset,contact}=leg;
        solve(joints,delta+drop,offset.x-shift.x,offset.z-shift.z);
        // Calf weights can carry the heel over the edge of a higher
        // tread as the knee bends. Check the actual skinned result.
        let checked=false;
        for(let pass=0;;pass++){
          joints[0].updateMatrixWorld(true);
          leg.sampleShoe();
          if(!contact || pass===2)break;
          const extra=correction(leg,true);
          if(extra<.001){checked=true;break;}
          solve(joints,extra);
        }
        leg.last=position(leg.toe);
        leg.gap=remember(shoe,leg.anchor && !leg.repeat,checked);
      }
    }
  };
}
