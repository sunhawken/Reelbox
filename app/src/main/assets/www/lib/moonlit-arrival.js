// Original celestial arrival scene inspired by the reference's palette and
// atmosphere. No source video pixels, models, music or animation are copied.
import * as THREE from 'three';
export const MOONLIT_ID='moonlit';
export const MOONLIT_DURATION=30;
export const moonlitStartupEnabled=v=>v===true;
export const moonlitPhase=t=>((t%MOONLIT_DURATION)+MOONLIT_DURATION)%MOONLIT_DURATION/MOONLIT_DURATION;
export const CELESTIAL_DEFAULTS=Object.freeze({sky:true,stars:true,nebula:true,horizon:true,particles:true,lighting:true,cameraLock:false,
 skyTop:'#1d2e45',skyBottom:'#030613',nebulaColor:'#20446b',starColor:'#aacfff',horizonColor:'#6bb8ff',particleColor:'#92e0ff',
 starDensity:.7,nebulaStrength:1,horizonRadius:.52,horizonX:-.35,horizonY:-.65,horizonGlow:1,particleCount:360,particleSize:1,particleSpeed:1,
 ambientColor:'#426cbb',keyColor:'#8cb8ff',fillColor:'#3459a5',rimColor:'#99ddff',ambient:.42,key:1.45,fill:.54,rim:2.8,exposure:.88,
 cameraFov:36,cameraDistance:1,cameraHeight:.51,cameraSway:.022});
