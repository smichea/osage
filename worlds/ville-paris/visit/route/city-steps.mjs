// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {stepTime} from './prediction.js';

// WebSocket only. The render loop can be much slower than the regional clock.
export class CitySteps {
  held=new Set();
  pending=[];
  constructor(send) { this.send=send; }
  clear() {
    this.held.clear();
    this.last=undefined;
  }
  accept(grant,applied) {
    if(grant===undefined || grant!==this.grant) {
      this.clear();
      this.grant=grant;
      this.pending=[];
    } else {
      if(applied<this.applied) return false;
      if(applied!==this.applied) this.pending=this.pending.slice(Number(applied-this.applied));
    }
    this.applied=applied;
    return true;
  }
  get head() {return this.applied+BigInt(this.pending.length);}
  get busy() {return this.pending.length>0 || this.last!==undefined;}
  input() {
    const held=(...keys)=>Number(keys.some(k=>this.held.has(k)));
    return {forward:held('z','w')-held('s'),right:held('d')-held('q','a'),run:this.held.has('shift')};
  }
  key(key,down,now) {
    if(!['z','w','s','q','a','d','shift'].includes(key)) return false;
    if(down) this.held.add(key);
    else this.held.delete(key);
    const {forward,right}=this.input();
    if(!forward && !right) this.last=undefined;
    else this.last??=now;
    return true;
  }
  offer(heading,input,count) {
    const steps=this.pending.concat(Array.from({length:count},()=>({...input,heading})));
    if(this.send(this.applied+1n,steps)===false) return false;
    this.pending=steps;
    return true;
  }
  advance(now,heading) {
    if(this.last===undefined || !this.grant) return false;
    const interval=1000*stepTime;
    const due=Math.floor((now-this.last)/interval);
    if(due<1) return false;
    this.last+=due*interval;
    const count=Math.min(due,6-this.pending.length);
    return count>0 && this.offer(heading,this.input(),count);
  }
  batch(heading,run=false) {
    return !!this.grant && !this.busy && this.offer(heading,{forward:1,right:0,run},24);
  }
}
