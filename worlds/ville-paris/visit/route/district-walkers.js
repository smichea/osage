// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {recoveryPivot} from './passy-stance.js';
import {physicalSkeleton,recoveryShadows,capsuleSize} from './recovery-view.js';
import {once,passerScope,strideSpeed,presentPlayer,clipPhase,cycle,appearance} from './passer-scope.js';
import {detailTier,primitiveIndices} from './passer-detail.js';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone as cloneSkeleton} from 'three/addons/utils/SkeletonUtils.js';

const palette=[[.12,.16,.28],[.55,.12,.14],[.85,.82,.74],[.18,.32,.22],[.08,.08,.09]];
const turn=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);

// Equivalent to the native stride heading for forward and lateral travel.
// Save the mixer output because unchanged tracks need not write on the next draw.
function stridePose(root,body,bones) {
  const joints=[body,...['spine_01','spine_02','spine_03'].map(name=>bones.get(name))];
  if(joints.some(j=>!j)) return;
  const saved=joints.map(()=>new THREE.Quaternion()),axes=joints.map(()=>new THREE.Vector3());
  const local=new THREE.Vector3(),rotation=new THREE.Quaternion();
  let yaw=0,applied=false;
  return {
    restore(){
      if(applied) for(let i=0;i<4;i++) joints[i].quaternion.copy(saved[i]);
      applied=false;
    },
    steer(motion,dt){
      let target=0;
      if(motion) {
        local.set(motion.x,0,motion.z).applyQuaternion(rotation.copy(root.quaternion).invert());
        // Fade out behind the shoulder. Reversing the authored clock
        // would swap regional foot contacts.
        const weight=1-Math.max(0,Math.min(1,-local.z/local.length()/.15));
        target=weight*Math.atan2(local.x,Math.max(0,local.z));
      }
      const limit=2*Math.PI*dt;
      yaw+=Math.max(-limit,Math.min(limit,target-yaw));
      if(Math.abs(yaw)<1e-6) return;
      for(let i=0;i<4;i++){
        saved[i].copy(joints[i].quaternion);
        rotation.identity();
        for(let p=joints[i].parent;p!==root;p=p.parent) rotation.premultiply(p.quaternion);
        axes[i].set(0,1,0).applyQuaternion(rotation.invert()).normalize();
      }
      for(let i=0;i<4;i++)
        joints[i].quaternion.premultiply(rotation.setFromAxisAngle(axes[i],i===0?yaw:-yaw/3));
      applied=true;
      return yaw;
    }
  };
}

// The shader reads all four lanes before applying weights. Preserve their
// indices so both detail levels can share the original immutable attribute.
const hairCounts=new WeakMap();
export function hairPaletteSize(index){
  return once(hairCounts,index,()=>{
    if(index.itemSize!==4 || !index.count || index.normalized) throw Error('Indices de coiffure incompatibles.');
    let last=0;
    for(let i=0;i<index.count;i++) for(let k=0;k<4;k++){
      const joint=index.getComponent(i,k);
      if(!Number.isInteger(joint) || joint<0) throw Error('Indice de coiffure invalide.');
      last=Math.max(last,joint);
    }
    return last+1;
  });
}

// Only for the private hair clone after every skin has been rebound to
// body joints. Keep complete branches carrying any accessory or mesh.
export function detachHairBones(head){
  const roots=[],used=new Set();
  head.traverse(node=>{
    if(node.isSkinnedMesh)for(const bone of node.skeleton.bones)used.add(bone);
    if(node!==head && node.isBone && !node.parent.isBone)roots.push(node);
  });
  for(const root of roots){
    let unused=true;
    root.traverse(node=>{if(!node.isBone || used.has(node))unused=false;});
    if(unused)root.removeFromParent();
  }
}

