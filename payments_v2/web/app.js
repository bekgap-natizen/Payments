'use strict';
const F=Finance,C=PaymentCore,D=DataStore, esc=C.escapeHtml;
const $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const root=$('#root'), modal=$('#dialog');
const icons={
 home:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 list:'M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M8 8h8M8 12h8M8 16h5',
 cal:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2z M3 10h18M8 3v4m8-4v4M8 14h2m4 0h2m-8 3h2',
 firm:'M3 21h18M5 20V4q0-1 1-1h8q1 0 1 1v16m0-12h5v12M8 7h1m2 0h1m-4 4h1m2 0h1m-4 4h1m2 0h1M9 21v-3h2v3',
 time:'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 7v5l4 2',
 moon:'M20 14A9 9 0 0 1 10 3a9 9 0 1 0 10 11z',
 sun:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
 auto:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
 down:'m6 9 6 6 6-6',close:'M6 6l12 12M6 18 18 6',plus:'M5 12h14M12 5v14',
 alert:'M12 8v5m0 3v.1M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
 warn:'M10 4q2-3 4 0l8 14q1 2-2 2H4q-3 0-2-2zM12 9v4m0 3v.1',
 check:'m4 13 5 5L20 6', search:'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5 5',
 wallet:'M20 9V7H5a2 2 0 1 1 0-4h13v4M3 5v14q0 2 2 2h15v-5M21 11h-5a2.5 2.5 0 0 0 0 5h5zM16 13.5h.2',
 upload:'M4 15v4q0 1 1 1h14q1 0 1-1v-4M12 15V4m-5 5 5-5 5 5',
 excel:'M5 3h10l4 4v14H5zM14 3v5h5M9 11l5 6m-5 0 5-6',
 adjust:'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 0 0 4 0M17 17a2 2 0 1 0-4 0 2 2 0 0 0 4 0',
 reload:'M20 11a8 8 0 1 0-1 6M20 5v6h-6',
 dots:'M6 12h.2m5.8 0h.2m5.8 0h.2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0'
};
const ico=(name,size=18)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
const num=(v)=>new Intl.NumberFormat('ru-RU',{minimumFractionDigits:v%100?2:0,maximumFractionDigits:2}).format(v/100);
const rub=v=>num(v)+'\u00a0₽';
const field=v=>(v/100).toFixed(2).replace('.',',');
const date=(day,mode='short')=>new Date(day+'T12:00:00Z').toLocaleDateString('ru-RU',{day:'numeric',month:mode==='long'?'long':'short',...(mode==='long'?{year:'numeric'}:{}),timeZone:'UTC'}).replace(' г.','');
const dow=d=>new Date(d+'T12:00:00Z').toLocaleDateString('ru-RU',{weekday:'short',timeZone:'UTC'});
const clock=stamp=>new Date(stamp).toLocaleString('ru-RU',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});
const labels={draft:'Черновик',pending:'На согласовании',returned:'На доработке',approved:'Утверждён'};
const status=x=>`<span class="badge ${x}">${labels[x]}</span>`;
const nav=[['home','Обзор'],['list','Реестры'],['cal','Календарь'],['firm','Поставщики'],['time','История']];
const button=(act,txt,cls='',icon='',attr='')=>`<button type="button" class="btn ${cls}" data-do="${act}" ${attr}>${icon?ico(icon):''}${txt}</button>`;
const empty=txt=>`<div class="empty">${txt}</div>`;
const sorting=(a,b)=>F.amount(b)-F.amount(a)||b.debt-a.debt||a.supplier.localeCompare(b.supplier,'ru');
let mode='auto',demo=true,page='home',state,r,busy=false,search='',org='',filter='',period=7,focusDay='',stale=false;
const edit=()=>r&&['draft','returned'].includes(r.status);
function theme(t){
 mode=t;
 const h=Number(new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',hourCycle:'h23'}).format(new Date()));
 document.documentElement.dataset.theme=t==='auto'?(h<7||h>=20?'dark':'light'):t;
 try{localStorage.setItem('v2-color',t)}catch{}
 $$('.themes button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.do==='theme:'+t)));
}
const themes=()=>`<div class="themes" aria-label="Оформление">${[['sun','Светлая'],['auto','Авто'],['moon','Тёмная']].map(([t,l])=>button('theme:'+t,t==='auto'?'Авто':'','',t,`aria-label="${l}" title="${l}" aria-pressed="${mode===t}"`)).join('')}</div>`;
function bar(){
 const links=nav.map(([key,label])=>`<button data-do="nav:${key}" ${page===key?'aria-current="page"':''}>${ico(key)}${label}</button>`).join('');
 $('#top').innerHTML=`<div class="wrap header"><button class="brand" data-do="nav:home"><img src="volmax-mark.png" alt="">ВОЛМАКС</button><nav>${links}</nav><div class="end">${themes()}${button('settings','','tool','adjust','aria-label="Настройки" title="Настройки"')}</div></div>`;
 $('#mobile').innerHTML=links;
}
function heading(){
 const title=page==='home'?'Платежи поставщикам':page==='cal'?'Платёжный календарь':page==='time'?'История решений':nav.find(a=>a[0]===page)[1];
 const picker=r?button('dates',date(r.day,'long')+ico('down',16),'datebutton','cal','aria-label="Выбрать реестр по дате"'):'';
 return `<section class="heading"><div><h1>${title}</h1><div class="meta"><button class="lab" data-do="settings">${demo?'Демо':'Тест'} 2.0</button><span>${demo?'Данные примера':'Отдельная база'} · без отправки</span></div></div>
 <div class="actions">${picker}${D.isWindows?button('import','Загрузить 1С','primary','upload'):''}</div></section>
 ${stale?`<section class="warning">Данные изменились. ${button('reload','Обновить','link')}</section>`:''}
 ${r&&state.days[0].day!==r.day?`<section class="warning">Открыт предыдущий реестр. ${button('latest','Вернуться к последнему','link')}</section>`:''}`;
}
function waves(){
 return `<svg class="waves" viewBox="0 0 500 245" preserveAspectRatio="none" aria-hidden="true">${Array.from({length:25},(_,j)=>`<path d="M${148+j*6} 268C${418+j*4} ${193-j*3} ${300+j*7} ${22+j*6} 540 ${12+j*4}" stroke="white" opacity="${.09+j*.004}" fill="none"/>`).join('')}</svg>`;
}
function hero(s){
 const diff=s.value-s.initial;
 return `<section class="hero">${waves()}<div class="row"><span class="herolabel">${ico('list',19)} Реестр на ${date(r.day)}</span>${status(r.status)}</div>
 <div class="big">${rub(s.value)}</div>
 <div class="heroinfo">Поставщиков ${s.count}<i></i>Документов ${s.docs}</div>
 <div class="herofoot"><div><small>Первоначально</small><b>${rub(s.initial)}</b></div><div><small>${s.moved?'Перенесено':'Изменение'}</small><b>${s.moved?rub(s.moved):(diff>0?'+':'')+rub(diff)}</b></div>
 ${button('nav:list',r.status==='pending'?'К согласованию':'Открыть реестр','white')}</div></section>`;
}
function stats(s){
 return `<div class="metrics">
 <button class="panel metric" data-do="vendors:debt"><span>${ico('wallet')} Общий долг</span><strong>${rub(s.debt)}</strong><small>По действующим поставщикам</small></button>
 <button class="panel metric" data-do="vendors:late"><span>${ico('auto')} Просрочено</span><strong class="${s.late?'red':''}">${rub(s.late)}</strong><small>На дату среза 1С</small></button></div>`;
}
function chart(full=false){
 const all=F.schedule(r);
 const days=all.filter(d=>d.day<F.shift(r.day,period));
 const visible=full||days.length<=5?days:days.slice(0,5);
 const max=Math.max(1,...days.map(d=>d.value));
 const amount=F.nsum(days,d=>d.value);
 const toggle=`<div class="segments">${[7,30].map(n=>button('period:'+n,n+' дней',period===n?'sel':'')).join('')}</div>`;
 return `<section class="panel chart"><div class="row"><h2>${full?'Нагрузка по датам':'Платёжный календарь'}</h2>${toggle}</div>
 <div class="range">${date(r.day)} – ${date(F.shift(r.day,period-1))} <b>${rub(amount)}</b></div>
 <div class="bars">${visible.map(d=>`<button class="bar ${(full?focusDay===d.day:r.day===d.day)?'marked':''}" data-do="day:${d.day}"><span>${date(d.day)} <small>${dow(d.day)}</small></span><span class="rail"><span style="width:${100*d.value/max}%"></span></span><b>${rub(d.value)}</b></button>`).join('')||empty('В этом периоде платежей нет')}</div>
 ${full?`<p class="fine">Прогноз по одному срезу. Даты по сроку округлены вперёд до пн, ср или пт. Ранее утверждённые реестры в прогноз не прибавляются.</p>`:`<div class="chartfoot">${button('nav:cal','Весь календарь','link','cal')}<small>${days.length>5?'Показано 5 из '+days.length:'Пн · Ср · Пт'}</small></div>`}
 </section>`;
}
function attention(s){
 const issues=[];
 const item=(act,txt,n,i='alert',color='amber')=>issues.push(`<button class="issue" data-do="${act}"><span class="symbol ${color}">${ico(i,17)}</span><span>${txt}</span><b>${n}</b></button>`);
 const late=r.vendors.filter(v=>v.tracked&&v.docs.some(d=>F.due(v,d)&&F.due(v,d)<r.day));
 const older=state.days.filter(d=>d.day!==r.day&&['pending','returned','draft'].includes(d.status));
 if(s.late)item('vendors:late','Есть просрочка',late.length,'auto','red');
 if(s.exceptions||r.checks.length)item('review','Сверка с 1С',s.exceptions+r.checks.length,'warn');
 if(older.length)item('other','Незавершённые реестры',older.length,'list','blue');
 if(r.status==='returned')item('nav:list','Возврат на доработку',1,'list');
 if(!r.vendors.some(v=>v.tracked))item('nav:firm','Настроить поставщиков',r.vendors.length,'firm');
 return `<section class="panel attention"><h2>Требует внимания</h2>${issues.join('')||empty('Открытых вопросов нет')}</section>`;
}
function docRows(v){
 return `<div class="docrows">${v.docs.map(d=>`<div class="docrow">
 <div><b>№ ${esc(d.number)}</b><small>от ${C.prettyDate(d.date)}</small></div>
 <div><small>Срок оплаты</small><span class="${F.due(v,d)&&F.due(v,d)<r.day?'red':''}">${C.prettyDate(F.due(v,d))}</span></div>
 <div><small>Остаток</small>${rub(d.cap)}</div><div><small>В реестре</small><b>${rub(d.pay)}</b></div>
 ${d.to?`<aside>Перенос ${rub(d.cap-d.pay)} на ${C.prettyDate(d.to)}</aside>`:''}</div>`).join('')||empty('Нет непогашенных документов')}</div>`;
}
function vendor(v,compact=false){
 const idx=r.vendors.indexOf(v), selected=v.docs.filter(d=>d.pay).length;
 const val=F.amount(v);
 const subtitle=compact?esc(v.org):`Долг ${rub(v.debt)} · ${v.delay} дн.`;
 return `<details class="vendor" data-v="${idx}"><summary>${ico('down',16)}<div class="name"><b>${esc(v.supplier)}</b><small>${subtitle}</small></div>
 <div class="nDoc">${selected}</div><div class="money"><b>${rub(val)}</b>${v.block?'<small class="red">Сверить</small>':''}</div></summary>
 <div class="expand">${v.block?`<p class="red">${esc(v.block)}</p>`:''}
 <div class="row"><span class="fine">Отсрочка ${v.delay} дн. · Долг ${rub(v.debt)}</span>${edit()&&!v.block&&v.tracked&&v.docs.length?button('edit:'+idx,'Изменить','secondary'):''}</div>
 ${docRows(v)}</div></details>`;
}
const tableHead=()=>'<div class="tablehead"><span>Поставщик</span><span>Док.</span><span>К оплате</span></div>';
function overview(){
 const s=F.summary(r),top=r.vendors.filter(v=>F.amount(v)>0).sort(sorting);
 return `<div class="dashboard"><div class="heroarea">${hero(s)}${stats(s)}</div>
 ${chart()}<section class="panel vendors"><div class="row"><h2>К оплате <span class="counter">${top.length}</span></h2>${button('nav:list','Весь реестр','link')}</div>
 ${tableHead()}${top.slice(0,5).map(v=>vendor(v,true)).join('')||empty('Нет выбранных платежей')}</section>
 <div class="side">${attention(s)}<section class="panel recent"><div class="row"><h2>Последние действия</h2>${button('nav:time','История','link')}</div>${timeline(state.events.slice(0,3))}</section></div></div>`;
}
const setOrgs=()=>[...new Set(r.vendors.map(v=>v.org))];
function toolbar(choices){
 return `<div class="toolbar"><label class="find">${ico('search')}<input id="query" placeholder="Поиск поставщика" aria-label="Поиск поставщика" value="${esc(search)}"></label>
 <select aria-label="Организация" id="org"><option value="">Все организации</option>${setOrgs().map((o,i)=>`<option value="${i}" ${org===o?'selected':''}>${esc(o)}</option>`).join('')}</select>
 <select aria-label="Отбор" id="filter">${choices.map(([value,txt])=>`<option value="${value}" ${value===filter?'selected':''}>${txt}</option>`).join('')}</select></div>`;
}
function matches(v){
 if((org&&v.org!==org)||!C.key(v.supplier+' '+v.org).includes(C.key(search)))return false;
 switch(filter){
 case 'pay':return F.amount(v)>0;
 case 'late':return v.tracked&&v.docs.some(d=>F.due(v,d)&&F.due(v,d)<r.day);
 case 'block':return v.tracked&&!!v.block;
 case 'debt':return v.tracked&&v.debt>0;
 case 'off':return !v.tracked;
 case 'on':return v.tracked;
 case 'move':return v.docs.some(d=>d.to);
 default:return true;
 }
}
function entries(){
 const rows=r.vendors.filter(v=>v.tracked&&matches(v)).sort(sorting);
 return setOrgs().map(o=>{
  const items=rows.filter(v=>v.org===o);
  if(!items.length)return '';
  const budget=r.limits.find(x=>x.org===o)?.limit;
  const sum=F.nsum(r.vendors.filter(v=>v.org===o),F.amount);
  return `<section class="panel vendors"><div class="row"><h2>${esc(o)}</h2><strong>${rub(F.nsum(items,F.amount))}</strong></div>
  ${budget!=null?`<p class="fine">Лимит ${rub(budget)} · <b class="${sum>budget?'red':''}">${sum>budget?'Превышение':'Осталось'} ${rub(Math.abs(budget-sum))}</b></p>`:''}
  ${tableHead()}${items.map(v=>vendor(v)).join('')}</section>`;
 }).join('')||empty('По этим условиям поставщиков нет');
}
function registry(){
 const s=F.summary(r);
 const actions=r.status==='pending'?button('return','На доработку')+button('approve','Утвердить реестр','primary','check'):
 r.status==='approved'?button('excel','Скачать Excel','primary','excel'):button('budget','Бюджет','','wallet')+button('submit','На согласование','primary','list',!s.value?'disabled':'');
 return `<section class="panel register"><div><div class="line"><h2>Реестр · версия ${r.rev}</h2>${status(r.status)}</div>
 <div class="sub">Поставщиков ${s.count} · Документов ${s.docs}</div></div><strong>${rub(s.value)}</strong>
 <div class="actions">${actions}</div></section>
 ${r.reason?`<p class="warning">Причина возврата · ${esc(r.reason)}</p>`:''}
 ${s.exceptions+r.checks.length?`<div class="warning">${ico('warn')}<span>Сверка с 1С · ${s.exceptions+r.checks.length}. Спорные суммы исключены.</span>${button('review','Проверить','link')}</div>`:''}
 ${toolbar([['','Все действующие'],['pay','Выбраны к оплате'],['late','Есть просрочка'],['block','Требуют сверки'],['move','Есть перенос']])}
 <div class="stack" id="results">${entries()}</div>`;
}
function firms(){
 const items=r.vendors.filter(matches).sort((a,b)=>Number(b.tracked)-Number(a.tracked)||sorting(a,b));
 return items.map(v=>{
  const idx=r.vendors.indexOf(v),late=F.nsum(v.docs,d=>F.due(v,d)&&F.due(v,d)<r.day?d.cap:0);
  return `<div class="firm"><div class="name"><b>${esc(v.supplier)}</b><small>${esc(v.org)}</small></div>
   <div><small>Долг 1С</small>${rub(v.debt)}</div>
   <div><small>Просрочено</small><span class="${late?'red':''}">${v.tracked?rub(late):'—'}</span></div>
   <div><small>Отсрочка</small>${v.tracked?v.delay+' дн.':'Отключён'}</div>
   ${button('firm:'+idx,'Карточка','secondary')}</div>`;
 }).join('')||empty('Нет поставщиков по выбранному фильтру');
}
function directory(){
 return `<div class="row"><h2>Условия по организациям</h2>${D.isWindows&&!demo?button('terms','Настройки','','adjust'):''}</div>
 ${toolbar([['','Все поставщики'],['on','Действующие'],['off','Отключённые'],['late','Есть просрочка'],['block','Сверка с 1С'],['debt','С долгом']])}
 <section class="panel" id="results">${firms()}</section>`;
}
function calendar(){
 const days=F.schedule(r).filter(d=>d.day<F.shift(r.day,period));
 const chosen=days.find(d=>d.day===focusDay)||days[0];focusDay=chosen?.day||'';
 const detail=chosen?`<div class="row"><h2>${date(chosen.day,'long')}</h2><strong>${rub(chosen.value)}</strong></div>
 ${chosen.items.map(({v,d,cents,type})=>`<div class="payment"><div class="name"><b>${esc(v.supplier)}</b><small>${esc(v.org)} · № ${esc(d.number)}</small></div><div class="money">${rub(cents)}<small>${type}</small></div></div>`).join('')}`:empty('В этом периоде платежей нет');
 return `<div class="dashboard calendar">${chart(true)}<section class="panel">${detail}</section></div>`;
}
async function archived(day,rev){
 const saved=await D.history(day,rev,demo);
 if(!saved)throw Error('Версия не найдена');
 const groups=[...new Set(saved.rows.map(x=>x.org))];
 openDialog(date(day,'long')+' · версия '+rev,`<div class="row"><strong class="decision">${rub(saved.value)}</strong>${status(saved.status)}</div>
 ${groups.map(o=>`<h3>${esc(o)}</h3>${saved.rows.filter(x=>x.org===o).map(x=>`<details class="archive"><summary class="row"><b>${esc(x.supplier)}</b><b>${rub(x.cents)}</b></summary>
 ${x.documents.map(d=>`<div class="payment"><span>№ ${esc(d.number)} от ${C.prettyDate(d.date)}</span><b>${rub(d.cents)}</b></div>`).join('')}</details>`).join('')}`).join('')}`,null,null,true);
}
function timeline(events){
 return events.map(e=>`<div class="entry"><div class="symbol ${e.action==='approve'?'green':e.action==='return'?'amber':'blue'}">${ico(e.action==='approve'?'check':e.action==='return'?'time':'list',16)}</div><div class="grow">
 <div class="row"><b>${F.actions[e.action]}${e.day?' · '+date(e.day):''}</b>${e.day?`<b>${rub(e.value)}</b>`:''}</div>
 <small>${esc(e.actor)} · ${clock(e.at)}${e.rev?' · v'+e.rev:''}</small>
 ${e.action==='submit'&&page==='time'?button('archive:'+e.day+'_'+e.rev,'Состав версии','link'):''}
 ${e.note?`<p>${esc(e.note)}</p>`:''}
 ${e.before!=null&&e.before!==e.value&&e.action!=='import'?`<small>Изменение ${e.value>e.before?'+':''}${rub(e.value-e.before)}</small>`:''}</div></div>`).join('')||empty('Действий пока нет');
}
function dates(days){
 return days.map(d=>`<button class="dayrow" data-do="open:${d.day}"><span>${date(d.day,'long')}<small>Версия ${d.rev} · поставщиков ${d.count}</small></span>${status(d.status)}<b>${rub(d.value)}</b></button>`).join('')||empty('Реестров пока нет');
}
function historyPage(){
 return `<div class="dashboard history"><section class="panel"><h2>По датам</h2>${dates(state.days)}</section><section class="panel"><div class="row"><h2>Журнал действий</h2><select id="scope" aria-label="Период журнала"><option value="all">Все даты</option><option value="day">За ${date(r.day)}</option></select></div>
 <div id="log">${timeline(state.events)}</div></section></div>`;
}
function render(){
 bar();
 root.innerHTML=heading()+(!r?`<section class="panel start">${ico('upload',36)}<h2>Загрузите ведомость 1С</h2>
 <p>Настроенных пар «организация — поставщик» · ${Object.keys(state.terms).length}. Данные останутся в отдельной тестовой базе.</p>
 <div class="actions">${button('terms','Условия поставщиков')+button('import','Выбрать Excel','primary','upload')+button('switch','Открыть демо','link')}</div></section>`:
 ({home:overview,list:registry,cal:calendar,firm:directory,time:historyPage}[page])())+
 `<footer>ВОЛМАКС · Payments 2.0 ${demo?'· Демонстрационные данные в этом браузере':'· Тестовый сервер'}<span>Утверждение не подтверждает оплату</span></footer>`;
}
function setView(data){state=data;r=state.run;stale=false}
function go(next,selection=''){
 page=next;org=search='';filter=selection;modal.close();render();window.scrollTo(0,0);
}
function toast(message,error=false){
 const el=$('#toast');el.hidden=false;el.textContent=message;el.classList.toggle('error',error);
 clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.hidden=true,error?8000:4000);
}
function openDialog(title,body,ok='',onSave=null,wide=false){
 modal.className=wide?'wide':'';
 modal.innerHTML=`<form id="form"><div class="dialogtop"><h2 id="modal-title">${title}</h2>${button('close','','tool','close','aria-label="Закрыть"')}</div>
 <div class="body">${body}<div role="alert" id="error" hidden></div></div>
 ${ok?`<div class="bottom">${button('close','Отмена')}<button class="btn primary" type="submit">${ok}</button></div>`:''}</form>`;
 if(!modal.open)modal.showModal();
 $('#form').onsubmit=async e=>{
  e.preventDefault();if(!onSave||busy)return;
  busy=true;
  const b=e.submitter;if(b)b.disabled=true;
  try{await onSave()}catch(err){problem(err)}finally{busy=false;if(b)b.disabled=false}
 };
}
function problem(err){
 if(modal.open&&$('#error')){
  const e=$('#error');e.textContent=err.message;e.hidden=false;e.scrollIntoView({block:'nearest'});
 }else toast(err.message,true);
}
async function save(action,run,note='',terms={}){
 if(stale)throw Error('Версия устарела. Обновите страницу.');
 const data=await D.save({version:state.version,action,run,note,terms},demo);
 setView(data);
 modal.close();render();toast(F.actions[action]);
}
function decision(action){
 const s=F.summary(r),isReturn=action==='return',title=isReturn?'Вернуть на доработку':action==='submit'?'Отправить на согласование':'Утвердить реестр';
 const over=r.limits.filter(a=>F.nsum(r.vendors.filter(v=>v.org===a.org),F.amount)>a.limit);
 const body=`<p>${date(r.day,'long')} · весь реестр независимо от фильтров</p><div class="decision">${rub(s.value)}</div>
 ${setOrgs().map(o=>{const amount=F.nsum(r.vendors.filter(v=>v.org===o),F.amount);return amount?`<div class="payment"><span>${esc(o)}</span><b>${rub(amount)}</b></div>`:''}).join('')}
 ${over.length?`<p class="red">Превышен бюджет · ${over.map(a=>esc(a.org)).join(', ')}</p>`:''}
 ${s.exceptions+r.checks.length?`<p class="warning">Есть расхождения с 1С · ${s.exceptions+r.checks.length}. Проверьте раздел сверки.</p>`:''}
 ${isReturn?'<label>Причина возврата<textarea id="reason" required maxlength="2000" rows="3" placeholder="Что нужно исправить?"></textarea></label>':'<p class="fine">Тестовое решение сохранится в истории. Деньги и письма не отправляются.</p>'}`;
 openDialog(title,body,isReturn?'Вернуть':action==='submit'?'Отправить':'Утвердить',async()=>{
  const note=$('#reason')?.value.trim()||'';
  if(isReturn&&!note)throw Error('Укажите причину возврата');
  await save(action,r,note);
 });
}
function editVendor(idx){
 const v=r.vendors[idx];if(!edit()||v.block||!v.tracked)return;
 const body=`<p>${esc(v.org)} · Остаток по 1С ${rub(v.debt)}</p><p class="fine">Укажите сумму на ${date(r.day)}. Остаток можно перенести на пн, ср или пт. Пропущенная дата оставит его без ручного переноса.</p>
 ${v.docs.map((d,i)=>`<div class="bill"><div class="row"><b>№ ${esc(d.number)} от ${C.prettyDate(d.date)}</b><b>${rub(d.cap)}</b></div><small>Срок ${C.prettyDate(F.due(v,d))}</small>
 <div class="editgrid"><label>К оплате, ₽<input inputmode="decimal" data-full="${field(d.cap)}" data-pay="${i}" value="${field(d.pay)}" required></label>
 <label>Перенос остатка<input type="date" min="${F.shift(r.day,1)}" value="${d.to}" data-to="${i}"></label></div>
 <div class="line">${button('all:'+i,'Вся сумма','link')+button('skip:'+i,'Перенести','link')+button('none:'+i,'Снять','link')}</div></div>`).join('')}
 <label>Комментарий к изменению<input id="note" maxlength="400" placeholder="При необходимости"></label>`;
 openDialog(esc(v.supplier),body,'Сохранить',async()=>{
  const run=structuredClone(r),target=run.vendors[idx],changed=[];
  target.docs.forEach((d,i)=>{
   const pay=C.cents($('[data-pay="'+i+'"]').value),to=$('[data-to="'+i+'"]').value;
   if(pay==null||pay<0||pay>d.cap)throw Error('По № '+d.number+' укажите от 0 до '+rub(d.cap));
   if(pay!==d.pay||to!==d.to){
    changed.push('№ '+d.number+' · '+rub(d.pay)+' → '+rub(pay)+(to?' · остаток '+rub(d.cap-pay)+' на '+C.prettyDate(to):''));
    Object.assign(d,{pay,to,manual:true});
   }
  });
  if(!changed.length)throw Error('Измените сумму или дату переноса');
  F.validate(run);
  const note=[target.org,target.supplier,$('#note').value.trim(),...changed].filter(Boolean).join(' · ');
  await save('edit',run,note.slice(0,2000));
  const box=$('[data-v="'+idx+'"]');if(box)box.open=true;
 },true);
}
async function firmCard(idx){
 const v=r.vendors[idx],key=F.k(v);
 const payments=await D.payments(v,demo);
 const dueDates=v.docs.map(d=>F.due(v,d)).filter(Boolean).sort();
 const controls=edit()?`<div class="bill"><label class="line"><input id="tracked" type="checkbox" ${v.tracked?'checked':''}> Учитывать в реестре</label>
 <div class="editgrid"><label>Отсрочка, дн.<input type="number" id="delay" min="0" max="3650" required value="${v.delay}"></label>
 <label>Автораспределение<select id="priority">${[['normal','По сроку'],['critical','В первую очередь'],['blocked','Только вручную']].map(([p,l])=>`<option value="${p}" ${v.priority===p?'selected':''}>${l}</option>`).join('')}</select></label></div>
 <p class="fine">Изменение условий пересчитает выбор и переносы только этого поставщика. Условия сохранятся для следующих загрузок.</p></div>`:
 '<p class="fine">Параметры снимка зафиксированы. Для изменения нужен черновик.</p>';
 openDialog(esc(v.supplier),`<p>${esc(v.org)}</p><div class="row"><span>Долг ${rub(v.debt)}</span><b>К оплате ${rub(F.amount(v))}</b></div>
 <p>Отсрочка ${v.delay} дн. · Ближайший срок ${v.tracked?C.prettyDate(dueDates[0]):'—'}</p>
 ${v.block?`<div class="warning">${esc(v.block)}</div>`:''}${controls}
 ${v.tracked&&edit()&&!v.block&&v.docs.length?button('edit:'+idx,'Изменить платёж','secondary'):''}
 ${docRows(v)}
 <h3>В утверждённых реестрах</h3>
 ${payments.map(x=>`<button class="dayrow" data-do="archive:${x.day}_${x.rev}"><span>${date(x.day,'long')}</span><span>Версия ${x.rev}</span><b>${rub(x.cents)}</b></button>`).join('')||'<p class="fine">Нет утверждённых сумм по этой паре.</p>'}`,edit()?'Сохранить условия':'',async()=>{
  const term={tracked:$('#tracked').checked,delay:Number($('#delay').value),priority:$('#priority').value};
  if(Object.keys(term).every(f=>term[f]===v[f])){modal.close();return}
  const run=structuredClone(r);
  F.applyTerm(run.vendors[idx],term,r.day);
  await save('terms',run,v.org+' · '+v.supplier+' · '+v.delay+' → '+term.delay+' дн. · '+(term.tracked?$('#priority').selectedOptions[0].textContent:'Отключён'),{[key]:term});
 },true);
}
function budgetDialog(){
 const orgs=setOrgs().filter(o=>r.vendors.some(v=>v.org===o&&v.tracked));
 if(!orgs.length)throw Error('Сначала включите поставщиков');
 openDialog('Бюджет по организациям',`<p>Сначала учитываются приоритетные поставщики, затем ближайшие сроки. Ручной выбор по поставщику сохраняется, даже при превышении лимита.</p>
 ${orgs.map((o,i)=>{
  const limit=r.limits.find(x=>x.org===o)?.limit;
  return `<label>${esc(o)}<input data-limit="${i}" value="${limit==null?'':field(limit)}" inputmode="decimal" placeholder="Лимит, ₽">
  <small>Выбрано ${rub(F.nsum(r.vendors.filter(v=>v.org===o),F.amount))}</small></label>`;
 }).join('')}`,'Распределить',async()=>{
  const run=structuredClone(r),changed=[];
  $$('[data-limit]').forEach((el,i)=>{
   if(!el.value.trim())return;
   const limit=C.cents(el.value);
   F.allocate(run,orgs[i],limit);changed.push(orgs[i]+' · '+rub(limit));
  });
  if(!changed.length)throw Error('Введите хотя бы один лимит');
  await save('budget',run,changed.join(', ').slice(0,2000));
 });
}
function download(file,filename){
 const a=document.createElement('a'),url=URL.createObjectURL(file);
 a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();
 setTimeout(()=>URL.revokeObjectURL(url),20000);
}
function importBox(){
 if(!D.isWindows)return;
 openDialog('Загрузить из 1С',`<p>Ведомость расчётов с поставщиками в формате XLSX. Нужен лист TDSheet с группировкой по организациям, поставщикам и документам.</p>
 <label>Дата среза и реестра<input id="date" type="date" value="${F.moscow()}" required></label>
 <label>Файл 1С<input type="file" id="xlsx" accept=".xlsx" required></label>
 <p class="fine">Файл обрабатывается в браузере. В изолированной базе сохраняются условия и расчётные остатки. Демо и тестовые реестры разделены.</p>
 <div id="progress" role="status"></div>`,'Проверить',async()=>{
  const file=$('#xlsx').files[0],day=$('#date').value;
  if(!file||file.size>32*1024*1024)throw Error('Выберите XLSX размером до 32 МБ');
  $('#progress').textContent='Читаем и сверяем ведомость…';
  const base=await D.load(day,false),exists=base.days.find(x=>x.day===day);
  if(exists&&!['returned','draft'].includes(exists.status))throw Error('На эту дату уже есть защищённый реестр');
  const raw=await C.parseXlsx(file);
  const run=F.report(raw,day,base.terms);F.validate(run);
  const s=F.summary(run);
  if(!modal.open||!$('#progress'))return;
  openDialog(exists?'Заменить черновик?':'Результат сверки',`<h3>${esc(file.name)}</h3><p>Срез на ${date(day,'long')} · документов ${raw.audit.docs}</p>
  <p>Действующих пар ${s.tracked} из ${run.vendors.length}. На сверку ${s.exceptions+run.checks.length}.</p>
  <p>Выбрано по сроку</p><div class="decision">${rub(s.value)}</div>
  ${exists?'<p class="warning">Выбор, бюджет и переносы этой даты будут пересчитаны. История сохранится.</p>':''}`,
  exists?'Заменить':'Создать черновик',async()=>{
   const fresh=await D.save({version:base.version,action:'import',run,note:run.source},false);
   demo=false;sessionStorage.setItem('v2-mode','test');
   setView(fresh);go(s.tracked?'list':'firm');
  });
 });
}
function termsBox(){
 if(!D.isWindows||demo)return;
 const count=Object.keys(state.terms).length;
 openDialog('Условия поставщиков',`<p>В справочнике ${count} пар. Файл формата Payments 0.7 содержит отсрочки, приоритеты и признак участия.</p>
 ${count?button('backup','Скачать настройки','','list'):''}
 <label>Восстановить из JSON<input id="json" type="file" accept=".json" required></label>
 <p class="fine">Можно загружать до первого импорта. Совпадающие пары будут заменены. Уже отправленные реестры не изменятся.</p>`,'Проверить файл',async()=>{
  const f=$('#json').files[0];if(!f||f.size>5*1024*1024)throw Error('Выберите файл до 5 МБ');
  const terms=F.parseTerms(JSON.parse(await f.text()));
  const run=edit()?structuredClone(r):null;
  if(run)for(const v of run.vendors){const t=terms[F.k(v)];if(t)F.applyTerm(v,t,run.day)}
  const note='Пар в файле · '+Object.keys(terms).length;
  openDialog('Заменить условия?',`<p>${note}</p><p>${run?'Выбор платежей и переносы совпадающих пар будут пересчитаны в открытом черновике.':'Новые условия применятся при следующей загрузке.'}</p>`,'Загрузить',()=>save('terms',run,note,terms));
 });
}
function settingsBox(){
 openDialog('Платежи 2.0',`<div class="row"><b>Оформление</b>${themes()}</div>
 <p class="fine">Авто · светлая тема с 07 до 20 по Москве.</p>
 <h3>${demo?'Демонстрационный режим':'Локальный тестовый сервер'}</h3>
 <p>${demo?'Пример на условных данных. Изменения хранятся только в этом браузере.':'Реестры и условия хранятся в отдельной базе Payments2-Test.'} Банк, почта и внешние уведомления отключены.</p>
 <div class="stack">
 ${D.isWindows?button('switch',demo?'Открыть тестовую базу':'Перейти к демо','primary','list'):''}
 ${D.isWindows&&!demo?button('terms','Условия поставщиков','','firm'):''}
 ${demo?button('reset','Сбросить демопример','','reload'):''}
 ${button('reload','Обновить данные','','reload')}</div>`);
}
function review(){
 openDialog('Сверка с 1С',`<p>Спорные суммы исключены из реестра. Долг и сроки отражают расчёт по срезу. Для проверки конкретных зачётов нужна расшифровка 1С.</p>
 ${r.checks.map(x=>`<p class="warning">${esc(x.org)} · расхождение итога на ${rub(x.difference)}</p>`).join('')}
 ${r.vendors.filter(v=>v.tracked&&v.block).map(v=>`<button class="issue" data-do="firm:${r.vendors.indexOf(v)}"><div class="name">${esc(v.supplier)}<small>${esc(v.org)} · ${esc(v.block)}</small></div><b>${rub(v.debt)}</b></button>`).join('')}`);
}
async function action(key){
 const [act,param]=key.split(':'),i=Number(param);
 switch(act){
 case 'close':return modal.close();
 case 'nav':return go(param);
 case 'theme':return theme(param);
 case 'settings':return settingsBox();
 case 'period':period=i;return render();
 case 'day':focusDay=param;return go('cal');
 case 'dates':case 'other':return openDialog(act==='other'?'Незавершённые реестры':'Реестры по датам',dates(act==='dates'?state.days:state.days.filter(x=>x.day!==r.day&&x.status!=='approved')),null,null,true);
 case 'latest':case 'open':case 'reload':
  setView(await D.load(act==='open'?param:act==='reload'?r?.day:'',demo));return go(act==='open'?'list':act==='latest'?'home':page);
 case 'switch':{
  const fresh=await D.load('',!demo);
  demo=!demo;sessionStorage.setItem('v2-mode',demo?'demo':'test');
  setView(fresh);return go('home');
 }
 case 'reset':return openDialog('Сбросить демонстрацию?','<p>Только вымышленные реестры в этом браузере вернутся к исходным значениям.</p>','Сбросить',async()=>{
   D.reset();setView(await D.load());period=7;focusDay='';go('home');
 });
 case 'review':return review();
 case 'vendors':return go('firm',param);
 case 'edit':return editVendor(i);
 case 'archive':return archived(param.split('_')[0],+param.split('_')[1]);
 case 'firm':return firmCard(i);
 case 'all':case 'skip':case 'none':{
  const input=$('[data-pay="'+i+'"]'),to=$('[data-to="'+i+'"]');
  input.value=act==='all'?input.dataset.full:'0,00';to.value=act==='skip'?F.slot(F.shift(r.day,1)):'';return;
 }
 case 'budget':return budgetDialog();
 case 'import':return importBox();
 case 'terms':return termsBox();
 case 'backup':return download(new Blob([JSON.stringify(F.backup(state.terms),null,2)],{type:'application/json'}),'VOLMAX-settings-test.json');
 case 'submit':case 'approve':case 'return':return decision(act);
 case 'excel':return download(F.excel(r),'TEST-Payments-'+r.day+'-v'+r.rev+'.xlsx');
 }
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('[data-do]');if(!b||busy)return;
 busy=true;try{await action(b.dataset.do)}catch(err){problem(err)}finally{busy=false}
});
document.addEventListener('input',e=>{
 if(e.target.id!=='query')return;
 search=e.target.value;
 $('#results').innerHTML=page==='firm'?firms():entries();
});
document.addEventListener('change',e=>{
 if(e.target.id==='scope')$('#log').innerHTML=timeline(e.target.value==='day'?state.events.filter(a=>a.day===r.day):state.events);
 if(e.target.id==='org'||e.target.id==='filter'){
  filter=$('#filter').value;
  org=$('#org').value===''?'':setOrgs()[+$('#org').value];
  $('#results').innerHTML=page==='firm'?firms():entries();
 }
});
async function refresh(){
 if(!state||busy||document.hidden)return;
 try{
  const before=state;
  if(await D.version(demo)===before.version||before!==state)return;
  if(modal.open||busy){stale=true;return}
  const fresh=await D.load(r?.day,demo);
  if(before!==state||modal.open||busy)return;
  setView(fresh);render();toast('Реестр обновлён');
 }catch{toast('Не удалось проверить обновления',true)}
}
async function start(){
 try{
  theme(localStorage.getItem('v2-color')||'auto');
  await D.connect();
  demo=!D.isWindows||sessionStorage.getItem('v2-mode')==='demo';
  setView(await D.load('',demo));
  render();
  setInterval(refresh,12000);
  document.addEventListener('visibilitychange',refresh);
  setInterval(()=>{if(mode==='auto')theme(mode)},60000);
 }catch(e){root.innerHTML=`<section class="panel start"><h2>Не удалось открыть реестр</h2><p>${esc(e.message)}</p></section>`}
}
start();
