// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Test-only schemas shared by the SDK replay and the live Chromium test.
import {create,createFileRegistry} from '@bufbuild/protobuf';
import {FileDescriptorProtoSchema} from '@bufbuild/protobuf/wkt';

const fixture=create(FileDescriptorProtoSchema,{
  name:'fixture.proto',package:'fixture',syntax:'proto3',
  messageType:[{name:'Decision',field:['actor','session','epoch','home','first_tick']
    .map((name,i)=>({name,number:i+1,type:i===3?8:4,label:1}))},
    {name:'Sample',field:['actor','session','generation','tick','applied','tail']
      .map((name,i)=>({name,number:i+1,type:4,label:1}))}]
});
const registry=createFileRegistry(fixture,()=>undefined);
export const decisionSchema=registry.getMessage('fixture.Decision');
export const sampleSchema=registry.getMessage('fixture.Sample');