function library(content,signal,report,audit,local=false) {
  const catalogs=new Map();
  const catalog=()=>once(catalogs,'v1',()=>content.json('districtWalkers').then(c=>{
    if (c.version!==1 || c.bodies.length!==2 || c.hair.length!==5 || c.light.length!==2) throw Error('Catalogue de piétons incompatible.');
    return c;
  }));
  const urls=new Map(), models=new Map(), variants=new Map(), textures=new Map(), imageTextures=new Map(), owned=new Set();
  const closed=new WeakSet();
  function dispose(resource) {
    resource.dispose();
    const image=resource.isTexture && resource.source?.data;
    if(image?.close && !closed.has(image)) {image.close();closed.add(image);}
  }
  const keep=resource=>{if (signal.aborted) dispose(resource); else owned.add(resource); return resource;};
  signal.addEventListener('abort',()=>{
    for (const r of owned) dispose(r);
    for (const value of urls.values()) value.then(url=>URL.revokeObjectURL(url),()=>{});
    owned.clear();
  },{once:true});
  async function url(c,name) {
    const key=c.objects[name], hash=content.sha256(key);
    if (!key || !hash) throw Error('Fichier de piéton absent : '+name);
    return once(urls,hash,async()=>{
      const bytes=await content.file(key);
      signal.throwIfAborted();
      return URL.createObjectURL(new Blob([bytes],{type:name.endsWith('.png')?'image/png':'application/octet-stream'}));
    });
  }
  function model(c,name) {
    return once(models,name,async()=>{
      const file=c.objects[name];
      let bytes=await content.file(file);
      const issued=new Set();
      if (name.endsWith('.gltf')) {
        const doc=JSON.parse(new TextDecoder().decode(bytes));
        const dir=name.slice(0,name.lastIndexOf('/')+1);
        await Promise.all([...doc.buffers,...doc.images].map(async ref=>{
          if (!/^[A-Za-z0-9_.-]+$/.test(ref.uri)) throw Error('Ressource glTF de piéton invalide.');
          ref.uri=await url(c,dir+ref.uri);
          issued.add(ref.uri);
        }));
        bytes=JSON.stringify(doc);
      }
      const manager=new THREE.LoadingManager();
      manager.setURLModifier(path=>{
        if (!issued.has(path)) throw Error('Ressource de modèle inattendue.');
        return path;
      });
      // Only URLs issued from verified content are valid external dependencies.
      // The animation GLB in this catalogue is self-contained.
      const loader=new GLTFLoader(manager);
      loader.register(parser=>({name:'DistrictTextures',loadTexture(index) {
        const def=parser.json.textures[index], uri=parser.json.images[def.source].uri;
        if (!issued.has(uri)) throw Error('Texture de modèle inattendue.');
        const key=JSON.stringify([uri,parser.json.samplers?.[def.sampler]]);
        return once(imageTextures,key,async()=>{
          const texture=await parser.loadTexture(index);
          if (!texture) throw Error('Décodage de texture impossible.');
          return keep(texture);
        });
      }}));
      const asset=await loader.parseAsync(bytes,'');
      asset.scene.traverse(node=>{
        if (!node.isMesh) return;
        keep(node.geometry);
        if (node.skeleton) keep(node.skeleton);
        for (const material of [].concat(node.material)) {
          keep(material);
          for (const value of Object.values(material)) if (value?.isTexture) keep(value);
        }
      });
      signal.throwIfAborted();
      return asset;
    });
  }
  async function lightMap(c,index) {
    return once(textures,index,async()=>{
      const texture=keep(await new THREE.TextureLoader().loadAsync(await url(c,c.light[index])));
      texture.flipY=false;
      texture.colorSpace=THREE.SRGBColorSpace;
      return texture;
    });
  }
  // Colour the actual skinned body by the dominant joint, using the native outfit zones.
  function clothes(mesh,look,light) {
    const geo=mesh.geometry;
    if (!geo.getAttribute('fabric')) {
      const index=geo.getAttribute('skinIndex'), weights=geo.getAttribute('skinWeight');
      const zone=new Float32Array(index.count);
      for (let i=0;i<index.count;i++) {
        let k=0;
        for(let j=1;j<4;j++) if(weights.getComponent(i,j)>=weights.getComponent(i,k)) k=j;
        const bone=mesh.skeleton.bones[index.getComponent(i,k)].name;
        zone[i]=/Head|neck|hand|index|middle|pinky|ring|thumb/.test(bone)?0:
          /foot|ball/.test(bone)?3:/pelvis|thigh|calf/.test(bone)?2:
          /spine|clavicle|arm/.test(bone)?1:0;
      }
      geo.setAttribute('fabric',new THREE.BufferAttribute(zone,1));
    }
    const key=[mesh.material.uuid,look.tone,look.top].join('/');
    return once(variants,key,()=>{
      const mat=keep(mesh.material.clone());
      if (light) mat.map=light;
      mat.userData.districtTone=light?0:1;
      const colour=rgb=>new THREE.Color().setRGB(...rgb,THREE.SRGBColorSpace);
      mat.onBeforeCompile=shader=>{
        shader.uniforms.shirt={value:colour(palette[look.top])};
        shader.uniforms.pants={value:colour([.15,.16,.2])};
        shader.uniforms.shoes={value:colour([.06,.05,.05])};
        shader.vertexShader='attribute float fabric; varying float vFabric;\n'+shader.vertexShader
          .replace('#include <begin_vertex>','#include <begin_vertex>\n vFabric=fabric;');
        shader.fragmentShader='varying float vFabric; uniform vec3 shirt,pants,shoes;\n'+shader.fragmentShader
          .replace('#include <map_fragment>','#include <map_fragment>\n if(vFabric>.5) diffuseColor.rgb=(vFabric<1.5?shirt:vFabric<2.5?pants:shoes)*(.65+.35*diffuseColor.g);');
      };
      return mat;
    });
  }
  // The original and reduced primitive share all GPU vertex attributes. They
  // have one catalogue lifetime, independent of the actors referencing them.
  const details=new WeakMap(), sidecars=new Map();
  function geometryPair(full) {
    if(!details.has(full)) details.set(full,{full,coarse:null});
    return details.get(full);
  }
  function loadDetail(name,spec,asset) {
    return once(sidecars,name,async()=>{
      const rows=primitiveIndices(await content.file(spec.indices),spec.primitives);
      signal.throwIfAborted();
      const mapped=[];
      asset.scene.traverse(node=>{
        if(!node.isMesh) return;
        const primitive=asset.parser.associations.get(node);
        const row=rows.get(primitive?.meshes+'/'+primitive?.primitives);
        const full=node.geometry;
        if(!row || full.groups.length || row.vertices!==full.attributes.position.count ||
           row.indices.length>(full.index?.count??row.vertices)) throw Error('Maillage de piéton incompatible.');
        mapped.push([full,row.indices]);
      });
      for(const [full,indices] of mapped) {
        const pair=geometryPair(full);
        if(pair.coarse) continue;
        const coarse=keep(new THREE.BufferGeometry());
        // The shirt attribute may be added when the first instance is dressed.
        coarse.attributes=full.attributes;
        coarse.morphAttributes=full.morphAttributes;
        coarse.morphTargetsRelative=full.morphTargetsRelative;
        coarse.boundingBox=full.boundingBox;
        coarse.boundingSphere=full.boundingSphere;
        coarse.setIndex(new THREE.BufferAttribute(indices,1));
        pair.coarse=coarse;
      }
    });
  }
  return async look=>{
    const c=await catalog();
    const [base,style,moves,light]=await Promise.all([model(c,c.bodies[look.body]),model(c,c.hair[look.hair]),
      model(c,c.moves),look.tone===0?lightMap(c,look.body):null]);
    const lod=c.lod;
    const names=[c.bodies[look.body],c.hair[look.hair]];
    const available=lod?.version===1 && Number.isFinite(lod.errorM) && lod.errorM>0 &&
      names.every(name=>content.has(lod.models?.[name]?.indices));
    if(available) {
      for(const [i,asset] of [base,style].entries()) {
        const name=names[i];
        if(!sidecars.has(name)) loadDetail(name,lod.models[name],asset).catch(error=>{
          if(!signal.aborted) report(error.message);
        });
      }
    }
    return ()=>{
      const body=cloneSkeleton(base.scene), head=cloneSkeleton(style.scene);
      const bones=new Map(), skeletons=new Set();
      body.traverse(n=>{
        if(n.isBone) bones.set(n.name,n);
        if(n.isSkinnedMesh) {
          skeletons.add(n.skeleton);
          if(n.name.toLowerCase().startsWith('superhero_')) n.material=clothes(n,look,light);
        }
      });
      head.traverse(n=>{
        if(!n.isSkinnedMesh) return;
        const original=n.skeleton;
        const joints=original.bones.map(b=>bones.get(b.name));
        const count=hairPaletteSize(n.geometry.getAttribute('skinIndex'));
        if(count>joints.length || joints.some(b=>!b)) throw Error('Squelette de coiffure incompatible.');
        joints.length=count;
        n.bind(new THREE.Skeleton(joints,original.boneInverses.slice(0,count)),n.bindMatrix);
        original.dispose();
        skeletons.add(n.skeleton);
        const material=n.material;
        n.material=once(variants,material.uuid+'/hair',()=>{
          const tint=keep(material.clone());
          tint.color.setRGB(.12,.08,.05,THREE.SRGBColorSpace);
          return tint;
        });
      });
      const root=new THREE.Group();
      root.add(body,head);
      const surfaces=[];
      root.traverse(mesh=>{
        if(!mesh.isMesh) return;
        const pair=geometryPair(mesh.geometry);
        surfaces.push({mesh,pair});
        if(audit) mesh.userData.districtGeometry=pair;
      });
      const mixer=new THREE.AnimationMixer(body);
      const clips=new Map(moves.animations.map(clip=>[clip.name,clip]));
      let physical,stride;
      let outgoing,blend=1;
      let direct, currentClip, action, evaluations=0, animationElapsed=0, lastTimeScale, skeletonDue=0;
      let tier='full', ready=false;
      return {root,body,template:base.scene,mixer,skeletons,look,errorM:available?lod.errorM:null,
        restorePhysical(){physical?.restore();stride?.restore();},
        steer(motion,dt){
          if(motion) stride??=stridePose(root,body,bones);
          return stride?.steer(motion,dt)??0;
        },
        applyPhysical(pose){
          physical??=physicalSkeleton(base.scene,body);
          physical?.apply(pose,root.position.y);
        },
        bindPoses(bind){
          direct=bind(body,['Idle_Loop','Walk_Loop','Jog_Fwd_Loop'].map(name=>clips.get(name)));
          if(direct)detachHairBones(head);
        },
        get direct(){return Boolean(direct);},
        get actionTime() {return direct?.time??action?.time;},
        get lod() {return tier;}, get lodReady() {return ready;},
        select(errorPx) {
          if(!available) return;
          ready ||= surfaces.length>0 && surfaces.every(s=>s.pair.coarse);
          if(!ready) return;
          const next=detailTier(tier,errorPx);
          if(next===tier) return;
          for(const {mesh,pair} of surfaces) mesh.geometry=pair[next];
          tier=next;
        },animate(speed,dt,now,skipSkeleton,recordRigWork,player,phase,progress){
        const name=speed>2.5?'Jog_Fwd_Loop':speed>.2?'Walk_Loop':'Idle_Loop';
        const clip=clips.get(name);
        if(!clip) throw Error('Clip absent : '+name);
        const switching=currentClip!==clip;
        const timeScale=name==='Walk_Loop'?speed/.979:name==='Jog_Fwd_Loop'?speed/5.919:1;
        const speedChanged=!switching && timeScale!==lastTimeScale;
        // A clip change closes the old action. Within one clip a single
        // evaluation can integrate both speeds over their own intervals.
        const combined=speedChanged && animationElapsed>0;
        const scale=combined ? (lastTimeScale*animationElapsed+timeScale*dt)/(animationElapsed+dt) : timeScale;
        let switchMs;
        if(switching) {
          const start=recordRigWork && performance.now();
          currentClip=clip;
          let previous=action;
          if(animationElapsed>0) {
            // Advance the clock with no active pose after deferred draws.
            previous?.stop();
            previous=undefined;
            mixer.update(animationElapsed);
            animationElapsed=0;
          }
          // Only the two regional locomotion clips share step progress.
          if(!direct) {
            const pair=progress!==undefined && previous && (local || (name!=='Idle_Loop' && previous.getClip().name!=='Idle_Loop'));
            const weight=outgoing && pair ? 1-blend : 0;
            outgoing?.stop();
            outgoing=pair?previous:undefined;
            blend=pair?weight:1;
            action=mixer.clipAction(clip).reset().setEffectiveWeight(blend).play();
            if(!pair) previous?.stop();
            action.time=look.phase*clip.duration;
          }
          if(recordRigWork) switchMs=performance.now()-start;
        }
        if(outgoing) {
          blend=Math.min(1,blend+dt/.2);
          action.setEffectiveWeight(blend);
          if(blend===1) {
            outgoing.stop();
            outgoing=undefined;
          } else {
            const prior=outgoing.getClip();
            if(prior.name!=='Idle_Loop'){
              outgoing.time=clipPhase(progress,prior.name==='Jog_Fwd_Loop')*prior.duration;
              outgoing.timeScale=0;
            }
            outgoing.setEffectiveWeight(1-blend);
          }
        }
        if(!direct) {
          if(phase!==undefined && name!=='Idle_Loop') {
            action.time=phase*clip.duration;
            action.timeScale=0;
          } else action.timeScale=scale;
        }
        lastTimeScale=timeScale;
        animationElapsed+=dt;
        // A temporal budget (rather than a frame count) keeps the distant
        // cadence stable across display refresh rates. Preserve all elapsed time.
        if(!skipSkeleton || switching || speedChanged || now>=skeletonDue) {
          const start=recordRigWork && performance.now();
          if(direct) {
            direct.advance(name,look.phase,animationElapsed,scale);
            mixer.time+=animationElapsed;
          } else mixer.update(animationElapsed);
          recordRigWork?.(player,skipSkeleton,1,performance.now()-start,switchMs,name,direct?.time??action.time,look.body,Boolean(direct));
          animationElapsed=0;
          evaluations++;
          if(combined && !direct) action.timeScale=timeScale;
          skeletonDue=now+50;
        } else recordRigWork?.(player,skipSkeleton,0,0);
        return name;
      },dispose(){
        mixer.stopAllAction(); mixer.uncacheRoot(body);
        skeletons.forEach(s=>s.dispose());
      },get evaluations(){return evaluations;}};
    };
  };
}


