// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Installed by CDP before application code in each execution context. All calls still
// reach the original Wasm function and return its original pointer to the application.
function observeKernel() {
  const p=globalThis.bollardKernelProbe={samples:[],accepted:0};
  const compiled=new WeakMap();
  const worker=typeof document==='undefined';
  const compile=WebAssembly.compile;
  WebAssembly.compile=async function(bytes,...rest){
    const module=await compile.call(WebAssembly,bytes,...rest);
    if(WebAssembly.Module.exports(module).some(e=>e.name==='motion_step')) {
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      p.compiled=Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
      compiled.set(module,p.compiled);
    }
    return module;
  };
  let received;
  if(worker) {
    self.addEventListener('message',({data})=>{
      if(data?.type==='bollardShape') received=data.data.module;
    },true);
  } else {
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(message,...rest) {
      if(message?.type==='bollardShape') p.sent=compiled.get(message.data.module);
      return post.call(this,message,...rest);
    };
    document.addEventListener('keydown',e=>{
      if(e.code==='KeyW') p.trustedMovement=e.isTrusted && e.target.id==='walk';
    },true);
  }
  WebAssembly.Instance=new Proxy(WebAssembly.Instance,{construct(create,args,newTarget){
    const instance=Reflect.construct(create,args,newTarget), api=instance.exports;
    if(!api.motion_step) return instance;
    p.instantiated=worker ? received===args[0] : compiled.get(args[0]);
    let detached;
    Object.defineProperty(instance,'exports',{value:{...api,
      motion_near(...input) {
        const near=api.motion_near(...input);
        if(input[0]!==input[3] || input[2]!==input[5]) {
          p.firstWish??=input;
          p.lastWish=input;
          p.movingQueries=(p.movingQueries??0)+1;
          if(near)p.near=(p.near??0)+1;
        }
        return near;
      },
      motion_detached(value) {
        const valid=api.motion_detached(value);
        if(valid) detached=value;
        return valid;
      },
      motion_step(...input){
        const ptr=api.motion_step(...input);
        if(ptr && (input[0]!==input[3] || input[2]!==input[5])) {
          const feet=Array.from(new Float32Array(api.memory.buffer,ptr,3));
          if(Math.hypot(feet[0]-input[0],feet[2]-input[2])>.001) {
            p.accepted++;
            if(p.samples.length<12)p.samples.push({input,feet,detached});
          }
        }
        return ptr;
      }
    }});
    return instance;
  }});
}

export function kernelObserver() {
  const source='('+observeKernel.toString()+')()';
  let call,worker,attachmentError;
  async function attach({targetInfo,sessionId}) {
    try {
      if(targetInfo.type==='worker') {
        await call('Runtime.enable',{},sessionId);
        const result=await call('Runtime.evaluate',{expression:source},sessionId);
        assert(!result.exceptionDetails);
        worker={sessionId,url:targetInfo.url};
      }
    } catch(err) {attachmentError=err;}
    finally {await call('Runtime.runIfWaitingForDebugger',{},sessionId);}
  }
  return {
    event(method,event){if(method==='Target.attachedToTarget')void attach(event);},
    async install(tab){
      call=tab.call;
      await call('Page.addScriptToEvaluateOnNewDocument',{source});
      await call('Target.setAutoAttach',{autoAttach:true,waitForDebuggerOnStart:true,flatten:true});
    },
    async read(tab,mode) {
      if(attachmentError)throw attachmentError;
      const page=await tab.evaluate('bollardKernelProbe');
      if(mode==='main') return {page,steps:page};
      assert(worker && worker.url.endsWith('/route/walk-worker.bundle.js'));
      const result=await call('Runtime.evaluate',{expression:'bollardKernelProbe',returnByValue:true},worker.sessionId);
      assert(!result.exceptionDetails);
      return {page,steps:result.result.value,workerURL:worker.url};
    }
  };
}

export async function driveToBollard(tab,observer,mode,expectedHash,spec,frame) {
  const {evaluate,call}=tab;
  const before=await observer.read(tab,mode);
  assert.equal(before.page.compiled,expectedHash);
  if(mode==='worker')assert.equal(before.page.sent,expectedHash);
  assert.equal(before.steps.instantiated, mode==='main' ? expectedHash : true);
  assert.equal(before.steps.accepted,0);
  const [qx,qy,qz,qw]=frame.camera;
  const yaw=Math.atan2(2*(qx*qz+qw*qy),1-2*(qx*qx+qy*qy));
  // Select the closest of the canvas's eight ordinary keyboard directions. The immutable
  // Grenelle camera faces along the bridge; the placed post is diagonally to its left.
  const dx=spec.anchor_m[0]-frame.eye[0], dz=spec.anchor_m[2]-frame.eye[2];
  const angle=Math.atan2(dx*Math.cos(yaw)-dz*Math.sin(yaw),-dx*Math.sin(yaw)-dz*Math.cos(yaw));
  const octant=Math.round(angle/(Math.PI/4));
  const keys=[];
  if(Math.abs(octant)<=1)keys.push('W');
  if(Math.abs(octant)>=3)keys.push('S');
  if(octant>0 && octant<4)keys.push('D');
  if(octant<0 && octant>-4)keys.push('A');
  await evaluate("document.querySelector('#walk').focus()");
  const key=letter=>({key:letter.toLowerCase(),code:'Key'+letter,windowsVirtualKeyCode:letter.charCodeAt(0)});
  for(const letter of keys)await call('Input.dispatchKeyEvent',{type:'keyDown',...key(letter)});
  let observed;
  try {
    const deadline=Date.now()+9000;
    do {
      observed=await observer.read(tab,mode);
      if(observed.steps.accepted>=3)break;
      await new Promise(r=>setTimeout(r,40));
    } while(Date.now()<deadline);
  } finally {for(const letter of keys)await call('Input.dispatchKeyEvent',{type:'keyUp',...key(letter)});}
  assert(observed.page.trustedMovement,'the canvas must receive a trusted W');
  assert(observed.steps.accepted>=3,'no nearby nonzero keyboard prediction in '+mode+' '+JSON.stringify(observed));
  for(const {input,feet,detached} of observed.steps.samples){
    assert.equal(detached,1);
    assert(feet.every(Number.isFinite));
    assert(Math.hypot(input[0]-spec.anchor_m[0],input[2]-spec.anchor_m[2])<2);
  }
  return {compiled:observed.page.compiled,sent:observed.page.sent,instance:observed.steps.instantiated,
    workerURL:observed.workerURL,trustedKey:observed.page.trustedMovement,calls:observed.steps.accepted,
    samples:observed.steps.samples,initialEye:frame.eye,keys};
}
