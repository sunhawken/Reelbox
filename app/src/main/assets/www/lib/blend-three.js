import {faceVisibility,selectableMaskVisibility,registerPairedMask} from './source-geometry.js';
import {TGALoader} from 'three/addons/loaders/TGALoader.js';
// Builds a three.js scene from a .blend file (meshes, UVs incl. UDIM tiles, Principled textures).
import * as THREE from 'three';
import { parseBlend } from './blend-parse.js';
import {ranniUVs,ranniMaterialStyle,configureRanniShader} from './ranni-material.js';
import { unpackBlend } from './blend-compression.js';
export { unpackBlend };

const base = p => (p || '').split(/[\\/]/).pop();

/**
 * opts.resolve(fileName) -> url | null      (fileName is a basename, e.g. "BODY_DIFFUSE.1001.png")
 * opts.missing(fileName)                     called for textures that couldn't be found
 * opts.maxTex                                longest texture side to upload (downscales bigger images)
 */
export async function loadBlend(buf, opts = {}) {
  const B = parseBlend(unpackBlend(buf));
  const islana=['ISLANA_BOD','ISLANA_EYE','ISLANA_CLAWS'].every(name=>B.objects.some(o=>o.name===name&&o.type===1));
  const athena=['ATHENA_BOD','ATHENA_EYES','ATHENA_CLAWS'].every(name=>B.objects.some(o=>o.name===name&&o.type===1));
  const reinette=['REINETTE_BOD','REINETTE_EYES','REINETTE_NAILS'].every(name=>B.objects.some(o=>o.name===name&&o.type===1));
  const ranni=B.objects.some(o=>o.name==='Ranni 8.1'&&o.type===25);
  const looks=[],maskColors=[new THREE.Color(0xffffff),new THREE.Color(0xffffff)];
  const root = new THREE.Group();
  root.name = 'blend';
  root.rotation.x = -Math.PI / 2;               // Blender is Z-up
  const texCache = new Map(), matCache = new Map(), pending = [];
  const info = { meshes: 0, skipped: 0, version: B.version, udim: false };

  // Keep only one high resolution source image in the decoder at a time.
  const work=[];
  async function bitmapTexture(url,srgb,file){
    const response=await fetch(url);if(!response.ok)throw Error('Texture read failed');
    const blob=await response.blob();
    const limit=Math.min(opts.maxTex||2048,ranni&&/Ranni Combine (Basecolor|Normal)/i.test(file)?2048:opts.maxTex>2048?opts.maxTex:srgb?(work.length>32?1024:2048):(work.length>32?512:1024));
    let bmp;
    try{
      const header=new DataView(await blob.slice(0,24).arrayBuffer());
      const png=header.byteLength===24&&header.getUint32(0)===0x89504e47;
      const settings={imageOrientation:'flipY',resizeQuality:'high',premultiplyAlpha:'none',colorSpaceConversion:'none'};
      let source=blob;
      try{
        if(!png)source=await createImageBitmap(blob,{imageOrientation:'none',premultiplyAlpha:'none',colorSpaceConversion:'none'});
        const w=png?header.getUint32(16):source.width,h=png?header.getUint32(20):source.height;
        const k=Math.min(1,limit/Math.max(w,h));
        if(k<1){settings.resizeWidth=Math.max(1,Math.round(w*k));settings.resizeHeight=Math.max(1,Math.round(h*k))}
        bmp=await createImageBitmap(source,settings);
      }finally{if(source!==blob)source.close()}
    }catch(error){
      // Some Android decoders reject resize + orientation on a Blob.
      let image;
      if(/\.tga$/i.test(file)){
        const header=new DataView(await blob.slice(0,18).arrayBuffer());
        if(header.getUint16(12,true)*header.getUint16(14,true)>33554432)throw Error('TGA too large');
        const {data,width,height}=new TGALoader().parse(await blob.arrayBuffer());
        image=document.createElement('canvas');image.width=width;image.height=height;
        image.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(data),width,height),0,0);
      }else{image=new Image();image.src=url;await image.decode()}
      const k=Math.min(1,1024/Math.max(image.width,image.height));
      const c=document.createElement('canvas');c.width=Math.max(1,Math.round(image.width*k));c.height=Math.max(1,Math.round(image.height*k));
      const ctx=c.getContext('2d');ctx.translate(0,c.height);ctx.scale(1,-1);ctx.drawImage(image,0,0,c.width,c.height);bmp=c;
    }
    if(!bmp?.width||!bmp.height)throw Error("Empty texture");
    const t=new THREE.Texture(bmp);
    t.flipY=false;t.colorSpace=srgb?THREE.SRGBColorSpace:THREE.NoColorSpace;
    t.wrapS=t.wrapT=THREE.RepeatWrapping;t.anisotropy=2;t.needsUpdate=true;
    return t;
  }
  function texture(img, tile, srgb) {
    if (!img) return null;
    const tileNo = 1001 + tile;
    let file = (img.path||img.name).replace(/<UDIM>/i,tileNo);
    if(img.source===6&&!/<UDIM>/i.test(img.path))file=file.replace(/([._-])1\d{3}(?=\.[^.]+$)/,'$1'+tileNo);
    const packed=img.source===6?(img.tiles.get(tileNo)||(!img.tiles.size&&tileNo===1001?img.packed:null)):img.packed;
    const external=opts.resolve?.(file);
    const key=(packed?img.name+'|'+file:external||file)+(srgb?'|s':'|l');
    if(texCache.has(key))return texCache.get(key);
    if(!packed&&!external){opts.missing?.(base(file));texCache.set(key,null);return null}
    const holder={tex:null};
    const pr=new Promise(done=>work.push({srgb,run:async()=>{
      let local;
      try{
        if(packed)local=URL.createObjectURL(new Blob([packed]));
        for(const url of [local,external]){
          if(!url)continue;
          try{holder.tex=await bitmapTexture(url,srgb,file);break}
          catch(e){console.warn('Texture decode failed',base(file),e.message)}
        }
        if(!holder.tex)opts.missing?.(base(file));
      }finally{if(local)URL.revokeObjectURL(local);done()}
    }}));
    pending.push(pr);
    const r = { holder, pr }; texCache.set(key, r); return r;
  }

  function material(mp, tile) {
    const key = mp + ':' + tile;
    if (matCache.has(key)) return matCache.get(key);
    const m = mp ? B.readMaterial(mp) : null;
    const name = m ? m.name : 'Default';
    const mat = new THREE.MeshStandardMaterial({ name, color: new THREE.Color().setRGB(...(m ? m.color : [0.8, 0.8, 0.8]), THREE.SRGBColorSpace),
      roughness: m && m.rough != null ? m.rough : 0.5, metalness: m && m.metal != null ? m.metal : 0 });
    if(ranni&&m){
      const style=ranniMaterialStyle(m);
      mat.roughness=style.rough;mat.metalness=style.metal;mat.opacity=style.opacity;
      if(style.doubleSide)mat.side=THREE.DoubleSide;
      if(style.tint)mat.color.setRGB(...style.tint,THREE.LinearSRGBColorSpace);
      else if(m.principled?.['Base Color']&&!style.slots.has('map'))mat.color.setRGB(...m.principled['Base Color'].slice(0,3),THREE.LinearSRGBColorSpace);
      mat.transparent=style.mode==='blend';mat.depthWrite=!mat.transparent;
      mat.alphaHash=style.mode==='hash';mat.alphaTest=style.slots.has('alphaMap')?.015:0;
      if(mat.transparent)mat.forceSinglePass=true;
      configureRanniShader(mat,style);
      for(const [role,t] of style.slots){
        const srgb=role==='map'||role==='emissiveMap';
        const r=texture(t.img,tile,srgb);
        if(!r)continue;
        r.pr.then(()=>{
          if(!r.holder.tex)return;
          mat[role]=r.holder.tex;
          if(role==='map'&&!style.tint)mat.color.set(0xffffff);
          if(role==='roughnessMap'&&!style.atlas)mat.roughness=1;
          if(role==='metalnessMap')mat.metalness=1;
          if(role==='bumpMap')mat.bumpScale=.002;
          if(role==='emissiveMap'){mat.emissive.set(0xffffff);mat.emissiveIntensity=style.emission;}
          mat.needsUpdate=true;
        });
      }
      // Source ghost/hair emission is procedural. A bounded tint follows the
      // diffuse texture so the viewer retains its glow without clipping white.
      if(style.emission&&!style.slots.has('emissiveMap')){
        const diffuse=style.slots.get('map');
        if(diffuse){const r=texture(diffuse.img,tile,true);r?.pr.then(()=>{if(r.holder.tex){mat.emissiveMap=r.holder.tex;mat.emissive.set(0xffffff);mat.emissiveIntensity=style.emission;mat.needsUpdate=true}})}
      }
      matCache.set(key,mat);return mat;
    }
    if (/glass|cornea/i.test(name)) { mat.transparent = true; mat.opacity = 0.12; mat.roughness = 0.05; mat.depthWrite = false; }
    if (/hair|lash|brow|fur|extra/i.test(name)) mat.side = THREE.DoubleSide;
    if(reinette&&name==='REINETTE_HAIR'){
      // The normal image ships separately from the Blender node tree.
      const path='REINETTE_HAIR_NORMALS.png';
      if(opts.resolve?.(path)){
        const normal=texture({name:path,path},0,false);
        normal?.pr.then(()=>{if(normal.holder.tex)mat.normalMap=normal.holder.tex});
      }
      const detail=texture(m.tex.find(t=>/DISPLACE/i.test(t.img.name))?.img,0,false);
      detail?.pr.then(()=>{
        if(detail.holder.tex){
          mat.displacementMap=detail.holder.tex;
          mat.displacementScale=.0008;mat.displacementBias=-.0004;
        }
      });
    }
    if((athena||islana||reinette)&&name.endsWith('_BOD')){
      const get=re=>texture(m.tex.find(t=>re.test(t.img.name))?.img,tile,false);
      const masks=reinette?[get(/^M1$/),get(/^M2$/)]:[];
      const detail=reinette?null:get(/DISPLACE/i),skin=get(/SUBSURF/i);
      detail?.pr.then(()=>{
        if(!detail.holder.tex)return;
        mat.displacementMap=detail.holder.tex;mat.displacementScale=.001;mat.displacementBias=-.0005;
      });
      skin?.pr.then(()=>{
        if(!skin.holder.tex)return;
        // Approximate the Blender scattering mask with a soft fill in shadow.
        mat.onBeforeCompile=sh=>{
          if(masks.length&&masks.every(r=>r?.holder.tex)){
            sh.uniforms.regionOne={value:masks[0].holder.tex};
            sh.uniforms.regionTwo={value:masks[1].holder.tex};
            sh.uniforms.regionTintA={value:maskColors[0]};
            sh.uniforms.regionTintB={value:maskColors[1]};
            sh.fragmentShader='uniform sampler2D regionOne,regionTwo; uniform vec3 regionTintA,regionTintB;\n'+sh.fragmentShader.replace('#include <map_fragment>',[
              '#include <map_fragment>','#ifdef USE_MAP',
              'diffuseColor.rgb*=mix(vec3(1.),regionTintA,texture2D(regionOne,vMapUv).r);',
              'diffuseColor.rgb*=mix(vec3(1.),regionTintB,texture2D(regionTwo,vMapUv).r);',
              '#endif'
            ].join('\n'));
          }
          sh.uniforms.skinMaskMap={value:skin.holder.tex};
          sh.fragmentShader='uniform sampler2D skinMaskMap;\n'+sh.fragmentShader.replace('#include <opaque_fragment>',[
            '#ifdef USE_MAP',
            'outgoingLight+=diffuseColor.rgb*texture2D(skinMaskMap,vMapUv).r*0.055;',
            '#endif',
            '#include <opaque_fragment>'
          ].join('\n'));
        };
        mat.customProgramCacheKey=()=> 'character-skin-v3-'+Number(!!masks.length&&masks.every(r=>r?.holder.tex));
      });
    }
    if(islana&&name==='ISLANA_BOD'){
      const slot=pattern=>{
        const t=m.tex.find(t=>pattern.test(t.img.name+' '+t.img.path));
        return t&&texture(t.img,tile,/diff?use|light/i.test(t.img.name+' '+t.img.path));
      };
      const day=slot(/day_diffuse/i), night=slot(/night_dif+use/i), light=slot(/night_light/i);
      const normal=slot(/normals/i),rough=slot(/roughness/i);
      looks.push(mode=>{
        const alt=mode==='night'&&night?.holder.tex;
        mat.map=alt||day?.holder.tex||night?.holder.tex||null;
        if(mat.map)mat.color.set(0xffffff);
        mat.normalMap=normal?.holder.tex||null;
        mat.roughnessMap=rough?.holder.tex||null;
        mat.roughness=mat.roughnessMap?1:.55;
        mat.metalness=0;
        mat.emissiveMap=alt?light?.holder.tex||null:null;
        mat.emissive.set(mat.emissiveMap?0xffffff:0);
        mat.needsUpdate=true;
      });
      matCache.set(key,mat);return mat;
    }
    if(athena&&/LASES|EXTRA/.test(name))mat.side=THREE.DoubleSide;
    if (m) {
      const want = { map: true, normalMap: false, roughnessMap: false, metalnessMap: false, alphaMap: false, emissiveMap: true };
      const used = new Set();
      // explicit roles first, then name-based guesses for unlinked images
      const guess = t => ranni&&/RanniEyes/i.test(t.img.name)?'map':ranni&&/(?:\bAO\b|ambient.?occlusion)/i.test(t.img.name)?'':t.role || (/diff|albedo|base.?col|color/i.test(t.img.name + t.img.path) ? 'map' : /norm/i.test(t.img.path) ? 'normalMap' : /rough/i.test(t.img.path) ? 'roughnessMap' : /metal/i.test(t.img.path) ? 'metalnessMap' : '');
      for (const t of [...m.tex].sort((a,b)=>Number(!!b.role)-Number(!!a.role))) {
        const role = guess(t);
        if (!(role in want) || used.has(role) || /glass/i.test(name) && role === 'map') continue;
        if (t.img.source === 6) info.udim = true;
        const r = texture(t.img, tile, want[role]);
        if (!r) continue;
        used.add(role);
        r.pr.then(() => { if (r.holder.tex) { mat[role] = r.holder.tex; if (role === 'map') { mat.color.set(0xffffff); mat.alphaTest = ranni&&!/hair|lash|brow|ghost/i.test(name)?0:0.3; } if (role === 'roughnessMap') mat.roughness = 1; if (role === 'metalnessMap') mat.metalness = 1; if (role === 'emissiveMap') mat.emissive.set(0xffffff); mat.needsUpdate = true; } });
      }
    }
    matCache.set(key, mat); return mat;
  }

  // 5.1 no longer persists object_to_world in Object. Compose the saved
  // local transforms with parent-inverse and rest bone parenting.
  const objectByPtr=new Map(B.objects.map(o=>[o.old,o]));
  const transforms=new Map(),armData=new Map();
  function matrixFor(o,visiting=new Set()){
    if(transforms.has(o))return transforms.get(o).clone();
    if(o.matrix)return new THREE.Matrix4().fromArray(o.matrix);
    if(visiting.has(o))return new THREE.Matrix4();visiting.add(o);
    const position=new THREE.Vector3(...(o.loc||[0,0,0])),rotation=new THREE.Quaternion(),scale=new THREE.Vector3(...(o.size||[1,1,1]));
    if(o.rotmode===0&&o.quat)rotation.set(o.quat[1],o.quat[2],o.quat[3],o.quat[0]).normalize();
    else rotation.setFromEuler(new THREE.Euler(...(o.rot||[0,0,0]),['XYZ','XYZ','XZY','YXZ','YZX','ZXY','ZYX'][Math.max(1,Math.min(o.rotmode||1,6))]));
    const result=new THREE.Matrix4().compose(position,rotation,scale),parent=objectByPtr.get(o.parent);
    if(parent){
      const parentMat=matrixFor(parent,visiting);
      if((o.parentType&15)===7&&parent.type===25&&o.parentBone){
        if(!armData.has(parent))armData.set(parent,B.readArmature(parent.data));
        const bone=armData.get(parent)?.bones.find(b=>b.name===o.parentBone);
        if(bone?.mat){const boneMat=new THREE.Matrix4().fromArray(bone.mat);
          const h=new THREE.Vector3(...bone.head),t=new THREE.Vector3(...bone.tail);
          parentMat.multiply(boneMat).multiply(new THREE.Matrix4().makeTranslation(0,h.distanceTo(t),0));
        }
      }
      if(o.parentinv)parentMat.multiply(new THREE.Matrix4().fromArray(o.parentinv));
      result.premultiply(parentMat);
    }
    visiting.delete(o);transforms.set(o,result.clone());return result;
  }
  // ---- skeletons (Armature modifier -> armature object) ----
  const armCache = new Map(), boneAttachments=[];
  function armatureFor(o) {
    const md = o.modifiers.find(m => m.type === 8);
    if (!md) return null;
    const ap = md.v.p('object'); if (!ap) return null;
    const ab = B.block(ap); if (!ab) return null;
    if (armCache.has(ab.data)) return armCache.get(ab.data);
    const ao = B.objects.find(x => x.self === ab.data);
    const A = ao && ao.type === 25 ? B.readArmature(ao.data) : null;
    if (!A || !A.bones.length) { armCache.set(ab.data, null); return null; }
    const group = new THREE.Group(); group.name = ao.name;
    if (ao.matrix||ranni)matrixFor(ao).decompose(group.position, group.quaternion, group.scale);
    const bones = A.bones.map(b => { const t = new THREE.Bone(); t.name = b.name; return t; });
    const mats = A.bones.map(b => new THREE.Matrix4().fromArray(b.mat));
    A.bones.forEach((b, i) => {
      const local = b.parent >= 0 ? new THREE.Matrix4().copy(mats[b.parent]).invert().multiply(mats[i]) : mats[i].clone();
      local.decompose(bones[i].position, bones[i].quaternion, bones[i].scale);
      bones[i].userData.tail = new THREE.Vector3(...b.tail);   // armature space
      bones[i].userData.head = new THREE.Vector3(...b.head);
      (b.parent >= 0 ? bones[b.parent] : group).add(bones[i]);
    });
    const anchor = new THREE.Bone(); anchor.name = '__static'; anchor.userData.static = true; group.add(anchor); bones.push(anchor);
    root.add(group);
    const byName = new Map(bones.map((b, i) => [b.name, i]));
    const r = { group, bones, byName, skeleton: null };
    armCache.set(ab.data, r); info.bones = (info.bones || 0) + bones.length - 1;
    return r;
  }

  for (const o of B.objects) {
    if (o.type !== 1 || !o.renders) continue;
    // ISLANA includes an oversized photographic backdrop and studio props.
    if(islana&&!o.name.startsWith('ISLANA_'))continue;
    if(reinette&&!o.name.startsWith('REINETTE_'))continue;
    if(athena&&(!o.name.startsWith('ATHENA_')||o.name.includes('CAGE')))continue;
    const mv = B.view(o.data); if (!mv) continue;
    const me = B.readMesh(mv);
    if (!me.pos || !me.faceOff || !me.corner || !me.nf || me.pos.length!==me.nv*3 || me.faceOff.length!==me.nf+1 || me.corner.length!==me.nc) { info.skipped++; continue; }
    if(ranni)B.applySavedShapes(mv,me.pos);
    const paired=ranni&&o.allHardMasks?.length&&/^Ranni[ _]8[._]?1.*Combine/i.test(o.name)?selectableMaskVisibility(me,B.readWeights(mv,me.nv),o.allHardMasks):null;
    const mask=paired?paired.saved:ranni&&o.hardMasks?.length?faceVisibility(me,B.readWeights(mv,me.nv),o.hardMasks):null;
    const topology=paired?.switchable?paired.union:mask;
    if(topology?.hidden===me.nf)continue;
    // smooth vertex normals from face normals
    const P = me.pos, vn = new Float32Array(me.nv * 3), fn = new Float32Array(me.nf * 3), maleVN=paired?.switchable?new Float32Array(me.nv*3):null,femaleVN=maleVN?new Float32Array(me.nv*3):null;
    for (let f = 0; f < me.nf; f++) {
      if(topology&&!topology.flags[f])continue;
      const s = me.faceOff[f], e = me.faceOff[f + 1]; let nx = 0, ny = 0, nz = 0;
      for (let c = s; c < e; c++) { // Newell's method
        const a = me.corner[c] * 3, b = me.corner[c + 1 < e ? c + 1 : s] * 3;
        nx += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]); ny += (P[a + 2] - P[b + 2]) * (P[a] + P[b]); nz += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
      }
      fn[f * 3] = nx; fn[f * 3 + 1] = ny; fn[f * 3 + 2] = nz;
      for (let c = s; c < e; c++) { const v = me.corner[c] * 3; vn[v] += nx; vn[v + 1] += ny; vn[v + 2] += nz; if(maleVN&&paired.male.flags[f]){maleVN[v]+=nx;maleVN[v+1]+=ny;maleVN[v+2]+=nz} if(femaleVN&&paired.female.flags[f]){femaleVN[v]+=nx;femaleVN[v+1]+=ny;femaleVN[v+2]+=nz} }
    }
    // group faces by (material slot, UDIM tile)
    const slots = Math.max(1, me.mats.length, o.obmats.length), groups = new Map();
    const slotPointers=Array.from({length:slots},(_,slot)=>o.matbits?.[slot]&&o.obmats[slot]||me.mats[slot]||o.obmats[slot]||0);
    const slotUVs=ranni?slotPointers.map(p=>ranniUVs(me,p?B.readMaterial(p):null)):null;
    for (let f = 0; f < me.nf; f++) {
      if(topology&&!topology.flags[f])continue;
      const s = me.faceOff[f], e = me.faceOff[f + 1];
      let tile = 0;
      if (!ranni&&me.uv) { let u = 0, v = 0; for (let c = s; c < e; c++) { u += me.uv[c * 2]; v += me.uv[c * 2 + 1]; } u /= (e - s); v /= (e - s); tile = Math.max(0, Math.min(9, Math.floor(u))) + 10 * Math.max(0, Math.min(9, Math.floor(v))); }
      const slot = me.matIdx ? Math.min(Math.max(me.matIdx[f], 0), slots - 1) : 0;
      const k = slot * 100 + tile;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    const geo = new THREE.BufferGeometry();
    const pos = [], nor = [], uv = [], idx = [], mats = [], src = [], alternateUV=[],blendWeight=[],maleIdx=[],maleGroups=[],maleNor=[],femaleIdx=[],femaleGroups=[],femaleNor=[];
    let vcount = 0;
    for (const [k, faces] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
      const slot = Math.floor(k / 100), tile = k % 100, tu = tile % 10, tv = Math.floor(tile / 10);
      const useOb = o.matbits && o.matbits[slot] && o.obmats[slot];
      const mp = useOb ? o.obmats[slot] : me.mats[slot] || o.obmats[slot] || 0;
      const selectedUV=slotUVs?.[slot];
      const primary=selectedUV?.primary||me.uv;
      const start = idx.length, maleStart=maleIdx.length,femaleStart=femaleIdx.length;
      for (const f of faces) {
        const s = me.faceOff[f], e = me.faceOff[f + 1], flat = me.sharp && me.sharp[f], b0 = vcount;
        for (let c = s; c < e; c++) {
          const v = me.corner[c] * 3; src.push(me.corner[c]);
          pos.push(P[v], P[v + 1], P[v + 2]);
          const n = flat ? [fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]] : [vn[v], vn[v + 1], vn[v + 2]];
          nor.push(n[0], n[1], n[2]);
          if(maleVN){maleNor.push(...(flat?n:[maleVN[v],maleVN[v+1],maleVN[v+2]]));femaleNor.push(...(flat?n:[femaleVN[v],femaleVN[v+1],femaleVN[v+2]]));}
          if (primary) uv.push(primary[c*2]-tu,primary[c*2+1]-tv); else uv.push(0,0);
          if(ranni&&me.blendValues){
            const alt=selectedUV?.alternate||primary;
            alternateUV.push(alt?.[c*2]||0,alt?.[c*2+1]||0);
            blendWeight.push(selectedUV?.blend?.[me.corner[c]*4]||0);
          }
          vcount++;
        }
        for (let c = 1; c < e - s - 1; c++) {idx.push(b0, b0 + c, b0 + c + 1);if(maleVN&&paired.male.flags[f])maleIdx.push(b0,b0+c,b0+c+1);if(femaleVN&&paired.female.flags[f])femaleIdx.push(b0,b0+c,b0+c+1);}
      }
      geo.addGroup(start, idx.length - start, mats.length);
      if(maleVN&&maleIdx.length>maleStart)maleGroups.push({start:maleStart,count:maleIdx.length-maleStart,materialIndex:mats.length});
      if(femaleVN&&femaleIdx.length>femaleStart)femaleGroups.push({start:femaleStart,count:femaleIdx.length-femaleStart,materialIndex:mats.length});
      mats.push(material(mp, tile));
    }
    let brow=false;
    if(reinette&&o.name==='REINETTE_BROW'){
      const body=B.objects.find(x=>x.name==='REINETTE_BOD');
      const cap=raisedBrows(me,B.readMesh(B.view(body.data)));
      if(cap){
        brow=true;
        for(const [key,array] of Object.entries({pos,idx,src,uv})){
          array.length=0;array.push(...cap[key]);
        }
        vcount=src.length;nor.length=0;
        geo.clearGroups();geo.addGroup(0,idx.length,0);
        mats.length=0;
        mats.push(new THREE.MeshStandardMaterial({name:'REINETTE_BROW',color:0xffffff,
          roughness:.85,metalness:0,emissive:0xffffff,emissiveIntensity:.24,side:THREE.DoubleSide}));
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    if(brow)nor.push(...new Float32Array(vcount*3));
    const na = new THREE.Float32BufferAttribute(nor, 3); geo.setAttribute('normal', na); na.normalized = false;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    if(ranni&&me.blendValues){
      geo.setAttribute('ranniAltUV',new THREE.Float32BufferAttribute(alternateUV,2));
      geo.setAttribute('ranniBlend',new THREE.Float32BufferAttribute(blendWeight,1));
    }
    geo.setIndex(vcount > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    if(brow)geo.computeVertexNormals();else geo.normalizeNormals();
    if(maleVN){
      const variant=(indices,groups,normals)=>{
        const normal=new THREE.Float32BufferAttribute(normals,3);
        geo.setAttribute('normal',normal);geo.normalizeNormals();
        return {index:vcount>65535?new THREE.Uint32BufferAttribute(indices,1):new THREE.Uint16BufferAttribute(indices,1),groups,normal};
      };
      registerPairedMask(geo,variant(maleIdx,maleGroups,maleNor),variant(femaleIdx,femaleGroups,femaleNor),paired.defaultFemale);
    }
    if (me.uv && mats.some(m => m)) try { geo.computeTangents && 0; } catch (e) { }
    if(ranni){
      const rows=B.readMorphs(mv,me.nv);
      if(rows.length){
        geo.morphTargetsRelative=true;
        geo.morphAttributes.position=rows.map(({name,delta})=>{
          const values=new Float32Array(vcount*3);
          for(let k=0;k<vcount;k++){const v=src[k]*3;values[k*3]=delta[v];values[k*3+1]=delta[v+1];values[k*3+2]=delta[v+2]}
          const attr=new THREE.Float32BufferAttribute(values,3);attr.name=name;return attr;
        });
      }
    }
    const deform=athena&&o.modifiers.find(m=>m.type===18)?.v;
    const cage=deform&&B.objects.find(x=>x.self===B.block(deform.p('object'))?.data);
    const arm = armatureFor(cage||o);
    let mesh;
    let W=arm&&!cage?B.readWeights(mv,me.nv):null;
    if(arm&&cage){
      const cm=B.view(cage.data);
      W=B.cageWeights(deform,me.nv,B.readWeights(cm,B.readMesh(cm).nv));
    }
    if (arm && W) {
      const gMap = W.names.map(n => arm.byName.has(n) ? arm.byName.get(n) : -1);
      const anchor = arm.bones.length - 1;
      const si = new Uint16Array(vcount * 4), sw = new Float32Array(vcount * 4);
      const cache = new Map();
      for (let k = 0; k < vcount; k++) {
        const ov = src[k];
        let e = cache.get(ov);
        if (!e) {
          const l = W.per[ov] || [], cand = [];
          for (let j = 0; j < l.length; j += 2) { const bi = gMap[l[j]]; if (bi >= 0) cand.push([bi, l[j + 1]]); }
          cand.sort((a, b) => b[1] - a[1]); cand.length = Math.min(cand.length, 4);
          const tot = cand.reduce((a, c) => a + c[1], 0);
          e = tot > 1e-6 ? cand.map(c => [c[0], c[1] / tot]) : [[anchor, 1]];
          cache.set(ov, e);
        }
        for (let j = 0; j < e.length; j++) { si[k * 4 + j] = e[j][0]; sw[k * 4 + j] = e[j][1]; }
      }
      geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
      geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
      mesh = new THREE.SkinnedMesh(geo, mats.length === 1 ? mats[0] : mats);
      mesh.userData.arm = arm;
    } else mesh = new THREE.Mesh(geo, mats.length === 1 ? mats[0] : mats);
    mesh.name = o.name;
    if (o.matrix||ranni) { mesh.matrixAutoUpdate = true; matrixFor(o).decompose(mesh.position, mesh.quaternion, mesh.scale); }
    if(ranni){mesh.userData.reelboxProfile='ranni-2';if(mask)mesh.userData.sourceHiddenFaces=mask.hidden;mesh.updateMorphTargets();}
    root.add(mesh); info.meshes++;
    if(ranni&&!mesh.isSkinnedMesh&&(o.parentType&15)===7&&o.parentBone)boneAttachments.push({mesh,o});
  }
  if (!info.meshes) throw new Error('No visible meshes found in this .blend');
  // bind skinned meshes at the rest pose
  root.updateMatrixWorld(true);
  for(const {mesh,o} of boneAttachments){const parent=objectByPtr.get(o.parent),rig=parent&&armCache.get(parent.self),bone=rig?.bones[rig.byName.get(o.parentBone)];if(bone)bone.attach(mesh)}
  for (const a of armCache.values()) if (a) a.skeleton = new THREE.Skeleton(a.bones);
  root.traverse(m => { if (m.isSkinnedMesh) { m.bind(m.userData.arm.skeleton, m.matrixWorld); m.frustumCulled = false; delete m.userData.arm; } });
  if(reinette)attachBellyGem(root);
  const wrap = new THREE.Group(); wrap.add(root); wrap.userData.blend = info; if(ranni)wrap.userData.reelboxProfile='ranni-2';
  work.sort((a,b)=>Number(b.srgb)-Number(a.srgb));
  for(let i=0;i<work.length;i++){
    opts.progress?.(i+1,work.length);
    await work[i].run();
  }
  await Promise.all(pending);
  if(islana||athena||reinette){
    const profile=wrap.character={maskColors:reinette?maskColors:null,name:reinette?'REINETTE':athena?'ATHENA':'ISLANA',textures:new Set(),setLook:mode=>looks.forEach(fn=>fn(mode)),poses:{}};
    for(const r of texCache.values())if(r?.holder.tex)profile.textures.add(r.holder.tex);
    profile.setLook('day');
    const url=opts.resolve?.(reinette?'rein-poses.bin':athena?'athena-poses.bin':'isla-poses.bin');
    if(url)try{
      const blob=await (await fetch(url)).blob();
      if(blob.size>6000000)throw Error('Oversized pose file');
      const data=JSON.parse(await blob.text());
      const names=[...armCache.values()].find(a=>a?.bones.length>=(reinette?758:athena?834:951))?.bones.filter(b=>!b.userData.static).map(b=>b.name);
      if(names)for(const [key,pose] of Object.entries(data).slice(0,32)){
        if(key.startsWith(profile.name+'_')&&/^[A-Z0-9.,_]+$/.test(key)&&names.every(n=>Array.isArray(pose?.[n])&&pose[n].length===16&&pose[n].every(v=>Number.isFinite(v)&&Math.abs(v)<5)))profile.poses[key]=pose;
      }
    }catch(e){console.warn('Invalid pose library',e)}
  }
  wrap.userData.texturesReady=Promise.resolve();
  return wrap;
}

// Recover the two open brow outlines, then wrap a rounded cap onto the forehead.
// Coordinates are in Blender space (Z up, front along -Y) before skeleton binding.
function raisedBrows(me,body){
  if(!body?.pos||!body.corner||!body.faceOff||me.nv!==82)return null;
  const edges=new Map();
  for(let f=0;f<me.nf;f++){
    const s=me.faceOff[f],e=me.faceOff[f+1];
    for(let i=s;i<e;i++){
      const a=me.corner[i],b=me.corner[i+1<e?i+1:s],id=Math.min(a,b)*me.nv+Math.max(a,b);
      if(edges.has(id))edges.delete(id);else edges.set(id,[a,b]);
    }
  }
  const loops=[[],[]],V=THREE.Vector3;
  for(const [a] of edges.values()){
    const v=new V().fromArray(me.pos,3*a);loops[Number(v.x>0)].push(v);
  }
  if(loops.some(l=>l.length!==16))return null;
  const bounds=new THREE.Box3().setFromPoints(loops.flat()).expandByScalar(.018);
  const triangles=[],box=new THREE.Box3();
  const vertex=i=>new V().fromArray(body.pos,3*body.corner[i]);
  for(let f=0;f<body.nf;f++){
    const s=body.faceOff[f],end=body.faceOff[f+1],a=vertex(s);
    if(a.z<bounds.min.z-.04||a.z>bounds.max.z+.04)continue;
    for(let j=s+1;j+1<end;j++){
      const b=vertex(j),c=vertex(j+1);
      if(box.setFromPoints([a,b,c]).intersectsBox(bounds))triangles.push([a,b,c]);
    }
  }
  if(!triangles.length)return null;
  const ray=new THREE.Ray(new V(),new V(0,1,0)),hit=new V();
  const pos=[],idx=[],src=[],uv=[];
  function add(v,height){
    ray.origin.copy(v);ray.origin.y-=.018;
    let y=Infinity;
    for(const [a,b,c] of triangles)if(ray.intersectTriangle(a,b,c,false,hit)&&hit.y<v.y+.018)y=Math.min(y,hit.y);
    let nearest=0,dist=Infinity;
    for(let i=0;i<me.nv;i++){
      const d=(me.pos[i*3]-v.x)**2+(me.pos[i*3+2]-v.z)**2;
      if(d<dist){dist=d;nearest=i}
    }
    pos.push(v.x,(Number.isFinite(y)?y:v.y)-height,v.z);
    uv.push(0,0);src.push(nearest);
  }
  for(const loop of loops){
    const center=loop.reduce((v,p)=>v.add(p),new V()).divideScalar(loop.length);
    const angle=p=>Math.atan2(p.z-center.z,p.x-center.x);
    loop.sort((a,b)=>angle(a)-angle(b));
    const curve=new THREE.CatmullRomCurve3(loop,true),n=64,base=src.length;
    add(center,.003);
    for(const [r,height] of [[.3,.00295],[.6,.0028],[.85,.0024],[.96,.0019],[1,.001],[1,-.0008]]){
      const start=src.length;
      for(let j=0;j<n;j++){
        add(center.clone().lerp(curve.getPoint(j/n),r),height);
        const a=start+j,b=start+(j+1)%n;
        if(start===base+1)idx.push(base,a,b);
        else idx.push(a-n,a,b,b,b-n,a-n);
      }
    }
  }
  return {pos,idx,src,uv};
}

// Follow a small patch of skinned abdomen while keeping the jewelry rigid.
function attachBellyGem(root) {
  const body=root.getObjectByName('REINETTE_BOD'), gem=root.getObjectByName('REINETTE_PIERCE.001');
  if (!body?.isSkinnedMesh || !gem?.isMesh || gem.isSkinnedMesh) return;
  const V=THREE.Vector3, M=THREE.Matrix4, g=body.geometry;
  gem.geometry.computeBoundingBox();
  const center=gem.geometry.boundingBox.getCenter(new V()).applyMatrix4(gem.matrix);
  const a=new V(), b=new V(), c=new V(), x=new V(), y=new V(), z=new V(), p=new V();
  const tri=new THREE.Triangle(a,b,c), frame=new M(), relative=new M();
  let best=Infinity, ids;
  const point=(i,v)=>v.fromBufferAttribute(g.attributes.position,i).applyMatrix4(body.matrix);
  for(let i=0;i<g.index.count;i+=3){
    const u=g.index.getX(i),v=g.index.getX(i+1),w=g.index.getX(i+2);
    point(u,a);point(v,b);point(w,c);
    if(tri.getArea()<1e-12)continue;
    const d=tri.closestPointToPoint(center,p).distanceToSquared(center);
    if(d<best){best=d;ids=[u,v,w]}
  }
  if(!ids)return;
  function basis(){
    x.subVectors(b,a).normalize();z.crossVectors(x,y.subVectors(c,a)).normalize();
    if(z.lengthSq()<0.99)return false;
    y.crossVectors(z,x);
    frame.makeBasis(x,y,z).setPosition(a);
    return true;
  }
  point(ids[0],a);point(ids[1],b);point(ids[2],c);
  if(!basis())return;
  relative.copy(frame).invert().multiply(gem.matrix);
  const update=root.updateMatrixWorld;
  root.updateMatrixWorld=function(force){
    update.call(this,force);
    // Skeleton and bind inverses must be current before sampling the skin.
    body.getVertexPosition(ids[0],a).applyMatrix4(body.matrix);
    body.getVertexPosition(ids[1],b).applyMatrix4(body.matrix);
    body.getVertexPosition(ids[2],c).applyMatrix4(body.matrix);
    if(!basis())return;
    gem.matrix.multiplyMatrices(frame,relative).decompose(gem.position,gem.quaternion,gem.scale);
    gem.updateMatrixWorld(true);
  };
}
