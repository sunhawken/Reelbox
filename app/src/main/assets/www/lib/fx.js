// Reelbox post-processing stack (own implementation for three.js).
// Linear HDR stage: DOF → Bloom 1 → Glint (Bloom 2) → Glow/Halation (Bloom 3) → tone map + sRGB (OutputPass)
// Display stage:    Grade (Tone + LUT 1 + LUT 2) → Sharpen → FXAA → Pixel → Vignette → Grain
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

export const FX_DEFAULTS = {
  on: true,
  lut1: { on: false, look: 'teal', strength: 1 },
  lut2: { on: false, look: 'film', strength: 0.5 },
  tone: { on: false, exposure: 0, contrast: 1.1, saturation: 1.1, vibrance: 0.15, gamma: 1, temp: 0, tint: 0, lift: 0 },
  bloom1: { on: false, threshold: 1.0, strength: 0.5, radius: 0.45 },
  bloom2: { on: false, threshold: 1.1, strength: 0.5, length: 45, angle: 0, chroma: 0.6 },
  bloom3: { on: false, threshold: 0.85, strength: 0.35, radius: 1, color: '#ff6a3d', halation: 0.6 },
  dof: { on: false, focus: 'face', dist: 4, blur: 0.4, maxblur: 0.012 },
  vig: { on: false, intensity: 0.5, smooth: 0.5, round: 1, color: '#000000', cx: 0.5, cy: 0.5 },
  fxaa: { on: false },
  sharpen: { on: false, strength: 0.35, clamp: 0.08 },
  pixel: { on: false, size: 6, style: 'plain' },
  grain: { on: false, amount: 0.12, size: 1.6, color: false },
  rays: { on: false, intensity: 0.7, decay: 0.95, length: 0.85, size: 0.12, color: '#fff0d0', mode: 'backlight', elevation: 25 },
  fog: { on: false, density: 0.12, color: '#8a93a8', match: true },
  shadow: { on: true, strength: 0.4, softness: 0.3, self: false, contact: 0.5, quality: 2048 },
  skin: { on: false, target: 'skin', wet: 0.5, droplets: 0.4, dropSize: 1, gloss: 0.3, spec: 0.5, specColor: '#ffffff', bump: 1, sheen: 0.25, sheenColor: '#ff9a8a',
    trans: 0.25, transColor: '#ff5a3c', rim: 0, rimColor: '#ffd9c7', rimPow: 3, irid: 0, refl: 1, emit: 0, tint: '#ffffff', tintAmt: 0 },
  refl: { on: false, strength: 0.7, fade: 0.7, res: 0.5, tint: '#ffffff' },
  glass: { on: false, shape: 'pane', dist: 0.32, width: 1.0, height: 1.12, refract: 1, refl: 0.6, tint: '#d6ecff', tintAmt: 0.08, fog: 0, refog: 8, wipeR: 0.05, hands: true, drips: true, dripDensity: 0.5, dripSize: 1, dripSpeed: 0.6, frame: true },
};

