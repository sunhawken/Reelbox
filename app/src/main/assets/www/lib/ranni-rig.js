// Ranni's authored character has four arms and three accessory rigs.
// Never apply these mappings to Nano or other characters.
import * as THREE from 'three';
const V=THREE.Vector3;
export const isRanniModel=model=>model?.character?.name==='RANNI'||model?.userData?.reelboxProfile==='ranni-2';
export const ranniName=o=>String(o?.userData?.name||o?.name||'');
export const boneKey=n=>String(n).toLowerCase().replace(/[^a-z0-9]/g,'');
const keyOf=o=>boneKey(ranniName(o));
const ancestry=(m,re)=>{for(let n=m;n;n=n.parent)if(re.test(ranniName(n)))return true;return false};
export const isRanniBody=m=>ancestry(m,/^ranni[ _.-]*8[._ -]?1.*combine/i);
export const isRanniStocking=m=>ancestry(m,/refined.*stockings/i);
export function ranniPrimary(meshes,skeletons){
  return meshes.find(isRanniBody)?.skeleton||skeletons.reduce((a,b)=>a.bones.length>=b.bones.length?a:b);
}
export function ranniBoneMap(bones){return new Map(bones.map(b=>[keyOf(b),b]));}
export const findRanniBone=(map,name)=>map.get(boneKey(name));
export function primaryPart(name) {
  const n=boneKey(name);
  let m=n.match(/^def(upperarm|forearm)([lr])(00[123])?$/);
  if(m)return (m[1]==='upperarm'?'upperArm':'forearm')+(m[3]==='002'||m[3]==='003'?'2':'')+'_'+m[2].toUpperCase();
  m=n.match(/^defhand([lr])(001)?$/);if(m)return 'hand'+(m[2]?'2':'')+'_'+m[1].toUpperCase();
  m=n.match(/^def(?:f)?(?:index|middle|ring|pinky|thumb|palm)\d*([lr])(001)?$/);if(m)return 'hand'+(m[2]?'2':'')+'_'+m[1].toUpperCase();
  m=n.match(/^def(thigh|shin|foot|toe|pelvis)([lr])(?:001)?$/);
  if(m)return m[1]==='pelvis'?'pelvis':(m[1]==='toe'?'foot':m[1])+'_'+m[2].toUpperCase();
  m=n.match(/^defspine(00[1-7])?$/);
  if(m)return ['pelvis','pelvis','spine','spine','chest','neck','neck','head'][m[1]?Number(m[1]):0];
  if(n==='pelvis'||n==='root'||n==='static')return 'pelvis';
  if(n==='head')return 'head';
  if(n.startsWith('neck'))return 'neck';
  if(/^defshoulder/.test(n))return n.endsWith('001')?'spine':'chest';
  return null;
}
export function ranniJoints(J,found,primary,headOf,tailOf) {
  const map=ranniBoneMap(primary.bones);
  const put=(label,name)=>{const b=findRanniBone(map,name);if(b){J[label]=headOf(b);found[label]=b.name}return b};
  // Use the actual deform-chain pivots rather than overlapping controller bones.
  put('hips','DEF-spine');put('spine','DEF-spine.002');put('chest','DEF-spine.004');
  put('neck','DEF-spine.005');const head=put('head','DEF-spine.007');
  if(head){const t=tailOf(head);if(t&&t.distanceTo(J.head)>.07)J.headTop=t;else J.headTop=J.head.clone().add(new V(0,.17,0));}
  for(const s of ['L','R']){
    for(const [label,bone] of [['shoulder','upper_arm'],['elbow','forearm'],['wrist','hand'],['hip','thigh'],['knee','shin'],['ankle','foot'],['toe','toe']])put(label+'_'+s,'DEF-'+bone+'.'+s);
    for(const [label,bone,suffix] of [['shoulder2','upper_arm','002'],['elbow2','forearm','002'],['wrist2','hand','001']])put(label+'_'+s,'DEF-'+bone+'.'+s+'.'+suffix);
    for(const lower of [false,true]){
      const w=(lower?'wrist2_':'wrist_')+s, end=(lower?'handEnd2_':'handEnd_')+s;
      const tip=findRanniBone(map,'DEF-f_middle.03.'+s+(lower?'.001':''));
      if(tip&&J[w])J[end]=tailOf(tip)||headOf(tip);
    }
    const toe=findRanniBone(map,'DEF-toe.'+s);
    if(toe&&J['toe_'+s])J['toeEnd_'+s]=tailOf(toe)||J['toe_'+s].clone().addScaledVector(J['toe_'+s].clone().sub(J['ankle_'+s]),.45);
  }
}
export function ranniAssignments(poser,primary){
  const main=new Set(primary.bones),map=poser.assign,segs=poser.segs;
  // Resolve weighted bones explicitly and keep children with their authored
  // deformation chain (including fingers/face and rigid attachments).
  const resolved=new Map();
  const classify=b=>{
    if(resolved.has(b))return resolved.get(b);
    const n=ranniName(b),k=keyOf(b);let part=primaryPart(n);
    if(!part&&b.parent?.isBone&&main.has(b.parent))part=classify(b.parent);
    if(!part)part=map.get(b)?.name||'pelvis';
    resolved.set(b,part);return part;
  };
  for(const b of primary.bones){
    let part=classify(b);
    if(segs.has(part))map.set(b,segs.get(part));
  }
  for(const sk of poser.skeletons){
    if(sk===primary)continue;
    const mesh=poser.meshes.find(m=>m.skeleton===sk),label=[ranniName(mesh),ranniName(mesh?.parent),ranniName(mesh?.parent?.parent)].join(' ');
    for(const b of sk.bones){
      let part;
      if(/ghost|hair/i.test(label))part='head';
      else if(/mant|cape/i.test(label)){
        const n=ranniName(b).toLowerCase();
        const s=/left/.test(n)?'L':/right/.test(n)?'R':null;
        // The cape is grounded at its shoulders; its long hanging chains
        // must not independently follow the knees or wrists.
        part=/arm .*shoulder/.test(n)&&s?'chest':/mant .* 2[abcd]/.test(n)&&s?'upperArm_'+s:'chest';
      }
      if(part&&segs.has(part))map.set(b,segs.get(part));
    }
  }
}
export function ranniBodyHeight(poser,primary){
  const bodies=poser.meshes.filter(m=>m.skeleton===primary&&isRanniBody(m));
  if(!bodies.length)return poser.H;
  let low=Infinity,high=-Infinity;const v=new V();
  for(const body of bodies){const pos=body.geometry.attributes.position,mat=new THREE.Matrix4().multiplyMatrices(poser.toModel,body.matrixWorld);
  for(let i=0;i<pos.count;i++){const y=v.fromBufferAttribute(pos,i).applyMatrix4(mat).y;low=Math.min(low,y);high=Math.max(high,y)}}
  return Number.isFinite(high-low)&&high>low?high-low:poser.H;
}
export function ranniPhysicsSettings(saved,soft,phys){
  return {soft:{...soft,thigh:.65,glute:.65,ripple:.6,compress:.35,shade:1,exag:1,...saved?.soft},
    phys:{...phys,on:true,amount:.7,weight:.1,...saved?.phys,groups:{...phys.groups,nyl:true,...saved?.phys?.groups}}};
}

