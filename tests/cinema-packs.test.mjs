import test from 'node:test';import assert from 'node:assert/strict';
import {cinemaPackSettings,buildPackReel,packReelAt} from '../app/src/main/assets/www/lib/cinema-packs.js';
import {modelSettings,restoreSettings} from '../app/src/main/assets/www/lib/model-session.js';
const clip=(name,pack,duration)=>({name,duration,userData:pack?{importedAnimation:{pack}}:{}});
const clips=[clip('native',null,3),clip('A1','A',2),clip('A2','A',3),clip('B1','B',1),clip('B2','B',4)];
test('pack-only reel includes only chosen packs in selection order, with every frame and boundary consistent',()=>{
 const plan=buildPackReel(clips,{on:true,selected:['B','A']},1,30);
 assert.equal(plan.duration,10);assert.deepEqual(plan.segments.map(s=>s.index),[3,4,1,2]);assert.equal(plan.frames,300);
 const counts=new Map();for(let f=0;f<plan.frames;f++){const at=packReelAt(plan,f/30,false);counts.set(at.index,(counts.get(at.index)||0)+1)}
 assert.deepEqual([...counts.values()],[30,120,60,90]);assert.equal(packReelAt(plan,10).index,3);assert.equal(packReelAt(plan,10,false).index,2);
});
test('50/50 fit reel allocates half to current and splits the remainder among selected packs',()=>{
 const p=buildPackReel(clips,{selected:['A','B'],current:50,durationMode:'fit'},1,30,12);
 assert.equal(p.duration,12);assert.equal(p.baseFrames,180);assert.equal(p.packFrames,180);
 assert.equal(packReelAt(p,5.9).kind,'base');assert.equal(packReelAt(p,6).pack,'A');assert.equal(packReelAt(p,9).pack,'B');
 for(const pack of ['A','B'])assert.equal(p.segments.filter(s=>s.pack===pack).reduce((n,s)=>n+s.frames,0),90);
});
test('full pack mix retains all selected clips and adds the requested share, including 0% and 100%',()=>{
 const p=buildPackReel(clips,{selected:['A','B'],current:50},1,30,8);assert.equal(p.duration,20);assert.equal(p.baseFrames,p.packFrames);
 const cap=buildPackReel(clips,{selected:['B','A'],current:0,limit:3,seconds:1},2);assert.equal(cap.duration,3.5);assert.equal(cap.baseFrames,0);
 const only=buildPackReel(clips,{selected:[],current:100,durationMode:'fit'},1,30,8);assert.equal(only.baseFrames,240);assert.equal(only.packFrames,0);
 assert.equal(buildPackReel(clips,{selected:['invalid'],current:50}).frames,0);
});
test('fit repeats short pack clips without skipping later packs and preserves per-model settings',()=>{
 const settings=cinemaPackSettings({on:true,selected:['B','B','A'],current:25,limit:3,seconds:2,durationMode:'fit'});
 const p=buildPackReel(clips,settings,1,30,40);
 assert.equal(p.baseFrames,300);assert.equal(p.packFrames,900);assert.equal(p.unique,4);
 const state={settings:modelSettings({cinemaPacks:settings}),profile:'ranni'},target={cinemaPacks:cinemaPackSettings()};
 restoreSettings(target,state,'ranni',{},{});assert.deepEqual(target.cinemaPacks,settings);
 restoreSettings(target,{settings:{},profile:'ranni'},'ranni',{},{});assert.deepEqual(target.cinemaPacks,cinemaPackSettings());
});
