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
