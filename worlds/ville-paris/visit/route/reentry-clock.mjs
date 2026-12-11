// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {Socket} from 'node:net';
import {createInterface} from 'node:readline';

// Python issues one request at a time on an inherited socket. The CDP read
// therefore lies between the send and receive timestamps of its single clock.
let active;
export function stopSampling(){active?.destroy();}

export async function sampleMembership(fd,tab) {
  const channel=new Socket({fd,readable:true,writable:true});
  active=channel;
  const lines=createInterface({input:channel});
  let sent=0;
  try {
    for await(const _ of lines) {
      const row=await tab.evaluate(`(()=>{const d=doorTrial.progress;return {observerNow:performance.now(),
        actor:d.watch,session:doorTrial.sessions[0].session,count:d.timeline.length,events:d.timeline.slice(${sent}),
        present:d.present(),lastDatagramTick:d.currentTick()};})()`);
      sent=row.count;
      channel.write(JSON.stringify(row)+'\n');
    }
  } finally {channel.destroy();}
}
