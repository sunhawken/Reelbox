// Original celestial arrival scene inspired by the reference's palette and
// atmosphere. No source video pixels, models, music or animation are copied.
import * as THREE from 'three';
export const MOONLIT_ID='moonlit';
export const MOONLIT_DURATION=30;
export const moonlitStartupEnabled=v=>v===true;
export const moonlitPhase=t=>((t%MOONLIT_DURATION)+MOONLIT_DURATION)%MOONLIT_DURATION/MOONLIT_DURATION;
const V=THREE.Vector3;
export function moonlitFraming(H,aspect,fov=36){
 const h=H*1.16,half=h*.5,fit=Math.max(half,H*.50/Math.max(.3,aspect));
 return {distance:fit/Math.tan(fov*Math.PI/360),targetHeight:H*.51,fov};
}
const skyVertex='varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const skyFragment=`
varying vec2 vUv;uniform float uAspect,uTime;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
void main(){
 vec2 uv=vUv, p=(uv-vec2(.5))*vec2(uAspect,1.);
 vec3 color=mix(vec3(.0015,.003,.010),vec3(.012,.027,.059),smoothstep(0.,1.,uv.y));
 float nebula=exp(-pow((p.y+.18+.08*sin(p.x*7.))*3.4,2.))*exp(-p.x*p.x*2.);
 color+=vec3(.006,.025,.052)*nebula;
 vec2 cell=floor(p*125.),f=fract(p*125.)-.5;
 float h=hash(cell),star=pow(max(0.,1.-length(f)*2.7),5.)*step(.93,h);
 color+=star*(.55+.45*sin(uTime*6.2831853/30.*3.+h*42.))*vec3(.40,.64,1.);
 // Original dark planet and a narrow luminous atmospheric horizon.
 vec2 moon=p-vec2(-.35,-.65);float dist=length(moon),radius=.52,d=dist-radius;
 float horizon=exp(-abs(d)*180.)*.8,glow=exp(-abs(d)*27.)*.18;
 float sphere=1.-smoothstep(-.005,.003,d);
 color=mix(color,vec3(.002,.006,.014)+vec3(.009,.023,.039)*clamp(moon.y/radius,0.,1.),sphere);
 color+=vec3(.17,.46,.82)*(horizon+glow);
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
const sparkVertex=`
attribute float aSeed;uniform float uTime,uHeight,uPixel;
varying float vShine;
void main(){
 vec3 p=position;
 float t=uTime*6.2831853/30.+aSeed*13.2;
 p.y=mod(p.y+uTime*2.6*(1.+floor(aSeed*2.))/30.+1.3,2.6)-1.3;
 p.x+=sin(t*2.)*.09;p.z+=cos(t)*.05;
 vec4 view=modelViewMatrix*vec4(p*uHeight,1.);
 gl_Position=projectionMatrix*view;
 vShine=(.4+.6*pow(.5+.5*sin(uTime*6.2831853/30.*8.+aSeed*55.),2.));
 gl_PointSize=clamp((1.8+4.2*aSeed)*uPixel*uHeight/max(.4,-view.z),1.,7.);
}`;
const sparkFragment=`
varying float vShine;
void main(){vec2 p=gl_PointCoord-.5;float d=length(p);float alpha=exp(-d*d*29.)*(1.-smoothstep(.34,.5,d))*vShine;
 gl_FragColor=vec4(.48,.78,1.,alpha);
 #include <colorspace_fragment>
}`;
function rng(seed){return ()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}}
export class MoonlitArrival{
 constructor({scene,camera,controls,lights,renderer,ground}){
  this.scene=scene;this.camera=camera;this.controls=controls;this.lights=lights;this.renderer=renderer;this.ground=ground;this.active=false;
  this.sky=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({uniforms:{uAspect:{value:1},uTime:{value:0}},vertexShader:skyVertex,fragmentShader:skyFragment,depthWrite:false,depthTest:true,side:THREE.DoubleSide}));
  this.sky.frustumCulled=false;this.sky.renderOrder=-1000;this.sky.visible=false;scene.add(this.sky);
  const n=360,r=rng(93771),a=new Float32Array(n*3),seed=new Float32Array(n);
  for(let i=0;i<n;i++){a[i*3]=(r()-.5)*3.0;a[i*3+1]=(r()-.5)*2.6;a[i*3+2]=(r()-.5)*2.5;seed[i]=r()}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(a,3));g.setAttribute('aSeed',new THREE.BufferAttribute(seed,1));
  this.sparks=new THREE.Points(g,new THREE.ShaderMaterial({uniforms:{uTime:{value:0},uHeight:{value:1},uPixel:{value:1}},vertexShader:sparkVertex,fragmentShader:sparkFragment,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));
  this.sparks.visible=false;this.sparks.frustumCulled=false;scene.add(this.sparks);
 }
 start(model,P,H){
  if(this.active)this.stop();
  this.active=true;this.model=model;this.H=H;this.forward=P.basis.fwd.clone().transformDirection(model.matrixWorld);this.forward.y=0;this.forward.normalize();
  this.saved={pos:this.camera.position.clone(),target:this.controls.target.clone(),fov:this.camera.fov,near:this.camera.near,far:this.camera.far,exposure:this.renderer.toneMappingExposure,auto:this.controls.autoRotate,lights:this.lights.map(l=>({color:l.color.clone(),ground:l.groundColor?.clone(),intensity:l.intensity,position:l.position.clone(),shadow:l.castShadow})),ground:this.ground.map(m=>m.visible)};
  this.sky.visible=this.sparks.visible=true;this.sparks.position.set(0,H*.5,0);this.step(0);
 }
 step(time,frame=true){
  if(!this.active)return;const H=this.H,t=moonlitPhase(time)*MOONLIT_DURATION,f=this.forward,left=new V().crossVectors(new V(0,1,0),f).normalize(),c=this.camera;
  const [hemi,key,fill,rim]=this.lights;
  hemi.color.set('#426cbb');hemi.groundColor.set('#081327');hemi.intensity=.42;
  key.color.set('#8cb8ff');key.intensity=1.45;key.position.set(0,H*1.6,0).addScaledVector(f,H*2).addScaledVector(left,H*.6);
  fill.color.set('#3459a5');fill.intensity=.54;fill.position.set(0,H*.8,0).addScaledVector(f,H).addScaledVector(left,-H*1.5);
  rim.color.set('#99ddff');rim.intensity=2.8;rim.position.set(0,H*1.5,0).addScaledVector(f,-H*1.6).addScaledVector(left,-H*.8);
  this.renderer.toneMappingExposure=.88;for(const m of this.ground)m.visible=false;
  this.controls.autoRotate=false;
  if(frame){const q=moonlitFraming(H,c.aspect),az=.022*Math.sin(t*Math.PI*2/MOONLIT_DURATION);
   this.controls.target.set(0,q.targetHeight,0);c.position.copy(this.controls.target).addScaledVector(f,q.distance).addScaledVector(left,az*q.distance);c.position.y+=H*.045;
   c.fov=q.fov;c.near=Math.max(.005,q.distance/250);c.far=Math.max(40,q.distance*20);c.updateProjectionMatrix();this.controls.update()}
  c.updateMatrixWorld(true);
  const dir=c.getWorldDirection(new V()),d=Math.min(c.far*.66,Math.max(14,H*10)),height=2*d*Math.tan(c.fov*Math.PI/360);
  this.sky.position.copy(c.position).addScaledVector(dir,d);this.sky.quaternion.copy(c.quaternion);this.sky.scale.set(height*c.aspect*1.02,height*1.02,1);
  this.sky.material.uniforms.uAspect.value=c.aspect;this.sky.material.uniforms.uTime.value=t;
  this.sparks.material.uniforms.uTime.value=t;this.sparks.material.uniforms.uHeight.value=H;this.sparks.material.uniforms.uPixel.value=this.renderer.getPixelRatio();
 }
 stop(){
  if(!this.active)return;this.active=false;this.sky.visible=this.sparks.visible=false;
  const s=this.saved,c=this.camera;this.renderer.toneMappingExposure=s.exposure;
  this.lights.forEach((l,i)=>{const v=s.lights[i];l.color.copy(v.color);if(v.ground)l.groundColor.copy(v.ground);l.intensity=v.intensity;l.position.copy(v.position);l.castShadow=v.shadow});
  this.ground.forEach((m,i)=>m.visible=s.ground[i]);c.position.copy(s.pos);this.controls.target.copy(s.target);c.fov=s.fov;c.near=s.near;c.far=s.far;c.updateProjectionMatrix();this.controls.autoRotate=s.auto;this.controls.update();
  this.saved=null;this.model=null;
 }
}
