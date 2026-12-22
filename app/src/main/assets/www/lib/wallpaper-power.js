// Recording profiles reduce decoded pixels per second without altering a model,
// scene, animation pack, physics configuration or an already installed video.
export const WALLPAPER_PROFILES=Object.freeze({
  eco:Object.freeze({short:720,long:1600,fps:24}),
  balanced:Object.freeze({short:1080,long:2400,fps:24}),
  full:Object.freeze({short:Infinity,long:Infinity,fps:30})
});
export function wallpaperProfile(value){return Object.hasOwn(WALLPAPER_PROFILES,value)?value:'eco'}
export function wallpaperRecordSpec(w,h,value){
 const profile=wallpaperProfile(value),p=WALLPAPER_PROFILES[profile];
 w=Number.isFinite(w)&&w>=2?w:720;h=Number.isFinite(h)&&h>=2?h:1600;
 const scale=Math.min(1,p.short/Math.min(w,h),p.long/Math.max(w,h));
 const even=n=>Math.max(2,Math.floor(n/2)*2);
 return {w:even(w*scale),h:even(h*scale),fps:p.fps,profile};
}
export const previewCanRun=(android,foreground,hidden,recording)=>!android||!!recording||(foreground&&!hidden);
