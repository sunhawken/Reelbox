// Dedicated scrollbar outside the settings controls. Touching it cannot
// dispatch events to a slider, toggle or preset underneath.
export function installScrollRail(panel){
 const rail=document.createElement('div'),thumb=document.createElement('div');rail.className='settings-scrollrail';thumb.className='settings-scrollthumb';rail.append(thumb);document.body.append(rail);rail.hidden=true;
 rail.tabIndex=0;rail.setAttribute('role','scrollbar');rail.setAttribute('aria-orientation','vertical');rail.setAttribute('aria-controls',panel.id);rail.setAttribute('aria-label','Scroll settings');rail.setAttribute('aria-valuemin','0');
 let travel=0,thumbH=0,max=0,drag=null,scheduled=false;
 function refresh(){
  scheduled=false;const r=panel.getBoundingClientRect();max=Math.max(0,panel.scrollHeight-panel.clientHeight);
  if(!r.width||!r.height||max<2||getComputedStyle(panel).visibility==='hidden'){rail.hidden=true;return}
  rail.hidden=false;const h=Math.max(1,r.height-8);rail.style.top=r.top+4+'px';rail.style.left=r.right-29+'px';rail.style.height=h+'px';
  thumbH=Math.min(h,Math.max(35,h*panel.clientHeight/panel.scrollHeight));travel=h-thumbH;thumb.style.height=thumbH+'px';thumb.style.transform='translateY('+(max?travel*panel.scrollTop/max:0)+'px)';
  rail.setAttribute('aria-valuemax',String(Math.round(max)));rail.setAttribute('aria-valuenow',String(Math.round(panel.scrollTop)));
 }
 function schedule(){if(!scheduled){scheduled=true;requestAnimationFrame(refresh)}}
 function move(e){if(drag===null||!travel)return;panel.scrollTop=Math.max(0,Math.min(max,(e.clientY-rail.getBoundingClientRect().top-drag)*max/travel));schedule();}
 rail.addEventListener('pointerdown',e=>{if(e.button!==0&&e.pointerType==='mouse')return;e.preventDefault();e.stopPropagation();const bounds=thumb.getBoundingClientRect();drag=e.target===thumb?e.clientY-bounds.top:thumbH/2;rail.setPointerCapture(e.pointerId);move(e)});
 rail.addEventListener('pointermove',e=>{if(drag!==null){e.preventDefault();move(e)}});for(const event of ['pointerup','pointercancel','lostpointercapture'])rail.addEventListener(event,()=>{drag=null});
 rail.addEventListener('keydown',e=>{const step={ArrowUp:-40,ArrowDown:40,PageUp:-panel.clientHeight,PageDown:panel.clientHeight,Home:-max,End:max}[e.key];if(step!==undefined){e.preventDefault();panel.scrollTop+=step;schedule()}});
 panel.addEventListener('scroll',schedule,{passive:true});window.addEventListener('resize',schedule,{passive:true});
 const observer=new ResizeObserver(schedule);observer.observe(panel);for(const child of panel.children)observer.observe(child);
 return schedule;
}
