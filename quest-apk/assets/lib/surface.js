import * as T from 'three';
const V=T.Vector3;
const a=new V(),b=new V(),c=new V(),n=new V(),dir=new V(),start=new V(),end=new V(),near=new V(),tmp=new V();
const tri=new T.Triangle(a,b,c),box=new T.Box3(),probeBox=new T.Box3(),handBox=new T.Box3();
const hit=new V(),weights=new V();
let frame=0;
function vertex(row,i,out){
 const xyz=row.xyz,k=i*3;
 if(row.stamp[i]!==frame){
  row.m.getVertexPosition(i,out).applyMatrix4(row.m.matrixWorld);
  out.toArray(xyz,k);row.stamp[i]=frame;
 }else out.fromArray(xyz,k);
 return out;
}
function regionAt(row,i){
 const w=row.m.geometry.attributes.qRegion.array;
 let index=-1,max=.12;
 for(let j=0;j<4;j++)if(w[i*4+j]>max){index=j;max=w[i*4+j]}
 return index;
}
// Index actual mesh faces by a nearby animated vertex. Large faces get a separate
// list, so a sparse mesh cannot have gaps between the broad-phase samples.
export function buildFaces(row,buckets,unit){
 const g=row.m.geometry,pos=g.attributes.position,idx=g.index?.array;
 row.xyz=new Float32Array(pos.count*3);row.stamp=new Uint32Array(pos.count);
 row.groups=Array.from({length:row.indices.length},()=>[]);row.large=[];
 row.margin=unit*2.8;
 const mat=row.m.matrixWorld;
 for(let k=0;k+2<(idx?idx.length:pos.count);k+=3){
  const i=idx?idx[k]:k,j=idx?idx[k+1]:k+1,l=idx?idx[k+2]:k+2;
  a.fromBufferAttribute(pos,i);b.fromBufferAttribute(pos,j);c.fromBufferAttribute(pos,l);
  const broad=Math.max(a.distanceToSquared(b),a.distanceToSquared(c),b.distanceToSquared(c))*mat.getMaxScaleOnAxis()**2>unit*unit*2.25;
  if(broad)row.large.push(i,j,l);else row.groups[buckets[i]].push(i,j,l);
 }
}
function readTri(row,i,j,k){
 vertex(row,i,a);vertex(row,j,b);vertex(row,k,c);
}
export function sweep(t,h){
 frame++;
 let locked=h.lock;const previousLock=locked;
 const prev=h.prev;
 const probes=h.probes;
 if(prev&&(prev.length!==probes.length||prev[0].distanceToSquared(probes[0][0])>1.25**2)){h.prev=null;locked=null;h.offset.set(0,0,0)}
 let best=null,first=2,score=-1;
 if(locked){
  const {row,i,j,k,bary,point,normal,index,radius}=locked;
  readTri(row,i,j,k);
  const now=a.clone().multiplyScalar(bary.x).addScaledVector(b,bary.y).addScaledVector(c,bary.z);
  const rel=probes[index][0].clone().sub(now),gap=normal.dot(rel);
  // Measure sliding independently of the depth of the press. A tracker moving
  // through a curved surface must not start a second sweep inside that surface.
  if(t.worn&&locked.entry&&row.m.visible&&now.distanceTo(point)<.24){
    const entry=locked.entry,along=rel.dot(entry);
    const cross=tmp.copy(rel).addScaledVector(entry,-along).length();
    if(gap<=radius+.001 && along<=radius+.004 && cross<.073){
     point.copy(now);locked.depth=Math.max(0,radius-gap);
     remember(h);return locked;
    }
    if(gap>radius+.001||along>radius+.004){
     remember(h);return null;
    }
  }
  const side=rel.addScaledVector(normal,-gap).length();
  const pull=h.pinched&&h.pull&&point.region>=2&&h.pull.distanceTo(h.anchor)<.16;
  if(!row.m.visible||!Number.isFinite(gap)||now.distanceTo(point)>.24||(!pull&&(gap>radius+.001||side>.085)))locked=null;
  else{
   point.copy(now);locked.depth=Math.max(0,radius-gap);
   if(side<.012||pull||gap<-.09){remember(h);return locked}
   best=locked;score=-.01;
  }
 }
 handBox.makeEmpty();
 for(let p=0;p<probes.length;p++){
  handBox.expandByPoint(probes[p][0]);
  if(h.prev)handBox.expandByPoint(h.prev[p]);
 }
 handBox.expandByScalar(.055);
 if(locked)handBox.expandByPoint(locked.point);
 const paths=h.paths||(h.paths=[]);
 for(let p=0;p<probes.length;p++){
  const [q,r]=probes[p],sliding=locked&&p===locked.index;
  const path=paths[p]||(paths[p]={box:new T.Box3(),a:new V(),b:new V()});
  path.a.copy(h.prev?.[p]||q);path.b.copy(q);
  if(sliding){
   path.a.copy(locked.point).addScaledVector(locked.normal,r+.005);
   path.b.addScaledVector(locked.normal,locked.depth);
  }
  path.box.makeEmpty().expandByPoint(path.a).expandByPoint(path.b).expandByScalar(r+(sliding?.017:.004));
 }
 const scale=t.model.matrixWorld.getMaxScaleOnAxis()/t.surfaceScale;
 function search(row,list){
  for(let f=0;f<list.length;f+=3){
   const i=list[f],j=list[f+1],k=list[f+2];
   if(t.worn&&((row.arms[i]|row.arms[j]|row.arms[k])&(h.side==='L'?1:2)))continue;
   readTri(row,i,j,k);
   box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
   if(!box.intersectsBox(handBox))continue;
   tri.getNormal(n);if(!(n.lengthSq()>.9))continue;
   if(t.worn&&row.flip)n.negate();
   const nx=n.x,ny=n.y,nz=n.z;
   for(let p=0;p<probes.length;p++){
    const path=paths[p];
    if(!path.box.intersectsBox(box))continue;
    const goal=probes[p][0],radius=probes[p][1]+.003;
    const sliding=locked&&p===locked.index;
    start.copy(path.a);end.copy(path.b);
    if(previousLock&&!locked&&tmp.subVectors(end,start).dot(previousLock.normal)>0&&tmp.subVectors(end,previousLock.point).dot(previousLock.normal)>radius+.008)continue;
    n.set(nx,ny,nz);
    if(t.worn){
     if(locked&&n.dot(locked.normal)<.35)continue;
     if(tmp.subVectors(start,a).dot(n)<-radius*.5)continue;
    }else if(locked){if(n.dot(locked.normal)<0)n.negate();if(n.dot(locked.normal)<.55)continue}
    else if(previousLock&&previousLock.point.region>=0&&previousLock.point.region<2&&tmp.subVectors(end,start).dot(previousLock.normal)>0){
     // On withdrawal the raw tracker may still be behind the skin.
     // Never reinterpret that as a new impact from inside.
     if(n.dot(previousLock.normal)<0)n.negate();
     if(tmp.subVectors(end,a).dot(n)>=radius)continue;
    }
    else if(tmp.subVectors(start,a).dot(n)<0)n.negate();
    const d0=tmp.subVectors(start,a).dot(n),d1=tmp.subVectors(end,a).dot(n);
    const travel=d0-d1;
    let time=1;
    if(!sliding&&travel>1e-6&&d0>radius&&d1<=radius){
     time=(d0-radius)/travel;
     hit.lerpVectors(start,end,time);
    }else hit.copy(end);
    if(time>first+.001)continue;
    tri.closestPointToPoint(hit,near);
    const distance=hit.distanceTo(near);
    if(distance>radius+(sliding?.014:.0003)){
     if(time===1||first<1)continue;
     // A fast motion may cross the triangle beyond its expanded edge.
     if(d1<0){hit.lerpVectors(start,end,d0/travel);tri.closestPointToPoint(hit,near)}
     else{hit.copy(end);tri.closestPointToPoint(hit,near)}
     if(hit.distanceTo(near)>radius)continue;
    }
    const depth=Math.max(0,radius-tmp.subVectors(goal,near).dot(n));
    const merit=sliding?.5-distance:Math.min(depth,.4)-distance*.25;
    if(time>=first-.001&&merit<=score)continue;
    if(!tri.getBarycoord(near,weights)||!Number.isFinite(depth))continue;
    const point=near.clone();point.region=regionAt(row,weights.x>weights.y&&weights.x>weights.z?i:weights.y>weights.z?j:k);

    if(point.region<0)point.region=row.regions[row.current]??-1;
    best={point,normal:n.clone(),depth,index:p,radius,row,i,j,k,bary:weights.clone()};
    if(t.worn){
     const approach=tmp.subVectors(start,end);
     if(approach.lengthSq()>.000002 && approach.normalize().dot(n)>.35){
       best.entry=approach.clone();
       best.normal.lerp(approach,.65).normalize();
       best.depth=Math.max(0,radius-tmp.subVectors(goal,near).dot(best.normal));
     }else best.entry=n.clone();
    }
    score=merit;first=time;
   }
  }
 }
 for(const row of t.rows){
  if(!row.m.visible)continue;
  row.flip=row.m.matrixWorld.determinant()<0;
  const margin=row.margin*scale;
  for(let g=0;g<row.groups.length;g++){
   if(!row.groups[g].length)continue;
   const center=t.cloud[row.base+g];if(!center)continue;
   if(center.x<handBox.min.x-margin||center.x>handBox.max.x+margin||center.y<handBox.min.y-margin||center.y>handBox.max.y+margin||center.z<handBox.min.z-margin||center.z>handBox.max.z+margin)continue;
   row.current=g;search(row,row.groups[g]);
  }
  row.current=-1;search(row,row.large);
 }
 remember(h);
 return best;
}
function remember(h){
 if(!h.prev)h.prev=h.probes.map(([p])=>p.clone());
 else h.probes.forEach(([p],i)=>h.prev[i].copy(p));
}