// ---------- built-in LUT looks (procedural 3D LUTs) ----------
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const cl = x => x < 0 ? 0 : x > 1 ? 1 : x;
const sat = (c, s) => { const l = lum(...c); return c.map(v => l + (v - l) * s); };
const scurve = (x, k) => { const t = x - 0.5; return cl(0.5 + t * (1 + k) - 4 * k * t * t * t); };
export const LOOKS = {
  teal: { name: 'Teal & orange', f: (r, g, b) => { const l = lum(r, g, b); const sh = 1 - l, hi = l; let c = [r - 0.06 * sh + 0.08 * hi, g + 0.02 * sh + 0.02 * hi, b + 0.08 * sh - 0.08 * hi]; c = sat(c, 1.15); return c.map(v => scurve(cl(v), 0.25)); } },
  film: { name: 'Warm film', f: (r, g, b) => { let c = [r * 1.05 + 0.02, g * 1.0 + 0.015, b * 0.9 + 0.03]; c = sat(c, 0.88); return c.map(v => 0.04 + 0.94 * scurve(cl(v), 0.2)); } },
  night: { name: 'Cool night', f: (r, g, b) => { let c = [r * 0.8, g * 0.9 + 0.01, b * 1.1 + 0.04]; c = sat(c, 0.85); return c.map(v => cl(v * 0.9)); } },
  bleach: { name: 'Bleach bypass', f: (r, g, b) => { const l = lum(r, g, b); return [r, g, b].map(v => scurve(cl(v * 0.45 + l * 0.55), 0.45)); } },
  noir: { name: 'Noir', f: (r, g, b) => { const l = scurve(lum(r, g, b), 0.6); return [l, l, l]; } },
  vintage: { name: 'Vintage fade', f: (r, g, b) => { let c = sat([r, g, b], 0.7); c = [c[0] * 0.95 + 0.08, c[1] * 0.92 + 0.07, c[2] * 0.8 + 0.1]; return c.map(cl); } },
  neon: { name: 'Cyber neon', f: (r, g, b) => { const l = lum(r, g, b); let c = [r + 0.12 * (1 - l) * 0.6 + 0.05 * l, g - 0.04, b + 0.15 * (1 - l)]; c = sat(c, 1.35); return c.map(v => scurve(cl(v), 0.3)); } },
  golden: { name: 'Golden hour', f: (r, g, b) => { const l = lum(r, g, b); let c = [r + 0.1 * l + 0.02, g + 0.05 * l, b - 0.06 * l]; c = sat(c, 1.1); return c.map(v => scurve(cl(v), 0.15)); } },
  pastel: { name: 'Soft pastel', f: (r, g, b) => { let c = sat([r, g, b], 0.75); return c.map(v => cl(0.12 + v * 0.85)); } },
};
const LUT_N = 32;
function makeLUT(fn) {
  const n = LUT_N, data = new Uint8Array(n * n * n * 4);
  let i = 0;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const o = fn(r / (n - 1), g / (n - 1), b / (n - 1));
    data[i++] = Math.round(cl(o[0]) * 255); data[i++] = Math.round(cl(o[1]) * 255); data[i++] = Math.round(cl(o[2]) * 255); data[i++] = 255;
  }
  return texFromData(data, n);
}
function texFromData(data, n) {
  const t = new THREE.Data3DTexture(data, n, n, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
  t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}
/** Parse an Adobe/Resolve .cube file into {data,size}. */
export function parseCube(text) {
  let size = 0; const vals = [];
  let dmin = [0, 0, 0], dmax = [1, 1, 1];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim(); if (!l || l[0] === '#') continue;
    if (/^LUT_3D_SIZE/i.test(l)) { size = parseInt(l.split(/\s+/)[1]); continue; }
    if (/^DOMAIN_MIN/i.test(l)) { dmin = l.split(/\s+/).slice(1).map(Number); continue; }
    if (/^DOMAIN_MAX/i.test(l)) { dmax = l.split(/\s+/).slice(1).map(Number); continue; }
    if (/^[A-Z_]/i.test(l)) continue;
    const p = l.split(/\s+/).map(Number); if (p.length >= 3 && p.every(Number.isFinite)) vals.push(p[0], p[1], p[2]);
  }
  if (!size || vals.length < size * size * size * 3) throw new Error('Not a 3D .cube LUT');
  const data = new Uint8Array(size * size * size * 4);
  for (let i = 0, j = 0; i < size * size * size; i++) {
    for (let k = 0; k < 3; k++) data[j++] = Math.round(cl((vals[i * 3 + k] - dmin[k]) / ((dmax[k] - dmin[k]) || 1)) * 255);
    data[j++] = 255;
  }
  return { data, size };
}
/** Parse a horizontal-strip PNG LUT (e.g. 256x16, 1024x32) from an ImageBitmap/Image. */
export function parseStripImage(img) {
  const size = img.height; if (img.width !== size * size) throw new Error('Strip LUT must be size² × size pixels');
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const x = c.getContext('2d'); x.drawImage(img, 0, 0);
  const px = x.getImageData(0, 0, c.width, c.height).data, data = new Uint8Array(size * size * size * 4);
  let j = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) {
    const xx = b * size + r, yy = size - 1 - g, o = (yy * c.width + xx) * 4;   // strips are stored with green going up
    data[j++] = px[o]; data[j++] = px[o + 1]; data[j++] = px[o + 2]; data[j++] = 255;
  }
  return { data, size };
}

