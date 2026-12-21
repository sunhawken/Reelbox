import { Decompress } from './fzstd.mjs';
import { Gunzip } from '../three/jsm/libs/fflate.module.js';

export const BLEND_INPUT_LIMIT = 640 * 1024 * 1024;
const RAW_LIMIT = 1024 * 1024 * 1024;
const sizeError = () => new Error('Blender scene exceeds the direct-import memory limit. Use Blender conversion on Windows and open the resulting GLB.');
// Stream in bounded pieces rather than asking the decoder for one huge
// allocation. Blender writes concatenated zstd frames, sometimes thousands.
export function unpackBlend(buf, limit = RAW_LIMIT) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (u8.length > BLEND_INPUT_LIMIT || u8.length > limit) throw sizeError();
  const zstd = u8[0] === 0x28 && u8[1] === 0xb5 && u8[2] === 0x2f && u8[3] === 0xfd;
  const gzip = u8[0] === 0x1f && u8[1] === 0x8b;
  if (!zstd && !gzip) return u8;
  // Refuse frames declaring unsafe windows before allocating them. Count the
  // known output sizes as well, when present, across concatenated frames.
  let knownSize=null;
  if (zstd) {
    const d = new DataView(u8.buffer,u8.byteOffset,u8.byteLength);
    let p=0, total=0, allKnown=true;
    const requireBytes=n=>{if(p+n>u8.length)throw Error('Truncated Blender compression frame')};
    while (p<u8.length) {
      requireBytes(4);const magic=d.getUint32(p,true);p+=4;
      if ((magic & 0xfffffff0)===0x184d2a50) {requireBytes(4);const n=d.getUint32(p,true);p+=4;requireBytes(n);p+=n;continue}
      if (magic!==0xfd2fb528)throw Error('Invalid Blender compression frame');
      requireBytes(1);const flags=u8[p++],single=!!(flags&32),fcs=flags>>6;
      if(!single){
        requireBytes(1);const w=u8[p++],base=2**(10+(w>>3));
        if(base+(base/8)*(w&7)>128*1024*1024)throw sizeError();
      }
      const dict=[0,1,2,4][flags&3],n=fcs?2**fcs:single?1:0;
      requireBytes(dict+n);p+=dict;
      let size=0;for(let i=0;i<n;i++)size+=u8[p+i]*2**(8*i);
      if(fcs===1)size+=256;p+=n;if(!n)allKnown=false;
      total+=size;if(total>limit||(single&&size>128*1024*1024))throw sizeError();
      let last=false;
      while(!last){
        requireBytes(3);const h=u8[p]|u8[p+1]<<8|u8[p+2]<<16;p+=3;
        last=!!(h&1);const type=(h>>1)&3,len=type===1?1:h>>3;
        if(type===3)throw Error('Invalid Blender compression block');
        requireBytes(len);p+=len;
      }
      if(flags&4){requireBytes(4);p+=4}
    }
    if(allKnown)knownSize=total;
  }
  const chunks=[];let total=0;const preallocated=knownSize==null?null:new Uint8Array(knownSize);
  const receive=chunk=>{const start=total;total+=chunk.length;if(total>limit)throw sizeError();if(preallocated){if(total>preallocated.length)throw Error('Invalid Blender frame size');preallocated.set(chunk,start)}else if(chunk.length)chunks.push(chunk)};
  const decoder=zstd?new Decompress(receive):new Gunzip(receive);
  const step=64*1024;
  for(let i=0;i<u8.length;i+=step)decoder.push(u8.subarray(i,Math.min(i+step,u8.length)),i+step>=u8.length);
  if(preallocated){if(total!==preallocated.length)throw Error('Invalid Blender frame size');return preallocated}
  const out=new Uint8Array(total);let p=0;for(const chunk of chunks){out.set(chunk,p);p+=chunk.length}return out;
}
