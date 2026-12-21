import {streamRanni} from './ranni-stream.js';
// PNG IHDR and JPEG SOF dimensions, avoiding a separate full-resolution
// bitmap decode. The browser's native image decoder handles resizing.
function size(a){
  if(a.length>24&&a[0]===137&&a[1]===80&&a[2]===78&&a[3]===71){
    const v=new DataView(a.buffer,a.byteOffset,a.byteLength);return [v.getUint32(16),v.getUint32(20)];
  }
  if(a[0]===255&&a[1]===216){let p=2;while(p+9<a.length){if(a[p++]!==255)break;let t=a[p++];while(t===255)t=a[p++];if(t===218||t===217)break;const n=(a[p]<<8)|a[p+1];if(n<2||p+n>a.length)break;if([192,193,194,195,197,198,199,201,202,203,205,206,207].includes(t))return [(a[p+5]<<8)|a[p+6],(a[p+3]<<8)|a[p+4]];p+=n}}
  return null;
}
async function resizeImage(a,name=''){
  const dims=size(a);if(!dims)return null;
  const [w,h]=dims;if(!w||!h||w*h>100000000)return null;
  const maxSide=/Ranni Combine (?:Basecolor|Normal)/i.test(name)?2048:1024;
  if(Math.max(w,h)<=maxSide&&a.length<2*1048576)return a;
  const k=Math.min(1,maxSide/Math.max(w,h)),width=Math.max(1,Math.round(w*k)),height=Math.max(1,Math.round(h*k));
  const blob=new Blob([a]);
  const settings={imageOrientation:'none',premultiplyAlpha:'none',colorSpaceConversion:'none'};
  let bitmap;
  try{bitmap=await createImageBitmap(blob,{...settings,resizeWidth:width,resizeHeight:height,resizeQuality:'high'})}
  catch{bitmap=await createImageBitmap(blob,settings)}
  try{
    const canvas=new OffscreenCanvas(width,height),ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';ctx.globalCompositeOperation='copy';ctx.drawImage(bitmap,0,0,width,height);
    const b=await canvas.convertToBlob({type:'image/png'});
    return new Uint8Array(await b.arrayBuffer());
  }finally{bitmap.close()}
}
self.onmessage=async e=>{
  try{
    const source=e.data?.file;
    const response=source?null:await fetch(e.data.url);
    if(response&&!response.ok)throw Error('Could not open the selected Blender file');
    const stream=source?source.stream():response.body;
    if(!stream)throw Error('Streaming file access is not supported on this Android WebView');
    let last=0;const r=await streamRanni(stream,{resizeImage,progress:(raw,kept)=>{
      if(Date.now()-last>500){last=Date.now();self.postMessage({progress:{raw,kept}})}
    }});
    self.postMessage({data:r.bytes.buffer,stats:r.stats},[r.bytes.buffer]);
  }catch(e){self.postMessage({error:e.message||'Direct Blender import failed'})}
};
