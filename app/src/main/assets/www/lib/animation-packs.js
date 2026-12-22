// Stable identities survive ZIP expansion and Recent/backup restore.
export function packInfo(file,index=0){
 const path=file.assetPath||file.name,pack=file.animationPack||{id:(path+'|'+file.size),label:file.name};
 return {id:JSON.stringify([pack.id,path,file.size,index]),pack:pack.id,label:pack.label};
}
export function importedGroups(clips){
 const groups=new Map();
 for(const c of clips){const m=c.userData?.importedAnimation;if(!m)continue;
  let g=groups.get(m.pack);if(!g)groups.set(m.pack,g={id:m.pack,label:m.label,count:0});g.count++}
 return [...groups.values()];
}
export function unloadedIds(state){return new Set((Array.isArray(state?.unloadedAnimations)?state.unloadedAnimations:[]).filter(s=>typeof s==='string'&&s.length<=4096).slice(0,4096))}
export function unloadImported(clips,excluded,kind,key){
 const removed=[],kept=[];
 for(const c of clips){const m=c.userData?.importedAnimation;
  if(m&&(kind==='pack'?m.pack===key:m.id===key)){removed.push(c);excluded.add(m.id)}else kept.push(c)}
 return {removed,kept};
}
