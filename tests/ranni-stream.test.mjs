import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRanniCompactor,isRanniFilename,streamRanni} from '../app/src/main/assets/www/lib/ranni-stream.js';
import {Decompress} from '../app/src/main/assets/www/lib/fzstd.mjs';
test('recognizes supplied Blender filenames without relying on them for validation',()=>{
  assert.equal(isRanniFilename('Ranni-The-Thicc-2.0.blend'),true);
  assert.equal(isRanniFilename('Ranni The Thicc 2.0.BLEND'),true);
  assert.equal(isRanniFilename('other.blend'),false);
});
test('rejects an unsupported or incomplete source without allocating the whole file',async()=>{
  const reader=createRanniCompactor();
  assert.throws(()=>reader.push(Buffer.from('BLENDER-v403xxxxxx')),/5.1 file/);
  const partial=createRanniCompactor();
  partial.push(Buffer.from('BLENDER17-01v0501'));
  await assert.rejects(partial.close(),/incomplete/);
});
test('declared oversized raw block is rejected before allocating',()=>{
  const c=createRanniCompactor({maxBytes:1024});
  const h=Buffer.alloc(32);h.write('OB');h.writeBigUInt64LE(300n*1024n*1024n,16);
  c.push(Buffer.from('BLENDER17-01v0501'));
  assert.throws(()=>c.push(h),/budget/);
});
test('streaming zstd window limit is enforced before decoder allocation',()=>{
  const d=new Decompress(()=>{},128*1048576);
  // Window descriptor selects a 1 GiB window. No payload is needed to reject.
  const a=new Uint8Array(18);a.set([0x28,0xb5,0x2f,0xfd,0,160]);
  assert.throws(()=>d.push(a,false),/window size/);
});
test('fragmented file headers are handled in order',async()=>{
  const input=new TextEncoder().encode('BLENDER17-01v0501');
  const stream=new ReadableStream({start(c){c.enqueue(input.slice(0,2));c.enqueue(input.slice(2));c.close()}});
  await assert.rejects(streamRanni(stream),/incomplete/);
});