function contactBatch(scene,signal,name,capacity,enabled=true){
  const shadowGeometry=new THREE.BufferGeometry();
  const shadowPositions=[],shadowColours=[],shadowIndices=[];
  // Two soft radial bands keep the footprint diffuse without a texture or per-actor draw.
  shadowPositions.push(0,0,0);shadowColours.push(0,0,0,.16);
  for(let ring=1;ring<=2;ring++) {
    const radius=ring/2, alpha=ring===1?.085:0;
    for(let i=0;i<16;i++) {
      const a=i*Math.PI*2/16;
      shadowPositions.push(Math.cos(a)*radius*.17,0,Math.sin(a)*radius*.29);
      shadowColours.push(0,0,0,alpha);
    }
  }
  for(let i=0;i<16;i++) {
    const n=(i+1)%16;
    // Reverse the x/z winding so the face normal points up in Three's y-up space.
    shadowIndices.push(0,1+n,1+i,1+i,17+n,17+i,1+i,1+n,17+n);
  }
  shadowGeometry.setAttribute('position',new THREE.Float32BufferAttribute(shadowPositions,3));
  shadowGeometry.setAttribute('color',new THREE.Float32BufferAttribute(shadowColours,4));
  shadowGeometry.setIndex(shadowIndices);
  const shadowMaterial=new THREE.MeshBasicMaterial({vertexColors:true,transparent:true,depthWrite:false,side:THREE.FrontSide,forceSinglePass:true,fog:false});
  const shadows=new THREE.InstancedMesh(shadowGeometry,shadowMaterial,capacity);
  shadows.name=name;
  shadows.count=0;
  shadows.visible=enabled;
  shadows.frustumCulled=false;
  scene.add(shadows);
  const shadowMatrix=new THREE.Matrix4(),shadowPosition=new THREE.Vector3(),shadowScale=new THREE.Vector3(1,1,1),shadowRotation=new THREE.Quaternion();
  function placeShadow(x,y,z,yaw,width,length,plane){
    if(shadows.count>=shadows.instanceMatrix.count)return;
    shadowPosition.set(x,y,z);
    shadowRotation.set(0,Math.sin(yaw/2),0,Math.cos(yaw/2));
    shadowScale.set(width/.17,1,length/.29);
    shadowMatrix.compose(shadowPosition,shadowRotation,shadowScale);
    if(plane){
      const e=shadowMatrix.elements;
      e[1]=plane.gx*e[0]+plane.gz*e[2];
      e[9]=plane.gx*e[8]+plane.gz*e[10];
    }
    shadows.setMatrixAt(shadows.count++,shadowMatrix);
  }
  signal.addEventListener('abort',()=>{scene.remove(shadows);shadows.dispose();shadowGeometry.dispose();shadowMaterial.dispose();},{once:true});
  return {shadows,placeShadow};
}

