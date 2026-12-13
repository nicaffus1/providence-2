const CACHE='providence-2-preferences-v250';const ASSETS=['./','./index.html','./transparent-logo.js','./assets/dove-source.jpg','./styles.css?v=p2prayer150','./app.js?v=p2preferences250','./features.css?v=p2preferences250','./bulletin.js?v=243','./resource-hub.js?v=170','./answered-prayers.js?v=150','./member-directory.js?v=188','./help-board.js?v=250','./business-meetings.js?v=243','./care-board.js','./manifest.webmanifest?v=dark137','./assets/icon-180-dark.png','./assets/icon-192-dark.png','./assets/icon-512-dark.png','./firebase.js','./connect.js?v=238','./automation-config.js', './automation-config.js?v=207','./ministry-permissions.js','./group-access.js','./group-requests.js?v=236','./unified-admin.js?v=239','./ministry-client.js','./ministry-admin.js','./calendar-admin.js?v=249','./event-needs-editor.js?v=249','./church-workflows.js','./church-workflows.js?v=235','./church-workflows.js?v=246','./church-schedule.js?v=246','./my-providence.js?v=239','./assignment-alert.js','./admin-automations.js?v=244','./serving-roles.js?v=247','./workflow-client.js?v=239','./prayer.js?v=243','./serve.js?v=250','./nursery.js?v=250','./sunday-roster.js?v=250','./home-updates.js?v=249','./member-admin.js?v=239','./notifications.js?v=237','./push-client.js?v=211','./push-config.js','./push-sender-config.js','./verse-of-day.js','./facebook-posts.js?v=200'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('providence-2-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request).then(r=>r||((e.request.mode==='navigate')?caches.match('./index.html'):undefined))))});
/* Push notifications arrive even if the PMBC tab is closed. The server sends
   data-only Firebase Cloud Messaging payloads, so this worker displays each alert. */
self.addEventListener('push',event=>{
 let payload={};
 try{payload=event.data?.json()||{};}catch{return;}
 const data=payload.data||payload;
 const title=String(data.title||payload.notification?.title||"PMBC").slice(0,100);
 const body=String(data.body||payload.notification?.body||"You have a church notification.").slice(0,500);
 const raw=String(data.url||'./#notifications');
 const url=new URL(raw,self.registration.scope);
 const base=new URL(self.registration.scope);
 if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
 event.waitUntil(self.registration.showNotification(title,{
  body,icon:'./assets/icon-192.png',badge:'./assets/icon-192.png',
  tag:'pmbc-'+String(data.notificationId||Date.now()),
  data:{url:url.href}
 }));
});
self.addEventListener('notificationclick',event=>{
 event.notification.close();
 const requested=event.notification.data?.url||self.registration.scope+'#notifications';
 const url=new URL(requested,self.registration.scope);
 const base=new URL(self.registration.scope);
 if(url.origin!==base.origin||!url.pathname.startsWith(base.pathname))return;
 event.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(async windows=>{
  const existing=windows.find(c=>c.url.startsWith(base.href));
  const route=url.hash.slice(1)||'notifications';
  const launch=new URL(url.href);launch.searchParams.set('notificationRoute',route);
  if(existing){try{
   const focused=await existing.focus()||existing;
   const acknowledged=await new Promise(resolve=>{const channel=new MessageChannel();const finish=value=>{clearTimeout(timer);channel.port1.close();resolve(value);};const timer=setTimeout(()=>finish(false),900);channel.port1.onmessage=e=>finish(e.data==='handled');try{focused.postMessage({type:'PROVIDENCE_NOTIFICATION_ROUTE',route},[channel.port2]);}catch{finish(false);}});
   if(acknowledged)return;
   const navigated=await focused.navigate(launch.href);if(navigated){await navigated.focus();return;}
  }catch{}}
 
  return clients.openWindow(launch.href);
 }));
});
