import {loadCategories} from "./need-categories.js?v=268";
import {workflowCall} from "./workflow-client.js?v=239";
import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {assignmentAlert} from "./assignment-alert.js";
import {helpAlertCategories,defaultVolunteerInterests} from "./automation-config.js";
import {ministryMembers} from "./ministry-client.js";
import {validDate,weekday,roleId} from "./church-workflows.js";
import { db } from "./firebase.js";
import { PUSH_SENDER_URL } from "./push-sender-config.js";
import { collection, doc, getDocs, getDoc, onSnapshot, setDoc, runTransaction, query, where, deleteDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const defaultRoles=[["adult","Adult"],["young-adult","Young Adult"],["teen","Teen"],["primary","Primary"],["tiny-tots","Tiny Tots"],["superintendent","Devotion / Superintendent"],["piano","Piano Player"],["song","Song Leader"],["sound","Sound Tech"],["special","Special Music"],["scripture","Closing Scripture"]];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateKey=d=>d.toISOString().slice(0,10);
export function nextService(weekday=0){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());const get=t=>p.find(x=>x.type===t).value;const d=new Date(get("year")+"-"+get("month")+"-"+get("day")+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(7+weekday-d.getUTCDay())%7);return dateKey(d);}
export function rosterDefinitions(template){
 const defaults=new Map(defaultRoles.map(([id,label],i)=>[id,{id,label,group:i<5?"school":"worship",start:"",end:"",order:i}]));
 defaults.set("wed-teacher",{id:"wed-teacher",label:"Teacher",group:"teachers",start:"",end:"",order:0});
 defaults.set("wed-meal",{id:"wed-meal",label:"Meal Provider",group:"meals",start:"",end:"",order:1});
 for(const [id,data] of template)defaults.set(id,{id,...data});
 return [...defaults.values()].sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label));
}
export const preferenceGroups=[["school","Sunday School"],["worship","Sunday Worship"],["teachers","Wednesday Teachers"],["meals","Wednesday Meal Providers"]];
export function mountSubstitutePreferences(root,user,profile,options={}){
 if(!root||!user||profile?.status!=="approved")return ()=>{};
 let disposed=false,busy=false,loaded=false,groups=[],selected=new Set(),extras=new Set(),general=new Set();
 const ref=doc(db,"substitutePreferences",user.uid),alertRef=doc(db,"volunteerAlertPreferences",user.uid),phoneRef=doc(db,"notificationPreferences",user.uid);
 const generalGroups=[["Church updates",[["announcements","Announcements",true],["events","Church events",true],["business","Business meetings",true],["digest","Bulletin & weekly digest",false]]],["Messages & prayer",[["messages","Direct & group messages",true],["prayer","Answered prayer updates",false]]],["My serving commitments",[["responsibilities","Serving reminders",true]]]];
 const setFor=kind=>kind==="role"?selected:kind==="extra"?extras:general;
 const row=(item)=>'<label class="notification-child"><span>'+esc(item.label)+'</span><input type="checkbox" data-pref-kind="'+item.kind+'" data-pref-id="'+esc(item.id)+'" '+(setFor(item.kind).has(item.id)?"checked":"")+'></label>';
 const group=(g,n)=>'<div class="notification-group" data-pref-group="'+n+'"><div class="notification-group-top"><label><input type="checkbox" data-pref-all="'+n+'" aria-label="Select all '+esc(g.label)+'"><strong>'+esc(g.label)+'</strong></label><button type="button" data-pref-expand="'+n+'" aria-expanded="false" aria-label="Customize '+esc(g.label)+'"><small data-pref-count="'+n+'"></small><svg class="serve-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></button></div><div class="notification-children" data-pref-children="'+n+'" hidden>'+g.items.map(row).join("")+'</div></div>';
 function sync(){groups.forEach((g,n)=>{const count=g.items.filter(x=>setFor(x.kind).has(x.id)).length,check=root.querySelector('[data-pref-all="'+n+'"]');check.checked=count===g.items.length&&count>0;check.indeterminate=count>0&&count<g.items.length;root.querySelector('[data-pref-count="'+n+'"]').textContent=count===g.items.length&&count?"All":count?count+" of "+g.items.length:"Off";});for(const el of root.querySelectorAll("[data-pref-id]"))el.checked=setFor(el.dataset.prefKind).has(el.dataset.prefId);}
 async function load(){root.innerHTML='<p class="section-note">Loading notification preferences…</p>';try{
 const [t,p,v,b,n,categories]=await Promise.all([getDocs(collection(db,"sundayTemplate")),getDocs(query(collection(db,"sundayBackups"),where("uids","array-contains",user.uid))),getDoc(ref),getDoc(alertRef),getDoc(phoneRef),loadCategories()]);
 if(disposed)return;
 const roles=rosterDefinitions(new Map(t.docs.map(d=>[d.id,d.data()]))).filter(r=>{const day=nextService(["teachers","meals"].includes(r.group)?3:0);return (!r.start||r.start<=day)&&(!r.end||day<r.end);});
 const muted=new Set(b.data()?.mutedRoles||[]),saved=n.data()||{},interestSaved=b.data()?.interests;selected=new Set([...(v.data()?.roles||[]),...p.docs.map(d=>d.id)].filter(id=>!muted.has(id)));extras=new Set(interestSaved??(options.onboarding?[]:defaultVolunteerInterests));if(saved.opportunities===false){selected.clear();extras.clear();}
 general=new Set(generalGroups.flatMap(([,items])=>items.filter(([id,,def])=>saved[id]??def).map(([id])=>id)));
 const make=(kind,id,label)=>({kind,id,label});groups=[...generalGroups.map(([label,items])=>({label,items:items.map(([id,l])=>make("general",id,l))})),...preferenceGroups.map(([g,label])=>({label,items:roles.filter(r=>r.group===g).map(r=>make("role",r.id,r.label))})),{label:"Nursery & Children’s Church",items:[make("extra","nursery","Nursery"),make("extra","cc","Children’s Church")]},{label:"Church Needs",items:categories.filter(c=>c.active).map(c=>make("extra","need:"+c.id,c.label))}].filter(g=>g.items.length);loaded=true;
 root.innerHTML='<p class="section-note">Select a group to receive all its alerts. Expand it to choose individual options. Serving interests tell administrators where you’re willing to help; they are not commitments.</p>'+groups.map(group).join("")+'<p class="section-note">Account decisions and important changes to your existing assignments remain in Activity.</p><button type="button" class="button" data-save-preferences>'+ (options.onboarding?"Save & continue":"Save preferences")+'</button><p class="section-note" role="status"></p>';sync();
 }catch(e){if(!disposed)root.innerHTML='<p class="section-note">Could not load notification preferences.</p><button type="button" data-retry-preferences>Try again</button>';}}
 const change=e=>{if(!loaded)return;const el=e.target;if(el.hasAttribute("data-pref-all")){for(const item of groups[Number(el.dataset.prefAll)].items){const set=setFor(item.kind);el.checked?set.add(item.id):set.delete(item.id);}}else if(el.dataset.prefId){const set=setFor(el.dataset.prefKind);el.checked?set.add(el.dataset.prefId):set.delete(el.dataset.prefId);}else return;sync();root.querySelector("[role=status]").textContent="Unsaved changes.";};
 const click=async e=>{if(e.target.closest("[data-retry-preferences]")){void load();return;}const expand=e.target.closest("[data-pref-expand]");if(expand){const child=root.querySelector('[data-pref-children="'+expand.dataset.prefExpand+'"]');child.hidden=!child.hidden;expand.setAttribute("aria-expanded",String(!child.hidden));return;}const button=e.target.closest("[data-save-preferences]");if(!button||busy||!loaded)return;busy=true;button.disabled=true;const status=root.querySelector("[role=status]");try{const roles=groups.flatMap(g=>g.items).filter(x=>x.kind==="role"),mutedRoles=roles.filter(r=>!selected.has(r.id)).map(r=>r.id);const phone=Object.fromEntries(generalGroups.flatMap(([,items])=>items.map(([id])=>[id,general.has(id)])));phone.opportunities=selected.size+extras.size>0;await runTransaction(db,async tx=>{tx.set(ref,{roles:[...selected]});tx.set(alertRef,{interests:[...extras],mutedRoles});tx.set(phoneRef,phone);});status.textContent="Preferences saved.";options.onSaved?.();}catch(err){status.textContent="Could not save: "+(err.message||err.code);}finally{busy=false;button.disabled=false;}};
 root.addEventListener("change",change);root.addEventListener("click",click);void load();return ()=>{disposed=true;root.removeEventListener("change",change);root.removeEventListener("click",click);};
}
export function mountSundayRoster(root,user,profile){
 if(!root||!(profile.role==="admin"||profile.pagePermissions?.includes("worship")))return ()=>{};
 const fullAdmin=profile.role==="admin",admin=fullAdmin||profile.pagePermissions?.includes("worship"),route=new URLSearchParams(location.hash.split("?")[1]||""),requestedDate=route.get("date"),requestedRole=roleId(route.get("role"))?route.get("role"):"";let service=route.get("service")==="Wednesday"?"Wednesday":"Sunday", day=validDate(requestedDate)&&weekday(requestedDate)===(service==="Wednesday"?3:0)?requestedDate:nextService(service==="Wednesday"?3:0), regular=new Map(), overrides=new Map(), members=[], ready=false, weekReady=false, error="", busy=false, disposed=false, weekStop=()=>{}, requestStop=()=>{}, requests=[], requestReady=false, backups=new Map(), backupStop=()=>{}, backupReady=false, preferences=new Map(), preferenceStop=()=>{}, feedback="", template=new Map(), templateReady=false, templateStop=()=>{};
 const sunday=()=>nextService(service==="Wednesday"?3:0);
 const groupLabels={school:"Sunday School",worship:"Worship Service",teachers:"Teachers",meals:"Midweek Meal Providers"};
 const groups=()=>service==="Wednesday"?["teachers","meals"]:["school","worship"];
 const definitions=()=>rosterDefinitions(template);
 const activeRoles=date=>definitions().filter(p=>groups().includes(p.group)&&(!p.start||p.start<=date)&&(!p.end||date<p.end));
 const templateRef=id=>doc(db,"sundayTemplate",id);
 function templateUI(){
  if(!admin||!templateReady)return "";
  const effective=sunday(), positions=activeRoles(effective), disabled=busy?"disabled":"";
  return '<section class="card roster-card roster-template"><h2>'+service+' Service Template</h2><p class="muted">Manage recurring positions. Changes start '+esc(effective)+' and apply to subsequent '+service+'s.</p>'+groups().map(group=>'<h3 class="roster-group">'+esc(groupLabels[group])+'</h3>'+positions.filter(p=>p.group===group).map(p=>'<div class="roster-entry roster-template-row"><strong>'+esc(p.label)+'</strong><button type="button" data-remove-template="'+esc(p.id)+'" '+disabled+'>Remove</button></div>').join("")).join("")+'<h3 class="roster-group">Add position</h3><label>Position name<input class="field" id="templateRoleName" maxlength="80" placeholder="Enter a position name"></label><label>Section<select class="field" id="templateRoleGroup">'+groups().map(g=>'<option value="'+g+'">'+esc(groupLabels[g])+'</option>').join("")+'</select></label><button class="button" type="button" data-add-template="1" '+disabled+'>Add position</button></section>';
 }
 const ref=(id)=>doc(db,"sundayRoles",id);
 const weekRef=(id,date=day)=>doc(db,"sundayWeeks",date,"roles",id);
 const opts=(selected)=>'<option value="">Unassigned</option>'+members.map(m=>'<option value="'+esc(m.id)+'" '+(selected===m.id?"selected":"")+'>'+esc(m.name)+'</option>').join("");
 const name=(uid,fallback)=>members.find(m=>m.id===uid)?.name||fallback||"Assigned member";
 const actual=(id)=>{const r=regular.get(id)||{},w=overrides.get(id)||{};return {r,w,uid:w.substituteUid||(!w.unavailable?r.uid:"")||"",label:w.substituteUid?name(w.substituteUid,w.substituteName):!w.unavailable&&r.uid?name(r.uid,r.name):"No one assigned"};};
 async function alertRoster(event,date,role,requester){
  try{
   const token=await user.getIdToken();
   const broadcastId=event==="broadcast"?crypto.randomUUID():undefined;
   let offset=0, sent=0, failed=0;
   for(let i=0;i<20;i++){
    const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/roster-alert",{method:"POST",headers:{Authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({event,date,role,requester,broadcastId,offset})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||"Phone sender unavailable");
    sent+=Number(data.sent||0);failed+=Number(data.failed||0);
    if(data.done||data.nextOffset==null)break;
    offset=data.nextOffset;
   }
   feedback=(event==="vacancy"||event==="absence")&&!sent&&!failed?"Roster saved. No administrator or approved substitute phones received an alert.":"Alert processed: "+sent+" accepted, "+failed+" failed.";
  }catch(e){feedback=(event==="broadcast"?"Alert could not be sent. ":"Roster saved, but phone alert failed. ")+(e.message||"Please try again.");}
 }
 function backupUI(){return "";}
 const requestRef=(date,id,uid)=>doc(db,"sundayRequests",date+"_"+id+"_"+uid);
 function requestUI(id,uid){
  if(!requestReady)return !uid&&day>=sunday()?'<p class="muted">Checking serving requests… If this does not load, refresh the roster.</p>':"";
  const own=requests.find(x=>x.role===id&&x.uid===user.uid);
  const pending=requests.filter(x=>x.role===id&&x.status==="pending");
  const disabled=busy?"disabled":"";
  let html="";
  if(!uid&&day>=sunday()&&!admin&&!own&&regular.get(id)?.uid!==user.uid)html+='<button type="button" data-request="'+id+'" '+disabled+'>Request to serve</button>';
  if(uid===user.uid&&actual(id).w.substituteUid===user.uid)html+='<p class="muted">You are covering this service.</p>';
  else if(own?.status==="pending"&&!uid)html+='<p class="muted">Your request is pending approval.</p><button type="button" data-withdraw="'+id+'" '+disabled+'>Withdraw request</button>';
  if(own?.status==="declined")html+='<p class="muted">Your request was declined. Contact the worship administrator if you still wish to serve.</p>';
  if(own?.status==="pending"&&uid&&uid!==user.uid)html+='<p class="muted">This position has been filled.</p><button type="button" data-withdraw="'+id+'" '+disabled+'>Withdraw request</button>';
  if(admin&&pending.length)html+='<div style="margin-top:8px"><strong>'+pending.length+' pending request(s)</strong>'+pending.map(p=>'<div style="margin:8px 0"><span>'+esc(p.name)+'</span><div style="display:flex;gap:8px">'+(!uid&&day>=sunday()?'<button type="button" data-approve="'+esc(p.id)+'" '+disabled+'>Approve</button>':"")+'<button type="button" data-decline="'+esc(p.id)+'" '+disabled+'>Decline</button></div></div>').join("")+'</div>';
  return html;
 }
 let routeFocused=false;
 function render(){
 if(disposed)return;
 const expanded=[...root.querySelectorAll("details[data-role-panel][open],details[data-backup-panel][open]")].map(el=>[el.hasAttribute("data-role-panel")?"data-role-panel":"data-backup-panel",el.dataset.rolePanel||el.dataset.backupPanel]);
 const roles=activeRoles(day).sort((a,b)=>groups().indexOf(a.group)-groups().indexOf(b.group)||a.order-b.order);
 const count=roles.filter(p=>actual(p.id).uid).length;
 const disabled=busy?"disabled":"";
 const roleRow=({id,label,group},i)=>{
  const {r,w,uid,label:person}=actual(id);
  const own=r.uid===user.uid;
  const pending=requests.filter(p=>p.role===id&&p.status==="pending").length;
  const unavailable=!!w.unavailable||!!w.substituteUid;
  const availability=(admin||own)&&r.uid?'<div class="roster-availability" role="group" aria-label="Report absence">'+(unavailable?(w.substituteUid?'<span class="muted">Coverage assigned. Contact an administrator to change it.</span>':'<button type="button" data-availability="available" data-availability-role="'+id+'" '+disabled+'>I can serve after all</button>'):'<button type="button" data-availability="unavailable" data-availability-role="'+id+'" '+disabled+'>Unable to serve</button>')+'</div>':"";
  const substitute=(unavailable||!r.uid)?'<div class="roster-setting-section"><h4>Coverage</h4><p class="muted">Approved coverage for this date. The regular role stays the same.</p><label>Serving this '+service+'<select class="field" data-sub="'+id+'" '+disabled+'>'+opts(w.substituteUid)+'</select></label></div>':"";
  const status=uid?"✓ Filled":day<sunday()?"Service ended":regular.get(id)?.uid===user.uid?"Your regular role":!admin&&!requestReady?"Checking requests":"Needs coverage";
  const head='<div class="roster-entry-head"><div class="roster-person"><strong>'+esc(label)+'</strong><span class="muted">'+esc(person)+'</span>'+(uid===user.uid?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>Your assignment</span>':"")+'</div><div class="roster-row-right"><span class="roster-status '+(uid?"is-filled":"is-open")+'">'+status+'</span>'+(admin?'<span class="roster-manage-label">Manage'+(pending?' · '+pending+' pending':'')+' <svg class="serve-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></span>':"")+'</div></div>';
  const settings=admin?'<details class="roster-manage roster-manage-compact" data-role-panel="'+id+'"><summary aria-label="Manage '+esc(label)+'">'+head+'</summary><div class="roster-settings"><h4>Regular Role Assignment</h4><p class="muted">Assigned every week until an administrator changes it.</p><select class="field" aria-label="Regular Role Assignment" data-regular="'+id+'" '+disabled+'>'+opts(r.uid)+'</select><h4>Service availability</h4><p class="muted">Regular volunteers are assumed available. Report an absence for this date only.</p>'+(availability||'<p class="muted">No regular teacher or volunteer assigned.</p>')+substitute+backupUI(id,uid)+requestUI(id,uid)+'</div></details>':head+'<div class="roster-member-actions">'+(availability?'<div class="roster-member-availability"><span class="muted">Only report if unable to serve</span>'+availability+'</div>':"")+requestUI(id,uid)+'</div>';
  return (i===0||roles[i-1].group!==group?'<h3 class="roster-group">'+esc(groupLabels[group])+'</h3>':"")+'<div class="roster-entry" data-roster-role="'+esc(id)+'">'+settings+'</div>';
 };
 root.innerHTML='<style>'+
 '.roster-service-tabs{display:flex;gap:6px;background:#8799ad18;border-radius:10px;padding:4px;margin:0 0 16px}.roster-service-tabs button{flex:1;border:0;border-radius:8px;padding:10px 6px;background:transparent;color:inherit;font-weight:600}.roster-service-tabs button[aria-pressed=true]{background:#168a94;color:white}.roster-card{margin:0 0 20px;padding:16px;border:1px solid #8799ad55;border-radius:16px}.roster-template-row{display:flex;align-items:center;justify-content:space-between;gap:12px}.roster-template-row button{color:#b44b4b;border:1px solid #b44b4b55;border-radius:8px;background:transparent;padding:8px 10px;font-size:.8rem}.roster-template label{display:block;margin:10px 0}.roster-template h2{margin-bottom:8px}.roster-card h2{margin:0;font-size:1.18rem}.roster-week{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:14px 0}.roster-week button{border:1px solid #8799ad55;border-radius:9px;background:transparent;color:inherit;min-width:40px;min-height:38px;font-size:1.2rem}.roster-count{margin:0 0 8px;font-size:.92rem}.roster-card progress{width:100%;height:8px;accent-color:#168a94}.roster-group{font-size:1rem;margin:18px 0 3px}.roster-entry{border-bottom:1px solid #8799ad40;padding:11px 0}.roster-entry:last-child{border-bottom:0}.roster-entry-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.roster-person{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}.roster-person strong{font-size:1rem}.roster-person span{font-size:.88rem}.roster-status{font-size:.78rem;font-weight:700;white-space:nowrap;border-radius:999px;padding:4px 9px;line-height:1.4}.roster-status.is-filled{color:#187649;background:#2aab6518}.roster-status.is-open{color:#a35d0b;background:#e6a23c26}.dark-mode .roster-status.is-filled{color:#8cdeb0}.dark-mode .roster-status.is-open{color:#ffd18a}.roster-manage{margin-top:5px}.roster-manage>summary{list-style:none;cursor:pointer;display:table;margin-left:auto;padding:5px 0 5px 12px;color:inherit;font-size:.8rem;font-weight:600;opacity:.8}.roster-manage>summary::-webkit-details-marker{display:none}.roster-manage[open]>summary span{display:inline-block;transform:rotate(180deg)}.roster-settings{padding:12px;margin-top:5px;border:1px solid #8799ad40;border-radius:10px;background:#8799ad0d}.roster-settings h4{font-size:.82rem;margin:12px 0 6px}.roster-settings h4:first-child{margin-top:0}.roster-settings label{display:block;font-size:.85rem;margin:8px 0}.roster-settings button,.roster-member-actions button,.roster-action{border:1px solid #8799ad66;background:transparent;color:inherit;border-radius:8px;padding:8px 12px;font-size:.82rem;min-height:36px;cursor:pointer}.roster-member-actions:empty{display:none}.roster-member-actions{margin-top:8px}.roster-backups{margin:12px 0}.roster-backups summary{font-size:.85rem;font-weight:600;cursor:pointer}.roster-settings p,.roster-member-actions p{font-size:.82rem;margin:6px 0}.roster-settings button:disabled,.roster-member-actions button:disabled{opacity:.5}'+
 '</style><style> .roster-card:not(.roster-template){padding:14px} .roster-card .roster-service-tabs{margin-bottom:12px} .roster-card .roster-week{margin:10px 0} .roster-card .roster-group{margin:14px 0 3px} .roster-card:not(.roster-template) .roster-entry{padding:8px 0} .roster-card .roster-entry-head{gap:8px;align-items:center} .roster-card .roster-person{flex:1;gap:2px;line-height:1.35;min-width:0} .roster-card .roster-row-right{flex:0 0 auto;max-width:49%;display:grid;justify-items:end;gap:3px;text-align:right} .roster-card .roster-status{padding:3px 8px;white-space:normal;line-height:1.3} .roster-card .roster-manage-compact{margin:0} .roster-card .roster-manage-compact>summary{display:block;position:static;padding:0;margin:0;opacity:1;min-height:44px;max-width:none;text-align:left} .roster-card .roster-manage-label{font-size:.78rem;line-height:1.3;font-weight:600;opacity:.8} .roster-card .roster-manage-compact[open]>summary span{transform:none} .roster-card .roster-manage-compact[open] .roster-manage-label>span{display:inline-block;transform:rotate(180deg)} .roster-card .roster-manage[open] .roster-settings{margin-top:8px} .roster-card .roster-member-actions{margin-top:5px} .roster-card .roster-member-actions:empty{display:none} .roster-availability{display:flex;gap:4px;padding:3px;border:1px solid #8799ad55;border-radius:9px;background:#8799ad0c} .roster-availability button{flex:1;min-width:0;border:0!important;border-radius:6px!important;padding:8px 5px!important;font-weight:600} .roster-availability button[aria-pressed=true]{background:#164c72;color:#fff;opacity:1} .dark-mode .roster-availability button[aria-pressed=true]{background:#126477;color:#fff} .roster-member-availability{margin:5px 0;display:grid;gap:4px;font-size:.82rem} .roster-setting-section{margin-top:12px;border-top:1px solid #8799ad40;padding-top:2px} @media(max-width:350px){.roster-card:not(.roster-template){padding:11px}.roster-card .roster-person strong{font-size:.94rem}.roster-card .roster-status{font-size:.72rem}} </style><section class="card roster-card"><div class="roster-service-tabs" role="group" aria-label="Service day"><button type="button" data-service="Sunday" aria-pressed="'+(service==="Sunday")+'">Sunday</button><button type="button" data-service="Wednesday" aria-pressed="'+(service==="Wednesday")+'">Wednesday</button></div><h2>'+service+' Church Roles</h2><div class="roster-week"><button type="button" data-week="-7" aria-label="Previous service">‹</button><strong>'+esc(new Date(day+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"}))+'</strong><button type="button" data-week="7" aria-label="Next service">›</button></div>'+(error?'<p class="error" role="alert">'+esc(error)+'</p><button type="button" class="button outline" data-retry-roster>Refresh roster</button>':"")+(feedback?'<p class="notice" role="status">'+esc(feedback)+'</p>':"")+(!ready||!weekReady||!templateReady?'<p class="muted">Loading roster…</p>':'<p class="roster-count"><strong>'+count+' of '+roles.length+' filled</strong> · '+(roles.length-count)+' open</p><progress aria-label="Positions filled" value="'+count+'" max="'+Math.max(1,roles.length)+'"></progress>'+(roles.map(roleRow).join("")||'<p class="muted">No positions scheduled.</p>'))+'</section>'+templateUI();
 for(const [attr,id] of expanded){const panel=root.querySelector('['+attr+'="'+id+'"]');if(panel)panel.open=true;}
 if(!routeFocused&&requestedRole&&day===requestedDate&&ready&&weekReady&&templateReady&&requestReady){const entry=root.querySelector('[data-roster-role="'+requestedRole+'"]');if(entry){routeFocused=true;entry.classList.add("workflow-target");entry.querySelector("details[data-role-panel]")?.setAttribute("open","");requestAnimationFrame(()=>{if(!disposed&&entry.isConnected)entry.scrollIntoView({block:"center"});});}}
 }
 function watchWeek(){weekStop();requestStop();requests=[];requestReady=false;overrides=new Map();weekReady=false;render();const current=day;weekStop=onSnapshot(collection(db,"sundayWeeks",current,"roles"),s=>{if(disposed||day!==current)return;overrides=new Map(s.docs.map(d=>[d.id,d.data()]));weekReady=true;render();},()=>{error="Service roster unavailable. Please contact an administrator.";render();});
 const base=collection(db,"sundayRequests");
 const q=admin?query(base,where("date","==",current)):query(base,where("date","==",current),where("uid","==",user.uid));
 requestStop=onSnapshot(q,s=>{if(disposed||day!==current)return;requests=s.docs.map(d=>({id:d.id,...d.data()}));requestReady=true;render();},()=>{if(disposed||day!==current)return;error="Unable to load serving requests.";render();});
 }
 async function save(fn){if(busy)return;busy=true;error="";feedback="";render();try{await fn();}catch(e){error="Unable to save roster: "+(e.code||e.message);}finally{busy=false;render();}}
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;if(b.hasAttribute("data-retry-roster")){location.reload();return;}
 const date=day;
 if(b.dataset.service&&["Sunday","Wednesday"].includes(b.dataset.service)){service=b.dataset.service;day=sunday();error="";feedback="";watchWeek();return;}
 if(admin&&b.dataset.addTemplate){
  const label=root.querySelector("#templateRoleName")?.value.trim(),group=root.querySelector("#templateRoleGroup")?.value;
  if(!label||label.length>80||!groups().includes(group)){error="Enter a valid position name.";render();return;}
  const effective=sunday();
  const id="custom-"+crypto.randomUUID();
  save(()=>setDoc(templateRef(id),{label,group,start:effective,end:"",order:Date.now()}));return;
 }
 if(admin&&b.dataset.removeTemplate){
  const p=activeRoles(sunday()).find(p=>p.id===b.dataset.removeTemplate);
  if(!p||!confirm("Remove "+p.label+" from the template starting "+sunday()+"? Prior services and saved assignments will not be deleted."))return;
  save(()=>setDoc(templateRef(p.id),{label:p.label,group:p.group,start:p.start,end:sunday(),order:p.order}));return;
 }
 if(admin&&b.dataset.saveBackups){
  const id=b.dataset.saveBackups, uids=[...root.querySelectorAll('input[data-backup-role="'+id+'"]:checked')].map(x=>x.value);
  save(()=>setDoc(doc(db,"sundayBackups",id),{uids}));return;
 }
 if(fullAdmin&&b.dataset.broadcast){
  const id=b.dataset.broadcast;if(actual(id).uid||!confirm("Notify all approved members of this opening?"))return;
  save(()=>alertRoster("broadcast",date,id));return;
 }
 if(b.dataset.request){const id=b.dataset.request;if(actual(id).uid||date<sunday()||regular.get(id)?.uid===user.uid)return;save(async()=>{await setDoc(requestRef(date,id,user.uid),{date,role:id,uid:user.uid,name:profile.displayName,status:"pending"});await alertRoster("request",date,id);feedback="Request submitted. Wait for approval before serving. "+feedback;});return;}
 if(b.dataset.withdraw){save(()=>deleteDoc(requestRef(date,b.dataset.withdraw,user.uid)));return;}
 if(admin&&(b.dataset.approve||b.dataset.decline)){
  const p=requests.find(x=>x.id===(b.dataset.approve||b.dataset.decline));if(!p)return;
  save(async()=>{const result=await workflowCall("/coverage-action",{action:b.dataset.approve?"approve":"decline",date,role:p.role,target:p.uid});feedback="Decision saved. "+(result.queued?"Member notification queued.":"No notification recipient found.");});return;
 }
 if(b.dataset.week){const d=new Date(day+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+Number(b.dataset.week));day=dateKey(d);watchWeek();return;}
 if(b.dataset.availability){const id=b.dataset.availabilityRole;save(async()=>{const result=await workflowCall("/coverage-action",{action:b.dataset.availability==="unavailable"?"absent":"return",date,role:id});feedback=result.queued?"Absence recorded. Opening alerts queued.":"Regular assignment restored.";});return;}
 };
 const change=e=>{const id=e.target.dataset.regular||e.target.dataset.sub;if(!id||!admin)return;const uid=e.target.value,date=day,kind=e.target.dataset.regular?"regular":"substitute",wasFilled=!!actual(id).uid;save(async()=>{const result=await workflowCall("/assignment-change",{kind,role:id,date,target:uid});feedback=result.queued?"Assignment saved. Member alerts queued.":"Assignment saved.";if(wasFilled&&!uid&&date>=sunday()){try{await alertRoster("vacancy",date,id);}catch{}}});};
 root.addEventListener("click",click);root.addEventListener("change",change);
 const stop=onSnapshot(collection(db,"sundayRoles"),s=>{regular=new Map(s.docs.map(d=>[d.id,d.data()]));ready=true;render();},()=>{error="Sunday roster unavailable. Please contact an administrator.";render();});
 if(admin)Promise.all([fullAdmin?getDocs(collection(db,"users")).then(s=>s.docs.filter(d=>d.data().status==="approved").map(d=>({id:d.id,name:d.data().displayName||"Member"}))):ministryMembers("worship"),getDocs(collection(db,"rosterMembers"))]).then(([s,m])=>{members=s.concat(m.docs.filter(d=>!d.data().archived).map(d=>({id:"roster:"+d.id,name:d.data().name}))).sort((a,b)=>a.name.localeCompare(b.name));render();}).catch(()=>{error="Unable to load approved members.";render();});
 templateStop=onSnapshot(collection(db,"sundayTemplate"),snap=>{template=new Map(snap.docs.map(d=>[d.id,d.data()]));templateReady=true;render();},()=>{error="Unable to load service template.";render();});
 watchWeek();
 return ()=>{disposed=true;stop();weekStop();requestStop();backupStop();preferenceStop();templateStop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
