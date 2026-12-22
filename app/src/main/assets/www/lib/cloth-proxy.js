// Low-resolution position-based cloth cage, continuously interpolated on the
// original render mesh. The solver never writes source vertices or skinning.
import * as THREE from 'three';
const V=THREE.Vector3,M=THREE.Matrix4;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t)};
export const CLOTH_ATLAS=2048;
export function buildClothProxy(mesh,P,weights,atlasStart=0,maxNodes=512){
 const g=mesh.geometry,p=g.attributes.position,H=P.H;if(p.count<3||maxNodes<3||!(H>0))return null;
 const up=P.basis.up||new V(0,1,0),mat=new M().multiplyMatrices(P.toModel,mesh.matrixWorld),v=new V(),xyz=new Float32Array(p.count*3);
 let top=-Infinity,bottom=Infinity;
 for(let i=0;i<p.count;i++){v.fromBufferAttribute(p,i).applyMatrix4(mat);v.toArray(xyz,i*3);const y=v.dot(up);top=Math.max(top,y);bottom=Math.min(bottom,y)}
 let cell=H*.022,grid,nodes,ids=new Int32Array(p.count);
 const key=(x,y,z)=>x+','+y+','+z;
 for(let tries=0;tries<14;tries++){
  grid=new Map();nodes=[];
  for(let i=0;i<p.count;i++){
   const k=i*3,x=Math.floor(xyz[k]/cell),y=Math.floor(xyz[k+1]/cell),z=Math.floor(xyz[k+2]/cell),hash=key(x,y,z);
   let n=grid.get(hash);if(!n){n={id:nodes.length,ix:x,iy:y,iz:z,center:new V(),sum:0,count:0,rep:i,closest:Infinity};grid.set(hash,n);nodes.push(n)}
   n.center.x+=xyz[k];n.center.y+=xyz[k+1];n.center.z+=xyz[k+2];n.sum+=weights[i];n.count++;ids[i]=n.id;
  }
  if(nodes.length<=maxNodes)break;cell*=1.3;
 }
 if(nodes.length<3||nodes.length>maxNodes||atlasStart+nodes.length>CLOTH_ATLAS)return null;
 for(const n of nodes)n.center.divideScalar(n.count);
 for(let i=0;i<p.count;i++){const n=nodes[ids[i]],d=v.fromArray(xyz,3*i).distanceToSquared(n.center);if(d<n.closest){n.closest=d;n.rep=i}}
 const span=top-bottom;
 for(const n of nodes){
  n.rest=new V().fromArray(xyz,n.rep*3);n.anchor=new V();n.x=new V();n.old=new V();n.velocity=new V();n.prevAnchor=new V();n.delta=new V();
  // Pins are taken from the original garment weights, plus the collar's
  // upper edge. The cloth remains attached even if names vary on import.
  n.free=clamp(n.sum/n.count,0,1)*(span>H*.08?smooth(H*.012,H*.075,top-n.rest.dot(up)):1);
  if(n.free<.06)n.free=0;n.neighbors=new Set();
 }
 const index=g.index,len=index?index.count:p.count,at=i=>index?index.getX(i):i,edges=[],known=new Set();
 function edge(a,b,kind=0){
  if(a===b)return;const id=Math.min(a,b)+':'+Math.max(a,b);if(known.has(id))return;
  const length=nodes[a].rest.distanceTo(nodes[b].rest);if(length<1e-6||length>cell*(kind?4.5:3.5))return;
  known.add(id);edges.push({a,b,length,kind});if(!kind){nodes[a].neighbors.add(b);nodes[b].neighbors.add(a)}
 }
 for(let i=0;i+2<len;i+=3){const a=ids[at(i)],b=ids[at(i+1)],c=ids[at(i+2)];edge(a,b);edge(b,c);edge(c,a)}
 if(edges.length<3)return null;
 // Weak two-hop bending constraints prevent one-cell creases from turning
 // into spikes, while allowing large-scale draping and folds.
 for(const n of nodes){let added=0;for(const j of n.neighbors)for(const k of nodes[j].neighbors){if(added>=6)break;const before=edges.length;edge(n.id,k,1);if(edges.length>before)added++}}
 const ids4=new Uint16Array(p.count*4),blend4=new Uint8Array(p.count*4);
 for(let i=0;i<p.count;i++){
  const n=nodes[ids[i]],k=3*i,o=4*i,near=[];
  // Always include the vertex's own cell and its topological neighbors.
  // A local connected neighborhood avoids blending through separate folds.
  for(const j of [n.id,...n.neighbors]){
   const q=nodes[j],dx=xyz[k]-q.rest.x,dy=xyz[k+1]-q.rest.y,dz=xyz[k+2]-q.rest.z,d=dx*dx+dy*dy+dz*dz;
   if(near.length<4||d<near[near.length-1].d){near.push({id:j,d});near.sort((a,b)=>a.d-b.d);if(near.length>4)near.pop()}
  }
  let total=0;for(const a of near){a.w=1/(a.d+cell*cell*.16);total+=a.w}
  let remaining=255;for(let j=0;j<4;j++){const a=near[j];ids4[o+j]=atlasStart+(a?.id??n.id);const w=a?Math.min(remaining,j===near.length-1?remaining:Math.round(255*a.w/total)):0;blend4[o+j]=w;remaining-=w}
 }
 g.setAttribute('rbClothNode',new THREE.Uint16BufferAttribute(ids4,4));
 g.setAttribute('rbClothBlend',new THREE.Uint8BufferAttribute(blend4,4,true));
 return {mesh,nodes,edges,atlasStart,initialized:false,H,cell};
}
export function resetClothProxy(proxy){proxy.initialized=false}
const tmp=new V();
export function simulateClothProxy(proxy,dt,H,scale,up,cfg,collide){
 const {nodes,edges}=proxy;
 const h=Math.max(0,Math.min(.1,dt));if(!(h>0))return;
 const steps=Math.max(1,Math.min(5,Math.ceil(h*60))),step=h/steps,stiff=cfg.stiffness??.8,gravity=cfg.gravity??1,recovery=cfg.recovery??.65;
 let jumped=!proxy.initialized;
 for(const n of nodes){proxy.mesh.getVertexPosition(n.rep,n.anchor).applyMatrix4(proxy.mesh.matrixWorld);if(!Number.isFinite(n.anchor.lengthSq()))n.anchor.copy(n.prevAnchor);if(n.anchor.distanceToSquared(n.prevAnchor)>H*H*.08)jumped=true}
 if(jumped){for(const n of nodes){n.x.copy(n.anchor);n.old.copy(n.anchor);n.prevAnchor.copy(n.anchor);n.velocity.set(0,0,0)}proxy.initialized=true}
 const maxOffset=H*.22;
 for(let sub=0;sub<steps;sub++){
  for(const n of nodes){
   n.old.copy(n.x);if(!n.free){n.x.copy(n.anchor);n.velocity.set(0,0,0);continue}
   n.velocity.addScaledVector(tmp.copy(n.anchor).sub(n.x),(25+recovery*35)*step)
    .addScaledVector(up,-H*3.2*gravity*step).multiplyScalar(Math.exp(-(3+recovery*6)*step)).clampLength(0,H*2.5);
   n.x.addScaledVector(n.velocity,step);
  }
  for(let iter=0;iter<4;iter++){
   for(const e of edges){
    const a=nodes[e.a],b=nodes[e.b],w=a.free+b.free;if(w<1e-7)continue;
    tmp.copy(b.x).sub(a.x);const d=tmp.length(),rest=e.length*scale;if(d<1e-8)continue;
    const gain=e.kind?.12+.16*stiff:.50+.48*stiff;
    const factor=(d-rest)*gain/(d*w);tmp.multiplyScalar(factor);
    a.x.addScaledVector(tmp,a.free);b.x.addScaledVector(tmp,-b.free);
   }
   for(const n of nodes){if(!n.free)continue;
    collide(n.x,n.anchor,n.free);
    tmp.copy(n.x).sub(n.anchor).clampLength(0,maxOffset);n.x.copy(n.anchor).add(tmp);
   }
  }
  for(const n of nodes){if(!n.free)continue;n.velocity.copy(n.x).sub(n.old).multiplyScalar(1/step).clampLength(0,H*2.5)}
 }
 for(const n of nodes){n.prevAnchor.copy(n.anchor);n.delta.copy(n.x).sub(n.anchor);if(!Number.isFinite(n.delta.lengthSq())){n.delta.set(0,0,0);n.x.copy(n.anchor);n.velocity.set(0,0,0)}}
}
