// Compact, local-only model checkpoints. Model bytes and texture blobs stay in Recent.
import {cinemaPackSettings} from './cinema-packs.js';
export const SESSION_KEY='reelbox_model_sessions_v1'; // retained for in-place migration
export const SESSION_VERSION=2;
export const SESSION_SETTINGS=['preset','bgTop','bgBot','exposure','lightAz','env','grid','shadow','wire','skel','dbl','opaque','normals','autorot','speed','inplace','shots','loop','match','camDist','zoomIns','cycle','bars','vig','grain','fx','previewQuality','texMax','recSize','wallpaperProfile','live','vr','cinemaPacks'];
const MAX_COUNT=32,MAX_CHARS=1500000;
export const copy=v=>JSON.parse(JSON.stringify(v));
const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const safeKey=k=>!['__proto__','constructor','prototype'].includes(k);
// Use all model bytes, not filenames/timestamps. The two independent rolling
// hashes avoid an extra large buffer allocation and detect changes at any offset.
// This is a local cache identity, not a cryptographic integrity check.
export function modelFingerprint(buf){
  const u=buf instanceof Uint8Array?buf:new Uint8Array(buf);
  let a=0x811c9dc5,b=0x9e3779b9;
  for(let i=0;i<u.length;i++){a=Math.imul(a^u[i],0x01000193);b=Math.imul(b^u[i],0x85ebca6b);b^=b>>>13;}
  return 'm1-'+u.length.toString(36)+'-'+(a>>>0).toString(16).padStart(8,'0')+(b>>>0).toString(16).padStart(8,'0');
}
export const validKey=k=>typeof k==='string'&&/^m1-[0-9a-z]+-[a-f0-9]{16}$/.test(k);
export function validSession(s){
  return record(s)&&[1,SESSION_VERSION].includes(s.version)&&Number.isFinite(s.savedAt)&&typeof s.name==='string'&&record(s.settings)&&record(s.playback)&&Number.isFinite(s.savedAt)&&['ranni','generic'].includes(s.profile);
}
export function modelSettings(S){
 const data=copy(Object.fromEntries(SESSION_SETTINGS.filter(k=>k in S).map(k=>[k,S[k]])));
 // HTML selects produce strings; use a consistent texture limit type.
 if(data.texMax!=null)data.texMax=Number(data.texMax);
 return data;
}
// Scene presets are a shared user collection (already stored by Settings &
// Backup), not copied into every checkpoint. Save the active scene itself.
export function snapshotRanniFeatures(S,runtime={}){
 return copy({celestial:S.celestial,cloth:S.ranniCloth,torso:S.ranniTorso,
  startupPose:!!S.ranniStartupPose,moonlitStartup:!!S.ranniMoonlitStartup,
  startupPlayback:record(S.celestialStartupPlayback)?S.celestialStartupPlayback:null,
  scene:{active:!!runtime.active,manual:!!runtime.manual,time:Number.isFinite(runtime.time)?Math.max(0,runtime.time):0},
  xp32Show:!!runtime.xp32Show,xp32Reference:typeof runtime.xp32Reference==='string'?runtime.xp32Reference.slice(0,1024):null});
}
export function ranniSessionFeatures(state){
 return state?.profile==='ranni'&&record(state.ranni)?state.ranni:null;
}
// Never serialize camera imagery, raw landmarks or calibration references.
// Saving settings while the tracker is open retains the last normal view.
export function savedView(previous,current,live){
 return live&&previous?.camera&&previous?.playback?{camera:copy(previous.camera),playback:copy(previous.playback)}:current;
}
// Overlay only known typed values. Physics includes user-created per-group numeric tuning fields.
export function overlay(base,patch,extra=false){
  if(!record(base)||!record(patch))return copy(base);
  const o=copy(base);
  for(const [k,v] of Object.entries(patch)){
    if(!safeKey(k))continue;
    if(!Object.hasOwn(base,k)){
      if(extra&&(typeof v==='boolean'||typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<100000))o[k]=v;
      continue;
    }
    const d=base[k];
    if(record(d)&&record(v))o[k]=overlay(d,v,extra);
    else if(typeof d===typeof v&&['boolean','number','string'].includes(typeof v)&&
       (typeof v!=='number'||Number.isFinite(v)&&Math.abs(v)<100000)&&
       (typeof v!=='string'||v.length<1000))o[k]=v;
  }
  return o;
}
export function restoreSettings(S,state,profile,soft,phys){
  Object.assign(S,overlay(modelSettings(S),state.settings));
  // The selected pack IDs are an array, deliberately excluded by the
  // generic typed settings overlay; restore this validated list explicitly.
  if(state.settings)S.cinemaPacks=cinemaPackSettings(state.settings.cinemaPacks);
  // Never copy Ranni physics into Nano or vice versa.
  if(state.profile===profile&&record(state.physics)){
    Object.assign(soft,overlay(soft,state.physics.soft,true));
    Object.assign(phys,overlay(phys,state.physics.phys,true));
  }
}
export function finiteVector(v,n){return Array.isArray(v)&&v.length===n&&v.every(x=>typeof x==='number'&&Number.isFinite(x)&&Math.abs(x)<10000)}
export function matchClip(clips,desc){
  if(!record(desc))return -1;
  const match=c=>c&&(desc.importId?c.userData?.importedAnimation?.id===desc.importId:c.name===desc.name&&Math.abs(c.duration-desc.duration)<.001);
  if(Number.isInteger(desc.index)&&match(clips[desc.index]))return desc.index;
  return clips.findIndex(match);
}
export function sessionTime(t,d,loop=true){
  if(!Number.isFinite(t)||!Number.isFinite(d)||d<=0)return 0;
  return loop?((t%d)+d)%d:Math.max(0,Math.min(d,t));
}
export class SessionStore{
  constructor(storage){this.storage=storage}
  all(){try{const data=JSON.parse(this.storage.getItem(SESSION_KEY)||'{}');return Object.fromEntries(Object.entries(data||{}).filter(([k,v])=>validKey(k)&&validSession(v)))}catch{return {}}}
  get(key){return this.all()[key]||null}
  put(key,state){if(!validKey(key)||!validSession(state))return false;return this.write({...this.all(),[key]:state},key)}
  merge(input){
    const data=this.all();for(const [k,v] of Object.entries(input||{}))if(validKey(k)&&validSession(v)&&(!data[k]||data[k].savedAt<v.savedAt))data[k]=v;
    return this.write(data);
  }
  write(data,keep){
    const rows=Object.entries(data).sort((a,b)=>a[0]===keep?-1:b[0]===keep?1:b[1].savedAt-a[1].savedAt).slice(0,MAX_COUNT);
    while(rows.length){
      try{
        const json=JSON.stringify(Object.fromEntries(rows));
        if(json.length<=MAX_CHARS){this.storage.setItem(SESSION_KEY,json);return true}
      }catch(e){if(rows.length===1)return false}
      if(rows.length===1)return false;
      rows.pop();
    }
    try{this.storage.setItem(SESSION_KEY,'{}');return true}catch{return false}
  }
}

