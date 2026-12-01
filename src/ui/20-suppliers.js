function supplierBackupControls(){return '<div class="toolbar"><button class="btn" id="supplier-settings-export">Сохранить настройки</button><button class="btn" id="supplier-settings-import">Загрузить настройки</button><input id="supplier-settings-file" type="file" accept=".json,application/json" hidden></div>';}
function supplierBackup(){
 return {format:'volmax-supplier-settings-v1',settings:state.settings,priorities:readLocal('allocation-priorities',{})};
}
function parseSupplierBackup(raw){
 if(!raw||raw.format!=='volmax-supplier-settings-v1')throw Error('Это не файл настроек поставщиков');
 const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
 if(!object(raw.settings)||!object(raw.priorities))throw Error('Некорректный файл настроек');
 const settings=Object.create(null),priorities=Object.create(null);
 const validKey=k=>k.length>0&&k.length<=1000&&!['__proto__','constructor','prototype'].includes(k);
 if(Object.keys(raw.settings).length>30000||Object.keys(raw.priorities).length>30000)throw Error('Слишком много записей');
 for(const [k,v] of Object.entries(raw.settings)){
  if(!validKey(k)||!object(v)||typeof v.tracked!=='boolean'||!Number.isInteger(v.delay)||v.delay<0||v.delay>3650)throw Error('Некорректная запись поставщика');
  settings[k]={tracked:v.tracked,delay:v.delay};
 }
 for(const [k,v] of Object.entries(raw.priorities)){
  if(!validKey(k)||!['critical','normal','blocked'].includes(v))throw Error('Некорректный приоритет поставщика');
  priorities[k]=v;
 }
 if(!Object.keys(settings).length)throw Error('В файле нет настроек поставщиков');
 return {settings,priorities};
}
function exportSupplierBackup(){
 const blob=new Blob([JSON.stringify(supplierBackup(),null,2)],{type:'application/json'});
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='VOLMAX-supplier-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
async function importSupplierBackup(file){
 if(!file)return;
 try{
  if(file.size>5*1024*1024)throw Error('Файл слишком большой');
  const next=parseSupplierBackup(JSON.parse(await file.text()));
  if(!await appConfirm('Загрузить настройки '+Object.keys(next.settings).length+' пар «организация — поставщик»? Текущие настройки этих пар будут заменены. Реестры и суммы платежей не импортируются.'))return;
  const settings={...state.settings,...next.settings},priorities={...readLocal('allocation-priorities',{}),...next.priorities};
  // Missing explicit priority in the backup means normal, not a leftover priority in the destination.
  for(const k of Object.keys(next.settings))if(!Object.hasOwn(next.priorities,k))delete priorities[k];
  const oldSettings=readLocal('settings',{}),oldPriorities=readLocal('allocation-priorities',{});
  if(!saveLocal('settings',settings))return;
  if(!saveLocal('allocation-priorities',priorities)){saveLocal('settings',oldSettings);saveLocal('allocation-priorities',oldPriorities);toast('Ошибка: не удалось сохранить все настройки');return;}
  state.settings=settings;draw();toast('Настройки загружены: '+Object.keys(next.settings).length+' пар поставщиков');
 }catch(e){toast('Ошибка: '+e.message,6500);}
}
function renderSuppliers(model){if(!model)return header('Поставщики','Реестр действующих контрагентов и условия оплаты')+supplierBackupControls()+missing();
 const orgs=[...new Set(model.rows.map(r=>r.org))].sort((a,b)=>a.localeCompare(b,'ru'));
 const rs=model.rows.filter(r=>(!state.supplierOrg||r.org===state.supplierOrg)&&(!state.search||C.key(r.supplier+' '+r.org).includes(C.key(state.search))))
   .sort((a,b)=>Number(b.tracked)-Number(a.tracked)||a.org.localeCompare(b.org,'ru')||a.supplier.localeCompare(b.supplier,'ru'));
 return header('Поставщики',`Пары «организация — поставщик» из 1С: ${model.rows.length}. Действующих: ${model.active.length}.`)+
 supplierBackupControls()+`<div class="alert"><span><b>Настройки индивидуальны:</b> галочка «Учитывать» включает поставщика в платёжный расчёт, отсрочка задаётся в календарных днях. Одинаковые названия поставщика по разным организациям не объединяются.</span></div>
 <div class="toolbar"><div class="field"><label>Найти поставщика</label><input id="supplier-search" class="control search" value="${esc(state.search)}" placeholder="Название поставщика"></div><div class="field"><label>Наша организация</label><select class="control" id="supplier-org"><option value="">Все организации</option>${orgs.map(o=>`<option value="${esc(o)}" ${o===state.supplierOrg?'selected':''}>${esc(o)}</option>`).join('')}</select></div></div>
 <div class="card"><div class="table-scroll"><table><thead><tr><th>Учитывать</th><th>Наша организация</th><th>Поставщик</th><th class="right">Долг по 1С</th><th>Отсрочка, дн.</th><th>Статус</th></tr></thead><tbody>
 ${rs.map(r=>`<tr><td><input class="switch" type="checkbox" data-tracked="${esc(r.key)}" ${r.tracked?'checked':''} aria-label="Учитывать ${esc(r.supplier)}"></td><td class="muted">${esc(r.org)}</td><td class="name">${esc(r.supplier)}</td><td class="right amount">${rub(r.debtCents)}</td><td><input class="control small" style="width:94px" type="number" min="0" max="3650" step="1" data-delay="${esc(r.key)}" value="${r.delay}"></td><td>${r.tracked?'<span class="badge badge-good">Учитывается</span>':'<span class="badge badge-neutral">Исключён</span>'}</td></tr>`).join('')}
 </tbody></table></div><div class="filterNote">Показано ${rs.length} из ${model.rows.length} · Справочник хранится в браузере.</div></div>`;}
