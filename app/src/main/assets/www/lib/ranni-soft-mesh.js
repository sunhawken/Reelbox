// Ranni-only CPU fallback: deform bind-space vertices using the inverse
// animated skin matrix. Independent of WebGL shader hooks, and particles
// sample the exact same deformed vertices. Keep immutable source geometry.
import * as THREE from 'three';
import {MeshDisplacementGuard} from './mesh-displacement-guard.js';
const V=THREE.Vector3,M=THREE.Matrix4,N=THREE.Matrix3;
export class RanniSoftMesh {
  constructor(attrs,options={}){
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
      const guard=new MeshDisplacementGuard(base,g.index,vertices,options);
      const usedBones=[...new Set([...groups.values()].flatMap(g=>g.weights.map(([b])=>b)))];
      const item={m,p,normal,base,guard,groups:[...groups.values()],vertices:guard.vertices,dirty:false,usedBones,bones:m.skeleton.bones.map(()=>new M())};
      if(options.updateNormals){
        const index=g.index,len=index?index.count:p.count,at=i=>index?index.getX(i):i,adj=new Map(),active=new Set(guard.vertices);
        const {ids}=guard,affected=new Set(),members=new Map(),area=new Map();
        const v0=new V(),v1=new V(),v2=new V();
        // Cache faces that can change and all neighboring welded point IDs.
        for(let i=0;i+2<len;i+=3){
          const tri=[at(i),at(i+1),at(i+2)];
          if(!tri.some(j=>active.has(j)))continue;
          tri.forEach(j=>affected.add(ids[j]));
          for(const j of tri)if(active.has(j)){let list=adj.get(j);if(!list)adj.set(j,list=[]);list.push(tri)}
        }
        // Include unchanged adjacent faces in the denominator, preventing
        // abrupt normal changes when a crest moves between triangles.
        for(let i=0;i+2<len;i+=3){
          const tri=[at(i),at(i+1),at(i+2)],keys=new Set(tri.map(j=>ids[j]));
          if(![...keys].some(j=>affected.has(j)))continue;
          v0.fromArray(base,tri[0]*3);v1.fromArray(base,tri[1]*3).sub(v0);v2.fromArray(base,tri[2]*3).sub(v0);
          const w=v1.cross(v2).length();
          for(const id of keys)if(affected.has(id))area.set(id,(area.get(id)||0)+w);
        }
        for(let i=0;i<p.count;i++){const id=ids[i];if(!affected.has(id))continue;let list=members.get(id);if(!list)members.set(id,list=[]);list.push(i)}
        item.normalPatch={adj,saved:new Map(),ids,members,area};
      }
      this.meshes.push(item);
    }
    this.active=new Set(this.meshes.map(v=>v.m));
    this.tmp={p:new V(),q:new V(),n:new V(),morph:new V(),blend:new M(),pre:new M(),tmp:new M()};
  }
  has(m){return this.active.has(m)}
  capture(){for(const a of this.meshes){a.base.set(a.p.array);a.overlayAfter??=new Float32Array(a.p.array.length)}}
  restore(){
    for(const a of this.meshes)if(a.dirty){
      for(const i of a.vertices){const k=i*3;if(a.overlayAfter&&(a.p.array[k]!==a.overlayAfter[k]||a.p.array[k+1]!==a.overlayAfter[k+1]||a.p.array[k+2]!==a.overlayAfter[k+2]))continue;a.p.array[k]=a.base[k];a.p.array[k+1]=a.base[k+1];a.p.array[k+2]=a.base[k+2]}
      if(a.normalPatch){for(const [i,x] of a.normalPatch.saved)a.normal.setXYZ(i,x[0],x[1],x[2]);a.normalPatch.saved.clear();a.normal.needsUpdate=true}
      a.p.needsUpdate=true;a.dirty=false;
    }
  }
  updatePatchNormals(a,delta,gain=1){
    const {adj,saved,ids,members,area}=a.normalPatch,triangles=new Set(),sums=new Map(),v0=new V(),v1=new V(),v2=new V(),old=new V(),now=new V();
    for(const i of a.vertices){const k=i*3;if(Math.abs(delta[k])+Math.abs(delta[k+1])+Math.abs(delta[k+2])>1e-7)for(const tri of adj.get(i)||[])triangles.add(tri)}
    const face=(arr,tri,out)=>{v0.fromArray(arr,tri[0]*3);v1.fromArray(arr,tri[1]*3).sub(v0);v2.fromArray(arr,tri[2]*3).sub(v0);return out.crossVectors(v1,v2)};
    for(const tri of triangles){face(a.base,tri,old);face(a.p.array,tri,now);if(old.lengthSq()<1e-18||now.lengthSq()<1e-18)continue;
      const w=old.length();now.normalize().sub(old.normalize()).multiplyScalar(w);
      for(const id of new Set(tri.map(i=>ids[i]))){let v=sums.get(id);if(!v)sums.set(id,v=new V());v.add(now)}
    }
    for(const [id,v] of sums){
      const weight=area.get(id);if(!(weight>1e-12))continue;
      v.multiplyScalar(Math.min(4,gain)/weight);
      for(const i of members.get(id)||[]){const x=[a.normal.getX(i),a.normal.getY(i),a.normal.getZ(i)];saved.set(i,x);
        v0.fromArray(x).add(v).normalize();a.normal.setXYZ(i,v0.x,v0.y,v0.z)}
    }
    if(saved.size)a.normal.needsUpdate=true;
  }
  apply(effect,{normalGain=.35,normals=true}={}){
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
      if(a.normalPatch&&normals&&normalGain>0)this.updatePatchNormals(a,delta,normalGain);
      if(a.overlayAfter)a.overlayAfter.set(a.p.array);a.p.needsUpdate=true;a.dirty=true;
    }
  }
}
