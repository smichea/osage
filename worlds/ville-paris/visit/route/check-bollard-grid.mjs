// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0
// Usage: node check-bollard-grid.mjs PACKED_MANIFEST [FRESH_DENSE_TEST_DIR]
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {walkHeightAt} from './bollard-motion.js';

const [path,out]=process.argv.slice(2);
const sha=data=>createHash('sha256').update(data).digest('hex');
const raw=await readFile(path);
assert.equal(basename(path),sha(raw)+'.json');
const {files}=JSON.parse(raw);
async function read(role){
  const data=await readFile(join(dirname(dirname(path)),files[role].path));
  assert.equal(sha(data),files[role].sha256);
  return data;
}
const grid=JSON.parse(await read('walkHeader')),bytes=await read('walkHeights');
const {height_encoding,...header}=grid;
assert.equal(height_encoding,'blocks64-v1');
const cells=grid.rows*grid.columns,table=2*Math.ceil(cells/64);
const dense=Buffer.alloc(cells*4);
for(let i=0;i<cells;i+=64){
  const start=table+bytes.readUInt16LE(i/32)*256;
  assert.equal(bytes.copy(dense,i*4,start,start+256),Math.min(256,4*(cells-i)));
}
const buffer=b=>b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);
const packed=walkHeightAt(structuredClone({...grid,bytes:buffer(bytes)}));
const plain=walkHeightAt({...header,bytes:buffer(dense)});
for(let i=0;i<cells;i++){
  const expected=dense.readFloatLE(i*4);
  assert(Object.is(packed(i),expected) && Object.is(plain(i),expected),'cell '+i);
}
// Three block references leave the dictionary two bytes off alignment.
const odd=Buffer.alloc(6+512);
odd.writeUInt16LE(1,2);
odd.writeFloatLE(-0,6);
odd.writeFloatLE(NaN,6+252);
odd.writeFloatLE(42,6+256);
const fixture={columns:43,rows:3,height_encoding,bytes:buffer(odd)};
const at=walkHeightAt(fixture);
assert(Object.is(at(0),-0) && Number.isNaN(at(63)) && at(64)===42 && Object.is(at(128),-0));
assert.throws(()=>walkHeightAt({...fixture,height_encoding:'unknown'}));
assert.throws(()=>walkHeightAt({...fixture,columns:Number.MAX_SAFE_INTEGER}));
assert.throws(()=>walkHeightAt({...fixture,bytes:fixture.bytes.slice(1)}));
assert.throws(()=>walkHeightAt({...fixture,height_encoding:null}));
odd.writeUInt16LE(2,4);
assert.throws(()=>walkHeightAt({...fixture,bytes:buffer(odd)}));
console.log({cells,packed:bytes.length,dense:dense.length});
if(out){
  // Minimal two-role fixture for the Rust cygnes_storage_parity test.
  await mkdir(out);
  await mkdir(join(out,'manifests'));
  await writeFile(join(out,'walk.json'),JSON.stringify(header));
  await writeFile(join(out,'walk.bin'),dense);
  await writeFile(join(out,'manifests/dense.json'),JSON.stringify({files:{
    walkHeader:{path:'walk.json'},walkHeights:{path:'walk.bin'}
  }}));
}
