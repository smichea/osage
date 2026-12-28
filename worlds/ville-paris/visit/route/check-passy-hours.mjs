// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';
import {shopTrial} from './shop-trial.mjs';
import {tradingHours,weatherCycle} from './regional-weather.js';

const key={sunX:0,sunY:1,sunZ:0,cloud:0,rainMmH:0,windX:0,windZ:0,wetness:0};
for(const hz of [1,30,60,1000]){
  const cycle=weatherCycle({weatherHz:hz,weather:[{...key,tick:0},{...key,tick:120*hz}]});
  const day=BigInt(hz*1440);
  for(let m=0;m<1440;m++){
    const tick=BigInt((m+360)%1440*hz),hour=Math.floor(m/60);
    for(const offset of [0n,BigInt(hz-1)]){
      const current=tradingHours(cycle(tick+offset));
      assert.deepEqual(tradingHours(cycle(day*10000000000n+tick+offset)),current);
      assert.equal(current.minute,m);
      assert.equal(current.open,hour>=8 && hour<21);
      const opposite=tradingHours(cycle(tick+offset+day/2n));
      assert.equal(current.night+opposite.night,1);
      if(m<390 || m>=1140)assert.equal(current.night,1);
      if(m>=420 && m<1110)assert.equal(current.night,0);
    }
  }
}
for(const bad of [undefined,{}, {tick:-1n,tickHz:30},{tick:0n,tickHz:0},{tick:1,tickHz:30}])
  assert.equal(tradingHours(bad),undefined);
console.log('1440 minutes at four rates, first and last ticks, including late joins.');

function measure({scene,blocks,camera,conditions,select,session,controls,wall,outward,render}){
  camera.position.copy(wall).addScaledVector(outward,4.6).setY(1.05);
  camera.lookAt(wall.clone().setY(.16));
  camera.updateMatrixWorld();
  const labels=[];
  function choose(name){
    select.value=name;
    select.dispatchEvent(new Event('change'));
  }
  function frame(){
    conditions.draw(camera);
    render('room');
    return render('room');
  }
  function equal(a,b){
    if(a.calls!==b.calls || !a.pixels.every((x,i)=>x===b.pixels[i]))throw Error('Preset mismatch '+labels.at(-1));
  }
  function seek(tick,time,open){
    session.weather=tick==null?undefined:{tick,tickHz:30};
    const result=frame();
    const label=select.selectedOptions[0].text;
    if(select.value!=='hours' || !label.endsWith(time) || controls.open.value!==open)throw Error(label+' '+controls.open.value);
    labels.push(time);
    return result;
  }
  if(select.value!=='hours' || controls.open.value!==0)throw Error('Late admission');
  const closed=seek(5400n,'21 h 00',0);
  equal(closed,seek(null,'21 h 00',0));
  const evening=seek(5399n,'20 h 59',1);
  const morning=seek(23400n,'07 h 00',0);
  const day=seek(25200n,'08 h 00',1);
  controls.open.value=0;
  const shutter=render('room');
  controls.open.value=1;
  if(difference(day,shutter)<1 || difference(day,morning)<1)throw Error('Morning opening invisible');
  const epoch=43200n*1000000000000n;
  function difference(a,b){
    if(a.calls!==b.calls)throw Error('Extra street draw');
    let sum=0;
    for(let i=0;i<a.pixels.length;i++)if(i%4!==3)sum+=Math.abs(a.pixels[i]-b.pixels[i]);
    return sum/(a.pixels.length*.75);
  }
  const start=seek(900n,'18 h 30',1);
  const jump=difference(start,evening);
  const afternoon=seek(40500n,'16 h 30',1);
  const moving=scene.getObjectByName('Grenelle simulated sun');
  const west=moving.position.clone();
  const morningPair=seek(27000n,'09 h 00',1);
  const east=moving.position.clone();
  moving.position.copy(west);
  moving.shadow.needsUpdate=true;
  render('room');
  equal(afternoon,render('room'));
  moving.position.copy(east);
  const movement=difference(morningPair,afternoon);
  if(movement<.1)throw Error('Missing directional change '+movement);
  equal(afternoon,seek(epoch+40500n,'16 h 30',1));
  let previous=start,peak=0,midpoint;
  for(let m=30;m<60;m++){
    const current=seek(epoch+BigInt(m*30),'18 h '+m,1);
    if(m===30)equal(start,current);
    if(m===45){
      midpoint=current;
      if(blocks.material.lightMapIntensity!==2 || blocks.material.emissiveIntensity!==.5)
        throw Error('Midpoint window power');
    }
    peak=Math.max(peak,difference(previous,current));
    previous=current;
  }
  peak=Math.max(peak,difference(previous,evening));
  if(!(peak>0 && peak<jump*.1))throw Error('Twilight step '+peak+' of '+jump);
  equal(midpoint,seek(1350n,'18 h 45',1));
  const dusk=scene.background.clone();
  seek(22950n,'06 h 45',0);
  if(!scene.background.equals(dusk))throw Error('Dawn mismatch');
  equal(midpoint,seek(epoch+1350n,'18 h 45',1));
  equal(evening,seek(epoch+1800n,'19 h 00',1));
  equal(closed,seek(epoch+10800n,'00 h 00',0));
  choose('late');
  equal(closed,frame());
  session.weather={tick:0n,tickHz:30};
  equal(closed,frame());
  choose('night');
  equal(evening,frame());
  choose('day');
  const manual=frame();
  choose('hours');
  equal(day,seek(25200n,'08 h 00',1));
  choose('day');
  equal(manual,frame());
  return ()=>({movement,jump,peak,ratio:peak/jump,frames:labels.length});
}
if(process.argv[2])console.log(await shopTrial(process.argv[2],measure,'hours',5400));
