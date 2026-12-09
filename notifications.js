// PMBC Notifications — in-app inbox and administrator notices.
// Device push delivery and scheduled reminder jobs require a trusted backend.
import {noticeRoute} from "./church-workflows.js";
import { auth,db } from "./firebase.js";
import { PUSH_SENDER_URL } from "./push-sender-config.js";
import { enablePush,pushSupport,mountPushPreferences } from "./push-client.js?v=152";
import { mountSubstitutePreferences } from "./sunday-roster.js?v=157";
let stopPreferences=()=>{};
let settingsMounted=false;
import {
 collection,doc,addDoc,setDoc,onSnapshot,serverTimestamp,updateDoc,query,where
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let root=null,uid="",admin=false,approved=false,seq=0,stops=[];
let notices=new Map(),reads=new Map(),streams=new Map(),message="",error=false,waiting=false;
let deviceToken="";
let inboxFilter="all";
let renderFrame=0,visibleLimit=40;
function scheduleRender(){if(renderFrame)return;const token=seq;renderFrame=requestAnimationFrame(()=>{renderFrame=0;if(token===seq&&root?.isConnected)render();});}
const senderConfigured=()=>/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\/?$/i.test(PUSH_SENDER_URL.trim());
export async function sendPhonePush(id){
 if(!auth.currentUser)throw Error("An approved administrator must be signed in.");
 if(!senderConfigured())throw Error("Phone sender is not connected yet. Follow PUSH_SENDER_SETUP.md to deploy it.");
 const idToken=await auth.currentUser.getIdToken();
 let offset=0,sent=0,failed=0,total=0,attempts=0;
 do{
  const res=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/send",{
   method:"POST",headers:{"Authorization":"Bearer "+idToken,"content-type":"application/json"},
   body:JSON.stringify({notificationId:id,offset})
  });
  const data=await res.json().catch(()=>({}));
  if(!res.ok)throw Error(data.error||"Phone sender request failed ("+res.status+").");
  sent+=Number(data.sent||0);failed+=Number(data.failed||0);total=Number(data.total||0);
  if(data.done||data.nextOffset==null)break;
  if(++attempts>=20)throw Error("Too many delivery batches.");
  offset=data.nextOffset;
 }while(true);
 return {sent,failed,total};
}
async function sendExisting(id){
 if(waiting||!admin)return;
 waiting=true;
 try{
  const report=await sendPhonePush(id);
  setMessage("Phone delivery requested: "+report.sent+" accepted, "+report.failed+" failed of "+report.total+" registered devices.");
 }catch(e){setMessage("Phone alert not completed: "+(e.message||"Unknown error"),true);}
 finally{waiting=false;}
}

