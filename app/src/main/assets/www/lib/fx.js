// Reelbox post-processing stack (own implementation for three.js).
// Linear HDR stage: DOF → Bloom 1 → Glint (Bloom 2) → Glow/Halation (Bloom 3) → tone map + sRGB (OutputPass)
// Display stage:    Grade (Tone + LUT 1 + LUT 2) → Sharpen → FXAA → Pixel → Vignette → Grain
import * as THREE from 'three';
import {isRanniModel,isRanniBody,isRanniStocking} from './ranni-rig.js';
import {ranniSurfaceFaces,areaFace} from './ranni-effects.js';
import {pillowResponse,pillowContactOffset} from './pillow-contact.js';
import {RanniSoftMesh} from './ranni-soft-mesh.js';
import {createWaterDropMaterial,waterOpacityScale} from './water-optics.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

export const FX_DEFAULTS = {
  pillow:{on:true,depth:.85,radius:1,rim:.75,softness:.55,damping:.65},
  water:{on:false,rate:34,size:1,speed:1,opacity:.55,trail:1},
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

// Follow connected faces in the current skinned pose. Weld split UV corners
// by rest position. Only cross edges shared by two faces of the same mesh.
function* waterEdges(src){
  const {m,count}=src,g=m.geometry,pos=g.attributes.position,ids=new Uint32Array(pos.count);
  const keys=new Map(),edges=new Map(),stride=pos.count+1;
  for(let i=0;i<pos.count;i++){
    const p=src.basePositions,k=p?p[i*3]+','+p[i*3+1]+','+p[i*3+2]:pos.getX(i)+','+pos.getY(i)+','+pos.getZ(i);
    if(!keys.has(k))keys.set(k,i);
    ids[i]=keys.get(k);
    if(!(i%2048))yield;
  }
  keys.clear();
  const adj=src.adj=new Int32Array(count*3).fill(-1);
  for(let f=0;f<count*3;f+=3){
    for(let i=0;i<3;i++){
      const a=ids[src.index(f+(i+1)%3)],b=ids[src.index(f+(i+2)%3)];
      if(a===b)continue;
      const key=Math.min(a,b)*stride+Math.max(a,b),prev=edges.get(key);
      if(prev===undefined)edges.set(key,f+i);
      else if(prev>=0){adj[f+i]=prev;adj[prev]=f+i;edges.set(key,-prev-2)}
      else{const first=-prev-2;adj[adj[first]]=-1;adj[first]=-1}
    }
    if(!(f%3072))yield;
  }
  src.ready=true;
}
export class WaterDrips {
  constructor(scene){
    this.scene=scene;this.drops=[];this.sources=[];this.credit=0;this.trails=[];
    this.tmp=new THREE.Object3D();this.frame=new THREE.Matrix4();
    this.tri=new THREE.Triangle();this.normal=new THREE.Vector3();
    this.down=new THREE.Vector3();this.side=new THREE.Vector3();
    this.goal=new THREE.Vector3();this.target=new THREE.Vector3();this.up=new THREE.Vector3();
  }
  create(){
    const geometry=new THREE.SphereGeometry(1,10,8);
    const material=createWaterDropMaterial();
    const mesh=this.mesh=new THREE.InstancedMesh(geometry,material,640);
    mesh.name='Water Drips';mesh.frustumCulled=false;mesh.count=0;mesh.renderOrder=4;
    const light=this.scene.children.find(o=>o.isDirectionalLight),dir=new THREE.Vector3(),lightTarget=new THREE.Vector3();
    if(light)mesh.onBeforeRender=(renderer,scene,camera)=>{dir.setFromMatrixPosition(light.matrixWorld).sub(lightTarget.setFromMatrixPosition(light.target.matrixWorld));if(dir.lengthSq()>1e-8)material.uniforms.lightView.value.copy(dir).transformDirection(camera.matrixWorldInverse);};
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.raycast=()=>{};this.scene.add(mesh);
  }
  clear(){
    this.model=null;this.sources.length=this.trails.length=this.drops.length=this.credit=0;
    if(this.mesh){this.mesh.count=0;this.mesh.visible=false}
  }
  init(model){
    this.clear();this.model=model;this.total=0;this.ranni=isRanniModel(model);
    model.traverseVisible(m=>{
      if(!m.isMesh||m.isInstancedMesh||!m.geometry?.attributes.position||m.material?.visible===false)return;
      const idx=m.geometry.index;
      const surface=this.ranni?ranniSurfaceFaces(m):null;
      if(this.ranni&&!surface)return;
      const count=surface?surface.indices.length/3:Math.floor((idx||m.geometry.attributes.position).count/3);
      if(!count)return;
      const mass=surface?surface.area*m.matrixWorld.getMaxScaleOnAxis()**2:count;
      const src={m,count,index:surface?i=>surface.indices[i]:i=>idx?idx.getX(i):i,area:surface?.cdf,end:this.total+=mass};
      src.basePositions=this.soft?.cpu?.meshes.find(x=>x.m===m)?.base;src.builder=waterEdges(src);this.sources.push(src);
    });
    if(this.mesh&&this.materialRanni!==this.ranni){this.scene.remove(this.mesh);this.mesh.geometry.dispose();this.mesh.material.dispose();this.mesh=null}
    if(!this.mesh){this.create();this.materialRanni=this.ranni}
    if(this.ranni){for(let i=0;i<18;i++){this.spawn();if(this.drops.length)this.drops.at(-1).age=.18+Math.random()*.4}}
    this.credit=1;
  }
  spawn(){
    const x=Math.random()*this.total,src=this.sources.find(s=>s.end>x);
    if(!src)return;
    const u=Math.sqrt(Math.random()),v=Math.random();
    this.drops.push({src,f:3*(src.area?areaFace(src.area,Math.random()*src.area[src.area.length-1]):Math.floor(Math.random()*src.count)),w:new THREE.Vector3(1-u,u*(1-v),u*v),
      p:new THREE.Vector3(),age:0,hold:.12+Math.random()**2*1.9,life:2.5+Math.random()*3,
      size:.3+Math.random()**2*1.13,fall:0,free:false,phase:Math.random()*6.28,speed:0,path:0});
  }
  sample(d){
    const {src:s,f,w,p}=d,{m}=s,{a,b,c}=this.tri;
    m.getVertexPosition(s.index(f),a).applyMatrix4(m.matrixWorld);
    m.getVertexPosition(s.index(f+1),b).applyMatrix4(m.matrixWorld);
    m.getVertexPosition(s.index(f+2),c).applyMatrix4(m.matrixWorld);
    this.tri.getNormal(this.normal);
    if(this.ranni&&this.soft?.ok&&!this.soft.cpu?.has(m)){
      this.soft.deformSurfacePoint(m,s.index(f),a,this.normal);
      this.soft.deformSurfacePoint(m,s.index(f+1),b,this.normal);
      this.soft.deformSurfacePoint(m,s.index(f+2),c,this.normal);
      this.tri.getNormal(this.normal);
    }
    p.copy(a).multiplyScalar(w.x).addScaledVector(b,w.y).addScaledVector(c,w.z);
    return this.normal.lengthSq()>.5&&Number.isFinite(p.x+p.y+p.z);
  }
  tangent(d){
    const n=this.normal,y=this.down.set(0,-1,0).addScaledVector(n,n.y);
    const slope=y.length();
    if(slope<1e-5)y.set(1,0,0).projectOnPlane(n);
    y.normalize();this.side.crossVectors(n,y);
    y.addScaledVector(this.side,.12*Math.sin(d.phase+d.age*5)+.055*Math.sin(d.phase*2+d.age*14)).normalize();
    this.side.crossVectors(n,y);
    return slope;
  }
  slide(d,dt,height,r,trail){
    const {src,w,p}=d, slope=this.tangent(d);
    const flow=d.age>d.hold&&d.size>.51&&src.ready;
    const speed=flow?height*.082*slope*d.size*(.85+.36*Math.sin(d.phase+6*d.age)):0;
    d.speed+=(speed-d.speed)*(1-Math.exp(-dt*8));
    let left=dt*d.speed;
    for(let step=0;left>height*1e-6&&step<8;step++){
      this.goal.copy(p).addScaledVector(this.down,left);
      this.tri.getBarycoord(this.goal,this.target);
      let frac=1,edge=-1;
      for(let i=0;i<3;i++){
        const a=w.getComponent(i),b=this.target.getComponent(i);
        if(b<0&&a/(a-b)<frac){frac=a/(a-b);edge=i}
      }
      w.lerp(this.target,frac);p.lerp(this.goal,frac);
      d.path+=left*frac;left*=1-frac;
      if(edge<0)break;
      const next=src.adj[d.f+edge];
      if(next<0){d.boundary=true;break}
      d.boundary=false;const old=d.f,wx=w.x,wy=w.y,wz=w.z;d.f=next-next%3;
      this.goal.copy(p);
      if(!this.sample(d))return false;
      this.tri.getBarycoord(this.goal,w);w.clampScalar(0,1);
      w.setComponent(next%3,.00001);w.divideScalar(w.x+w.y+w.z);
      p.copy(this.goal);this.tangent(d);
      this.tri.getBarycoord(this.target.copy(p).addScaledVector(this.down,left),this.goal);
      if(this.goal.getComponent(next%3)<0){d.f=old;w.set(wx,wy,wz);this.sample(d);d.speed=0;break}
    }
    if(d.path>r*.65&&trail>0&&this.trails.length<(this.ranni?220:480)){
      this.trails.push({src,f:d.f,w:w.clone(),p:p.clone(),age:0,phase:d.phase,size:r*(.2+Math.random()*.22),life:trail*(.38+Math.random()*.5)});
      d.path=0;
    }
    if((d.boundary||this.normal.y<-.68)&&flow&&d.age>d.hold+.33){
      d.free=true;d.start=p.y;
    }
    return true;
  }
  draw(d,r,stretch){
    if(!(r>1e-7))return;
    const t=this.tmp;
    t.position.copy(d.p);
    if(d.free){t.quaternion.identity();t.scale.set(r,r*stretch,r)}
    else{
      this.tangent(d);
      this.frame.makeBasis(this.side,this.up.copy(this.down).negate(),this.normal);
      t.quaternion.setFromRotationMatrix(this.frame);
      t.position.addScaledVector(this.normal,r*.20);
      t.scale.set(r,r*stretch,r*.60);
    }
    t.updateMatrix();this.mesh.setMatrixAt(this.mesh.count++,t.matrix);
  }
  step(dt,model,height,cfg,soft=null){
    this.soft=soft;
    if(!model||!cfg?.on){if(this.model)this.clear();return}
    if(model!==this.model)this.init(model);
    const end=performance.now()+1.4;
    for(const src of this.sources){
      if(!src.ready)while(performance.now()<end&&!src.builder.next().done){}
      if(performance.now()>=end)break;
    }
    const mesh=this.mesh;mesh.count=0;
    mesh.material.uniforms.opacityScale.value=waterOpacityScale(cfg.opacity);
    dt=Math.min(.1,Math.max(0,dt))*cfg.speed;
    this.credit+=dt*cfg.rate;
    const add=Math.min(16,Math.floor(this.credit),(this.ranni?100:160)-this.drops.length);
    this.credit%=1;
    for(let i=0;i<add;i++)this.spawn();
    model.updateMatrixWorld(true);
    for(let i=this.trails.length-1;i>=0;i--){
      const t=this.trails[i];t.age+=dt;
      if(t.age>=t.life||!t.src.m.visible||!this.sample(t)){this.trails.splice(i,1);continue}
      this.draw(t,t.size*Math.sqrt(1-t.age/t.life),1.85);
    }
    for(let i=this.drops.length-1;i>=0;i--){
      const d=this.drops[i];d.age+=dt;
      if(d.age>d.life||!d.src.m.visible){this.drops.splice(i,1);continue}
      const r=height*(this.ranni?.0044:.0045)*cfg.size*d.size;
      if(!d.free){
        if(!this.sample(d)||!this.slide(d,dt,height,r,cfg.trail??1)){this.drops.splice(i,1);continue}
        for(let j=i+1;j<this.drops.length;j++){
          const b=this.drops[j];
          if(b.free||b.src!==d.src||b.age===0||d.p.distanceToSquared(b.p)>r*r*1.5)continue;
          d.size=Math.min(1.95,Math.cbrt(d.size**3+b.size**3));d.hold=0;
          this.drops.splice(j,1);break;
        }
      }else{
        d.fall+=dt;d.p.y=d.start-height*(.08*d.fall+2.45*d.fall*d.fall);
      }
      if(d.fall>.72||d.p.y<0){this.drops.splice(i,1);continue}
      this.draw(d,r*Math.min(1,d.age*9,(d.life-d.age)*3,(.72-d.fall)*12),d.free?1.2+d.fall*2:1+Math.min(1,d.speed*5/height));
    }
    mesh.visible=mesh.count>0;mesh.instanceMatrix.needsUpdate=true;
  }
}

// Deform the final skinned surface, leaving animation and collision geometry intact.
export class Pillow {
// Project the hand envelope against the animated flank, before secondary motion.
// Rigidly rotate all three arm segments together so wrist and elbow stay joined.
  buildContact(P){
    const H=P.H,inv=new THREE.Matrix4().copy(P.model.matrixWorld).invert();
    const body=[],hands=[[],[]],v=new THREE.Vector3();
    P.model.traverseVisible(m=>{
      if(!m.isSkinnedMesh||/hair|brow|lash|tongue|teeth|pierce/i.test(m.name))return;
      const {position,skinIndex}=m.geometry.attributes;
      if(!skinIndex)return;
      const group=m.skeleton.bones.map(b=>P.assign.get(b)?.name||'');
      const local=inv.clone().multiply(m.matrixWorld),seen=new Set();
      for(let i=0;i<position.count;i++){
        const name=group[skinIndex.getX(i)],hand=name==='hand_L'?0:name==='hand_R'?1:-1;
        if(hand<0&&!/^(pelvis|chest|spine|thigh_|shin_)/.test(name))continue;
        v.fromBufferAttribute(position,i).applyMatrix4(local);
        const unit=H*(hand<0?.012:.006);
        const key=((Math.round(v.x/unit)*4096+Math.round(v.y/unit))*4096+Math.round(v.z/unit))*3+hand;
        if(seen.has(key))continue;
        seen.add(key);
        (hand<0?body:hands[hand]).push({m,i,p:new THREE.Vector3()});
      }
    });
    this.contactRig={P,body,hands,angles:[0,0],hits:[null,null]};
  }
  avoidBody(P,t,cfg){
    this.liveContact=null;
    if(!cfg?.on||!P?.cur||!P.basis)return;
    P.model.updateMatrixWorld(true);
    if(this.contactRig?.P!==P)this.buildContact(P);
    const rig=this.contactRig,{body,hands,angles,hits}=rig,H=P.H;
    const dt=t-rig.time;rig.time=t;
    const inv=new THREE.Matrix4().copy(P.model.matrixWorld).invert();
    const {left,up,fwd}=P.basis;
    const sample=s=>{
      const p=s.m.getVertexPosition(s.i,s.p).applyMatrix4(s.m.matrixWorld).applyMatrix4(inv);
      s.x=p.dot(left);s.y=p.dot(up);s.z=p.dot(fwd);
    };
    const pad=H*.014,rr=pad*pad,lip=H*.0098;
    let ymin=Infinity,ymax=-Infinity;
    for(const hand of hands)for(const s of hand){sample(s);ymin=Math.min(ymin,s.y);ymax=Math.max(ymax,s.y)}
    if(!Number.isFinite(ymin+ymax))return;
    const grid=new Map(),step=pad*2;
    const hash=(y,z)=>Math.floor(y/step)*16384+Math.floor(z/step);
    for(const s of body){
      sample(s);
      if(s.y<ymin-H*.05||s.y>ymax+H*.08)continue;
      const index=hash(s.y,s.z);
      if(!grid.has(index))grid.set(index,[]);
      grid.get(index).push(s);
    }
    let moved=false;
    for(let k=0;k<2;k++){
      const sd=k?'R':'L',sign=k?-1:1,hand=hands[k];
      const shoulder=P.bones.find(b=>b.name===P.found['shoulder_'+sd]);
      hits[k]=null;
      if(!shoulder||!hand.length)continue;
      const pivot=new THREE.Vector3().setFromMatrixPosition(shoulder.matrixWorld).applyMatrix4(inv);
      const ax=sign*pivot.dot(left),ay=pivot.dot(up);
      let angle=0,peak=0,hit=null;
      const contactRadius=H*.041*cfg.radius*1.38;
      const depth=H*.017*cfg.depth;
      // Reject samples outside the depth and height envelope of this arm.
      const candidates=[];
      for(const h of hand){
        if(h.y>ay-H*.12||sign*h.x< -H*.012)continue;
        candidates.push(h);
      }
      for(let iter=0;iter<4;iter++){
        let correction=0;
        const sn=Math.sin(angle),cs=Math.cos(angle);
        for(const h of candidates){
          const x0=sign*h.x-ax,y0=h.y-ay;
          const x=ax+cs*x0-sn*y0,y=ay+sn*x0+cs*y0;
          if(y>ay-H*.12||x< -H*.012)continue;
          const base=hash(y-pad,h.z-pad);
          for(let bin=0;bin<4;bin++){
           const rows=grid.get(base+(bin&1)+(bin>>1)*16384);
           if(!rows)continue;
           for(const b of rows){
            const diff=sign*b.x-x;
            if(diff< -pad||diff>H*.16)continue;
            const dz=b.z-h.z,dy=b.y-y,r2=dz*dz+dy*dy;
            if(r2>rr)continue;
            const overlap=diff+Math.sqrt(rr-r2)-lip;
            if(iter===0){if(overlap>peak){peak=overlap;hit=b}continue}
            if(!hit)continue;
            const u=Math.max(0,1-hit.p.distanceToSquared(b.p)/(contactRadius*contactRadius));
            const sink=depth*Math.min(1,peak/(H*.04))*(u*u*u-.75*cfg.rim*u*(1-u));
            correction=Math.max(correction,(overlap-sink)/(ay-y));
           }
          }
        }
        if(iter===0&&hit)continue;
        if(correction<.0001)break;
        angle=Math.min(.42,angle+correction);
      }
      if(dt>0&&dt<.15)angle=Math.max(angle,angles[k]*Math.exp(-dt*21));
      angles[k]=angle;
      if(!Number.isFinite(angle))continue;
      const rot=new THREE.Quaternion().setFromAxisAngle(fwd,sign*angle);
      for(const part of ['upperArm_','forearm_','hand_']){
        const key=part+sd;
        const q=P.cur.R.get(key);
        if(q)P.cur.R.set(key,q.clone().premultiply(rot));
      }
      if(angle>.00001)moved=true;
      if(hit){
        const point=hit.p.clone().applyMatrix4(P.model.matrixWorld);
        const dir=left.clone().transformDirection(P.model.matrixWorld).multiplyScalar(-sign);
        hits[k]={point,dir,pressure:Math.min(1,peak/(H*.04))};
      }
    }
    if(moved)P.applyRot(P.cur.R,P.cur.offset);
    this.liveContact=rig;
  }
  constructor(){
    this.flank=[new THREE.Vector4(0,0,0,0),new THREE.Vector4(0,0,0,0)];this.probes=Array.from({length:5},()=>new THREE.Vector4(0,0,0,0));
    this.opts=new THREE.Vector3();this.dir=new THREE.Vector3();
    this.materials=new WeakSet();this.tmp=new THREE.Vector3();this.ranniContacts=new Map();this.contactCpu=null;this.pointerCpu=null;this.pointerState={value:0,velocity:0};this.pointerContact=null;
  }
  patch(mat){
    if(!mat||this.materials.has(mat))return;
    this.materials.add(mat);
    const old=mat.onBeforeCompile,key=mat.customProgramCacheKey(),self=this;
    mat.onBeforeCompile=function(sh,r){
      old.call(this,sh,r);
      sh.uniforms.rbFlank={value:self.flank};sh.uniforms.rbHands={value:self.probes};sh.uniforms.rbSoft={value:self.opts};sh.uniforms.rbPress={value:self.dir};
      sh.vertexShader=`
attribute float rbBody;
uniform vec4 rbHands[5],rbFlank[2];
uniform vec3 rbSoft,rbPress;
`+sh.vertexShader.replace('#include <project_vertex>',`
{
 if(rbSoft.x>0. && abs(determinant(mat3(modelMatrix)))>1e-12){
  vec3 worldP=(modelMatrix*vec4(transformed,1.)).xyz,offset=vec3(0.);
  for(int j=0;j<5;j++){
    float radius=rbHands[j].w;
    if(radius<=0. || (j<4 && rbBody<.01))continue;
    vec3 gap=worldP-rbHands[j].xyz;
    float d=length(gap)/radius;
    if(d>=1.)continue;
    if(j<4 && rbFlank[j/2].w>0.){
      vec4 flank=rbFlank[j/2];
      float t=1.-d*d;
      vec3 tangent=gap-flank.xyz*dot(gap,flank.xyz);
      offset+=rbBody*rbSoft.x*flank.w*(flank.xyz*(t*t*t-.75*rbSoft.y*t*(1.-t))+tangent/radius*rbSoft.y*t*(1.-t));
      continue;
    }
    vec3 axis=j==4?rbPress:gap/max(.00001,length(gap));
    float u=1.-d*d;
    float weight=j==4?1.:rbBody;
    float depth=rbSoft.x*weight*(j==4?rbSoft.z:.68);
    offset+=axis*(depth*u*u*u)+gap*(rbSoft.y*weight*u*(1.-u)*depth/radius);
  }
  float len=length(offset);
  if(len>1e-7 && len<.5)transformed+=inverse(mat3(modelMatrix))*offset*min(1.,rbSoft.x/len);
 }
}
#include <project_vertex>`);
    };
    mat.customProgramCacheKey=()=>key+'-pillow1';mat.needsUpdate=true;
  }
  setup(model,P){
    this.restoreRanniContact();this.contactCpu=null;this.pointerCpu=null;this.pointerContact=null;this.pointerState={value:0,velocity:0};this.ranniContacts.clear();this.model=model;this.hands=[];this.meshes=[];this.press=null;this.opts.set(0,0,0);
    for(const side of ['L','R']){
      const find=k=>P?.bones?.find(b=>b.name===P.found?.[k+'_'+side]);
      const wrist=find('wrist');let end=null,score=0;
      wrist?.traverse(b=>{
        if(!b.isBone||b===wrist)return;
        const weight=/middle|mid[._]|index/i.test(b.name)?2:1;
        const dist=new THREE.Vector3().setFromMatrixPosition(b.matrixWorld).distanceTo(this.tmp.setFromMatrixPosition(wrist.matrixWorld));
        if(dist*weight>score){score=dist*weight;end=b}
      });
      if(wrist&&end)this.hands.push({wrist,end});
    }
    model.traverse(m=>{
      if(!m.isMesh||!m.geometry?.attributes.position||m.isInstancedMesh)return;
      if(isRanniModel(model)&&!isRanniBody(m)&&!isRanniStocking(m))return;
      this.meshes.push(m);
      const g=m.geometry,a=g.attributes.skinIndex,mask=new Float32Array(g.attributes.position.count);
      if(a&&m.skeleton&&this.hands.length){
        const keep=m.skeleton.bones.map(b=>(isRanniModel(model)?/^(hand|forearm|upperArm)2?_/:/^(hand|forearm|upperArm)_/).test(P.assign?.get(b)?.name||'')?0:1);
        for(let i=0;i<mask.length;i++)mask[i]=keep[a.getX(i)]||0;
      }
      g.setAttribute('rbBody',new THREE.BufferAttribute(mask,1));
      for(const mat of [m.material].flat())this.patch(mat);
    });
  }
  restoreRanniContact(){this.pointerCpu?.restore();this.contactCpu?.restore()}
  clearPointer(){this.pointerCpu?.restore();this.pointerContact=null;this.pointerState={value:0,velocity:0};this.press=null}
  // The general contact overlay works on limb and outer-waist skin and
  // clothing. Use actual skinned geometry rather than a rendering-only dent.
  pointerMesh(P){
    const attrs=[],v=new THREE.Vector3(),toModel=new THREE.Matrix4();
    for(const m of P.meshes.filter(m=>isRanniBody(m)||isRanniStocking(m))){
      const {position:p,skinIndex:si,skinWeight:sw}=m.geometry.attributes;if(!si||!sw)continue;
      const G=new Float32Array(p.count*2),T=new Float32Array(G.length),R=new Float32Array(G.length);
      const names=m.skeleton.bones.map(b=>P.assign.get(b)?.name||'');
      toModel.multiplyMatrices(P.toModel,m.matrixWorld);
      for(let i=0;i<p.count;i++){
        let w=0,waist=0;for(let j=0;j<4;j++){const n=names[si.getComponent(i,j)],k=sw.getComponent(i,j);if(/^(upperArm|forearm|thigh|shin)2?_/.test(n))w+=k;if(n==='pelvis'||n==='spine')waist+=k}
        if(waist>.4&&P.J.hips){v.fromBufferAttribute(p,i).applyMatrix4(toModel).sub(P.J.hips);
          // Outer side of the waist only, away from the central body.
          if(Math.abs(v.dot(P.basis.left))>P.H*.058&&Math.abs(v.dot(P.basis.up))<P.H*.12)w+=waist}
        if(w>.55)G[i*2]=Math.min(1,w);
      }
      attrs.push({m,G,T,R});
    }
    return new RanniSoftMesh(attrs,{capScale:.018,updateNormals:true});
  }
  stepPointer(P,H,cfg,dt,vr){
    const press=vr?null:this.press;
    if(press){
      if(!this.pointerCpu)this.pointerCpu=this.pointerMesh(P);
      if(this.pointerCpu.has(press.mesh)){
        const a=this.pointerContact;
        if(!a||a.mesh!==press.mesh||a.point.distanceTo(press.point)>H*.12){this.pointerState={value:Math.min(this.pointerState.value||0,.35),velocity:0};this.pointerContact={mesh:press.mesh,point:press.point.clone(),normal:press.dir.clone().negate().normalize(),pressure:0};}
        else {const t=1-Math.exp(-Math.min(.1,dt)*20);a.point.lerp(press.point,t);a.normal.lerp(press.dir.clone().negate(),t).normalize()}
      }
    }
    const c=this.pointerContact;if(!c)return;
    const target=press&&press.mesh===c.mesh?1:0;
    c.pressure=pillowResponse(this.pointerState,target,dt,cfg.softness,cfg.damping);
    if(!c.pressure){this.pointerContact=null;return}
    const radius=H*.065*cfg.radius,depth=H*.022*cfg.depth,tmp=new THREE.Vector3();
    this.pointerCpu.capture();
    this.pointerCpu.apply({deformSurfacePoint(m,i,p,n){if(m===c.mesh)pillowContactOffset(p,n,c,radius,depth,cfg.rim,tmp);return p}});
  }
  applyRanniContact(P,H,cfg,dt,hits){
    const t=1-Math.exp(-Math.min(.1,dt||0)*12);
    for(const side of ['L','R']){
      const hit=hits?.find(h=>h.side===side),old=this.ranniContacts.get(side);
      if(hit){
        if(old){old.point.copy(hit.point);old.normal.lerp(hit.normal,t).normalize();old.kind=hit.kind;
          if(hit.kind==='hip'){old.spring??={value:old.pressure,velocity:0};old.pressure=pillowResponse(old.spring,hit.pressure,dt,cfg.softness,cfg.damping)}else old.pressure+=(hit.pressure-old.pressure)*t}
        else if(hit.pressure>.015)this.ranniContacts.set(side,{point:hit.point.clone(),normal:hit.normal.clone(),kind:hit.kind,pressure:hit.pressure*t});
      }else if(old){if(old.kind==='hip'){old.spring??={value:old.pressure,velocity:0};old.pressure=pillowResponse(old.spring,0,dt,cfg.softness,cfg.damping)}else old.pressure*=Math.exp(-Math.min(.1,dt||0)*18)}

      if(this.ranniContacts.get(side)?.pressure<.008)this.ranniContacts.delete(side);
    }
    if(!this.ranniContacts.size)return;
    if(!this.contactCpu){
      const attrs=[],centers=[P.J.chest,P.J.hip_L,P.J.hip_R].filter(Boolean),rp=new THREE.Vector3(),toModel=new THREE.Matrix4();
      for(const m of P.meshes.filter(m=>isRanniBody(m)||isRanniStocking(m))){
        toModel.multiplyMatrices(P.toModel,m.matrixWorld);
        const {position:p,skinIndex:si,skinWeight:sw}=m.geometry.attributes;if(!si||!sw)continue;
        const G=new Float32Array(p.count*2),T=new Float32Array(G.length),R=new Float32Array(G.length);
        const gate=m.skeleton.bones.map(b=>/^(pelvis|spine|chest|thigh_)/.test(P.assign.get(b)?.name||''));
        for(let i=0;i<p.count;i++){let w=0;for(let j=0;j<4;j++)if(gate[si.getComponent(i,j)])w+=sw.getComponent(i,j);if(w>.2){rp.fromBufferAttribute(p,i).applyMatrix4(toModel);if(centers.some(c=>c.distanceToSquared(rp)<(P.H*.18)**2))G[2*i]=w}}
        attrs.push({m,G,T,R});
      }
      this.contactCpu=new RanniSoftMesh(attrs);
    }
    this.contactCpu.capture();
    const radius=H*.035*cfg.radius,depth=H*.0065*cfg.depth,contacts=[...this.ranniContacts.values()],v=new THREE.Vector3();
    this.contactCpu.apply({deformSurfacePoint(m,i,p,n){
      for(const c of contacts){
        if(c.kind==='hip'){pillowContactOffset(p,n,c,radius*1.35,depth*1.6,cfg.rim,v);continue}
        v.copy(p).sub(c.point);const d=v.length()/radius;
        if(d>=1||n.dot(c.normal)<-.15)continue;
        const u=1-d*d;
        p.addScaledVector(c.normal,-depth*c.pressure*u*u*u); // bounded inward dent
      }
      return p;
    }});
  }
  step(model,H,cfg,dt,vr,poser,lowerContacts=null){
    this.restoreRanniContact();
    if(!model||!cfg?.on){this.clearPointer();if(!model)this.contactRig=this.liveContact=null;this.opts.x=0;this.press=null;if(!model)this.model=null;return}
    if(this.model!==model)this.setup(model,poser());
    if(isRanniModel(model)){const P=poser();if(P?.ok){this.applyRanniContact(P,H,cfg,dt,lowerContacts);this.stepPointer(P,H,cfg,dt,vr)}}
    const radius=H*.041*cfg.radius;
    this.opts.x=H*.017*cfg.depth;this.opts.y=cfg.rim;
    for(let i=0;i<4;i++)this.probes[i].w=0;
    for(const v of this.flank)v.w=0;
    if(this.liveContact?.P.model===model){
      this.liveContact.hits.forEach((h,i)=>{
        if(!h)return;
        this.flank[i].set(h.dir.x,h.dir.y,h.dir.z,h.pressure);
        this.probes[i*2].set(h.point.x,h.point.y,h.point.z,radius*1.38);
      });
    }else if(!vr&&this.hands.length){
      model.updateMatrixWorld(true);
      this.hands.forEach(({wrist,end},i)=>{
        const p=this.tmp.setFromMatrixPosition(wrist.matrixWorld);

        const e=new THREE.Vector3().setFromMatrixPosition(end.matrixWorld);
        if(e.distanceToSquared(p)>H*H*.05)return;
        p.lerp(e,.6);
        this.probes[i*2].set(p.x,p.y,p.z,radius);
        this.probes[i*2+1].set(e.x,e.y,e.z,radius*.75);
      });
    }
    const t=this.probes[4];
    if(this.press&&!vr&&!isRanniModel(model)){
      const {point,dir}=this.press;t.set(point.x,point.y,point.z,radius*1.6);this.dir.copy(dir);
    }
    this.opts.z=pillowResponse(this.shaderPressure??={value:0,velocity:0},this.press&&!vr&&!isRanniModel(model)?1:0,dt,cfg.softness,cfg.damping);
    if(this.opts.z<.001)t.w=0;
  }
}
