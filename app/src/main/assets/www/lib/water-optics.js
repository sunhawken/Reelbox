// Shared water optics for the mobile viewer. Flat UV normal detail for Skin;
// a single instanced, neutral transparent material for independent Water Drips.
import * as THREE from 'three';
let normalTexture=null;
// Same repeating droplet field used by Nano, generated once without DOM/canvas.
// Row reversal retains CanvasTexture's original UV orientation.
export function dropNormalTexture(){
 if(normalTexture)return normalTexture;
 const N=512,d=new Uint8ClampedArray(N*N*4);
 for(let i=0;i<d.length;i+=4){d[i]=128;d[i+1]=128;d[i+2]=255;d[i+3]=255;}
 let seed=7;const rnd=()=>(seed=seed*16807%2147483647)/2147483647;
 for(let k=0;k<420;k++){
  const cx=rnd()*N,cy=rnd()*N,r=2+Math.pow(rnd(),2.2)*13,st=rnd()<.25?1.8+rnd()*2:1;
  for(let yy=-r*st;yy<=r;yy++)for(let xx=-r;xx<=r;xx++){
   const u=xx/r,v=yy<0?yy/(r*st):yy/r,q=u*u+v*v;if(q>=1)continue;
   const nz=Math.sqrt(1-q),px=((Math.round(cx+xx)%N)+N)%N,py=N-1-(((Math.round(cy+yy)%N)+N)%N),o=(py*N+px)*4;
   d[o]=128+u*127*.9;d[o+1]=128-v*127*.9;d[o+2]=128+nz*127;
  }
 }
 normalTexture=new THREE.DataTexture(new Uint8Array(d.buffer),N,N,THREE.RGBAFormat);
 normalTexture.wrapS=normalTexture.wrapT=THREE.RepeatWrapping;normalTexture.colorSpace=THREE.NoColorSpace;
 normalTexture.generateMipmaps=true;normalTexture.minFilter=THREE.LinearMipmapLinearFilter;normalTexture.magFilter=THREE.LinearFilter;normalTexture.needsUpdate=true;
 return normalTexture;
}
export const waterF0=((1.333-1)/(1.333+1))**2;
export function waterOpacityScale(value){return Math.max(0,Math.min(1,Number.isFinite(value)?value:.55))/.55;}
export function createWaterDropMaterial(){
 return new THREE.ShaderMaterial({
  transparent:true,depthWrite:false,depthTest:true,side:THREE.FrontSide,
  uniforms:{opacityScale:{value:1},waterF0:{value:waterF0},lightView:{value:new THREE.Vector3(-.35,.76,.54).normalize()}},
  vertexShader:`
   varying vec3 N,V;
   void main(){
    mat4 mv=modelViewMatrix*instanceMatrix;vec4 p=mv*vec4(position,1.);
    mat3 m=mat3(mv);
    N=m*(normal/max(vec3(1e-12),vec3(dot(m[0],m[0]),dot(m[1],m[1]),dot(m[2],m[2]))));
    V=-p.xyz;gl_Position=projectionMatrix*p;
   }`,
  fragmentShader:`
   uniform float opacityScale,waterF0;uniform vec3 lightView;
   varying vec3 N,V;
   void main(){
    vec3 n=normalize(N),v=normalize(V),reflected=reflect(-v,n);
    float nv=clamp(dot(n,v),0.,1.);
    float fresnel=waterF0+(1.-waterF0)*pow(1.-nv,5.);
    float spec=pow(max(dot(reflected,normalize(lightView)),0.),88.);
    float fill=pow(max(dot(reflected,normalize(vec3(.53,.41,.74))),0.),30.);
    float edge=pow(1.-nv,2.2),bright=smoothstep(-.14,.6,reflected.y);
    // Clear center lets underlying textured skin show. Neutral contrast at the
    // meniscus and narrow white light reflections, not an opaque colored shell.
    vec3 col=mix(vec3(.025),vec3(.96),bright);
    col=mix(col,vec3(1.),clamp(spec+fill*.55,0.,1.));
    float alpha=.006+fresnel*.24+edge*.12+spec*.72+fill*.20;
    gl_FragColor=vec4(col,min(.88,alpha*opacityScale));
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
   }`
 });
}
