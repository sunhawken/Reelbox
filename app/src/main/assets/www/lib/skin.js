// Skin look (VaM-style controls): wetness + droplets, gloss/specular, bump, subsurface sheen,
// translucency (backlit glow), rim light, oil iridescence, reflections, emission, tint.
// Swaps materials for MeshPhysicalMaterial copies while active; restores originals when off.
import * as THREE from 'three';
import {isRanniModel} from './ranni-rig.js';
import {applyRanniSkin,ranniSkinLight} from './ranni-effects.js';

export const skinUniforms = {
  uRimColor: { value: new THREE.Color(1, 0.85, 0.8) }, uRimStr: { value: 0 }, uRimPow: { value: 3 },
  uTransColor: { value: new THREE.Color(1, 0.35, 0.25) }, uTransStr: { value: 0 }, uLDir: { value: new THREE.Vector3(0, 0, 1) },
};
let dropTex = null;
function droplets() {
  if (dropTex) return dropTex;
  const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
  const x = c.getContext('2d'), img = x.createImageData(N, N), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 128; d[i + 1] = 128; d[i + 2] = 255; d[i + 3] = 255; }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 420; k++) {
    const cx = rnd() * N, cy = rnd() * N, r = 2 + Math.pow(rnd(), 2.2) * 13, st = rnd() < 0.25 ? 1.8 + rnd() * 2 : 1;
    for (let yy = -r * st; yy <= r; yy++) for (let xx = -r; xx <= r; xx++) {
      const u = xx / r, v = yy < 0 ? yy / (r * st) : yy / r, q = u * u + v * v; if (q >= 1) continue;
      const nz = Math.sqrt(1 - q), px = ((Math.round(cx + xx) % N) + N) % N, py = ((Math.round(cy + yy) % N) + N) % N, o = (py * N + px) * 4;
      d[o] = 128 + u * 127 * 0.9; d[o + 1] = 128 - v * 127 * 0.9; d[o + 2] = 128 + nz * 127;
    }
  }
  x.putImageData(img, 0, 0);
  dropTex = new THREE.CanvasTexture(c); dropTex.wrapS = dropTex.wrapT = THREE.RepeatWrapping; dropTex.colorSpace = THREE.NoColorSpace;
  return dropTex;
}
const NEVER = /glass|cornea|lens|eye_?wet|tear/i;
const NOT_SKIN = /hair|eye|lash|brow|nail|teeth|tooth|tongue|mouth|pierc|jewel|metal|cloth|shirt|pant|shoe|boot|glove|sock|armor|strap|belt|extra/i;

