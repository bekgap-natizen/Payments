const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function setup({fail=false,hosted=false,registers=[]}={}){
 const day='2026-12-04',other='2026-12-03',key=day+'¦vendor',otherKey=other+'¦vendor';
 const state={plans:{[key]:{status:'draft',items:{a:42}},[otherKey]:{status:'draft',items:{b:10}}},settings:{vendor:{tracked:true,delay:45}},budgetInput:{[key]:'42'},openVendors:new Set(['vendor'])};
 const storage={'org-budgets':{[key]:42,[otherKey]:10},plans:state.plans};
 const ctx={state,readLocal:(k,d)=>storage[k]??d,saveLocal:(k,v)=>(storage[k]=v,true),dbPut:async v=>{if(fail)throw Error('disk');storage.snapshot=v;},approvalHosted:()=>hosted,fetch:async()=>({ok:true,json:async()=>({registers})}),URLSearchParams};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('src/ui/80-import-export.js','utf8'),ctx);
 return {ctx,state,storage,day,key,otherKey};
}
test('replace clears only selected day drafts and budget; preserves supplier terms',async()=>{
 const {ctx,state,storage,day,key,otherKey}=setup();
 await ctx.replaceSnapshot({date:day,fingerprint:'new'});
 assert.equal(state.plans[key],undefined);assert.equal(state.plans[otherKey].items.b,10);
 assert.equal(storage['org-budgets'][key],undefined);assert.equal(storage['org-budgets'][otherKey],10);
 assert.equal(state.settings.vendor.delay,45);assert.equal(storage.snapshot.fingerprint,'new');
});
test('failed write restores prior drafts and budget',async()=>{
 const {ctx,state,storage,day,key}=setup({fail:true});
 await assert.rejects(ctx.replaceSnapshot({date:day}),/disk/);
 assert.equal(state.plans[key].items.a,42);assert.equal(storage.plans[key].items.a,42);assert.equal(storage['org-budgets'][key],42);
});
test('only returned server revisions allow replacement; local paid plans block',async()=>{
 for(const status of ['pending','approved','sent','sending','uncertain']){
  const {ctx,day}=setup({hosted:true,registers:[{status}]});
  await assert.rejects(ctx.assertSnapshotReplaceAllowed(day),/действующий реестр/);
 }
 const {ctx,day,state,key}=setup({hosted:true,registers:[{status:'returned'}]});
 await ctx.assertSnapshotReplaceAllowed(day);state.plans[key].status='paid';
 await assert.rejects(ctx.assertSnapshotReplaceAllowed(day),/оплаченные/);
});

test('reimport same file still resets draft after confirmation; cancel and invalid file preserve old snapshot',async()=>{
 for(const scenario of ['accept','cancel','invalid']){
  const {ctx,state,storage,day,key}=setup();
  const old={date:day,fingerprint:'same',name:'old'};
  storage.snapshot=old;
  Object.assign(ctx,{
   C:{validDate:()=>true,parseXlsx:async()=>scenario==='invalid'?{organizations:[],errors:['bad report']}:{organizations:[{}],errors:[],audit:{orgs:1,suppliers:1,docs:1}}},
   $:()=>null,dbAll:async()=>[old],appDialog:async()=>scenario!=='cancel',fmtDate:x=>x,refreshSnapshots:async()=>{},navigate:()=>{},toast:()=>{}
  });
  vm.runInContext("fingerprint=async()=> 'same'",ctx);
  await ctx.importReport({name:'same.xlsx'},day);
  if(scenario==='accept'){assert.notEqual(storage.snapshot,old);assert.equal(state.plans[key],undefined);}
  else{assert.equal(storage.snapshot,old);assert.equal(state.plans[key].items.a,42);}
 }
});
