// Shoulder-relative human gestures, scaled to the character's body height.
// Each side has its own schedule. All goals pass through the arm collision solver.
export const ARM_POSES=Object.freeze({
 relaxed:{label:'Relaxed at side',w:[.055,-.225,.055],pole:[1,-.45,.20],wrist:0},
 waist:{label:'Hand near waist',w:[.068,-.13,.092],pole:[1,-.25,-.26],wrist:-.12},
 ready:{label:'Ready / attentive',w:[.12,-.097,.17],pole:[1,-.65,.08],wrist:.08},
 open:{label:'Open palm gesture',w:[.19,-.06,.125],pole:[1,-.65,.12],wrist:.22},
 offer:{label:'Presenting palm',w:[.095,-.115,.216],pole:[1,-.8,.13],wrist:.16},
 reach:{label:'Reach outward',w:[.26,-.095,.09],pole:[1,-.63,.10],wrist:.05},
 guard:{label:'Protective guard',w:[.045,-.02,.175],pole:[1,-.6,.12],wrist:-.1},
 balance:{label:'Balance / counterweight',w:[.155,-.18,-.02],pole:[1,-.25,.3],wrist:0},
 torso:{label:'Hand on upper torso',w:[.06,-.035,.13],pole:[1,-.6,.25],wrist:.1,contact:'torso',contactMix:1},
 hip:{label:'Hand on outer hip',w:[.095,-.21,.055],pole:[1,-.25,-.15],wrist:0,contact:'hip',contactMix:1},
});
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const mix=(a,b,t)=>a+(b-a)*t;
const ease=x=>{const t=clamp(x,0,1);return t*t*t*(t*(t*6-15)+10)};
const combine=(a,b,f)=>({w:a.w.map((v,i)=>mix(v,b.w[i],f)),pole:a.pole.map((v,i)=>mix(v,b.pole[i],f)),wrist:mix(a.wrist,b.wrist,f),contact:b.contact||a.contact,contactMix:b.contact?mix(a.contact===b.contact?(a.contactMix||0):0,1,f):mix(a.contactMix||0,0,f)});
const calm=['relaxed','waist','open','ready','offer','torso','reach','guard','hip','balance','relaxed'];
const active=['balance','ready','relaxed','guard','balance','reach'];
const agile=['balance','ready','guard','relaxed'];
export function sampleIntent(s,time){
 if(!s)return ARM_POSES.relaxed;
 const f=ease((time-s.start)/s.duration);
 return f<=0?s.from:f>=1?ARM_POSES[s.name]:combine(s.from,ARM_POSES[s.name],f);
}
export function nextIntent(previous,time,side,choice='auto',hold=4.6,energy=0,context='',learned=null){
 const slot=Math.floor((time+(side==='R'?hold*.45:0))/hold);
 const manual=Object.hasOwn(ARM_POSES,choice);
 const list=energy>.58||/run|jog|jump|sprint/i.test(context)?agile:energy>.28||/walk|dance|catwalk/i.test(context)?active:calm;
 // Different repeated sequences for each side. Re-evaluate context only at
 // a pose boundary, not every frame as the body moves.
 let name=manual?choice:list[((slot*(side==='L'?5:7)+(side==='L'?0:3))%list.length+list.length)%list.length];
 if(!manual&&previous?.slot===slot&&previous.choice===choice)return previous;
 if(!manual&&learned){
  // Prefer gestures that have actually cleared the current animated pose;
  // small deterministic variation keeps exploring rather than getting stuck.
  let best=Infinity;
  const offset=list.indexOf(name);
  for(let i=0;i<list.length;i++){
   const n=list[(i+offset)%list.length];
   const cost=learned(n)+i*.022+(n===previous?.name?0.035:0);
   if(cost<best){best=cost;name=n}
  }
 }
 if(previous?.choice===choice&&previous.name===name&&(manual||previous.slot===slot))return previous;
 const from=previous?sampleIntent(previous,time):ARM_POSES.relaxed;
 return {name,choice,slot,from,start:time,duration:Math.min(2.1,Math.max(.85,hold*.40))};
}
const compact=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
export function armBoneSide(name){
 const k=compact(name);
 let m=k.match(/^def(?:upperarm|forearm)([lr])00[23]$/)||k.match(/^def(?:hand|(?:f)?(?:index|middle|ring|pinky|thumb|palm)\d*)([lr])001$/);
 if(m)return m[1].toUpperCase();
 m=k.match(/^(?:upperarm|forearm|hand)2([lr])$/)||k.match(/^(?:left|right)(?:upperarm|forearm|hand)2$/);
 if(m?.[1])return m[1].toUpperCase();
 if(m)return k.startsWith('left')?'L':'R';
 return null;
}
export function clipArmCoverage(clip,boneSides=new Map()){
 if(clip?.userData?.ranniArmCoverage)return {...clip.userData.ranniArmCoverage};
 const out={L:0,R:0};
 for(const track of clip?.tracks||[]){
  const name=track.name||'';
  if(!/\.(?:quaternion|rotation|position|scale)(?:\[.*\])?$/.test(name))continue;
  const target=name.replace(/\.(?:quaternion|rotation|position|scale)(?:\[.*\])?$/,'');
  const bone=target.match(/\.bones\[([^\]]+)\]$/)?.[1]||target;
  const short=bone.split(/[\/|:]/).at(-1);
  const side=boneSides.get(bone)||boneSides.get(short)||armBoneSide(short);
  if(side)out[side]=1;
 }
 return out;
}
export function specArmCoverage(spec){
 const out={L:0,R:0};
 for(const s of ['L','R'])if(['upperArm2_','forearm2_','hand2_'].some(k=>spec?.[k+s]))out[s]=1;
 return out;
}

// A complete movement phrase, not just a held pose. The two arms use
// different rhythms, with arcs, preparatory motion and a gentle return.
export function proceduralGesture(p,intent,time,side,energy=0){
 if(!intent||intent.choice!=='auto')return p;
 const t=time-intent.start,phase=t*(1.35+energy*1.6)+(side==='R'?1.7:0);
 const amp=(p.contactMix||0)>.5?0.12:1;
 const express=['open','offer','reach','guard','balance','ready'].includes(intent.name)?1:.35;
 const w=p.w.slice(),pole=p.pole.slice();
 w[0]+=amp*express*.022*Math.sin(phase);
 w[1]+=amp*express*.018*Math.sin(phase*1.37+.7);
 w[2]+=amp*express*.026*Math.sin(phase*.83+1.1);
 pole[2]+=amp*express*.14*Math.sin(phase+.4);
 return {...p,w,pole,wrist:p.wrist+amp*express*.10*Math.sin(phase*.85)};
}
