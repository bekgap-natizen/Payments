(function(root){
'use strict';
const F=root.Finance;
const key='payments-2-test-demo-4';
const clone=o=>structuredClone(o);
function archived(run){
 const rows=run.vendors.filter(v=>F.amount(v)>0).map(v=>({org:v.org,supplier:v.supplier,cents:F.amount(v),
  documents:v.docs.filter(d=>d.pay>0).map(d=>({number:d.number,date:d.date,cents:d.pay,due:F.due(v,d)}))}));
 return {day:run.day,rev:run.rev,status:run.status,value:F.total(run),rows};
}
function fixture(day=F.slot(F.moscow())){
 const org='ООО «ВОЛМАКС»',alt='ООО «Демо Торг»';
 let row=0;
 function vendor(supplier,delay,plan,organization=org,block=''){
  const docs=plan.map(([offset,rub,pay,move])=>{
   const cap=100*rub;row++;
   return {id:'test-'+row,number:'Т-'+(1480+row*13),date:F.shift(day,offset-delay),cap,initial:offset<=0&&!block?cap:0,
    pay:block?0:100*(pay??(offset<=0?rub:0)),to:move?F.slot(F.shift(day,move)):'',manual:pay!=null};
  });
  return {org:organization,supplier,delay,tracked:true,priority:'normal',debt:F.nsum(docs,d=>d.cap),block,docs};
 }
 const a=vendor('Север Трейд',30,[[0,1200000],[0,650000],[2,1180000],[6,740000],[11,1010000]]);
 const b=vendor('Аква Линия',45,[[0,550000],[0,400000],[2,830000],[9,1150000]]);
 const c=vendor('Теплосфера',21,[[-3,680000],[0,390000,0,2],[5,1370000],[12,840000]]);
 const d=vendor('ПромКомплект',30,[[0,820000],[4,950000],[6,1340000],[18,1200000]],alt);
 const e=vendor('Водные системы',60,[[0,550000],[4,1250000],[11,790000],[20,1100000]],alt);
 const f=vendor('Регион Поставка',14,[[3,415000],[11,820000]],alt,'Сальдо расходится с документами');
 const g=vendor('Снабжение Плюс',35,[[4,740000],[14,920000],[21,2630000],[25,970000]]);
 const terms={};
 const current={day,source:'Демонстрационная ведомость',status:'pending',rev:1,reason:'',vendors:[a,b,c,d,e,f,g],limits:[],checks:[],rows:0};
 for(const v of current.vendors){terms[F.k(v)]={tracked:v.tracked,delay:v.delay,priority:v.priority};current.rows+=v.docs.length}
 const runs=[current],events=[];
 for(const [offset,status,value] of [[-3,'returned',870000],[-7,'approved',2180000],[-14,'approved',1960000]]){
  const old=F.slot(F.shift(day,offset)),v=vendor('Север Трейд',30,[[0,value]]);
  v.docs[0].date=F.shift(old,-30);
  runs.push({day:old,source:'Демонстрационная ведомость',status,rev:1,reason:status==='returned'?'Уточнить сумму по накладной':'',vendors:[v],limits:[],checks:[],rows:1});
 }
 for(const r of runs){
  const ev={day:r.day,rev:r.rev,value:F.total(r),actor:'Бухгалтер',note:'',at:r.day+'T05:30:00Z'};
  if(r.status!=='pending')events.push({...ev,at:r.day+'T06:35:00Z',action:r.status==='approved'?'approve':'return',actor:'Директор',note:r.reason});
  events.push({...ev,action:'submit'});
 }
 return {version:Date.now(),terms,runs,events,archive:runs.map(archived)};
}
const stale='Данные изменились в другом окне. Обновите реестр и повторите действие.';
function demoState(){
 const data=localStorage.getItem(key);
 if(data)return JSON.parse(data);
 const seed=fixture();
 localStorage.setItem(key,JSON.stringify(seed));return seed;
}
function view(state,day){
 return {version:state.version,terms:state.terms,run:state.runs.find(a=>a.day===day)||state.runs[0]||null,
  days:state.runs.map(r=>F.summary(r)),events:state.events};
}
function demoSave(input){
 const state=demoState(),{action,run,note,version,terms}=input;
 if(state.version!==version)throw Error(stale);
 const idx=state.runs.findIndex(x=>x.day===run.day),prev=state.runs[idx];
 if(!prev||action==='import'||prev.status!==run.status||prev.rev!==run.rev)throw Error(stale);
 const next=['submit','approve','return'].includes(action)?prev:run;
 const before=F.total(prev);
 if(next.status==='returned'&&action==='submit')next.rev++;
 F.transition(next,action,note);
 if(action==='submit')state.archive.push(archived(next));
 if(action==='return'||action==='approve')state.archive.find(x=>x.rev===next.rev&&x.day===next.day).status=next.status;
 state.runs[idx]=next;
 Object.assign(state.terms,terms);
 state.events.unshift({day:next.day,at:new Date().toISOString(),actor:'Тестовый пользователь',rev:next.rev,action,note,value:F.total(next),before});
 state.version++;
 localStorage.setItem(key,JSON.stringify(state));
 return view(state,next.day);
}
let csrf='';
async function request(path,data){
 const res=await fetch(path,{method:data?'POST':'GET',cache:'no-store',credentials:'same-origin',
  headers:data?{'Content-Type':'application/json','X-CSRF-Token':csrf}:{},body:data?JSON.stringify(data):undefined});
 const out=await res.json().catch(()=>({}));
 if(!res.ok)throw Error(res.status===401?'Сеанс истёк. Запустите Payments 2.0 ещё раз.':out.error||'Сервер не ответил');
 return out;
}
const isWindows=document.documentElement.dataset.storage==='server';
async function connect(){
 if(!isWindows)return;
 const code=location.hash.match(/^#pair=([a-zA-Z0-9_-]+)$/)?.[1];
 if(code){
  history.replaceState(null,'',location.pathname);
  await request('/api/pair',{code});
 }
 const me=await request('/api/me');csrf=me.csrf;
}
root.DataStore={isWindows,fixture,connect,
 async history(day,rev,demo){
  if(!demo)return request('/v2/history?'+new URLSearchParams({day,rev}));
  return demoState().archive.find(x=>x.day===day&&x.rev===rev);
 },
 async payments(v,demo){
  if(!demo)return (await request('/v2/history?'+new URLSearchParams({supplier:v.supplier,org:v.org}))).runs;
  return demoState().archive.filter(x=>x.status==='approved').flatMap(x=>x.rows.filter(row=>F.k(row)===F.k(v)).map(row=>({day:x.day,rev:x.rev,cents:row.cents})));
 },
 async load(day='',demo=true){return demo?view(demoState(),day):request('/v2/state?day='+encodeURIComponent(day))},
 async save(input,demo){
  if(!demo)return request('/v2/state',input);
  if(navigator.locks)return navigator.locks.request(key,async()=>demoSave(clone(input)));
  return demoSave(clone(input));
 },
 reset(){localStorage.removeItem(key)},
 async version(demo){return demo?demoState().version:(await request('/v2/version')).version}
};
})(globalThis);
