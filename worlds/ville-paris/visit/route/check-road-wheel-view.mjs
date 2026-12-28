// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Offline diagnostics on the same glTF loader and road triangles used by the visit.
import * as THREE from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

function expect(condition, reason) { if (!condition) throw new Error(reason); }
const v = (values) => new THREE.Vector3(...values);
// Independent fixture of the 1.52 m track, 2.56 m wheelbase and suspension ray travel.
const mounts = [[-.76,-.12,1.28],[.76,-.12,1.28],[-.76,-.12,-1.28],[.76,-.12,-1.28]];
const colors = [0xde2453, 0xffba18, 0x00b8d4, 0x8447e0];

function chassis(state) {
    const q = new THREE.Quaternion(...state.rotation_xyzw);
    expect(Math.abs(q.lengthSq()-1)<.0001, 'non-unit chassis quaternion');
    return {center:v(state.center_m), q:q.normalize()};
}

function hitsOnVisual(road, state, pose, heading) {
    const {center,q} = chassis(pose);
    const forward = v([0,0,1]).applyQuaternion(q);
    const direction = v([0,-1,0]).applyQuaternion(q);
    const headingDot = forward.dot(heading);
    expect(headingDot>.98, 'chassis +Z disagrees with declared road departure');
    return mounts.map((mount,i)=>{
        const origin = v(mount).applyQuaternion(q).add(center);
        const ray = new THREE.Raycaster(origin, direction, 0, .64);
        const intersections = ray.intersectObject(road, false);
        const nearest = intersections[0];
        expect(nearest, 'wheel '+i+' has no visible support at '+pose.tick);
        const normal=nearest.face.normal.clone().transformDirection(road.matrixWorld);
        expect(normal.dot(direction)<-.5,'ray intersects a side or underside');
        if(!state) return {point:nearest.point, normal, triangle:nearest.faceIndex, ray_m:nearest.distance};
        expect(state.wheel_contacts[i] && state.wheel_loads_n[i]>0,'unloaded wheel '+i+' at '+state.tick);
        const error = nearest.point.distanceTo(v(state.wheel_points_m[i]));
        expect(error<=.001, 'visible support differs by '+error+' m at tick '+state.tick+' wheel '+i);
        const match = intersections.find(hit=>hit.faceIndex===state.support_triangles[i] &&
            hit.point.distanceTo(nearest.point)<=.001);
        expect(match, 'different visible triangle at tick '+state.tick+' wheel '+i);
        return {point:nearest.point, normal,
            triangle:match.faceIndex, error, headingDot, ray_m:nearest.distance};
    });
}

function rejectFalseWitness(road, trial, heading) {
    const state=trial.states[trial.test_start.tick+1], pose=trial.states[trial.test_start.tick];
    function rejected(corrupt) {
        try { hitsOnVisual(road,corrupt,pose,heading); }
        catch(error) { return error.message; }
        throw new Error('altered contact was accepted');
    }
    const moved=structuredClone(state);
    moved.wheel_points_m[0][1]+=.05;
    const exchanged=structuredClone(state);
    [exchanged.wheel_points_m[0],exchanged.wheel_points_m[2]]=
        [exchanged.wheel_points_m[2],exchanged.wheel_points_m[0]];
    const wrongFace=structuredClone(state);
    wrongFace.support_triangles[0]=-1;
    return {raised_5cm:rejected(moved),swapped_front_rear:rejected(exchanged),foreign_face:rejected(wrongFace)};
}

function pixels(renderer) {
    const gl = renderer.getContext();
    const data = new Uint8Array(gl.drawingBufferWidth*gl.drawingBufferHeight*4);
    gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,data);
    return data;
}

function changedPixels(a,b) {
    let n=0;
    for(let i=0;i<a.length;i+=4) if(a[i]!==b[i] || a[i+1]!==b[i+1] || a[i+2]!==b[i+2]) n++;
    return n;
}

async function image(renderer, scene, camera, pose, contacts, filename) {
    const {center,q} = chassis(pose);
    camera.position.copy(v([3,2.15,-5.8]).applyQuaternion(q).add(center));
    camera.up.set(0,1,0);
    camera.lookAt(v([0,.15,1.2]).applyQuaternion(q).add(center));
    const indicators = contacts.map(({point,normal},i)=>{
        const mark = new THREE.Mesh(new THREE.RingGeometry(.07,.17,32),
            new THREE.MeshBasicMaterial({color:colors[i],side:THREE.DoubleSide}));
        mark.position.copy(point).addScaledVector(normal,.004);
        mark.quaternion.setFromUnitVectors(v([0,0,1]),normal);
        scene.add(mark);
        return mark;
    });
    try {
        renderer.render(scene,camera);
        const complete = pixels(renderer);
        const image = await new Promise(resolve=>renderer.domElement.toBlob(resolve,'image/png'));
        const counts = indicators.map(mark=>{
            mark.visible=false;
            renderer.render(scene,camera);
            const n=changedPixels(complete,pixels(renderer));
            mark.visible=true;
            expect(n>=25, 'one wheel contact mark did not contribute 25 pixels: '+n);
            return n;
        });
        const response=await fetch('/'+filename,{method:'POST',body:image});
        expect(response.ok,'cannot save scene image');
        return counts;
    } finally {
        for(const m of indicators){scene.remove(m);m.geometry.dispose();m.material.dispose();}
    }
}

