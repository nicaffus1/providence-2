import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {assignmentAlert} from "./assignment-alert.js";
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
 let disposed=false,stop=()=>{},generation=0,loaded=false,data={},busy=false,message="",members=[],groupList=[],expanded="",selectedGroup="",audienceReady=false;
 const ref=(m=month)=>doc(db,"nurseryMonths",m);
 const slotKey=(date,kind)=>date+"_"+kind;
 const title=()=>new Date(month+"-01T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
 const link=()=>location.origin+location.pathname+"#serve?section=nursery&month="+month;
 const upcoming=()=>{const d=new Date(today().slice(0,7)+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return key(d).slice(0,7);};
 const shareText=()=> "Please sign up to help with "+(fullAdmin?"Nursery & Children’s Church":scope==="cc"?"Children’s Church":"Nursery")+" for "+title()+" at Providence. Choose an open Sunday here: "+link();
 const opts=uid=>'<option value="">Choose member</option>'+members.map(m=>'<option value="'+esc(m.id)+'" '+(uid===m.id?"selected":"")+'>'+esc(m.name)+'</option>').join("");
 function invitationPanel(published){
  const disabled=busy?'disabled':'';
  const openCount=monthlySlots(month).filter(id=>(fullAdmin||id.endsWith("_"+scope))&&id.slice(0,10)>=today()&&!data.slots?.[id]?.uid).length;
  const upcomingCount=monthlySlots(month).filter(id=>(fullAdmin||id.endsWith("_"+scope))&&id.slice(0,10)>=today()).length;
  return '<section class="nursery-admin nursery-invitation" aria-label="Volunteer invitations"><div class="nursery-admin-heading"><h3>Invite Volunteers</h3>'+(published?'<span class="nursery-signup-state is-open">Signups open</span>':'')+'</div><p class="section-note">'+(published?(upcomingCount?(openCount?openCount+' upcoming '+(openCount===1?'spot needs':'spots need')+' a volunteer.':'All upcoming spots are filled.'):'This month’s services have ended.'):'Open this month’s signup so members can choose available dates.')+'</p>'+
  (!published?(fullAdmin?'<button type="button" class="button nursery-invite-primary" data-publish '+disabled+'>Open member signups</button>':'<p class="section-note">A full administrator can open this shared month, or the monthly automation will open a new schedule.</p>'):upcomingCount?'<label for="nurseryInviteAudience">Notify</label><select id="nurseryInviteAudience" class="field" data-audience '+(!audienceReady||busy?'disabled':'')+'><option value="">'+(fullAdmin?"All approved members":"Choose a ministry group or member")+'</option>'+groupList.map(g=>'<option value="'+esc(g.id)+'" '+(selectedGroup===g.id?'selected':'')+'>'+esc(g.name)+'</option>').join("")+(!fullAdmin?members.map(p=>'<option value="person:'+esc(p.id)+'" '+(selectedGroup==="person:"+p.id?"selected":"")+'>'+esc(p.name)+'</option>').join(""):"")+'</select><button type="button" class="button nursery-invite-primary" data-notify '+(busy||!audienceReady?'disabled':'')+'>Send Push Notification</button><div class="nursery-invite-secondary"><button type="button" class="button outline" data-text '+disabled+'>Send Text</button><button type="button" class="button outline" data-copy '+disabled+'>Copy Invitation</button></div>':'')+
  (message?'<p class="nursery-invite-feedback section-note" role="status">'+esc(message)+'</p>':"")+'</section>';
 }
 function draw(){
  if(disposed)return;
  const slots=data.slots||{},dates=monthSundays(month),published=data.published===true;
  const legacy=Object.entries(slots).filter(([id])=>!monthlySlots(month).includes(id));
  const filled=dates.reduce((n,d)=>n+kindsFor(d).filter(([k])=>slots[slotKey(d,k)]?.uid).length,0);
  root.innerHTML='<section class="card nursery-card"><div class="nursery-month-nav"><button type="button" data-month="-1" aria-label="Previous month">‹</button><h2>'+esc(title())+'</h2><button type="button" data-month="1" aria-label="Next month">›</button></div>'+(admin?'<button type="button" class="nursery-next" data-next>Plan next month</button>':"")+'<p class="section-note nursery-month-summary">'+(loaded?(published?filled+' of '+monthlySlots(month).length+' spots filled':admin?"Draft · not open for signup":"Signups are not open for this month."):"Loading schedule…")+'</p>'+(message&&!(admin&&loaded)?'<p class="section-note" role="status">'+esc(message)+'</p>':"")+
  (loaded&&(published||admin)?dates.map(date=>'<div class="nursery-date"><h3>'+esc(new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"}))+'</h3>'+kindsFor(date).map(([kind,label])=>{const id=slotKey(date,kind),p=slots[id],mine=p?.uid===user.uid,past=date<today();return '<div class="nursery-slot"><div><strong>'+label+'</strong><small>'+esc(p?.name||"Open spot")+'</small>'+(mine?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>Your assignment</span>':"")+'</div><div class="nursery-slot-actions">'+(p?.uid?'<span class="nursery-filled">Filled</span>':"")+(published&&!past&&(!p?.uid||mine)?'<button type="button" aria-label="'+(mine?"Cancel signup for ":"Sign up for ")+esc(label)+" on "+esc(date)+'" data-slot="'+esc(id)+'" data-action="'+(mine?"cancel":"join")+'" '+(busy?"disabled":"")+'>'+(mine?"Cancel":"Sign up")+'</button>':"")+(canManage(id)?'<button type="button" data-manage="'+esc(id)+'" aria-expanded="'+(expanded===id)+'">Manage</button>':"")+'</div></div>'+(canManage(id)&&expanded===id?'<div class="nursery-manage"><select class="field" data-assignee="'+esc(id)+'">'+opts(p?.uid)+'</select><button type="button" data-assign="'+esc(id)+'" '+(busy?"disabled":"")+'>Assign</button>'+(p?.uid?'<button type="button" data-clear="'+esc(id)+'" '+(busy?"disabled":"")+'>Clear</button>':"")+'</div>':"");}).join("")+'</div>').join(""):"")+
  (admin&&legacy.length?'<details><summary>Previous extra Children’s Church assignments</summary>'+legacy.map(([id,p])=>'<p>'+esc(id.slice(0,10))+' · '+esc(p.name)+'</p>').join("")+'</details>':"")+
  (admin&&loaded?invitationPanel(published)+'<a class="workflow-row" href="#admin-groups">Manage Groups ›</a>':"")+'</section>';
 }
 function watch(){stop();const token=++generation;loaded=false;data={};expanded="";message="";draw();stop=onSnapshot(ref(),s=>{if(disposed||token!==generation)return;data=s.data()||{};loaded=true;draw();},()=>{if(token!==generation)return;message="Unable to load monthly schedule.";draw();});}
 async function run(fn){if(busy)return;busy=true;message="";draw();try{await fn();}catch(e){message=e.message||"Could not complete action.";}finally{busy=false;draw();}}
 const change=e=>{if(e.target.hasAttribute("data-audience"))selectedGroup=e.target.value;};
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;const m=month;
 if(b.dataset.month||b.hasAttribute("data-next")){followingDefault=false;const d=new Date(month+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+Number(b.dataset.month||0));month=b.hasAttribute("data-next")?upcoming():key(d).slice(0,7);watch();return;}
 if(b.dataset.manage&&canManage(b.dataset.manage)){expanded=expanded===b.dataset.manage?"":b.dataset.manage;draw();return;}
 if(b.hasAttribute("data-copy")){run(async()=>{await navigator.clipboard.writeText(shareText());message="Invitation copied.";});return;}
 if(b.hasAttribute("data-text")){location.href="sms:" + (/iPhone|iPad|iPod/.test(navigator.userAgent)?"&":"?")+"body="+encodeURIComponent(shareText());return;}
 if(admin&&b.hasAttribute("data-notify")&&audienceReady&&data.published){if(!fullAdmin){if(!selectedGroup){message="Choose a ministry group or member.";draw();return;}const target=selectedGroup.startsWith("person:")?selectedGroup:"group:"+selectedGroup;if(!confirm("Send this ministry signup invitation?"))return;run(async()=>{message=await ministryMessage(scope,target,(scope==="cc"?"Children’s Church":"Nursery")+" — "+title(),shareText(),true,month);});return;}const group=groupList.find(g=>g.id===selectedGroup);if(selectedGroup&&!group){message="Choose an available group.";draw();return;}const recipientIds=group?group.memberIds.filter(id=>members.some(p=>p.id===id)):null;if(group&&!recipientIds.length){message="This group has no approved members.";draw();return;}if(!confirm("Send this month's signup invitation to "+(group?group.name:"all approved members")+"?"))return;run(async()=>{const notice=await addDoc(collection(db,"notifications"),{title:"Nursery & Children’s Church — "+title(),body:shareText(),audience:group?"targeted":"members",...(group?{recipientIds,kind:"general",linkTab:""}:{kind:"serve",linkTab:"serve"}),active:true,createdBy:user.uid,createdAt:serverTimestamp()});try{const r=await sendPhonePush(notice.id);message="Invitation saved to inboxes. Phone alerts: "+r.sent+" accepted, "+r.failed+" failed.";}catch(err){message="Invitation saved to inboxes. Phone alert not confirmed: "+err.message;}});return;}
 if(fullAdmin&&b.hasAttribute("data-publish")&&!data.published){run(async()=>{await runTransaction(db,async tx=>{const s=await tx.get(ref(m)),v=s.data()||{};tx.set(ref(m),{published:true,slots:v.slots||{},allowedSlots:[...new Set([...monthlySlots(m),...Object.keys(v.slots||{})])]});});message="Member signups are open.";});return;}
 const id=b.dataset.slot||b.dataset.assign||b.dataset.clear;if(!id||!monthlySlots(m).includes(id))return;
 const assigned=b.dataset.assign?root.querySelector('[data-assignee="'+id+'"]')?.value:"";
 const action=b.dataset.action||(b.dataset.assign?"assign":"clear");
 if((action==="assign"||action==="clear")&&!canManage(id))return;if(action==="assign"&&!assigned){message="Choose a member first.";draw();return;}
 if(action==="cancel"&&!confirm("Cancel your signup for this Sunday?"))return;
 if(action==="clear"&&!confirm("Clear this assignment?"))return;
 run(async()=>{const changed=await runTransaction(db,async tx=>{const s=await tx.get(ref(m)),v=s.data()||{},slots={...(v.slots||{})},p=slots[id];if(action==="join"){if(!v.published||id.slice(0,10)<today()||p?.uid)throw Error("This spot is no longer available.");slots[id]={uid:user.uid,name:profile.displayName};}else if(action==="cancel"){if(!v.published||p?.uid!==user.uid||id.slice(0,10)<today())throw Error("This signup cannot be cancelled.");delete slots[id];}else if(action==="assign"){const member=members.find(p=>p.id===assigned);if(!member)throw Error("Member not found.");slots[id]={uid:member.id,name:member.name};}else delete slots[id];tx.set(ref(m),{published:!!v.published,slots,allowedSlots:fullAdmin?[...new Set([...monthlySlots(m),...Object.keys(slots)])]:v.allowedSlots,lastChanged:id});return action==="assign"&&p?.uid!==assigned;});if(action==="join"||(changed&&assigned===user.uid))void offerVolunteerPhoneAlerts(user.uid);if(changed){try{const result=await assignmentAlert(user,{kind:"nursery",slot:id,target:assigned});message="Assignment saved. Inbox alert created; "+result.sent+" phone alerts accepted, "+result.failed+" failed.";}catch(e){message="Assignment saved, but notification not confirmed: "+e.message;}}});
 };
 root.addEventListener("click",click);root.addEventListener("change",change);
 if(admin)Promise.all(fullAdmin?[getDocs(query(collection(db,"users"),where("status","==","approved"))).then(p=>p.docs.map(d=>({id:d.id,name:d.data().displayName||"Member"}))),unifiedGroups().then(g=>g.groups)]:[ministryMembers(scope),ministryGroups(scope)]).then(([p,g])=>{if(disposed)return;members=p.sort((a,b)=>a.name.localeCompare(b.name));groupList=g.sort((a,b)=>a.name.localeCompare(b.name));audienceReady=true;draw();}).catch(()=>{message="Unable to load members or groups.";draw();});
 const rollover=()=>{if(disposed||busy||!followingDefault||expanded)return;const next=defaultNurseryMonth();if(month!==next){month=next;watch();}};
 const clock=setInterval(rollover,60000);document.addEventListener("visibilitychange",rollover);
 watch();return ()=>{disposed=true;clearInterval(clock);document.removeEventListener("visibilitychange",rollover);stop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
