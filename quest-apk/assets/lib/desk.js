import * as T from 'three';
const W=1120,H=800,bar=60,body=680,left=560;
const get=id=>document.getElementById(id),clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const controls='button,summary,input,textarea,select,label,a,[data-view]';
export class Desk {
 constructor(menu,api){
  this.m=menu;this.api=api;this.canvas=document.createElement('canvas');
  this.canvas.width=W;this.canvas.height=H;this.c=this.canvas.getContext('2d');
  this.tex=new T.CanvasTexture(this.canvas);this.tex.colorSpace=T.SRGBColorSpace;
  this.tex.minFilter=T.LinearFilter;this.tex.generateMipmaps=false;
  this.width=1.25;this.zoom=1;this.yaw=0;this.pitch=.06;this.distance=1.38;
  this.target=new T.WebGLRenderTarget(560,600,{colorSpace:T.SRGBColorSpace});
  this.camera=new T.PerspectiveCamera(42,560/600,.025,100);
  this.preview=new T.Mesh(new T.PlaneGeometry(.68*560/W,.6392*600/H),new T.MeshBasicMaterial({map:this.target.texture,transparent:true,toneMapped:false,depthTest:false,depthWrite:false}));
  this.preview.position.set(-.17,-.6392*24/H,.0001);this.preview.renderOrder=5001;
  this.preview.visible=false;menu.panel.add(this.preview);
  this.styles=document.createElement('style');this.styles.textContent=`
  body.desktopXR #app{position:absolute;inset:0 auto auto 0;width:1120px;height:680px;flex-direction:row;background:#101826}
  .desktopXR #sheet,.desktopXR #fxPanel{flex:none;width:560px;max-height:none;height:680px;border:0;overflow-x:hidden}
  .desktopXR #sheet{display:flex;flex-direction:column}
  .desktopXR #sheet.min #panes{display:block}
  .desktopXR #stage{width:560px;flex:none;background:#122033}
  .desktopXR #stage canvas,.desktopXR #quest,.desktopXR #bMin{display:none!important}
  .desktopXR #top{background:#121c2b}
  .desktopXR #panes,.desktopXR #fxPanel{overflow-y:auto;scroll-behavior:auto}
  .desktopXR #panes{flex:1}
  .desktopXR #app *{transition:none!important;animation:none!important}
  .desktopXR #app .chips{flex-wrap:wrap}
  .desktopXR #app .fxgrid{grid-auto-flow:row;grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-columns:auto}
  .desktopXR #app .lib{flex-wrap:wrap;overflow:visible}
  .desktopXR #app .fxlooks .chips{flex-wrap:wrap;overflow:visible}
  .desktopXR #app input[type=range]{color:transparent}
  .desktopXR #app button{min-height:36px}
  .desktopXR #app input[type=range]{height:30px}
  .desktopXR #app input[type=checkbox]{width:20px;height:20px}
  .desktopXR #app #xrKeys{position:absolute;inset:0 0 0 auto;background:#121a28;width:560px;z-index:50;padding:16px;overflow:auto}
  .desktopXR #xrKeys button{padding:0 12px;margin:3px;min-width:46px;height:52px;font-size:18px}
  `;document.head.append(this.styles);
  this.observer=new MutationObserver(()=>{this.dirty=true});
 }
 open(){
  if(this.active)return;
  this.active=true;this.m.page=null;this.image=null;this.m.photoPage=false;this.m.dial=null;
  this.m.samples.clear();this.m.stable.clear();this.m.drag=null;
  this.m.panel.material.map=this.tex;this.m.panel.material.needsUpdate=true;
  get('app').append(get('fxPanel'));document.body.classList.add('desktopXR');
  this.observer.observe(get('app'),{subtree:true,childList:true,characterData:true,attributes:true});
  this.dirty=true;this.center();this.draw();this.refresh();
 }
 center(){
  const p=this.m.panel,h=this.m.head;
  p.quaternion.copy(h.orientation);p.rotation.set(0,new T.Euler().setFromQuaternion(p.quaternion,'YXZ').y,0);
  p.position.set(0,-.09,-this.distance).applyQuaternion(p.quaternion).add(h.position);
  p.visible=true;this.resize();
 }
 resize(){
  this.m.panel.scale.set(this.width/.68,this.width*H/W/.6392,1);
  this.m.panel.updateMatrixWorld(true);
 }
 close(){
  if(!this.active)return;
  this.active=false;this.observer.disconnect();this.preview.visible=false;this.end();
  get('xrKeys')?.remove();get('stage').append(get('fxPanel'));document.body.classList.remove('desktopXR');
  this.m.panel.material.map=this.m.map;this.m.panel.material.needsUpdate=true;this.m.panel.scale.setScalar(1);
  this.m.dots.forEach(d=>d.scale.setScalar(1));this.m.drag=null;
  this.m.samples.clear();this.m.stable.clear();
 }
 dispose(){this.close();this.styles.remove();this.tex.dispose();this.target.dispose()}
 async refresh(){
  if(!this.active||this.working||!this.dirty)return;
  this.dirty=false;this.working=true;
  try{
   const bitmap=await window.html2canvas(get('app'),{
    backgroundColor:'#101826',width:W,height:body,windowWidth:W,windowHeight:body,scrollX:0,scrollY:0,scale:1.5,logging:false,imageTimeout:1500,
    ignoreElements:e=>e.tagName==='CANVAS'||e.id==='quest'||e.tagName==='IFRAME',
    onclone:doc=>{
     for(const el of doc.querySelectorAll('#app input[type=range]')){
      const f=(+el.value-(+el.min||0))/((+el.max||100)-(+el.min||0));
      el.style.background='linear-gradient(90deg,#ff725b '+f*100+'%,#37445d '+f*100+'%)';
      el.style.borderRadius='10px';el.style.border='6px solid #151a26';
     }
    }
   });
   if(this.active){this.image=bitmap;this.draw()}
  }catch(e){console.error(e);this.note='Could not draw interface. Choose VR menu to return.';this.draw()}
  finally{this.working=false}
 }
 draw(){
  const c=this.c;c.fillStyle='#101b2b';c.fillRect(0,0,W,H);
  if(this.image)c.drawImage(this.image,0,bar,W,body);
  const text=(x,y,s,color='white',width=300)=>{c.fillStyle=color;c.textAlign='center';c.font='600 20px system-ui';c.fillText(s,x,y,width)};
  const btn=(x,y,w,s,bg='#243750')=>{c.fillStyle=bg;c.beginPath();c.roundRect(x+4,y+5,w-8,50,12);c.fill();text(x+w/2,y+37,s,'white',w-18)};
  btn(0,0,178,'‹ VR menu','#136455');btn(178,0,410,'⠿    Grab here to move','#1c2c42');
  btn(588,0,110,'Nearer');btn(698,0,110,'Farther');btn(808,0,90,'−');btn(898,0,90,'+');btn(988,0,132,'Hide');
  btn(0,740,110,'Zoom −');btn(110,740,110,'Zoom +');btn(220,740,130,'Recenter');btn(350,740,210,this.api.view()?'Wear model':'Walk around','#136455');
  btn(560,740,145,'Scroll ↑');btn(705,740,145,'Scroll ↓');btn(850,740,130,'Effects');btn(980,740,140,'Exit VR');
  if(this.note)text(280,732,this.note,'#9cebd9',540);
  if(!this.image)text(840,400,'Loading Reelbox…');
  this.tex.needsUpdate=true;
 }
 scroll(){return get('xrKeys')||(!get('fxPanel').hidden?get('fxPanel'):get('panes'))}
 element(x,y){
  const app=get('app'),within=n=>{const r=n.getBoundingClientRect();return r.width&&x>=r.left&&x<r.right&&y>=r.top&&y<r.bottom};
  for(const e of [...app.querySelectorAll(controls)].reverse()){
   if(get('xrKeys')&&!get('xrKeys').contains(e))continue;
   if(!get('xrKeys')&&!get('fxPanel').hidden&&within(get('fxPanel').querySelector('.fxh'))&&!e.closest('.fxh'))continue;
   if(!within(e))continue;
   let valid=true;
   for(let p=e.parentElement;p&&p!==app;p=p.parentElement){
    if(/auto|scroll|hidden/.test(getComputedStyle(p).overflowY)&&!within(p)){valid=false;break}
   }
   if(valid)return e;
  }
 }
 popup(el){
  get('xrKeys')?.remove();const box=document.createElement('div');box.id='xrKeys';get('app').append(box);
  const button=(name,fn)=>{const b=document.createElement('button');b.textContent=name;b.className='btn';b.onclick=fn;box.append(b)};
  const done=()=>{el.dispatchEvent(new Event('change',{bubbles:true}));box.remove()};
  button('Done',done);box.append(document.createElement('hr'));
  if(el.tagName==='SELECT'){
   for(const opt of el.options)if(!opt.disabled)button(opt.text,()=>{el.value=opt.value;el.dispatchEvent(new Event('input',{bubbles:true}));done()});
  }else{
   const line=document.createElement('p');line.style.overflowWrap='anywhere';box.append(line);
   const change=v=>{el.value=v;line.textContent=el.type==='password'?'•'.repeat(v.length):v;el.dispatchEvent(new Event('input',{bubbles:true}))};
   if(el.type==='color'){
    for(const color of ['#ffffff','#000000','#ff6347','#ffbb74','#ff87d4','#bd91ff','#6e99ff','#5ef2d9','#91dd64','#8a93a8'])button(color,()=>{change(color);done()});
   }else{
    let shift=false;line.textContent=el.type==='password'?'••••':el.value;
    for(const row of ['1234567890','qwertyuiop','asdfghjkl','zxcvbnm','.,!?-_:;@/']){
     for(const key of row)button(key,()=>change(el.value+(shift?key.toUpperCase():key)));
     box.append(document.createElement('br'));
    }
    button('Shift',()=>{shift=!shift;line.textContent=shift?'Uppercase':'Lowercase'});button('Space',()=>change(el.value+' '));button('⌫',()=>change(el.value.slice(0,-1)));button('Clear',()=>change(''));
   }
  }
 }
 setRange(e,x){
  const r=e.getBoundingClientRect(),v=clamp((x-r.left-8)/(r.width-16),0,1);
  e.value=+e.min+v*((+e.max||100)-(+e.min||0));e.dispatchEvent(new Event('input',{bubbles:true}));this.dirty=true;
 }
 pose(frame,src){
  const p=frame.getPose(src.targetRaySpace,this.m.vr.renderer.xr.getReferenceSpace());
  return p&&new T.Matrix4().compose(p.transform.position,p.transform.orientation,new T.Vector3(1,1,1));
 }
 begin(src,pos,frame){
  const {x,y}=pos;this.note='';this.m.drag=src;
  this.press={x,y};this.dirty=true;
  if(y<60){
   if(x<178){this.m.home();return}
   if(x<588){const start=this.pose(frame,src);if(start)this.press.grab=start.invert().multiply(this.m.panel.matrixWorld);return}
   if(x<808){
    const p=this.m.panel,delta=p.position.clone().sub(this.m.head.position);
    p.position.copy(this.m.head.position).add(delta.setLength(clamp(delta.length()+(x<698?-.18:.18),.55,3.5)));
   }else if(x<988)this.width=clamp(this.width+(x<898?-.12:.12),.72,2.3);
   else{this.close();this.m.panel.visible=false;return}
   this.resize();return;
  }
  if(y>=740){
   if(x<220)this.zoom=clamp(this.zoom*(x<110?1.2:1/1.2),.25,4);
   else if(x<350)this.center();
   else if(x<560)this.api.swap();
   else if(x<850)this.scroll().scrollBy(0,x<705?-320:320);
   else if(x<980)this.api.effects();
   else this.m.vr.end();
   this.draw();return;
  }
  if(x<left&&y>124){this.press.orbit=true;return}
  const el=this.element(x,y-bar);this.press.el=el;
  if(el?.type==='range'){this.press.range=el;this.setRange(el,x);return}
  if(el?.id==='fxCompare'){el.dispatchEvent(new PointerEvent('pointerdown'));return}
  if(x>=left){
   let sc=el;
   while(sc&&sc!==get('app')&&!(sc.scrollHeight>sc.clientHeight+2&&/auto|scroll/.test(getComputedStyle(sc).overflowY)))sc=sc.parentElement;
   this.press.sc=sc&&sc!==get('app')?sc:this.scroll();this.press.top=this.press.sc.scrollTop;
  }
 }
 move(frame,src,pt){
  const p=this.press;if(!p)return;
  if(p.grab){
   const mat=this.pose(frame,src);if(!mat)return;
   const o=this.m.panel;mat.multiply(p.grab).decompose(o.position,o.quaternion,o.scale);
   o.updateMatrixWorld(true);return;
  }
  if(!pt)return;
  if(p.range)this.setRange(p.range,pt.x);
  else if(p.orbit){
   this.yaw-=(pt.x-p.x)*.009;this.pitch=clamp(this.pitch+(pt.y-p.y)*.007,-1.48,1.48);Object.assign(p,pt);
  }else if(p.sc&&(p.moved||Math.abs(pt.y-p.y)>12)){
   p.moved=true;p.sc.scrollTop=p.top+p.y-pt.y;this.dirty=true;
  }
 }
 end(commit=false){
  const p=this.press;this.press=null;this.m.drag=null;if(!p)return;
  if(p.range)p.range.dispatchEvent(new Event('change',{bubbles:true}));
  else if(p.el?.id==='fxCompare')p.el.dispatchEvent(new PointerEvent('pointerup'));
  else if(commit&&p.el&&!p.moved&&!p.el.disabled){
   const el=p.el;
   if(el.matches('select,textarea,input:not([type]),input[type=text],input[type=number],input[type=password],input[type=color]'))this.popup(el);
   else if(el.dataset.view){this.yaw=({front:0,back:Math.PI,side:Math.PI/2})[el.dataset.view]||0;this.pitch=el.dataset.view==='top'?1.48:.06;this.zoom=1}
   else if(!this.api.click(el))el.click();
  }
  this.dirty=true;
 }
 update(dt){
  if(!this.active)return;
  this.next=(this.next||0)-dt;
  if(this.dirty&&performance.now()>(this.last||0)+110){this.last=performance.now();this.refresh()}
  if(this.next<=0){this.next=1/15;this.api.render(this)}
 }
}