export function celestialSettings(v={}){
 const d=CELESTIAL_DEFAULTS,out={...d},ranges={starDensity:[0,1],nebulaStrength:[0,2],horizonRadius:[.15,1.3],horizonX:[-1.4,1.4],horizonY:[-1.4,.8],horizonGlow:[0,2],particleCount:[0,1200],particleSize:[.25,3],particleSpeed:[.1,3],ambient:[0,2],key:[0,5],fill:[0,4],rim:[0,6],exposure:[.2,2.5],cameraFov:[20,65],cameraDistance:[.7,2.5],cameraHeight:[.25,.85],cameraSway:[0,.25]};
 for(const k of Object.keys(d)){const x=v?.[k];if(typeof d[k]==='boolean')out[k]=typeof x==='boolean'?x:d[k];else if(typeof d[k]==='string')out[k]=/^#[0-9a-f]{6}$/i.test(x||'')?x:d[k];else if(Number.isFinite(x)){const [a,b]=ranges[k];out[k]=Math.max(a,Math.min(b,x))}}
 out.particleCount=Math.round(out.particleCount);return out;
}
const V=THREE.Vector3;
export function moonlitFraming(H,aspect,fov=36){
 const h=H*1.16,half=h*.5,fit=Math.max(half,H*.50/Math.max(.3,aspect));
 return {distance:fit/Math.tan(fov*Math.PI/360),targetHeight:H*.51,fov};
}
const skyVertex='varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}';
const skyFragment=`
varying vec2 vUv;uniform float uAspect,uTime;
uniform vec3 uSkyTop,uSkyBottom,uNebulaColor,uStarColor,uHorizonColor;
uniform vec4 uSkyLayers,uPlanet;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
void main(){
 vec2 uv=vUv, p=(uv-vec2(.5))*vec2(uAspect,1.);
 vec3 color=mix(uSkyBottom,uSkyTop,smoothstep(0.,1.,uv.y));
 float nebula=exp(-pow((p.y+.18+.08*sin(p.x*7.))*3.4,2.))*exp(-p.x*p.x*2.);
 color+=uNebulaColor*nebula*uSkyLayers.x;
 vec2 cell=floor(p*125.),f=fract(p*125.)-.5;
 float h=hash(cell),star=pow(max(0.,1.-length(f)*2.7),5.)*step(1.-.1*uSkyLayers.y,h);
 color+=star*(.55+.45*sin(uTime*6.2831853/30.*3.+h*42.))*uStarColor;
 // Original dark planet and a narrow luminous atmospheric horizon.
 vec2 moon=p-uPlanet.xy;float dist=length(moon),radius=uPlanet.z,d=dist-radius;
 float horizon=exp(-abs(d)*180.)*.8,glow=exp(-abs(d)*27.)*.18;
 float sphere=1.-smoothstep(-.005,.003,d);
 color=mix(color,uSkyBottom*.65+uNebulaColor*.22*clamp(moon.y/radius,0.,1.),sphere*uSkyLayers.z);
 color+=uHorizonColor*(horizon+glow)*uSkyLayers.z*uPlanet.w;
 gl_FragColor=vec4(color,1.);
 #include <tonemapping_fragment>
 #include <colorspace_fragment>
}`;
const sparkVertex=`
attribute float aSeed;uniform float uTime,uHeight,uPixel,uSize,uSpeed;
varying float vShine;
void main(){
 vec3 p=position;
 float t=uTime*uSpeed*6.2831853/30.+aSeed*13.2;
 p.y=mod(p.y+uTime*uSpeed*2.6*(1.+floor(aSeed*2.))/30.+1.3,2.6)-1.3;
 p.x+=sin(t*2.)*.09;p.z+=cos(t)*.05;
 vec4 view=modelViewMatrix*vec4(p*uHeight,1.);
 gl_Position=projectionMatrix*view;
 vShine=(.4+.6*pow(.5+.5*sin(uTime*6.2831853/30.*8.+aSeed*55.),2.));
 gl_PointSize=clamp((1.8+4.2*aSeed)*uSize*uPixel*uHeight/max(.4,-view.z),1.,7.);
}`;
const sparkFragment=`
varying float vShine;uniform vec3 uParticleColor;
void main(){vec2 p=gl_PointCoord-.5;float d=length(p);float alpha=exp(-d*d*29.)*(1.-smoothstep(.34,.5,d))*vShine;
 gl_FragColor=vec4(uParticleColor,alpha);
 #include <colorspace_fragment>
}`;
function rng(seed){return ()=>{seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}}
export class MoonlitArrival{
 constructor({scene,camera,controls,lights,renderer,ground,onCameraRelease}){
  this.scene=scene;this.camera=camera;this.controls=controls;this.lights=lights;this.renderer=renderer;this.ground=ground;this.active=false;this.cameraDriving=false;this.settings=celestialSettings();this.onCameraRelease=onCameraRelease;
  // OrbitControls emits start for a drag, pinch, pan or wheel. Release the
  // cinematic camera before the next rendering frame can overwrite input.
  controls.addEventListener?.('start',()=>this.releaseCamera());
  this.sky=new THREE.Mesh(new THREE.PlaneGeometry(1,1),new THREE.ShaderMaterial({uniforms:{uAspect:{value:1},uTime:{value:0},uSkyTop:{value:new THREE.Color()},uSkyBottom:{value:new THREE.Color()},uNebulaColor:{value:new THREE.Color()},uStarColor:{value:new THREE.Color()},uHorizonColor:{value:new THREE.Color()},uSkyLayers:{value:new THREE.Vector4()},uPlanet:{value:new THREE.Vector4()}},vertexShader:skyVertex,fragmentShader:skyFragment,depthWrite:false,depthTest:true,side:THREE.DoubleSide}));
  this.sky.frustumCulled=false;this.sky.renderOrder=-1000;this.sky.visible=false;scene.add(this.sky);
  const n=1200,r=rng(93771),a=new Float32Array(n*3),seed=new Float32Array(n);
  for(let i=0;i<n;i++){a[i*3]=(r()-.5)*3.0;a[i*3+1]=(r()-.5)*2.6;a[i*3+2]=(r()-.5)*2.5;seed[i]=r()}
  const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(a,3));g.setAttribute('aSeed',new THREE.BufferAttribute(seed,1));
  this.sparks=new THREE.Points(g,new THREE.ShaderMaterial({uniforms:{uTime:{value:0},uHeight:{value:1},uPixel:{value:1},uSize:{value:1},uSpeed:{value:1},uParticleColor:{value:new THREE.Color()}},vertexShader:sparkVertex,fragmentShader:sparkFragment,transparent:true,blending:THREE.AdditiveBlending,depthWrite:false}));
  this.sparks.visible=false;this.sparks.frustumCulled=false;scene.add(this.sparks);this.configure(this.settings);
 }
 configure(input){
  const q=this.settings=celestialSettings(input),u=this.sky.material.uniforms,p=this.sparks.material.uniforms;
  for(const [name,key] of [['uSkyTop','skyTop'],['uSkyBottom','skyBottom'],['uNebulaColor','nebulaColor'],['uStarColor','starColor'],['uHorizonColor','horizonColor']])u[name].value.set(q[key]);
  u.uSkyLayers.value.set(q.nebula?q.nebulaStrength:0,q.stars?q.starDensity:0,q.horizon?1:0,0);u.uPlanet.value.set(q.horizonX,q.horizonY,q.horizonRadius,q.horizonGlow);
  p.uParticleColor.value.set(q.particleColor);p.uSize.value=q.particleSize;p.uSpeed.value=q.particleSpeed;this.sparks.geometry.setDrawRange(0,q.particleCount);
  if(!q.cameraLock)this.endCameraDrive();
  this.sky.visible=this.active&&q.sky;this.sparks.visible=this.active&&q.particles&&q.particleCount>0;return q;
 }
 endCameraDrive(){
  if(this.cameraDriving){this.controls.autoRotate=this.autoBeforeLock;this.cameraDriving=false;}
 }
 releaseCamera(){
  if(!this.active||!this.settings.cameraLock)return false;
  this.settings={...this.settings,cameraLock:false};this.endCameraDrive();this.onCameraRelease?.();return true;
 }
 start(model,P,H,input=this.settings){
  if(this.active)this.stop();
  this.active=true;this.model=model;this.H=H;this.forward=P.basis.fwd.clone().transformDirection(model.matrixWorld);this.forward.y=0;this.forward.normalize();
  this.saved={pos:this.camera.position.clone(),target:this.controls.target.clone(),fov:this.camera.fov,near:this.camera.near,far:this.camera.far,exposure:this.renderer.toneMappingExposure,auto:this.controls.autoRotate,lights:this.lights.map(l=>({color:l.color.clone(),ground:l.groundColor?.clone(),intensity:l.intensity,position:l.position.clone(),shadow:l.castShadow})),ground:this.ground.map(m=>m.visible)};
  this.configure(input);this.sparks.position.set(0,H*.5,0);this.step(0);
 }
 step(time,frame=true){
  if(!this.active)return;const H=this.H,t=moonlitPhase(time)*MOONLIT_DURATION,f=this.forward,left=new V().crossVectors(new V(0,1,0),f).normalize(),c=this.camera;
  const [hemi,key,fill,rim]=this.lights,q=this.settings;
  if(q.lighting){
  hemi.color.set(q.ambientColor);hemi.groundColor.set(q.skyBottom);hemi.intensity=q.ambient;
  key.color.set(q.keyColor);key.intensity=q.key;key.position.set(0,H*1.6,0).addScaledVector(f,H*2).addScaledVector(left,H*.6);
  fill.color.set(q.fillColor);fill.intensity=q.fill;fill.position.set(0,H*.8,0).addScaledVector(f,H).addScaledVector(left,-H*1.5);
  rim.color.set(q.rimColor);rim.intensity=q.rim;rim.position.set(0,H*1.5,0).addScaledVector(f,-H*1.6).addScaledVector(left,-H*.8);
  this.renderer.toneMappingExposure=q.exposure;
  }else{const s=this.saved;this.renderer.toneMappingExposure=s.exposure;this.lights.forEach((l,i)=>{const v=s.lights[i];l.color.copy(v.color);if(v.ground)l.groundColor.copy(v.ground);l.intensity=v.intensity;l.position.copy(v.position)})}
  this.ground.forEach((m,i)=>m.visible=q.sky?false:this.saved.ground[i]);
  if(frame&&q.cameraLock){
   if(!this.cameraDriving){this.autoBeforeLock=this.controls.autoRotate;this.cameraDriving=true;}
   this.controls.autoRotate=false;
   const framing=moonlitFraming(H,c.aspect,q.cameraFov),distance=framing.distance*q.cameraDistance,az=q.cameraSway*Math.sin(t*Math.PI*2/MOONLIT_DURATION);
   this.controls.target.set(0,H*q.cameraHeight,0);c.position.copy(this.controls.target).addScaledVector(f,distance).addScaledVector(left,az*distance);c.position.y+=H*.045;
   c.fov=framing.fov;c.near=Math.max(.005,distance/250);c.far=Math.max(40,distance*20);c.updateProjectionMatrix();this.controls.update()}else this.endCameraDrive();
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
  this.ground.forEach((m,i)=>m.visible=s.ground[i]);
  this.endCameraDrive();
  // Do not undo the user's framing when disabling a manually viewed scene.
  // Only restore the pre-scene view if the cinematic lock still owns it.
  if(this.settings.cameraLock){c.position.copy(s.pos);this.controls.target.copy(s.target);c.fov=s.fov;c.near=s.near;c.far=s.far;c.updateProjectionMatrix();this.controls.autoRotate=s.auto;this.controls.update();}
  this.saved=null;this.model=null;
 }
}
