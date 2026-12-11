// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {once,passerScope,strideSpeed} from './passer-scope.js';
import {detailTier,primitiveIndices} from './passer-detail.js';
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {clone as cloneSkeleton} from 'three/addons/utils/SkeletonUtils.js';

const palette=[[.12,.16,.28],[.55,.12,.14],[.85,.82,.74],[.18,.32,.22],[.08,.08,.09]];
const turn=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI);

function library(content,signal,report,audit) {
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
        if(joints.some(b=>!b)) throw Error('Squelette de coiffure incompatible.');
        n.bind(new THREE.Skeleton(joints,original.boneInverses),n.bindMatrix);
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
      let action;
      let tier='full', ready=false;
      return {root,body,mixer,skeletons,look,errorM:available?lod.errorM:null,
        get actionTime() {return action?.time;},
        get lod() {return tier;}, get lodReady() {return ready;},
        select(errorPx) {
          if(!available) return;
          ready ||= surfaces.length>0 && surfaces.every(s=>s.pair.coarse);
          if(!ready) return;
          const next=detailTier(tier,errorPx);
          if(next===tier) return;
          for(const {mesh,pair} of surfaces) mesh.geometry=pair[next];
          tier=next;
        },animate(speed,dt){
        const name=speed>2.5?'Jog_Fwd_Loop':speed>.2?'Walk_Loop':'Idle_Loop';
        const clip=clips.get(name);
        if(!clip) throw Error('Clip absent : '+name);
        if(action?.getClip()!==clip) {
          action?.stop();
          action=mixer.clipAction(clip);
          action.reset().play();
          action.time=look.phase*clip.duration;
        }
        action.timeScale=name==='Walk_Loop'?speed/.979:name==='Jog_Fwd_Loop'?speed/5.919:1;
        mixer.update(dt);
        return name;
      },dispose(){
        mixer.stopAllAction(); mixer.uncacheRoot(body);
        skeletons.forEach(s=>s.dispose());
      }};
    };
  };
}


export function installDistrictWalkers(visit,content,scene,signal,report,audit=false) {
  let prepare,last,frame=0;
  const scope=passerScope(look=>(prepare??=library(content,signal,report,audit))(look),(id,slot)=>{
    const model=slot.instance;
    model.root.name=(slot.row.player ? 'district-player/' : 'district-passer/')+id;
    if(audit) model.root.traverse(n=>{if(n.isSkinnedMesh) n.onAfterRender=(_renderer,_scene,_camera,geo,_material,group)=>{
      if(slot.frame!==frame) {slot.frame=frame;slot.triangles=0;}
      const size=geo.index?.count??geo.attributes.position.count;
      const start=Math.max(geo.drawRange.start,group?.start??0);
      const end=Math.min(size,geo.drawRange.start+geo.drawRange.count,group?group.start+group.count:size);
      slot.triangles+=Math.max(0,Math.floor((end-start)/3));
    };});
    scene.add(model.root);
  },model=>{scene.remove(model.root);model.dispose();},e=>{if(!signal.aborted) report(e.message);});
  visit.onDistrictWalker(scope.update);
  signal.addEventListener('abort',()=>{visit.onDistrictWalker(undefined);scope.clear();},{once:true});
  const forward=new THREE.Vector3(), relative=new THREE.Vector3();
  return {draw(camera,framebufferHeight){
    frame++;
    camera.getWorldDirection(forward);
    const focalPixels=framebufferHeight*camera.projectionMatrix.elements[5]/2;
    const now=performance.now(),dt=last===undefined?0:Math.min(.2,(now-last)/1000);
    last=now;
    for(const slot of scope.slots.values()) {
      if(!slot.instance) continue;
      const {root}=slot.instance,{translation:t,rotation:q}=slot.row.pose;
      root.position.set(t.x,t.y,t.z);
      if(q) root.quaternion.set(q.x,q.y,q.z,q.w); else root.quaternion.identity();
      root.quaternion.multiply(turn);
      if(slot.instance.errorM!==null) {
        const depth=relative.subVectors(root.position,camera.position).dot(forward);
        slot.errorPx=slot.instance.errorM*focalPixels/Math.max(camera.near,depth);
        slot.instance.select(slot.errorPx);
      }
      slot.clip=slot.instance.animate(strideSpeed(slot,now),dt);
    }
  },visible(value,players=false,actor){
    for(const [id,slot] of scope.slots) {
      if(slot.instance && Boolean(slot.row.player)===players && (actor===undefined || String(id)===String(actor)))
        slot.instance.root.visible=value;
    }
  },
  sample:(players=false)=>Array.from(scope.slots).filter(([,s])=>Boolean(s.row.player)===players).map(([id,s])=>{
    const mesh=s.instance,leg=mesh?.body.getObjectByName('calf_l');
    let dressed=false,light=false;
    mesh?.body.traverse(n=>{if(n.isSkinnedMesh && n.name.toLowerCase().startsWith('superhero_')) {
      dressed=Boolean(n.geometry.getAttribute('fabric') && n.material.userData.districtTone!==undefined);
      light=n.material.userData.districtTone===0;
    }});
    return {id:String(id),look:String(s.row.look),appearance:mesh?.look,dressed,light,tick:String(s.row.tick),sdk:s.row.pose.translation,
      feet:mesh?.root.position.toArray(),clip:s.clip,clipTime:mesh?.mixer.time,actionTime:mesh?.actionTime,
      lod:mesh?.lod,lodReady:mesh?.lodReady,errorPx:s.errorPx,errorM:mesh?.errorM,leg:leg?.quaternion.toArray(),
      triangles:s.frame===frame?s.triangles:0};
  })};
}
