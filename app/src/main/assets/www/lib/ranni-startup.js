// Ranni-only startup preset, based on the user's front-view pose reference.
// Anatomical coordinates: +X character left, +Y up, +Z forward. Feet preserve
// the original high-heel pitch; no model or material is changed.
export const RANNI_STARTUP_TITLE='Ranni ready stance';
export const RANNI_STARTUP_ID='RANNI_READY_STANCE';
export const ranniStartupEnabled=value=>value!==false;
export const isRanniStartupSpec=spec=>spec?.title===RANNI_STARTUP_TITLE;
export const shouldStartRanni=(profile,enabled,resume)=>profile==='ranni'&&ranniStartupEnabled(enabled)&&!resume;
export function ranniStartupSpec(rest={}){
 const spec={title:RANNI_STARTUP_TITLE,ground:true};
 const put=(k,dir,face)=>{spec[k]={dir:[...dir]};if(face)spec[k].face=[...face]};
 put('pelvis',[.035,1,0],[0,0,1]);
 put('spine',[-.035,1,.015],[0,0,1]);
 put('chest',[-.025,1,-.015],[0,0,1]);
 put('neck',[.018,1,0],[0,0,1]);
 put('head',[.015,1,0],[0,0,1]);
 for(const [side,sg] of [['L',1],['R',-1]]){
   // Raised, slightly staggered hands, upper elbows down by the sides.
   put('upperArm_'+side,[sg*.24,-.96,.055]);
   put('forearm_'+side,[sg*.05,.86,.48]);
   spec['hand_'+side]={dir:[sg*.03,.97,.24],palm:[-sg*.85,.05,.35]};
   // Secondary arms fall naturally to either side with a clear elbow bend.
   put('upperArm2_'+side,[sg*(side==='L'?.34:.24),-.91,-.1]);
   put('forearm2_'+side,[sg*(side==='L'?.46:.30),-.87,.20]);
   put('hand2_'+side,[sg*.14,-.98,.08]);
   // One knee subtly softer; the feet retain Ranni's authored ankle pitch.
   put('thigh_'+side,[sg*(side==='L'?.20:.12),-1,side==='L'?.05:-.025]);
   put('shin_'+side,[sg*(side==='L'?.065:.04),-1,side==='L'?-.075:.012]);
   if(rest['foot_'+side])put('foot_'+side,rest['foot_'+side]);
 }
 return spec;
}

export const RANNI_CONTEMPLATIVE_ID='RANNI_CONTEMPLATIVE';
export const RANNI_CONTEMPLATIVE_TITLE='Contemplative · four arms';
export const isRanniContemplativeSpec=spec=>spec?.title===RANNI_CONTEMPLATIVE_TITLE;
export function ranniContemplativeSpec(rest={}){
 const spec=ranniStartupSpec(rest);spec.title=RANNI_CONTEMPLATIVE_TITLE;
 spec.head={dir:[.055,1,-.025],face:[-.08,.025,1]};
 for(const [s,sign] of [['L',1],['R',-1]]){
  spec['upperArm_'+s]={dir:[sign*.24,-.94,.20]};
  spec['forearm_'+s]={dir:[-sign*.61,.76,.22]};
  spec['hand_'+s]={dir:[-sign*.16,.97,.08],palm:[-sign,.04,.12]};
  spec['upperArm2_'+s]={dir:[sign*.33,-.94,.02]};
  spec['forearm2_'+s]={dir:[-sign*.76,-.22,.50]};
  spec['hand2_'+s]={dir:[-sign*.91,-.12,.26],face:[0,0,1]};
 }
 return spec;
}