// ---------- shaders ----------
const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}';
const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uTone: { value: 0 }, uExpo: { value: 1 }, uContrast: { value: 1 }, uSat: { value: 1 }, uVib: { value: 0 }, uGamma: { value: 1 },
    uWB: { value: new THREE.Vector3(1, 1, 1) }, uLift: { value: 0 }, uL1: { value: null }, uL2: { value: null }, uS1: { value: 0 }, uS2: { value: 0 }, uN1: { value: 32 }, uN2: { value: 32 } },
  vertexShader: VS,
  fragmentShader: `precision highp sampler3D;
uniform sampler2D tDiffuse;uniform sampler3D uL1,uL2;uniform float uTone,uExpo,uContrast,uSat,uVib,uGamma,uLift,uS1,uS2,uN1,uN2;uniform vec3 uWB;varying vec2 vUv;
float L(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
vec3 lut(sampler3D t,vec3 c,float n){vec3 p=c*((n-1.)/n)+.5/n;return texture(t,p).rgb;}
void main(){vec4 s=texture2D(tDiffuse,vUv);vec3 c=clamp(s.rgb,0.,1.);
 if(uTone>.5){c*=uExpo*uWB;c=c+uLift*(1.-c);c=(c-.5)*uContrast+.5;c=clamp(c,0.,1.);float l=L(c);
  float mx=max(c.r,max(c.g,c.b)),mn=min(c.r,min(c.g,c.b));float vs=1.+uVib*(1.-(mx-mn));c=mix(vec3(l),c,uSat*vs);c=pow(clamp(c,0.,1.),vec3(1./uGamma));}
 if(uS1>0.)c=mix(c,lut(uL1,clamp(c,0.,1.),uN1),uS1);
 if(uS2>0.)c=mix(c,lut(uL2,clamp(c,0.,1.),uN2),uS2);
 gl_FragColor=vec4(clamp(c,0.,1.),s.a);}`
};
const SharpenShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uAmt: { value: 0.3 }, uClamp: { value: 0.08 } },
  vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uRes;uniform float uAmt,uClamp;varying vec2 vUv;
void main(){vec2 p=1./uRes;vec4 c=texture2D(tDiffuse,vUv);vec3 b=(texture2D(tDiffuse,vUv+vec2(p.x,0)).rgb+texture2D(tDiffuse,vUv-vec2(p.x,0)).rgb+texture2D(tDiffuse,vUv+vec2(0,p.y)).rgb+texture2D(tDiffuse,vUv-vec2(0,p.y)).rgb)*.25;
 vec3 d=clamp((c.rgb-b)*uAmt*4.,-uClamp,uClamp);gl_FragColor=vec4(clamp(c.rgb+d,0.,1.),c.a);}`
};
const PixelShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uSize: { value: 6 }, uStyle: { value: 0 } },
  vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uRes;uniform float uSize,uStyle;varying vec2 vUv;
float bayer(vec2 p){vec2 q=mod(p,4.);int i=int(q.x)+int(q.y)*4;
 float m[16];m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
 for(int k=0;k<16;k++){if(k==i)return m[k]/16.;}return 0.;}
void main(){vec2 cell=floor(vUv*uRes/uSize);vec2 uv=(cell+.5)*uSize/uRes;vec3 c=texture2D(tDiffuse,uv).rgb;float d=bayer(cell)-.5;
 if(uStyle>2.5){float l=dot(c,vec3(.299,.587,.114))+d*.25;float k=floor(clamp(l,0.,.999)*4.);
  vec3 pal0=vec3(.06,.22,.06),pal1=vec3(.19,.38,.19),pal2=vec3(.55,.67,.06),pal3=vec3(.61,.74,.06);c=k<.5?pal0:k<1.5?pal1:k<2.5?pal2:pal3;}
 else if(uStyle>1.5){c=floor(clamp(c+d*.2,0.,1.)*3.999)/3.;}
 else if(uStyle>.5){c=vec3(floor(clamp(c.r,0.,.999)*8.)/7.,floor(clamp(c.g,0.,.999)*8.)/7.,floor(clamp(c.b,0.,.999)*4.)/3.);}
 gl_FragColor=vec4(c,1.);}`
};
const VigShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uInt: { value: 0.5 }, uSmooth: { value: 0.5 }, uRound: { value: 1 }, uColor: { value: new THREE.Color(0) }, uC: { value: new THREE.Vector2(0.5, 0.5) } },
  vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uRes,uC;uniform float uInt,uSmooth,uRound;uniform vec3 uColor;varying vec2 vUv;
