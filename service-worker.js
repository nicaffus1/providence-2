const CACHE='providence-2-simple-v302';const ASSETS=['./refresh.css?v=302','./staff.js?v=289','./need-categories.js?v=268','./','./index.html','./transparent-logo.js','./assets/dove-source.jpg','./styles.css?v=p2prayer150','./app.js?v=p2simple302','./features.css?v=p2simple301','./bulletin.js?v=243','./resource-hub.js?v=170','./answered-prayers.js?v=150','./member-directory.js?v=294','./help-board.js?v=285','./business-meetings.js?v=270','./care-board.js','./manifest.webmanifest?v=dark137','./assets/icon-180-dark.png','./assets/icon-192-dark.png','./assets/icon-512-dark.png','./firebase.js','./connect.js?v=287','./automation-config.js', './automation-config.js?v=207','./automation-config.js?v=262','./ministry-permissions.js','./group-access.js','./group-requests.js?v=236','./unified-admin.js?v=239','./ministry-client.js','./ministry-admin.js','./calendar-admin.js?v=285','./event-needs-editor.js?v=268','./church-workflows.js','./church-workflows.js?v=235','./church-workflows.js?v=246','./church-workflows.js?v=301','./church-schedule.js?v=301','./my-providence.js?v=295','./assignment-alert.js','./admin-automations.js?v=301','./serving-roles.js?v=285','./workflow-client.js?v=264','./prayer.js?v=274','./serve.js?v=301','./nursery.js?v=301','./sunday-roster.js?v=275','./home-updates.js?v=268','./member-admin.js?v=301','./notifications.js?v=295','./push-client.js?v=211','./push-config.js','./push-sender-config.js','./verse-of-day.js','./facebook-posts.js?v=200'];const BUILD="302";
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS.map(url=>new Request(url,{cache:"reload"})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith("providence-2-")&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim();const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});for(const client of windows)client.postMessage({type:"PROVIDENCE_BUILD",version:BUILD});})()));
self.addEventListener("message",e=>{if(e.data?.type==="PROVIDENCE_BUILD_QUERY")e.source?.postMessage({type:"PROVIDENCE_BUILD",version:BUILD});});
self.addEventListener('fetch',e=>{const req=e.request;if(req.method!=="GET"||!req.url.startsWith(self.registration.scope))return;const url=new URL(req.url);if(url.pathname.endsWith("/version.json")){e.respondWith(fetch(req,{cache:"no-store"}));return;}e.respondWith((async()=>{const cache=await caches.open(CACHE);try{const r=await fetch(req,{cache:req.mode==="navigate"||/\.(?:js|css|html)$/.test(url.pathname)?"no-cache":"default"});if(r.ok)await cache.put(req,r.clone());return r;}catch{return await cache.match(req)|| (req.mode==="navigate"?await cache.match("./index.html"):undefined)||Response.error();}})());});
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
