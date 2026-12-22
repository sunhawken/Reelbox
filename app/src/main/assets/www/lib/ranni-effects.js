// Ranni uses a combined body atlas and separate transparent eye/accessory
// layers. Never replace the material or drop its custom atlas/alpha shaders.
import * as THREE from 'three';
import {isRanniBody} from './ranni-rig.js';
import {isBodyAtlas} from './ranni-material.js';
import {dropNormalTexture} from './water-optics.js';
const byMaterial=new WeakMap(),baseFinish=new WeakMap();
const clamp=(n,a=0,b=1)=>Math.max(a,Math.min(b,Number.isFinite(+n)?+n:a));
export function ranniSkinMaterial(mesh,mat){
  return !!(isRanniBody(mesh)&&mat?.isMeshStandardMaterial&&isBodyAtlas(mat.name||'')&&!mat.transparent&&!mat.alphaHash&&!mat.alphaMap&&!(mat.alphaTest>0));
}
export function ranniSurfaceFaces(mesh){
  const g=mesh.geometry,p=g?.attributes.position;if(!p)return null;
  const idx=g.index,count=(idx||p).count,materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  const groups=g.groups.length?g.groups:[{start:0,count,materialIndex:0}];
  const faces=[],area=[],a=new THREE.Vector3(),b=new THREE.Vector3(),c=new THREE.Vector3();
  let total=0;
  for(const group of groups){
    if(!ranniSkinMaterial(mesh,materials[group.materialIndex||0]))continue;
    for(let f=group.start;f+2<Math.min(group.start+group.count,count);f+=3){
      const i=idx?idx.getX(f):f,j=idx?idx.getX(f+1):f+1,k=idx?idx.getX(f+2):f+2;
      a.fromBufferAttribute(p,i);b.fromBufferAttribute(p,j).sub(a);c.fromBufferAttribute(p,k).sub(a);
      const t=b.cross(c).length()*.5;
      if(!Number.isFinite(t)||t<1e-12)continue;
      faces.push(i,j,k);area.push(total+=t);
    }
  }
  return total>0?{indices:Uint32Array.from(faces),cdf:Float64Array.from(area),area:total}:null;
}
export function areaFace(cdf,t){
  let lo=0,hi=cdf.length-1;
  while(lo<hi){const mid=(lo+hi)>>1;if(t<cdf[mid])hi=mid;else lo=mid+1}
  return lo;
}
const shaderHeader=`
uniform vec4 rbSkinWet,rbSkinLight,rbSkinOther,rbSkinFinish;
uniform vec3 rbSkinTint,rbSkinSpec,rbSkinRim,rbSkinTrans,rbSkinSheen,rbSkinLightDir;
uniform sampler2D rbDropNormalMap;
// Derivative tangent frame works on the protected atlas without replacing its UVs or material.
mat3 rbDropFrame(vec3 surf,vec3 n,vec2 uv){
 vec3 q0=dFdx(surf),q1=dFdy(surf);vec2 st0=dFdx(uv),st1=dFdy(uv);
 vec3 t=cross(q1,n)*st0.x+cross(n,q0)*st1.x;
 vec3 b=cross(q1,n)*st0.y+cross(n,q0)*st1.y;
 float scale=inversesqrt(max(1e-12,max(dot(t,t),dot(b,b))));
 return mat3(t*scale,b*scale,n);
}
`;
export const ranniSkinLight={value:new THREE.Vector3(0,0,1)};
export function patchRanniSkin(mat){
  let U=byMaterial.get(mat);if(U)return U;
  U={rbSkinWet:{value:new THREE.Vector4()},rbSkinLight:{value:new THREE.Vector4()},rbSkinOther:{value:new THREE.Vector4()},rbSkinFinish:{value:new THREE.Vector4()},
    rbDropNormalMap:{value:dropNormalTexture()},rbSkinTint:{value:new THREE.Color(1,1,1)},rbSkinSpec:{value:new THREE.Color(1,1,1)},rbSkinRim:{value:new THREE.Color(1,1,1)},
    rbSkinTrans:{value:new THREE.Color(1,1,1)},rbSkinSheen:{value:new THREE.Color(1,1,1)},rbSkinLightDir:ranniSkinLight};
  byMaterial.set(mat,U);
  const prev=mat.onBeforeCompile,key=mat.customProgramCacheKey.bind(mat);
  mat.onBeforeCompile=function(sh,r){
    prev.call(this,sh,r);Object.assign(sh.uniforms,U);
    sh.fragmentShader=shaderHeader+sh.fragmentShader.replace('#include <lights_physical_fragment>',`
      float rbDrop=0.0;
      if(rbSkinWet.x>0.0){
        float wet=rbSkinWet.y;
        roughnessFactor=clamp(roughnessFactor*(1.-.18*wet)*(1.-.2*rbSkinWet.w),.075,1.);
        diffuseColor.rgb*=mix(vec3(1.),rbSkinTint,rbSkinOther.x)*(1.-wet*.12);
        normal=normalize(mix(nonPerturbedNormal,normal,clamp(rbSkinOther.z,0.,2.)));
        #ifdef USE_MAP
          if(rbSkinWet.z>.01 && wet>.01){
            // Nano's exact repeating droplet normal field; no particle objects,
            // no colored pixels, and no alteration of the diffuse skin atlas.
            vec2 dropUv=vMapUv*rbSkinOther.y;
            vec3 sampleN=texture2D(rbDropNormalMap,dropUv).rgb;
            vec2 xy=(sampleN.xy-vec2(128./255.))*2.;
            float mask=clamp(length(xy)*1.25+(1.-sampleN.z)*.7,0.,1.);
            rbDrop=mask*rbSkinWet.z*wet;
            float bumpStrength=rbSkinWet.z*1.6*wet;
            vec3 wetNormal=normalize(vec3(xy*bumpStrength,max(.14,sampleN.z*2.-1.)));
            normal=normalize(rbDropFrame(-vViewPosition,normal,dropUv)*wetNormal);
            roughnessFactor=mix(roughnessFactor,.045,rbDrop*.85);
          }
        #endif
      }
      #include <lights_physical_fragment>
      if(rbSkinWet.x>0.0){
        material.specularColor=clamp(material.specularColor*mix(vec3(1.),rbSkinSpec,.65)*(.65+1.1*rbSkinLight.x+.65*rbSkinWet.y+rbDrop),vec3(0.),vec3(.35));
        vec3 viewDir=normalize(vViewPosition);
        float edge=pow(1.-clamp(dot(normal,viewDir),0.,1.),max(1.,rbSkinLight.w));
        float trans=pow(clamp(dot(viewDir,-rbSkinLightDir),0.,1.),3.);
        vec3 irid=.65+.35*cos(6.2831*(vec3(0.,.33,.67)+edge*.6));
        material.specularColor*=mix(vec3(1.),irid,rbSkinFinish.y)*rbSkinFinish.x;
        totalEmissiveRadiance+=rbSkinRim*edge*rbSkinLight.y*.3+diffuseColor.rgb*(rbSkinTrans*trans*rbSkinLight.z*.18+rbSkinOther.w*.35)+rbSkinSheen*edge*.025;
      }
    `);
  };
  mat.customProgramCacheKey=()=>key()+'|ranni-skin-v2-flat-drops';mat.needsUpdate=true;return U;
}
export function applyRanniSkin(model,cfg){
  const handled=new Set();
  model.traverse(m=>{
    if(!m.isMesh)return;
    for(const mat of [m.material].flat()){
      if(!mat||handled.has(mat)||!ranniSkinMaterial(m,mat))continue;
      handled.add(mat);let u=byMaterial.get(mat);
      if(!cfg.on&&!u)continue;
      u??=patchRanniSkin(mat);
      if(!baseFinish.has(mat))baseFinish.set(mat,{roughness:mat.roughness});
      const base=baseFinish.get(mat);
      mat.roughness=cfg.on?Math.max(.11,base.roughness*(1-.48*clamp(cfg.wet))*(1-.22*clamp(cfg.gloss))):base.roughness;
      u.rbSkinWet.value.set(cfg.on?1:0,clamp(cfg.wet),clamp(cfg.droplets),clamp(cfg.gloss));
      u.rbSkinLight.value.set(clamp(cfg.spec),clamp(cfg.rim),clamp(cfg.trans),clamp(cfg.rimPow,1,10));
      u.rbSkinOther.value.set(clamp(cfg.tintAmt),6/clamp(cfg.dropSize,.2,3),clamp(cfg.bump,0,2),clamp(cfg.emit));
      u.rbSkinFinish.value.set(clamp(cfg.refl,0,3),clamp(cfg.irid),0,0);
      u.rbSkinTint.value.set(cfg.tint||'#ffffff');u.rbSkinSpec.value.set(cfg.specColor||'#ffffff');
      u.rbSkinRim.value.set(cfg.rimColor||'#ffffff');u.rbSkinTrans.value.set(cfg.transColor||'#ffffff');u.rbSkinSheen.value.set(cfg.sheenColor||'#ffffff').multiplyScalar(clamp(cfg.sheen));
    }
  });
}
