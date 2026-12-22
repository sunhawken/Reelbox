// Independent runtime stages must not prevent unrelated effects from updating
// or the next frame from rendering. Reports each failure once per model.
export class PhysicsStages{
 constructor(report){this.report=report;this.failed=new Set()}
 reset(){this.failed.clear()}
 run(isolated,name,step){
  if(!isolated)return step();
  try{return step()}catch(error){
   if(!this.failed.has(name)){this.failed.add(name);this.report(name,error)}
   return undefined;
  }
 }
}
