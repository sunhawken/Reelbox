// Android preview resolution governor. Does not disable effects or physics.
export class PreviewPerformance {
 constructor(){this.ratio=1.25;this.reset();}
 reset(){this.elapsed=0;this.frames=0;this.fast=0;this.fps=0;}
 ceiling(dpr){return Math.max(.65,Math.min(2,Number(dpr)||1))}
 value(mode,dpr){
  const max=this.ceiling(dpr);
  return mode==='quality'?max:mode==='performance'?Math.min(max,.85):Math.min(max,this.ratio);
 }
 sample(seconds,mode,dpr){
  if(!Number.isFinite(seconds)||seconds<=0||seconds>.25){this.reset();return false}
  this.elapsed+=seconds;this.frames++;
  if(this.elapsed<1.25)return false;
  this.fps=this.frames/this.elapsed;this.elapsed=0;this.frames=0;
  if(mode!=='auto')return false;
  const before=this.value(mode,dpr),max=this.ceiling(dpr);
  if(this.fps<47){this.ratio=Math.max(.65,before-.15);this.fast=0}
  else if(this.fps>57){if(++this.fast>=3){this.ratio=Math.min(max,before+.10);this.fast=0}}
  else this.fast=0;
  return Math.abs(this.value(mode,dpr)-before)>.001;
 }
}
