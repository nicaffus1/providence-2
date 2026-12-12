import {workflowNotice} from "./workflow-client.js?v=236";
import {offerVolunteerPhoneAlerts} from "./push-client.js?v=211";
import {chooseVolunteerNotification,volunteerNoticeResult} from "./event-needs-editor.js?v=236";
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
function draw(){
 if(!root)return;
 const expanded=new Set([...root.querySelectorAll("details[data-need][open]")].map(el=>el.dataset.need));
 const draft=root.querySelector("#newNeedForm");const draftValues=draft?Object.fromEntries(new FormData(draft)):null;const creating=!!draft?.closest("details")?.open;
 const ef=root.querySelector("#editNeedForm");if(ef&&editing)editDraft=Object.fromEntries(new FormData(ef));
 const completedOpen=!!root.querySelector(".help-completed")?.open;
 const items=[...requests.entries()].filter(([id,x])=>x.status==="open"||manage(x)).sort((a,b)=>(b[1].createdAt?.toMillis?.()||0)-(a[1].createdAt?.toMillis?.()||0));
 const params=new URLSearchParams(location.hash.split("?")[1]);const requestedId=params.get("need");const eventId=params.get("event")||"";
 const selected = items.findIndex(([id])=>id===requestedId);
 if(selected>0) items.unshift(items.splice(selected,1)[0]);
 root.innerHTML=(embedded?'':'<a class="help-back" href="#serve?section=needs">‹ Serve</a><header class="resource-intro help-intro"><h1>Church Needs &amp; Help</h1><p class="muted">Share practical needs and lend a helping hand.</p></header>')+
 (!approved()?'<article class="card">Sign in with an approved church account to view or offer help.</article>':
 '<section class="card help-board-card"><header class="help-board-heading"><h2>Church Needs</h2></header><details class="resource-create help-create"><summary><span>+ Share a need</span><span aria-hidden="true">⌄</span></summary><form id="newNeedForm" class="stack">'+
 '<label>What is needed?<input class="field" name="title" required minlength="3" maxlength="120" placeholder="A meal, a ride, help moving…"></label>'+
 '<label>Category<select class="field" name="category"><option>Meals</option><option>Groceries &amp; Essentials</option><option>Transportation</option><option>Errands &amp; Shopping</option><option>Home or yard</option><option>Home Repairs</option><option>Cleaning &amp; Organizing</option><option>Moving &amp; Heavy Lifting</option><option>Vehicle Help</option><option>Childcare</option><option>Elderly &amp; Homebound Support</option><option>Hospital &amp; Recovery Support</option><option>Bereavement Support</option><option>Clothing &amp; Household Items</option><option>Church Projects &amp; Maintenance</option><option>Event Setup &amp; Cleanup</option><option>Technology Help</option><option>Other</option></select></label>'+
 '<label>Details<textarea class="field" name="details" required minlength="5" maxlength="800" rows="4"></textarea></label>'+
 '<label>Related event (optional)<select class="field" name="eventId"><option value="">Standalone need</option>'+[...events].filter(([,v])=>v.active&&v.endsAt>centralMinute()).map(([id,v])=>'<option value="'+esc(id)+'">'+esc(v.title)+' · '+esc(v.startsAt.slice(0,10))+'</option>').join("")+'</select></label>'+
 '<label>Date (optional)<input class="field" name="needDate" type="date"></label><label>Time (optional)<input class="field" name="needTime" type="time"></label><label>Expiration date (optional)<input class="field" name="expiresOn" type="date"></label><p class="section-note">Standalone dated needs appear on the calendar. Event-linked needs appear inside their event only.</p>'+ 
 '<p class="section-note">Please avoid posting sensitive personal details.</p><button class="button" type="submit">Post need</button></form></details>'+
 (message?'<p class="notice" role="status">'+esc(message)+'</p>':"")+
 ('<section class="help-list"><div class="help-list-heading"><h2>Open needs</h2><span class="muted">'+items.filter(([,r])=>effective(r)==="open").length+'</span></div>'+(items.filter(([,r])=>effective(r)==="open").map(([id,r])=>card(id,r)).join("")||(needsError?'<p class="error">Some needs could not be loaded. Refresh to try again.</p>':!needsLoaded?'<p class="muted">Loading church needs…</p>':items.some(([,r])=>effective(r)==="checking")?'<p class="muted">Checking linked events…</p>':'<p class="muted help-empty">There are no open needs right now.</p>'))+'</section>'+(items.some(([,r])=>!["open","checking"].includes(effective(r)))?'<details class="help-completed" '+(completedOpen?"open":"")+'><summary>Need history</summary>'+items.filter(([,r])=>!["open","checking"].includes(effective(r))).map(([id,r])=>card(id,r)).join("")+'</details>':"")+'</section>'));
 for(const el of root.querySelectorAll("details[data-need]"))if(expanded.has(el.dataset.need)||el.dataset.need===requestedId||el.dataset.need===editing)el.open=true;
 const form=root.querySelector("#newNeedForm");if(form&&draftValues){for(const [k,v] of Object.entries(draftValues))if(form.elements.namedItem(k))form.elements.namedItem(k).value=v;if(creating)form.closest("details").open=true;}
 if(form&&eventId&&events.has(eventId)&&!prefillUsed){form.elements.eventId.value=eventId;form.closest("details").open=params.get("create")==="1";prefillUsed=true;}
 if(form){const choose=()=>{const linked=events.get(form.elements.eventId.value);form.elements.needDate.disabled=!!linked;form.elements.expiresOn.disabled=!!linked;if(linked)form.elements.needDate.value=linked.startsAt.slice(0,10);};form.elements.eventId.addEventListener("change",choose);choose();}
 form?.addEventListener("submit",createNeed);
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
 const date=events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate;const dateLabel=date?formatDate(date)+(r.needTime?" · "+formatTime(r.needTime):r.eventId?" · During event":" · All day"):"Date not specified";
 return '<details class="help-item help-row" data-need="'+esc(id)+'"><summary><span><strong>'+esc(r.title)+'</strong><small class="muted">'+esc(r.category)+' · '+esc(r.authorName)+'</small><small class="help-summary-date">'+esc(dateLabel)+'</small>'+(mine&&effective(r)==="open"?'<span class="personal-serve-indicator"><svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 10-4.5m2 3.5 2 2 4-5"/></svg>You’re helping</span>':"")+'</span><span class="help-row-end"><span class="help-status '+(effective(r)==="open"?"is-open":"is-completed")+'">'+(effective(r)==="open"?"Open":effective(r)==="expired"?"Expired":effective(r)==="canceled"?"Canceled":"Completed")+'</span><span class="help-chevron" aria-hidden="true">⌄</span></span></summary><div class="help-expanded">'+
 (r.eventId?'<div class="help-context"><div class="help-event-label"><span>Event</span><strong>'+esc(events.get(r.eventId)?.title||"Linked event (unavailable)")+'</strong></div></div>':"")+
 '<p class="help-description">'+esc(r.details).replace(/\n/g,"<br>")+'</p>'+
 (own||admin()?'<div class="help-volunteers"><strong>Volunteers <span class="help-volunteer-count">'+offer.length+'</span></strong>'+
 (!offerReady?'<p class="muted">'+(offerErrors.has(id)?"Unable to load offers. Refresh to retry.":"Loading offers…")+'</p>':offer.length?'<ul>'+offer.map(x=>'<li>'+esc(x.memberName)+'</li>').join("")+'</ul>':'<p class="muted">No offers yet</p>')+'</div>':"")+
 '<div class="help-actions">'+(effective(r)==="open"?'<button type="button" class="help-action help-action-primary" data-help-offer="'+esc(id)+'" '+(!offerReady||offerBusy.has(id)?"disabled":"")+'>'+(!offerReady?offerErrors.has(id)?"Offers unavailable":"Checking response…":mine?"Withdraw offer":"I can help")+'</button>':"")+
 (own?'<button type="button" class="help-action" data-help-edit="'+esc(id)+'">Edit</button>':"")+
 (effective(r)==="open"&&own?'<button type="button" class="help-action" data-help-close="'+esc(id)+'">✓ Mark complete</button><button type="button" class="help-action" data-help-cancel="'+esc(id)+'">Cancel need</button>':"")+
 (own&&r.status!=="open"&&needStatus({...r,status:"open"},events.get(r.eventId))==="open"?'<button type="button" class="help-action" data-help-reopen="'+esc(id)+'">Reopen</button>':"")+'</div>'+
 (own&&r.eventId&&effective(r)!=="open"&&needStatus({...r,status:"open"},events.get(r.eventId))!=="open"?'<p class="section-note">This need follows its linked event. Reschedule or restore the event to a future date to reopen expired needs.</p>'+(calendarAdmin()?'<a class="help-action" href="#calendar?editEvent='+encodeURIComponent(r.eventId)+'">Manage linked event ›</a>':""):"")+
 (editing===id&&own?editMarkup(r):"")+
 '</div></details>';
}
function syncOffers(items){
 const wanted=new Set(items.map(([id])=>id));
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
 const expiresOn=f.elements.expiresOn.value;
 const eventId=f.elements.eventId.value,linked=events.get(eventId),needDate=linked?linked.startsAt.slice(0,10):f.elements.needDate.value,needTime=f.elements.needTime.value;
 if(eventId&&(!linked||linked.endsAt<=centralMinute())){message="Choose an available event.";draw();return;}
 if(title.length<3||details.length<5)return;
 if((needDate&&!validDate(needDate))||(needTime&&(!needDate||!/^([01]\d|2[0-3]):[0-5]\d$/.test(needTime)))){message="Choose a valid date before adding a time.";draw();return;}
 try{const posted=await addDoc(collection(db,"helpRequests"),{title,details,category,authorId:user.uid,authorName:profile.displayName||"Church Member",status:"open",...(needDate?{needDate,needTime}:{}),...(!eventId&&expiresOn?{expiresOn}:{}),...(eventId?{eventId}:{}),createdAt:serverTimestamp(),updatedAt:serverTimestamp()});const live=root?.querySelector("#newNeedForm");if(live){live.reset();live.closest("details").open=false;}message="Your request has been posted.";draw();const result=await workflowNotice("need-created",posted.id);message="Need posted. "+result;draw();}
 catch(err){message="Could not post: "+(err.code||"check access");draw();}
}
async function toggleOffer(id){
 const r=requests.get(id);if(!r||effective(r)!=="open"||!approved()||!responses.has(id)||offerErrors.has(id)||offerBusy.has(id))return;
 offerBusy.add(id);draw();
 const ref=doc(db,"helpRequests",id,"offers",user.uid);
 try{
  if((responses.get(id)||[]).some(x=>x.memberId===user.uid))await deleteDoc(ref);
  else {const uid=user.uid;await setDoc(ref,{memberId:uid,memberName:profile.displayName||"Church Member",createdAt:serverTimestamp()});void offerVolunteerPhoneAlerts(uid);}
  message=(responses.get(id)||[]).some(x=>x.memberId===user.uid)?"Your response is saved. Check your current offer below.":"Your response is saved.";draw();
 }catch(err){message="Could not update response: "+(err.code||"check access");draw();}finally{offerBusy.delete(id);draw();}
}
async function changeStatus(id,status){
 const r=requests.get(id);if(!r||!approved()||!manage(r))return;
 if(status==="open"&&needStatus({...r,status:"open"},events.get(r.eventId))!=="open"){message="Update the date or restore the event before reopening.";draw();return;}const significant=status==="canceled"||status==="open";if(r.status===status)return;const notify=significant?await chooseVolunteerNotification():false;if(notify===null)return;
 try{await updateDoc(doc(db,"helpRequests",id),{status,updatedAt:serverTimestamp()});message="Need updated.";if(significant)message=await volunteerNoticeResult("need",id,notify);draw();}
 catch(err){message="Could not update: "+(err.code||"check access");draw();}
}

