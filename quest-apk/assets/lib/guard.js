import * as T from 'three';

// Guard the GPU bone palette. Keep the last good pose in model coordinates,
// so moving or resizing the complete avatar never causes a false teleport.
export function protectSkin(model,span){
 const seen=new Set(),inv=new T.Matrix4(),local=new T.Matrix4(),out=new T.Matrix4();
 const limit=Math.max(.001,span)*2.5;
 model.traverse(m=>{
  if(!m.isSkinnedMesh||seen.has(m.skeleton))return;
  const sk=m.skeleton;seen.add(sk);
  const update=sk.update;
  const used=new Set(),a=m.geometry.attributes;
  for(const part of listMeshes(model,sk)){
   const {skinIndex:si,skinWeight:sw}=part.geometry.attributes;
   if(!si||!sw)continue;
   for(let i=0;i<si.count;i++)for(let k=0;k<4;k++)if(sw.getComponent(i,k)>0)used.add(si.getComponent(i,k));
  }
  const entries=[...used].filter(i=>i<sk.bones.length).map(i=>({offset:i*16,prev:new T.Matrix4(),origin:new T.Vector3(),scale:0}));
  sk.rejectedFrames=0;
  sk.update=function(){
   update.call(this);
   const data=this.boneMatrices;
   inv.copy(model.matrixWorld).invert();
   let bad=false;
   for(const e of entries){
    local.fromArray(data,e.offset).premultiply(inv);
    const x=local.elements,s=local.getMaxScaleOnAxis();
    if(!e.scale&&Number.isFinite(s)&&s>0){
     e.origin.setFromMatrixPosition(local);e.scale=s;
    }
    const d=(x[12]-e.origin.x)**2+(x[13]-e.origin.y)**2+(x[14]-e.origin.z)**2;
    if(!(d<limit*limit&&s<=e.scale*5&&Number.isFinite(x[3]+x[7]+x[11]+x[15]))){
     out.multiplyMatrices(model.matrixWorld,e.prev).toArray(data,e.offset);bad=true;
    }else e.prev.copy(local);
   }
   if(bad)this.rejectedFrames++;
  };
  sk.update();
 });
}
function listMeshes(model,skeleton){
 const list=[];model.traverse(m=>{if(m.isSkinnedMesh&&m.skeleton===skeleton)list.push(m)});return list;
}
