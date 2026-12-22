import test from 'node:test';import assert from 'node:assert/strict';
import {applyRelativeShape,faceVisibility} from '../app/src/main/assets/www/lib/source-geometry.js';
import {MeshDisplacementGuard} from '../app/src/main/assets/www/lib/mesh-displacement-guard.js';
test('muted relative shapes never alter the base; vertex group weighting is respected',()=>{
 const base=new Float32Array(6),target=new Float32Array(6).fill(1),out=base.slice();
 assert.equal(applyRelativeShape(out,base,target,1,{muted:true}),false);assert.deepEqual(out,base);
 assert.equal(applyRelativeShape(out,base,target,.5,{weights:[1,0]}),true);assert.deepEqual([...out],[.5,.5,.5,0,0,0]);
});
test('hard group masks preserve only fully visible faces and honor inversion',()=>{
 const m={nv:4,nf:2,faceOff:[0,3,6],corner:[0,1,2,1,2,3]},w={names:['hidden'],per:[[],[],[],[0,1]]};
 const hidden=faceVisibility(m,w,[{group:'hidden',threshold:0,invert:true}]);assert.deepEqual([...hidden.flags],[1,0]);assert.equal(hidden.hidden,1);
 assert.equal(faceVisibility(m,w,[{group:'not present',threshold:0,invert:true}]).hidden,0);
});
test('displacement guard welds seams, limits outliers and anchors adjacent inactive points',()=>{
 const base=new Float32Array([0,0,0,.1,0,0,0,.1,0,0,0,0,0,.1,0,-.1,0,0]);
 const g=new MeshDisplacementGuard(base,null,[0,3]);g.write(0,100,0,0);g.write(3,0,0,0);
 const out=g.resolve();assert.equal(out[0],out[9]);assert.ok(Math.abs(out[0])<=g.cap);assert.equal(out[3],0);assert.equal(out[6],0);
});
