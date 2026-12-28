// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import assert from 'node:assert/strict';

// Evaluate on the browser host so each run only transfers its reduction and SHA-256 receipts.
export async function summarizeWalk(rows, fixture) {
  async function digest(columns) {
    const bytes=new TextEncoder().encode(JSON.stringify(columns));
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    return Array.from(hash,b=>b.toString(16).padStart(2,'0')).join('');
  }
  const groups=[];
  for(let i=0; i<rows.length; i++) {
    const row=rows[i];
    if(groups.at(-1)?.support!==row[3]) groups.push({support:row[3],from_tick:i+1,from_m:row[7],ticks:0});
    groups.at(-1).ticks++;
  }
  return {
    trace_sha256:await digest(rows.map(r=>r.slice(0,6))),
    input_sha256:await digest(rows.map(r=>r.slice(10))),
    handoff_m:fixture.handoff, support_runs:groups,
    unsupported_ticks:rows.filter(r=>r[3]===null).length,
    controller_ungrounded_ticks:rows.filter(r=>!r[5]).length,
    max_horizontal_path_error_m:Math.max(...rows.map(r=>r[8])),
    max_foot_to_profile_m:Math.max(...rows.map(r=>Math.abs(r[1]-r[9]))),
    min_foot_y_m:Math.min(...rows.map(r=>r[1])),max_foot_y_m:Math.max(...rows.map(r=>r[1])),
    max_clearance_m:Math.max(...rows.map(r=>r[4]??0)),without_visual_ticks:rows.filter(r=>!r[6]).length,
    stops:Object.fromEntries(Object.entries(fixture.stops).map(([station,stop])=>{
      const row=rows.find(r=>r[7]>=stop.distance_m-1e-8);
      return [station,{metres:row[7],actual_foot_xyz:row.slice(0,3),support:row[3],horizontal_error_m:row[8]}];
    }))
  };
}

export function assertSupportedWalk(r) {
  assert.equal(r.unsupported_ticks,0);
  assert.equal(r.controller_ungrounded_ticks,0);
  assert.equal(r.support_runs[0].support,'collider/road');
  assert.equal(r.support_runs.at(-1).support,'collider/quay');
  // The authored strips overlap by 35 cm. Both surfaces are valid in that band.
  for (const transition of r.support_runs.slice(1)) {
    assert(['collider/road','collider/quay'].includes(transition.support));
    assert(Math.abs(transition.from_m-r.handoff_m)<.35+.30);
  }
  assert(r.max_horizontal_path_error_m<.1 && r.max_clearance_m<.035 && r.max_foot_to_profile_m<.035);
}
