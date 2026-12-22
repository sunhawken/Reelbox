// One deterministic timeline shared by cinema preview and both recorders.
export const PACK_SECONDS=[0,1,2,3,5,10];
export const PACK_LIMITS=[0,3,5,10,20,50];
export function cinemaPackSettings(v={}){
 const ids=Array.isArray(v?.selected)?v.selected.filter(x=>typeof x==='string'&&x.length<=4096):[];
 const current=Number.isFinite(v?.current)?Math.round(Math.max(0,Math.min(100,v.current))):0;
 return {on:v?.on===true,selected:[...new Set(ids)].slice(0,256),seconds:PACK_SECONDS.includes(v?.seconds)?v.seconds:0,limit:PACK_LIMITS.includes(v?.limit)?v.limit:0,current,durationMode:v?.durationMode==='fit'?'fit':'full'};
}
export function buildPackReel(clips,raw,speed=1,fps=30,loopSeconds=12){
 const cfg=cinemaPackSettings(raw),rate=Math.max(.1,Math.min(2,Number(speed)||1)),segments=[],groups=new Map();
 const selected=[],unique=new Set();let frame=0,packFrames=0,baseFrames=0;
 for(const [index,c] of clips.entries()){
  const id=c?.userData?.importedAnimation?.pack;
  if(!id||!Number.isFinite(c.duration)||c.duration<=0)continue;
  if(!groups.has(id))groups.set(id,[]);
  const seconds=cfg.seconds?Math.min(c.duration/rate,cfg.seconds):c.duration/rate,frames=Math.max(1,Math.ceil(seconds*fps-1e-8));
  groups.get(id).push({kind:'pack',index,pack:id,name:c.name,frames,sourceDuration:c.duration,speed:rate});
 }
 for(const id of cfg.selected){
  const list=groups.get(id)||[],items=cfg.limit?list.slice(0,cfg.limit):list;
  if(items.length)selected.push(items);
 }
 const available=selected.flat().length,fullFrames=selected.flat().reduce((n,s)=>n+s.frames,0);
 const totalFit=Math.max(1,Math.round(Math.max(1,Math.min(3600,+loopSeconds||12))*fps));
 function append(item,frames){
  if(frames<1)return;
  segments.push({...item,start:frame/fps,end:(frame+frames)/fps,frames});
  if(item.kind==='pack'){packFrames+=frames;unique.add(item.index)}else baseFrames+=frames;
  frame+=frames;
 }
 // A positive pack percentage requires at least one selected loaded clip.
 if(cfg.current<100&&!available)return {segments,duration:0,frames:0,fps,packFrames,baseFrames,available,unique:0};
 if(cfg.durationMode==='fit'||cfg.current===100){
  const base=Math.round(totalFit*cfg.current/100),pack=totalFit-base;
  append({kind:'base',name:'Current motion'},base);
  // Divide the pack budget among selected packs so a long first pack
  // cannot consume the entire portion assigned to all later packs.
  for(let g=0;g<selected.length;g++){
   const items=selected[g];let left=Math.round(pack*(g+1)/selected.length)-Math.round(pack*g/selected.length),i=0;
   while(left>0){const item=items[i++%items.length],take=Math.min(left,item.frames);append(item,take);left-=take}
  }
 }else{
  append({kind:'base',name:'Current motion'},Math.round(fullFrames*cfg.current/(100-cfg.current)));
  for(const items of selected)for(const item of items)append(item,item.frames);
 }
 return {segments,duration:frame/fps,frames:frame,fps,packFrames,baseFrames,available,unique:unique.size};
}
export function packReelAt(plan,time,loop=true){
 if(!plan?.segments.length||!(plan.duration>0))return null;
 const t=loop?((time%plan.duration)+plan.duration)%plan.duration:Math.max(0,Math.min(time,plan.duration-1/plan.fps));
 let lo=0,hi=plan.segments.length-1;
 while(lo<hi){const mid=(lo+hi)>>1;if(t<plan.segments[mid].end-1e-9)hi=mid;else lo=mid+1}
 const seg=plan.segments[lo],local=Math.max(0,t-seg.start);
 return {...seg,ordinal:lo+1,count:plan.segments.length,time:seg.kind==='base'?local:Math.min(local*seg.speed,Math.max(0,seg.sourceDuration-1e-6))};
}
