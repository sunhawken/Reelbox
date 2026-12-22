import * as T from 'three';
import {Reflector} from 'three/addons/objects/Reflector.js';
import {mirrorSize,mirrorQuality} from './vr.js';

function photos(mode,action){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open('ReelboxQuestPhotos',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('shots',{autoIncrement:true});
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('shots',mode);
      const result=action(tx.objectStore('shots'));
      tx.oncomplete=()=>{db.close();resolve(result.result)};
      tx.onabort=()=>{db.close();reject(tx.error)};
    };
  });
}

export async function gallery(){
  const list=document.getElementById('questPhotos');
  for(const a of list.querySelectorAll('a'))URL.revokeObjectURL(a.href);
  list.replaceChildren();
  try{
    const keys=await photos('readonly',s=>s.getAllKeys());
    if(!keys.length)list.textContent='No photos yet';
    for(const id of keys.reverse()){
      const item=await photos('readonly',s=>s.get(id));
      if(!item)continue;
      const row=document.createElement('div'),a=document.createElement('a'),img=new Image(),del=document.createElement('button');
      a.href=URL.createObjectURL(item.blob);a.download=item.name;
      img.src=a.href;img.loading='lazy';img.style.width='100%';img.alt=item.name;
      a.style.color='#75efd4';a.append(img,'Download PNG');
      del.textContent='Delete';del.className='btn';del.style.margin='8px';
      del.onclick=async()=>{if(confirm('Delete this local photo?')){await photos('readwrite',s=>s.delete(id));URL.revokeObjectURL(a.href);row.remove()}};
      row.append(a,del);list.append(row);
    }
  }catch{list.textContent='Photo storage unavailable'}
}

