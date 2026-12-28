// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {withReplayBrowser} from './recovery-browser.mjs';

const [manifest,out]=process.argv.slice(2);
await withReplayBrowser(manifest,async(tab,pin)=>{
  const origin=await tab.evaluate('location.origin');
  await tab.call('Emulation.setDeviceMetricsOverride',{width:1152,height:860,deviceScaleFactor:1,mobile:false});
  await tab.call('Page.navigate',{url:origin+'/route.html?manifest=/manifests/'+pin+'.json&depart=passy&condition=night-rain'});
  const loaded="document.querySelector('#status')?.textContent.includes('quartier chargés')";
  await tab.waitFor(loaded);
  const surface="document.querySelector('#surface').textContent";
  assert.equal(await tab.evaluate(surface),'Avenue du Président-Kennedy');
  assert.equal(await tab.evaluate("document.querySelector('#visit-condition').value"),'night-rain');
  if(out){
    const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
    await writeFile(join(out,'passy.png'),Buffer.from(data,'base64'));
  }
  await tab.evaluate("document.querySelector('#walk').focus()");
  const metres="parseInt(document.querySelector('#distance').value,10)";
  if(process.argv[4]==='--kerbs'){
    // The local start faces the shop 1.45 m inside the kerb. Walk
    // backwards onto the road before the running approach.
    const back={key:'ArrowDown',code:'ArrowDown'};
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...back});
    await tab.waitFor(metres+">=3");
    await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...back});
    assert.equal(await tab.evaluate(surface),'Avenue du Président-Kennedy');
  }
  const pace="document.querySelector('#distance').value.includes('Course')";
  const shift={key:'Shift',code:'ShiftLeft'};
  await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...shift,modifiers:8});
  assert.equal(await tab.evaluate(pace),false);
  const key={code:'ArrowUp',key:'ArrowUp'};
  await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...key,modifiers:8});
  await tab.waitFor(pace);
  await tab.waitFor(surface+"==='Vitrines de Passy'");
  await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...shift,modifiers:0});
  await tab.waitFor("!"+pace);
  // Continue pushing towards the wall while reversing lateral input.
  const start=await tab.evaluate(metres);
  for(const [code,target] of [['ArrowLeft',start+3],['ArrowRight',start+5]]){
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',key:code,code});
    await tab.waitFor(metres+">="+target);
    await tab.call('Input.dispatchKeyEvent',{type:'keyUp',key:code,code});
    assert.equal(await tab.evaluate(surface),'Vitrines de Passy');
  }
  await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...key});
  console.log(await tab.evaluate("[document.querySelector('#distance').value,"+surface+"]"));
  await tab.evaluate("document.querySelector('#passy-start').click()");
  await tab.waitFor("!location.search.includes('depart=') && "+loaded);
  assert.equal(await tab.evaluate(surface),'Chaussée du pont');
  assert.match(await tab.evaluate("document.querySelector('#courtyard-guidance').textContent"),/Cour de Grenelle/);
  if(process.argv.includes('--island')){
    await tab.evaluate("document.querySelector('#island-start').click()");
    await tab.waitFor("location.search.includes('depart=cygnes') && "+loaded);
    assert.equal(await tab.evaluate(surface),'Allée des Cygnes');
    assert.match(await tab.evaluate("document.querySelector('#courtyard-guidance').textContent"),/Remontée vers le pont/);
    if(out){
      const {data}=await tab.call('Page.captureScreenshot',{format:'png'});
      await writeFile(join(out,'cygnes.png'),Buffer.from(data,'base64'));
    }
    await tab.evaluate("document.querySelector('#walk').focus()");
    await tab.call('Input.dispatchKeyEvent',{type:'keyDown',...key});
    await tab.waitFor(metres+">=3");
    await tab.call('Input.dispatchKeyEvent',{type:'keyUp',...key});
    assert.equal(await tab.evaluate(surface),'Allée des Cygnes');
    await tab.evaluate("document.querySelector('#island-start').click()");
    await tab.waitFor("!location.search.includes('depart=') && "+loaded);
    assert.equal(await tab.evaluate(surface),'Chaussée du pont');
    console.log('Island local walk and return to Grenelle passed');
  }
  console.log('Passy local walk and return to Grenelle passed');
});