export function installDistrictWalkers(visit,content,scene,signal,report,audit=false,reduceFarAnimation=false,clock=()=>performance.now(),onPose,contactShadows=true,cullOffscreen=false,bindPose,prepare) {
  let last,stairs,crossing,frame=0,frozen=false;
  const {shadows,placeShadow}=contactBatch(scene,signal,'district-walker-contact-shadows',128,contactShadows);
  const scope=passerScope(look=>(prepare??=library(content,signal,report,audit))(look),(id,slot)=>{
    const model=slot.instance;
    if(bindPose && !slot.row.player)model.bindPoses(bindPose);
    model.root.name=(slot.row.player ? 'district-player/' : 'district-passer/')+id;
    if(audit) model.root.traverse(n=>{if(n.isSkinnedMesh) n.onAfterRender=(_renderer,_scene,_camera,geo,_material,group)=>{
      if(slot.frame!==frame) {slot.frame=frame;slot.triangles=0;}
      const size=geo.index?.count??geo.attributes.position.count;
      const start=Math.max(geo.drawRange.start,group?.start??0);
      const end=Math.min(size,geo.drawRange.start+geo.drawRange.count,group?group.start+group.count:size);
      slot.triangles+=Math.max(0,Math.floor((end-start)/3));
    };});
    scene.add(model.root);
  },model=>{scene.remove(model.root);model.dispose();},e=>{if(!signal.aborted) report(e.message);},clock);
  const receive=(id,row)=>{scope.update(id,row);onPose?.(id,row);};
  visit.onDistrictWalker(receive);
  signal.addEventListener('abort',()=>{visit.onDistrictWalker(undefined);scope.clear();onPose?.(undefined,undefined);},{once:true});
  let idle,pairedLinks;
  const ranked=[],scores=[],rows=[];
  let generation=0,previousCapacity;
  function candidate(slot){
    const model=slot.instance;
    return model && !slot.legs && !slot.row.physical && model.lod==='full' &&
      stairs?.approach?.(model.root.position) && !stairs.contains(model.root.position);
  }
  function prepareStairs(deadline){
    idle=undefined;
    if(signal.aborted || frozen || deadline.timeRemaining()<6)return;
    for(const slot of scope.slots.values()){
      if(slot.stairFrame!==frame || !candidate(slot) || !stairs.approach(slot.row.pose.translation))continue;
      const model=slot.instance;
      if(!stairs.prepare(model.template,deadline))return;
      slot.legs=stairs.bind(model.body,model.template);
      slot.legs.prime();
      break;
    }
  }
  signal.addEventListener('abort',()=>{
    if(idle!==undefined)cancelIdleCallback(idle);
  },{once:true});
  const forward=new THREE.Vector3(), relative=new THREE.Vector3(),frustum=new THREE.Frustum();
  const viewProjection=new THREE.Matrix4(),silhouette=new THREE.Sphere();
  // Intersect one interval along the shadow with all expanded view planes.
  function shadowInView(sun,floor){
    const {center,radius}=silhouette;
    const spread=.024,margin=radius+.012;
    // Municipal receivers discard points over six metres from the pelvis.
    let start=0,end=floor===undefined?6+radius:
      sun.y>spread?(center.y+margin-floor)/(sun.y-spread):Infinity;
    for(const plane of frustum.planes){
      const gap=plane.distanceToPoint(center)+margin;
      const slope=spread-plane.normal.dot(sun);
      if(slope<0)end=Math.min(end,-gap/slope);
      else if(slope>0)start=Math.max(start,-gap/slope);
      else if(gap<0)return false;
      if(start>end)return false;
    }
    return true;
  }
  function nearestSun(camera,range,includePassers,deck,sun,floor,output,world){
    const rangeSq=range*range;
    const capacity=output?output.length/120:2;
    let count=0;
    for(const slot of scope.slots.values()){
      if(!slot.instance?.root.visible)continue;
      let distance=slot.instance.root.position.distanceToSquared(camera.position);
      if(distance>=rangeSq)continue;
      if(deck) {
        silhouette.center.copy(slot.instance.root.position).y+=.95;
        silhouette.radius=1.25;
        if(world)silhouette.applyMatrix4(world);
        if(!frustum.intersectsSphere(silhouette)){
          if(!sun || !shadowInView(sun,floor))continue;
          distance+=rangeSq; // In-frame actors have first choice of slots.
        }
      } else if((!includePassers && !slot.row.player) || !slot.legs?.active)continue;
      if(count===capacity && distance>=scores[count-1])continue;
      let i=Math.min(count,capacity-1);
      while(i>0 && distance<scores[i-1]){
        scores[i]=scores[i-1];
        ranked[i]=ranked[i-1];
        i--;
      }
      scores[i]=distance;
      ranked[i]=slot;
      if(count<capacity)count++;
    }
    // Rank selects membership. Minimum visibility is independent of row order.
    if(output){
      rows.length=count;
      rows.fill(undefined);
      if(previousCapacity===capacity){
        for(let i=0;i<count;i++){
          const slot=ranked[i];
          if(slot.streetGeneration===generation && slot.streetRow<count)
            rows[slot.streetRow]=slot;
        }
      }
      previousCapacity=capacity;
      generation++;
      let hole=0;
      for(let i=0;i<count;i++){
        const slot=ranked[i];
        if(rows[slot.streetRow]!==slot){
          while(rows[hole])hole++;
          slot.streetRow=hole;
          rows[hole]=slot;
        }
        slot.streetGeneration=generation;
      }
    }
    let result=output;
    if(!output && count===2)result=pairedLinks??=new Float32Array(240);
    for(let i=0;i<count;i++){
      const slot=output?rows[i]:ranked[i];
      slot.sun??=animatedSun(slot.instance);
      if(result)result.set(slot.sun(),i*120);
      else result=slot.sun();
      if(world)fitMunicipalShadow(result,i*120,slot.instance.look.body);
      ranked[i]=undefined;
      if(output)rows[i]=undefined;
    }
    return output?count:result;
  }
  function deckSun(camera,sun,floor,output){
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    return nearestSun(camera,35,true,true,sun,floor,output);
  }
  return {hasActor:id=>Boolean(scope.slots.get(id)?.instance),
    recoveryActors:()=>scope.slots.entries(),setStairs(flight){stairs=flight;},setCrossing(surface){crossing=surface;},land(id,hit){
    const slot=scope.slots.get(id);
    if(slot?.row.regional) slot.landing=hit;
  },draw(camera,framebufferHeight,record,recordRigWork){
    frame++;
    if(cullOffscreen) camera.updateMatrixWorld();
    camera.getWorldDirection(forward);
    if(cullOffscreen) {
      frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    }
    const focalPixels=framebufferHeight*camera.projectionMatrix.elements[5]/2;
    const now=clock(),dt=last===undefined?0:Math.min(.2,(now-last)/1000);
    last=now;
    shadows.count=0;
    for(const slot of scope.slots.values()) {
      if(!slot.instance) continue;
      const {root}=slot.instance,{translation:t,rotation:q}=slot.row.pose;
      let progress;
      if(!frozen) {
        root.position.set(t.x,t.y,t.z);
        if(slot.row.regional) progress=presentPlayer(slot,root.position,now);
        if(q) root.quaternion.set(q.x,q.y,q.z,q.w); else root.quaternion.identity();
        root.quaternion.multiply(turn);
      }
      if(record && !audit && !slot.observeDraw) {
        slot.observeDraw=true;
        let observed;
        root.traverse(n=>{if(n.isSkinnedMesh)n.onAfterRender=()=>{
          if(observed===frame)return;
          observed=frame;
          record(root.name,slot,root.position);
        };});
      }
      if(slot.instance.errorM!==null) {
        const depth=relative.subVectors(root.position,camera.position).dot(forward);
        slot.errorPx=slot.instance.errorM*focalPixels/Math.max(camera.near,depth);
        slot.instance.select(slot.errorPx);
      }
      let skipSkeleton=false;
      if(reduceFarAnimation && !slot.row.player) {
        const distance=root.position.distanceTo(camera.position);
        let near=slot.skeletonNear;
        // At 40 m a 1.7 m passer is about 25 px tall in a 720 px, 64° view.
        // New admissions start at full cadence through 40 m; re-entry uses 32 m.
        if(near===undefined) near=distance<=40;
        else if(near && distance>40) near=false;
        else if(!near && distance<32) near=true;
        slot.skeletonNear=near;
        slot.animationDistance=distance;
        skipSkeleton=!near;
      } else slot.skeletonNear=undefined;
      if(cullOffscreen && !slot.row.player) {
        // Bound the full passer silhouette with margin so edge figures continue
        // updating until the complete rig has left the camera frustum.
        silhouette.center.set(root.position.x,root.position.y+.95,root.position.z);
        silhouette.radius=1.25;
        if(!frustum.intersectsSphere(silhouette)) skipSkeleton=true;
      }
      if(!frozen) {
        // Undo display adjustments in reverse order, even after a
        // change of detail, a teleport or a switch to physical motion.
        slot.pivot?.restore();
        slot.stance?.restore();
        slot.legs?.restore();
        slot.instance.restorePhysical();
        const speed=strideSpeed(slot,now);
        slot.clip=slot.instance.animate(speed,dt,now,skipSkeleton,recordRigWork,slot.row.player,
          progress===undefined ? undefined : clipPhase(progress,slot.speed>2.5),progress);
        let steering=0;
        if(slot.row.player && slot.row.regional && !slot.row.physical)
          steering=slot.instance.steer(speed>.2?slot.motion:undefined,dt);
        if(!slot.row.physical && !skipSkeleton && slot.instance.lod==='full' && stairs?.contains(root.position)){
          slot.legs??=stairs.bind(slot.instance.body,slot.instance.template);
          // A packet quaternion can face behind the Euler yaw range.
          const {x,y,z,w}=root.quaternion;
          const yaw=Math.atan2(2*(x*z+w*y),1-2*(x*x+y*y));
          slot.legs.apply(root,speed,dt,yaw+steering);
        }else{
          slot.legs?.reset();
          if(!skipSkeleton && globalThis.requestIdleCallback && candidate(slot)){
            slot.stairFrame=frame;
            if(idle===undefined)idle=requestIdleCallback(prepareStairs);
          }
        }
        if(!slot.row.player && !slot.row.physical && !skipSkeleton && !slot.legs?.active &&
           crossing?.contains(root.position)){
          slot.stance??=crossing.bind(slot.instance.body,slot.instance.template);
          slot.stance.apply(root,speed,dt);
        }else slot.stance?.reset();
        const physical=slot.row.physical;
        if(physical){
          slot.pivot=undefined;
          slot.landingY=(physical.held??physical).mode===5?root.position.y:undefined;
          slot.instance.applyPhysical(physical);
        }else if(slot.landingY!==undefined){
          if(slot.row.player || skipSkeleton || slot.legs?.active || slot.stance?.active ||
             (!slot.pivot && speed>.2) || dt>.12 || Math.abs(root.position.y-slot.landingY)>.01){
            slot.pivot=slot.landingY=undefined;
          }else{
            slot.pivot??=recoveryPivot(slot.instance.body,slot.instance.template,slot.landingY,slot.instance.look.body);
            if(!slot.pivot.apply(root,speed,dt))slot.pivot=slot.landingY=undefined;
          }
        }
      }
      const distance=root.position.distanceTo(camera.position);
      if(shadows.visible && root.visible && distance<=35 && shadows.count<shadows.instanceMatrix.count) {
        if(slot.stance?.active)slot.stance.shadows(placeShadow);
        else if(slot.legs?.active)slot.legs.shadows(placeShadow);
        else if(slot.row.player)continue;
        else if(slot.row.physical) recoveryShadows(slot.row.physical,root.position.y,placeShadow);
        else placeShadow(root.position.x,root.position.y+.006,root.position.z,0,.17,.29);
      }
    }
    if(shadows.visible) {
      if(shadows.count) shadows.instanceMatrix.needsUpdate=true;
    }
  },stairSun(camera,includePassers=false){
    return nearestSun(camera,12,includePassers,false);
  },deckSun,municipalSun(camera,data,worldEye=camera,sun){
    worldEye.updateMatrixWorld();
    frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(worldEye.projectionMatrix,worldEye.matrixWorldInverse));
    const count=nearestSun(camera,35,true,true,sun,undefined,data,scene.matrixWorld);
    data.fill(0,count*120);
    return count;
  },forEachPlayer(record){
    if(frozen)return false;
    for(const slot of scope.slots.values()){
      if(slot.instance && slot.row.player)record(slot.instance.root.name,slot,slot.row.pose.translation);
    }
    return true;
  },visible(value,players=false,actor){
    for(const [id,slot] of scope.slots) {
      if(slot.instance && Boolean(slot.row.player)===players && (actor===undefined || String(id)===String(actor)))
        slot.instance.root.visible=value;
    }
  },contactShadows(value){shadows.visible=Boolean(value);},freeze(value){frozen=Boolean(value);},
  sample:(players=false)=>Array.from(scope.slots).filter(([,s])=>Boolean(s.row.player)===players).map(([id,s])=>{
    const mesh=s.instance,leg=mesh?.body.getObjectByName('calf_l');
    let dressed=false,light=false;
    mesh?.body.traverse(n=>{if(n.isSkinnedMesh && n.name.toLowerCase().startsWith('superhero_')) {
      dressed=Boolean(n.geometry.getAttribute('fabric') && n.material.userData.districtTone!==undefined);
      light=n.material.userData.districtTone===0;
    }});
    return {id:String(id),look:String(s.row.look),appearance:mesh?.look,dressed,light,tick:String(s.row.tick),sdk:s.row.pose.translation,
      ...(audit && s.legs && {stairFit:s.legs.active,shoeGaps:s.legs.shoeGaps}),
      feet:mesh?.root.position.toArray(),clip:s.clip,clipTime:mesh?.mixer.time,actionTime:mesh?.actionTime,
      evaluations:mesh?.evaluations,...(mesh?.direct && {direct:true}),
      animationDistance:s.animationDistance,skeletonNear:s.skeletonNear,
      lod:mesh?.lod,lodReady:mesh?.lodReady,errorPx:s.errorPx,errorM:mesh?.errorM,leg:leg?.quaternion.toArray(),
      triangles:s.frame===frame?s.triangles:0};
  })};
}

