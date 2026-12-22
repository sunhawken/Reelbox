// Profile for the local Ranni 2.0 conversion. Metadata is stored in standard
// glTF extras; older GLBs still work through the source rig-name fallback.
export const MORPH_GROUPS = [
  ['blinkL','Blink morph · left',['Ranni Blink Left']],
  ['blinkR','Blink morph · right',['Ranni Blink Right']],
  ['smile','Smile morph',['Ranni Smile Left','Ranni Smile Right']],
  ['frown','Frown morph',['Ranni Frown Left','Ranni Frown Right']],
  ['brow','Lower brows',['Ranni Brow Down Left','Ranni Brow Down Right']],
  ['jaw','Jaw morph',['Ranni Jaw Open']],
  ['ghostBlink','Ghost blink',['Ghost Blink']],
  ['ghostSmile','Ghost smile',['Ghost Smile']],
  ['ghostFrown','Ghost frown',['Ghost Frown']],
  ['ghostJaw','Ghost jaw morph',['Ghost Jaw Open']],
];
export const BODY_VARIANTS=[
  ['Ranni Shape Variant 1','Variant 1'],['Ranni Shape Variant 2','Variant 2'],['Ranni Shape Variant 3','Variant 3'],
  ['Ranni Shape Forward','Forward alignment'],['Ranni Shape Back','Back alignment']
];
export function setRanniVariant(profile,name){
  for(const [key] of BODY_VARIANTS)for(const target of profile.morphs?.get(key)||[])
    target.mesh.morphTargetInfluences[target.index]=key===name?1:target.base;
}
const GROUPS=new Set(['Ghost accessories','Hat','Cape','Hair','Ring','Lashes / brows','Face markings']);
const RIG=/^Ranni[ _]8[._]?1$/i;
export const originalName=o=>o?.userData?.name||o?.name||'';
export function ranniPart(o){
  for(let n=o;n;n=n.parent){
    const tagged=n.userData?.reelboxPart;
    if(GROUPS.has(tagged))return tagged;
    const s=originalName(n);
    if(/ghost/i.test(s))return 'Ghost accessories';
    if(/\bhat\b|_hat/i.test(s))return 'Hat';
    if(/mant|cape/i.test(s))return 'Cape';
    if(/hair/i.test(s))return 'Hair';
    if(/\bring\b|_ring/i.test(s))return 'Ring';
    if(/lash|brow/i.test(s))return 'Lashes / brows';
    if(/head[ _]pattern/i.test(s))return 'Face markings';
  }
  return null;
}
export function prepareRanni(model){
  if(model.character)return model.character;
  let found=false;
  model.traverse(o=>{if(o.userData?.reelboxProfile==='ranni-2'||RIG.test(originalName(o)))found=true});
  if(!found)return null;
  const materials=new Set();
  model.traverse(o=>{
    if(!o.isMesh)return;
    for(const m of Array.isArray(o.material)?o.material:[o.material])if(m)materials.add(m);
  });
  // The source's DAZ ray-clip/transparent shader group is not representable
  // in glTF. If the exporter has reduced it to an opaque shell, prevent
  // that shell from hiding the actual textured iris. Leave already-exported
  // transparent materials alone.
  for(const m of materials){
    if(!/^(cornea|eyemoisture|tear)(?:[-_.\d]|$)/i.test(m.name||''))continue;
    if(!m.transparent && !(m.transmission>0)){
      m.transparent=true;m.opacity=.10;m.depthWrite=false;
      if('metalness'in m)m.metalness=0;
      if('roughness'in m)m.roughness=.15;
      m.needsUpdate=true;
    }else if(m.transparent)m.depthWrite=false;
  }
  const profile={name:'RANNI',poses:{},setLook:()=>{},morphs:new Map()};
  model.traverse(o=>{
    if(!o.isMesh||!o.morphTargetDictionary||!o.morphTargetInfluences)return;
    for(const [name,index] of Object.entries(o.morphTargetDictionary)){
      if(!MORPH_GROUPS.some(([, ,names])=>names.includes(name))&&!BODY_VARIANTS.some(([key])=>key===name))continue;
      if(!Number.isInteger(index)||index<0||index>=o.morphTargetInfluences.length)continue;
      if(!profile.morphs.has(name))profile.morphs.set(name,[]);
      profile.morphs.get(name).push({mesh:o,index,base:o.morphTargetInfluences[index]||0});
    }
  });
  model.character=profile;
  return profile;
}
// Blend each user-controlled expression on top of the saved shape. The
// converter's deltas start from the saved frame, not from a generic face.
// A frame-safe, asymmetric blink: close quickly, briefly reach full
// closure, and reopen more slowly. Deterministic interval variation avoids
// a mechanical fixed rhythm. Full closure is rendered at least once.
export function makeBlinkClock(){
 let phase='rest',elapsed=0,interval=.9,count=0,double=false;
 const smooth=x=>{const t=Math.max(0,Math.min(1,x));return t*t*(3-2*t)};
 return {reset(){phase='rest';elapsed=0;interval=.9;count=0;double=false},step(dt){
  elapsed+=Math.max(0,Math.min(.25,dt||0));
  if(phase==='rest'){
   if(elapsed>=interval){phase='close';elapsed=0}
   return 0;
  }
  if(phase==='close'){
   if(elapsed>=.09){phase='hold';elapsed=0;return 1}
   return smooth(elapsed/.09);
  }
  if(phase==='hold'){
   if(elapsed>=.065){phase='open';elapsed=0}
   return 1;
  }
  if(elapsed<.145)return 1-smooth(elapsed/.145);
  phase='rest';elapsed=0;
  if(!double&&++count%5===0){double=true;interval=.18}
  else{double=false;interval=2.65+((count*1.618)%1)*2.0}
  return 0;
 }};
}
export function makeRanniExpressions(profile,rig=null){
  const available=MORPH_GROUPS.filter(([id,,names])=>names.some(n=>profile.morphs?.has(n))||(id==='blinkL'&&rig?.sides.has('L'))||(id==='blinkR'&&rig?.sides.has('R')));
  const values=new Map(available.map(([id])=>[id,0]));
  const clock=makeBlinkClock(),saved=new Map();let auto=false,pulse=0,live=null;
  const restore=()=>{
    rig?.restore();
    for(const [t,s] of saved)if(t.mesh.morphTargetInfluences[t.index]===s.after)t.mesh.morphTargetInfluences[t.index]=s.base;
    saved.clear();
  };
  const write=(name,weight)=>{
    for(const t of profile.morphs.get(name)||[]){
      if(weight<=0)continue;
      const old=t.mesh.morphTargetInfluences[t.index],base=Math.max(t.base,old),after=base+(1-base)*weight;
      saved.set(t,{base:old,after});t.mesh.morphTargetInfluences[t.index]=after;
    }
  };
  const apply=dt=>{
    restore();
    if(auto&&dt>0)pulse=clock.step(dt);
    else if(!auto)pulse=0;
    let left=0,right=0;
    for(const [id,,names] of available){
      const blink=/^blink[LR]$/.test(id),detected=live?(id==='ghostBlink'?Math.max(live.blinkL,live.blinkR):id==='ghostJaw'?live.jaw:live[id]):null,w=Math.max(values.get(id)||0,Number.isFinite(detected)?detected:blink||id==='ghostBlink'?pulse:0);
      if(id==='blinkL')left=w;if(id==='blinkR')right=w;
      // The original facs_cbs shape is a corrective; use it together
      // with the actual bone closure without exaggerating its movement.
      const correction=blink&&rig?.sides.has(id.at(-1))?.55:1;
      for(const n of names)write(n,w*correction);
    }
    rig?.apply(left,right);
  };
  return {available,setLive(v){live=v||null},set(id,w){if(values.has(id)){values.set(id,Math.max(0,Math.min(1,Number(w)||0)));apply(0)}},
    setAuto(on){auto=!!on;clock.reset();pulse=0;apply(0)},restore,apply,
    reset(){auto=false;clock.reset();pulse=0;for(const k of values.keys())values.set(k,0);apply(0)}};
}
