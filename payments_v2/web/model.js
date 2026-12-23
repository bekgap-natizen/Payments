/* Ко всем суммам применяются те же правила, что в движке Payments 0.7.0.
   cap — расчётное распределение остатка, а не факт зачёта конкретной накладной. */
(function(root){
'use strict';
const C=root.PaymentCore;
const nsum=(items,fn)=>items.reduce((s,x)=>s+fn(x),0);
const amount=v=>nsum(v.docs,d=>d.pay);
const total=r=>nsum(r.vendors,amount);
const k=v=>C.supplierKey(v.org,v.supplier);
const iso=d=>d.toISOString().slice(0,10);
function shift(day,by){const d=new Date(day+'T00:00:00Z');d.setUTCDate(d.getUTCDate()+by);return iso(d)}
function moscow(){return iso(new Date(Date.now()+10800000))}
function workDay(day){return [1,3,5].includes(new Date(day+'T00:00:00Z').getUTCDay())}
function slot(day){while(!workDay(day))day=shift(day,1);return day}
function due(v,d){return d.date?C.addDays(d.date,v.delay):null}
function validTerm(t){return t&&typeof t.tracked==='boolean'&&Number.isInteger(t.delay)&&t.delay>=0&&t.delay<=3650}
const choices=['normal','critical','blocked'];
function parseTerms(raw){
 if(raw?.format!=='volmax-supplier-settings-v1'||!raw.settings||!raw.priorities||![raw.settings,raw.priorities].every(x=>typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length<=30000))throw Error('Нужен файл настроек поставщиков Payments');
 const terms={};
 for(const [key,t] of Object.entries(raw.settings)){
  const priority=raw.priorities[key]??'normal';
  if(!key.includes('¦')||key.length>1000||!validTerm(t)||!choices.includes(priority))throw Error('Проверьте отсрочки, названия и приоритеты');
  terms[key]={tracked:t.tracked,delay:t.delay,priority};
 }
 if(!Object.keys(terms).length)throw Error('Нет настроек поставщиков');
 return terms;
}
function backup(terms){
 const obj={format:'volmax-supplier-settings-v1',settings:{},priorities:{}};
 for(const [key,t] of Object.entries(terms)){
  obj.settings[key]={tracked:t.tracked,delay:t.delay};
  obj.priorities[key]=t.priority;
 }
 return obj;
}
function auto(v,day){
 for(const d of v.docs){
  const limit=due(v,d);
  d.pay=v.tracked&&!v.block&&v.priority!=='blocked'&&limit&&limit<=day?d.cap:0;
  d.manual=false;d.to='';
 }
}
function applyTerm(v,t,day){
 if(!validTerm(t)||!choices.includes(t.priority))throw Error('Проверьте отсрочку');
 v.tracked=t.tracked; v.delay=t.delay; v.priority=t.priority;
 auto(v,day);
}
function report(raw,day,terms){
 if(!C.validDate(day)||!raw?.organizations?.length||!raw.audit?.docs||raw.errors?.length)throw Error(raw?.errors?.[0]||'Проверьте дату и структуру выгрузки 1С');
 const tracked={};
 for(const org of raw.organizations)for(const v of org.suppliers){
  const key=C.supplierKey(org.name,v.name);
  if(tracked[key])throw Error('Повторяется пара «организация — поставщик». Проверьте выгрузку.');
  tracked[key]={tracked:true,delay:terms[key]?.delay||0};
 }
 // Анализируем все пары один раз. В базе остаются только непогашенные остатки.
 const m=C.analyze(raw,day,tracked);
 const vendors=m.rows.map(r=>{
  const docs=r.allocatedDocuments.filter(d=>d.remainingCents>0).reverse().map(d=>({
   id:d.id,number:d.incomingNumber||'Без номера',date:d.incomingDate||null,cap:d.remainingCents
  }));
  const keys=new Set(),problems=[];
  if(r.unallocatedCents)problems.push('Сальдо расходится с документами');
  if(r.unmatchedCents)problems.push('Остаток без расшифровки');
  if(r.futureDatedCount)problems.push('Дата после среза');
  for(const d of docs){
   const key=JSON.stringify([C.key(d.number),d.date]);
   if(keys.has(key)&&d.number!=='Без номера')problems.push('Повтор номера и даты');
   if(!d.date)problems.push('Нет входящей даты');
   keys.add(key);
  }
  const v={org:r.org,supplier:r.supplier,debt:r.debtCents,block:[...new Set(problems)].join('. '),docs};
  applyTerm(v,terms[r.key]||{tracked:false,delay:0,priority:'normal'},day);
  docs.forEach(d=>d.initial=d.pay);
  return v;
 });
 return {day,source:raw.name||'Выгрузка 1С',status:'draft',rev:1,reason:'',vendors,limits:[],
  checks:m.reconciliation.issues.filter(i=>i.kind==='organization').map(i=>({org:i.org,difference:i.difference})),rows:raw.audit.docs};
}
function summary(r){
 const s={day:r.day,status:r.status,rev:r.rev,value:0,initial:0,late:0,due:0,debt:0,docs:0,count:0,exceptions:0,moved:0,tracked:0};
 for(const v of r.vendors){
  s.initial+=nsum(v.docs,d=>d.initial);
  if(!v.tracked)continue;
  s.tracked++;s.debt+=v.debt;s.exceptions+=Number(!!v.block);
  if(amount(v)>0)s.count++;
  for(const d of v.docs){
   const date=due(v,d);
   if(date&&date<r.day)s.late+=d.cap;
   if(date&&date<=r.day)s.due+=d.cap;
   if(d.pay>0){s.value+=d.pay;s.docs++}
   if(d.to)s.moved+=d.cap-d.pay;
  }
 }
 return s;
}
function validate(r){
 if(!C.validDate(r.day))throw Error('Некорректная дата');
 const keys=new Set();
 for(const v of r.vendors){
  if(keys.has(k(v))||!validTerm(v)||!choices.includes(v.priority))throw Error('Повтор поставщика или неверная отсрочка');
  keys.add(k(v));
  const ids=new Set();
  for(const d of v.docs){
   if(ids.has(d.id))throw Error('Повтор документа');
   ids.add(d.id);
   if(!Number.isSafeInteger(d.pay)||!Number.isSafeInteger(d.cap)||d.cap<1||d.pay<0||d.pay>d.cap)throw Error('Сумма превышает остаток документа');
   if((d.pay||d.to)&&(!v.tracked||v.block||!d.date))throw Error('Поставщик отключён или требует сверки');
   if(d.to&&(!C.validDate(d.to)||d.to<=r.day||!workDay(d.to)||d.pay>=d.cap))throw Error('Для переноса выберите следующий понедельник, среду или пятницу');
  }
  if(!Number.isSafeInteger(v.debt)||v.debt<0||amount(v)>v.debt||nsum(v.docs,d=>d.cap)>v.debt)throw Error('Превышено сальдо 1С');
 }
 if(!Number.isSafeInteger(total(r))||total(r)>=1e13)throw Error('Сумма не поддерживается');
}
function allocate(r,org,limit){
 if(!Number.isSafeInteger(limit)||limit<0||limit>=1e13)throw Error('Неверный лимит');
 const list=[],manual=r.vendors.filter(v=>v.org===org&&v.docs.some(d=>d.manual));
 let left=Math.max(0,limit-nsum(manual,amount));
 for(const v of r.vendors){
  if(v.org!==org||!v.tracked||v.block||manual.includes(v))continue;
  for(const d of v.docs){
   d.pay=0;
   const date=due(v,d);
   if(date&&date<=r.day&&v.priority!=='blocked')list.push({d,date,rank:v.priority==='critical'?0:1,name:v.supplier});
  }
 }
 list.sort((a,b)=>a.rank-b.rank||a.date.localeCompare(b.date)||a.name.localeCompare(b.name,'ru'));
 for(const {d} of list){d.pay=Math.min(d.cap,left);left-=d.pay}
 r.limits=r.limits.filter(a=>a.org!==org).concat({org,limit});
 validate(r);
}
function schedule(r){
 const days=new Map();
 function add(date,v,d,cents,type){
  if(!cents)return;
  if(!days.has(date))days.set(date,{day:date,value:0,items:[]});
  const group=days.get(date); group.value+=cents;
  group.items.push({v,d,cents,type});
 }
 for(const v of r.vendors){
  if(!v.tracked||v.block)continue;
  for(const d of v.docs){
   add(r.day,v,d,d.pay,'В реестре');
   if(d.to)add(d.to,v,d,d.cap-d.pay,'Перенос');
   else if(v.priority!=='blocked'&&due(v,d)>r.day)add(slot(due(v,d)),v,d,d.cap-d.pay,'По сроку');
  }
 }
 return [...days.values()].sort((a,b)=>a.day.localeCompare(b.day));
}
function excel(r){
 if(r.status!=='approved')throw Error('Сначала утвердите реестр');
 validate(r);
 const active=r.vendors.filter(v=>amount(v)>0).map(v=>({org:v.org,supplier:v.supplier,plannedCents:amount(v),
  plan:{status:'approved',items:Object.fromEntries(v.docs.map(d=>[d.id,d.pay]))},
  documents:v.docs.slice().reverse().map(d=>({id:d.id,incomingNumber:d.number,incomingDate:d.date,dueDate:due(v,d)}))}));
 return root.PaymentExport.makeXlsx({active},r.day,{testMode:true});
}
const actions={import:'Загружена ведомость',terms:'Обновлены условия',edit:'Изменён платёж',budget:'Распределён бюджет',submit:'На согласовании',approve:'Утверждено',return:'На доработке'};
function transition(r,action,note=''){
 validate(r);
 if(action==='import'){r.status='draft';return}
 if(action==='terms'&&['pending','approved'].includes(r.status))throw Error('Условия действуют в следующем срезе');
 if(['approve','return'].includes(action)){
  if(r.status!=='pending')throw Error('Решение уже принято');
  if(action==='return'&&!note.trim())throw Error('Укажите причину возврата');
  r.status=action==='return'?'returned':'approved';r.reason=note;return;
 }
 if(!['draft','returned'].includes(r.status))throw Error('Верните реестр на доработку');
 if(action==='submit'){
  if(!total(r))throw Error('Нет платежей для согласования');
  r.status='pending';r.reason='';
 }else if(!['edit','budget','terms'].includes(action))throw Error('Неизвестное действие');
}
root.Finance={amount,total,k,nsum,shift,moscow,workDay,slot,due,parseTerms,backup,applyTerm,report,summary,validate,allocate,schedule,excel,actions,transition};
})(globalThis);