// D-803, fitted to the dressed mesh. Keep the rig and physics links unchanged.
const shadowRadii=[
  [.115,.145,.125,.070,.035,.030,.090,.050,.055],
  [.125,.125,.120,.040,.035,.035,.090,.060,.048]
];
export function packMunicipalShadows(pair,links,bodies){
  pair.fill(0);
  if(!links)return;
  pair.set(links);
  for(let base=0;base<links.length;base+=120){
    fitMunicipalShadow(pair,base,bodies?.[base/120]??0);
  }
}
function fitMunicipalShadow(pair,base,body){
  const radii=shadowRadii[body];
  for(let i=0;i<15;i++)pair[base+8*i+3]=radii[i>=9?i-6:i];
  // The head bone starts below the crown. Extend along the animated neck.
  const head=base+16;
  for(let k=head;k<head+3;k++)pair[k+4]+=pair[k+4]-pair[k];
}

function animatedSun(model){
  // Same fifteen segments as the recovery sun projection, evaluated
  // from the animated rig instead of replicated rigid bodies.
  const links=new Float32Array(15*8);
  const pairs=[['pelvis','spine_01'],['spine_01','neck_01'],['neck_01','Head']];
  for(const side of ['l','r']){
    for(const chain of [['upperarm','lowerarm','hand','middle_01'],['thigh','calf','foot','ball']])
      for(let j=0;j<3;j++)pairs.push([chain[j]+'_'+side,chain[j+1]+'_'+side]);
  }
  const bones=pairs.map(pair=>pair.map(name=>model.body.getObjectByName(name)));
  const point=new THREE.Vector3();
  return ()=>{
    model.root.updateMatrixWorld(true);
    for(let i=0;i<bones.length;i++){
      const [a,b]=bones[i];
      point.setFromMatrixPosition(a.matrixWorld).toArray(links,i*8);
      point.setFromMatrixPosition(b.matrixWorld).toArray(links,i*8+4);
      links[i*8+3]=capsuleSize[i>=9?i-6:i][1];
    }
    return links;
  };
}

