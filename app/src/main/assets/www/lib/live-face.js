// Face geometry and the timed alignment state are independent of camera IO.
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
const sub=(a,b)=>a.map((v,i)=>v-b[i]),dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0),len=a=>Math.hypot(...a),norm=a=>{const l=len(a);return l>1e-7?a.map(v=>v/l):[0,1,0]},cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],mid=(a,b)=>a.map((v,i)=>(v+b[i])*.5);
export const liveMode=v=>['face','upper','full'].includes(v)?v:'full';
export const liveGuide=mode=>({face:'Center your face, look straight ahead, eyes open, mouth relaxed.',upper:'Keep head, shoulders, elbows and wrists in view. Stand straight with arms relaxed.',full:'Step back until head, hands, hips, knees and ankles are visible. Stand straight.'}[liveMode(mode)]);
export function faceMetrics(L,aspect=1,mirror=false){
 if(!L||L.length<468)return null;
 const p=i=>{const q=L[i];return [q.x*aspect,-q.y,-(q.z||0)*aspect]},d=(i,j)=>len(sub(p(i),p(j)));
 const left=norm(sub(p(263),p(33))),rawUp=norm(sub(p(10),p(152))),front=norm(cross(left,rawUp)),up=norm(cross(front,left));
 const eye=(a,b,c,e,iris)=>{const w=Math.max(.001,d(a,b)),opening=d(c,e)/w;
   const v=iris<L.length?sub(p(iris),mid(p(a),p(b))):[0,0,0];
   return {opening,gazeX:clamp(dot(v,left)/w*2,-1,1),gazeY:clamp(dot(v,up)/w*3,-1,1)}};
 let l=eye(362,263,386,374,473),r=eye(33,133,159,145,468);
 const mouth=d(13,14)/Math.max(.001,d(78,308));
 const width=d(33,263);if(!(width>.025)||![mouth,...up,...front].every(Number.isFinite))return null;
 const m=v=>mirror?[-v[0],v[1],v[2]]:v;
 if(mirror){[l,r]=[r,l];l.gazeX*=-1;r.gazeX*=-1}
 return {up:m(up),front:m(front),left:l,right:r,mouth,center:L[1],width};
}
export function faceSignals(f,neutral=null){
 if(!f)return null;const eye=(e,n)=>clamp(1-e.opening/Math.max(.08,n?.opening||.24))*1.25;
 return {blinkL:clamp(eye(f.left,neutral?.left)),blinkR:clamp(eye(f.right,neutral?.right)),jaw:clamp((f.mouth-(neutral?.mouth??.035))/.38),
  gazeL:[clamp(f.left.gazeX-(neutral?.left?.gazeX||0),-1,1),clamp(f.left.gazeY-(neutral?.left?.gazeY||0),-1,1)],
  gazeR:[clamp(f.right.gazeX-(neutral?.right?.gazeX||0),-1,1),clamp(f.right.gazeY-(neutral?.right?.gazeY||0),-1,1)]};
}
export function inFrame(L,mode){
 const indices=mode==='face'?[0,2,5,7,8]:mode==='upper'?[0,11,12,13,14,15,16]:[0,11,12,15,16,23,24,25,26,27,28];
 return !!L&&indices.every(i=>{const p=L[i];return p&&(p.visibility??1)>.55&&p.x>.025&&p.x<.975&&p.y>.025&&p.y<.975});
}
export class LiveCalibration{
 constructor(){this.clear()}
 clear(){this.active=false;this.remaining=0;this.last=null;this.samples=[];this.reference=null;this.ready=false}
 start(seconds){this.clear();this.active=true;this.remaining=clamp(+seconds||5,3,10)}
 update(now,valid,face,body){
  if(!this.active)return false;
  const dt=this.last==null?0:clamp((now-this.last)/1000,0,.25);this.last=now;
  if(!valid){this.samples=[];return false}
  this.remaining=Math.max(0,this.remaining-dt);this.samples.push({face,body});if(this.samples.length>45)this.samples.shift();
  if(this.remaining>0||this.samples.length<4)return false;
  const avg=(a)=>a.reduce((s,v)=>s+v,0)/a.length,faces=this.samples.map(s=>s.face).filter(Boolean),bodies=this.samples.map(s=>s.body).filter(Boolean);
  let f=null;if(faces.length){f={...faces.at(-1),mouth:avg(faces.map(x=>x.mouth))};for(const side of ['left','right'])f[side]=Object.fromEntries(['opening','gazeX','gazeY'].map(k=>[k,avg(faces.map(x=>x[side][k]))]));for(const k of ['up','front'])f[k]=norm([0,1,2].map(i=>avg(faces.map(x=>x[k][i]))))}
  const b=bodies.length?{up:norm([0,1,2].map(i=>avg(bodies.map(x=>x.up[i])))),front:norm([0,1,2].map(i=>avg(bodies.map(x=>x.front[i]))))}:null;
  this.reference={face:f,body:b};this.active=false;this.ready=true;return true;
 }
}
// Express head/body directions relative to the measured upright reference.
export function alignDirection(v,ref){
 if(!ref)return v;const up=norm(ref.up),left=norm(cross(up,ref.front)),f=norm(cross(left,up));return [dot(v,left),dot(v,up),dot(v,f)]
}
