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
      const dot=new T.Mesh(new T.CircleGeometry(.007,20),new T.MeshBasicMaterial({color,transparent:true,depthTest:false,depthWrite:false,toneMapped:false}));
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
    this.select=e=>{
      if(!this.panel.visible)return;
      const i=this.hit(e.frame,e.inputSource);
      if(i>=0){this.rows[i][1]?.();this.paint([])}
    };
    this.session.addEventListener('selectstart',this.select);
  }
  place(){
    const {position,orientation}=this.head;
    const yaw=new T.Euler().setFromQuaternion(new T.Quaternion().copy(orientation),'YXZ').y;
    this.panel.rotation.set(-.15,yaw,0);
    this.panel.position.set(0,-.16,-.96).applyAxisAngle(new T.Vector3(0,1,0),yaw).add(position);
    this.panel.visible=true;this.panel.updateMatrixWorld(true);this.paint([]);
  }
  paint(hits){
    const c=this.ctx;
    c.clearRect(0,0,1000,940);
    function box(x,y,w,h,r,color){c.fillStyle=color;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
    box(0,0,1000,940,42,'#101b2afa');
    c.textAlign='left';c.fillStyle='#75efd4';c.font='bold 34px sans-serif';c.fillText('REELBOX    /    QUEST',46,65);
    c.textAlign='right';c.fillStyle='white';c.fillText(this.vr.opts.view?'Walk around':'Wear model',954,65);
    this.rows=this.items(this);
    this.rows.forEach(([label,action,active],i)=>{
      const x=38+i%2*472,y=104+Math.floor(i/2)*108;
      box(x,y,452,94,20,hits.includes(i)?'#34667b':active?'#135d57':'#22344a');
      c.textAlign='center';c.font='bold 33px sans-serif';c.fillStyle=action?'white':'#ffbd8b';c.fillText(label,x+226,y+59,420);
    });
    c.font='28px sans-serif';c.fillStyle='#bcd1e6';c.fillText('Recall menu   /   Hold left pinch or click left stick',500,905);
    this.map.needsUpdate=true;
  }
  hit(frame,src,dot){
    if(!src.targetRaySpace)return -1;
    const pose=frame.getPose(src.targetRaySpace,this.vr.renderer.xr.getReferenceSpace());
    if(!pose)return -1;
    this.ray.ray.origin.copy(pose.transform.position);
    this.ray.ray.direction.set(0,0,-1).applyQuaternion(pose.transform.orientation);
    const point=this.ray.intersectObject(this.panel,false)[0];
    if(!point)return -1;
    if(dot){
      const end=this.panel.worldToLocal(point.point);
      dot.visible=true;dot.position.copy(end);dot.position.z=.002;
      const tip=src.hand?.get('index-finger-tip');
      const joint=tip&&frame.getJointPose(tip,this.vr.renderer.xr.getReferenceSpace());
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
    const x=point.uv.x*1000-38,y=(1-point.uv.y)*940-104;
    return x>=0&&x<924&&y>=0&&y<756&&x%472<452&&y%108<94?2*Math.floor(y/108)+Math.floor(x/472):-1;
  }
  update(frame,dt){
    const ref=this.vr.renderer.xr.getReferenceSpace(),vp=frame.getViewerPose(ref);
    if(!vp)return;
    this.head=vp.transform;
    if(!this.started){this.started=true;this.place()}
    this.dots.forEach(d=>d.visible=false);
    this.beams.forEach(b=>b.visible=false);
    const hits=[];let pinch=false,stick=false;
    for(const src of this.session.inputSources){
      if(src.handedness==='left'){
        stick ||= !!src.gamepad?.buttons[3]?.pressed;
        if(src.hand){
          const a=frame.getJointPose(src.hand.get('thumb-tip'),ref),b=frame.getJointPose(src.hand.get('index-finger-tip'),ref);
          pinch=!!(a&&b&&new T.Vector3().copy(a.transform.position).distanceTo(b.transform.position)<.025);
        }
      }
      if(this.panel.visible)hits.push(this.hit(frame,src,this.dots[src.handedness==='left'?0:1]));
    }
    this.hold=pinch?(this.hold||0)+dt:0;
    const recall=stick||this.hold>.85;
    if(recall&&!this.down)this.place();
    this.down=recall;
    if(this.panel.visible&&this.last!==hits.join(',')){this.last=hits.join(',');this.paint(hits)}
  }
  dispose(){
    this.session.removeEventListener('selectstart',this.select);
    this.panel.removeFromParent();this.map.dispose();
    this.panel.traverse(o=>{o.geometry.dispose();o.material.dispose()});
  }
}
