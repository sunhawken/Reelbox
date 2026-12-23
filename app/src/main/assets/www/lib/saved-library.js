// No automatic eviction. A saved model's source files and checkpoint have
// independent lifetimes; the user can explicitly remove a library entry.
export function savedAssetSize(item){
 return [...(item.files||[]),...(item.anims||[])].reduce((sum,f)=>sum+(f.blob?.size||0),0);
}
export function originalAssets(prior,original,packFiles,combineFiles){
 return combineFiles(prior?.files||[],packFiles(original));
}
// A saved model's byte fingerprint is authoritative, even if a larger
// imported animation shares the archive or folder.
export async function selectSavedModel(candidates,entry,fingerprint,onMatch){
 if(!entry?.sessionKey)return candidates[0]||null;
 const list=entry.modelSize?candidates.filter(f=>f.size===entry.modelSize):candidates;
 for(const f of list){const buf=await f.arrayBuffer(),key=fingerprint(buf);if(key===entry.sessionKey){onMatch?.(buf,key);return f}}
 return null;
}
export function backupTarget(existing,model){
 return existing.find(x=>model.sessionKey&&x.sessionKey===model.sessionKey)
  ||existing.find(x=>!model.sessionKey&&!x.sessionKey&&x.key===model.key)
  ||null;
}
