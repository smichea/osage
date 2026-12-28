// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

import * as T from 'three';
import {walkCamera} from './walker.js';

// Hold the selected side for the whole episode. Use the existing swept arm
// and its last displayed eye, including after a missed packet.
export function recoveryCamera(walker) {
  let armed=false,subject,rig,heading,detail;
  const links=new Float32Array(15*8),axis=new T.Vector3(),rotation=new T.Quaternion();
  function occluders(){
    if(!detail)return;
    for(let i=0;i<15;i++){
      const part=detail[i],[half,radius]=capsuleSize[i>=9?i-6:i];
      axis.set(0,half,0).applyQuaternion(rotation.fromArray(part,3).normalize());
      for(let j=0;j<3;j++){
        const d=axis.getComponent(j);
        links[8*i+j]=part[j]-d;
        links[8*i+4+j]=part[j]+d;
      }
      links[8*i+3]=radius;
    }
    return links;
  }
  const focus=new T.Vector3();
  function cancel() {
    armed=false;
    subject=rig=heading=detail=undefined;
  }
  function draw(camera,actors,feet,yaw,now) {
    detail=undefined;
    if(!armed) return false;
    let selected,distance=Infinity;
    for(const [id,slot] of actors) {
      if(subject!==undefined && id!==subject) continue;
      const pose=slot.row.physical;
      if(!pose || pose.mode<3 || pose.mode>5 || !slot.instance?.root.visible) continue;
      const [x,y,z]=pose.parts[0];
      const d=Math.hypot(x-feet.x,y+.28-feet.y,z-feet.z);
      if(d<=12 && (d<distance || (d===distance && id<selected))) {
        selected=id;
        const parts=(pose.held??pose).parts;
        detail=parts.length===15?parts:undefined;
        distance=d;
        focus.set(x,y+.28,z);
      }
    }
    if(selected===undefined) {
      if(subject!==undefined) cancel();
      return false;
    }
    subject=selected;
    const point={x:focus.x,y:focus.y-1.65,z:focus.z};
    let eye;
    if(rig) eye=rig.sample(point,heading,-.26,true,now);
    else {
      let best=-1;
      for(const turn of [0,1,-1,2]) {
        const candidate=walkCamera(walker),angle=yaw+turn*Math.PI/2;
        const position=candidate.sample(point,angle,-.26,true,now);
        const reach=focus.distanceTo(position);
        if(reach>best) {
          rig=candidate;
          eye=position;
          heading=angle;
          best=reach;
        }
        if(best>=1.5) break;
      }
    }
    camera.position.copy(eye);
    camera.lookAt(focus);
    return true;
  }
  return {draw,cancel,occluders,toggle(){if(armed) cancel();else armed=true;},
    get armed(){return armed;},get watching(){return subject!==undefined;}};
}

// Half segment length and radius in metres. The final six rows
// describe both sides of the symmetric city profile.
export const capsuleSize=[
  [0,.13],[.074644,.15],[.035532,.10],[.064564,.061],[.069566,.052],
  [.021050,.041],[.128500,.086],[.166478,.063],[.065192,.048]
];
function bottom([,cy,,x,y,z,w],i){
  const [half,radius]=capsuleSize[i>=9?i-6:i];
  const up=1-2*(x*x+z*z)/(x*x+y*y+z*z+w*w);
  return cy-radius-half*Math.abs(up);
}
// Project low capsules onto the walk grid height carried by the actor.
// The absolute ground reference prevents a floating shadow on airborne poses.
export function recoveryShadows(pose,ground,place){
  const {parts}=pose.held??pose;
  if(parts.length!==15)return;
  for(let i=0;i<parts.length;i++){
    const part=parts[i],gap=bottom(part,i)-ground;
    if(gap>=.24 || gap<-.12)continue;
    const [x,,z,qx,qy,qz,qw]=part;
    const [half,radius]=capsuleSize[i>=9?i-6:i];
    const dx=qx*qy-qz*qw,dz=qy*qz+qx*qw;
    const extent=2*half*Math.hypot(dx,dz)/(qx*qx+qy*qy+qz*qz+qw*qw);
    const fade=1-T.MathUtils.smoothstep(gap,.015,.24);
    const width=radius*1.65+.045;
    place(x,ground+.006,z,Math.atan2(dx,dz),width*fade,(width+extent)*fade);
  }
}
function roadHeight(parts){
  let y=Infinity;
  for(let i=0;i<parts.length;i++)y=Math.min(y,bottom(parts[i],i));
  return y;
}

