// Builds a three.js scene from a .blend file (meshes, UVs incl. UDIM tiles, Principled textures).
import * as THREE from 'three';
import { parseBlend } from './blend-parse.js';
import { gunzipSync } from 'three/addons/libs/fflate.module.js';
import { decompress as zstd } from 'fzstd';

export function unpackBlend(buf) {
  let u8 = new Uint8Array(buf);
  if (u8[0] === 0x28 && u8[1] === 0xb5 && u8[2] === 0x2f && u8[3] === 0xfd) u8 = zstd(u8);
  else if (u8[0] === 0x1f && u8[1] === 0x8b) u8 = gunzipSync(u8);
  return u8;
}

const base = p => (p || '').split(/[\\/]/).pop();

/**
 * opts.resolve(fileName) -> url | null      (fileName is a basename, e.g. "BODY_DIFFUSE.1001.png")
 * opts.missing(fileName)                     called for textures that couldn't be found
 * opts.maxTex                                longest texture side to upload (downscales bigger images)
 */
export async function loadBlend(buf, opts = {}) {
  const B = parseBlend(unpackBlend(buf));
  const root = new THREE.Group();
  root.name = 'blend';
  root.rotation.x = -Math.PI / 2;               // Blender is Z-up
  const texCache = new Map(), matCache = new Map(), pending = [];
  const info = { meshes: 0, skipped: 0, version: B.version, udim: false };

  async function bitmapTexture(url, srgb) {
    const blob = await (await fetch(url)).blob();
    const b0 = await createImageBitmap(blob);
    const k = Math.min(1, (opts.maxTex || 4096) / Math.max(b0.width, b0.height));
    const bmp = await createImageBitmap(b0, k < 1
      ? { resizeWidth: Math.round(b0.width * k), resizeHeight: Math.round(b0.height * k), resizeQuality: 'high', imageOrientation: 'flipY' }
      : { imageOrientation: 'flipY' });
    b0.close && b0.close();
    const t = new THREE.Texture(bmp);
    t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }
  function texture(img, tile, srgb) {
    if (!img) return null;
    const tileNo = 1001 + tile;
    let file = base(img.path).replace(/<UDIM>/i, tileNo);
    if (img.source === 6 && !/<UDIM>/i.test(img.path)) file = file.replace(/\.1\d{3}\./, '.' + tileNo + '.');
    const key = file.toLowerCase() + (srgb ? '|s' : '|l');
    if (texCache.has(key)) return texCache.get(key);
    let url = null;
    if (img.packed && img.source !== 6) url = URL.createObjectURL(new Blob([img.packed]));
    else url = opts.resolve ? opts.resolve(file) : null;
    if (!url) { if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(file)) opts.missing && opts.missing(file); texCache.set(key, null); return null; }
    const holder = { tex: null };
    const pr = bitmapTexture(url, srgb).then(t => { holder.tex = t; }).catch(() => { opts.missing && opts.missing(file); });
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
    if (/glass|cornea/i.test(name)) { mat.transparent = true; mat.opacity = 0.12; mat.roughness = 0.05; mat.depthWrite = false; }
    if (/hair|lash|brow|fur|extra/i.test(name)) mat.side = THREE.DoubleSide;
    if (m) {
      const want = { map: true, normalMap: false, roughnessMap: false, metalnessMap: false, alphaMap: false, emissiveMap: true };
      const used = new Set();
      // explicit roles first, then name-based guesses for unlinked images
      const guess = t => t.role || (/diff|albedo|base.?col|color/i.test(t.img.name + t.img.path) ? 'map' : /norm/i.test(t.img.path) ? 'normalMap' : /rough/i.test(t.img.path) ? 'roughnessMap' : /metal/i.test(t.img.path) ? 'metalnessMap' : '');
      for (const t of m.tex) {
        const role = guess(t);
        if (!(role in want) || used.has(role) || /glass/i.test(name) && role === 'map') continue;
        if (t.img.source === 6) info.udim = true;
        const r = texture(t.img, tile, want[role]);
        if (!r) continue;
        used.add(role);
        r.pr.then(() => { if (r.holder.tex) { mat[role] = r.holder.tex; if (role === 'map') { mat.color.set(0xffffff); mat.alphaTest = 0.3; } if (role === 'roughnessMap') mat.roughness = 1; if (role === 'metalnessMap') mat.metalness = 1; if (role === 'emissiveMap') mat.emissive.set(0xffffff); mat.needsUpdate = true; } });
      }
    }
    matCache.set(key, mat); return mat;
  }

  // ---- skeletons (Armature modifier -> armature object) ----
  const armCache = new Map();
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
    if (ao.matrix) new THREE.Matrix4().fromArray(ao.matrix).decompose(group.position, group.quaternion, group.scale);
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
    const mv = B.view(o.data); if (!mv) continue;
    const me = B.readMesh(mv);
    if (!me.pos || !me.faceOff || !me.corner || !me.nf) { info.skipped++; continue; }
    // smooth vertex normals from face normals
    const P = me.pos, vn = new Float32Array(me.nv * 3), fn = new Float32Array(me.nf * 3);
    for (let f = 0; f < me.nf; f++) {
      const s = me.faceOff[f], e = me.faceOff[f + 1]; let nx = 0, ny = 0, nz = 0;
      for (let c = s; c < e; c++) { // Newell's method
        const a = me.corner[c] * 3, b = me.corner[c + 1 < e ? c + 1 : s] * 3;
        nx += (P[a + 1] - P[b + 1]) * (P[a + 2] + P[b + 2]); ny += (P[a + 2] - P[b + 2]) * (P[a] + P[b]); nz += (P[a] - P[b]) * (P[a + 1] + P[b + 1]);
      }
      fn[f * 3] = nx; fn[f * 3 + 1] = ny; fn[f * 3 + 2] = nz;
      for (let c = s; c < e; c++) { const v = me.corner[c] * 3; vn[v] += nx; vn[v + 1] += ny; vn[v + 2] += nz; }
    }
    // group faces by (material slot, UDIM tile)
    const slots = Math.max(1, me.mats.length, o.obmats.length), groups = new Map();
    for (let f = 0; f < me.nf; f++) {
      const s = me.faceOff[f], e = me.faceOff[f + 1];
      let tile = 0;
      if (me.uv) { let u = 0, v = 0; for (let c = s; c < e; c++) { u += me.uv[c * 2]; v += me.uv[c * 2 + 1]; } u /= (e - s); v /= (e - s); tile = Math.max(0, Math.min(9, Math.floor(u))) + 10 * Math.max(0, Math.min(9, Math.floor(v))); }
      const slot = me.matIdx ? Math.min(Math.max(me.matIdx[f], 0), slots - 1) : 0;
      const k = slot * 100 + tile;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(f);
    }
    const geo = new THREE.BufferGeometry();
    const pos = [], nor = [], uv = [], idx = [], mats = [], src = [];
    let vcount = 0;
    for (const [k, faces] of [...groups.entries()].sort((a, b) => a[0] - b[0])) {
      const slot = Math.floor(k / 100), tile = k % 100, tu = tile % 10, tv = Math.floor(tile / 10);
      const useOb = o.matbits && o.matbits[slot] && o.obmats[slot];
      const mp = useOb ? o.obmats[slot] : me.mats[slot] || o.obmats[slot] || 0;
      const start = idx.length;
      for (const f of faces) {
        const s = me.faceOff[f], e = me.faceOff[f + 1], flat = me.sharp && me.sharp[f], b0 = vcount;
        for (let c = s; c < e; c++) {
          const v = me.corner[c] * 3; src.push(me.corner[c]);
          pos.push(P[v], P[v + 1], P[v + 2]);
          const n = flat ? [fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]] : [vn[v], vn[v + 1], vn[v + 2]];
          nor.push(n[0], n[1], n[2]);
          if (me.uv) uv.push(me.uv[c * 2] - tu, me.uv[c * 2 + 1] - tv); else uv.push(0, 0);
          vcount++;
        }
        for (let c = 1; c < e - s - 1; c++) idx.push(b0, b0 + c, b0 + c + 1);
      }
      geo.addGroup(start, idx.length - start, mats.length);
      mats.push(material(mp, tile));
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const na = new THREE.Float32BufferAttribute(nor, 3); geo.setAttribute('normal', na); na.normalized = false;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(vcount > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.normalizeNormals();
    if (me.uv && mats.some(m => m)) try { geo.computeTangents && 0; } catch (e) { }
    const arm = armatureFor(o);
    let mesh;
    const W = arm ? B.readWeights(mv, me.nv) : null;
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
    if (o.matrix) { mesh.matrixAutoUpdate = true; new THREE.Matrix4().fromArray(o.matrix).decompose(mesh.position, mesh.quaternion, mesh.scale); }
    root.add(mesh); info.meshes++;
  }
  if (!info.meshes) throw new Error('No visible meshes found in this .blend');
  // bind skinned meshes at the rest pose
  root.updateMatrixWorld(true);
  for (const a of armCache.values()) if (a) a.skeleton = new THREE.Skeleton(a.bones);
  root.traverse(m => { if (m.isSkinnedMesh) { m.bind(m.userData.arm.skeleton, m.matrixWorld); m.frustumCulled = false; delete m.userData.arm; } });
  const wrap = new THREE.Group(); wrap.add(root); wrap.userData.blend = info;
  wrap.userData.texturesReady = Promise.all(pending);
  return wrap;
}
