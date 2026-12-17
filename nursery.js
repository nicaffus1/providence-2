import {workflowCall} from "./workflow-client.js?v=264";
import {nurserySignupOpen} from "./automation-config.js";
import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {db} from "./firebase.js";
import {allowed,canManageSlot} from "./ministry-permissions.js";
import {ministryMembers,ministryGroups,ministryMessage,unifiedGroups} from "./ministry-client.js";
import {sendPhonePush} from "./notifications.js?v=131";
import {collection,doc,onSnapshot,runTransaction,getDocs,query,where,addDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const key=d=>d.toISOString().slice(0,10);
function today(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());const g=t=>p.find(x=>x.type===t).value;return g("year")+"-"+g("month")+"-"+g("day");}
export function monthSundays(month){const d=new Date(month+"-01T12:00:00Z");d.setUTCDate(1+(7-d.getUTCDay())%7);const dates=[];while(key(d).slice(0,7)===month){dates.push(key(d));d.setUTCDate(d.getUTCDate()+7);}return dates;}
export function defaultNurseryMonth(day=today()){const current=day.slice(0,7);const sundays=monthSundays(current);if(day<=sundays[sundays.length-1])return current;const d=new Date(current+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return key(d).slice(0,7);}
const kinds=[["nursery","Nursery"],["cc","Children’s Church"]];
const kindsFor=date=>Number(date.slice(8,10))<=7?kinds:kinds.slice(0,1);
export const monthlySlots=month=>monthSundays(month).flatMap(d=>kindsFor(d).map(([k])=>d+"_"+k));
export function mountNursery(root,user,profile){
 if(!root||profile?.status!=="approved")return ()=>{};
 const fullAdmin=profile.role==="admin",admin=allowed(profile,"nursery")||allowed(profile,"cc"), params=new URLSearchParams(location.hash.split("?")[1]||""), incoming=params.get("month");
 const scope=allowed(profile,params.get("scope"))&&["nursery","cc"].includes(params.get("scope"))?params.get("scope"):allowed(profile,"nursery")?"nursery":"cc";
 const canManage=id=>canManageSlot(profile,id);
 let followingDefault=!/^\d{4}-(0[1-9]|1[0-2])$/.test(incoming||"");
 let month=followingDefault?defaultNurseryMonth():incoming;
 let disposed=false,stop=()=>{},generation=0,loaded=false,data={},busy=false,message="",members=[],groupList=[],expanded="",selectedGroup="",audienceReady=false,pending=new Map(),history=new Map(),requestStatus="Checking your requests…",requestsReady=false,requestLoading=false,scheduleError=false;
 async function refreshRequests(){if(requestLoading||disposed)return;requestLoading=true;try{const result=await workflowCall("/nursery-requests",{action:"list"});if(disposed)return;pending=new Map(result.requests.map(x=>[x.slot,x.id]));history=new Map((result.history||result.requests).map(x=>[x.slot,x.status||"pending"]));requestsReady=true;requestStatus="";}catch(e){requestsReady=false;requestStatus="Unable to check serving requests: "+e.message;}finally{requestLoading=false;if(!disposed)draw();}}
 const ref=(m=month)=>doc(db,"nurseryMonths",m);
 const slotKey=(date,kind)=>date+"_"+kind;
 const title=()=>new Date(month+"-01T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
 const link=()=>location.origin+location.pathname+"#serve?section=nursery&month="+month;
 const upcoming=()=>{const d=new Date(today().slice(0,7)+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return key(d).slice(0,7);};
 const shareText=()=> "Please sign up to help with "+(fullAdmin?"Nursery & Children’s Church":scope==="cc"?"Children’s Church":"Nursery")+" for "+title()+" at Providence. Choose an open Sunday here: "+link();
 const opts=uid=>'<option value="">Choose member</option>'+members.map(m=>'<option value="'+esc(m.id)+'" '+(uid===m.id?"selected":"")+'>'+esc(m.name)+'</option>').join("");
 function invitationPanel(){
  const scopes=["nursery","cc"].filter(k=>allowed(profile,k)),published=scopes.some(k=>nurserySignupOpen(data,"_"+k));
  const disabled=busy?'disabled':'';
  const openCount=monthlySlots(month).filter(id=>canManage(id)&&nurserySignupOpen(data,id)&&id.slice(0,10)>=today()&&!data.slots?.[id]?.uid).length;
  const upcomingCount=monthlySlots(month).filter(id=>canManage(id)&&nurserySignupOpen(data,id)&&id.slice(0,10)>=today()).length;
  return '<section class="nursery-admin nursery-invitation" aria-label="Volunteer invitations"><div class="nursery-admin-heading"><h3>Invite Volunteers</h3>'+(published?'<span class="nursery-signup-state is-open">Signups open</span>':'')+'</div><p class="section-note">'+(published?(upcomingCount?(openCount?openCount+' upcoming '+(openCount===1?'spot needs':'spots need')+' a volunteer.':'All upcoming spots are filled.'):'This month’s services have ended.'):'Open this month’s signup so members can choose available dates.')+'</p>'+
  scopes.map(k=>{const label=k==="cc"?"Children’s Church":"Nursery",open=nurserySignupOpen(data,"_"+k),future=monthlySlots(month).some(id=>id.endsWith("_"+k)&&id.slice(0,10)>=today());return '<div class="nursery-scope-state"><span><strong>'+label+'</strong><small>'+(open?"Signups open":future?"Signups closed":"Services ended")+'</small></span>'+(!open&&future?'<button type="button" class="button outline" data-publish="'+k+'" '+disabled+'>Open signups</button>':"")+'</div>';}).join("")+
  (published&&upcomingCount?'<p class="section-note">Invitations go only to members who selected the relevant serving interests.</p><button type="button" class="button nursery-invite-primary" data-notify '+(busy?'disabled':'')+'>Send Push Notification</button><div class="nursery-invite-secondary"><button type="button" class="button outline" data-text '+disabled+'>Send Text</button><button type="button" class="button outline" data-copy '+disabled+'>Copy Invitation</button></div>':'')+
  (message?'<p class="nursery-invite-feedback section-note" role="status">'+esc(message)+'</p>':"")+'</section>';
 }
 function draw(){
  if(disposed)return;
  const slots=data.slots||{},dates=monthSundays(month),published=monthlySlots(month).some(id=>nurserySignupOpen(data,id));
  const legacy=Object.entries(slots).filter(([id])=>!monthlySlots(month).includes(id));
  const filled=dates.reduce((n,d)=>n+kindsFor(d).filter(([k])=>slots[slotKey(d,k)]?.uid).length,0);
  root.innerHTML='<section class="card nursery-card"><header class="serve-common-heading"><h2>Nursery &amp; Children’s Church</h2></header><div class="nursery-month-nav"><button type="button" data-month="-1" aria-label="Previous month">‹</button><h3>'+esc(title())+'</h3><button type="button" data-month="1" aria-label="Next month">›</button></div>'+(admin?'<button type="button" class="nursery-next" data-next>Plan next month</button>':"")+'<p class="section-note nursery-month-summary">'+(loaded?(published?filled+' of '+monthlySlots(month).length+' spots filled · '+(data.published===true?"Both signups open":"Partial signups open"):admin?"Draft · not open for signup":"Signups are not open for this month."):"Loading schedule…")+'</p>'+(message&&!(admin&&loaded)?'<p class="section-note" role="status">'+esc(message)+'</p>':"")+
  (requestStatus?'<p class="section-note" role="status">'+esc(requestStatus)+'</p>'+(!requestLoading&&!requestsReady?'<button type="button" class="button outline" data-retry-requests>Retry request check</button>':""):"")+(scheduleError?'<button type="button" class="button outline" data-retry-schedule>Retry schedule</button>':"")+(admin?'<a class="workflow-row" href="#admin">Review pending serving requests ›</a>':"")+(loaded&&(published||admin||filled)?dates.map(date=>'<div class="nursery-date"><h3>'+esc(new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"}))+'</h3>'+kindsFor(date).map(([kind,label])=>{const id=slotKey(date,kind),published=nurserySignupOpen(data,id),p=slots[id],mine=p?.uid===user.uid,past=date<today(),requested=pending.has(id),decision=history.get(id),slotStatus=p?.uid?p.name||"Assigned":past?"Service ended":!published?"Requests not open":requested?"Request pending approval":decision==="declined"?"Previous request declined · open again":requestsReady||canManage(id)?"Open spot":"Checking availability";return '<div class="nursery-slot"><div><strong>'+label+'</strong><small>'+esc(slotStatus)+'</small>'+(mine?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>Your assignment</span>':"")+'</div><div class="nursery-slot-actions">'+(p?.uid?'<span class="nursery-filled">Filled</span>':"")+(published&&!past&&requested&&!mine?'<button type="button" data-action="withdraw" data-slot="'+esc(id)+'" '+(busy?"disabled":"")+'>Withdraw request</button>':"")+(published&&!past&&(!requested||mine)&&(!p?.uid||mine)?'<button type="button" aria-label="'+(mine?"Cancel signup for ":canManage(id)?"Sign up for ":"Request to serve in ")+esc(label)+" on "+esc(date)+'" data-slot="'+esc(id)+'" data-action="'+(mine?"cancel":"join")+'" '+(busy||(!mine&&!canManage(id)&&!requestsReady)?"disabled":"")+'>'+(mine?"Cancel":canManage(id)?"Sign up":"Request to serve")+'</button>':"")+(canManage(id)?'<button type="button" data-manage="'+esc(id)+'" aria-expanded="'+(expanded===id)+'">Manage</button>':"")+'</div></div>'+(canManage(id)&&expanded===id?'<div class="nursery-manage"><select class="field" data-assignee="'+esc(id)+'">'+opts(p?.uid)+'</select><button type="button" data-assign="'+esc(id)+'" '+(busy?"disabled":"")+'>Assign</button>'+(p?.uid?'<button type="button" data-clear="'+esc(id)+'" '+(busy?"disabled":"")+'>Clear</button>':"")+'</div>':"");}).join("")+'</div>').join(""):"")+
  (admin&&legacy.length?'<details><summary>Previous extra Children’s Church assignments</summary>'+legacy.map(([id,p])=>'<p>'+esc(id.slice(0,10))+' · '+esc(p.name)+'</p>').join("")+'</details>':"")+
  (admin&&loaded?invitationPanel()+'<a class="workflow-row" href="#admin-groups">Manage Groups ›</a>':"")+'</section>';
 }
 function watch(){stop();const token=++generation;loaded=false;scheduleError=false;data={};expanded="";message="";draw();stop=onSnapshot(ref(),s=>{if(disposed||token!==generation)return;data=s.data()||{};loaded=true;scheduleError=false;draw();if(requestsReady&&!busy)void refreshRequests();},()=>{if(token!==generation)return;scheduleError=true;message="Unable to load monthly schedule.";draw();});}
 async function run(fn){if(busy)return;busy=true;message="";draw();try{await fn();}catch(e){message=e.message||"Could not complete action.";}finally{busy=false;draw();}}
 const change=e=>{if(e.target.hasAttribute("data-audience"))selectedGroup=e.target.value;};
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;const m=month;
 if(b.hasAttribute("data-retry-requests")){void refreshRequests();return;}if(b.hasAttribute("data-retry-schedule")){watch();return;}
 if(b.dataset.month||b.hasAttribute("data-next")){followingDefault=false;const d=new Date(month+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+Number(b.dataset.month||0));month=b.hasAttribute("data-next")?upcoming():key(d).slice(0,7);watch();return;}
 if(b.dataset.manage&&canManage(b.dataset.manage)){expanded=expanded===b.dataset.manage?"":b.dataset.manage;draw();return;}
 if(b.hasAttribute("data-copy")){run(async()=>{await navigator.clipboard.writeText(shareText());message="Invitation copied.";});return;}
 if(b.hasAttribute("data-text")){location.href="sms:" + (/iPhone|iPad|iPod/.test(navigator.userAgent)?"&":"?")+"body="+encodeURIComponent(shareText());return;}
 if(admin&&b.hasAttribute("data-notify")&&monthlySlots(m).some(id=>canManage(id)&&nurserySignupOpen(data,id))){run(async()=>{const result=await workflowCall("/invite-interested",{kind:"nursery",month,preview:true});if(!result.recipients){message="No members have selected these serving interests.";return;}if(!confirm("Invite "+result.recipients+" interested members?"))return;const sent=await workflowCall("/invite-interested",{kind:"nursery",month});message=sent.queued?"Invitation queued for "+sent.recipients+" interested members.":"No matching members.";});return;}
 if(admin&&b.hasAttribute("data-publish")){const kind=b.dataset.publish;if(!["nursery","cc"].includes(kind)||!allowed(profile,kind))return;run(async()=>{await workflowCall("/nursery-requests",{action:"open-signups",month:m,scope:kind});message=(kind==="cc"?"Children’s Church":"Nursery")+" signups are open.";});return;}
 const id=b.dataset.slot||b.dataset.assign||b.dataset.clear;if(!id||!monthlySlots(m).includes(id))return;
 const assigned=b.dataset.assign?root.querySelector('[data-assignee="'+id+'"]')?.value:"";
 const action=b.dataset.action||(b.dataset.assign?"assign":"clear");
 if((action==="assign"||action==="clear")&&!canManage(id))return;if(action==="assign"&&!assigned){message="Choose a member first.";draw();return;}
 if(action==="withdraw"){run(async()=>{await workflowCall("/nursery-requests",{action:"withdraw",id:pending.get(id)});message="Request withdrawn.";await refreshRequests();});return;}
 if(action==="join"&&!canManage(id)){run(async()=>{const r=await workflowCall("/nursery-requests",{action:"request",slot:id});message=r.alreadyPending?"Your request is already pending.":"Request submitted. Wait for administrator approval before serving. "+(r.queued?"Administrator notified in the app; phone delivery queued.":"No eligible administrators were found.");await refreshRequests();});return;}
 if(action==="cancel"&&!confirm("Cancel your signup for this Sunday?"))return;
 if(action==="clear"&&!confirm("Clear this assignment?"))return;
 if(action==="assign"||action==="clear"){run(async()=>{const result=await workflowCall("/assignment-change",{kind:"nursery",slot:id,target:action==="assign"?assigned:""});message=result.queued?"Assignment saved. Member alerts queued.":"Assignment saved.";});return;}
 if(action==="join"||action==="cancel"){run(async()=>{await workflowCall("/nursery-requests",{action:action==="join"?"claim":"cancel",slot:id});message=action==="join"?"Signup saved.":"Signup cancelled.";if(action==="join")void offerVolunteerPhoneAlerts(user.uid);});return;}
 };
 root.addEventListener("click",click);root.addEventListener("change",change);void refreshRequests();
 if(admin)Promise.all(fullAdmin?[getDocs(query(collection(db,"users"),where("status","==","approved"))).then(p=>p.docs.map(d=>({id:d.id,name:d.data().displayName||"Member"}))),unifiedGroups().then(g=>g.groups)]:[ministryMembers(scope),ministryGroups(scope)]).then(([p,g])=>{if(disposed)return;members=p.sort((a,b)=>a.name.localeCompare(b.name));groupList=g.sort((a,b)=>a.name.localeCompare(b.name));audienceReady=true;draw();}).catch(()=>{message="Unable to load members or groups.";draw();});
 const rollover=()=>{if(disposed||busy||!followingDefault||expanded)return;const next=defaultNurseryMonth();if(month!==next){month=next;watch();}};
 const clock=setInterval(rollover,60000);document.addEventListener("visibilitychange",rollover);const refreshOnReturn=()=>{if(!document.hidden&&!disposed)void refreshRequests();};document.addEventListener("visibilitychange",refreshOnReturn);
 watch();return ()=>{disposed=true;clearInterval(clock);document.removeEventListener("visibilitychange",rollover);document.removeEventListener("visibilitychange",refreshOnReturn);stop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