// Body landmarks from human_profile::human, in paris.impact.v1 wire order.
// check-recovery-view compares them with the regional export before replay.
export const landmarks=[
  ["pelvis",[0.0,0.956,-0.025],[0.07689633,0.0,0.0,0.99703908]],
  ["spine_01",[0.0,1.296,-0.024],[-0.03786478,0.0,0.0,0.99928284]],
  ["Head",[0.0,1.655,-0.029],[0.04431343,0.0,0.0,0.99901772]],
  ["upperarm_l",[0.3375,1.455,-0.069],[-0.02252583,0.0,-0.70674789,0.70710677]],
  ["lowerarm_l",[0.5845,1.455,-0.069],[0.02326664,0.0,-0.70672387,0.70710677]],
  ["hand_l",[0.768,1.455,-0.0625],[0.02848921,0.0,-0.7065326,0.70710677]],
  ["thigh_l",[0.114,0.7565,-0.036],[-0.0,0.0,-1.0,-4e-08]],
  ["calf_l",[0.114,0.314,-0.062],[-0.99838889,0.0,-0.0,0.05674183]],
  ["foot_l",[0.114,0.0665,0.0235],[0.76559561,0.0,-0.0,0.64332211]],
  ["upperarm_r",[-0.3375,1.455,-0.069],[-0.02252583,0.0,0.70674789,0.70710677]],
  ["lowerarm_r",[-0.5845,1.455,-0.069],[0.02326664,-0.0,0.70672387,0.70710677]],
  ["hand_r",[-0.768,1.455,-0.0625],[0.02848921,-0.0,0.7065326,0.70710677]],
  ["thigh_r",[-0.114,0.7565,-0.036],[-0.0,0.0,-1.0,-4e-08]],
  ["calf_r",[-0.114,0.314,-0.062],[-0.99838889,0.0,-0.0,0.05674183]],
  ["foot_r",[-0.114,0.0665,0.0235],[0.76559561,0.0,-0.0,0.64332211]],
];