void main(){vec4 c=texture2D(tDiffuse,vUv);vec2 d=(vUv-uC)*2.;vec2 dd=mix(d,d*uRes/max(uRes.x,uRes.y),uRound);float r=length(dd);
 float inner=mix(1.35,.15,clamp(uInt,0.,1.));float v=smoothstep(inner,inner+.12+uSmooth*.9,r);gl_FragColor=vec4(mix(c.rgb,uColor,v*min(1.,.35+uInt)),c.a);}`
};
const GrainShader = {
  uniforms: { tDiffuse: { value: null }, uRes: { value: new THREE.Vector2(1, 1) }, uAmt: { value: 0.12 }, uSize: { value: 1.6 }, uTime: { value: 0 }, uColor: { value: 0 } },
  vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uRes;uniform float uAmt,uSize,uTime,uColor;varying vec2 vUv;
float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
void main(){vec4 c=texture2D(tDiffuse,vUv);vec2 p=vUv*uRes/uSize+fract(uTime*vec2(37.1,91.7))*400.;
 vec3 g=uColor>.5?vec3(n(p),n(p+71.),n(p+143.))-.5:vec3(n(p)-.5);float l=dot(c.rgb,vec3(.299,.587,.114));float w=1.-l*.7;
 gl_FragColor=vec4(clamp(c.rgb+g*uAmt*2.*w,0.,1.),c.a);}`
};
// bright-pass / blur / composite for Glint & Glow
const BrightShader = { uniforms: { tDiffuse: { value: null }, uTh: { value: 0.8 } }, vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform float uTh;varying vec2 vUv;void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;float l=max(c.r,max(c.g,c.b));float k=uTh*.5;float s=clamp(l-uTh+k,0.,2.*k);s=s*s/(4.*k+1e-4);float w=max(s,l-uTh)/max(l,1e-4);gl_FragColor=vec4(c*w,1.);}` };
const DirBlurShader = { uniforms: { tDiffuse: { value: null }, uDir: { value: new THREE.Vector2(1, 0) }, uChroma: { value: 0 } }, vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uDir;uniform float uChroma;varying vec2 vUv;
void main(){vec3 a=vec3(0);float wt=0.;for(int i=-7;i<=7;i++){float f=float(i)/7.;float w=exp(-f*f*2.5);vec2 o=uDir*float(i);
 vec3 s=vec3(texture2D(tDiffuse,vUv+o*(1.+uChroma*.12)).r,texture2D(tDiffuse,vUv+o).g,texture2D(tDiffuse,vUv+o*(1.-uChroma*.12)).b);a+=s*w;wt+=w;}gl_FragColor=vec4(a/wt,1.);}` };
