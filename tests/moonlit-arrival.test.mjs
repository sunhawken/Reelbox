import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('../app/src/main/assets/www/three/three.module.js',import.meta.url).href:s,c)}});
const T=await import('three'),{MoonlitArrival,moonlitStartupEnabled,moonlitPhase,moonlitFraming,celestialSettings}=await import('../app/src/main/assets/www/lib/moonlit-arrival.js'),{RANNI_MOTIONS}=await import('../app/src/main/assets/www/lib/motion.js');
test('optional startup remains off for old settings and 30-second motion loops',()=>{assert.equal(moonlitStartupEnabled(undefined),false);assert.equal(moonlitStartupEnabled(true),true);assert.equal(moonlitPhase(30),0);assert.equal(moonlitPhase(15),.5);assert.equal(RANNI_MOTIONS.moonlit.period,30);const rest={thigh_L:[0,-1,0],shin_L:[0,-1,0],foot_L:[0,0,1],upperArm_L:[0,-1,0],forearm_L:[0,-1,0],upperArm2_L:[0,-1,0],forearm2_L:[0,-1,0]};assert.deepEqual(RANNI_MOTIONS.moonlit.gen(rest,0),RANNI_MOTIONS.moonlit.gen(rest,1));assert.notDeepEqual(RANNI_MOTIONS.moonlit.gen(rest,0),RANNI_MOTIONS.moonlit.gen(rest,.01));});
test('cinematic camera fits full body on portrait and landscape',()=>{for(const aspect of [.45,.56,1,1.8]){const p=moonlitFraming(2,aspect);assert.ok(p.distance*Math.tan(p.fov*Math.PI/360)>=1.16-1e-6);assert.ok(p.distance*Math.tan(p.fov*Math.PI/360)*aspect>=1-1e-6)}});
test('live scene activates and restores camera, lighting and ground without setting changes',()=>{const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,.56,.01,100),controls={target:new T.Vector3(0,1,0),autoRotate:true,update(){camera.lookAt(this.target)}},renderer={toneMappingExposure:1.3,getPixelRatio:()=>1},lights=[new T.HemisphereLight(),new T.DirectionalLight(),new T.DirectionalLight(),new T.DirectionalLight()],ground=[new T.Group()],model=new T.Group();camera.position.set(2,3,5);const original=camera.position.clone(),light=lights[1].color.clone(),d=new MoonlitArrival({scene,camera,controls,renderer,lights,ground});d.start(model,{basis:{fwd:new T.Vector3(0,0,1)}},2,{cameraLock:true});assert.equal(d.sparks.geometry.drawRange.count,360);assert.ok(d.sky.visible&&!ground[0].visible);d.configure({particleCount:620,particleSize:1.5,skyTop:"#ff0000",horizon:false,cameraLock:false});d.step(12);assert.equal(d.sparks.geometry.drawRange.count,620);assert.equal(d.sky.material.uniforms.uSkyLayers.value.z,0);assert.equal(d.sky.material.uniforms.uSkyTop.value.getHexString(),"ff0000");assert.equal(d.sparks.material.uniforms.uTime.value,12);assert.notDeepEqual(camera.position.toArray(),original.toArray());const released=camera.position.clone();d.stop();assert.ok(!d.sky.visible&&ground[0].visible);assert.ok(camera.position.equals(released));assert.ok(lights[1].color.equals(light));assert.equal(renderer.toneMappingExposure,1.3);assert.equal(controls.autoRotate,true)});

test("scene editor validates imported controls and preserves intentional toggles",()=>{const s=celestialSettings({sky:false,particleCount:9999,particleSpeed:-2,skyTop:"not a color",cameraLock:false});assert.equal(s.sky,false);assert.equal(s.cameraLock,false);assert.equal(s.particleCount,1200);assert.equal(s.particleSpeed,.1);assert.match(s.skyTop,/^#[0-9a-f]{6}$/i)});
test('main toolbar exposes a dedicated Scene pane even if character controls are collapsed',async()=>{
 const {readFileSync}=await import('node:fs'),html=readFileSync(new URL('../app/src/main/assets/www/index.html',import.meta.url),'utf8');
 assert.match(html,/<button class="ib" data-tab="scene"[^>]*>/);
 assert.match(html,/<section class="pane" data-pane="scene">[\s\S]*?id="sceneControls"/);
 const start=html.indexOf('function setupSceneEditor()'),end=html.indexOf('function setupCharacter()',start);
 const body=html.slice(start,end);
 assert.match(body,/controls=\$\('sceneControls'\)/);assert.match(body,/editor\.open=true/);
 assert.match(body,/saveStartup\.onclick/);assert.match(body,/stageOn\.onchange/);
 assert.match(html,/function setupCharacter\(\)\{\s*setupSceneEditor\(\);/);
});

test('manual orbit, pan and zoom persist across Moonlit frames; gesture unlocks optional cinematic camera',()=>{
 const scene=new T.Scene(),camera=new T.PerspectiveCamera(35,.56,.01,100),controls=new T.EventDispatcher();
 controls.target=new T.Vector3(0,1,0);controls.autoRotate=false;controls.update=()=>camera.lookAt(controls.target);
 camera.position.set(2,2,5);controls.update();
 const renderer={toneMappingExposure:1,getPixelRatio:()=>1},lights=[new T.HemisphereLight(),new T.DirectionalLight(),new T.DirectionalLight(),new T.DirectionalLight()],ground=[new T.Group()],model=new T.Group();
 let releases=0;const d=new MoonlitArrival({scene,camera,controls,renderer,lights,ground,onCameraRelease:()=>releases++});
 assert.equal(celestialSettings().cameraLock,false);
 const before=camera.position.clone();d.start(model,{basis:{fwd:new T.Vector3(0,0,1)}},2);
 assert.ok(camera.position.equals(before));assert.ok(d.sky.visible&&d.sparks.visible);
 camera.position.set(-3,2,1);controls.target.set(.4,1.2,.1);controls.update();
 const pos=camera.position.clone(),target=controls.target.clone();controls.autoRotate=true;
 for(let i=0;i<20;i++)d.step(i*.1);
 assert.ok(camera.position.equals(pos)&&controls.target.equals(target));assert.ok(controls.autoRotate);
 assert.ok(d.sky.visible&&d.sparks.visible);assert.ok(d.sky.quaternion.equals(camera.quaternion));
 d.configure({...d.settings,cameraLock:true});d.step(3);assert.ok(!camera.position.equals(pos));assert.equal(controls.autoRotate,false);
 controls.dispatchEvent({type:'start'});assert.equal(releases,1);assert.equal(d.settings.cameraLock,false);
 camera.position.set(1,3,-2);controls.target.set(.1,.7,0);controls.update();const final=camera.position.clone();
 d.step(4);assert.ok(camera.position.equals(final));assert.ok(d.sky.visible);d.stop();assert.ok(camera.position.equals(final));
 d.start(model,{basis:{fwd:new T.Vector3(0,0,1)}},2,{cameraLock:true});d.step(2);d.stop();assert.ok(camera.position.equals(final));
});
