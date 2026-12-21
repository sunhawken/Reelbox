import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ranniUVs,ranniTextureSlots,ranniMaterialStyle,configureRanniShader} from '../app/src/main/assets/www/lib/ranni-material.js';
const image=(name,roles,extra={})=>({img:{name,path:name,packed:new Uint8Array(1)},role:roles[0],roles,...extra});
test('body atlas uses named UVs and saved mask, not first UV or active edit UV',()=>{
  const primary=new Float32Array([.2,.4]),alternate=new Float32Array([.8,.9]),weights=new Float32Array([.6,.6,.6,1]);
  const mesh={uv:[0,0],uvLayers:new Map([['Material Combine',primary],['UVMap',alternate]]),blendValues:weights};
  assert.deepEqual(ranniUVs(mesh,{name:'Ranni Combine Material',tex:[]}),{primary,alternate:null,blend:null});
  assert.deepEqual(ranniUVs(mesh,{name:'Ranni Combine Material.001',tex:[]}),{primary,alternate,blend:weights});
});
test('body AO and diffuse are bound separately',()=>{
  const m={name:'Ranni Combine Material',tex:[image('Ranni Combine AO.png',['map']),image('Ranni Combine Basecolor.png',['map']),image('Ranni Combine Normal.png',['normalMap'])]};
  const slots=ranniTextureSlots(m);
  assert.equal(slots.get('map').img.name,'Ranni Combine Basecolor.png');
  assert.equal(slots.get('aoMap').img.name,'Ranni Combine AO.png');
  assert.equal(slots.get('normalMap').img.name,'Ranni Combine Normal.png');
});
test('opacity masks enable proper depth modes even without a diffuse map',()=>{
  for(const name of ['25_hair_0.2_0_0-1.001','Stockings-1','Eyelashes-1','7_+hat.edge_1_0_0-1','40_+hat.inner_0.1_0_0-1','41_+ring.part3_1.0_0_0-2']){
    const s=ranniMaterialStyle({name,tex:[image('opacity',['alphaMap','emissiveMap'])]});
    assert.equal(s.mode,'hash');assert.equal(s.slots.size,1);assert.equal(s.doubleSide,true);
  }
  for(const name of ['6_+ghost.head_1.0_0_0-1.001','6_+headpattern_1.0_0_0-1','Cornea-3','EyeMoisture-4','Tear-1']){
    assert.equal(ranniMaterialStyle({name,tex:[image('opacity',['alphaMap'])]}).mode,'blend');
  }
  assert.equal(ranniMaterialStyle({name:'Ranni Combine Material',tex:[]}).mode,'opaque');
});
test('shader preserves Color and Alpha outputs independently, and both atlas samples',()=>{
  const s=ranniMaterialStyle({name:'Ranni Combine Material.001',tex:[]}),mat={};
  configureRanniShader(mat,s);
  const shader={vertexShader:'#include <uv_vertex>',fragmentShader:'#include <map_fragment>\n#include <alphamap_fragment>\n#include <roughnessmap_fragment>\n#include <aomap_fragment>\n#include <normal_fragment_maps>'};
  mat.onBeforeCompile(shader);
  assert.match(shader.vertexShader,/attribute vec2 ranniAltUV/);
  assert.match(shader.fragmentShader,/mix\(ranniColor,texture2D\(map,vRanniAltUV\)/);
  assert.match(shader.fragmentShader,/texture2D\(normalMap,vRanniAltUV\)/);
  assert.match(shader.fragmentShader,/diffuseColor\.rgb\*=ranniColor/);
  assert.match(shader.fragmentShader,/dot\(ranniMask.rgb/);
  assert.doesNotMatch(shader.fragmentShader,/#include <aomap_fragment>/);
  const alphaMat={};configureRanniShader(alphaMat,ranniMaterialStyle({name:'hair',tex:[image('x',['map','alphaMap'],{alphaSource:'Alpha'})]}));
  const alphaShader={vertexShader:'',fragmentShader:'#include <alphamap_fragment>'};alphaMat.onBeforeCompile(alphaShader);
  assert.match(alphaShader.fragmentShader,/diffuseColor.a\*=ranniMask.a/);
});