export class CameraKit{
  constructor(vr,menu){
    this.vr=vr;this.menu=menu;this.side='L';this.delay=3;this.mode='off';this.status='Ready';
    this.lens=new T.PerspectiveCamera(76,16/9,.035,100);
    this.small=this.target(512,288);
    this.screen=new T.Mesh(new T.PlaneGeometry(.32,.18),new T.MeshBasicMaterial({map:this.small.texture,toneMapped:false}));
    this.screen.scale.x=-1;
    const [mw,mh]=mirrorSize(vr.opts?.mirrorQuality,true);
    this.mirror=new Reflector(new T.CircleGeometry(.135,64),{textureWidth:mw,textureHeight:mh,multisample:0,clipBias:.003,color:0xffffff});
    const rim=new T.Mesh(new T.RingGeometry(.135,.143,64),new T.MeshBasicMaterial({color:0x69e5cb,side:T.DoubleSide}));
    this.mirror.add(rim);
    this.mirror.visible=this.screen.visible=false;
    vr.scene.add(this.mirror,this.screen);
    const canvas=document.createElement('canvas');canvas.width=512;canvas.height=96;
    this.ctx=canvas.getContext('2d');
    const map=new T.CanvasTexture(canvas);map.colorSpace=T.SRGBColorSpace;
    this.badge=new T.Mesh(new T.PlaneGeometry(.32,.06),new T.MeshBasicMaterial({map,depthTest:false,transparent:true,toneMapped:false}));
    this.badge.renderOrder=6000;this.badge.visible=false;vr.scene.add(this.badge);
  }
  setMirrorQuality(q){const [w,h]=mirrorSize(q,true);this.mirror.getRenderTarget().setSize(w,h)}
  target(w,h){return new T.WebGLRenderTarget(w,h,{colorSpace:T.SRGBColorSpace})}
  show(mode){
    this.mode=mode;this.pending=null;this.menu.panel.visible=false;
  }
  arm(kind){
    if(this.busy)return;
    this.show(kind==='Selfie'?'selfie':'off');
    this.pending={kind,left:this.delay};
  }
  items(){
    const m=this.menu;
    return [
      ['‹ Main menu',()=>m.photoPage=false],['Hide menu',()=>m.panel.visible=false],
      ['Hand mirror',()=>this.show('mirror'),this.mode==='mirror'],['Selfie preview',()=>this.show('selfie'),this.mode==='selfie'],
      ['Left hand',()=>this.side='L',this.side==='L'],['Right hand',()=>this.side='R',this.side==='R'],
      ...[1,3,5].map(n=>[n+' second timer',()=>this.delay=n,this.delay===n]),
      ['Put away',()=>this.show('off')],
      ['Take selfie',()=>this.arm('Selfie')],['Screenshot',()=>this.arm('Screenshot')],
      ['Mirror: '+mirrorQuality(this.vr.opts?.mirrorQuality).toUpperCase(),()=>this.onMirrorQuality?.(mirrorQuality(this.vr.opts?.mirrorQuality)==='high'?'low':'high')],['Gallery · Exit VR',()=>{document.getElementById('photoList').open=true;this.vr.end()}]
    ];
  }
  message(text){
    if(this.closed)return;
    this.status=text;this.notice=2;
    if(this.menu.panel.visible)this.menu.paint([]);
  }
  update(inp,dt){
    const h=inp.head,w=inp.hands[this.side]?.wrist;
    this.mirror.visible=this.mode==='mirror'&&!!w;
    this.screen.visible=this.mode==='selfie'&&!!w;
    const prop=this.mode==='mirror'?this.mirror:this.screen;
    if(prop.visible){
      prop.position.copy(w);prop.position.y+=.18;
      prop.lookAt(h.pos);
    }
    this.notice=Math.max(0,(this.notice||0)-dt);
    let label=this.notice?this.status:'';
    if(this.mode!=='off'&&!w)label='Show '+(this.side==='L'?'left':'right')+' hand';
    const p=this.pending;
    if(p&&(p.kind!=='Selfie'||w)){
      p.left-=dt;label=p.kind+'   '+Math.ceil(p.left);
      if(p.left<=0){
        this.pending=null;this.busy=true;
        try{this.render(h,p.kind,true)}catch(e){this.busy=false;this.message('Capture failed');console.error(e)}
        label='Saving…';
      }
    }
    if(this.screen.visible&&!this.busy&&(this.next=(this.next||0)-dt)<=0){
      this.next=.066;this.render(h,'Selfie',false);
    }
    this.badge.visible=!!label;
    if(label){
      this.badge.position.set(0,.19,-.72).applyQuaternion(h.quat).add(h.pos);this.badge.quaternion.copy(h.quat);
      if(label!==this.last){
        const c=this.ctx;c.fillStyle='#112335';c.fillRect(0,0,512,96);c.fillStyle='#86ffe1';c.textAlign='center';c.font='bold 42px sans-serif';c.fillText(label,256,63,490);
        this.badge.material.map.needsUpdate=true;this.last=label;
      }
    }
  }
  render(h,kind,save,output){
    const r=this.vr.renderer,cam=this.lens,selfie=kind==='Selfie';
    if(selfie){cam.position.copy(this.screen.position);cam.lookAt(h.pos.clone().add(new T.Vector3(0,-.10,0)))}
    else if(h){cam.position.copy(h.pos);cam.quaternion.copy(h.quat)}
    cam.near=selfie||output ? .035 : this.vr.camera.near;cam.updateProjectionMatrix();
    const old=r.getRenderTarget(),xr=r.xr.enabled,target=save?this.target(1920,1080):output||this.small;
    const hidden=[this.menu.panel,this.screen,this.mirror,this.badge];
    if(!save&&this.vr.mirror)hidden.push(this.vr.mirror);
    const flags=hidden.map(x=>x.visible);
    try{
      hidden.forEach(x=>x.visible=false);r.xr.enabled=false;r.setRenderTarget(target);r.clear();
      if(!((save||output)&&this.filter?.(cam,target)))r.render(this.vr.scene,cam);
      if(save){
        const pixels=new Uint8Array(target.width*target.height*4);
        r.readRenderTargetPixels(target,0,0,target.width,target.height,pixels);
        this.store(pixels,target.width,target.height,kind);
      }
    }finally{
      r.setRenderTarget(old);r.xr.enabled=xr;hidden.forEach((x,i)=>x.visible=flags[i]);
      if(save)target.dispose();
    }
  }
  async store(pixels,w,h,kind){
    try{
      const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
      const ctx=canvas.getContext('2d'),image=ctx.createImageData(w,h);
      for(let y=0;y<h;y++)image.data.set(pixels.subarray(y*w*4,(y+1)*w*4),(h-y-1)*w*4);
      ctx.putImageData(image,0,0);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if(!blob)throw Error('PNG encoding failed');
      await photos('readwrite',s=>s.add({name:kind+'-'+Date.now()+'.png',blob}));
      this.message('Saved to gallery');
      if(this.closed)gallery();
    }catch(e){this.message('Save failed');console.error(e)}
    finally{this.busy=false}
  }
  dispose(){
    this.closed=true;this.small.dispose();this.badge.material.map.dispose();
    for(const obj of [this.badge,this.screen,this.mirror]){
      obj.removeFromParent();obj.traverse(x=>{x.geometry.dispose();if(x!==this.mirror)x.material.dispose()});
    }
    this.mirror.dispose();
  }
}

