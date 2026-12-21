// Memory-bounded one-pass direct reader for the supplied Ranni 2.0 Blender 5.1
// layout. Never executes Blender scripts or reads the entire original file.
// The kept data is an in-memory *viewer subset*, not an editable .blend.
import {Decompress} from './fzstd.mjs';

const TEXT = new TextDecoder(), MiB=1048576;
const RIGS=new Set(['Ranni 8.1','Ranni Hair','Ranni Mant','Ranni Ghost Face Rig']);
const MESHES=new Set(['3DL_Valentina_Brows Mesh','BS Eyelashes','Genesis 8.1 Female Tear Mesh','RN lashes Mesh',
  'Ranni 8.1  Both Futa/Normal Combine (For alter rendering)','Ranni Ghost Face','Ranni Ghost Hair',
  'Ranni Hair Mesh','Ranni Hat','Ranni Head pattern','Ranni Mant Mesh','Ranni Ring',
  'Refined Lingerie II Stockings for Genesis 8 Mesh']);
const FACIAL=/^(Basic|Basis|facs_cbs_EyeBlink(?:Left|Right)_div2|facs_bs_Mouth(?:Smile|Frown)(?:Left|Right)_div2|facs_BrowDown(?:Left|Right)|facs_cbs_JawOpen_div2|Eye Close|Smile 1|Mouth Open 1|Frow 1|Shaft Forward|Shaft Back|Dick Detail [123])$/;
const FILE_HEADER='BLENDER17-01v0501';
const ptr=(a,i)=>new DataView(a.buffer,a.byteOffset,a.byteLength).getBigUint64(i,true);
const int=(a,i)=>new DataView(a.buffer,a.byteOffset,a.byteLength).getInt32(i,true);
const str=(a,off,n)=>{const b=a.subarray(off,off+n),end=b.indexOf(0);return TEXT.decode(end<0?b:b.subarray(0,end))};
const code=a=>str(a,0,4);
const limitError=()=>Error('This Blender file exceeds the direct mobile import budget. Try the portable GLB instead.');
export const isRanniFilename=name=>/ranni.*(?:2[._ -]?0|thicc).*\.blend$/i.test(name||'');

