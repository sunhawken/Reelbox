import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {unpackBlend} from '../app/src/main/assets/www/lib/blend-compression.js';
function frame(str){
  const raw=Buffer.from(str);const block=(raw.length<<3)|1;
  return Buffer.concat([Buffer.from([0x28,0xb5,0x2f,0xfd,0x20,raw.length,block&255,block>>8&255,block>>16]),raw]);
}
test('concatenated zstd Blender frames decode in order',()=>{
  const content=Buffer.concat([frame('BLENDER'),frame('17-01v0501')]);
  assert.equal(Buffer.from(unpackBlend(content)).toString(),'BLENDER17-01v0501');
});
test('gzip Blender data remains supported',()=>assert.equal(Buffer.from(unpackBlend(gzipSync('BLENDER-v403'))).toString(),'BLENDER-v403'));
test('declared zstd output exceeds budget',()=>assert.throws(()=>unpackBlend(Buffer.concat([frame('a'.repeat(60)),frame('b'.repeat(60))]),100),/memory limit/));
test('truncated zstd frame is rejected',()=>assert.throws(()=>unpackBlend(frame('BLENDER').subarray(0,-1)),/Truncated/));
