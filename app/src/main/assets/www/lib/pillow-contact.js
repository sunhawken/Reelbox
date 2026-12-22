// Generic elastic contact patch: broad compression, displaced rim, and
// damped recovery. Radius and depth use world-space units.
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
export function pillowResponse(state,target,dt,softness=.55,damping=.65){
 const s=clamp(Number.isFinite(softness)?softness:.55,0,1),d=clamp(Number.isFinite(damping)?damping:.65,0,1);
 target=clamp(target,0,1);let x=state.value||0,v=state.velocity||0;
 const t=clamp(dt||0,0,.1),n=Math.max(1,Math.ceil(t*120)),h=t/n,w=24-13*s,c=2*w*(.40+.75*d);
 for(let j=0;j<n;j++){v+=(w*w*(target-x)-c*v)*h;x+=v*h;if(x<0){x=0;v=0}if(x>1.10){x=1.10;v=0}}
 if(target===0&&x<.0005&&Math.abs(v)<.005){x=0;v=0}
 state.value=x;state.velocity=v;return x;
}
// Smooth compact profile with no hard edge. A negative core compresses
// along the outward normal; an annular positive rim approximates the
// outward redistribution of material without solving a full FEM system.
export function pillowProfile(distance,rim=.75){
 const r=clamp(distance,0,1),u=1-r*r;
 return {normal:-u*u*u+clamp(rim,0,1.5)*2.2*r*r*u*u,
         tangent:clamp(rim,0,1.5)*.75*r*u*u};
}
export function pillowContactOffset(p,n,contact,radius,depth,rim,tmp){
 if(!(radius>0&&depth>0&&contact.pressure>0))return p;
 tmp.copy(p).sub(contact.point);const axial=tmp.dot(contact.normal);
 // Do not dent the opposite side of a thin surface.
 if(Math.abs(axial)>radius*.48||n.dot(contact.normal)<.15)return p;
 tmp.addScaledVector(contact.normal,-axial);
 const r=tmp.length()/radius;if(r>=1)return p;
 const f=pillowProfile(r,rim),a=depth*contact.pressure*(1-Math.abs(axial)/(radius*.48));
 p.addScaledVector(contact.normal,a*f.normal);
 if(r>1e-6)p.addScaledVector(tmp,a*f.tangent/(r*radius));
 return p;
}
