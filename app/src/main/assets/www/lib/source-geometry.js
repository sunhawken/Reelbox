// Blender's saved relative shape and hard vertex-group visibility semantics.
// Keep these independent of any character rig or rendering effect.
export function applyRelativeShape(positions,base,target,value,{muted=false,weights=null}={}){
  if(muted||!Number.isFinite(value)||Math.abs(value)<1e-5||Math.abs(value)>4||!base||!target||base.length!==positions.length||target.length!==positions.length||!base.every(Number.isFinite)||!target.every(Number.isFinite))return false;
  for(let i=0;i<positions.length;i++)positions[i]+=(target[i]-base[i])*value*(weights?weights[i/3|0]:1);
  return true;
}
export function vertexGroupWeights(data,name,count){
  const index=data?.names?.indexOf(name)??-1;if(index<0)return null;
  const out=new Float32Array(count);
  for(let i=0;i<count;i++){const row=data.per[i]||[];for(let j=0;j<row.length;j+=2)if(row[j]===index){out[i]=Math.max(0,Math.min(1,row[j+1]));break}}
  return out;
}
export function faceVisibility(mesh,data,masks){
  const flags=new Uint8Array(mesh.nf).fill(1);let hidden=0;
  for(const mask of masks){
    const w=vertexGroupWeights(data,mask.group,mesh.nv);if(!w||mask.smooth)continue;
    for(let f=0;f<mesh.nf;f++){
      if(!flags[f])continue;
      for(let i=mesh.faceOff[f];i<mesh.faceOff[f+1];i++)if((w[mesh.corner[i]]>mask.threshold)===mask.invert){flags[f]=0;hidden++;break}
    }
  }
  return {flags,hidden};
}

// Only the named paired source masks are switchable. Other hard masks
// (including clothing and corrective visibility masks) always stay applied.
export function isGenitalMask(mask){
  const text=(String(mask?.name||'')+' '+String(mask?.group||'')).toLowerCase();
  return /pussy|dick|genital|penis|vagina|vulva|futa/.test(text);
}
export function selectableMaskVisibility(mesh,data,masks){
  const masked=faceVisibility(mesh,data,masks);
  if(!masks.some(isGenitalMask))return {masked,unmasked:masked,switchable:false};
  const unmasked=faceVisibility(mesh,data,masks.filter(m=>!isGenitalMask(m)));
  return {masked,unmasked,switchable:unmasked.hidden<masked.hidden};
}
// Two index/group sets share all original attributes, skinning and morphs.
// Keep runtime buffers out of userData so exports cannot serialize them.
const pairedMasks=new WeakMap();
export function registerPairedMask(geometry,masked,unmasked){
  pairedMasks.set(geometry,{masked,unmasked,on:null});
  setPairedMask(geometry,true);
}
export function setPairedMask(geometry,on){
  const pair=pairedMasks.get(geometry);
  if(!pair||pair.on===!!on)return false;
  const state=on?pair.masked:pair.unmasked;
  geometry.setIndex(state.index);
  geometry.clearGroups();
  for(const group of state.groups)geometry.addGroup(group.start,group.count,group.materialIndex);
  if(state.normal)geometry.setAttribute('normal',state.normal);
  pair.on=!!on;
  return true;
}
export function modelHasPairedMask(model){
  let found=false;model?.traverse(mesh=>{if(mesh.isMesh&&pairedMasks.has(mesh.geometry))found=true});
  return found;
}
export function setModelPairedMask(model,on){
  let changed=false;model?.traverse(mesh=>{if(mesh.isMesh&&setPairedMask(mesh.geometry,on))changed=true});
  return changed;
}
