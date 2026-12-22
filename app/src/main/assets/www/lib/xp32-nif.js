// Reader for Skyrim SE Gamebryo 20.2.0.7 BSTriShape-era skeletons.
// Non-node blocks (including Havok data) are deliberately not executed.
import * as THREE from 'three';
const V=THREE.Vector3,M=THREE.Matrix4;
const norm=s=>String(s||'').replace(/\[[^\]]*\]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function readNifSkeleton(buffer){
 const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),decoder=new TextDecoder();
 if(bytes.length>16*1024*1024)throw Error('NIF skeleton exceeds 16 MB');
 let p=0;const eol=bytes.indexOf(10);if(eol<0||eol>200||!decoder.decode(bytes.subarray(0,eol)).includes('File Format'))throw Error('Not a Gamebryo NIF');
 p=eol+1;let limit=bytes.length;
 const ensure=n=>{if(!Number.isSafeInteger(n)||n<0||p+n>limit)throw Error('Truncated NIF')};
 const u8=()=>{ensure(1);return view.getUint8(p++)},u16=()=>{ensure(2);const v=view.getUint16(p,true);p+=2;return v},u32=()=>{ensure(4);const v=view.getUint32(p,true);p+=4;return v},f32=()=>{ensure(4);const v=view.getFloat32(p,true);p+=4;if(!Number.isFinite(v))throw Error('Invalid NIF transform');return v};
 const str=n=>{ensure(n);const s=decoder.decode(bytes.subarray(p,p+n)).replace(/\0+$/,'');p+=n;return s};
 if(u32()!==0x14020007||u8()!==1||u32()!==12)throw Error('Expected little-endian Skyrim NIF 20.2.0.7');
 const count=u32(),bs=u32();if(count<1||count>50000||![83,100].includes(bs))throw Error('Unsupported Bethesda NIF version');
 for(let i=0;i<3;i++)str(u8());
 const nt=u16();if(nt<1||nt>1000)throw Error('Invalid NIF block types');
 const types=Array.from({length:nt},()=>str(u32())),indices=Array.from({length:count},()=>u16()),sizes=Array.from({length:count},()=>u32());
 const ns=u32(),maxString=u32();if(ns>100000||maxString>65536)throw Error('Invalid NIF strings');
 const strings=Array.from({length:ns},()=>str(u32())),groups=u32();if(groups>count)throw Error('Invalid NIF groups');ensure(groups*4);p+=groups*4;
 const nodes=new Map();
 for(let i=0;i<count;i++){
  const end=p+sizes[i];if(end>bytes.length||indices[i]>=types.length)throw Error('Invalid NIF block bounds');
  const type=types[indices[i]];
  if(type==='NiNode'||type==='BSFadeNode'){
   limit=end;const name=strings[u32()]||'',extra=u32();ensure(extra*4);p+=extra*4;u32();u32();
   const x=f32(),y=f32(),z=f32(),r=Array.from({length:9},f32),s=f32();u32();
   if(!(s>0))throw Error('Invalid NIF node scale');
   const local=new M().set(r[0]*s,r[1]*s,r[2]*s,x,r[3]*s,r[4]*s,r[5]*s,y,r[6]*s,r[7]*s,r[8]*s,z,0,0,0,1);
   const nc=u32();if(nc>count)throw Error('Invalid node children');const children=Array.from({length:nc},()=>u32());
   nodes.set(i,{id:i,name,local,children,parent:null,world:null});
  }
  p=end;limit=bytes.length;
 }
 for(const n of nodes.values())for(const id of n.children){const child=nodes.get(id);if(child){if(child.parent!==null&&child.parent!==n.id)throw Error('Multiple NIF parents');child.parent=n.id}}
 const visiting=new Set();function resolve(n,depth=0){if(n.world)return n.world;if(depth>256||visiting.has(n.id))throw Error('Cyclic NIF hierarchy');visiting.add(n.id);const parent=nodes.get(n.parent);n.world=parent?new M().multiplyMatrices(resolve(parent,depth+1),n.local):n.local.clone();visiting.delete(n.id);return n.world}
 for(const n of nodes.values())resolve(n);
 if(!nodes.size)throw Error('No skeleton nodes found');return {nodes,version:bs};
}
const p=n=>new V().setFromMatrixPosition(n.world);
export function alignXP32ToRanni(nif,poser){
 if(!poser?.ok||!poser.ranni)throw Error('Open Ranni before using XP32');
 const src=new Map();for(const n of nif.nodes.values())if(!src.has(norm(n.name)))src.set(norm(n.name),n);
 const get=name=>src.get(norm(name)),primary=poser.primary?.bones||poser.bones,byName=new Map(primary.map(b=>[b.name,b])),byKey=new Map(primary.map(b=>[norm(b.userData?.name||b.name),b]));
 const pairs=[],mapped=new Map(),axes=new Map();
 function put(source,target){const n=get(source);if(n&&target&&poser.rest.has(target)&&!mapped.has(n.id)){const record={source:n,target};pairs.push(record);mapped.set(n.id,record);return record}}
 const target=k=>byName.get(poser.found[k]);
 for(const [source,k] of [['NPC Pelvis','hips'],['NPC Spine','spine'],['NPC Spine2','chest'],['NPC Neck','neck'],['NPC Head','head']])put(source,target(k));
 for(const side of ['L','R']){
  for(const [source,k] of [['UpperArm','shoulder'],['Forearm','elbow'],['Hand','wrist'],['Thigh','hip'],['Calf','knee'],['Foot','ankle'],['Toe0','toe']])put('NPC '+side+' '+source,target(k+'_'+side));
  const b=byKey.get('pectoral'+side.toLowerCase())||byKey.get('defpectoral'+side.toLowerCase());put('NPC '+side+' Breast',b);
 }
 const L=get('NPC L UpperArm'),R=get('NPC R UpperArm'),hips=get('NPC Pelvis'),neck=get('NPC Neck');
 if(![L,R,hips,neck].every(Boolean))throw Error('XP32 torso landmarks are incomplete');
 const left=p(L).sub(p(R)).normalize(),up=p(neck).sub(p(hips)).projectOnPlane(left).normalize(),front=left.clone().cross(up).normalize();
 if(left.lengthSq()<.9||up.lengthSq()<.9||front.lengthSq()<.9)throw Error('Invalid XP32 anatomical basis');
 for(const side of ['L','R']){
  const source=get('NPC '+side+' Breast'),tip=get('NPC '+side+' Breast01'),b=source&&mapped.get(source.id)?.target;
  if(!source||!tip||!b)continue;
  const dir=p(tip).sub(p(source)).normalize(),B=poser.basis;
  if(dir.lengthSq()<.9)continue;
  const modelDir=new V().addScaledVector(B.left,dir.dot(left)).addScaledVector(B.up,dir.dot(up)).addScaledVector(B.fwd,dir.dot(front));
  // Align axes in bind space, retaining the actual Ranni joint pivot and length.
  const axis=modelDir.transformDirection(new M().copy(poser.rest.get(b)).invert());
  if(axis.lengthSq()>.9)axes.set(b,axis);
 }
 if(axes.size!==2)throw Error('XP32 or Ranni pectoral pair missing');
 const edges=[];for(const row of pairs){let par=row.source.parent;while(par!==null&&par!==undefined){const parent=mapped.get(par);if(parent){edges.push([parent.target,row.target]);break}par=nif.nodes.get(par)?.parent}}
 return {pairs,axes,edges,sourceCount:nif.nodes.size};
}
export function createXP32Overlay(alignment){
 const {edges}=alignment,g=new THREE.BufferGeometry(),a=new THREE.Float32BufferAttribute(new Float32Array(edges.length*6),3);a.setUsage(THREE.DynamicDrawUsage);g.setAttribute('position',a);
 const overlay=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0x7ee8fa,depthTest:false,transparent:true,opacity:.9}));overlay.frustumCulled=false;overlay.renderOrder=1000;overlay.visible=false;
 const point=new V();overlay.userData.refresh=()=>{let i=0;for(const pair of edges)for(const bone of pair){point.setFromMatrixPosition(bone.matrixWorld);a.setXYZ(i++,point.x,point.y,point.z)}a.needsUpdate=true};
 return overlay;
}
