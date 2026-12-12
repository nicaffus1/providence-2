import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {assignmentAlert} from "./assignment-alert.js";
import {helpAlertCategories,defaultVolunteerInterests} from "./automation-config.js";
import {ministryMembers} from "./ministry-client.js";
import {validDate,weekday,roleId} from "./church-workflows.js";
import { db } from "./firebase.js";
import { PUSH_SENDER_URL } from "./push-sender-config.js";
import { collection, doc, getDocs, onSnapshot, setDoc, runTransaction, query, where, deleteDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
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
export function mountSubstitutePreferences(root,user,profile){
 if(!root||!user||profile?.status!=="approved")return ()=>{};
 let disposed=false,template=null,saved=null,draft=null,approved=new Set(),approvalReady=false,busy=false,message="",dirty=false;
 const ref=doc(db,"substitutePreferences",user.uid),alertRef=doc(db,"volunteerAlertPreferences",user.uid);
 let extra=null,extraDraft=null,muted=new Set(),mutedDraft=new Set(),extraDirty=false;const expandedGroups=new Set();
 const equal=(a,b)=>a.size===b.size&&[...a].every(x=>b.has(x));
 const groupMarkup=(label,rows,note="")=>rows.length?'<details class="volunteer-alert-group" data-alert-category="'+esc(label)+'" '+(expandedGroups.has(label)?"open":"")+'><summary><span>'+esc(label)+'</span><span class="volunteer-category-chevron" aria-hidden="true">›</span></summary><div class="volunteer-category-roles">'+(note?'<p class="section-note">'+esc(note)+'</p>':"")+rows.join("")+'</div></details>':"";
 const switchRow=(label,id,checked,attr,status="")=>'<label class="sub-preference-row"><span><strong>'+esc(label)+'</strong>'+(status?'<small>'+esc(status)+'</small>':"")+'</span><input type="checkbox" role="switch" '+attr+'="'+esc(id)+'" '+(checked?"checked":"")+' '+(busy?"disabled":"")+'></label>';
 const selectedRole=id=>draft.has(id)||(approved.has(id)&&!mutedDraft.has(id));
 const render=()=>{
  if(disposed||!root.isConnected)return;
  if(!template||draft===null||!approvalReady||extraDraft===null){root.innerHTML='<p class="section-note">'+esc(message||"Loading volunteer alerts…")+'</p>';return;}
  const roles=rosterDefinitions(template).filter(p=>{const d=nextService(["teachers","meals"].includes(p.group)?3:0);return (!p.start||p.start<=d)&&(!p.end||d<p.end);});
  for(const group of root.querySelectorAll("details[data-alert-category]")){if(group.open)expandedGroups.add(group.dataset.alertCategory);else expandedGroups.delete(group.dataset.alertCategory);}
  const roleGroups=[["school","Sunday School"],["worship","Sunday Worship"],["midweek","Wednesday Services"]];
  root.innerHTML='<p class="section-note">Choose alerts for opportunities you want to hear about. This does not commit you to serving.</p><p class="section-note volunteer-approval-note">Worship substitute alerts require administrator approval.</p>'+
   roleGroups.map(([group,label])=>groupMarkup(label,roles.filter(p=>group==="midweek"?["teachers","meals"].includes(p.group):p.group===group).map(p=>switchRow(p.label,p.id,selectedRole(p.id),"data-pref-role",approved.has(p.id)?(selectedRole(p.id)?"Approved substitute":"Approved · alerts off"):draft.has(p.id)?(saved.has(p.id)?"Awaiting approval":"Not yet saved"):"")))).join("")+
   groupMarkup("Nursery & Children’s Church",[["nursery","Nursery"],["cc","Children’s Church"]].map(([id,label])=>switchRow(label,id,extraDraft.has(id),"data-extra-alert")))+
   groupMarkup("Church Needs & Help",helpAlertCategories.map(c=>switchRow(c,"need:"+c,extraDraft.has("need:"+c),"data-extra-alert")),"Daily alerts for newly posted needs in your chosen categories.")+
   '<button type="button" class="button" data-save-preferences '+(busy||(!dirty&&!extraDirty)?"disabled":"")+'>Save Alert Preferences</button><p class="section-note" role="status">'+esc(message)+'</p>';
 };
 const stops=[onSnapshot(alertRef,snap=>{const v=snap.data();extra=new Set(v?.interests??defaultVolunteerInterests);muted=new Set(v?.mutedRoles||[]);if(!extraDirty&&!busy||extraDraft===null){extraDraft=new Set(extra);mutedDraft=new Set(muted);}render();},()=>{message="Could not load volunteer alert settings.";render();}),onSnapshot(collection(db,"sundayTemplate"),snap=>{template=new Map(snap.docs.map(d=>[d.id,d.data()]));render();},()=>{message="Could not load service positions.";render();}),onSnapshot(ref,snap=>{saved=new Set(snap.data()?.roles||[]);if(!dirty&&!busy||draft===null)draft=new Set(saved);render();},()=>{message="Could not load preferences.";render();}),onSnapshot(query(collection(db,"sundayBackups"),where("uids","array-contains",user.uid)),snap=>{approved=new Set(snap.docs.map(d=>d.id));approvalReady=true;render();},()=>{message="Could not load substitute approvals.";render();})];
 const change=e=>{const id=e.target.dataset.prefRole,interest=e.target.dataset.extraAlert;if(busy||!draft||!extraDraft||(!id&&!interest))return;if(id){if(e.target.checked){if(!approved.has(id))draft.add(id);mutedDraft.delete(id);}else{draft.delete(id);mutedDraft.add(id);}}else{if(e.target.checked)extraDraft.add(interest);else extraDraft.delete(interest);}dirty=!equal(draft,saved);extraDirty=!equal(extraDraft,extra)||!equal(mutedDraft,muted);message=dirty||extraDirty?"Unsaved changes.":"";render();};
 const click=async e=>{
  if(!e.target.closest("[data-save-preferences]")||busy||(!dirty&&!extraDirty))return;
  const desired=[...draft],interests=[...extraDraft],mutedRoles=[...mutedDraft],saveRoles=dirty,saveExtra=extraDirty,requestId=crypto.randomUUID();busy=true;message="Saving…";render();
  try{
   const added=await runTransaction(db,async tx=>{let added=[];if(saveRoles){const snap=await tx.get(ref),before=new Set(snap.data()?.roles||[]);added=desired.filter(id=>!before.has(id)&&!approved.has(id));tx.set(ref,{roles:desired,...(added.length?{requestId,requestedRoles:added}:{})});}if(saveExtra)tx.set(alertRef,{interests,mutedRoles});return added;});
   saved=new Set(desired);draft=new Set(desired);extra=new Set(interests);extraDraft=new Set(interests);muted=new Set(mutedRoles);mutedDraft=new Set(mutedRoles);dirty=false;extraDirty=false;message="Alert preferences saved.";
   if(added.length){
    try{const token=await user.getIdToken();let offset=0;for(let i=0;i<20;i++){const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/substitute-request",{method:"POST",headers:{Authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({requestId,offset})});const report=await response.json();if(!response.ok)throw Error(report.error||"Alert unavailable");if(report.done||report.nextOffset==null)break;offset=report.nextOffset;}message="Alert preferences saved. Administrators notified.";}catch(err){message="Alert preferences saved. Administrator notification could not be confirmed; your requests are available in Management Hub → Members.";}
   }
  }catch(err){message="Unable to save: "+(err.code||err.message);}
  finally{busy=false;render();}
 };
 root.addEventListener("change",change);root.addEventListener("click",click);
 return ()=>{disposed=true;stops.forEach(stop=>stop());root.removeEventListener("change",change);root.removeEventListener("click",click);};
}
export function mountSundayRoster(root,user,profile){
 if(!root)return ()=>{};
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
 function backupUI(id,uid){
  if(!admin)return "";
  const selected=new Set(backups.get(id)||[]);
  const registered=members.filter(m=>!m.id.startsWith("roster:")).sort((a,b)=>Number((preferences.get(b.id)||[]).includes(id))-Number((preferences.get(a.id)||[]).includes(id))||a.name.localeCompare(b.name));
  return '<details data-backup-panel="'+id+'" class="roster-backups"><summary>Approved Substitutes ('+selected.size+')</summary><p class="muted">Approved substitutes are notified when a position opens and may accept directly. First acceptance fills the position. Phone alerts require enabled notifications.</p>'+registered.map(m=>'<label style="display:block"><input type="checkbox" data-backup-role="'+id+'" value="'+esc(m.id)+'" '+(selected.has(m.id)?"checked":"")+' '+(busy?"disabled":"")+'>'+esc(m.name)+((preferences.get(m.id)||[]).includes(id)?' <small class="muted">· Requested alerts</small>':"")+'</label>').join("")+'<button type="button" data-save-backups="'+id+'" '+(busy?"disabled":"")+'>Save approved substitutes</button></details>'+(fullAdmin&&!uid&&day>=sunday()?'<button type="button" data-broadcast="'+id+'" '+(busy?"disabled":"")+' style="margin-top:8px">Notify all members of opening</button>':"");
 }
 const requestRef=(date,id,uid)=>doc(db,"sundayRequests",date+"_"+id+"_"+uid);
 function requestUI(id,uid){
  if(!requestReady)return !uid&&day>=sunday()?'<p class="muted">Checking serving requests… If this does not load, refresh the roster.</p>':"";
  const own=requests.find(x=>x.role===id&&x.uid===user.uid);
  const pending=requests.filter(x=>x.role===id&&x.status==="pending");
  const disabled=busy?"disabled":"";
  let html="";
  if(!uid&&day>=sunday()&&!admin&&backupReady&&own?.status!=="pending"&&(backups.get(id)||[]).includes(user.uid)&&regular.get(id)?.uid!==user.uid)html+='<button type="button" data-claim-sub="'+id+'" '+disabled+'>Accept substitute role</button>';
  else if(!uid&&day>=sunday()&&!admin&&!own&&regular.get(id)?.uid!==user.uid)html+='<button type="button" data-request="'+id+'" '+disabled+'>Request to serve</button>';
  if(uid===user.uid&&actual(id).w.substituteUid===user.uid)html+='<p class="muted">You are confirmed for this service.</p>';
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
  const availability=(admin||own)&&r.uid?'<div class="roster-availability" role="group" aria-label="Weekly availability"><button type="button" data-availability="available" data-availability-role="'+id+'" aria-pressed="'+(!unavailable&&overrides.has(id))+'" '+(busy||(!unavailable&&overrides.has(id))?'disabled':'')+'>'+(overrides.has(id)?'Available':'Confirm available')+'</button><button type="button" data-availability="unavailable" data-availability-role="'+id+'" aria-pressed="'+unavailable+'" '+(busy||unavailable?'disabled':'')+'>Unavailable</button></div>':"";
  const substitute=(unavailable||!r.uid)?'<div class="roster-setting-section"><h4>Substitute</h4><p class="muted">Temporary assignment for this service only. The regular assignment stays the same.</p><label>Serving this '+service+'<select class="field" data-sub="'+id+'" '+disabled+'>'+opts(w.substituteUid)+'</select></label></div>':"";
  const status=uid?"✓ Filled":day<sunday()?"Service ended":regular.get(id)?.uid===user.uid?"Your regular role":!admin&&!requestReady?"Checking requests":"Needs substitute";
  const head='<div class="roster-entry-head"><div class="roster-person"><strong>'+esc(label)+'</strong><span class="muted">'+esc(person)+'</span>'+(uid===user.uid?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>Your assignment</span>':"")+'</div><div class="roster-row-right"><span class="roster-status '+(uid?"is-filled":"is-open")+'">'+status+'</span>'+(admin?'<span class="roster-manage-label">Manage'+(pending?' · '+pending+' pending':'')+' <span aria-hidden="true">⌄</span></span>':"")+'</div></div>';
  const settings=admin?'<details class="roster-manage roster-manage-compact" data-role-panel="'+id+'"><summary aria-label="Manage '+esc(label)+'">'+head+'</summary><div class="roster-settings"><h4>Regular Teacher/Volunteer</h4><p class="muted">Assigned every week until an administrator changes it.</p><select class="field" aria-label="Regular Teacher/Volunteer" data-regular="'+id+'" '+disabled+'>'+opts(r.uid)+'</select><h4>Weekly Availability</h4><p class="muted">For this service date only. Does not change the regular assignment.</p>'+(availability||'<p class="muted">No regular teacher or volunteer assigned.</p>')+substitute+backupUI(id,uid)+requestUI(id,uid)+'</div></details>':head+'<div class="roster-member-actions">'+(availability?'<div class="roster-member-availability"><span class="muted">Weekly availability</span>'+availability+'</div>':"")+requestUI(id,uid)+'</div>';
  return (i===0||roles[i-1].group!==group?'<h3 class="roster-group">'+esc(groupLabels[group])+'</h3>':"")+'<div class="roster-entry" data-roster-role="'+esc(id)+'">'+settings+'</div>';
 };
 root.innerHTML='<style>'+
 '.roster-service-tabs{display:flex;gap:6px;background:#8799ad18;border-radius:10px;padding:4px;margin:0 0 16px}.roster-service-tabs button{flex:1;border:0;border-radius:8px;padding:10px 6px;background:transparent;color:inherit;font-weight:600}.roster-service-tabs button[aria-pressed=true]{background:#168a94;color:white}.roster-card{margin:0 0 20px;padding:16px;border:1px solid #8799ad55;border-radius:16px}.roster-template-row{display:flex;align-items:center;justify-content:space-between;gap:12px}.roster-template-row button{color:#b44b4b;border:1px solid #b44b4b55;border-radius:8px;background:transparent;padding:8px 10px;font-size:.8rem}.roster-template label{display:block;margin:10px 0}.roster-template h2{margin-bottom:8px}.roster-card h2{margin:0;font-size:1.18rem}.roster-week{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:14px 0}.roster-week button{border:1px solid #8799ad55;border-radius:9px;background:transparent;color:inherit;min-width:40px;min-height:38px;font-size:1.2rem}.roster-count{margin:0 0 8px;font-size:.92rem}.roster-card progress{width:100%;height:8px;accent-color:#168a94}.roster-group{font-size:1rem;margin:18px 0 3px}.roster-entry{border-bottom:1px solid #8799ad40;padding:11px 0}.roster-entry:last-child{border-bottom:0}.roster-entry-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.roster-person{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}.roster-person strong{font-size:1rem}.roster-person span{font-size:.88rem}.roster-status{font-size:.78rem;font-weight:700;white-space:nowrap;border-radius:999px;padding:4px 9px;line-height:1.4}.roster-status.is-filled{color:#187649;background:#2aab6518}.roster-status.is-open{color:#a35d0b;background:#e6a23c26}.dark-mode .roster-status.is-filled{color:#8cdeb0}.dark-mode .roster-status.is-open{color:#ffd18a}.roster-manage{margin-top:5px}.roster-manage>summary{list-style:none;cursor:pointer;display:table;margin-left:auto;padding:5px 0 5px 12px;color:inherit;font-size:.8rem;font-weight:600;opacity:.8}.roster-manage>summary::-webkit-details-marker{display:none}.roster-manage[open]>summary span{display:inline-block;transform:rotate(180deg)}.roster-settings{padding:12px;margin-top:5px;border:1px solid #8799ad40;border-radius:10px;background:#8799ad0d}.roster-settings h4{font-size:.82rem;margin:12px 0 6px}.roster-settings h4:first-child{margin-top:0}.roster-settings label{display:block;font-size:.85rem;margin:8px 0}.roster-settings button,.roster-member-actions button,.roster-action{border:1px solid #8799ad66;background:transparent;color:inherit;border-radius:8px;padding:8px 12px;font-size:.82rem;min-height:36px;cursor:pointer}.roster-member-actions:empty{display:none}.roster-member-actions{margin-top:8px}.roster-backups{margin:12px 0}.roster-backups summary{font-size:.85rem;font-weight:600;cursor:pointer}.roster-settings p,.roster-member-actions p{font-size:.82rem;margin:6px 0}.roster-settings button:disabled,.roster-member-actions button:disabled{opacity:.5}'+
 '</style><style> .roster-card:not(.roster-template){padding:14px} .roster-card .roster-service-tabs{margin-bottom:12px} .roster-card .roster-week{margin:10px 0} .roster-card .roster-group{margin:14px 0 3px} .roster-card:not(.roster-template) .roster-entry{padding:8px 0} .roster-card .roster-entry-head{gap:8px;align-items:center} .roster-card .roster-person{flex:1;gap:2px;line-height:1.35;min-width:0} .roster-card .roster-row-right{flex:0 0 auto;max-width:49%;display:grid;justify-items:end;gap:3px;text-align:right} .roster-card .roster-status{padding:3px 8px;white-space:normal;line-height:1.3} .roster-card .roster-manage-compact{margin:0} .roster-card .roster-manage-compact>summary{display:block;position:static;padding:0;margin:0;opacity:1;min-height:44px;max-width:none;text-align:left} .roster-card .roster-manage-label{font-size:.78rem;line-height:1.3;font-weight:600;opacity:.8} .roster-card .roster-manage-compact[open]>summary span{transform:none} .roster-card .roster-manage-compact[open] .roster-manage-label>span{display:inline-block;transform:rotate(180deg)} .roster-card .roster-manage[open] .roster-settings{margin-top:8px} .roster-card .roster-member-actions{margin-top:5px} .roster-card .roster-member-actions:empty{display:none} .roster-availability{display:flex;gap:4px;padding:3px;border:1px solid #8799ad55;border-radius:9px;background:#8799ad0c} .roster-availability button{flex:1;min-width:0;border:0!important;border-radius:6px!important;padding:8px 5px!important;font-weight:600} .roster-availability button[aria-pressed=true]{background:#164c72;color:#fff;opacity:1} .dark-mode .roster-availability button[aria-pressed=true]{background:#126477;color:#fff} .roster-member-availability{margin:5px 0;display:grid;gap:4px;font-size:.82rem} .roster-setting-section{margin-top:12px;border-top:1px solid #8799ad40;padding-top:2px} @media(max-width:350px){.roster-card:not(.roster-template){padding:11px}.roster-card .roster-person strong{font-size:.94rem}.roster-card .roster-status{font-size:.72rem}} </style><section class="card roster-card"><div class="roster-service-tabs" role="group" aria-label="Service day"><button type="button" data-service="Sunday" aria-pressed="'+(service==="Sunday")+'">Sunday</button><button type="button" data-service="Wednesday" aria-pressed="'+(service==="Wednesday")+'">Wednesday</button></div><h2>'+service+' Service Roster</h2><div class="roster-week"><button type="button" data-week="-7" aria-label="Previous service">‹</button><strong>'+esc(new Date(day+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"}))+'</strong><button type="button" data-week="7" aria-label="Next service">›</button></div>'+(error?'<p class="error" role="alert">'+esc(error)+'</p><button type="button" class="button outline" data-retry-roster>Refresh roster</button>':"")+(feedback?'<p class="notice" role="status">'+esc(feedback)+'</p>':"")+(!ready||!weekReady||!templateReady?'<p class="muted">Loading roster…</p>':'<p class="roster-count"><strong>'+count+' of '+roles.length+' filled</strong> · '+(roles.length-count)+' open</p><progress aria-label="Positions filled" value="'+count+'" max="'+Math.max(1,roles.length)+'"></progress>'+(roles.map(roleRow).join("")||'<p class="muted">No positions scheduled.</p>'))+'</section>'+templateUI();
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
 if(b.dataset.claimSub){const id=b.dataset.claimSub;if(actual(id).uid||date<sunday()||!(backups.get(id)||[]).includes(user.uid)||regular.get(id)?.uid===user.uid)return;
  save(async()=>{await runTransaction(db,async tx=>{
   const rr=await tx.get(ref(id)),ww=await tx.get(weekRef(id,date)),allowed=await tx.get(doc(db,"sundayBackups",id));
   const r=rr.data()||{},w=ww.data()||{};
   if(w.substituteUid||(!w.unavailable&&r.uid))throw Error("This position is already filled.");
   if(r.uid===user.uid||!allowed.data()?.uids?.includes(user.uid))throw Error("You are not an approved substitute for this position.");
   tx.set(weekRef(id,date),{unavailable:true,substituteUid:user.uid,substituteName:profile.displayName});
  });void offerVolunteerPhoneAlerts(user.uid);await alertRoster("filled",date,id);feedback="You are confirmed as the substitute for this service. "+feedback;});return;}
 if(b.dataset.request){const id=b.dataset.request;if(actual(id).uid||date<sunday()||regular.get(id)?.uid===user.uid)return;save(async()=>{await setDoc(requestRef(date,id,user.uid),{date,role:id,uid:user.uid,name:profile.displayName,status:"pending"});await alertRoster("request",date,id);feedback="Request submitted. Wait for approval before serving. "+feedback;});return;}
 if(b.dataset.withdraw){save(()=>deleteDoc(requestRef(date,b.dataset.withdraw,user.uid)));return;}
 if(admin&&(b.dataset.approve||b.dataset.decline)){
  const p=requests.find(x=>x.id===(b.dataset.approve||b.dataset.decline));if(!p)return;
  const target=requestRef(date,p.role,p.uid);
  save(async()=>{await runTransaction(db,async tx=>{
   const req=await tx.get(target);if(!req.exists()||req.data().status!=="pending")throw Error("Request is no longer pending.");
   if(b.dataset.decline){tx.update(target,{status:"declined"});return;}
   const rr=await tx.get(ref(p.role)), ww=await tx.get(weekRef(p.role,date));const person=members.find(m=>m.id===p.uid);
   const r=rr.data()||{},w=ww.data()||{};
   if(w.substituteUid||(!w.unavailable&&r.uid))throw Error("This position is already filled.");
   if(!person)throw Error("Member is no longer approved.");
   tx.set(weekRef(p.role,date),{unavailable:true,substituteUid:p.uid,substituteName:person.name});
   tx.update(target,{status:"approved"});
  });if(b.dataset.approve){await alertRoster("approval",date,p.role,p.uid);await alertRoster("filled",date,p.role); }});return;
 }
 if(b.dataset.week){const d=new Date(day+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+Number(b.dataset.week));day=dateKey(d);watchWeek();}else if(b.dataset.availability){const id=b.dataset.availabilityRole,target=weekRef(id,date),unavailable=b.dataset.availability==="unavailable",expected=actual(id).w.substituteUid||"";if(!admin&&regular.get(id)?.uid!==user.uid)return;if(!unavailable&&expected&&!confirm("Mark the regular volunteer available and release the assigned substitute for this service?"))return;
 save(async()=>{const opened=await runTransaction(db,async tx=>{const rr=await tx.get(ref(id)),snap=await tx.get(target),w=snap.data()||{};if(!rr.data()?.uid||(!admin&&rr.data().uid!==user.uid))throw Error("Regular assignment changed.");if(!unavailable&&(w.substituteUid||"")!==expected)throw Error("The substitute assignment changed. Review the roster before changing availability.");tx.set(target,{unavailable,substituteUid:unavailable?(w.substituteUid||""):"",substituteName:unavailable?(w.substituteName||""):""});return unavailable&&!w.unavailable;});if(!unavailable&&regular.get(id)?.uid===user.uid)void offerVolunteerPhoneAlerts(user.uid);if(opened&&date>=sunday())await alertRoster("absence",date,id);});}};
 const change=e=>{const id=e.target.dataset.regular||e.target.dataset.sub;if(!id||!admin)return;const uid=e.target.value,n=members.find(m=>m.id===uid)?.name||"";const date=day,wasFilled=!!actual(id).uid,oldRegular=actual(id).r.uid,oldSub=actual(id).w.substituteUid;const notify=async(kind)=>{if(!uid||uid.startsWith("roster:")||uid===(kind==="regular"?oldRegular:oldSub))return;try{const result=await assignmentAlert(user,{kind,role:id,date,target:uid});feedback="Assignment saved. Inbox alert created; "+result.sent+" phone alerts accepted, "+result.failed+" failed.";}catch(e){feedback="Assignment saved, but notification not confirmed: "+e.message;}};if(e.target.dataset.regular)save(async()=>{await setDoc(ref(id),{uid,name:n});await notify("regular");if(wasFilled&&!uid&&!actual(id).w.substituteUid&&date>=sunday())await alertRoster("vacancy",date,id);});else {const target=weekRef(id);save(async()=>{const opened=await runTransaction(db,async tx=>{const rr=await tx.get(ref(id)),s=await tx.get(target),w=s.data()||{};if(uid&&rr.data()?.uid&&!w.unavailable&&!w.substituteUid)throw Error("Mark the regular volunteer unavailable first.");tx.set(target,{unavailable:uid?true:!!w.unavailable,substituteUid:uid,substituteName:n});return !!w.substituteUid&&!uid&&(w.unavailable||!rr.data()?.uid);});await notify("substitute");if(opened&&date>=sunday())await alertRoster("vacancy",date,id);});}};
 root.addEventListener("click",click);root.addEventListener("change",change);
 const stop=onSnapshot(collection(db,"sundayRoles"),s=>{regular=new Map(s.docs.map(d=>[d.id,d.data()]));ready=true;render();},()=>{error="Sunday roster unavailable. Please contact an administrator.";render();});
 backupStop=onSnapshot(admin?collection(db,"sundayBackups"):query(collection(db,"sundayBackups"),where("uids","array-contains",user.uid)),snap=>{backups=new Map(snap.docs.map(d=>[d.id,d.data().uids||[]]));backupReady=true;render();},()=>{error="Unable to load approved substitute assignments.";render();});
 if(admin)preferenceStop=onSnapshot(collection(db,"substitutePreferences"),snap=>{preferences=new Map(snap.docs.map(d=>[d.id,d.data().roles||[]]));render();},()=>{feedback="Unable to load member substitute preferences.";render();});
 if(admin)Promise.all([fullAdmin?getDocs(collection(db,"users")).then(s=>s.docs.filter(d=>d.data().status==="approved").map(d=>({id:d.id,name:d.data().displayName||"Member"}))):ministryMembers("worship"),getDocs(collection(db,"rosterMembers"))]).then(([s,m])=>{members=s.concat(m.docs.filter(d=>!d.data().archived).map(d=>({id:"roster:"+d.id,name:d.data().name}))).sort((a,b)=>a.name.localeCompare(b.name));render();}).catch(()=>{error="Unable to load approved members.";render();});
 templateStop=onSnapshot(collection(db,"sundayTemplate"),snap=>{template=new Map(snap.docs.map(d=>[d.id,d.data()]));templateReady=true;render();},()=>{error="Unable to load service template.";render();});
 watchWeek();
 return ()=>{disposed=true;stop();weekStop();requestStop();backupStop();preferenceStop();templateStop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
