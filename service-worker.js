const CACHE='providence-2-directory-v175';const ASSETS=['./','./index.html','./transparent-logo.js','./assets/dove-source.jpg','./styles.css?v=p2prayer150','./app.js?v=p2directory175','./features.css?v=p2directory174','./bulletin.js?v=118','./resource-hub.js?v=170','./answered-prayers.js?v=150','./member-directory.js?v=175','./help-board.js?v=166','./business-meetings.js?v=167','./care-board.js','./manifest.webmanifest?v=dark137','./assets/icon-180-dark.png','./assets/icon-192-dark.png','./assets/icon-512-dark.png','./firebase.js','./connect.js?v=174','./automation-config.js','./ministry-permissions.js','./group-access.js','./group-requests.js?v=173','./unified-admin.js?v=174','./ministry-client.js','./ministry-admin.js','./calendar-admin.js?v=151','./event-needs-editor.js?v=144','./church-workflows.js','./church-workflows.js?v=145','./church-schedule.js?v=p2account162','./my-providence.js?v=166','./assignment-alert.js','./admin-automations.js','./prayer.js?v=156','./serve.js?v=p2serve166','./nursery.js?v=131','./sunday-roster.js?v=157','./home-updates.js?v=149','./member-admin.js?v=174','./notifications.js?v=157','./push-client.js?v=152','./push-config.js','./push-sender-config.js','./videos.js?v=111','./sermon-manager.js?v=111','./verse-of-day.js','./facebook-posts.js?v=112'];self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)).then(()=>self.skipWaiting())));self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('providence-2-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));self.addEventListener('fetch',e=>{if(e.request.method!=='GET'||!e.request.url.startsWith(self.registration.scope))return;e.respondWith(fetch(e.request).then(r=>{if(r.ok){const copy=r.clone();caches.open(CACHE).then(c=>c.put(e.request,copy))}return r}).catch(()=>caches.match(e.request).then(r=>r||((e.request.mode==='navigate')?caches.match('./index.html'):undefined))))});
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
  if(existing){await existing.navigate(url.href);return existing.focus();}
  return clients.openWindow(url.href);
 }));
});