function editMarkup(r){const cats=["Meals","Groceries & Essentials","Transportation","Errands & Shopping","Home or yard","Home Repairs","Cleaning & Organizing","Moving & Heavy Lifting","Vehicle Help","Childcare","Elderly & Homebound Support","Hospital & Recovery Support","Bereavement Support","Clothing & Household Items","Church Projects & Maintenance","Event Setup & Cleanup","Technology Help","Other"];return '<form id="editNeedForm" class="stack"><label>Title<input class="field" name="title" required minlength="3" maxlength="120" value="'+esc(r.title)+'"></label><label>Details<textarea class="field" name="details" required minlength="5" maxlength="800">'+esc(r.details)+'</textarea></label><label>Category<select class="field" name="category">'+cats.map(x=>'<option '+(x===r.category?"selected":"")+'>'+esc(x)+'</option>').join("")+'</select></label><label>'+(r.eventId?"Event date (managed on Calendar)":"Date")+'<input class="field" name="needDate" type="date" '+(r.eventId?"disabled":"")+' value="'+esc(events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate||"")+'"></label><label>Time<input class="field" type="time" name="needTime" value="'+esc(r.needTime||"")+'"></label>'+(!r.eventId?'<label>Expiration date<input class="field" type="date" name="expiresOn" value="'+esc(r.expiresOn||"")+'"></label>':"")+'<button class="button" type="submit">Save changes</button><button class="button outline" type="button" data-edit-dismiss>Discard</button></form>';}
async function saveEdit(e){e.preventDefault();const r=requests.get(editing);if(!r||!manage(r))return;const f=e.currentTarget,v=Object.fromEntries(new FormData(f));const needDate=r.eventId?events.get(r.eventId)?.startsAt?.slice(0,10)||r.needDate||"":v.needDate||"";if(v.title.trim().length<3||v.details.trim().length<5||v.needTime&&!needDate){message="Check the title, details and date.";draw();return;}const id=editing,significant=(!r.eventId&&(r.needDate||"")!==needDate)||(r.needTime||"")!==(v.needTime||"")||(!r.eventId&&(r.expiresOn||"")!==(v.expiresOn||""));const notify=significant?await chooseVolunteerNotification():false;if(notify===null){editing="";editDraft=null;root?.querySelector("#editNeedForm")?.remove();draw();return;}try{await updateDoc(doc(db,"helpRequests",id),{title:v.title.trim(),details:v.details.trim(),category:v.category,needDate,needTime:v.needTime||"",expiresOn:r.eventId?"":v.expiresOn||"",updatedAt:serverTimestamp()});editing="";editDraft=null;message="Need updated.";if(significant)message=await volunteerNoticeResult("need",id,notify);draw();}catch(err){message="Could not update: "+(err.code||"check access");draw();}}

