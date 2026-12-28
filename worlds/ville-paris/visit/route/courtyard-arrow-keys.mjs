// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {setTimeout as pause} from 'node:timers/promises';

const arrows=['↑','↗','→','↘','↓','↙','←','↖'];
const keys={W:['w','KeyW',87],A:['a','KeyA',65],S:['s','KeyS',83],D:['d','KeyD',68]};

export function courtyardArrowKeys(tab){
  let held=[];
  async function press(next){
    for(const k of held.filter(k=>!next.includes(k))){const [key,code,vk]=keys[k];await tab.call('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk});}
    for(const k of next.filter(k=>!held.includes(k))){const [key,code,vk]=keys[k];await tab.call('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk});}
    held=next;
  }
  return {
    async follow(guide){
      const match=guide.match(/[↑↗→↘↓↙←↖]/);
      if(!match)throw Error(`Visible courtyard guidance has no direction arrow: ${guide}`);
      const sector=arrows.indexOf(match[0]),next=[];
      if(sector===0||sector===1||sector===7)next.push('W');
      if(sector>=3&&sector<=5)next.push('S');
      if(sector>=1&&sector<=3)next.push('D');
      if(sector>=5&&sector<=7)next.push('A');
      await press(next);await pause(160);
    },
    stop:()=>press([]),
  };
}
