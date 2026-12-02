// Never cache private financial data or API responses.
self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
const validId=value=>{const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:0};
const mobileWindows=async()=> (await self.clients.matchAll({type:'window',includeUncontrolled:true})).filter(c=>{
 const url=new URL(c.url);return url.origin===self.location.origin&&url.pathname==='/';
});
self.addEventListener('push',e=>{
 let p={};try{p=e.data.json()}catch(_){}
 const id=validId(p.id);
 e.waitUntil(Promise.all([
  self.registration.showNotification(p.title||'ВОЛМАКС Платежи',{body:p.body||'Откройте приложение для просмотра.',tag:'register-'+id+'-'+Date.now(),icon:'/icon-192.png',data:{id}}),
  mobileWindows().then(clients=>clients.forEach(c=>c.postMessage({type:'payments-refresh'}))).catch(()=>{})
 ]));
});
self.addEventListener('notificationclick',e=>{
 e.notification.close();
 const id=validId(e.notification.data?.id),path=id?'/?register='+id:'/';
 e.waitUntil((async()=>{
  for(const client of await mobileWindows()){
   try{
    // Navigate when supported so a suspended page cannot miss the notification target.
    const target=await client.navigate(path);
    if(target){await target.focus();return;}
   }catch(_){}
   try{client.postMessage({type:'payments-open-register',id});await client.focus();return;}catch(_){}
  }
  await self.clients.openWindow(path);
 })());
});