export function ranniFootSamples(poser){
  const bodies=poser.meshes.filter(isRanniBody);if(!bodies.length)return null;
  const v=new V(),buckets={L:[],R:[]};let low=Infinity;
  for(const body of bodies){const {position,skinIndex,skinWeight}=body.geometry.attributes;const matrix=new THREE.Matrix4().multiplyMatrices(poser.toModel,body.matrixWorld);
  for(let i=0;i<position.count;i++){
    v.fromBufferAttribute(position,i).applyMatrix4(matrix);low=Math.min(low,v.y);
    let side=null,w=0;for(let j=0;j<4;j++){
      const b=body.skeleton.bones[skinIndex.getComponent(i,j)],a=primaryPart(ranniName(b)),weight=skinWeight.getComponent(i,j);
      if(a?.startsWith('foot_')&&weight>w){side=a.slice(-1);w=weight}
    }
    if(side&&w>.25)buckets[side].push(v.clone());
  }}
  for(const side of ['L','R']){
    const rows=buckets[side].filter(v=>v.y<low+.105*poser.H);
    const unique=new Map(),cell=.008*poser.H;
    for(const v of rows){const k=[Math.floor(v.x/cell),Math.floor(v.z/cell)].join(',');if(!unique.has(k)||unique.get(k).y>v.y)unique.set(k,v)}
    buckets[side]=[...unique.values()];
  }
  return buckets.L.length&&buckets.R.length?{low,points:buckets}:null;
}
