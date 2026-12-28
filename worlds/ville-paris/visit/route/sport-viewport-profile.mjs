// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// A private document supplies the same import map as the route without loading
// the route client or creating a renderer. Each reader gets its own SDK realm.
export async function createSdkRealm(tab, name) {
  await tab.evaluate(`new Promise(resolve=>{
    const iframe=document.createElement('iframe');
    iframe.hidden=true;
    iframe.addEventListener('load',()=>{
      window[${JSON.stringify(name)}]=iframe.contentWindow;
      resolve(true);
    },{once:true});
    iframe.srcdoc=document.querySelector('script[type=importmap]').outerHTML;
    document.body.append(iframe);
  })`);
}

// Collect timer queries asynchronously. Never wait for the GPU in the render
// loop. Discard all outstanding samples on a disjoint clock observation.
export function installGpuProfile() {
  const dev=window.__THREE_DEVTOOLS__;
  dev.addEventListener('observe',({detail:renderer})=>{
    if(!renderer.isWebGLRenderer)return;
    const gl=renderer.getContext(), timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
    const pending=[], samples=[];
    const state=window.gpuProfile={supported:Boolean(timer),active:false,issued:0,disjoint:0,conflicts:0};
    function collect(){
      if(!timer)return;
      if(gl.getParameter(timer.GPU_DISJOINT_EXT)){
        state.disjoint+=pending.length;
        for(const item of pending)gl.deleteQuery(item.query);
        pending.length=0;
      }
      while(pending.length && gl.getQueryParameter(pending[0].query,gl.QUERY_RESULT_AVAILABLE)){
        const {query,index}=pending.shift();
        samples.push({index,ms:gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6});
        gl.deleteQuery(query);
      }
    }
    state.finish=async()=>{
      const until=performance.now()+2000;
      while(pending.length && performance.now()<until){
        collect();
        if(pending.length)await new Promise(done=>setTimeout(done,20));
      }
      const unresolved=pending.length;
      for(const item of pending)gl.deleteQuery(item.query);
      pending.length=0;
      return {supported:state.supported,issued:state.issued,disjoint:state.disjoint,conflicts:state.conflicts,unresolved,samples};
    };
    if(!timer)return;
    const render=renderer.render;
    renderer.render=function(scene,camera){
      if(!state.active)return render.call(this,scene,camera);
      collect();
      if(gl.getQuery(timer.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)){
        state.conflicts++;
        return render.call(this,scene,camera);
      }
      const query=gl.createQuery(), index=window.renderWindow.rows.length;
      gl.beginQuery(timer.TIME_ELAPSED_EXT,query);
      try{return render.call(this,scene,camera);}
      finally{
        gl.endQuery(timer.TIME_ELAPSED_EXT);
        state.issued++;
        pending.push({query,index});
      }
    };
  });
}