export function mountHelpBoard(target,currentUser,currentProfile,options={}){
 unmountHelpBoard();root=target;user=currentUser;profile=currentProfile;embedded=!!options.embedded;draw();
 if(!approved())return;
 timer=setInterval(()=>{if(!root?.contains(document.activeElement)||!document.activeElement?.matches("input,textarea,select"))draw();},60000);
 stops.push(onSnapshot((calendarAdmin()?collection(db,"events"):query(collection(db,"events"),where("active","==",true))),s=>{events=new Map(s.docs.map(d=>[d.id,d.data()]));eventsReady=true;eventError=false;draw();},()=>{eventError=true;message="Could not check linked events. Refresh before offering help for an event.";draw();}));
 const all=collection(db,"helpRequests");
 const qs=admin()?[all]:[query(all,where("status","==","open")),query(all,where("authorId","==",user.uid))];
 const sets=qs.map(()=>new Map()),loadedSets=new Set();
 qs.forEach((q,i)=>stops.push(onSnapshot(q,s=>{loadedSets.add(i);needsLoaded=loadedSets.size===qs.length;sets[i]=new Map(s.docs.map(d=>[d.id,d.data()]));requests=new Map(sets.flatMap(x=>[...x]));draw();},()=>{needsError=true;message="Unable to load some requests. Refresh to try again.";draw();})));
}
export function unmountHelpBoard(){stops.forEach(s=>s());stops=[];for(const stop of responseStops.values())stop();responseStops=new Map();responses.clear();requests.clear();events.clear();prefillUsed=false;eventsReady=false;needsLoaded=false;needsError=false;eventError=false;offerErrors.clear();offerBusy.clear();editing="";editDraft=null;clearInterval(timer);timer=null;root=null;user=null;profile=null;message="";}