export function createRanniCompactor({maxBytes=180*MiB,maxImageBytes=80*MiB,resizeImage=null,progress=()=>{}}={}){
  // The 5.1 layout below is checked against the original file's SDNA at EOF.
  // A different layout is rejected rather than misreading arbitrary offsets.
  const meshes=new Set(),rigs=new Set(),mats=new Set(),images=new Set(),keys=new Set();
  let group='',selected=false,rawRefs=new Set(),matRef=0n,header=new Uint8Array(17),got=0,fileHead=false,body=null,
    blockLength=0,bodyAt=0,keep=false,kind='',done=false,read=0,retained=0,count=0,dna=null;
  let chosenMeshes=0,chosenRigs=0,chosenImages=0,imageName=''; const breakdown={};
  // Chunked output prevents hundreds of thousands of per-weight Uint8Array
  // objects and bounds memory. Even discarded blocks are validated.
  const pages=[],imageBlocks=[],pending=[];let endBlock=null,imageStored=0;let page=new Uint8Array(1*MiB),used=0;
  function append(a){
    if(retained+a.length>maxBytes)throw limitError();
    retained+=a.length;let p=0;
    while(p<a.length){const n=Math.min(a.length-p,page.length-used);page.set(a.subarray(p,p+n),used);used+=n;p+=n;
      if(used===page.length){pages.push(page);page=new Uint8Array(1*MiB);used=0}
    }
  }
  function collectMats(a){if(a.length%8!==0||a.length>65536)return;for(let i=0;i<a.length;i+=8){const v=ptr(a,i);if(v)mats.add(v)}}
  function start(){
    const v=new DataView(header.buffer);kind=code(header);const len=v.getBigUint64(16,true);
    if(len>BigInt(256*MiB))throw limitError();
    blockLength=Number(len);bodyAt=0;const sdna=v.getInt32(4,true),old=v.getBigUint64(8,true);
    if(kind==='ENDB'){done=true;endBlock=header.slice();return}
    if(kind!=='DATA'){
      group=kind;selected=false;rawRefs=new Set();matRef=0n;
      keep=kind==='DNA1'||kind==='OB'||kind==='ME'&&meshes.has(old)||kind==='AR'&&rigs.has(old)||kind==='KE'&&keys.has(old)||kind==='MA'&&mats.has(old)||kind==='IM'&&images.has(old);
    }else{
      keep=selected&&(
        group==='OB'&&(sdna>=350&&sdna<=413&&sdna!==410&&sdna!==411||sdna===420||sdna===0&&rawRefs.has(old))||
        group==='ME'&&(sdna===0||[73,74,75,160,330,331,686].includes(sdna))||
        group==='AR'&&sdna===62||
        group==='KE'&&(sdna===243||sdna===0&&rawRefs.has(old))||
        group==='MA'&&(sdna===0&&blockLength<=65536||sdna>=466&&sdna<=479||[531,562,563].includes(sdna))||
        group==='IM'&&([238,696].includes(sdna)||sdna===0&&blockLength<=maxImageBytes)
      );
    }
    if(keep){if(blockLength>Math.min(maxBytes,80*MiB))throw limitError();body=new Uint8Array(blockLength)}else body=null;
    if(!blockLength)finish();
  }
  function finish(){
    const sdna=int(header,4),old=ptr(header,8);
    if(keep&&body){
      if(kind==='OB'){
        const name=str(body,40,258).slice(2),type=new DataView(body.buffer).getInt16(416,true);
        selected=(type===1&&MESHES.has(name))||(type===25&&RIGS.has(name));
        if(selected){const target=ptr(body,552);if(type===1){meshes.add(target);chosenMeshes++}else{rigs.add(target);chosenRigs++}
          matRef=ptr(body,712);rawRefs.add(matRef);rawRefs.add(ptr(body,720))}
        keep=selected;
      }else if(kind==='ME'){
        selected=true;matRef=ptr(body,424);rawRefs.add(matRef);const key=ptr(body,416);if(key)keys.add(key);
      }else if(kind==='AR'||kind==='KE'||kind==='MA'||kind==='IM'){
        selected=true;if(kind==='IM'){chosenImages++;imageName=str(body,40,258).slice(2)}
      }else if(kind==='DNA1'){dna=body.slice()}
      else if(kind==='DATA'){
        if((group==='OB'||group==='ME')&&old===matRef)collectMats(body);
        if(group==='KE'&&sdna===243){
          const label=str(body,48,64),value=new DataView(body.buffer).getFloat32(20,true);
          if(FACIAL.test(label)||Math.abs(value)>1e-5)rawRefs.add(ptr(body,40));
        }
        if(group==='MA'&&sdna===468&&str(body,120,64)==='ShaderNodeTexImage'){
          const id=ptr(body,216);if(id)images.add(id);
        }
      }
      if(keep){
        if(group==='IM'){
          const entry={h:header.slice(),b:body};imageBlocks.push(entry);
          // Image payloads can be tens of MiB. Decode one at a time in the
          // worker, then store a smaller texture before continuing.
          if(resizeImage&&kind==='DATA'&&sdna===0&&body.length>8192){
            const currentImage=imageName;
            pending.push(async()=>{
              try{const small=await resizeImage(entry.b,currentImage);if(small?.length){entry.b=small;new DataView(entry.h.buffer).setBigUint64(16,BigInt(small.length),true)}
                else if(entry.b.length>2*MiB)entry.b=new Uint8Array();
              }catch(_){if(entry.b.length>2*MiB)entry.b=new Uint8Array()}
              new DataView(entry.h.buffer).setBigUint64(16,BigInt(entry.b.length),true);
              imageStored+=entry.h.length+entry.b.length;if(retained+imageStored>maxBytes)throw limitError();
            });
          }else{imageStored+=entry.h.length+entry.b.length;if(retained+imageStored>maxBytes)throw limitError()}
        }else{append(header);append(body)}
        count++;breakdown[group]=(breakdown[group]||0)+header.length+body.length;
      }
    }
    body=null;bodyAt=0;blockLength=0;got=0;keep=false;
  }
  function push(chunk){
    if(done)return;
    read+=chunk.length;if(read>3*1024*MiB)throw limitError();
    let at=0;
    while(at<chunk.length&&!done){
      if(!fileHead){const n=Math.min(chunk.length-at,17-got);header.set(chunk.subarray(at,at+n),got);got+=n;at+=n;if(got<17)continue;
        if(str(header,0,17)!==FILE_HEADER)throw Error('The mobile importer expects the Ranni Blender 5.1 file.');
        append(header);header=new Uint8Array(32);fileHead=true;got=0;continue;
      }
      if(got<32){const n=Math.min(chunk.length-at,32-got);header.set(chunk.subarray(at,at+n),got);got+=n;at+=n;if(got<32)continue;start();if(done||got===0)continue}
      const n=Math.min(chunk.length-at,blockLength-bodyAt);
      if(body)body.set(chunk.subarray(at,at+n),bodyAt);
      bodyAt+=n;at+=n;if(bodyAt===blockLength)finish();
    }
    progress(read,retained);
  }
  async function drain(){while(pending.length)await pending.shift()()}
  async function close(){
    await drain();
    if(!done||!dna||chosenMeshes<10||chosenRigs!==4)throw Error('This is not the supported Ranni 2.0 character scene, or its file is incomplete.');
    const digest=await crypto.subtle.digest('SHA-256',dna);
    const hash=[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');
    if(hash!=='2941b77090de06aa18f1864d74c3ff1c091bdb78fc5eff7404a53c28db611d17')throw Error('Unsupported Blender 5.1 schema; direct Ranni import stopped.');
    for(const entry of imageBlocks){append(entry.h);append(entry.b);entry.b=null}imageBlocks.length=0;append(endBlock);
    const result=new Uint8Array(retained);let p=0;for(const b of pages){result.set(b,p);p+=b.length}
    result.set(page.subarray(0,used),p);pages.length=0;page=null;
    return {bytes:result,stats:{read,retained,count,chosenMeshes,chosenRigs,chosenImages,breakdown}};
  }
  return {push,close,drain};
}

export async function streamRanni(stream,options={}){
  const comp=createRanniCompactor(options),reader=stream.getReader();let decoder=null,kind=null,seen=0,prefix=new Uint8Array();
  try{
    for(;;){
      let {value,done}=await reader.read();if(done)break;
      if(!value?.length)continue;
      seen+=value.length;if(seen>2*1024*MiB)throw limitError();
      if(kind===null){
        if(prefix.length){const joined=new Uint8Array(prefix.length+value.length);joined.set(prefix);joined.set(value,prefix.length);value=joined;prefix=new Uint8Array()}
        if(value.length<4){prefix=value.slice();continue}
        kind=value[0]===0x28&&value[1]===0xb5&&value[2]===0x2f&&value[3]===0xfd?'zstd':'raw';
        if(kind==='zstd')decoder=new Decompress(data=>comp.push(data),128*MiB);
      }
      if(decoder){for(let p=0;p<value.length;p+=65536)decoder.push(value.subarray(p,p+65536),false)}
      else comp.push(value);
      await comp.drain();
    }
    if(decoder)decoder.push(new Uint8Array(),true);
    await comp.drain();
    return await comp.close();
  }finally{reader.releaseLock()}
}
