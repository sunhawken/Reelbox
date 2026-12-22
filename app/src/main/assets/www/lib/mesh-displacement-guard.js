// Bound surface displacement by the original local edge lengths. Weld
// duplicate UV/material corners; inactive neighbors pin the boundary.
// No assumptions about anatomy or effect type.
export class MeshDisplacementGuard{
 constructor(base,index,active,options={}){
  const count=base.length/3,ids=new Int32Array(count),nodes=[],lookup=new Map();
  // Blender meshes are often Z-up or otherwise rotated in bind space.
  // Use the largest source extent, not an assumed vertical axis.
  const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
  for(let i=0;i<count;i++)for(let j=0;j<3;j++){const v=base[3*i+j];min[j]=Math.min(min[j],v);max[j]=Math.max(max[j],v)}
  const scale=Math.max(1e-6,...max.map((v,j)=>v-min[j])),eps=scale*1e-6;
  for(let i=0;i<count;i++){
   const k=3*i,key=`${Math.round(base[k]/eps)},${Math.round(base[k+1]/eps)},${Math.round(base[k+2]/eps)}`;
   let id=lookup.get(key);if(id===undefined){id=nodes.length;lookup.set(key,id);nodes.push({i,active:false,neighbors:new Map(),members:[]})}
   ids[i]=id;
  }
  for(const i of active){const n=nodes[ids[i]];n.active=true;n.members.push(i)}
  const hot=[];for(let i=0;i<nodes.length;i++)if(nodes[i].active)hot.push(i);
  const length=(a,b)=>Math.hypot(base[3*a]-base[3*b],base[3*a+1]-base[3*b+1],base[3*a+2]-base[3*b+2]);
  const len=index?index.count:count,at=i=>index?index.getX(i):i;
  for(let i=0;i+2<len;i+=3){const tri=[ids[at(i)],ids[at(i+1)],ids[at(i+2)]];
   for(let j=0;j<3;j++){const a=tri[j],b=tri[(j+1)%3];if(a===b||!nodes[a].active&&!nodes[b].active)continue;const d=length(nodes[a].i,nodes[b].i);if(d<eps)continue;nodes[a].neighbors.set(b,d);nodes[b].neighbors.set(a,d)}
  }
  this.nodes=nodes;this.hot=hot;this.ids=ids;this.cap=scale*Math.min(.022,Math.max(.004,options.capScale??.008));
  for(const id of hot){const n=nodes[id];n.edges=Array.from(n.neighbors,([j,d])=>({k:3*j,d,weight:1/Math.max(d,this.cap*.08),factor:nodes[j].active?.55:1}));n.neighbors.clear()}this.delta=new Float32Array(count*3);this.a=new Float32Array(nodes.length*3);this.b=new Float32Array(this.a.length);
  // All UV corners of an active point share one displacement, including
  // corners that were just below the effect's selection threshold.
  this.vertices=[];for(let i=0;i<count;i++)if(nodes[ids[i]].active)this.vertices.push(i);
 }
 clear(){this.delta.fill(0)}
 write(i,x,y,z){const k=3*i;this.delta[k]=x;this.delta[k+1]=y;this.delta[k+2]=z}
 resolve(){
  let a=this.a,b=this.b;a.fill(0);b.fill(0);
  for(const id of this.hot){const n=this.nodes[id],k=3*id;let x=0,y=0,z=0;for(const i of n.members){x+=this.delta[3*i];y+=this.delta[3*i+1];z+=this.delta[3*i+2]}const l=Math.hypot(x,y,z),s=Math.min(1/n.members.length,this.cap/Math.max(l,1e-12));a[k]=x*s;a[k+1]=y*s;a[k+2]=z*s}
  // Several Jacobi passes smooth high-frequency differences. Then bound
  // each edge's relative displacement, preserving the original silhouette.
  for(let pass=0;pass<2;pass++){
   for(const id of this.hot){const k=3*id,n=this.nodes[id];let x=a[k],y=a[k+1],z=a[k+2],sx=0,sy=0,sz=0,w=0;
    for(const e of n.edges){const t=e.k,weight=e.weight;sx+=a[t]*weight;sy+=a[t+1]*weight;sz+=a[t+2]*weight;w+=weight}
    if(w){const dx=sx/w-x,dy=sy/w-y,dz=sz/w-z;
     // Do not attenuate a coherent, already smooth displacement field.
     const l=Math.hypot(dx,dy,dz),limit=this.cap*.12;
     const mix=l>limit?Math.min(.30,(l-limit)/Math.max(l,1e-12)):0;
     x+=dx*mix;y+=dy*mix;z+=dz*mix;
    }
    for(const e of n.edges){const t=e.k,dx=x-a[t],dy=y-a[t+1],dz=z-a[t+2],l2=dx*dx+dy*dy+dz*dz,lim=.42*e.d;if(l2>lim*lim){const c=(1-lim/Math.sqrt(l2))*e.factor;x-=dx*c;y-=dy*c;z-=dz*c}}
    b[k]=x;b[k+1]=y;b[k+2]=z;
   }
   [a,b]=[b,a];
  }
  for(const i of this.vertices){const k=3*i,t=3*this.ids[i];this.delta[k]=a[t];this.delta[k+1]=a[t+1];this.delta[k+2]=a[t+2]}
  return this.delta;
 }
}
