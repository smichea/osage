// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
import {create,toBinary} from "@bufbuild/protobuf";
import {describe,expect,it} from "vitest";
import {IndependentComponentSchema,ServerMessageSchema,WelcomeSchema} from "../src/gen/osage/v0/protocol_pb.js";
import {Session} from "../src/session.js";

function reader() {
  let closes=0;
  const link={transport:"webtransport" as const, send(){}, close(){closes++}, closed:Promise.resolve()};
  const session=new Session(link,create(WelcomeSchema,{independentComponents:[7]}));
  const seen: string[]=[];
  session.onMessage(m=>{
    if(m.message.case==="componentChanged") seen.push("value-"+m.message.value.component!.value[0]);
    else seen.push(m.message.case!);
  });
  const observe=(sequence:bigint,enter:bigint,value:number,entity=31n,type=7) => {
    const payload=toBinary(IndependentComponentSchema,create(IndependentComponentSchema,{enter,sequence,
      change:{entity,component:{type,value:Uint8Array.of(value)}}}));
    session.receiveIndependent(payload,()=>{});
  };
  const main=(enter:boolean,entity=31n) => session.deliver(create(ServerMessageSchema,{message:enter?
    {case:"entityEnter",value:{entity}}:{case:"entityLeave",value:{entity}}}));
  return {observe,main,seen,session,closes:()=>closes};
}

describe("independent absolute components",()=>{
  it("delays future admissions, suppresses duplicates and drops stale values after Leave and re-entry",()=>{
    const r=reader();
    r.observe(1n,1n,2); r.observe(1n,1n,2); expect(r.seen).toEqual([]);
    r.main(true); r.observe(2n,1n,3);
    r.main(false); r.observe(3n,1n,4); r.observe(4n,2n,5); r.main(true);
    r.observe(5n,1n,6); r.observe(6n,2n,7);
    expect(r.seen).toEqual(["entityEnter","value-2","value-3","entityLeave","entityEnter","value-5","value-7"]);
    expect(r.closes()).toBe(0);
    const reconnect=reader(); reconnect.observe(1n,1n,8); reconnect.main(true);
    expect(reconnect.seen).toEqual(["entityEnter","value-8"]);
  });
  it("fails closed on a skipped ordinal, mismatched queued admission or unnegotiated type",()=>{
    const a=reader(); a.observe(2n,1n,0); expect(a.closes()).toBe(1);
    const b=reader(); b.observe(1n,1n,0); b.main(true,23n); expect(b.closes()).toBe(1);
    const c=reader(); c.main(true); c.observe(1n,1n,0,31n,8); expect(c.closes()).toBe(1);
    const d=reader(); d.main(true); d.session.deliver(create(ServerMessageSchema,{message:{case:"componentChanged",
      value:{entity:31n,component:{type:7,value:Uint8Array.of(9)}}}}));
    expect(d.seen).toEqual(["entityEnter"]); expect(d.closes()).toBe(1);
  });
});
