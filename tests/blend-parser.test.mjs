import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseBlend} from '../app/src/main/assets/www/lib/blend-parse.js';

// Tiny synthetic SDNA: two objects, addressed beyond JS safe integer precision.
// Tests the header & pointer format without committing any third-party asset.
function fixture(modern) {
  const header=Buffer.from(modern?'BLENDER17-01v0501':'BLENDER-v403');
  const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b};
  const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b};
  const align=b=>Buffer.concat([b,Buffer.alloc((4-b.length%4)%4)]);
  const strings=(tag,items)=>align(Buffer.concat([Buffer.from(tag),u32(items.length),Buffer.from(items.join('\0')+'\0')]));
  const dna=Buffer.concat([
    Buffer.from('SDNA'),strings('NAME',['name[66]','id','type','*data']),
    strings('TYPE',['char','short','ID','Object','void']),
    align(Buffer.concat([Buffer.from('TLEN'),...([1,2,66,76,0].map(u16))])),
    Buffer.from('STRC'),u32(2),u16(2),u16(1),u16(0),u16(0),
    u16(3),u16(3),u16(2),u16(1),u16(1),u16(2),u16(4),u16(3)
  ]);
  const block=(code,ptr,n,sdna=0)=>{
    const h=Buffer.alloc(modern?32:24);h.write(code);
    if(modern){h.writeUInt32LE(sdna,4);h.writeBigUInt64LE(ptr,8);h.writeBigUInt64LE(BigInt(n.length),16);h.writeUInt32LE(1,24)}
    else{h.writeUInt32LE(n.length,4);h.writeBigUInt64LE(ptr,8);h.writeUInt32LE(sdna,16);h.writeUInt32LE(1,20)}
    return Buffer.concat([h,n]);
  };
  const object=(name,next)=>{const out=Buffer.alloc(76);out.write('OB'+name);out.writeUInt16LE(1,66);out.writeBigUInt64LE(next,68);return out};
  const a=0x7000000000000001n,b=0x7000000000000002n;
  return Buffer.concat([header,block('OB',a,object('one',b),1),block('OB',b,object('two',a),1),block('DNA1',3n,dna),block('ENDB',0n,Buffer.alloc(0))]);
}
for (const modern of [false,true]) test((modern?'5.x':'legacy')+' header and exact 64-bit pointers',()=>{
  const parsed=parseBlend(fixture(modern));
  assert.equal(parsed.version,modern?501:403);
  assert.equal(parsed.objects.length,2);
  assert.equal(parsed.view(parsed.objects[0].data).name,'two');
  assert.equal(parsed.view(parsed.objects[1].data).name,'one');
});
test('truncated modern block is rejected',()=>assert.throws(()=>parseBlend(fixture(true).subarray(0,40)),/DNA/));
