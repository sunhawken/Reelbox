const {test}=require('node:test');
const assert=require('node:assert/strict');
const {requiresConversion,LARGE_BLEND,findBlender}=require('../desktop/blender.js');
test('large Blender files use native path, ordinary files do not',()=>{
  assert.equal(requiresConversion('Model.BLEND',LARGE_BLEND),true);
  assert.equal(requiresConversion('Model.blend',LARGE_BLEND-1),false);
  assert.equal(requiresConversion('Model.glb',LARGE_BLEND),false);
});
test('Blender lookup does not accept an arbitrary executable name',()=>{
  assert.notEqual(findBlender(process.execPath),process.execPath);
});
