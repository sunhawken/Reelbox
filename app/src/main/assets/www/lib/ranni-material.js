// Ranni 2.0 material translation. Preserve the original atlas, UV mask and
// shader opacity semantics; approximate procedural lighting on mobile.
export const isBodyAtlas=name=>/^Ranni Combine Material(?:\.\d+)?$/.test(name);
export const isMixedAtlas=name=>/^Ranni Combine Material\.001$/.test(name);
const eyeLayer=name=>/^(?:Cornea|EyeMoisture|Tear)(?:[-_.\d]|$)/i.test(name);
export function ranniUVs(mesh,material){
  const named=material?.tex?.find(t=>t.role==='map'&&t.uvName)?.uvName;
  // Compatibility with saved compact imports, which previously omitted the
  // UV Map node storage. The supplied model explicitly uses Material Combine.
  const name=isBodyAtlas(material?.name||'')?'Material Combine':named;
  const primary=mesh.uvLayers?.get(name)||mesh.uv;
  const alternate=isMixedAtlas(material?.name||'')?mesh.uvLayers?.get('UVMap'):null;
  return {primary,alternate,blend:alternate?mesh.blendValues:null};
}
export function ranniTextureSlots(m){
  const slots=new Map();
  for(const t of m.tex){
    if(!t.img?.packed&&!t.img?.path)continue;
    const name=t.img.name||'',roles=t.roles?.length?t.roles:[t.role];
    let selected=roles.filter(role=>['map','normalMap','bumpMap','roughnessMap','metalnessMap','alphaMap','emissiveMap'].includes(role));
    if(/Ranni Combine AO/i.test(name))selected=['aoMap'];
    if(/RanniEyes/i.test(name))selected=['map',...(/^Irises/i.test(m.name)?['emissiveMap']:[])];
    // An opacity image routed through a DAZ group must never be a diffuse map.
    if(/TearOpacity/i.test(name))selected=['alphaMap'];
    if(/Baked$/i.test(name)&&!t.img.packed)continue;
    for(const role of selected){
      // Avoid treating masks that also feed procedural emission as color maps.
      if(role==='emissiveMap'&&(roles.includes('alphaMap')||isBodyAtlas(m.name)))continue;
      if(!slots.has(role))slots.set(role,t);
    }
  }
  if(eyeLayer(m.name))for(const role of [...slots.keys()])if(role!=='alphaMap')slots.delete(role);
  return slots;
}
export function ranniMaterialStyle(m){
  const name=m.name||'',p=m.principled||{},shell=eyeLayer(name);
  const ghost=/ghost/i.test(name),mark=/headpattern/i.test(name),strand=/hair|lash|brow|mant\.part3|hat\.edge/i.test(name);
  const mixed=isMixedAtlas(name),atlas=isBodyAtlas(name);
  const slots=ranniTextureSlots(m);
  const alpha=slots.get('alphaMap');
  const opacity=shell?(/Tear/i.test(name)?.08:.045):/Eyelashes (?:UP|Down)/i.test(name)?.7:1;
  // Eevee's DITHERED mode maps to an alpha-hashed, depth-writing surface for
  // stacked hair/fur/lashes; true ghost and eye overlays use smooth blending.
  const mode=shell||ghost||mark?'blend':alpha||opacity<1?'hash':'opaque';
  const rough=atlas?.75:strand?.78:shell?.07:Math.max(.24,Math.min(1,p.Roughness??m.rough??.6));
  return {slots,atlas,mixed,shell,mode,opacity,rough,metal:shell?0:Math.max(0,Math.min(1,p.Metallic??m.metal??0)),
    doubleSide:!!alpha||strand||ghost||mark,tint:/^Eyelashes Down/i.test(name)?[.0231,.01267,.00603]:/^Pupils/i.test(name)?[.38892,.39929,.62534]:/^Irises/i.test(name)?[.231,.50543,.59245]:null,
    emission:ghost?.75:/25_hair/i.test(name)?.35:/^Irises/i.test(name)?.45:mark?.18:/hat\.accessory/i.test(name)?.3:0,
    alphaChannel:alpha?.alphaSource==='Alpha'?'a':'luma'};
}
export function configureRanniShader(mat,style){
  const {atlas,mixed,alphaChannel}=style;
  mat.customProgramCacheKey=()=>`ranni-material-v4:${Number(atlas)}:${Number(mixed)}:${alphaChannel}`;
  mat.onBeforeCompile=shader=>{
    let f=shader.fragmentShader;
    if(mixed){
      const varying='varying vec2 vRanniAltUV; varying float vRanniBlend;\n';
      shader.vertexShader='attribute vec2 ranniAltUV; attribute float ranniBlend;\n'+varying+
        shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nvRanniAltUV=ranniAltUV; vRanniBlend=clamp(ranniBlend,0.,1.);');
      f=varying+f;
    }
    // The source connects the texture Color output, NOT its embedded alpha,
    // to Base Color. Alpha is exclusively controlled by its opacity input.
    f=f.replace('#include <map_fragment>',`#ifdef USE_MAP
      vec3 ranniColor=texture2D(map,vMapUv).rgb;
      ${mixed?'ranniColor=mix(ranniColor,texture2D(map,vRanniAltUV).rgb,vRanniBlend);':''}
      diffuseColor.rgb*=ranniColor;
      #endif
      ${atlas?`#ifdef USE_AOMAP
      float ra=texture2D(aoMap,vAoMapUv).r;
      ${mixed?'ra=mix(ra,texture2D(aoMap,vRanniAltUV).r,vRanniBlend);':''}
      diffuseColor.rgb*=ra;
      #endif`:''}`);
    f=f.replace('#include <alphamap_fragment>',`#ifdef USE_ALPHAMAP
      vec4 ranniMask=texture2D(alphaMap,vAlphaMapUv);
      diffuseColor.a*=${alphaChannel==='a'?'ranniMask.a':'dot(ranniMask.rgb,vec3(0.2126,0.7152,0.0722))'};
      #endif`);
    if(atlas){
      // AO already multiplies the source base color; do not apply it twice.
      f=f.replace('#include <aomap_fragment>','');
      f=f.replace('#include <roughnessmap_fragment>',`float roughnessFactor=roughness;
      #ifdef USE_ROUGHNESSMAP
      float rr=texture2D(roughnessMap,vRoughnessMapUv).g;
      ${mixed?'rr=mix(rr,texture2D(roughnessMap,vRanniAltUV).g,vRanniBlend);':''}
      roughnessFactor*=rr;
      #endif`);
    }
    if(mixed){
      f=f.replace('#include <normal_fragment_maps>',`#ifdef USE_NORMALMAP_TANGENTSPACE
      vec3 na=texture2D(normalMap,vNormalMapUv).xyz*2.-1.;
      vec3 nb=texture2D(normalMap,vRanniAltUV).xyz*2.-1.;
      na.xy*=normalScale; nb.xy*=normalScale;
      mat3 altTbn=getTangentFrame(-vViewPosition,normal,vRanniAltUV);
      normal=normalize(mix(normalize(tbn*na),normalize(altTbn*nb),vRanniBlend));
      #else
      #include <normal_fragment_maps>
      #endif`);
    }
    shader.fragmentShader=f;
  };
}
