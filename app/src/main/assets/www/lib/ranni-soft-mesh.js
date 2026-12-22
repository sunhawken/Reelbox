// Ranni-only CPU fallback: deform bind-space vertices using the inverse
// animated skin matrix. Independent of WebGL shader hooks, and particles
// sample the exact same deformed vertices. Keep immutable source geometry.
import * as THREE from 'three';
import {MeshDisplacementGuard} from './mesh-displacement-guard.js';
const V=THREE.Vector3,M=THREE.Matrix4,N=THREE.Matrix3;
export class RanniSoftMesh {
  constructor(attrs){
    this.meshes=[];
    for(const A of attrs){
      const m=A.m,g=m.geometry,{position:p,normal,skinIndex:si,skinWeight:sw}=g.attributes;
      if(!m.isSkinnedMesh||!si||!sw||!normal)continue;
      const vertices=[],base=new Float32Array(p.array),groups=new Map();
      for(let i=0;i<p.count;i++){
        const k=2*i;
        if(A.G[k]+A.G[k+1]+A.T[k]+A.T[k+1]<=.0005&&A.R[k+1]<=.0005)continue;
        const weights=[];
        for(let j=0;j<4;j++)if(sw.getComponent(i,j)>0)weights.push([si.getComponent(i,j),sw.getComponent(i,j)]);
        const key=weights.map(([b,w])=>b+':'+w).join('/');
        let group=groups.get(key);
        if(!group){group={weights,vertices:[],world:new M(),inv:new N(),normal:new N()};groups.set(key,group)}
        group.vertices.push(i);vertices.push(i);
      }
      if(!vertices.length)continue;
      p.setUsage(THREE.DynamicDrawUsage);
      const guard=new MeshDisplacementGuard(base,g.index,vertices);
      const usedBones=[...new Set([...groups.values()].flatMap(g=>g.weights.map(([b])=>b)))];
      this.meshes.push({m,p,normal,base,guard,groups:[...groups.values()],vertices:guard.vertices,dirty:false,usedBones,bones:m.skeleton.bones.map(()=>new M())});
    }
    this.active=new Set(this.meshes.map(v=>v.m));
    this.tmp={p:new V(),q:new V(),n:new V(),morph:new V(),blend:new M(),pre:new M(),tmp:new M()};
  }
  has(m){return this.active.has(m)}
  capture(){for(const a of this.meshes){a.base.set(a.p.array);a.overlayAfter??=new Float32Array(a.p.array.length)}}
  restore(){
    for(const a of this.meshes)if(a.dirty){
      for(const i of a.vertices){const k=i*3;if(a.overlayAfter&&(a.p.array[k]!==a.overlayAfter[k]||a.p.array[k+1]!==a.overlayAfter[k+1]||a.p.array[k+2]!==a.overlayAfter[k+2]))continue;a.p.array[k]=a.base[k];a.p.array[k+1]=a.base[k+1];a.p.array[k+2]=a.base[k+2]}
      a.p.needsUpdate=true;a.dirty=false;
    }
  }
  apply(effect){
    const {p,q,n,morph,blend,pre,tmp}=this.tmp;
    for(const a of this.meshes){
      const {m,base,normal,groups,bones,guard}=a;
      if(!m.visible)continue;
      guard.clear();
      const sk=m.skeleton;
      const morphBase=m.geometry.morphTargetsRelative?1:1-(m.morphTargetInfluences||[]).reduce((sum,w)=>sum+w,0);
      if(Math.abs(morphBase)<.001)continue;
      const shape=m.geometry.morphAttributes.position||[],influences=m.morphTargetInfluences||[];
      const activeShapes=shape.map((attr,i)=>({attr,w:influences[i]||0})).filter(x=>x.w!==0);
      pre.multiplyMatrices(m.matrixWorld,m.bindMatrixInverse);
      for(const i of a.usedBones)bones[i].multiplyMatrices(sk.bones[i].matrixWorld,sk.boneInverses[i]);
      for(const group of groups){
        const el=blend.elements;el.fill(0);
        for(const [b,w] of group.weights){const e=bones[b].elements;for(let j=0;j<16;j++)el[j]+=e[j]*w}
        group.world.multiplyMatrices(pre,tmp.multiplyMatrices(blend,m.bindMatrix));
        group.inv.setFromMatrix4(group.world);
        if(Math.abs(group.inv.determinant())<1e-12)continue;
        group.inv.invert();group.normal.copy(group.inv).transpose();
        for(const i of group.vertices){
          const k=i*3;
          // Match getVertexPosition without recomputing the same bone
          // matrices or iterating ignored shape keys for every vertex.
          p.set(base[k],base[k+1],base[k+2]).multiplyScalar(morphBase);
          for(const {attr,w} of activeShapes)p.addScaledVector(morph.fromBufferAttribute(attr,i),w);
          p.applyMatrix4(group.world);
          q.copy(p);n.fromBufferAttribute(normal,i).applyMatrix3(group.normal).normalize();
          effect.deformSurfacePoint(m,i,q,n);
          q.sub(p).applyMatrix3(group.inv).divideScalar(morphBase);
          if(!Number.isFinite(q.x+q.y+q.z))continue;
          guard.write(i,q.x,q.y,q.z);
        }
      }
      const delta=guard.resolve();for(const i of guard.vertices){const k=3*i;a.p.setXYZ(i,base[k]+delta[k],base[k+1]+delta[k+1],base[k+2]+delta[k+2]);}
      if(a.overlayAfter)a.overlayAfter.set(a.p.array);a.p.needsUpdate=true;a.dirty=true;
    }
  }
}
