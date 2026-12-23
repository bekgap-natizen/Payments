const test = require('node:test');
const assert = require('node:assert/strict');
require('./dist/core.js');
require('./dist/export.js');
require('./dist/model.js');
global.document={documentElement:{dataset:{storage:'demo'}}};
const memory=new Map();
global.localStorage={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
require('./dist/data.js');
const F=Finance, C=PaymentCore, D=DataStore;
const sample=()=>D.fixture('2026-12-23').runs[0];
test('Демо реестр, перенос и просрочка считаются отдельно',()=>{
 const r=sample(),s=F.summary(r);
 assert.deepEqual([s.initial,s.value,s.late,s.moved,s.exceptions,s.docs],[524000000,485000000,68000000,39000000,1,7]);
 assert.deepEqual(F.schedule(r).slice(0,3).map(x=>x.value),[485000000,240000000,431000000]);
});
test('Частичный перенос сохраняет недельный итог до копейки',()=>{
 const r=sample(),d=r.vendors[0].docs[0],before=F.schedule(r);
 d.pay-=19999975;d.to='2026-12-25';d.manual=true;F.validate(r);
 const after=F.schedule(r);
 assert.equal(after[0].value,465000025);assert.equal(after[1].value,259999975);
 assert.equal(F.nsum(before,x=>x.value),F.nsum(after,x=>x.value));
 d.to='2026-12-24';assert.throws(()=>F.validate(r));
 d.to=r.day;assert.throws(()=>F.validate(r));
});
test('Дни расчёта переходят на следующий календарный год',()=>{
 assert.equal(F.slot('2026-12-31'),'2027-01-01');
 assert.equal(F.slot('2027-01-02'),'2027-01-04');
});
test('Сальдо уже включает аванс, отсрочки раздельны по юрлицу',()=>{
 const org=name=>({name,reportedBalanceCents:-800,suppliers:[{name:'Партнёр',reportedBalanceCents:-800,documents:[
 {kind:'receipt',row:15,incomingNumber:'A',amountCents:-1000,incomingDate:'2026-12-10'},
 {kind:'payment',row:16,amountCents:200}]}]});
 const raw={organizations:[org('А'),org('Б')],audit:{docs:4}},terms={'А¦ПАРТНЁР':{delay:12,tracked:true,priority:'normal'},'Б¦ПАРТНЁР':{delay:30,tracked:true,priority:'normal'}};
 const s=F.summary(F.report(raw,'2026-12-23',terms));assert.deepEqual([s.debt,s.value],[1600,800]);
 raw.organizations.push(org('Б'));assert.throws(()=>F.report(raw,'2026-12-23',terms),/Повтор/);
 assert.deepEqual(F.parseTerms(F.backup(terms)),terms);
});
test('Нельзя превысить остаток или выбрать проблемный документ',()=>{
 const r=sample(),d=r.vendors[0].docs[0];d.pay++;
 assert.throws(()=>F.validate(r));d.pay--;r.vendors[5].docs[0].pay=1;
 assert.throws(()=>F.validate(r));
});
test('Приоритет, лимиты по организации и ручной выбор сохраняются',()=>{
 const r=sample();r.vendors[1].priority='critical';
 const org=r.vendors[0].org;r.vendors[0].docs[0].manual=true;
 F.allocate(r,org,270000000);
 assert.equal(F.amount(r.vendors[0]),185000000);assert.equal(F.amount(r.vendors[1]),17000000);
 assert.equal(F.amount(r.vendors[2]),68000000);assert.equal(F.amount(r.vendors[3]),82000000);
});
test('Одинаковые номера и даты накладных требуют сверки',()=>{
 const item={kind:'receipt',row:11,incomingDate:'2026-12-20',incomingNumber:'12',amountCents:-10};
 const raw={organizations:[{name:'А',reportedBalanceCents:-20,suppliers:[{name:'Б',reportedBalanceCents:-20,documents:[item,{...item,row:12}]}]}],audit:{docs:2}};
 const r=F.report(raw,'2026-12-23',{'А¦Б':{tracked:true,delay:0,priority:'normal'}});
 assert.equal(F.total(r),0);assert.match(r.vendors[0].block,/Повтор/);
});
test('Решения, защита от устаревшей версии и архив отправленных сумм',async()=>{
 D.reset();const state=await D.load();
 const write=(s,a,n='')=>D.save({run:s.run,action:a,version:s.version,note:n,terms:{}},true);
 await assert.rejects(write(state,'return','   '));assert.throws(()=>F.excel(state.run));
 const fresh=await write(state,'return','проверка');
 await assert.rejects(write(state,'approve'));
 fresh.run.vendors[0].docs[0].pay-=17;
 const changed=await write(fresh,'edit'),submitted=await write(changed,'submit'),ok=await write(submitted,'approve');
 assert.equal(ok.run.rev,2);assert.equal(ok.run.status,'approved');
 assert.equal((await D.history(state.run.day,1,true)).value,485000000);
 assert.equal((await D.history(state.run.day,2,true)).value,484999983);
 assert.ok(F.excel(ok.run).size>2000);await assert.rejects(write(ok,'approve'));
});
