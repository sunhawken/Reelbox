// Small online collision learner and analytic capsule tests. No model training,
// network access, or per-frame storage writes.
export function segmentDistance(a,b,c,d){
 const ux=b.x-a.x,uy=b.y-a.y,uz=b.z-a.z,vx=d.x-c.x,vy=d.y-c.y,vz=d.z-c.z;
 const wx=a.x-c.x,wy=a.y-c.y,wz=a.z-c.z;
 const aa=ux*ux+uy*uy+uz*uz,bb=ux*vx+uy*vy+uz*vz,cc=vx*vx+vy*vy+vz*vz;
 const dd=ux*wx+uy*wy+uz*wz,ee=vx*wx+vy*wy+vz*wz;
 const clamp=x=>Math.max(0,Math.min(1,x));
 let s=0,t=0;
 if(aa<1e-15&&cc<1e-15)return Math.hypot(wx,wy,wz);
 if(aa<1e-15)t=clamp(ee/cc);
 else if(cc<1e-15)s=clamp(-dd/aa);
 else{
  const det=aa*cc-bb*bb;
  s=det>1e-15?clamp((bb*ee-cc*dd)/det):0;
  t=(bb*s+ee)/cc;
  if(t<0){t=0;s=clamp(-dd/aa)}else if(t>1){t=1;s=clamp((bb-dd)/aa)}
 }
 return Math.hypot(wx+s*ux-t*vx,wy+s*uy-t*vy,wz+s*uz-t*vz);
}
export function armCapsules(chain,H,secondary=false){
 const [a,b,c]=chain,hand=chain[3]||c.clone().addScaledVector(c.clone().sub(b).normalize(),H*.055);
 return [{a,b,r:H*(secondary ? .025 : .029),arm:true},{a:b,b:c,r:H*.026,arm:true},{a:c,b:hand,r:H*.032,arm:true}];
}
export function armCollision(chain,capsules,H,clearance=1){
 const a=chain[0].clone().lerp(chain[1],.27),b=chain[1],c=chain[2],h=chain[3]||c.clone().addScaledVector(c.clone().sub(b).normalize(),H*.055);
 const spans=[[a,b,.025],[b,c,.023],[c,h,.026]];
 let closest=Infinity,penalty=0;
 for(const [x,y,r] of spans)for(const o of capsules){
  const gap=segmentDistance(x,y,o.a,o.b)-o.r-H*r*clearance;
  closest=Math.min(closest,gap);if(gap<0)penalty+=(gap/H)**2;
 }
 return {closest,penalty};
}
// Forecast primary animation from measured velocities, bounded for clip cuts.
export function predictChain(now,previous,dt,horizon,H){
 if(!previous||dt<.001||dt>.12)return now;
 return now.map((p,i)=>{
  const v=p.clone().sub(previous[i]);
  if(v.length()>.18*H)return p;
  v.multiplyScalar(horizon/dt);if(v.length()>.10*H)v.setLength(.10*H);
  return p.clone().add(v);
 });
}
export class ArmLearner{
 constructor(limit=128){this.limit=limit;this.memory=new Map()}
 cost(context,action){return this.memory.get(context)?.get(action)?.value??0}
 learn(context,action,loss){
  if(!Number.isFinite(loss))return;
  let row=this.memory.get(context);
  if(!row){if(this.memory.size>=this.limit)this.memory.delete(this.memory.keys().next().value);this.memory.set(context,row=new Map())}
  const old=row.get(action)?.value??0;
  row.set(action,{value:old*.82+Math.min(1,Math.max(0,loss))*.18});
 }
}
// Quantized upper-arm configuration gives learning a reusable context even
// when an authored clip loops at a different playback speed.
export function armContext(primary,a,out,up,front,H,clip=''){
 const bins=[];
 for(const s of ['L','R'])for(const p of primary[s].slice(1)){
  const v=p.clone().sub(a);for(const axis of [out,up,front])bins.push(Math.round(v.dot(axis)/Math.max(H*.17,.001)));
 }
 return String(clip).slice(0,64)+':'+bins.join(',');
}

// Test both endpoint and interpolation; never trade new arm penetration
// against an improvement in torso clearance or a better-looking gesture.
export function routeIsSafer(before,after,obstacles,H,clearance=1,midObstacles=obstacles){
 const old=armCollision(before,obstacles,H,clearance).penalty;
 const next=armCollision(after,obstacles,H,clearance).penalty;
 if(next>old+1e-9)return false;
 const mid=before.map((p,i)=>p.clone().lerp(after[i],.5));
 const midPrior=armCollision(before,midObstacles,H,clearance).penalty;
 return armCollision(mid,midObstacles,H,clearance).penalty<=Math.max(old,midPrior)+1e-9;
}