const labels={general:"General",event:"Event",prayer:"Prayer",serve:"Serve",admin:"Administration"};
function visibleRecords(){
 const merged=new Map();
 for(const stream of streams.values())for(const [id,item] of stream)merged.set(id,item);
 notices=merged;
 return [...merged.entries()].filter(([,v])=>v.active!==false&&v.kind!=="connect"&&v.audience!=="connect")
  .sort((a,b)=>(b[1].createdAt?.toMillis?.()||0)-(a[1].createdAt?.toMillis?.()||0));
}
function render(){
 if(!root?.isConnected)return;
 const list=root.querySelector("#notification-items");
 if(!list)return;
 const items=visibleRecords();
 const unread=items.filter(([id])=>!reads.has(id)).length;
 const count=root.querySelector("#notificationCount");if(count)count.textContent=unread?unread+" unread":"All caught up";
 root.querySelectorAll("[data-notification-filter]").forEach(b=>{let active=b.dataset.notificationFilter===inboxFilter;b.classList.toggle("selected",active);b.setAttribute("aria-pressed",String(active));});
 const showing=inboxFilter==="unread"?items.filter(([id])=>!reads.has(id)):items;
 const shapes={prayer:'<path d="M20.8 8.6c0 4.7-8.8 9.4-8.8 9.4s-8.8-4.7-8.8-9.4a4.6 4.6 0 0 1 8.8-1.9 4.6 4.6 0 0 1 8.8 1.9Z"/>',serve:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',event:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/>',admin:'<circle cx="10" cy="8" r="3.5"/><path d="M3 20v-2a7 7 0 0 1 14 0v2m2-13v6m-3-3h6"/>',general:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9ZM10 21h4"/>'};
 const svg=(p)=>'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>';
 let previous="";
 list.innerHTML=showing.length?showing.slice(0,visibleLimit).map(([id,n])=>{const read=reads.has(id),route=noticeRoute(n),date=n.createdAt?.toDate?.(),today=new Date(),day=date&&date.toDateString()===today.toDateString()?"Today":date?date.toLocaleDateString(undefined,{month:"long",day:"numeric",year:date.getFullYear()===today.getFullYear()?undefined:"numeric"}):"Earlier";const heading=day!==previous?'<h3 class="activity-day">'+esc(day)+'</h3>':"";previous=day;
 const body=String(n.body||"").replace(/https:\/\/nicaffus1\.github\.io\/(?:pmbc|providence-2)\/#serve\?section=nursery&month=\d{4}-(?:0[1-9]|1[0-2])/g,"").trim();
 const content='<span class="activity-avatar activity-'+esc(n.kind||"general")+'">'+svg(shapes[n.kind]||shapes.general)+'</span><span class="activity-copy"><strong>'+esc(n.title)+'</strong><span>'+esc(body)+'</span><small>'+esc(date?date.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"}):"")+'</small></span>'+(!read?'<span class="activity-unread" aria-label="Unread"></span>':'')+(route?'<span class="activity-chevron" aria-hidden="true">›</span>':'');
 return heading+'<article class="activity-entry '+(read?"read":"unread")+'">'+(route?'<a class="activity-row" href="#'+esc(route)+'" data-activity-open="'+esc(id)+'">'+content+'</a>':'<button class="activity-row" type="button" data-activity-open="'+esc(id)+'">'+content+'</button>')+(admin||!read?'<details class="activity-options"><summary aria-label="Activity options">⋯</summary>'+(!read?'<button type="button" data-mark-read="'+esc(id)+'">Mark as read</button>':'')+(admin?'<button type="button" data-notification-remove="'+esc(id)+'">Remove</button>':'')+'</details>':'')+'</article>';
 }).join("")+(showing.length>visibleLimit?'<button type="button" class="button outline" data-activity-more>Show more activity</button>':""):'<div class="activity-empty">'+svg(shapes.general)+'<strong>'+(inboxFilter==="unread"?"You’re caught up":"No activity yet")+'</strong><p>Church updates will appear here.</p></div>';
 const badge=document.querySelector("#notificationBell .notification-dot");
 if(badge)badge.hidden=unread===0;
 const box=root.querySelector("#notificationMessage");
 if(box){box.textContent=message;box.className=error?"error":"notice";box.hidden=!message;}
}
function setMessage(value,isError=false){message=value;error=isError;render();}
function allowedTab(tab){return ["home","prayer","serve","more","account"].includes(tab);}
async function submit(event){
 event.preventDefault();if(!admin||waiting)return;
 const f=event.target, title=String(f.elements.namedItem("title").value).trim();
 const body=String(f.elements.namedItem("body").value).trim();
 const audience=f.elements.namedItem("audience").value;
 const kind=f.elements.namedItem("kind").value;
 const linkTab=f.elements.namedItem("linkTab").value;
 if(title.length<2||title.length>100||body.length<3||body.length>500||
 !["members","admins"].includes(audience)||!Object.hasOwn(labels,kind)||
 (linkTab&&!allowedTab(linkTab))){setMessage("Please check the notification details.",true);return;}
 if(kind==="prayer"&&audience==="members"&&!window.confirm(
  "Do not include private prayer details in a church-wide notification. Continue?"
 ))return;
 const btn=f.querySelector('[type="submit"]');waiting=true;btn.disabled=true;
 try{
  const newNotice=await addDoc(collection(db,"notifications"),{
   title,body,audience,kind,linkTab,active:true,createdBy:uid,createdAt:serverTimestamp()
  });
  f.reset();f.closest("details").open=false;
  if(senderConfigured()){
   try{
    const report=await sendPhonePush(newNotice.id);
    setMessage("Notification sent. "+report.sent+" phone"+(report.sent===1?"":"s")+" accepted the alert"+(report.failed?"; "+report.failed+" failed":"")+".");
   }catch(pushError){
    setMessage("Saved to inbox, but phone delivery didn't finish: "+pushError.message,true);
   }
  }else setMessage("Saved to inbox. Phone alerts are not connected yet; configure your Cloudflare Worker.");
 }catch(e){setMessage("Could not publish notification ("+(e.code||"error")+"). Publish the updated Firebase rules.",true);}
 finally{waiting=false;if(btn.isConnected)btn.disabled=false;}
}
async function markRead(id){
 const marker=seq;
 if(!approved||waiting||!notices.has(id)||reads.has(id))return;
 waiting=true;
 try{
  await setDoc(doc(db,"users",uid,"notificationReads",id),{readAt:serverTimestamp()});
  if(marker===seq){reads.set(id,true);scheduleRender();}
 }catch(e){if(marker===seq)setMessage("Could not mark notification as read ("+(e.code||"error")+").",true);}
 finally{if(marker===seq)waiting=false;}
}
async function remove(id){
 if(!admin||waiting||!notices.has(id))return;
 if(!window.confirm("Remove this notification from active inboxes?"))return;
 waiting=true;
 try{
  await updateDoc(doc(db,"notifications",id),{active:false});
  setMessage("Notification removed from inboxes.");
 }catch(e){setMessage("Could not remove notification ("+(e.code||"error")+").",true);}
 finally{waiting=false;}
}
async function registerDevice(){
 const btn=root?.querySelector("#enablePush");
 if(!btn||waiting||!approved)return;
 waiting=true;btn.disabled=true;
 try{
  const result=await enablePush(uid);
  deviceToken=result.token;
  const panel=root?.querySelector("#pushTokenPanel");
  if(panel)panel.hidden=false;
  const tokenField=root?.querySelector("#pushDeviceToken");
  if(tokenField)tokenField.value=deviceToken;
  const status=root?.querySelector("#pushSetupStatus");if(status)status.textContent="Phone alerts are enabled on this device.";
  if(btn)btn.textContent="Refresh phone alerts";
  setMessage("Phone alerts are enabled on this device.");
 }
 catch(e){setMessage(e.message||"Unable to register for phone alerts.",true);}
 finally{waiting=false;if(btn.isConnected)btn.disabled=false;}
}
function checkPushSupport(){
 const current=seq;
 pushSupport().then(result=>{
  if(current!==seq||!root)return;
  const status=root.querySelector("#pushSetupStatus");
  if(status)status.textContent=result.reason;
  const btn=root.querySelector("#enablePush");
  if(btn){btn.disabled=!result.ready;btn.textContent=Notification.permission==="granted"?"Refresh phone alerts":"Enable phone alerts on this device";}
 }).catch(()=>{});
}
function click(event){
 if(event.target.closest("[data-activity-more]")){visibleLimit+=40;render();return;}
 const open=event.target.closest('[data-activity-open]');if(open){const id=open.dataset.activityOpen;if(!reads.has(id))markRead(id);return;}
 const tab=event.target.closest("[data-notification-panel]");if(tab){const serve=tab.dataset.notificationPanel==="alerts";root.querySelector("#notification-inbox-panel").hidden=serve;root.querySelector("#notification-serve-panel").hidden=!serve;root.querySelectorAll("[data-notification-panel]").forEach(b=>b.setAttribute("aria-pressed",String(b===tab)));return;}
 const filter=event.target.closest("[data-notification-filter]");if(filter){inboxFilter=filter.dataset.notificationFilter;visibleLimit=40;render();return;}
 const phone=event.target.closest("[data-notification-send]");
 if(phone){sendExisting(phone.dataset.notificationSend);return;}
 if(event.target.closest("#enablePush")){registerDevice();return;}
 if(event.target.closest("#copyPushToken")){
  const value=root?.querySelector("#pushDeviceToken")?.value;
  if(!value)return;
  navigator.clipboard.writeText(value).then(()=>setMessage("Device token copied. Paste it into Firebase Messaging > Send test message."))
    .catch(()=>setMessage("Could not copy automatically. Select and copy the token from the field.",true));
  return;
 }
 const read=event.target.closest("[data-mark-read]");
 if(read){markRead(read.dataset.markRead);return;}
 const removeBtn=event.target.closest("[data-notification-remove]");
 if(removeBtn){remove(removeBtn.dataset.notificationRemove);return;}
 const go=event.target.closest("[data-notification-tab]");
 if(go&&allowedTab(go.dataset.notificationTab))window.location.hash=go.dataset.notificationTab==="account"&&admin?"account?review=membership":go.dataset.notificationTab;
}
export function unmountNotifications(){
 if(root){const dialog=root.querySelector(".activity-volunteer-dialog");if(dialog?.open)dialog.close();root.removeEventListener("click",click);root.querySelector("#notificationForm")?.removeEventListener("submit",submit);}
 stopPreferences();stopPreferences=()=>{};settingsMounted=false;
 if(renderFrame){cancelAnimationFrame(renderFrame);renderFrame=0;}visibleLimit=40;
 seq++;
 for(const stop of stops){try{stop();}catch{}}
 stops=[];root=null;uid="";approved=false;admin=false;notices=new Map();reads=new Map();
 streams=new Map();message="";error=false;waiting=false;deviceToken="";inboxFilter="all";
}
export function mountNotifications(container,user,profile){
 unmountNotifications();root=container;uid=user?.uid||"";
 approved=Boolean(uid&&profile?.status==="approved");
 admin=approved&&profile.role==="admin";
 if(!root)return;
 if(!approved){
  root.innerHTML='<span class="eyebrow">PMBC Community</span><h1>Activity</h1>'+
   '<p class="notice">Sign in with an approved church account to see church activity.</p>';
  return;
 }
 root.classList.add("p2-activity");
 root.innerHTML='<div class="activity-heading"><h1>Activity</h1></div>'+
  '<section class="activity-alert-card"><div class="notification-phone-setting" id="notification-push"><label class="theme-toggle-row"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/></svg><span><strong>Phone Alerts</strong><small class="section-note" role="status">Checking this device…</small></span><input type="checkbox" role="switch" disabled aria-label="Phone alerts"></label></div><button type="button" class="activity-volunteer-button" data-open-volunteer><span>Volunteer Alerts</span><span aria-hidden="true">›</span></button></section><dialog class="activity-volunteer-dialog" aria-labelledby="volunteerDialogTitle"><div class="activity-dialog-heading"><h2 id="volunteerDialogTitle">Volunteer Alerts</h2><button type="button" data-close-volunteer aria-label="Close volunteer alerts">×</button></div><div class="activity-dialog-body" id="substitute-preferences"></div></dialog><div id="notification-inbox-panel">'+
  '<div id="notificationMessage" hidden></div>'+
  '<section class="notification-inbox-section"><div class="notification-inbox-heading"><div><p id="notificationCount" class="section-note">Loading…</p></div>'+
  '<div class="notification-filter" role="group" aria-label="Filter notifications">'+
  '<button type="button" class="selected" data-notification-filter="all" aria-pressed="true">All</button>'+
  '<button type="button" data-notification-filter="unread" aria-pressed="false">Unread</button></div></div>'+
  '<div id="notification-items" aria-live="polite"><p class="muted">Loading activity…</p></div></section></div>';
 const target=root,dialog=target.querySelector(".activity-volunteer-dialog"),opener=target.querySelector("[data-open-volunteer]");
 const openVolunteer=()=>{if(!target.isConnected||dialog.open)return;dialog.showModal();if(!settingsMounted){settingsMounted=true;stopPreferences=mountSubstitutePreferences(target.querySelector("#substitute-preferences"),user,profile)||(()=>{});}};
 opener.addEventListener("click",openVolunteer);
 dialog.querySelector("[data-close-volunteer]").addEventListener("click",()=>dialog.close());
 dialog.addEventListener("close",()=>{if(target.isConnected)opener.focus();});
 dialog.addEventListener("click",e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();}});
 root.addEventListener("click",click);
 const settingsToken=seq;
 requestAnimationFrame(()=>{if(settingsToken===seq&&target.isConnected)mountPushPreferences(target.querySelector("#notification-push"),user,profile);});
 if(["serve","alerts"].includes(new URLSearchParams(location.hash.split("?")[1]||"").get("panel")))openVolunteer();
 root.querySelector("#notificationForm")?.addEventListener("submit",submit);
 const token=seq;
 const jobs=admin?[["all",query(collection(db,"notifications"),where("audience","in",["members","admins","targeted","person"]))],["targeted",query(collection(db,"notifications"),where("recipientIds","array-contains",uid))]]:
  [["members",query(collection(db,"notifications"),where("audience","==","members"))],
   ["targeted",query(collection(db,"notifications"),where("recipientIds","array-contains",uid))],
   ["personal",query(collection(db,"notifications"),where("recipientId","==",uid))]];
 for(const [key,ref] of jobs){
  stops.push(onSnapshot(ref,snap=>{
   if(token!==seq)return;
   streams.set(key,new Map(snap.docs.map(d=>[d.id,{id:d.id,...d.data()}])));
   scheduleRender();
  },e=>{if(token===seq)setMessage("Could not load notifications ("+(e.code||"error")+").",true);}));
 }
 stops.push(onSnapshot(collection(db,"users",uid,"notificationReads"),snap=>{
  if(token!==seq)return;
  reads=new Map(snap.docs.map(d=>[d.id,d.data()]));scheduleRender();
 },e=>{if(token===seq)setMessage("Could not load read status ("+(e.code||"error")+").",true);}));
}
