const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const c={window:{},document:{addEventListener(){}}};vm.createContext(c);
for(const file of ['data.js','situation-data.js','branching.js'])vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),c);
for(const task of c.window.WALLE_TASKS)test(task.id+': branch decisions follow saved paths and evidence',()=>{
 const details=c.window.WALLE_SITUATION_DETAILS[task.id],model=c.window.WalleBranching.model(task,details);
 assert.equal(model.length,{unzip:1,buckle:0,coin:3}[task.id]);
 for(const decision of model)for(const alternative of decision.alternatives){
  assert.ok(alternative.routes.length>0);
  assert.ok(fs.statSync(path.join(root,alternative.image)).size>0);
  assert.ok(alternative.episodes>0&&alternative.episodes<=9);
  const original=details.decisions.find(d=>d.id===decision.id).alternatives.find(a=>a.target_id===alternative.target_id);
  assert.equal(alternative.condition,original.condition);
  for(const route of alternative.routes){
   assert.ok(alternative.path_ids.includes(route.pathId));
   assert.equal(route.nodeIds.at(-1),alternative.target_id);
   if(decision.source_id)assert.equal(route.nodeIds[0],decision.source_id);
   for(let i=1;i<route.nodeIds.length;i++)assert.ok(task.graph.edges.some(e=>e.source===route.nodeIds[i-1]&&e.target===route.nodeIds[i]&&e.path.includes(route.pathId)));
   assert.equal(route.actionIds.at(-1),alternative.target_id);
  }
 }
 if(task.id==='unzip'){
  const route=model[0].alternatives[1].routes[0];
  const ids=route.actionIds.map(id=>task.phases.find(p=>p.sourceId===id).id);
  assert.deepEqual(Array.from(ids),[6,7],'preserve Home before zipper grasp');
 }
 assert.equal(c.window.WalleBranching.model(task,{...details,revision:'other'}).length,0);
});