const AddShader = { uniforms: { tDiffuse: { value: null }, tAdd: { value: null }, uAmt: { value: 1 }, uTint: { value: new THREE.Color(1, 1, 1) } }, vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse,tAdd;uniform float uAmt;uniform vec3 uTint;varying vec2 vUv;void main(){vec4 c=texture2D(tDiffuse,vUv);gl_FragColor=vec4(c.rgb+texture2D(tAdd,vUv).rgb*uTint*uAmt,c.a);}` };

const RadialShader = { uniforms: { tDiffuse: { value: null }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uDecay: { value: 0.95 }, uLen: { value: 0.85 } }, vertexShader: VS,
  fragmentShader: `uniform sampler2D tDiffuse;uniform vec2 uSun;uniform float uDecay,uLen;varying vec2 vUv;
void main(){vec2 d=(vUv-uSun)*uLen/48.;vec2 uv=vUv;float il=1.;vec3 a=vec3(0);for(int i=0;i<48;i++){uv-=d;a+=texture2D(tDiffuse,uv).rgb*il;il*=uDecay;}gl_FragColor=vec4(a/18.,1.);}` };

/** Sun rays: occlusion render (sun disc + black occluders) → radial blur toward the sun → additive. */
class RaysPass extends Pass {
  constructor(scene, camera) {
    super(); this.scene = scene; this.camera = camera; this.needsSwap = true;
    const mk = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.occ = mk(); this.blur = mk();
    this.black = new THREE.MeshBasicMaterial({ color: 0x000000 });
    this.sunScene = new THREE.Scene();
    this.sunMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthWrite: false, fog: false });
    this.sun = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 12), this.sunMat); this.sunScene.add(this.sun);
    this.rad = new THREE.ShaderMaterial({ ...RadialShader, uniforms: THREE.UniformsUtils.clone(RadialShader.uniforms) });
    this.add = new THREE.ShaderMaterial({ ...AddShader, uniforms: THREE.UniformsUtils.clone(AddShader.uniforms) });
    this.q = new FullScreenQuad(null);
    this.sunPos = new THREE.Vector3(); this.p = { intensity: 0.7, decay: 0.95, length: 0.85, size: 0.12, color: new THREE.Color(1, 0.95, 0.85) };
    this.hide = () => [];
  }
  setSize(w, h) { this.occ.setSize(Math.max(1, w / 3 | 0), Math.max(1, h / 3 | 0)); this.blur.setSize(Math.max(1, w / 3 | 0), Math.max(1, h / 3 | 0)); }
  render(r, writeBuffer, readBuffer) {
    const cam = this.camera, P = this.p;
    const dist = cam.position.distanceTo(this.sunPos);
    this.sun.position.copy(this.sunPos); this.sun.scale.setScalar(Math.max(1e-3, dist * P.size * 0.35));
    const ndc = this.sunPos.clone().project(cam);
    const behind = ndc.z > 1 || cam.getWorldDirection(new THREE.Vector3()).dot(this.sunPos.clone().sub(cam.position)) < 0;
    const edge = Math.max(Math.abs(ndc.x), Math.abs(ndc.y));
    const fade = behind ? 0 : Math.max(0, Math.min(1, (2.2 - edge) / 1.2));
    // occlusion pass
    const bg = this.scene.background, fog = this.scene.fog, ov = this.scene.overrideMaterial, cc = r.getClearColor(new THREE.Color()), ca = r.getClearAlpha();
    const hidden = this.hide();
    this.scene.background = null; this.scene.fog = null;
    r.setRenderTarget(this.occ); r.setClearColor(0x000000, 1); r.clear();
    if (fade > 0) {
      r.render(this.sunScene, cam);
      this.scene.overrideMaterial = this.black; r.render(this.scene, cam);
    }
    this.scene.overrideMaterial = ov; this.scene.background = bg; this.scene.fog = fog; hidden.forEach(o => o.visible = true);
    r.setClearColor(cc, ca);
    // radial blur
    this.rad.uniforms.tDiffuse.value = this.occ.texture; this.rad.uniforms.uSun.value.set(ndc.x * 0.5 + 0.5, ndc.y * 0.5 + 0.5);
    this.rad.uniforms.uDecay.value = P.decay; this.rad.uniforms.uLen.value = P.length;
    this.q.material = this.rad; r.setRenderTarget(this.blur); r.clear(); this.q.render(r);
    // composite
    this.add.uniforms.tDiffuse.value = readBuffer.texture; this.add.uniforms.tAdd.value = this.blur.texture;
    this.add.uniforms.uAmt.value = P.intensity * 2 * fade; this.add.uniforms.uTint.value.copy(P.color);
    this.q.material = this.add; r.setRenderTarget(this.renderToScreen ? null : writeBuffer); if (this.clear) r.clear(); this.q.render(r);
  }
}

/** Glint (directional streaks) or Glow (wide soft halo) computed at reduced resolution. */
class StreakGlowPass extends Pass {
  constructor(mode) {
    super(); this.mode = mode; this.needsSwap = true;
    const mk = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
    this.rtA = mk(); this.rtB = mk();
    this.bright = new THREE.ShaderMaterial(THREE.UniformsUtils.clone ? { ...BrightShader, uniforms: THREE.UniformsUtils.clone(BrightShader.uniforms) } : BrightShader);
    this.blur = new THREE.ShaderMaterial({ ...DirBlurShader, uniforms: THREE.UniformsUtils.clone(DirBlurShader.uniforms) });
    this.add = new THREE.ShaderMaterial({ ...AddShader, uniforms: THREE.UniformsUtils.clone(AddShader.uniforms) });
    this.q = new FullScreenQuad(null);
    this.p = { threshold: 0.8, strength: 0.6, length: 40, angle: 0, chroma: 0.5, radius: 1, color: new THREE.Color(1, 1, 1) };
    this.w = 1; this.h = 1;
  }
  setSize(w, h) { this.w = w; this.h = h; const d = this.mode === 'glint' ? 2 : 4; this.rtA.setSize(Math.max(1, w / d | 0), Math.max(1, h / d | 0)); this.rtB.setSize(Math.max(1, w / d | 0), Math.max(1, h / d | 0)); }
  pass(r, mat, from, to) { this.q.material = mat; if (mat.uniforms.tDiffuse) mat.uniforms.tDiffuse.value = from.texture; r.setRenderTarget(to); r.clear(); this.q.render(r); }
  render(r, writeBuffer, readBuffer) {
    const P = this.p, rw = this.rtA.width, rh = this.rtA.height;
    this.bright.uniforms.uTh.value = P.threshold;
    this.pass(r, this.bright, readBuffer, this.rtA);
    const B = this.blur.uniforms;
    if (this.mode === 'glint') {
      const a = P.angle * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), len = P.length / 2;
      B.uChroma.value = P.chroma;
      let src = this.rtA, dst = this.rtB;
      for (const step of [1, 3, 9]) { B.uDir.value.set(dx * len * step / 63 / rw * 7, dy * len * step / 63 / rh * 7); this.pass(r, this.blur, src, dst); [src, dst] = [dst, src]; }
      this.add.uniforms.tAdd.value = src.texture;
    } else {
      B.uChroma.value = 0;
      let src = this.rtA, dst = this.rtB;
      for (const s of [1, 2.5, 5]) for (const v of [[1, 0], [0, 1]]) { B.uDir.value.set(v[0] * s * P.radius * 1.5 / rw, v[1] * s * P.radius * 1.5 / rh); this.pass(r, this.blur, src, dst); [src, dst] = [dst, src]; }
      this.add.uniforms.tAdd.value = src.texture;
    }
    this.add.uniforms.uAmt.value = P.strength * (this.mode === 'glint' ? 2.2 : 1.6);
    this.add.uniforms.uTint.value.copy(P.color);
    this.add.uniforms.tDiffuse.value = readBuffer.texture;
    this.q.material = this.add;
    r.setRenderTarget(this.renderToScreen ? null : writeBuffer); if (this.clear) r.clear(); this.q.render(r);
  }
  dispose() { this.rtA.dispose(); this.rtB.dispose(); this.q.dispose(); }
}

export class FX {
  constructor(renderer, scene, camera) {
    this.r = renderer; this.scene = scene; this.camera = camera;
    this.c = new EffectComposer(renderer);
    this.render1 = new RenderPass(scene, camera);
    this.dof = new BokehPass(scene, camera, { focus: 4, aperture: 0.002, maxblur: 0.012 });
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.7, 0.45, 0.75);
    this.glint = new StreakGlowPass('glint');
    this.glow = new StreakGlowPass('glow');
    this.rays = new RaysPass(scene, camera);
    this.out = new OutputPass();
    const sp = s => new ShaderPass({ ...s, uniforms: THREE.UniformsUtils.clone(s.uniforms) });
    this.grade = sp(GradeShader); this.sharp = sp(SharpenShader); this.fxaa = sp(FXAAShader);
    this.pixel = sp(PixelShader); this.vig = sp(VigShader); this.grain = sp(GrainShader);
    for (const p of [this.render1, this.dof, this.rays, this.bloom, this.glint, this.glow, this.out, this.grade, this.sharp, this.fxaa, this.pixel, this.vig, this.grain]) this.c.addPass(p);
    this.luts = {}; this.user = {};
    this.cfg = null; this.any = false; this.bypass = false; this.focusDist = 4;
  }
  lutTex(key) {
    if (key.startsWith('user:')) return this.user[key] || null;
    if (!this.luts[key] && LOOKS[key]) this.luts[key] = makeLUT(LOOKS[key].f);
    return this.luts[key] || null;
  }
  addUserLUT(name, parsed) { const key = 'user:' + name; if (this.user[key]) this.user[key].dispose(); const t = texFromData(parsed.data, parsed.size); t.userData.size = parsed.size; this.user[key] = t; return key; }
  setSize(w, h, pr) { this.c.setPixelRatio(pr); this.c.setSize(w, h); this.W = w * pr; this.H = h * pr; for (const p of [this.sharp, this.pixel, this.vig, this.grain]) p.uniforms.uRes.value.set(this.W, this.H); this.fxaa.uniforms.resolution.value.set(1 / this.W, 1 / this.H); }
  apply(f) {
    this.cfg = f; const on = f.on;
    const tone = on && f.tone.on, l1 = on && f.lut1.on && f.lut1.strength > 0, l2 = on && f.lut2.on && f.lut2.strength > 0;
    this.dof.enabled = on && f.dof.on;
    this.bloom.enabled = on && f.bloom1.on;
    this.glint.enabled = on && f.bloom2.on;
    this.glow.enabled = on && f.bloom3.on;
    this.rays.enabled = on && f.rays.on;
    this.grade.enabled = tone || l1 || l2;
    this.sharp.enabled = on && f.sharpen.on;
    this.fxaa.enabled = on && f.fxaa.on;
    this.pixel.enabled = on && f.pixel.on;
    this.vig.enabled = on && f.vig.on;
    this.grain.enabled = on && f.grain.on;
    this.any = [this.dof, this.rays, this.bloom, this.glint, this.glow, this.grade, this.sharp, this.fxaa, this.pixel, this.vig, this.grain].some(p => p.enabled);
    // parameters
    const b = f.bloom1; this.bloom.threshold = b.threshold; this.bloom.strength = b.strength; this.bloom.radius = b.radius;
    Object.assign(this.glint.p, { threshold: f.bloom2.threshold, strength: f.bloom2.strength, length: f.bloom2.length, angle: f.bloom2.angle, chroma: f.bloom2.chroma });
    this.glint.p.color.setRGB(1, 1, 1);
    const g3 = f.bloom3; Object.assign(this.glow.p, { threshold: g3.threshold, strength: g3.strength, radius: g3.radius });
    this.glow.p.color.set(g3.color).lerp(new THREE.Color(1, 1, 1), 1 - g3.halation);
    const G = this.grade.uniforms;
    G.uTone.value = tone ? 1 : 0; const t = f.tone;
    G.uExpo.value = Math.pow(2, t.exposure); G.uContrast.value = t.contrast; G.uSat.value = t.saturation; G.uVib.value = t.vibrance; G.uGamma.value = t.gamma; G.uLift.value = t.lift;
    G.uWB.value.set(1 + 0.15 * t.temp - 0.05 * t.tint, 1 + 0.1 * t.tint, 1 - 0.15 * t.temp - 0.05 * t.tint);
    const s1 = l1 ? this.lutTex(f.lut1.look) : null, s2 = l2 ? this.lutTex(f.lut2.look) : null;
    const dummy = this.lutTex('noir');
    G.uL1.value = s1 || dummy; G.uS1.value = s1 ? f.lut1.strength : 0; G.uN1.value = (s1 && s1.userData.size) || 32;
    G.uL2.value = s2 || dummy; G.uS2.value = s2 ? f.lut2.strength : 0; G.uN2.value = (s2 && s2.userData.size) || 32;
    this.sharp.uniforms.uAmt.value = f.sharpen.strength; this.sharp.uniforms.uClamp.value = f.sharpen.clamp;
    this.pixel.uniforms.uSize.value = Math.max(1, f.pixel.size * (this.r.getPixelRatio() || 1) / 2);
    this.pixel.uniforms.uStyle.value = { plain: 0, '8bit': 1, dither: 2, gameboy: 3 }[f.pixel.style] || 0;
    const v = f.vig, V = this.vig.uniforms; V.uInt.value = v.intensity; V.uSmooth.value = v.smooth; V.uRound.value = v.round; V.uColor.value.set(v.color); V.uC.value.set(v.cx, v.cy);
    this.grain.uniforms.uAmt.value = f.grain.amount; this.grain.uniforms.uSize.value = f.grain.size * (this.r.getPixelRatio() || 1); this.grain.uniforms.uColor.value = f.grain.color ? 1 : 0;
    Object.assign(this.rays.p, { intensity: f.rays.intensity, decay: f.rays.decay, length: f.rays.length, size: f.rays.size }); this.rays.p.color.set(f.rays.color);
    const d = f.dof, U = this.dof.uniforms;
    U.aperture.value = 0.0002 + Math.pow(d.blur, 2) * 0.02; U.maxblur.value = d.maxblur;
  }
  active() { return this.any && !this.bypass; }
  setFocus(dist) { this.dof.uniforms.focus.value = dist; }
  render(dt) {
    this.grain.uniforms.uTime.value += dt || 0.016;
    const U = this.dof.uniforms; U.nearClip.value = this.camera.near; U.farClip.value = this.camera.far;
    this.c.render(dt);
  }
}
