import {defaultCategories,watchCategories,categoryOptions,manageCategories} from "./need-categories.js?v=268";
import {workflowNotice,workflowCall} from "./workflow-client.js?v=236";
import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {chooseVolunteerNotification,volunteerNoticeResult} from "./event-needs-editor.js?v=268";
// A practical, members-only help board with private volunteer responses.
import {db} from "./firebase.js";
import {collection,doc,addDoc,onSnapshot,query,where,serverTimestamp,updateDoc,setDoc,deleteDoc} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {needStatus,centralMinute} from "./automation-config.js?v=207";
import {validDate} from "./church-workflows.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let events=new Map(),prefillUsed=false,eventsReady=false,editing="",editDraft=null,timer=null,needsLoaded=false,needsError=false,eventError=false,offerErrors=new Set(),offerBusy=new Set();
const effective=r=>r.status==="open"&&r.eventId&&!eventsReady?"checking":needStatus(r,events.get(r.eventId));
const calendarAdmin=()=>approved()&&(profile?.role==="admin"||profile?.pagePermissions?.includes("calendar"));
const manage=r=>r.authorId===user?.uid||admin()||events.get(r.eventId)?.createdBy===user?.uid;
let root=null,user=null,profile=null,stops=[],requests=new Map(),responseStops=new Map(),responses=new Map(),seen=new Set(),message="",embedded=false;
const approved=()=>!!user&&profile?.status==="approved";
const admin=()=>approved()&&(profile?.role==="admin"||profile?.pagePermissions?.includes("needs"));
const categories={"Church Events":["Event Setup & Cleanup"],"Meals & Care":["Meals","Groceries & Essentials","Elderly & Homebound Support","Hospital & Recovery Support","Bereavement Support","Clothing & Household Items"],"Home & Property":["Home or yard","Home Repairs","Cleaning & Organizing","Moving & Heavy Lifting","Church Projects & Maintenance"],"Transportation & Errands":["Transportation","Errands & Shopping","Vehicle Help"],"Other Needs":["Childcare","Technology Help","Other"]};
let boardFilter="all",needCategories=defaultCategories();
const categoryLabel=id=>needCategories.find(r=>r.id===id)?.label||id;
const groupOf=r=>Object.keys(categories).find(k=>categories[k].includes(r.category))||categoryLabel(r.category)||"Other Needs";
const helping=id=>(responses.get(id)||[]).some(x=>x.memberId===user?.uid);
const dateOf=r=>events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate||"9999-12-31";
const limitOf=r=>Number.isInteger(r.volunteerLimit)?r.volunteerLimit:0;
const countOf=r=>Number.isInteger(r.volunteerCount)?r.volunteerCount:null;
const full=r=>limitOf(r)>0&&countOf(r)!==null&&countOf(r)>=limitOf(r);
function groupMarkup(items){
 const sorted=[...items].sort((a,b)=>Number(!!b[1].urgent)-Number(!!a[1].urgent)||dateOf(a[1]).localeCompare(dateOf(b[1]))||a[1].title.localeCompare(b[1].title));
 const groups=new Map();
 for(const [id,r] of sorted){const group=r.eventId?"event:"+r.eventId:groupOf(r);if(!groups.has(group))groups.set(group,[]);groups.get(group).push([id,r]);}
 return [...groups].map(([group,rows])=>{const event=group.startsWith("event:")?events.get(group.slice(6)):null;return '<section class="needs-group"><div class="help-list-heading"><div><h2>'+esc(event?.title||(group.startsWith("event:")?"Church event":group))+'</h2>'+(event?'<small>'+esc(formatDate(event.startsAt.slice(0,10)))+'</small>':"")+'</div><span class="muted">'+rows.length+'</span></div>'+rows.map(([id,r])=>card(id,r)).join("")+'</section>';}).join("");
}
function draw(){
 if(!root)return;
 const expanded=new Set([...root.querySelectorAll("details[data-need][open]")].map(el=>el.dataset.need));
 const draft=root.querySelector("#newNeedForm");const draftValues=draft?Object.fromEntries(new FormData(draft)):null;const creating=!!draft?.closest("details")?.open;
 const ef=root.querySelector("#editNeedForm");if(ef&&editing)editDraft=Object.fromEntries(new FormData(ef));
 const completedOpen=!!root.querySelector(".help-completed")?.open,advancedOpen=!!root.querySelector(".needs-advanced")?.open;
 const items=[...requests.entries()].filter(([id,x])=>x.status==="open"||manage(x)).sort((a,b)=>(b[1].createdAt?.toMillis?.()||0)-(a[1].createdAt?.toMillis?.()||0));
 const params=new URLSearchParams(location.hash.split("?")[1]);const requestedId=params.get("need");const eventId=params.get("event")||"";
 const selected = items.findIndex(([id])=>id===requestedId);
 if(selected>0) items.unshift(items.splice(selected,1)[0]);
 const active=items.filter(([id,r])=>effective(r)==="open"&&(boardFilter==="all"||boardFilter==="mine"&&helping(id)||boardFilter==="posted"&&r.authorId===user?.uid));
 const pending=items.filter(([id,r])=>r.status==="pending"&&(admin()||r.authorId===user?.uid)&&boardFilter!=="mine"&&(boardFilter!=="posted"||r.authorId===user?.uid));
 const history=items.filter(([id,r])=>!["open","checking","pending"].includes(effective(r))&&(boardFilter==="all"||boardFilter==="mine"&&helping(id)||boardFilter==="posted"&&r.authorId===user?.uid));
 root.innerHTML=(embedded?'':'<a class="help-back" href="#serve?section=needs">‹ Serve</a><header class="resource-intro help-intro"><h1>Church Needs &amp; Help</h1><p class="muted">Share practical needs and lend a helping hand.</p></header>')+
 (!approved()?'<article class="card">Sign in with an approved church account to view or offer help.</article>':
 '<section class="card help-board-card"><header class="help-board-heading serve-common-heading"><h2>Church Needs</h2></header>'+(admin()?'<div class="needs-admin-toolbar"><button type="button" data-manage-categories><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="16" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/></svg><span>Manage categories</span><span aria-hidden="true">›</span></button></div>':"")+'<p class="section-note needs-intro">Find a way to help or share a need.</p><details class="resource-create help-create"><summary><span>+ Share a need</span><svg class="serve-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></summary><form id="newNeedForm" class="stack">'+
 '<label>What is needed?<input class="field" name="title" required minlength="3" maxlength="120" placeholder="A meal, a ride, help moving…"></label>'+
 '<label>Category<select class="field" name="category">'+categoryOptions(needCategories)+'</select></label>'+
 '<label>Details<textarea class="field" name="details" required minlength="5" maxlength="800" rows="2"></textarea></label>'+
 '<label>When is help needed? <span class="muted">(optional)</span><input class="field" name="needDate" type="date"></label><details class="needs-advanced" '+(advancedOpen?"open":"")+'><summary>Additional options</summary><label>Volunteers needed (optional)<input class="field" name="volunteerLimit" type="number" min="1" max="100" placeholder="No limit"></label><label class="needs-urgent-toggle"><input type="checkbox" name="urgent" value="yes"> Time-sensitive need</label><label>Related event (optional)<select class="field" name="eventId"><option value="">Standalone need</option>'+[...events].filter(([,v])=>v.active&&v.endsAt>centralMinute()).map(([id,v])=>'<option value="'+esc(id)+'">'+esc(v.title)+' · '+esc(v.startsAt.slice(0,10))+'</option>').join("")+'</select></label>'+
 '<label>Time (optional)<input class="field" name="needTime" type="time"></label><label>Expiration date (optional)<input class="field" name="expiresOn" type="date"></label><p class="section-note">Standalone dated needs appear on the calendar. Event-linked needs appear inside their event only.</p></details>'+ 
 '<p class="section-note">Please avoid posting sensitive personal details.</p><p class="section-note">An administrator reviews your need before it is visible to the church.</p><button class="button" type="submit">Submit need</button></form></details>'+
 (message?'<p class="notice" role="status">'+esc(message)+'</p>':"")+
 ('<div class="needs-filter" role="group" aria-label="Filter church needs">'+[["all","All needs"],["mine","I’m helping"],["posted","My posted needs"]].map(([k,label])=>'<button type="button" data-needs-filter="'+k+'" aria-pressed="'+(boardFilter===k)+'">'+label+'</button>').join("")+'</div><section class="help-list">'+(groupMarkup(active)||(needsError?'<p class="error">Some needs could not be loaded. Refresh to try again.</p>':!needsLoaded?'<p class="muted">Loading church needs…</p>':boardFilter==="mine"&&items.some(([id,r])=>effective(r)==="open"&&!responses.has(id))?'<p class="muted">Checking your commitments…</p>':'<p class="muted help-empty">'+(boardFilter==="mine"?"You have no current commitments.":boardFilter==="posted"?"You have no open posted needs.":"There are no open needs right now.")+'</p>'))+'</section>'+(pending.length?'<section class="needs-group needs-pending"><div class="help-list-heading"><h2>'+ (admin()?"Awaiting approval":"My pending requests")+'</h2><span>'+pending.length+'</span></div>'+pending.map(([id,r])=>card(id,r)).join("")+'</section>':"")+(history.length?'<details class="help-completed" '+(completedOpen?"open":"")+'><summary>Need history</summary>'+history.map(([id,r])=>card(id,r)).join("")+'</details>':"")+'</section>'));
 for(const el of root.querySelectorAll("details[data-need]"))if(expanded.has(el.dataset.need)||el.dataset.need===requestedId||el.dataset.need===editing)el.open=true;
 const form=root.querySelector("#newNeedForm");if(form&&draftValues){for(const [k,v] of Object.entries(draftValues))if(form.elements.namedItem(k)){const el=form.elements.namedItem(k);if(el.type==="checkbox")el.checked=v==="yes";else el.value=v;}if(creating)form.closest("details").open=true;}
 if(form&&eventId&&events.has(eventId)&&!prefillUsed){form.elements.eventId.value=eventId;form.closest("details").open=params.get("create")==="1";form.querySelector(".needs-advanced").open=true;prefillUsed=true;}
 if(form){const choose=()=>{const linked=events.get(form.elements.eventId.value);form.elements.needDate.disabled=!!linked;form.elements.expiresOn.disabled=!!linked;if(linked)form.elements.needDate.value=linked.startsAt.slice(0,10);};form.elements.eventId.addEventListener("change",choose);choose();}
 root.querySelectorAll("[data-needs-filter]").forEach(b=>b.onclick=()=>{boardFilter=b.dataset.needsFilter;draw();});
 root.querySelector("[data-manage-categories]")?.addEventListener("click",()=>manageCategories());
 form?.addEventListener("submit",createNeed);
 root.querySelectorAll("[data-invite-need]").forEach(b=>b.onclick=async()=>{b.disabled=true;try{const input={kind:"need",id:b.dataset.inviteNeed},p=await workflowCall("/invite-interested",{...input,preview:true});if(!p.recipients)message="No matching interested volunteers.";else if(confirm("Invite "+p.recipients+" interested members?")){const r=await workflowCall("/invite-interested",input);message="Invitation queued for "+r.recipients+" interested members.";}}catch(e){message=e.message;}draw();});
 root.querySelectorAll("[data-need-review]").forEach(b=>b.onclick=async()=>{if(b.disabled)return;b.disabled=true;try{await workflowCall("/need-review",{id:b.dataset.reviewId,action:b.dataset.needReview});message=b.dataset.needReview==="approve"?"Need approved. Requester notification queued.":"Need declined. Requester notification queued.";}catch(e){message=e.message||"Unable to review need.";}draw();});
 root.querySelectorAll("[data-help-offer]").forEach(b=>b.addEventListener("click",()=>toggleOffer(b.dataset.helpOffer)));
 root.querySelectorAll("[data-help-close]").forEach(b=>b.addEventListener("click",()=>changeStatus(b.dataset.helpClose,"completed")));
 root.querySelectorAll("[data-help-cancel]").forEach(b=>b.onclick=()=>changeStatus(b.dataset.helpCancel,"canceled"));
 root.querySelectorAll("[data-help-reopen]").forEach(b=>b.onclick=()=>changeStatus(b.dataset.helpReopen,"open"));
 root.querySelectorAll("[data-help-edit]").forEach(b=>b.onclick=()=>{editing=b.dataset.helpEdit;editDraft=null;draw();});
 root.querySelector("[data-edit-dismiss]")?.addEventListener("click",()=>{editing="";editDraft=null;draw();});
 const editor=root.querySelector("#editNeedForm");if(editor){if(editDraft)for(const [k,v] of Object.entries(editDraft)){if(editor.elements.namedItem(k))editor.elements.namedItem(k).value=v;}editor.onsubmit=saveEdit;}

 syncOffers(items);
}
function formatDate(d){if(!validDate(d))return d||"";return new Date(d+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"short",month:"short",day:"numeric",timeZone:"UTC"});}
function formatTime(t){const [h,m]=String(t).split(":").map(Number);return (h%12||12)+":"+String(m).padStart(2,"0")+(h<12?" AM":" PM");}
function card(id,r){
 const own=manage(r),offer=responses.get(id)||[],mine=offer.some(x=>x.memberId===user.uid),offerReady=responses.has(id)&&!offerErrors.has(id);
 const date=events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate;const dateLabel=date?formatDate(date)+(r.needTime?" · "+formatTime(r.needTime):r.eventId?" · During event":""):"Flexible date";
 return '<details class="help-item help-row" data-need="'+esc(id)+'"><summary><span><strong>'+esc(r.title)+'</strong><small class="help-summary-date">'+esc(dateLabel)+'</small>'+(limitOf(r)&&countOf(r)!==null?'<small>'+countOf(r)+' of '+limitOf(r)+' volunteers</small>':"")+(r.urgent&&effective(r)==="open"?'<small class="needs-urgent-label">Time-sensitive</small>':"")+(mine&&effective(r)==="open"?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>You’re helping</span>':"")+'</span><span class="help-row-end"><span class="help-status '+(effective(r)==="open"?(full(r)?"is-filled":"is-open"):effective(r)==="pending"?"is-pending":effective(r)==="completed"?"is-completed":"is-closed")+'">'+(effective(r)==="open"?(full(r)?"Filled":"Open"):effective(r)==="pending"?"Pending approval":effective(r)==="declined"?"Declined":effective(r)==="expired"?"Expired":effective(r)==="canceled"?"Canceled":"Completed")+'</span><svg class="serve-chevron" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></span></summary><div class="help-expanded">'+
 (r.eventId?'<div class="help-context"><div class="help-event-label"><span>Event</span><strong>'+esc(events.get(r.eventId)?.title||"Linked event (unavailable)")+'</strong></div></div>':"")+
 '<small class="section-note">Posted by '+esc(r.authorName)+' · '+esc(categoryLabel(r.category))+'</small><p class="help-description">'+esc(r.details).replace(/\n/g,"<br>")+'</p>'+
 (r.status!=="pending"&&r.status!=="declined"&&(own||admin())?'<div class="help-volunteers"><strong>Volunteers <span class="help-volunteer-count">'+offer.length+'</span></strong>'+
 (!offerReady?'<p class="muted">'+(offerErrors.has(id)?"Unable to load offers. Refresh to retry.":"Loading offers…")+'</p>':offer.length?'<ul>'+offer.map(x=>'<li>'+esc(x.memberName)+'</li>').join("")+'</ul>':'<p class="muted">No offers yet</p>')+'</div>':"")+
 '<div class="help-actions">'+(effective(r)==="open"?'<button type="button" class="help-action help-action-primary" data-help-offer="'+esc(id)+'" '+(!offerReady||offerBusy.has(id)||(!mine&&full(r))?"disabled":"")+'>'+(!offerReady?offerErrors.has(id)?"Offers unavailable":"Checking response…":mine?"Withdraw offer":full(r)?"All spots filled":"I can help")+'</button>':"")+
 (r.status==="open"&&admin()&&!full(r)?'<button type="button" class="help-action" data-invite-need="'+esc(id)+'">Invite interested volunteers</button>':"")+(r.status==="pending"&&admin()?'<button type="button" class="help-action help-action-primary" data-need-review="approve" data-review-id="'+esc(id)+'">Approve</button><button type="button" class="help-action" data-need-review="decline" data-review-id="'+esc(id)+'">Decline</button>':"")+(own&&r.status!=="declined"?'<button type="button" class="help-action" data-help-edit="'+esc(id)+'">Edit</button>':"")+
 (effective(r)==="open"&&own?'<button type="button" class="help-action" data-help-close="'+esc(id)+'">✓ Mark complete</button><button type="button" class="help-action" data-help-cancel="'+esc(id)+'">Cancel need</button>':"")+
 (own&&["completed","canceled"].includes(r.status)&&needStatus({...r,status:"open"},events.get(r.eventId))==="open"?'<button type="button" class="help-action" data-help-reopen="'+esc(id)+'">Reopen</button>':"")+'</div>'+
 (own&&r.eventId&&effective(r)!=="open"&&needStatus({...r,status:"open"},events.get(r.eventId))!=="open"?'<p class="section-note">This need follows its linked event. Reschedule or restore the event to a future date to reopen expired needs.</p>'+(calendarAdmin()?'<a class="help-action" href="#calendar?editEvent='+encodeURIComponent(r.eventId)+'">Manage linked event ›</a>':""):"")+
 (editing===id&&own?editMarkup(r):"")+
 '</div></details>';
}
function syncOffers(items){
 items=items.filter(([,r])=>!["pending","declined"].includes(r.status));const wanted=new Set(items.map(([id])=>id));
 for(const [id,stop] of responseStops){if(!wanted.has(id)){stop();responseStops.delete(id);responses.delete(id);}}
 for(const [id,r] of items){
  if(responseStops.has(id))continue;
  const viewingAll=manage(r);
  const path=viewingAll?collection(db,"helpRequests",id,"offers"):doc(db,"helpRequests",id,"offers",user.uid);
  const stop=onSnapshot(path,s=>{offerErrors.delete(id);responses.set(id,viewingAll?s.docs.map(d=>d.data()):(s.exists()?[s.data()]:[]));draw();},()=>{offerErrors.add(id);draw();});
  responseStops.set(id,stop);
 }
}
async function createNeed(e){
 e.preventDefault();if(!approved())return;
 const f=e.currentTarget;
 const title=String(f.elements.namedItem("title").value).trim(),details=String(f.elements.namedItem("details").value).trim(),category=f.elements.namedItem("category").value;
 const expiresOn=f.elements.expiresOn.value,volunteerLimit=Number(f.elements.volunteerLimit.value||0),urgent=f.elements.urgent.checked;
 if(!Number.isInteger(volunteerLimit)||volunteerLimit<0||volunteerLimit>100)return;
 const eventId=f.elements.eventId.value,linked=events.get(eventId),needDate=linked?linked.startsAt.slice(0,10):f.elements.needDate.value,needTime=f.elements.needTime.value;
 if(eventId&&(!linked||linked.endsAt<=centralMinute())){message="Choose an available event.";draw();return;}
 if(title.length<3||details.length<5)return;
 if((needDate&&!validDate(needDate))||(needTime&&(!needDate||!/^([01]\d|2[0-3]):[0-5]\d$/.test(needTime)))){message="Choose a valid date before adding a time.";draw();return;}
 try{const posted=await addDoc(collection(db,"helpRequests"),{title,details,category,authorId:user.uid,authorName:profile.displayName||"Church Member",status:"pending",...(volunteerLimit?{volunteerLimit}:{}),...(urgent?{urgent:true}:{}),...(needDate?{needDate,needTime}:{}),...(!eventId&&expiresOn?{expiresOn}:{}),...(eventId?{eventId}:{}),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});const live=root?.querySelector("#newNeedForm");if(live){live.reset();live.closest("details").open=false;}boardFilter="posted";message="Your need is awaiting approval.";draw();const result=await workflowNotice("need-created",posted.id);message="Submitted for approval. "+result;draw();}
 catch(err){message="Could not post: "+(err.code||"check access");draw();}
}
async function toggleOffer(id){
 const r=requests.get(id);if(!r||effective(r)!=="open"||(!helping(id)&&full(r))||!approved()||!responses.has(id)||offerErrors.has(id)||offerBusy.has(id))return;
 offerBusy.add(id);draw();
 const ref=doc(db,"helpRequests",id,"offers",user.uid);
 try{
  const withdrawing=(responses.get(id)||[]).some(x=>x.memberId===user.uid);await workflowCall("/need-offer",{id,action:withdrawing?"withdraw":"join"});if(!withdrawing)void offerVolunteerPhoneAlerts(user.uid);
  message=(responses.get(id)||[]).some(x=>x.memberId===user.uid)?"Your response is saved. Check your current offer below.":"Your response is saved.";draw();
 }catch(err){message="Could not update response: "+(err.message||err.code||"check access");draw();}finally{offerBusy.delete(id);draw();}
}
async function changeStatus(id,status){
 const r=requests.get(id);if(!r||!approved()||!manage(r))return;
 if(["pending","declined"].includes(r.status))return;
 if(status==="open"&&needStatus({...r,status:"open"},events.get(r.eventId))!=="open"){message="Update the date or restore the event before reopening.";draw();return;}const significant=status==="canceled"||status==="open";if(r.status===status)return;const notify=significant?await chooseVolunteerNotification():false;if(notify===null)return;
 try{await updateDoc(doc(db,"helpRequests",id),{status,updatedAt:serverTimestamp()});message="Need updated.";if(significant)message=await volunteerNoticeResult("need",id,notify);draw();}
 catch(err){message="Could not update: "+(err.code||"check access");draw();}
}

function editMarkup(r){return '<form id="editNeedForm" class="stack"><label>Title<input class="field" name="title" required minlength="3" maxlength="120" value="'+esc(r.title)+'"></label><label>Details<textarea class="field" name="details" required minlength="5" maxlength="800">'+esc(r.details)+'</textarea></label><label>Category<select class="field" name="category">'+categoryOptions(needCategories,r.category)+'</select></label><label>'+(r.eventId?"Event date (managed on Calendar)":"Date")+'<input class="field" name="needDate" type="date" '+(r.eventId?"disabled":"")+' value="'+esc(events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate||"")+'"></label><label>Time<input class="field" type="time" name="needTime" value="'+esc(r.needTime||"")+'"></label>'+(!r.eventId?'<label>Expiration date<input class="field" type="date" name="expiresOn" value="'+esc(r.expiresOn||"")+'"></label>':"")+'<label>Volunteers needed (optional)<input class="field" name="volunteerLimit" type="number" min="1" max="100" value="'+(limitOf(r)||"")+'"></label><label class="needs-urgent-toggle"><input type="checkbox" name="urgent" value="yes" '+(r.urgent?"checked":"")+'> Time-sensitive need</label><button class="button" type="submit">Save changes</button><button class="button outline" type="button" data-edit-dismiss>Discard</button></form>';}
async function saveEdit(e){e.preventDefault();const r=requests.get(editing);if(!r||!manage(r))return;const f=e.currentTarget,v=Object.fromEntries(new FormData(f));const needDate=r.eventId?events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate||"":v.needDate||"",volunteerLimit=Number(v.volunteerLimit||0);if(!Number.isInteger(volunteerLimit)||volunteerLimit<0||volunteerLimit>100)return;if(v.title.trim().length<3||v.details.trim().length<5||v.needTime&&!needDate){message="Check the title, details and date.";draw();return;}const id=editing,significant=r.status!=="pending"&&((!r.eventId&&(r.needDate||"")!==needDate)||(r.needTime||"")!==(v.needTime||"")||(!r.eventId&&(r.expiresOn||"")!==(v.expiresOn||"")));const notify=significant?await chooseVolunteerNotification():false;if(notify===null){editing="";editDraft=null;root?.querySelector("#editNeedForm")?.remove();draw();return;}try{await updateDoc(doc(db,"helpRequests",id),{title:v.title.trim(),details:v.details.trim(),category:v.category,volunteerLimit,urgent:v.urgent==="yes",needDate,needTime:v.needTime||"",expiresOn:r.eventId?"":v.expiresOn||"",updatedAt:serverTimestamp()});editing="";editDraft=null;message="Need updated.";if(significant)message=await volunteerNoticeResult("need",id,notify);draw();}catch(err){message="Could not update: "+(err.code||"check access");draw();}}

export function mountHelpBoard(target,currentUser,currentProfile,options={}){
 unmountHelpBoard();root=target;user=currentUser;profile=currentProfile;embedded=!!options.embedded;boardFilter="all";draw();
 if(approved()&&new URLSearchParams(location.hash.split("?")[1]||"").get("create")==="1"){const panel=root?.querySelector(".help-create");if(panel){panel.open=true;requestAnimationFrame(()=>{if(panel.isConnected)panel.scrollIntoView({block:"start"});});}}
 if(!approved())return;
 stops.push(watchCategories(rows=>{needCategories=rows;draw();},()=>{}));
 timer=setInterval(()=>{if(!root?.contains(document.activeElement)||!document.activeElement?.matches("input,textarea,select"))draw();},60000);
 stops.push(onSnapshot((calendarAdmin()?collection(db,"events"):query(collection(db,"events"),where("active","==",true))),s=>{events=new Map(s.docs.map(d=>[d.id,d.data()]));eventsReady=true;eventError=false;draw();},()=>{eventError=true;message="Could not check linked events. Refresh before offering help for an event.";draw();}));
 const all=collection(db,"helpRequests");
 const qs=admin()?[all]:[query(all,where("status","==","open")),query(all,where("authorId","==",user.uid))];
 const sets=qs.map(()=>new Map()),loadedSets=new Set();
 qs.forEach((q,i)=>stops.push(onSnapshot(q,s=>{loadedSets.add(i);needsLoaded=loadedSets.size===qs.length;sets[i]=new Map(s.docs.map(d=>[d.id,d.data()]));requests=new Map(sets.flatMap(x=>[...x]));draw();},()=>{needsError=true;message="Unable to load some requests. Refresh to try again.";draw();})));
}
export function unmountHelpBoard(){stops.forEach(s=>s());stops=[];for(const stop of responseStops.values())stop();responseStops=new Map();responses.clear();requests.clear();events.clear();prefillUsed=false;eventsReady=false;needsLoaded=false;needsError=false;eventError=false;offerErrors.clear();offerBusy.clear();editing="";editDraft=null;clearInterval(timer);timer=null;root=null;user=null;profile=null;message="";needCategories=defaultCategories();}