// Separate IndexedDB records keep large per-model checkpoints independent.
// The legacy localStorage map is read for migration, never pruned or rewritten.
export class DurableSessionStore{
  constructor(legacy,backend){this.legacy=legacy;this.backend=backend;this.data={};this.initializing=null;this.pending=Promise.resolve()}
  ready(){
    if(!this.initializing)this.initializing=this.initialize().catch(e=>{this.initializing=null;throw e});
    return this.initializing;
  }
  async initialize(){
    const old=this.legacy.all(),rows=await this.backend.load();
    const data=Object.fromEntries(rows.filter(r=>validKey(r.key)&&validSession(r.state)).map(r=>[r.key,r.state]));
    const migrate=[];
    for(const [key,state] of Object.entries(old))if(!data[key]||data[key].savedAt<state.savedAt){data[key]=state;migrate.push({key,state})}
    // Atomic migration; leave the legacy backup untouched even if it fails.
    this.data=data;
    if(migrate.length)await this.backend.write(migrate);
  }
  all(){return copy(this.data)}
  get(key){return this.data[key]||null}
  enqueue(makeRows){
    const task=this.pending.then(async()=>{
      const rows=makeRows();
      if(rows.length){await this.backend.write(rows);for(const {key,state} of rows)this.data[key]=state}
    });
    this.pending=task.catch(()=>{});return task;
  }
  async put(key,state){
    if(!validKey(key)||!validSession(state))return false;
    // Capture the state before any async work; a model switch cannot change it.
    const snapshot=copy(state);
    try{await this.ready();await this.enqueue(()=>!this.data[key]||this.data[key].savedAt<=snapshot.savedAt?[{key,state:snapshot}]:[]);return true}catch(e){return false}
  }
  async merge(input){
    try{
      await this.ready();
      const rows=Object.entries(input||{}).filter(([key,state])=>validKey(key)&&validSession(state)).map(([key,state])=>({key,state:copy(state)}));
      await this.enqueue(()=>rows.filter(({key,state})=>!this.data[key]||this.data[key].savedAt<state.savedAt));
      return true;
    }catch(e){return false}
  }
}
