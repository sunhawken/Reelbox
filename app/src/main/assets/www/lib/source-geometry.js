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

// In the original source, Pussy Mask is enabled and Dick Mask is disabled.
// Both are inverted hard masks. Select exactly one; never expose the union.
const maskKind=m=>{
  const k=String(m?.group||m?.name||'').toLowerCase().replace(/[^a-z]/g,'');
  return k==='pussymask'?'male':k==='dickmask'?'female':null;
};
export function isGenitalMask(mask){return !!maskKind(mask)}
export function selectableMaskVisibility(mesh,data,masks){
  const active=masks.filter(m=>m.enabled!==false),saved=faceVisibility(mesh,data,active);
  const a=masks.find(m=>maskKind(m)==='male'&&!m.smooth);
  const b=masks.find(m=>maskKind(m)==='female'&&!m.smooth);
  if(!a||!b||!data?.names?.includes(a.group)||!data?.names?.includes(b.group))return {saved,switchable:false};
  const common=active.filter(m=>!isGenitalMask(m));
  const male=faceVisibility(mesh,data,[...common,a]),female=faceVisibility(mesh,data,[...common,b]);
  const flags=new Uint8Array(mesh.nf);let hidden=0,diff=0;
  for(let i=0;i<mesh.nf;i++){flags[i]=male.flags[i]||female.flags[i];if(!flags[i])hidden++;if(male.flags[i]!==female.flags[i])diff++}
  const switchable=diff>0&&male.hidden<mesh.nf&&female.hidden<mesh.nf;
  return {saved,male,female,union:{flags,hidden},switchable,defaultFemale:b.enabled===true&&a.enabled===false};
}
// Two index/group sets share all original attributes, skinning and morphs.
// Keep runtime buffers out of userData so exports cannot serialize them.
const pairedMasks=new WeakMap();
export function registerPairedMask(geometry,male,female,defaultFemale=false){
  pairedMasks.set(geometry,{male,female,on:null,defaultFemale});
  setPairedMask(geometry,defaultFemale);
}
export function setPairedMask(geometry,on){
  const pair=pairedMasks.get(geometry);
  if(!pair||pair.on===!!on)return false;
  const state=on?pair.female:pair.male;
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

export function modelPairedMaskFemale(model){
  let result=false;model?.traverse(mesh=>{if(mesh.isMesh&&pairedMasks.get(mesh.geometry)?.on===true)result=true});
  return result;
}
