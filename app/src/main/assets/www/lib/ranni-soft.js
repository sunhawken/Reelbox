// Body-only calibration and mesh-surface wave distances for Ranni 2.0.
import * as THREE from 'three';
import {isRanniBody,isRanniStocking,primaryPart,ranniName} from './ranni-rig.js';
const V=THREE.Vector3,M=THREE.Matrix4;
const clamp=x=>Math.min(1,Math.max(0,x));
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
export function calibrateRanniSoft(poser) {
  const bodies=poser.meshes.filter(m=>isRanniBody(m)&&m.geometry.attributes.position&&m.geometry.attributes.skinIndex&&m.geometry.attributes.skinWeight);
  if(!bodies.length||!poser.J.hip_L||!poser.J.hip_R)return null;
  const H=poser.H, B=poser.basis, center=poser.J.hip_L.clone().lerp(poser.J.hip_R,.5), back=B.fwd.clone().negate();
  const hips=Object.fromEntries(['L','R'].map(s=>{const hip=poser.J['hip_'+s],knee=poser.J['knee_'+s],ax=knee.clone().sub(hip);return [s,{hip,knee,ax,len2:ax.lengthSq(),apex:null,crease:[],samples:[]}] }));
  const width=hips.L.hip.distanceTo(hips.R.hip),p=new V(),rad=new V(),rel=new V();
  const nodes=[],lookup=new Map(),whichByMesh=new Map();
  const precision=H*1e-6;
  const gate=(mesh,i,s)=>{
    const {skinIndex:si,skinWeight:sw}=mesh.geometry.attributes;
    let pelvis=0,thigh=0;
    for(let j=0;j<4;j++){
      const b=mesh.skeleton.bones[si.getComponent(i,j)],w=sw.getComponent(i,j);
      if(!b||w<=0)continue;
      const part=primaryPart(ranniName(b));
      if(part==='pelvis')pelvis+=w;else if(part==='thigh_'+s)thigh+=w;
    }
    return [pelvis,thigh];
  };
  const metrics=(mesh,i,v)=>{
    const lat=rel.copy(v).sub(center).dot(B.left),s=lat>=0?'L':'R',q=hips[s],g=gate(mesh,i,s),w=g[0]+g[1];
    if(w<.08||Math.abs(lat)<.07*width)return null;
    rel.copy(v).sub(q.hip);
    const t=rel.dot(q.ax)/q.len2, rear=rel.dot(back), lateral=Math.abs(lat);
    if(t<-.36||t>1.02||lateral>width*1.9||rear<-.13*H)return null;
    rad.copy(rel).addScaledVector(q.ax,-t);const r=rad.length();
    const bk=r>1e-8?rad.dot(back)/r:0;
    const seam=smooth(.07*width,.27*width,lateral);
    return {s,t,rear,lateral,w,thigh:g[1],pelvis:g[0],bk,r,seam};
  };
  // Weld exported triangle corners by rest position, so UV seams and
  // duplicated material vertices share one continuous surface wave.
  for(const body of bodies){
  const pos=body.geometry.attributes.position,mm=new M().multiplyMatrices(poser.toModel,body.matrixWorld),which=new Int32Array(pos.count).fill(-1);whichByMesh.set(body,which);
  for(let i=0;i<pos.count;i++){
    p.fromBufferAttribute(pos,i).applyMatrix4(mm);
    const a=metrics(body,i,p);if(!a)continue;
    const hash=[Math.round(p.x/precision),Math.round(p.y/precision),Math.round(p.z/precision)].join(',');
    let id=lookup.get(hash);
    if(id===undefined){id=nodes.length;lookup.set(hash,id);nodes.push({...a,p:p.clone(),mesh:body,vertex:i,edges:[],g:0,th:0,rp:0,dist:Infinity})}
    which[i]=id;
  }}
  for(const s of ['L','R']){
    const q=hips[s],pool=nodes.filter(a=>a.s===s&&a.w>.42&&a.t>-.23&&a.t<.55&&a.lateral>.32*width&&a.lateral<1.38*width&&a.rear>width*.27);
    if(!pool.length)return null;
    pool.sort((a,b)=>b.rear-a.rear);
    // Robust center of the outermost contiguous patch, rather than a cape
    // vertex or a one-off extrema at the center seam.
    const top=pool.filter(a=>a.rear>=pool[0].rear-.012*H);
    const mean=new V();top.forEach(a=>mean.add(a.p));mean.multiplyScalar(1/top.length);
    const closest=top.reduce((a,b)=>a.p.distanceToSquared(mean)<b.p.distanceToSquared(mean)?a:b);
    q.apex=closest.p.clone();q.seed=nodes.indexOf(closest);
    q.samples=top.sort((a,b)=>a.p.distanceToSquared(mean)-b.p.distanceToSquared(mean)).slice(0,8).map(a=>({mesh:a.mesh,vertex:a.vertex}));
  }
  for(const a of nodes){
    const q=hips[a.s],d=a.p.distanceTo(q.apex);
    const posterior=smooth(.015*H,.075*H,a.rear);
    const upper=smooth(-.32,-.04,a.t),lower=1-smooth(.38,.78,a.t);
    a.g=clamp(a.w)*a.seam*posterior*upper*lower*Math.exp(-d*d/(2*(.058*H)**2));
    a.th=clamp(a.thigh+.28*a.pelvis)*a.seam*smooth(.04,.23,a.t)*(1-smooth(.66,.98,a.t))*(.45+.55*smooth(-.35,.68,a.bk))*(1-smooth(.115*H,.15*H,a.r));
    a.rp=clamp(a.w)*a.seam*upper*(1-smooth(.72,.98,a.t))*Math.max(posterior*(1-smooth(.25,.55,a.t)),smooth(.05,.64,a.bk)*smooth(.05,.23,a.t));
  }
  for(const body of bodies){const ix=body.geometry.index,which=whichByMesh.get(body),at=i=>ix?ix.getX(i):i,count=ix?ix.count:which.length;
  for(let i=0;i+2<count;i+=3){
    const a=which[at(i)],b=which[at(i+1)],c=which[at(i+2)];
    for(const [x,y] of [[a,b],[b,c],[c,a]])if(x>=0&&y>=0&&x!==y){
      const n=nodes[x],m=nodes[y];if(n.s!==m.s||n.rp<.005||m.rp<.005)continue;
      const d=n.p.distanceTo(m.p);if(d>.09*H)continue;
      n.edges.push([y,d]);m.edges.push([x,d]);
    }
  }}
  // Dijkstra from each saved surface apex along the posterior triangle mesh.
  const heap=[];
  function push(item){let i=heap.length;heap.push(item);while(i>0){const p=(i-1)>>1;if(heap[p][1]<=item[1])break;heap[i]=heap[p];i=p}heap[i]=item}
  function pop(){const out=heap[0],last=heap.pop();if(heap.length){let i=0;while(i*2+1<heap.length){let c=i*2+1;if(c+1<heap.length&&heap[c+1][1]<heap[c][1])c++;if(heap[c][1]>=last[1])break;heap[i]=heap[c];i=c}heap[i]=last}return out}
  for(const s of ['L','R']){
    const seed=hips[s].seed;nodes[seed].dist=0;push([seed,0]);
    while(heap.length){const [i,d]=pop(),n=nodes[i];if(d!==n.dist)continue;for(const [j,len] of n.edges){const next=d+len;if(next<nodes[j].dist&&next<.55*H){nodes[j].dist=next;push([j,next])}}}
  }
  // Source exporters may split islands at material/UV boundaries. Retain
  // graph geodesics where available; for a disconnected eligible patch use
  // a conservative same-side surface-distance estimate. Never assign a wave
  // to vertices outside the calibrated skin mask.
  const graphReachable=nodes.filter(a=>Number.isFinite(a.dist)&&a.rp>.005).length;
  for(const a of nodes)if(!Number.isFinite(a.dist)&&a.rp>.005){
    a.dist=a.p.distanceTo(hips[a.s].apex)*1.18;
  }
  const make=m=>({m,G:new Float32Array(m.geometry.attributes.position.count*2),T:new Float32Array(m.geometry.attributes.position.count*2),R:new Float32Array(m.geometry.attributes.position.count*2),side:new Float32Array(m.geometry.attributes.position.count)});
  const attrs=[];let count=0;
  function write(A,i,a,atten=1){
    const side=a.s==='L'?0:1,o=i*2+side;
    A.G[o]=a.g*atten;A.T[o]=a.th*atten;A.side[i]=side===0?1:0;
    if(Number.isFinite(a.dist)){A.R[i*2]=a.dist/H;A.R[i*2+1]=a.rp*atten;}
    if(a.g*atten>.05||a.th*atten>.05||A.R[i*2+1]>.05)count++;
  }
  for(const body of bodies){const A=make(body),which=whichByMesh.get(body);if(!which.some(i=>i>=0))continue;attrs.push(A);for(let i=0;i<which.length;i++){if(which[i]>=0)write(A,i,nodes[which[i]])}}
  for(const a of nodes)if(Number.isFinite(a.dist)&&a.rp>.3&&a.t>.37&&a.t<.46&&a.bk>.55)hips[a.s].crease.push(a.dist/H);
  // Only fitted stockings inherit nearby body skin values. Hair, hat, ring,
  // ghost, cape and other accessories don't enter the tissue solver.
  const cell=.026*H,grid=new Map(),bucket=v=>[Math.floor(v.x/cell),Math.floor(v.y/cell),Math.floor(v.z/cell)];
  for(const a of nodes){if(Math.max(a.g,a.th,a.rp)<.005)continue;const k=bucket(a.p).join(',');if(!grid.has(k))grid.set(k,[]);grid.get(k).push(a)}
  for(const mesh of poser.meshes.filter(isRanniStocking)){
    const A=make(mesh),P=mesh.geometry.attributes.position,mat=new M().multiplyMatrices(poser.toModel,mesh.matrixWorld);attrs.push(A);
    for(let i=0;i<P.count;i++){
      p.fromBufferAttribute(P,i).applyMatrix4(mat);const a=metrics(mesh,i,p);if(!a)continue;
      const [x,y,z]=bucket(p);let best=null,bd=(.049*H)**2;
      for(let X=x-2;X<=x+2;X++)for(let Y=y-2;Y<=y+2;Y++)for(let Z=z-2;Z<=z+2;Z++){
        for(const n of grid.get([X,Y,Z].join(','))||[]){if(n.s!==a.s)continue;const d=n.p.distanceToSquared(p);if(d<bd){best=n;bd=d}}
      }
      if(best)write(A,i,best,1-smooth(.008*H,.049*H,Math.sqrt(bd)));
    }
  }
  const samplePoint=(indices,out)=>{
    out.set(0,0,0);const v=new V();
    for(const {mesh,vertex} of indices){v.fromBufferAttribute(mesh.geometry.attributes.position,vertex);mesh.applyBoneTransform(vertex,v);out.add(v.applyMatrix4(mesh.matrixWorld))}
    return out.multiplyScalar(1/indices.length);
  };
  return {attrs,hips,count,body:bodies[0],samplePoint,nodeCount:nodes.length,graphReachable,reachable:nodes.filter(a=>Number.isFinite(a.dist)&&a.rp>.005).length};
}