function inject(sh) {
  Object.assign(sh.uniforms, skinUniforms);
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nuniform vec3 uRimColor,uTransColor,uLDir;uniform float uRimStr,uRimPow,uTransStr;')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{vec3 vd=normalize(vViewPosition);float fr=pow(1.-clamp(dot(normal,vd),0.,1.),uRimPow);totalEmissiveRadiance+=uRimColor*uRimStr*fr;
 float tr=pow(clamp(dot(vd,-uLDir),0.,1.),3.)*(.35+.65*(1.-clamp(dot(normal,uLDir),0.,1.)));totalEmissiveRadiance+=diffuseColor.rgb*uTransColor*uTransStr*tr;}`);
}
function toPhysical(m) {
  const p = new THREE.MeshPhysicalMaterial();
  for (const k of ['name', 'map', 'normalMap', 'alphaMap', 'aoMap', 'emissiveMap', 'bumpMap', 'bumpScale', 'roughnessMap', 'metalnessMap', 'transparent', 'opacity', 'alphaTest', 'side', 'depthWrite', 'vertexColors', 'wireframe', 'flatShading'])
    if (m[k] !== undefined) p[k] = m[k];
  if (m.normalScale) p.normalScale.copy(m.normalScale);
  if (m.color) p.color.copy(m.color);
  if (m.emissive) p.emissive.copy(m.emissive);
  p.roughness = m.roughness != null ? m.roughness : m.shininess != null ? Math.sqrt(2 / (m.shininess + 2)) : 0.8;
  p.metalness = m.metalness || 0;
  p.userData = { ...m.userData, orig: m, baseColor: p.color.clone(), baseRough: p.roughness, baseNS: p.normalScale.clone(), baseBump: p.bumpScale, baseEnv: m.envMapIntensity != null ? m.envMapIntensity : 1 };
  p.onBeforeCompile = inject;
  p.customProgramCacheKey = () => 'reelskin';
  return p;
}
export function applySkin(model, cfg) {
  if (!model) return;
  if(isRanniModel(model)){applyRanniSkin(model,cfg);return}
  skinUniforms.uRimStr.value = cfg.on ? cfg.rim * 1.5 : 0; skinUniforms.uRimPow.value = cfg.rimPow; skinUniforms.uRimColor.value.set(cfg.rimColor);
  skinUniforms.uTransStr.value = cfg.on ? cfg.trans * 1.4 : 0; skinUniforms.uTransColor.value.set(cfg.transColor);
  model.traverse(o => {
    if (!o.isMesh) return;
    const arr = Array.isArray(o.material), list = arr ? o.material : [o.material];
    const next = list.map(m => {
      if (!m) return m;
      const orig = m.userData && m.userData.orig ? m.userData.orig : m;
      const nm = (orig.name || '') + ' ' + (o.name || '');
      if (!cfg.on || NEVER.test(nm) || (cfg.target === 'skin' && NOT_SKIN.test(nm))) { if (m !== orig) m.dispose(); return orig; }
      const p = m.isMeshPhysicalMaterial && m.userData.orig ? m : toPhysical(orig);
      const u = p.userData, w = cfg.wet;
      p.color.copy(u.baseColor).multiplyScalar(1 - w * 0.22);
      if (cfg.tintAmt > 0) p.color.lerp(new THREE.Color(cfg.tint).multiply(u.baseColor), cfg.tintAmt);
      p.roughness = Math.max(0.03, u.baseRough * (1 - cfg.gloss * 0.65) * (1 - w * 0.75));
      p.specularIntensity = Math.min(1, cfg.spec * 1.2 + w * 0.3); p.specularColor = new THREE.Color(cfg.specColor);
      p.normalScale.copy(u.baseNS).multiplyScalar(cfg.bump); p.bumpScale = (u.baseBump || 1) * cfg.bump;
      p.clearcoat = Math.min(1, w * 1.1); p.clearcoatRoughness = 0.04 + (1 - w) * 0.2;
      if (cfg.droplets > 0.01 && w > 0.01) {
        const t = droplets(); p.clearcoatNormalMap = t; const r = 6 / Math.max(0.2, cfg.dropSize); t.repeat.set(r, r);
        p.clearcoatNormalScale = new THREE.Vector2(cfg.droplets * 1.6, cfg.droplets * 1.6);
      } else p.clearcoatNormalMap = null;
      p.sheen = cfg.sheen; p.sheenColor = new THREE.Color(cfg.sheenColor); p.sheenRoughness = 0.45;
      p.iridescence = cfg.irid; p.iridescenceIOR = 1.35; p.iridescenceThicknessRange = [120, 420];
      p.envMapIntensity = u.baseEnv * cfg.refl * (1 + w * 0.8);
      p.emissiveIntensity = 1; if (cfg.emit > 0) { p.emissive.copy(u.baseColor).multiplyScalar(cfg.emit * 0.6); if (orig.map && !p.emissiveMap) p.emissiveMap = orig.map; }
      else { p.emissive.copy(orig.emissive || new THREE.Color(0)); p.emissiveMap = orig.emissiveMap || null; }
      p.needsUpdate = true;
      return p;
    });
    o.material = arr ? next : next[0];
  });
}
export function updateSkinLight(dirWorld, camera) { skinUniforms.uLDir.value.copy(dirWorld).transformDirection(camera.matrixWorldInverse);ranniSkinLight.value.copy(skinUniforms.uLDir.value); }
