import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {wallpaperRecordSpec,wallpaperProfile,previewCanRun} from '../app/src/main/assets/www/lib/wallpaper-power.js';
import {modelSettings,restoreSettings} from '../app/src/main/assets/www/lib/model-session.js';
test('eco caps decoded pixels while preserving aspect and frame rate',()=>{
 assert.deepEqual(wallpaperRecordSpec(1080,2400,'eco'),{w:720,h:1600,fps:24,profile:'eco'});
 assert.deepEqual(wallpaperRecordSpec(2400,1080,'eco'),{w:1600,h:720,fps:24,profile:'eco'});
 assert.deepEqual(wallpaperRecordSpec(1440,3120,'balanced'),{w:1080,h:2340,fps:24,profile:'balanced'});
 assert.deepEqual(wallpaperRecordSpec(1440,3120,'full'),{w:1440,h:3120,fps:30,profile:'full'});
 assert.deepEqual(wallpaperRecordSpec(480,800,'eco'),{w:480,h:800,fps:24,profile:'eco'});
 assert.equal(wallpaperProfile('__proto__'),'eco');
});
test('hidden Android preview sleeps, foreground or deliberate recording can run',()=>{
 for(const foreground of [false,true])for(const hidden of [false,true]){
  assert.equal(previewCanRun(true,foreground,hidden,false),foreground&&!hidden);
  assert.equal(previewCanRun(true,foreground,hidden,true),true);
  assert.equal(previewCanRun(false,foreground,hidden,false),true);
 }
});
test('wallpaper profile survives model-session settings and old sessions retain the default',()=>{
 const s={wallpaperProfile:'eco'},state={settings:modelSettings({wallpaperProfile:'full'})};
 restoreSettings(s,state,'generic',{},{});assert.equal(s.wallpaperProfile,'full');
 restoreSettings(s,{settings:{}},'generic',{},{});assert.equal(s.wallpaperProfile,'full');
});
test('native decoder is guarded before preparation and released on screen off or hide',()=>{
 const service=fs.readFileSync(new URL('../app/src/main/java/app/reelbox/VideoWallpaperService.java',import.meta.url),'utf8');
 assert.match(service,/void start\(\)\s*\{\s*if \(policy\(\) != WallpaperPowerPolicy.Action.PLAY/);
 assert.match(service,/Intent.ACTION_SCREEN_OFF.equals\(intent.getAction\(\)\)\) screenOn = false/);
 assert.match(service,/player\.pause\(\);\s*main.postDelayed\(hiddenRelease/);
 assert.match(service,/if \(resumeMs > 0\) player.seekTo\(resumeMs\)/);
 assert.match(service,/setTrackTypeDisabled\(C.TRACK_TYPE_AUDIO, true\)/);
 assert.match(service,/main.removeCallbacksAndMessages\(null\)/);
});
