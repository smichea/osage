#!/usr/bin/env python3
# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Render an impact and a moving footstep in Chromium's OfflineAudioContext with no device or server."""
import base64
import json
from pathlib import Path
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[4]
processor = root / 'crates/osage-sound-web/web/remote-footsteps-worklet.js'
wasm = root / 'target/wasm32-unknown-unknown/release/osage_sound_web.wasm'
page = """<!doctype html><body><pre>pending</pre><script type=module>
const sink=document.querySelector('pre');
const keep=setInterval(()=>{},1);
try {
  const context=new OfflineAudioContext(2,4800,48000);
  const bytes=Uint8Array.from(atob('WASM_BYTES'),c=>c.charCodeAt(0));
  const module=await WebAssembly.compile(bytes);
  const source='data:text/javascript;charset=utf-8,'+encodeURIComponent(WORKLET_SOURCE);
  await context.audioWorklet.addModule(source);
  const node=new AudioWorkletNode(context,'osage-remote-footsteps',{
    numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{module}
  });
  node.connect(context.destination);
  const accepted=new Promise((resolve,reject)=>{
    node.onprocessorerror=()=>reject(Error('Processor failed'));
    node.port.onmessage=({data})=>{if(data.type==='impact-result') resolve(data.accepted);};
  });
  node.port.postMessage({type:'impact',generation:0,id:'3/2/169/6',expires:.1,
    name:'road/3/2/6/5',tick:169n,offset:600,material:[190,.7,1,.3,.08,0],
    strength:Math.sqrt(.08769759/(25+.08769759)),energy:[1,1,1],relative:[3.43,0,0]});
  if (!await accepted) throw Error("Impact rejected");
  sink.textContent="rendering";
  const result=await context.startRendering();
  const left=result.getChannelData(0),right=result.getChannelData(1);
  const energy=x=>x.reduce((s,v)=>s+v*v,0);
  const steps=new OfflineAudioContext(2,20480,48000);
  await steps.audioWorklet.addModule(source);
  const feet=new AudioWorkletNode(steps,'osage-remote-footsteps',{
    numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{module}
  });
  feet.connect(steps.destination);
  const start=new Promise((resolve,reject)=>{
    feet.onprocessorerror=()=>reject(Error('Step processor failed'));
    feet.port.onmessage=({data})=>{if(data.type==='ground-result') resolve(data.accepted);};
  });
  const heel={type:'ground',generation:0,id:1,speed:2.5,energy:[1,1,1],relative:[3.43,0,0],expires:.1};
  feet.port.postMessage(heel);
  if(!await start) throw Error('Ground step rejected');
  const turn=steps.suspend(2560/48000);
  const pending=steps.startRendering();
  await turn;
  feet.port.postMessage({...heel,speed:0,relative:[-3.43,0,0],expires:steps.currentTime+.1});
  await steps.resume();
  const walking=await pending;
  const ears=[walking.getChannelData(0),walking.getChannelData(1)];
  const movement={first:ears[1].findIndex(x=>Math.abs(x)>1e-8),
    before:ears.map(x=>energy(x.subarray(0,2560))),after:ears.map(x=>energy(x.subarray(2688)))};
  sink.textContent=JSON.stringify({movement,first:right.findIndex(x=>Math.abs(x)>1e-8),
    left:energy(left),right:energy(right),frames:result.length});
} catch(error) {sink.textContent=String(error);}
clearInterval(keep);
</script>"""
with tempfile.TemporaryDirectory() as work:
    html = Path(work) / 'trial.html'
    html.write_text(page.replace('WORKLET_SOURCE', json.dumps(processor.read_text()))
                    .replace('WASM_BYTES', base64.b64encode(wasm.read_bytes()).decode()))
    result = subprocess.run([sys.argv[1] if len(sys.argv)>1 else 'chromium',
        '--headless', '--disable-gpu', '--disable-background-networking', '--disable-extensions',
        '--disable-sync', '--no-first-run', '--no-default-browser-check', '--mute-audio',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--user-data-dir='+work+'/profile',
        '--virtual-time-budget=120000', '--dump-dom', html.as_uri()],
        text=True, capture_output=True, timeout=40)
    if result.returncode:
        raise RuntimeError(result.stderr[-1200:])
    text = result.stdout.partition('<pre>')[2].partition('</pre>')[0]
    print(text[:400])
    if not text.startswith('{'):
        raise RuntimeError('No completed offline render: '+text[:300])
    row = json.loads(text)
    assert row['first']==1081 and row['frames']==4800 and row['right']>row['left']>=0
    movement = row["movement"]
    assert movement["first"] == 480
    assert movement["before"][1] > 1e-8 > movement["before"][0]
    assert movement["after"][0] > 1e-8 > movement["after"][1]
