// Conservative, rig-scaled collision envelope for the torso. Only the
// autonomous layer uses it; authored animation stays unchanged.
import * as THREE from 'three';
import {isRanniBody} from './ranni-rig.js';
const V=THREE.Vector3,M=THREE.Matrix4;
export function measureTorso(P){
 if(!P?.ranni||!P.J.hips||!P.J.chest)return [];
 const {up,left,fwd}=P.basis,H=P.H,origin=P.J.hips,span=P.J.chest.clone().sub(origin).dot(up);
 if(span<=.01*H)return [];
 const low=-.30,high=1.10,n=8;
 const bands=Array.from({length:n},()=>({x:[],z:[]})),p=new V(),mm=new M();
 for(const mesh of P.meshes.filter(isRanniBody)){
  const {position,skinIndex:si,skinWeight:sw}=mesh.geometry.attributes;if(!si||!sw)continue;
  const keep=mesh.skeleton.bones.map(b=>/^(pelvis|spine|chest)$/.test(P.assign.get(b)?.name||''));
  mm.multiplyMatrices(P.toModel,mesh.matrixWorld);
  for(let i=0;i<position.count;i++){
   let w=0;for(let j=0;j<4;j++)if(keep[si.getComponent(i,j)])w+=sw.getComponent(i,j);if(w<.75)continue;
   p.fromBufferAttribute(position,i).applyMatrix4(mm).sub(origin);
   const t=p.dot(up)/span;if(t<low||t>high)continue;
   const band=bands[Math.min(n-1,Math.floor((t-low)/(high-low)*n))];band.x.push(p.dot(left));band.z.push(p.dot(fwd));
  }
 }
 const quant=(a,q)=>a[Math.floor((a.length-1)*q)];
 return bands.flatMap((b,i)=>{
  if(b.x.length<12)return [];b.x.sort((a,b)=>a-b);b.z.sort((a,b)=>a-b);
  // Ignore a handful of isolated vertices from accessory seams.
  const x0=quant(b.x,.015),x1=quant(b.x,.985),z0=quant(b.z,.015),z1=quant(b.z,.985);
  return [{t:low+(i+.5)*(high-low)/n,x:(x0+x1)/2,z:(z0+z1)/2,rx:Math.max(H*.045,(x1-x0)*.5),rz:Math.max(H*.04,(z1-z0)*.5),ry:Math.max(H*.035,span*(high-low)/n)}];
 });
}
export function torsoObstacles(bands,hip,chest,up,left,front,scale){
 return bands.map(b=>({center:hip.clone().lerp(chest,b.t).addScaledVector(left,b.x*scale).addScaledVector(front,b.z*scale),axes:[left,up,front],radii:[b.rx*scale,b.ry*scale,b.rz*scale],body:true,strict:true,kind:'torso'}));
}
export function ellipsoidGap(p,o,pad){
 const v=p.clone().sub(o.center),[x,y,z]=o.axes,[rx,ry,rz]=o.radii;
 const k=Math.hypot(v.dot(x)/(rx+pad),v.dot(y)/(ry+pad),v.dot(z)/(rz+pad));
 return (k-1)*Math.min(rx+pad,ry+pad,rz+pad);
}
