// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {setTimeout as pause} from 'node:timers/promises';

export async function openTab(debug, onEvent) {
  const tab = await (await fetch(debug+'/json/new?about:blank',{method:'PUT'})).json();
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((ok, fail) => {socket.onopen = ok; socket.onerror = fail;});
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({data}) => {
    const event = JSON.parse(data);
    if (!event.id) { onEvent?.(event.method,event.params); return; }
    const {resolve, reject} = pending.get(event.id);
    pending.delete(event.id);
    event.error ? reject(Error(event.error.message)) : resolve(event.result);
  };
  function call(method, params={}, sessionId) {
    return new Promise((resolve, reject) => {
      pending.set(++next,{resolve,reject});
      socket.send(JSON.stringify({id:next,method,params,sessionId}));
    });
  }
  async function evaluate(expression) {
    const result = await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  }
  async function waitFor(expression) {
    const limit = Date.now()+40000;
    do {
      if (await evaluate(expression)) return;
      await pause(100);
    } while (Date.now()<limit);
    const status = await evaluate("({route:document.querySelector('#status')?.textContent, door:document.querySelector('#door-status')?.textContent})");
    throw Error('Timed out waiting for '+expression+' '+JSON.stringify(status));
  }
  async function close() {
    socket.close();
    await fetch(debug+'/json/close/'+tab.id);
  }
  return {call, evaluate, waitFor, close};
}