// Capture the untouched model, not the current animated clone. Each instance
// restores its own mixer output before evaluating the next animation frame.
export function physicalSkeleton(template,body) {
  const bind=template.getObjectByName('Armature'),armature=body.getObjectByName('Armature');
  if(!bind || !armature) return;
  bind.updateWorldMatrix(true,true);
  const nodes=[],mapped=[];
  // The shorter Quaternius arms leave a gap between the curled fingers
  // and a planted hand capsule. Preserve the gait on the full reach rig.
  const left=bind.getObjectByName('hand_l'),right=bind.getObjectByName('hand_r');
  if(!left || !right)return;
  const a=left.getWorldPosition(new T.Vector3()),b=right.getWorldPosition(new T.Vector3());
  const reach=a.distanceTo(b)*.5;
  const short=T.MathUtils.smoothstep(.706-reach,0,.064);
  const opening=.757*short;
  function visit(base,inHand=false) {
    if(base.isMesh) return;
    const node=body.getObjectByName(base.name);
    if(!node) return;
    nodes.push({base,node,inHand,p:new T.Vector3(),q:new T.Quaternion(),s:new T.Vector3()});
    const index=landmarks.findIndex(([name])=>name===base.name);
    if(index>=0) {
      const [,center,rotation]=landmarks[index];
      mapped.push({node,index,offset:base.getWorldPosition(new T.Vector3()).sub(new T.Vector3(...center)),
        rest:base.getWorldQuaternion(new T.Quaternion()),inverse:new T.Quaternion(...rotation).normalize().invert()});
    }
    // The replicated rig ends at the palms. Keep the local finger curl
    // from the active gait instead of opening the hand on every packet.
    const fingers=inHand || base.name==='hand_l' || base.name==='hand_r';
    for(const child of base.children) visit(child,fingers);
  }
  visit(bind);
  if(mapped.length!==landmarks.length) return;
  const position=new T.Vector3(),delta=new T.Quaternion(),parent=new T.Quaternion();
  // Recognise the plant from both hand caps. On the back, the fallback
  // reaches forward above the pelvis even at the same hand spacing.
  function cap(out,part){
    delta.fromArray(part,3).normalize();
    out.set(0,.02105,0).applyQuaternion(delta);
    out.x+=part[0];out.y+=part[1];out.z+=part[2];
  }
  function plant(parts,tick,back){
    if(back){
      if(tick<=32 || tick>=64)return 0;
      cap(a,parts[5]);
      cap(b,parts[11]);
      const error=Math.max(Math.abs(a.y-b.y),Math.abs(a.distanceTo(b)-.56),Math.max(a.y,b.y)-parts[0][1]+.08);
      return (1-T.MathUtils.smoothstep(error,.01,.22))*
        T.MathUtils.smoothstep(tick,32,41)*(1-T.MathUtils.smoothstep(tick,54,64));
    }
    if(!(tick>7 && tick<32))return 0;
    cap(a,parts[5]);
    cap(b,parts[11]);
    const error=Math.max(Math.abs(a.y-b.y),Math.abs(a.distanceTo(b)-.70));
    return (1-T.MathUtils.smoothstep(error,.01,.25))*
      T.MathUtils.smoothstep(tick,7,15)*(1-T.MathUtils.smoothstep(tick,24,32));
  }
  // Use the template lengths. The clone may already carry the walk
  // animation or the previous packet's nonuniform arm offsets.
  const arms=['l','r'].map((side,i)=>{
    const chain=['upperarm','lowerarm','hand'].map(name=>body.getObjectByName(name+'_'+side));
    const [upper,lower,hand]=chain;
    const thumb=body.getObjectByName('thumb_01_'+side);
    const rest=bind.getObjectByName(hand.name).getWorldQuaternion(new T.Quaternion());
    const fingers=nodes.filter(({node,inHand})=>inHand && node.name.endsWith('_'+side));
    const points=new Map();
    for(const {node} of fingers){
      if(node.name.startsWith('thumb'))continue;
      points.set(node,{node,parent:points.get(node.parent),
        radius:node.name.includes('leaf') ? .0105 : .013-.004*short,
        p:new T.Vector3(),q:new T.Quaternion()});
    }
    const base=chain.map(node=>bind.getObjectByName(node.name).getWorldPosition(new T.Vector3()));
    return {upper,lower,hand,thumb,rest,fingers,points,sign:i?-1:1,
      u:base[0].distanceTo(base[1]),v:base[1].distanceTo(base[2])};
  });
  const pos=node=>node.getWorldPosition(new T.Vector3());
  const rot=node=>node.getWorldQuaternion(new T.Quaternion());
  // Outside the palm plant the curled thumb can be lower than the
  // hand capsule. Move the wrist while retaining its current rotation.
  function clearFingers(arm,floor,weight){
    const {upper,lower,hand,fingers}=arm;
    const wrist=pos(hand);
    if(wrist.y-floor>.25)return;
    hand.updateWorldMatrix(true,true);
    let lift=0;
    for(const {node} of fingers){
      const radius=node.name.includes('leaf') ? .011 : .014;
      lift=Math.max(lift,floor+radius-node.matrixWorld.elements[13]);
    }
    if(lift<=0)return;
    const s=pos(upper),e=pos(lower),target=wrist.clone();
    target.y+=weight*lift;
    reachChain([upper,lower,hand],[s,e,wrist],target,rot(hand),s.distanceTo(e),e.distanceTo(wrist));
  }
  // The elbow can swivel around the shoulder-wrist axis without
  // changing either segment length. Prefer the anatomical side near
  // the bottom of the circle, where the nearest solution can flip.
  function clearElbow({upper,lower,hand,sign},floor,weight){
    const e=pos(lower),deficit=floor+.092-.032*short-e.y;
    if(deficit<=0)return;
    const s=pos(upper),w=pos(hand),axis=w.clone().sub(s).normalize();
    const radial=e.clone().sub(s);
    radial.addScaledVector(axis,-radial.dot(axis));
    const radius=radial.length();
    const up=new T.Vector3(0,1,0).addScaledVector(axis,-axis.y);
    const amplitude=radius*up.length();
    if(amplitude<1e-6 || axis.lengthSq()===0)return;
    const arc=y=>Math.acos(T.MathUtils.clamp(y/amplitude,-1,1));
    const from=arc(radial.y),to=arc(radial.y+deficit);
    const nearest=radial.clone().cross(up).dot(axis)<0 ? -1 : 1;
    const alternate=2*Math.PI-from-to;
    const bias=nearest===sign ? 0 : (1-T.MathUtils.smoothstep(alternate,2.1,2.65))*
      T.MathUtils.smoothstep(deficit,0,.018);
    const angle=T.MathUtils.lerp(nearest*(from-to),sign*alternate,bias);
    const middle=e.clone().sub(radial).add(radial.applyAxisAngle(axis,angle*weight));
    orientChain([upper,lower,hand],[s,e,w],middle,w,rot(hand));
  }
  // An alternating push can have one palm down and the other arm
  // still overhead. Cache the first low sample in world coordinates.
  let holds=[],lastTick,epoch;
  function alternating(parts,tick,stamp,floor){
    const start=typeof stamp==='bigint' ? stamp-BigInt(tick) : undefined;
    if(epoch!==start || tick<lastTick || tick-lastTick>4){
      holds=[];
      lastTick=undefined;
    }
    if(tick!==lastTick){
      epoch=start;
      lastTick=tick;
      // Decide both sides from the previous observation. A redraw or
      // one held packet must not advance the transfer a second time.
      const points=[5,11].map(i=>new T.Vector3().fromArray(parts[i]));
      const prior=points.map((point,i)=>{
        const h=holds[i];
        return h && point.distanceTo(h.anchor)<=.45 ? h : undefined;
      });
      holds=points.map((point,i)=>{
        const h=prior[i];
        if(h){
          const drift=Math.hypot(point.x-h.anchor.x,point.z-h.anchor.z);
          if(point.y-h.anchor.y>.04 || drift>.06)h.release??=tick;
          return h.release!==undefined && tick-h.release>=6 ? undefined : h;
        }
        const low=point.y-floor;
        const leading=low<.125 && points[1-i].y-point.y>.08;
        if(!leading && !(low<.15 && prior[1-i]))return;
        const arm=arms[i];
        const across=point.clone().sub(pos(arm.upper)).setY(0).multiplyScalar(arm.sign);
        if(across.lengthSq()<1e-6)return;
        across.normalize();
        // Leave reach for the rising shoulder on the shorter profile.
        const tip=point.clone().setY(floor+.041).addScaledVector(across,-arm.sign*(.060+.055*short));
        return {anchor:point,tip,across,start:tick};
      });
    }
    for(const [i,h] of holds.entries()){
      if(!h)continue;
      const on=T.MathUtils.smoothstep(tick-h.start,0,6);
      const off=h.release===undefined ? 0 : T.MathUtils.smoothstep(tick-h.release,0,6);
      if(on===0)continue;
      const target=h.tip.clone();
      // Lift the curled fingertips through the change of orientation.
      target.y+=.018*4*on*(1-on)+.032*4*off*(1-off);
      place(arms[i],target,h.across,on*(1-off),false);
    }
  }
  function place(arm,tip,across,weight,back,tick){
    const {upper,lower,hand,thumb,rest,fingers,points,sign,u,v}=arm;
    if(!thumb)return;
    // Lower the visible shoulder with the plant on shorter arms. Keep
    // both bind lengths and the same ground target through packet holds.
    if(back && short>0){
      const shoulder=pos(upper);
      shoulder.y-=.012*short*weight;
      upper.position.copy(upper.parent.worldToLocal(shoulder));
      // Roll the shorter shoulder towards the hand at the end of
      // the push. Rotate about the clavicle before solving the elbow.
      const clavicle=upper.parent;
      if(tick>51 && clavicle.name.startsWith('clavicle_')){
        const axis=pos(upper).sub(pos(clavicle)).cross(new T.Vector3(0,-1,0));
        if(axis.lengthSq()>1e-10){
          const angle=T.MathUtils.degToRad(22)*short*weight*T.MathUtils.smoothstep(tick,51,55);
          const turn=new T.Quaternion().setFromAxisAngle(axis.normalize(),angle);
          clavicle.quaternion.copy(rot(clavicle.parent).invert().multiply(turn).multiply(rot(clavicle)));
        }
      }
    }
    const s=pos(upper),e=pos(lower),w=pos(hand);
    // Place the wrist 5 cm inboard of the cap and point the open
    // fingers forward. The palm pad and thumb differ on the two meshes.
    const goal=tip.clone().addScaledVector(across,-sign*.05);
    goal.y-=.013*short;
    const target=w.clone().lerp(goal,weight);
    const turn=Math.atan2(-across.z,across.x)-sign*Math.PI/2;
    // Once the wrist exceeds the two-link reach, roll onto the fingers.
    // The shorter model needs more rotation per metre of lost reach.
    const roll=back ? Math.min(.86+.44*short,Math.max(0,s.distanceTo(goal)-u-v)*(17+short)) : 0;
    const flat=new T.Quaternion().setFromEuler(new T.Euler(-.4+.10*short+roll,turn,-sign*(.04-.02*short),'YZX'));
    const wristQ=rot(hand).slerp(flat.clone().multiply(rest),weight);
    for(const {node,base} of fingers)node.quaternion.slerp(base.quaternion,weight);
    const twist=new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),-(.55+.10*short)*weight);
    thumb.quaternion.premultiply(rest.clone().invert().multiply(twist).multiply(rest));
    const up=new T.Vector3(0,1,0).applyQuaternion(wristQ.clone().invert());
    let clearance=0;
    // Bound the finger joints in wrist space while the hand rolls
    // onto and off the plane. No per-vertex skinning at draw time.
    for(const {node,parent,p,q,radius} of points.values()){
      p.copy(node.position);
      q.copy(node.quaternion);
      if(parent){
        p.applyQuaternion(parent.q).add(parent.p);
        q.premultiply(parent.q);
      }
      clearance=Math.max(clearance,radius-p.dot(up));
    }
    target.y+=Math.max(0,tip.y-.041+clearance-target.y)*T.MathUtils.smoothstep(weight,0,.1);
    const l1=T.MathUtils.lerp(s.distanceTo(e),u,weight);
    const l2=T.MathUtils.lerp(e.distanceTo(w),v,weight);
    reachChain([upper,lower,hand],[s,e,w],target,wristQ,l1,l2);
  }
  // Solve the two links in the plane of the received elbow or knee.
  function reachChain([upper,lower,tip],[s,e,w],target,endQ,l1,l2){
    const axis=target.clone().sub(s).normalize();
    const d=T.MathUtils.clamp(s.distanceTo(target),Math.abs(l1-l2)+.001,l1+l2-.001);
    const pole=e.clone().sub(s);
    pole.addScaledVector(axis,-pole.dot(axis));
    if(pole.lengthSq()<1e-10 || !axis.lengthSq())return;
    pole.normalize();
    const h=(l1*l1-l2*l2+d*d)/(2*d);
    const middle=s.clone().addScaledVector(axis,h).addScaledVector(pole,Math.sqrt(Math.max(0,l1*l1-h*h)));
    const end=s.clone().addScaledVector(axis,d);
    orientChain([upper,lower,tip],[s,e,w],middle,end,endQ);
  }
  function orientChain([upper,lower,tip],[s,e,w],middle,end,endQ){
    const aim=(node,from,to)=>new T.Quaternion().setFromUnitVectors(from.normalize(),to.normalize()).multiply(rot(node));
    const rootQ=aim(upper,e.clone().sub(s),middle.clone().sub(s));
    const middleQ=aim(lower,w.clone().sub(e),end.clone().sub(middle));
    const orient=(node,q)=>node.quaternion.copy(rot(node.parent).invert()).multiply(q);
    orient(upper,rootQ);
    lower.position.copy(upper.worldToLocal(middle));
    orient(lower,middleQ);
    tip.position.copy(lower.worldToLocal(end));
    orient(tip,endQ);
  }
  const legs=['l','r'].map(side=>['thigh','calf','foot'].map(name=>body.getObjectByName(name+'_'+side)));
  // The mapped sole sits about 16 mm below the capsule on both rigs.
  // Taper the lift as the toes point down during the prone transfer.
  // The capsule runs 223 mm forward and 39 mm down in the bind pose.
  // Its axis is pitched even when the displayed sole is level.
  const length=Math.hypot(.223,.039),slope=.039/length,halfSegment=length/2-.048;
  function groundFoot(leg,part,weight,rolling){
    const joints=leg.map(pos);
    const [hip,knee,ankle]=joints;
    const axis=new T.Vector3(0,1,0).applyQuaternion(new T.Quaternion().fromArray(part,3).normalize());
    let lift=.016-.055*Math.max(0,-axis.y-.78);
    const target=ankle.clone();
    const endQ=rot(leg[2]);
    if(rolling && axis.y>-slope && axis.y<.999){
      // Rotate the rig about the planted centre. Compensate for the
      // change of height of the lower cap as the physical heel rolls.
      const level=axis.clone().setY(0).setLength(.223/length).setY(-slope);
      const turn=new T.Quaternion().setFromUnitVectors(axis,level);
      turn.slerp(new T.Quaternion(),1-weight);
      const center=new T.Vector3().fromArray(part);
      target.sub(center).applyQuaternion(turn).add(center);
      lift+=halfSegment*(slope-Math.abs(axis.y));
      endQ.premultiply(turn);
    }
    target.y+=lift*weight;
    reachChain(leg,joints,target,endQ,hip.distanceTo(knee),knee.distanceTo(ankle));
  }
  // Fit each lower leg as a unit so the ankle does not separate.
  // Meshes sharing a skeleton must see all corrections in one palette.
  const palettes=new Map();
  function contactRegion(name){
    const samples=[],bindings=new Map();
    const group=new Set();
    const root=body.getObjectByName(name);
    if(name==='pelvis')group.add(root);
    else root?.traverse(node=>group.add(node));
    body.traverse(mesh=>{
      if(!mesh.isSkinnedMesh)return;
      const {skeleton,geometry}=mesh;
      const member=skeleton.bones.map(b=>group.has(b));
      if(!member.includes(true))return;
      if(!palettes.has(skeleton)){
        const original=skeleton.boneInverses;
        palettes.set(skeleton,{original,adjusted:original.slice()});
      }
      const {original,adjusted}=palettes.get(skeleton);
      if(!bindings.has(skeleton)){
        const indices=[];
        member.forEach((inside,i)=>{
          if(!inside)return;
          indices.push(i);
          adjusted[i]=original[i].clone();
        });
        bindings.set(skeleton,indices);
      }
      const {skinIndex,skinWeight}=geometry.attributes;
      const points=[],base=new T.Vector4();
      const fixed=mesh.bindMode===T.AttachedBindMode && !geometry.morphAttributes.position?.length;
      for(let j=0;j<skinIndex.count;j++){
        let weight=0;
        for(let k=0;k<4;k++)if(member[skinIndex.getComponent(j,k)])weight+=skinWeight.getComponent(j,k);
        if(weight<=.25)continue;
        const links=[];
        if(fixed){
          base.fromBufferAttribute(geometry.attributes.position,j).setW(1).applyMatrix4(mesh.bindMatrix);
          for(let k=0;k<4;k++){
            const w=skinWeight.getComponent(j,k);
            if(!w)continue;
            const bone=skinIndex.getComponent(j,k);
            const local=base.clone().applyMatrix4(original[bone]).multiplyScalar(w);
            links.push({bone:skeleton.bones[bone],local});
          }
        }
        points.push({j,weight,links});
      }
      if(points.length)samples.push({mesh,points});
    });
    return {samples,bindings};
  }
  let seat,shins;
  function fitContact({samples,bindings},height,weight,lift,drop){
    for(const {mesh,points} of samples){
      for(const {j,weight:influence,links} of points){
        let y=0;
        if(!links.length)y=mesh.getVertexPosition(j,position).applyMatrix4(mesh.matrixWorld).y;
        else for(const {bone,local} of links){
          const m=bone.matrixWorld.elements;
          y+=m[1]*local.x+m[5]*local.y+m[9]*local.z+m[13]*local.w;
        }
        drop=Math.min(drop,(y-height)/influence);
      }
    }
    drop=Math.max(-lift,drop)*weight;
    if(!drop)return;
    for(const [skeleton,indices] of bindings){
      const {original,adjusted}=palettes.get(skeleton);
      for(const index of indices){
        const inv=adjusted[index];
        inv.copy(skeleton.bones[index].matrixWorld).invert();
        position.setFromMatrixColumn(inv,1).multiplyScalar(-drop);
        inv.makeTranslation(position).multiply(original[index]);
      }
      skeleton.boneInverses=adjusted;
    }
  }
  let active=false;
  function restore() {
    if(!active) return;
    for(const [skeleton,{original,adjusted}] of palettes){
      skeleton.boneInverses=original;
      for(let i=0;i<original.length;i++)if(adjusted[i]!==original[i])adjusted[i].copy(original[i]);
    }
    for(const {node,p,q,s} of nodes) {
      node.position.copy(p);
      node.quaternion.copy(q);
      node.scale.copy(s);
    }
    active=false;
  }
  // Use the same chest facing as the server. A free body has no rise
  // phase, so require a floor reference independent of its capsules.
  const chestRest=mapped.find(m=>m.index===1).inverse;
  function restingBack(parts,ground){
    if(!Number.isFinite(ground))return 0;
    const height=Math.max(Math.abs(parts[0][1]-ground-capsuleSize[0][1]),
      Math.abs(parts[1][1]-ground-capsuleSize[1][1]));
    if(height>=.08)return 0;
    delta.fromArray(parts[1],3).normalize().multiply(chestRest);
    const facing=position.set(0,0,1).applyQuaternion(delta).y;
    return T.MathUtils.smoothstep(facing,.5,.9)*(1-T.MathUtils.smoothstep(height,.01,.08));
  }
  function apply(pose,ground) {
    const {parts,mode,phase,tick:stamp}=pose.held??pose;
    // Both rises have 120 ticks. Use the displayed packet's clock even
    // when the next detailed packet has not arrived.
    const tick=Math.round(phase*120);
    const back=mode===3;
    const blend=(back || mode===4) && parts.length===15 ? plant(parts,tick,back) : 0;
    const spread=opening*blend;
    restore();
    active=true;
    for(const {base,node,inHand,p,q,s} of nodes) {
      p.copy(node.position);
      q.copy(node.quaternion);
      s.copy(node.scale);
      if(parts.length>1) {
        node.position.copy(base.position);
        if(!inHand) node.quaternion.copy(base.quaternion);
        else if(spread>0) node.quaternion.slerp(base.quaternion,spread);
        node.scale.copy(base.scale);
      }
    }
    // The actor transform is kept for gait and scope. Cancel it only below
    // the armature, then solve the mapped bones in parent-first order.
    armature.parent.worldToLocal(armature.position);
    armature.quaternion.premultiply(armature.parent.getWorldQuaternion(parent).invert());
    for(const {index,node,offset,rest,inverse} of mapped) {
      const part=parts[index];
      if(!part) continue;
      delta.fromArray(part,3).normalize().multiply(inverse);
      position.copy(offset).applyQuaternion(delta);
      position.x+=part[0];position.y+=part[1];position.z+=part[2];
      node.position.copy(node.parent.worldToLocal(position));
      node.quaternion.copy(node.parent.getWorldQuaternion(parent).invert()).multiply(delta).multiply(rest);
    }
    // Continue through cooldown even when its phase restarts at zero.
    if(parts.length===15 && (mode===5 || ((back || mode===4) && tick>36))){
      const weight=mode===5 ? 1 : T.MathUtils.smoothstep(tick,36,47);
      legs.forEach((leg,i)=>groundFoot(leg,parts[i?14:8],weight,back && tick<120));
    }
    const independent=parts.length===15 && back && tick>=24 && blend<.01;
    if(!independent){
      holds=[];
      lastTick=undefined;
    }
    let clearance=0,floor=ground;
    if(parts.length===15){
      if(back){
        clearance=1;
        floor=roadHeight(parts);
      }else if(mode===2)clearance=restingBack(parts,ground);
    }
    if(clearance && blend<1){
      const weight=clearance*(1-blend);
      for(const [i,arm] of arms.entries()){
        // Preserve the start of lift-off. Pinning curled fingers to the
        // road while the physical hand rises makes them drag sideways.
        const gap=Math.max(0,bottom(parts[i?11:5],5)-floor);
        const lift=gap*(1-T.MathUtils.smoothstep(gap,0,.08))*(1-T.MathUtils.smoothstep(tick,12,24));
        clearFingers(arm,floor+lift,weight);
      }
      if(independent)alternating(parts,tick,stamp,floor);
    }
    // During the prone push let the shorter arm
    // release earlier to avoid pulling its shoulder towards the floor.
    if(blend>0 && !holds.some(Boolean)){
      const across=a.clone().sub(b).setY(0).normalize();
      const weight=back ? blend : blend*(1-T.MathUtils.smoothstep(tick,19,29-4*short));
      if(weight>0)arms.forEach((arm,i)=>place(arm,i?b:a,across,weight,back,tick));
    }
    if(clearance)for(const arm of arms)clearElbow(arm,floor,clearance);
    if(clearance && (!back || tick<66)){
      const gap=Math.max(0,bottom(parts[0],0)-floor);
      const seated=back ? (1-T.MathUtils.smoothstep(gap,.005,.22))*(1-T.MathUtils.smoothstep(tick,48,66)) : 0;
      const resting=back ? 1-T.MathUtils.smoothstep(tick,8,24) : clearance;
      if(!seated && !resting)return;
      // Refresh SkinnedMesh.bindMatrixInverse after moving the actor.
      body.updateWorldMatrix(true,false);
      body.updateMatrixWorld(true);
      if(seated){
        seat??=contactRegion('pelvis');
        fitContact(seat,floor+gap,seated,.01,.05);
      }
      if(resting){
        shins??=['calf_l','calf_r'].map(contactRegion);
        for(const shin of shins)fitContact(shin,floor,resting,.035,0);
      }
    }
  }
  return {apply,restore};
}
