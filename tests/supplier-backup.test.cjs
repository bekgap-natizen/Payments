const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx={};vm.createContext(ctx);vm.runInContext(fs.readFileSync('src/ui/20-suppliers.js','utf8'),ctx);
test('supplier backup preserves independent organization settings, exclusions and priorities',()=>{
 const raw={format:'volmax-supplier-settings-v1',settings:{'orgA¦vendor':{tracked:true,delay:90},'orgB¦vendor':{tracked:false,delay:7}},priorities:{'orgA¦vendor':'critical'}};
 const parsed=ctx.parseSupplierBackup(raw);
 assert.deepEqual(JSON.parse(JSON.stringify(parsed)),{settings:raw.settings,priorities:raw.priorities});
});
test('reject invalid backup, unsafe keys, missing data and invalid priorities',()=>{
 const good={format:'volmax-supplier-settings-v1',settings:{a:{tracked:true,delay:30}},priorities:{}};
 for(const raw of [null,{}, {...good,settings:{}},{...good,settings:{a:{tracked:'true',delay:30}}},{...good,settings:{a:{tracked:true,delay:-1}}},{...good,priorities:{a:'wrong'}},JSON.parse('{"format":"volmax-supplier-settings-v1","settings":{"__proto__":{"tracked":true,"delay":1}},"priorities":{}}')])assert.throws(()=>ctx.parseSupplierBackup(raw));
});
