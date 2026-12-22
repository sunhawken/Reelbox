// Read-only Skyrim SE Havok 2010.2 packfile and spline reader.
// Format references: PyNifly docs/hkx_animation_format.md; BethesdaLibrary
// docs/file-formats/animations.md. Independent implementation, no Havok SDK.
const fail=m=>{throw Error(m)};
const max=(x,a,b)=>Math.min(b,Math.max(a,x));
const identity=[0,0,0,1];
function normalized(q){const l=Math.hypot(...q);return l>1e-8?q.map(x=>x/l):identity.slice()}
function pack(input){
 const bytes=input instanceof Uint8Array?input:new Uint8Array(input),dv=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),dec=new TextDecoder();
 const check=(p,n)=>{if(!Number.isSafeInteger(p)||p<0||n<0||p+n>bytes.length)fail('Truncated HKX')};
 const u=(p)=>{check(p,4);return dv.getUint32(p,true)},i=(p)=>{check(p,4);return dv.getInt32(p,true)},f=(p)=>{check(p,4);const x=dv.getFloat32(p,true);if(!Number.isFinite(x))fail('Invalid HKX float');return x};
 const str=(p,limit=256)=>{check(p,1);let e=p;while(e<bytes.length&&e-p<limit&&bytes[e])e++;return dec.decode(bytes.subarray(p,e))};
 if(bytes.length<208||bytes.length>32*1024*1024||u(0)!==0x57e0e057||u(4)!==0x10c0c010||u(12)!==8||bytes[16]!==8||bytes[17]!==1||u(20)!==3||!str(40).startsWith('hk_2010.2.0'))fail('Expected 64-bit Skyrim SE HKX (Havok 2010.2)');
 const sections=Array.from({length:3},(_,j)=>{const p=64+48*j;return {name:str(p,20),base:u(p+20),local:u(p+24),global:u(p+28),virt:u(p+32),end:u(p+36)}});
 const data=sections.find(s=>s.name==='__data__');if(!data||!(data.local<=data.global&&data.global<=data.virt&&data.virt<=data.end))fail('Invalid HKX sections');
 check(data.base,data.end);const pointers=new Map(),objects=[];
 for(let p=data.base+data.local;p+8<=data.base+data.global;p+=8){const a=u(p),b=u(p+4);if(a!==0xffffffff&&a<data.local&&b<data.local)pointers.set(data.base+a,data.base+b)}
 for(let p=data.base+data.global;p+12<=data.base+data.virt;p+=12){const a=u(p),section=sections[u(p+4)],b=u(p+8);if(a!==0xffffffff&&a<data.local&&section&&section.base+b<bytes.length)pointers.set(data.base+a,section.base+b)}
 for(let p=data.base+data.virt;p+12<=data.base+data.end;p+=12){const a=u(p),section=sections[u(p+4)],b=u(p+8);if(a!==0xffffffff&&a<data.local&&section)objects.push({p:data.base+a,type:str(section.base+b)})}
 const ptr=p=>pointers.get(p),array=(p,stride,cap=5000000)=>{const n=i(p+8),b=ptr(p);if(n<0||n>cap||(n&&!b))fail('Invalid HKX array');if(n)check(b,n*stride);return {p:b||0,n}};
 return {bytes,dv,u,i,f,str,check,ptr,array,objects};
}
export function readHkxSkeleton(input){
 const k=pack(input),candidates=k.objects.filter(o=>o.type==='hkaSkeleton').map(o=>({p:o.p,n:k.i(o.p+0x30)})).sort((a,b)=>b.n-a.n),s=candidates[0];
 if(!s||s.n<1||s.n>2048)fail('No compatible animation skeleton');
 const parents=k.array(s.p+0x18,2,2048),names=k.array(s.p+0x28,16,2048),poses=k.array(s.p+0x38,48,2048);
 if(parents.n!==names.n||poses.n!==names.n)fail('Inconsistent skeleton arrays');
 const bones=Array.from({length:names.n},(_,j)=>{const p=poses.p+48*j,parent=k.dv.getInt16(parents.p+2*j,true);if(parent>=j||parent< -1)fail('Unsupported skeleton hierarchy');return {name:k.str(k.ptr(names.p+j*16)),parent,position:[0,4,8].map(x=>k.f(p+x)),rotation:normalized([16,20,24,28].map(x=>k.f(p+x))),scale:[32,36,40].map(x=>k.f(p+x))}});
 return {name:k.str(k.ptr(s.p+0x10)),bones};
}
function stream(bytes,start,end){
 const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);let p=start;
 const take=n=>{if(p+n>end)fail('Truncated spline block');const q=p;p+=n;return q};
 return {get pos(){return p},align(n){take((n-p%n)%n)},u8(){return d.getUint8(take(1))},u16(){return d.getUint16(take(2),true)},f(){const v=d.getFloat32(take(4),true);if(!Number.isFinite(v))fail('Invalid spline scalar');return v}};
}
function header(r){const n=r.u16()+1,degree=r.u8();if(n<1||n>1024||degree>3||degree>=n)fail('Invalid spline degree/count');const knots=Array.from({length:n+degree+1},()=>r.u8());if(knots.some((v,i)=>i&&v<knots[i-1]))fail('Invalid spline knots');return {n,degree,knots}}
function scalarTrack(r,mask,quant,neutral){
 const active=mask&0x70,constant=[neutral,neutral,neutral],bounds=[];
 let h=null;if(active){h=header(r);r.align(4)}
 for(let a=0;a<3;a++){if(active&(16<<a))bounds[a]=[r.f(),r.f()];else if(mask&(1<<a))constant[a]=r.f()}
 if(!h)return {value:constant};
 if(quant>1)fail('Unsupported scalar quantization');
 const points=Array.from({length:h.n},()=>constant.map((v,i)=>bounds[i]?bounds[i][0]+(bounds[i][1]-bounds[i][0])*(quant?r.u16()/65535:r.u8()/255):v));
 return {...h,points};
}
function rotValue(r,q){
 if(q===5)return normalized([r.f(),r.f(),r.f(),r.f()]);
 let vals,omit,neg;
 if(q===1){const n=r.u16()+r.u16()*65536+r.u8()*4294967296;vals=[n%4096,Math.floor(n/4096)%4096,Math.floor(n/16777216)%4096].map(v=>(v-2047)*.000345436);omit=Math.floor(n/68719476736)%4;neg=Math.floor(n/274877906944)%2}
 else if(q===2){const a=r.u16(),b=r.u16(),c=r.u16();vals=[a,b,c].map(v=>((v&32767)-16383)*.000043161);omit=(a>>>15)|((b>>>14)&2);neg=c>>>15}
 else fail('Unsupported rotation quantization '+q);
 vals.splice(omit,0,Math.sqrt(Math.max(0,1-vals.reduce((s,x)=>s+x*x,0)))*(neg?-1:1));return normalized(vals)
}
function rotationTrack(r,mask,q){
 if(!mask)return {value:identity};const align=q===1?1:q===2?2:q===5?4:0;
 if(!align)fail('Unsupported rotation quantization '+q);
 if(!(mask&240)){r.align(align);return {value:rotValue(r,q)}}
 const h=header(r);r.align(align);const points=Array.from({length:h.n},()=>rotValue(r,q));return {...h,points}
}
// Evaluate clamped B-spline with de Boor interpolation (degree 0–3).
export function splineValue(track,time){
 if(track.value)return track.value;
 const {points,knots,degree:d,n}=track,t=max(time,knots[d],knots[n]);let span=n-1;
 if(t<knots[n]){span=d;while(span<n-1&&t>=knots[span+1])span++}
 const v=Array.from({length:d+1},(_,j)=>points[span-d+j].slice());
 for(let level=1;level<=d;level++)for(let j=d;j>=level;j--){const l=span-d+j,den=knots[l+d+1-level]-knots[l],a=den>0?(t-knots[l])/den:0;v[j]=v[j].map((x,c)=>v[j-1][c]*(1-a)+x*a)}
 return v[d];
}
export function readHkxAnimation(input){
 const k=pack(input),a=k.objects.find(o=>o.type==='hkaSplineCompressedAnimation')?.p,b=k.objects.find(o=>o.type==='hkaAnimationBinding')?.p;
 if(!a||!b)fail('Expected spline-compressed animation, not a behavior graph');
 const duration=k.f(a+0x14),tracks=k.i(a+0x18),floats=k.i(a+0x1c),frames=k.i(a+0x38),blocks=k.i(a+0x3c),maxFrames=k.i(a+0x40),maskSize=k.i(a+0x44),frameDuration=k.f(a+0x50);
 if(!(duration>0&&duration<600&&tracks>0&&tracks<=256&&frames>0&&frames<=20000&&blocks>0&&blocks<=128&&maxFrames>1&&maxFrames<=256&&maskSize>=tracks*4&&frameDuration>0)||floats!==0)fail('Unsupported HKX animation dimensions/float tracks');
 const mapping=k.array(b+0x20,2,256),indices=mapping.n?Array.from({length:mapping.n},(_,i)=>k.dv.getInt16(mapping.p+i*2,true)):Array.from({length:tracks},(_,i)=>i);
 if(indices.length!==tracks||indices.some(i=>i<0||i>2047)||new Set(indices).size!==tracks)fail('Invalid transform binding');
 const blendHint=k.i(b+0x40)&255;if(blendHint!==0&&blendHint!==1)fail('Unsupported animation blend mode');
 const offsets=k.array(a+0x58,4,128),data=k.array(a+0x98,1,32*1024*1024);if(offsets.n!==blocks||!data.n)fail('Missing compressed blocks');
 const decoded=[];
 for(let j=0;j<blocks;j++){
  const start=k.u(offsets.p+j*4),end=j+1<blocks?k.u(offsets.p+(j+1)*4):data.n;
  if(start+maskSize>end||end>data.n)fail('Invalid spline block bounds');
  const raw=k.bytes.subarray(data.p+start,data.p+end),r=stream(raw,maskSize,raw.length),row=[];
  for(let t=0;t<tracks;t++){const p=t*4,q=raw[p],position=scalarTrack(r,raw[p+1],q&3,0);r.align(4);const rotation=rotationTrack(r,raw[p+2],(q>>2)&15);r.align(4);const scale=scalarTrack(r,raw[p+3],q>>6,1);r.align(4);row.push({position,rotation,scale})}
  if(raw.length-r.pos>=16)fail('Unexpected trailing compressed data ('+(raw.length-r.pos)+' bytes)');
  decoded.push(row);
 }
 return {duration,frames,frameDuration,tracks,indices,blendHint,name:k.str(k.ptr(b+0x10)),sample(frame){const f=max(frame,0,frames-1),j=Math.min(decoded.length-1,Math.floor(f/(maxFrames-1))),t=f-j*(maxFrames-1);return decoded[j].map(x=>({position:splineValue(x.position,t),rotation:normalized(splineValue(x.rotation,t)),scale:splineValue(x.scale,t)}))}};
}