// One cache per local visit. The templates and maps are shared, while
// each actor owns its skeleton, clip mixer and visibility state.
export function localCast(content,scene,signal,report){
  const prepare=library(content,signal,report,false,true);
  return {
    player:()=>localWalker(content,scene,signal,report,prepare),
    pedestrians:source=>installDistrictWalkers(source,content,scene,signal,report,
      false,true,undefined,undefined,true,true,undefined,prepare)
  };
}

// Last link on each leg in animatedSun, ankle to ball of foot.
function shoeContacts(links,floor,place){
  for(const i of [8*8,14*8]){
    const x=links[i],z=links[i+2],dx=links[i+4]-x,dz=links[i+6]-z;
    const gap=Math.min(links[i+1],links[i+5])-floor;
    const size=THREE.MathUtils.smoothstep(.22-gap,0,.15);
    if(size>0)place(x+dx*.5,floor+.008,z+dz*.5,Math.atan2(dx,dz),
      .115*size,(.115+.5*Math.hypot(dx,dz))*size);
  }
}

// A static visit has no regional player rows. Use the resolved capsule
// displacement so a blocked input cannot drive either the legs or heading.
export async function localWalker(content,scene,signal,report,prepare=library(content,signal,report,false,true)){
  const {stairFlight}=await import('./cygnes-legs.js');
  signal.throwIfAborted();
  const create=await prepare(appearance(7n));
  signal.throwIfAborted();
  const model=create(),{root}=model;
  root.name='island-local-walker';
  root.visible=false;
  scene.add(root);
  signal.addEventListener('abort',()=>{root.removeFromParent();model.dispose();},{once:true});
  const sun=animatedSun(model);
  const {shadows,placeShadow}=contactBatch(scene,signal,'island-shoe-contacts',2);
  let progress=0,speed=0,heading,stamp,legs;
  return {
    step(from,to,seconds){
      const dx=to.x-from.x,dz=to.z-from.z;
      const travel=Math.hypot(dx,dz);
      speed=travel/seconds;
      if(speed>.2){
        heading=Math.atan2(dx,dz);
        progress=(progress+travel/cycle(speed))%1;
      }
    },
    draw(active,feet,yaw,camera,now){
      shadows.visible=false;
      shadows.count=0;
      const gap=Math.hypot(camera.position.x-feet.x,camera.position.z-feet.z);
      if(!active){
        root.visible=false;
        legs?.reset();
        stamp=heading=undefined;
        speed=progress=0;
        return;
      }
      const dt=stamp===undefined?0:Math.min(.15,Math.max(0,now-stamp)/1000);
      const target=heading??(yaw+Math.PI);
      if(stamp===undefined) root.rotation.y=target;
      stamp=now;
      const angle=target-root.rotation.y;
      root.rotation.y+=THREE.MathUtils.clamp(Math.atan2(Math.sin(angle),Math.cos(angle)),-9*dt,9*dt);
      root.position.set(feet.x,feet.y,feet.z);
      root.visible=gap>(root.visible ? .55 : .7);
      if(!root.visible)return legs?.reset();
      if(!legs){
        const mesh=scene.getObjectsByProperty('isMesh',true).find(m=>m.geometry.userData.treadEdges);
        if(mesh)legs=stairFlight(mesh).bind(model.body);
      }
      legs?.restore();
      root.userData.clip=model.animate(speed,dt,now,false,undefined,true,clipPhase(progress,speed>2.5),progress);
      legs?.apply(root,speed,dt);
      // Pitch the trailing view down while leaving the swept eye untouched.
      camera.rotation.x-=.4;
      const links=sun();
      if(legs?.active)legs.shadows(placeShadow);
      else if(Number.isFinite(feet.clearance))shoeContacts(links,feet.y-feet.clearance,placeShadow);
      if(shadows.count){
        shadows.visible=true;
        shadows.instanceMatrix.needsUpdate=true;
      }
      return links;
    }
  };
}
