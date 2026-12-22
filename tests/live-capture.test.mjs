import test from 'node:test';import assert from 'node:assert/strict';import {registerHooks} from 'node:module';
registerHooks({resolve(s,c,n){return n(s==='three'?new URL('../app/src/main/assets/www/three/three.module.js',import.meta.url).href:s,c)}});
const {faceSignals,faceMetrics,LiveCalibration,inFrame,alignDirection}=await import('../app/src/main/assets/www/lib/live-face.js');
const {LiveCapture}=await import('../app/src/main/assets/www/lib/live.js');
const {RanniLiveFaceRig}=await import('../app/src/main/assets/www/lib/ranni-live-face.js');const T=await import('three');
test('eye closure, jaw and iris offsets are independently calculated from facial measurements',()=>{
 const neutral={left:{opening:.25,gazeX:0,gazeY:0},right:{opening:.25,gazeX:0,gazeY:0},mouth:.03};
 const f={left:{opening:.01,gazeX:.3,gazeY:.2},right:{opening:.25,gazeX:-.2,gazeY:0},mouth:.35};
 const x=faceSignals(f,neutral);assert.ok(x.blinkL>.9);assert.equal(x.blinkR,0);assert.ok(x.jaw>.8);assert.equal(x.gazeL[0],.3);
});
test('timed calibration waits for aligned points and neutral head basis',()=>{
 const c=new LiveCalibration();c.start(3);let now=0;for(let i=0;i<50;i++){now+=100;c.update(now,false,null,null)}assert.equal(c.remaining,3);
 const f={up:[0,1,0],front:[0,0,1],left:{opening:.2,gazeX:.1,gazeY:0},right:{opening:.2,gazeX:0,gazeY:0},mouth:.04};
 for(let i=0;i<32;i++){now+=100;c.update(now,true,f,null)}assert.ok(c.ready);assert.deepEqual(alignDirection([0,0,1],c.reference.face),[0,0,1]);
});
test('face-only does not generate body or limb directions',()=>{
 const l=Object.create(LiveCapture.prototype);l.opt={mode:'face'};l.calibration={active:false,reference:null};l.face={up:[0,1,0],front:[0,0,1]};l.lastFace=performance.now();l.pts=null;
 const p=l.spec({mode:'face'});assert.ok(p.head&&p.neck);assert.equal(p.pelvis,undefined);assert.equal(p.upperArm_L,undefined);
});
test('face rig writes and restores actual eye and jaw bone quaternions, drivers are excluded',()=>{
 const model=new T.Group(),head=new T.Bone();head.name='DEF-spine.007';model.add(head);const L=new T.Bone(),R=new T.Bone(),jaw=new T.Bone(),driver=new T.Bone();L.name='eye.L';R.name='eye.R';jaw.name='lowerJaw';driver.name='lowerJaw(drv)';head.add(L,R,jaw,driver);model.updateMatrixWorld(true);
 const P={model,bones:[head,L,R,jaw,driver],found:{head:head.name},rest:new Map([[head,new T.Matrix4()]]),basis:{up:new T.Vector3(0,1,0),left:new T.Vector3(1,0,0)}};
 const rig=new RanniLiveFaceRig(P,{morphs:new Map()});rig.apply({gazeL:[.4,.1],gazeR:[.4,.1],jaw:.7});assert.ok(L.quaternion.angleTo(new T.Quaternion())>.1);assert.ok(jaw.quaternion.angleTo(new T.Quaternion())>.1);assert.equal(driver.quaternion.angleTo(new T.Quaternion()),0);rig.restore();assert.equal(jaw.quaternion.angleTo(new T.Quaternion()),0);
});
