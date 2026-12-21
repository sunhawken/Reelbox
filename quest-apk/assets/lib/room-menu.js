import * as T from 'three';

export class RoomMenu {
  constructor(vr,items){
    this.vr=vr;this.items=items;this.session=vr.session;
    const canvas=document.createElement('canvas');
    canvas.width=1000;canvas.height=940;
    this.ctx=canvas.getContext('2d');
    this.map=new T.CanvasTexture(canvas);this.map.colorSpace=T.SRGBColorSpace;
    this.map.generateMipmaps=false;this.map.minFilter=T.LinearFilter;
    const mat=new T.MeshBasicMaterial({map:this.map,transparent:true,depthTest:false,depthWrite:false,toneMapped:false,side:T.DoubleSide});
    this.panel=new T.Mesh(new T.PlaneGeometry(.68,.6392),mat);
    this.panel.renderOrder=5000;this.panel.visible=false;
    vr.scene.add(this.panel);
    this.ray=new T.Raycaster();
    this.dots=[0x66ffdf,0xffce72].map(color=>{
      const dot=new T.Mesh(new T.CircleGeometry(.0042,24),new T.MeshBasicMaterial({color,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
      const border=new T.Mesh(new T.RingGeometry(.0042,.0056,24),new T.MeshBasicMaterial({color:0x04121d,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
      border.renderOrder=5003;dot.add(border);
      dot.visible=false;dot.renderOrder=5001;this.panel.add(dot);return dot;
    });
    this.beams=this.dots.map(dot=>{
      const geometry=new T.CylinderGeometry(.0013,.0013,1,8);
      geometry.rotateX(Math.PI/2);
      const beam=new T.Mesh(geometry,new T.MeshBasicMaterial({
        color:dot.material.color,transparent:true,opacity:.88,
        depthTest:false,depthWrite:false,toneMapped:false
      }));
      beam.visible=false;beam.renderOrder=5001;dot.renderOrder=5002;
      this.panel.add(beam);return beam;
    });
    this.samples=new Map();
    this.stable=new Map();
    this.lasers=localStorage.getItem('quest-rays')!=='off';
    this.select=e=>{
      if(!this.panel.visible)return;
      // Activate exactly the control drawn in the last presented frame.
      const sample=this.samples.get(e.inputSource);
      if(!sample||this.drag||performance.now()-sample.time>180)return;
      const i=sample.index;
      this.fraction=sample.fraction;
      this.samples.clear();
      if(this.desk?.active){if(sample.xy)this.desk.begin(e.inputSource,sample.xy,e.frame);return}
      if(i===98){this.home();return}
      if(i===99){this.drag=e.inputSource;this.adjustDial();return}
      if(i>=0){this.rows[i][1]?.();this.paint([])}
    };
    this.release=e=>{if(this.drag===e.inputSource){if(this.desk?.active)this.desk.end(true);this.drag=null}};
    this.session.addEventListener('selectend',this.release);
    this.session.addEventListener('selectstart',this.select);
  }
  home(){
    this.desk?.close();
    this.drag=null;this.offset=0;this.page=null;this.photoPage=false;this.place();
  }
  adjustDial(){
    const d=this.dial;
    if(!d)return;
    const n=Math.round(d.min+this.fraction*(d.max-d.min));
    if(n!==d.value){d.set(n);this.paint([])}
  }
  drawDial(c){
    const d=this.dial,t=(d.value-d.min)/(d.max-d.min),a=.75*Math.PI,b=1.5*Math.PI;
    c.save();c.translate(735,410);c.lineCap='round';
    const arc=(n,color,width,r)=>{c.lineWidth=width;c.strokeStyle=color;c.beginPath();c.arc(0,0,r,a,a+n*b);c.stroke()};
    arc(1,'#344967',42,171);arc(t,'#68e7ce',42,171);
    for(let i=0;i<=24;i++){
      const angle=a+i*b/24;c.strokeStyle='#b7ccde';c.lineWidth=3;c.beginPath();
      for(const r of [201,i%6===0?216:207])c.lineTo(r*Math.cos(angle),r*Math.sin(angle));c.stroke();
    }
    c.beginPath();c.arc(171*Math.cos(a+t*b),171*Math.sin(a+t*b),19,0,Math.PI*2);c.fillStyle='white';c.fill();
    c.textAlign='center';c.font='bold 30px sans-serif';c.fillStyle='#b8d3eb';c.fillText(d.label,0,-35,270);
    c.font='bold 52px sans-serif';c.fillStyle='white';c.fillText(d.value+d.unit,0,35,273);
    c.font='26px sans-serif';c.fillStyle='#9fb5c9';c.fillText(d.min+d.unit,-128,182);c.fillText(d.max+d.unit,128,182);
    c.restore();
  }
  place(){
    this.samples.clear();this.stable.clear();
    const {position,orientation}=this.head;
    const yaw=new T.Euler().setFromQuaternion(new T.Quaternion().copy(orientation),'YXZ').y;
    this.panel.rotation.set(-.15,yaw,0);
    this.panel.position.set(0,-.16,-.96).applyAxisAngle(new T.Vector3(0,1,0),yaw).add(position);
    this.panel.visible=true;this.panel.updateMatrixWorld(true);this.paint([]);
  }
  paint(hits){
    if(this.desk?.active)return;
    const c=this.ctx;
    c.clearRect(0,0,1000,940);
    function box(x,y,w,h,r,color){c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
    box(0,0,1000,940,42,'#101b2afa');
    c.textAlign='left';c.fillStyle='#75efd4';c.font='bold 34px sans-serif';box(35,15,438,70,22,'#14665d');c.fillStyle='white';c.fillText('☰   Main menu    ·    Q31',56,62);
    c.textAlign='right';c.fillStyle='white';c.fillText(this.photoPage?'Camera':this.page?.toUpperCase()||'Main menu',954,65);
    this.dial=null;this.rows=this.items(this);
    this.rows.forEach(([label,action,active],i)=>{
      if(this.dial&&i%2&&i>1&&i<11)return;
      const x=38+i%2*472,y=104+Math.floor(i/2)*108;
      box(x,y,452,94,20,hits.includes(i)?'#34667b':active?'#135d57':'#22344a');
      c.textAlign='center';c.font='bold 33px sans-serif';c.fillStyle=action?'white':'#ffbd8b';c.fillText(label,x+226,y+59,420);
    });
    if(this.dial)this.drawDial(c);
    c.font='28px sans-serif';c.fillStyle='#bcd1e6';c.fillText(this.dial?'Hold trigger or pinch and drag the ring  ·  Y opens Main':'Main menu   /   Y, left stick click or hold left pinch',500,905);
    this.last=hits.slice().sort().join(',');
    this.map.needsUpdate=true;
  }
  hit(frame,src,dot){
    if(!src.targetRaySpace)return -1;
    const pose=frame.getPose(src.targetRaySpace,this.vr.renderer.xr.getReferenceSpace());
    if(!pose)return -1;
    this.ray.ray.origin.copy(pose.transform.position);
    this.ray.ray.direction.set(0,0,-1).applyQuaternion(pose.transform.orientation);
    const point=this.ray.intersectObject(this.panel,false)[0];
    if(!point){this.stable.delete(src);return -1}
    const prev=this.stable.get(src);
    // Anchor sub-millimetre jitter only. Never interpolate a deliberate movement.
    const threshold=(src.hand ? .0018 : .0008)/.68;
    if(prev&&point.uv.distanceToSquared(prev)<threshold*threshold){
      point.uv.copy(prev);
      point.point.copy(this.panel.localToWorld(new T.Vector3((prev.x-.5)*.68,(prev.y-.5)*.6392,0)));
    }else this.stable.set(src,point.uv.clone());
    if(dot){
      const end=this.panel.worldToLocal(point.point);
      dot.visible=true;dot.position.copy(end);dot.position.z=.0002;
      const tip=src.hand?.get('index-finger-tip');
      const joint=this.lasers&&tip&&frame.getJointPose(tip,this.vr.renderer.xr.getReferenceSpace());
      if(joint){
        const start=this.panel.worldToLocal(new T.Vector3().copy(joint.transform.position));
        const delta=end.clone().sub(start),length=delta.length();
        const beam=this.beams[src.handedness==='left'?0:1];
        if(length>.001){
          beam.position.lerpVectors(start,end,.5);
          beam.scale.z=length;
          beam.quaternion.setFromUnitVectors(new T.Vector3(0,0,1),delta.normalize());
          beam.visible=true;
        }
      }
    }
    if(this.desk?.active){this.xy={x:point.uv.x*1120,y:(1-point.uv.y)*800};return 97}
    if(point.uv.x<.49&&point.uv.y>.90)return 98;
    if(this.dial&&point.uv.x>.50){
      const dx=point.uv.x*1000-735,dy=(1-point.uv.y)*940-410;
      const r=Math.hypot(dx,dy),angle=Math.atan2(dy,dx);
      if(r>98&&r<222&&(angle<=Math.PI*.25||angle>=Math.PI*.75)){
        this.fraction=Math.max(0,Math.min(1,((angle<Math.PI*.75?angle+2*Math.PI:angle)-.75*Math.PI)/(1.5*Math.PI)));
        return 99;
      }
      if(dy>-206&&dy<224)return -1;
    }
    const x=point.uv.x*1000-38,y=(1-point.uv.y)*940-104;
    return x>=0&&x<924&&y>=0&&y<756&&x%472<452&&y%108<94?2*Math.floor(y/108)+Math.floor(x/472):-1;
  }
  update(frame,dt){
    this.samples.clear();
    this.dots.forEach(d=>d.visible=false);
    this.beams.forEach(b=>b.visible=false);
    const ref=this.vr.renderer.xr.getReferenceSpace(),vp=frame.getViewerPose(ref);
    if(!vp||this.session.visibilityState==='hidden'){this.stable.clear();this.drag=null;return}
    this.head=vp.transform;
    if(!this.started){this.started=true;this.place()}
    // Only inputSources can select. Passive trackedSources still supply locomotion in VRSession.
    const active=new Map();
    let pinch=false,stick=false;
    for(const src of this.session.inputSources){
      const side=src.handedness;
      if(!['left','right'].includes(side)||!src.targetRaySpace)continue;
      const old=active.get(side);
      if(!old||src===this.drag||(old!==this.drag&&src.hand&&!old.hand))active.set(side,src);
    }
    for(const src of this.stable.keys())if(active.get(src.handedness)!==src)this.stable.delete(src);
    if(this.drag&&active.get(this.drag.handedness)!==this.drag){this.desk?.end();this.drag=null}
    const hits=[];
    for(const src of active.values()){
      const left=src.handedness==='left';
      if(left){
        stick=!!(src.gamepad?.buttons[3]?.pressed||src.gamepad?.buttons[5]?.pressed);
        if(src.hand){
          const a=src.hand.get('thumb-tip'),b=src.hand.get('index-finger-tip');
          const t=a&&frame.getJointPose(a,ref),i=b&&frame.getJointPose(b,ref);
          pinch=!!(t&&i&&new T.Vector3().copy(t.transform.position).distanceTo(i.transform.position)<.025);
        }
      }
      if(!this.panel.visible||(this.drag&&src!==this.drag))continue;
      const dot=this.dots[left?0:1],index=this.hit(frame,src,dot);
      if(this.desk?.active&&this.drag===src)this.desk.move(frame,src,dot.visible?this.xy:null);
      if(!dot.visible){this.stable.delete(src);continue}
      this.samples.set(src,{index,xy:this.xy,fraction:this.fraction,time:performance.now()});
      if(index===99&&src===this.drag)this.adjustDial();
      if(index>=0&&index<14)hits.push(index);
    }
    this.hold=pinch&&!this.drag&&!this.vr.gripping?(this.hold||0)+dt:0;
    const recall=stick||this.hold>.85;
    if(recall&&!this.down)this.home();
    this.down=recall;
    const key=hits.sort().join(',');
    if(this.panel.visible&&this.last!==key){this.last=key;this.paint(hits)}
  }
  dispose(){
    this.desk?.dispose();
    this.session.removeEventListener('selectend',this.release);
    this.session.removeEventListener('selectstart',this.select);
    this.panel.removeFromParent();this.map.dispose();
    this.panel.traverse(o=>{o.geometry.dispose();o.material.dispose()});
  }
}