function prepareScene(gltf) {
    const scene=gltf.scene;
    scene.updateMatrixWorld(true);
    const roads=[];
    scene.traverse(m=>{ if(m.userData.name==='collider/road')roads.push(m); });
    expect(roads.length===1 && roads[0].isMesh && roads[0].material.name==='tarmac',
        'expected one visible road mesh with the tarmac material');
    const road=roads[0];
    scene.background=new THREE.Color(0xc4d8e6);
    scene.add(new THREE.HemisphereLight(0xfff7e7,0xcdd6da,2));
    const sun=new THREE.DirectionalLight(0xfff8ec,2);
    sun.position.set(-35,70,20);
    scene.add(sun);
    return {scene,road};
}

async function run() {
    const [gltf,trials,recipes,sdk] = await Promise.all([
        new GLTFLoader().loadAsync('/scene.glb'),
        fetch('/wheels.json').then(r=>r.json()), fetch('/recipes.json').then(r=>r.json()), fetch('/sdk.json').then(r=>r.json())]);
    const {scene,road}=prepareScene(gltf);
    const camera=new THREE.PerspectiveCamera(46,4/3,.05,500);
    const renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true,antialias:false});
    renderer.setSize(640,480,false);
    document.body.appendChild(renderer.domElement);
    const gl=renderer.getContext(), debug=gl.getExtension('WEBGL_debug_renderer_info');
    const backend=debug && gl.getParameter(debug.UNMASKED_RENDERER_WEBGL);
    expect(/SwiftShader/i.test(backend),'software reference renderer unavailable');
    const output={backend, dimensions:[640,480], metric_tolerance_m:.001,
        marker_order:['front-left','front-right','rear-left','rear-right']};
    for (const mode of ['dry','wet']) {
        const trial=trials[mode], recipe=recipes[mode], [dx,dz]=recipe.forward_xz;
        const heading=v([dx,0,dz]).normalize();
        const start=trial.test_start.tick, stop=trial.stop_tick;
        const images={}, triangles=new Set();
        let worst=0, n=0, minDot=1, shortest=Infinity, longest=0;
        for(let k=0;k<trial.states.length;k++){
            const state=trial.states[k], pose=trial.states[Math.max(0,k-1)];
            expect(state.tick===k && (k===0||state.tick===pose.tick+1),'noncontiguous substeps');
            const contacts=hitsOnVisual(road,state,pose,heading);
            for(const h of contacts){
                n++;triangles.add(h.triangle);worst=Math.max(worst,h.error);minDot=Math.min(minDot,h.headingDot);
                shortest=Math.min(shortest,h.ray_m);longest=Math.max(longest,h.ray_m);
            }
            if(pose.tick===start || pose.tick===stop){
                const label=pose.tick===start?'before':'after';
                const coverage=await image(renderer,scene,camera,pose,contacts,mode+'-'+label+'.png');
                images[label]={pose_tick:pose.tick,witness_tick:state.tick,center_m:pose.center_m,
                    rotation_xyzw:pose.rotation_xyzw,wheel_points_m:state.wheel_points_m,
                    triangles:state.support_triangles,visible_pixels_per_mark:coverage};
            }
        }
        expect(triangles.size>=2,'road triangle traversal missing');
        const advance=v(images.after.center_m).sub(v(images.before.center_m));
        const longitudinal=advance.dot(heading);
        expect(longitudinal>5 && longitudinal/advance.length()>.98,'braking run did not progress along road');
        output[mode]={checked_wheel_contacts:n, max_hit_error_m:worst, min_forward_dot:minDot,
            ray_distance_range_m:[shortest,longest], longitudinal_displacement_m:longitudinal,
            negative_controls:rejectFalseWitness(road,trial,heading), visible_road_triangles:[...triangles].sort((a,b)=>a-b), images};
    }
    if(sdk) {
        const {scene,road}=prepareScene(await new GLTFLoader().loadAsync('/sdk-scene.glb'));
        const heading=v([recipes.dry.forward_xz[0],0,recipes.dry.forward_xz[1]]).normalize();
        const rows=[];
        for(const pose of sdk.samples) {
            expect(!rows.length || pose.tick>rows.at(-1).tick,'out-of-order SDK pose');
            const hits=hitsOnVisual(road,null,pose,heading);
            rows.push({...pose,visual_ray_hits_m:hits.map(h=>h.point.toArray()), triangles:hits.map(h=>h.triangle)});
        }
        expect(rows.length>=2 && sdk.road_vehicle_sdk_id,'missing replicated vehicle or poses');
        const a=rows[0],b=rows.at(-1);
        const travel=v(b.center_m).sub(v(a.center_m)).dot(heading);
        expect(travel>1,'observed chassis failed to move a metre forward');
        const counts={};
        for(const [label,pose] of [['before',a],['after',b]]) {
            counts[label]=await image(renderer,scene,camera,pose,hitsOnVisual(road,null,pose,heading),'sdk-'+label+'.png');
        }
        output.sdk={id:sdk.road_vehicle_sdk_id,along_m:travel,samples:rows,visible_pixels_per_mark:counts};
    }
    return output;
}
try {
    const result=await run();
    await fetch('/result.json',{method:'POST',body:JSON.stringify(result)});
} catch(error) {
    await fetch('/result.json',{method:'POST',body:JSON.stringify({error:String(error?.stack||error)})});
}
