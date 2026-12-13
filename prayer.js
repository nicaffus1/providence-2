import {workflowNotice} from "./workflow-client.js?v=236";
// PMBC Prayer Wall — real Cloud Firestore data, no sample requests.
import { db } from "./firebase.js";
import {
  collection, doc, addDoc, getDoc, setDoc, deleteDoc, updateDoc,
  serverTimestamp, increment, query, where, onSnapshot, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
}[char]));

let cleanup = [];
let session = 0;
let requestsById = new Map();
let prayed = new Map();
let currentRoot = null;
let currentUser = null;
let currentProfile = null;
let activeEdit = null;
let busy = false;
let errors = [];
let loaded = new Set();
let selectedPrayerId = "";
let ownPrayerListeners = new Map();
let prayerRefreshTimer = null;
const PRAYER_COOLDOWN_MS = 60 * 60 * 1000;
function cooldownRemaining(id){
 const last=prayed.get(id);
 const millis=last?.toMillis?.();
 return millis===undefined?0:Math.max(0,millis+PRAYER_COOLDOWN_MS-Date.now());
}

function canSeePrivate(){return currentUser && currentProfile?.status === "approved";}
function canImport(){return canSeePrivate()&&(currentProfile.role==="admin"||currentProfile.pagePermissions?.includes("prayer"));}
function isAdmin(){return canSeePrivate() && currentProfile.role === "admin";}
function canModerate(p){return isAdmin()||(canSeePrivate()&&currentProfile.pagePermissions?.includes("prayer")&&p.visibility==="members");}
function setNotice(message, error = false){
 const el = currentRoot?.querySelector("#prayerNotice");
 if(el){el.hidden = !message;el.className = error ? "error" : "notice";el.textContent = message;}
}
const categories=["Health & Healing","Family & Relationships","Spiritual Growth","Salvation","Provision & Work","Grief & Comfort","Church & Missions","Other"];
const today=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
function formatDate(timestamp){
 if(!timestamp?.toDate)return "Just now";
 return timestamp.toDate().toLocaleDateString(undefined,{month:"short",day:"numeric",year:"numeric"});
}
function formatBeginningDate(date){const d=new Date(date+"T12:00:00Z");return Number.isNaN(d.getTime())?date:d.toLocaleDateString(undefined,{timeZone:"UTC",month:"short",day:"numeric",year:"numeric"});}
function escapeRequestText(text){return esc(text).replace(/\n/g,"<br>");}

function baseScreen(){
 return `<div class="prayer-page-heading"><h1>Prayer</h1><button type="button" class="prayer-add-request" id="togglePrayerComposer" aria-controls="prayerComposer" aria-expanded="false"><span aria-hidden="true">+</span> Add Request</button></div>
 <div id="prayerNotice" class="notice" hidden></div>
 <details class="card prayer-composer" id="prayerComposer">
   <summary>Prayer request form</summary>
   ${canImport()?`<div class="prayer-import-toolbar" id="prayerImportOption"><button type="button" id="importPrayerList"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8"/></svg><span><strong>Import prayer list</strong><small>Add multiple requests at once</small></span><span aria-hidden="true">›</span></button><div class="prayer-import-divider">Or add a single request</div></div>`:""}
   <form id="prayerForm" class="stack">
     <label for="prayerSubject">Name of person to pray for</label>
     <input class="field" id="prayerSubject" name="subjectName" minlength="2" maxlength="80" required placeholder="Enter a name">
     <label class="prayer-unspoken-label"><input type="checkbox" id="prayerUnspoken" name="unspoken"> Unspoken request (no name shown)</label>
     <label for="requestText">Prayer request</label>
     <textarea class="field prayer-textarea" name="text" id="requestText" maxlength="2000" minlength="3"
       rows="4" placeholder="How can we pray?" required></textarea>
     <label for="prayerCategory">Category</label><select class="field" name="category" id="prayerCategory">${categories.map(c=>`<option>${esc(c)}</option>`).join("")}</select>
     <label for="prayerStart">Request date</label><input class="field" type="date" name="beginDate" id="prayerStart" required value="${today()}" max="${today()}">
     <label for="requestVisibility">Who can see this request?</label>
     <select class="field" name="visibility" id="requestVisibility">
       <option value="members">Approved church members</option>
       <option value="leadership">Church administrators only</option>
     </select>
     <p class="section-note">Leadership-only names and requests are visible only to you and church administrators.</p>
     <div id="prayerStatusSection" hidden>
       <label for="requestStatus">Request status</label>
       <select class="field" name="status" id="requestStatus">
         <option value="active">Prayer needed (keep on list)</option>
         <option value="answered">Answered (remove from active list)</option>
         <option value="removed">Remove from prayer list</option>
       </select>
     </div>
     <div id="answerFields" hidden><label for="answeredDate">Answered date</label><input class="field" type="date" id="answeredDate" name="answeredDate" max="${today()}"><label for="answerText">How was this prayer answered?</label><textarea class="field" id="answerText" name="answerText" rows="4" maxlength="2000" placeholder="Share how God answered this prayer."></textarea><p class="section-note">The answer follows the same privacy setting as the original request.</p></div>
     <div class="button-row">
       <button class="button" id="savePrayer" type="submit">Post Prayer Request</button>
       <button class="button outline" id="cancelPrayerEdit" type="button" hidden>Cancel Editing</button>
     </div>
   </form>
 </details>
 <nav class="prayer-tabs" aria-label="Prayer views"><a href="#prayer" class="prayer-tab selected" aria-current="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg><span>Active Prayers</span></a><a href="#answered" class="prayer-tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0l-1 1-1-1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/><path d="m8.5 12 2.5 2.5 4.5-4.5"/></svg><span>Answered Prayers</span></a></nav>
 <section class="card prayer-list-group" aria-label="Church prayer list">
   <div class="prayer-list-heading"><h2>Prayer List</h2><small id="activePrayerCount"></small></div><progress id="prayerProgress" class="prayer-progress" value="0" max="1" aria-label="Requests prayed for in the last hour" hidden></progress>
   <p class="prayer-list-guidance">Tap a name for details. Tap the heart after praying (resets hourly).</p>
   <div id="prayerList" aria-live="polite"><p class="muted">Loading requests…</p></div>
 </section>
 <section id="prayerDetail" aria-live="polite"></section>`;
}
function activeRequests(){
 return [...requestsById.entries()]
   .filter(([,p])=>p.status==="active")
   .sort((a,b)=>(b[1].createdAt?.toMillis?.()||0)-(a[1].createdAt?.toMillis?.()||0));
}
function prayerName(p){return p.subjectName||p.authorName||"Church Member";}
function drawList(){
 const list=currentRoot?.querySelector("#prayerList");
 const details=currentRoot?.querySelector("#prayerDetail");
 if(!list||!details)return;
 if(errors.length){
   list.innerHTML=`<p role="alert" class="error">${esc(errors.join(" "))}</p>`;
   details.innerHTML="";
   return;
 }
 if(loaded.size===0){
   list.innerHTML='<p class="muted">Loading prayer requests…</p>';
   return;
 }
 const visible=activeRequests();
 const done=visible.filter(([id])=>cooldownRemaining(id)>0).length; const count=currentRoot.querySelector("#activePrayerCount");if(count)count.textContent=visible.length?done+" of "+visible.length+" prayed for":""; const progress=currentRoot.querySelector("#prayerProgress");if(progress){progress.hidden=!visible.length;progress.max=visible.length||1;progress.value=done;}
 if(!visible.some(([id])=>id===selectedPrayerId))selectedPrayerId="";
 if(visible.length===0){
   list.innerHTML='<div class="notice">There are no active prayer requests yet.</div>';
   details.innerHTML="";
   return;
 }
 list.innerHTML=visible.map(([id,p])=>{
   const waiting=cooldownRemaining(id)>0;
   return `<div class="prayer-list-row ${id===selectedPrayerId?"selected":""}">
     <button class="prayer-person" type="button" data-select-prayer="${esc(id)}"
       aria-expanded="${id===selectedPrayerId?"true":"false"}">
       <span class="prayer-person-name">${esc(prayerName(p))}</span>
       ${p.visibility==="leadership"?'<span class="pill warning">Private</span>':""}
       <span class="prayer-request-preview">${esc([p.category,p.beginDate?formatBeginningDate(p.beginDate):formatDate(p.createdAt)].filter(Boolean).join(" · "))}</span>
       <span class="prayer-person-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="m9 6 6 6-6 6"/></svg></span>
     </button>
     <button class="prayer-check ${waiting?"prayed":""}" type="button" data-prayed="${esc(id)}"
       aria-label="${waiting?"Prayer recorded; available again in one hour for":"I prayed for"} ${esc(prayerName(p))}"
       title="${waiting?"Already recorded; available again one hour after your last prayer":"Tap to record a prayer"}"
       ${busy||waiting?"disabled":""}>${waiting?"✓":`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg>`}</button>
   </div>`;
 }).join("");
 if(!selectedPrayerId){
   details.innerHTML='';
   return;
 }
 const p=requestsById.get(selectedPrayerId);
 if(!p){details.innerHTML="";return;}
 const canEdit=p.authorId===currentUser.uid||canModerate(p);
 details.innerHTML=`<article class="prayer-selected-detail">
   <p class="prayer-body">${escapeRequestText(p.text)}</p>
   <div class="prayer-detail-footer">
     <small class="prayer-detail-meta">${esc(p.beginDate?formatBeginningDate(p.beginDate):formatDate(p.createdAt))}${p.category&&p.category!=="Uncategorized"?" · "+esc(p.category):""}</small>
     ${canEdit?`<button class="button outline prayer-edit-compact" type="button" data-edit-prayer="${esc(selectedPrayerId)}" aria-label="Edit, answer or remove prayer request">Manage</button>`:""}
   </div>
 </article>`;
 list.querySelector(".prayer-list-row.selected")?.append(details.firstElementChild);
}
function syncPrayed(){
 const active=new Set(requestsById.keys());
 for(const [id,stop] of ownPrayerListeners){
   if(active.has(id))continue;
   try{stop();}catch{}
   ownPrayerListeners.delete(id);
   prayed.delete(id);
 }
 for(const id of active){
   if(ownPrayerListeners.has(id))continue;
   const marker=session;
   // Only the current member's own timestamp is fetched, never anybody else's.
   const stop=onSnapshot(doc(db,"prayers",id,"prayedBy",currentUser.uid),snap=>{
     if(marker!==session)return;
     const timestamp=snap.exists()?(snap.data().lastPrayedAt||snap.data().createdAt):null;
     prayed.set(id,timestamp||null);
     drawList();
   },error=>{
     if(marker!==session)return;
     setNotice("Unable to check your prayer status ("+(error.code||"error")+").",true);
   });
   ownPrayerListeners.set(id,stop);
 }
}
function updateFeed(feedName,snapshot,streams){
 const set=new Map(snapshot.docs.map(d=>[d.id,d.data()]));
 streams.set(feedName,set);
 requestsById=new Map();
 for(const entries of streams.values())for(const [id,p] of entries)requestsById.set(id,p);
 syncPrayed();
 drawList();
}
function watchFeed(){
 const streams=new Map();
 const jobs=isAdmin()
  ? [{name:"all",ref:query(collection(db,"prayers"),where("status","==","active"))}]
  : [
      {name:"members",ref:query(collection(db,"prayers"),
        where("visibility","==","members"),where("status","==","active"))},
      {name:"mine",ref:query(collection(db,"prayers"),
        where("authorId","==",currentUser.uid),where("status","==","active"))}
    ];
 const marker=session;
 for(const job of jobs){
   const unsubscribe=onSnapshot(job.ref,
    snap=>{
      if(marker!==session)return;
      loaded.add(job.name);updateFeed(job.name,snap,streams);
    },
    error=>{
      if(marker!==session)return;
      loaded.add(job.name);
      errors.push(error.code==="failed-precondition"
        ?"A Firestore query index may be needed for the prayer list. Check the link in the Firebase error message."
        :"Cannot load prayer requests. Check that the updated Firestore rules are published ("+(error.code||"network error")+").");
      drawList();
    }
   );
   cleanup.push(unsubscribe);
 }
}

function resetEdit(){
 activeEdit=null;
 const importOption=currentRoot?.querySelector("#prayerImportOption");if(importOption)importOption.hidden=false;
 const form=currentRoot?.querySelector("#prayerForm");
 if(!form)return;
 form.reset();
 form.elements.namedItem("visibility").disabled=false;
 const subject=form.elements.namedItem("subjectName");
 subject.disabled=false;
 subject.required=true;
 form.elements.namedItem("text").required=true;
 form.elements.namedItem("text").placeholder="How can we pray?";
 subject.placeholder="Enter a name";
 form.elements.namedItem("status").value="active";
 form.elements.namedItem("beginDate").value=today();toggleAnswer();
 currentRoot.querySelector("#savePrayer").textContent="Post Prayer Request";
 currentRoot.querySelector("#cancelPrayerEdit").hidden=true;
 currentRoot.querySelector("#prayerStatusSection").hidden=true;
 currentRoot.querySelector("#prayerComposer").open=false;currentRoot.querySelector("#togglePrayerComposer")?.setAttribute("aria-expanded","false");
}
function toggleAnswer(){const f=currentRoot?.querySelector("#prayerForm");if(!f)return;const show=f.elements.namedItem("status").value==="answered";currentRoot.querySelector("#answerFields").hidden=!show;for(const key of ["answeredDate","answerText"])f.elements.namedItem(key).required=show;if(show&&!f.elements.namedItem("answeredDate").value)f.elements.namedItem("answeredDate").value=today();}
function toggleUnspoken(){
 const form=currentRoot?.querySelector("#prayerForm");
 if(!form)return;
 const input=form.elements.namedItem("subjectName");
 const checked=form.elements.namedItem("unspoken").checked;
 input.disabled=checked;
 input.required=!checked;
 const details=form.elements.namedItem("text");
 details.required=!checked;
 if(checked)input.value="";
 input.placeholder=checked?"Unspoken":"Enter a name";
 details.placeholder=checked?"Details optional for an unspoken request":"How can we pray?";
}
async function submitPrayer(e){
 e.preventDefault();
 if(!canSeePrivate()||busy)return;
 const f=e.currentTarget;
 const suppliedText=String(f.elements.namedItem("text").value).trim();
 const visibility=f.elements.namedItem("visibility").value;
 const status=f.elements.namedItem("status").value;
 const category=f.elements.namedItem("category").value,beginDate=f.elements.namedItem("beginDate").value,answeredDate=f.elements.namedItem("answeredDate").value,answerText=f.elements.namedItem("answerText").value.trim();
 if(!categories.includes(category)||!beginDate||beginDate>today()||(status==="answered"&&(!answeredDate||answeredDate<beginDate||answeredDate>today()||!answerText))){setNotice("Enter valid dates, category and how the prayer was answered.",true);return;}
 const unspoken=f.elements.namedItem("unspoken").checked;
 const subjectName=unspoken?"Unspoken":String(f.elements.namedItem("subjectName").value).trim();
 const text=unspoken&&!suppliedText?"Unspoken prayer request.":suppliedText;
 if(subjectName.length<2||subjectName.length>80){
   setNotice("Enter a name or check Unspoken.",true);return;
 }
 if(text.length<3||text.length>2000){
   setNotice("Please enter a request between 3 and 2,000 characters.",true);return;
 }
 if(!["members","leadership"].includes(visibility)){
   setNotice("Choose who can view the request.",true);return;
 }
 if(activeEdit&&!["active","answered","removed"].includes(status)){
   setNotice("Choose a valid request status.",true);return;
 }
 busy=true;
 const btn=currentRoot.querySelector("#savePrayer");btn.disabled=true;
 try{
   if(activeEdit){
     await updateDoc(doc(db,"prayers",activeEdit),{
       text,subjectName,visibility,status,category,beginDate,answeredDate:status==="answered"?answeredDate:"",answerText:status==="answered"?answerText:"",updatedAt:serverTimestamp()
     });
     const editedId=activeEdit;resetEdit();
     if(status==="answered"&&visibility==="members")await workflowNotice("prayer-answered",editedId);
     setNotice(status==="active"?"Your prayer request was updated.":"Request removed from the active prayer list.");
   }else{
     const posted=await addDoc(collection(db,"prayers"),{
       text,subjectName,visibility,category,beginDate,answeredDate:"",answerText:"",status:"active",authorId:currentUser.uid,
       authorName:currentProfile.displayName,
       createdAt:serverTimestamp(),updatedAt:serverTimestamp()
     });
     resetEdit();
     setNotice("Your prayer request was posted. "+await workflowNotice("prayer-created",posted.id));
   }
 }catch(err){
   setNotice("Couldn't save the request ("+(err.code||"unknown error")+
     "). Check your connection and Firestore rules.",true);
 }finally{busy=false;if(btn?.isConnected)btn.disabled=false;}
}
async function markPrayed(id){
 const request=requestsById.get(id);
 if(busy||request?.status!=="active"||!canSeePrivate())return;
 if(cooldownRemaining(id)>0){
   setNotice("You can record another prayer for this request one hour after your last one.");
   drawList();
   return;
 }
 busy=true;
 drawList();
 try{
   const vote=doc(db,"prayers",id,"prayedBy",currentUser.uid);
   const existing=await getDoc(vote);
   const last=existing.exists()?(existing.data().lastPrayedAt||existing.data().createdAt):null;
   if(last?.toMillis && last.toMillis()+PRAYER_COOLDOWN_MS>Date.now()){
     prayed.set(id,last);
     setNotice("This prayer has already been recorded. The check resets one hour after your last prayer.");
     return;
   }
   if(existing.exists()){
     // A legacy acknowledgement without a count starts at one.
     const value=Number.isInteger(existing.data().count)?increment(1):2;
     await updateDoc(vote,{count:value,lastPrayedAt:serverTimestamp()});
   }else{
     await setDoc(vote,{count:1,createdAt:serverTimestamp(),lastPrayedAt:serverTimestamp()});
   }
   setNotice("Prayer recorded. Reset in one hour.");
 }catch(err){
   setNotice(err.code==="permission-denied"
     ?"Prayer couldn't be recorded. You may still be within the one-hour limit, or the updated Firebase rules need publishing."
     :"Couldn't record your prayer ("+(err.code||"network error")+").",true);
 }finally{busy=false;drawList();}
}
function edit(id){
 const p=requestsById.get(id);
 if(!p||!(p.authorId===currentUser.uid||canModerate(p)))return;
 activeEdit=id;
 const importOption=currentRoot?.querySelector("#prayerImportOption");if(importOption)importOption.hidden=true;
 const f=currentRoot.querySelector("#prayerForm");
 const name=p.subjectName||p.authorName||"Church Member";
 const unspoken=name==="Unspoken";
 f.elements.namedItem("unspoken").checked=unspoken;
 f.elements.namedItem("subjectName").value=unspoken?"":name;
 toggleUnspoken();
 f.elements.namedItem("text").value=p.text;
 f.elements.namedItem("visibility").value=p.visibility;
 f.elements.namedItem("visibility").disabled=p.authorId!==currentUser.uid&&!isAdmin();
 f.elements.namedItem("status").value=p.status;
 f.elements.namedItem("category").value=categories.includes(p.category)?p.category:"Other";
 f.elements.namedItem("beginDate").value=p.beginDate||(p.createdAt?.toDate?new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(p.createdAt.toDate()):"");
 toggleAnswer();
 currentRoot.querySelector("#savePrayer").textContent="Save Changes";
 currentRoot.querySelector("#cancelPrayerEdit").hidden=false;
 currentRoot.querySelector("#prayerStatusSection").hidden=false;
 f.elements.namedItem("status").querySelector('option[value="removed"]').disabled=!canModerate(p);
 currentRoot.querySelector("#prayerComposer").open=true;currentRoot.querySelector("#togglePrayerComposer")?.setAttribute("aria-expanded","true");
 currentRoot.querySelector("#prayerComposer").scrollIntoView({behavior:"smooth",block:"start"});
}
let importDialog=null;
function openPrayerImport(){
 if(!canImport()||busy||importDialog)return;
 const marker=session,uid=currentUser.uid,authorName=currentProfile.displayName;
 const dialog=document.createElement("dialog");importDialog=dialog;dialog.className="prayer-import-dialog";
 dialog.setAttribute("aria-labelledby","prayerImportTitle");
 dialog.innerHTML='<header><div><h2 id="prayerImportTitle">Import prayer list</h2><p class="section-note">Paste a list or open a plain-text file.</p></div><button type="button" data-close aria-label="Close">×</button></header><div class="pi-body"><div data-input><label>Prayer list<textarea class="field" rows="7" maxlength="100000" placeholder="Jane Doe — Recovering from surgery&#10;John Smith — Upcoming appointment"></textarea></label><label class="pi-file">Open .txt file<input type="file" accept=".txt,text/plain"></label><p class="section-note">One request per line. Separate the name and request with a dash or colon. Review every entry before posting.</p></div><div data-review hidden></div><p role="status" aria-live="polite"></p></div><footer><button type="button" class="button outline" data-back hidden>Back</button><button type="button" class="button" data-next>Review list</button></footer>';
 document.body.append(dialog);
 const source=dialog.querySelector("textarea"),input=dialog.querySelector("[data-input]"),review=dialog.querySelector("[data-review]"),status=dialog.querySelector("[role=status]"),next=dialog.querySelector("[data-next]"),back=dialog.querySelector("[data-back]");
 let rows=[],saving=false,reviewing=false;
 const close=()=>{if(saving)return;dialog.close();dialog.remove();if(importDialog===dialog)importDialog=null;};
 dialog.querySelector("[data-close]").onclick=close;
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 dialog.querySelector("input[type=file]").onchange=async e=>{const file=e.target.files?.[0];if(!file)return;if(file.size>100000){status.textContent="Choose a text file under 100 KB.";return;}try{source.value=(await file.text()).slice(0,100000);status.textContent="";}catch{status.textContent="Could not read the file.";}};
 const normalized=x=>String(x??"").trim().toLowerCase().replace(/\s+/g," ");
 const duplicate=(r)=>[...requestsById.values()].some(p=>normalized(p.subjectName)===normalized(r.name)&&normalized(p.text)===normalized(r.text));
 const render=()=>{review.innerHTML='<p class="section-note">Review names, details, categories and privacy. Exact matches on the active list are unchecked.</p>'+rows.map((r,i)=>'<details class="pi-row" '+(i===0?"open":"")+'><summary><label><input type="checkbox" data-row="'+i+'" data-field="selected" '+(r.selected?"checked":"")+'><span data-name="'+i+'">'+esc(r.name||"Name needed")+'</span></label><small>'+(duplicate(r)?"Possible duplicate":"Review")+'</small></summary><div class="pi-fields"><label>Name<input class="field" maxlength="80" data-row="'+i+'" data-field="name" value="'+esc(r.name)+'"></label><label>Request<textarea class="field" rows="3" maxlength="2000" data-row="'+i+'" data-field="text">'+esc(r.text)+'</textarea></label><label>Category<select class="field" data-row="'+i+'" data-field="category">'+categories.map(c=>'<option '+(r.category===c?"selected":"")+'>'+esc(c)+'</option>').join("")+'</select></label><label>Visibility<select class="field" data-row="'+i+'" data-field="visibility"><option value="leadership" '+(r.visibility==="leadership"?"selected":"")+'>Church administrators only</option><option value="members" '+(r.visibility==="members"?"selected":"")+'>Approved church members</option></select></label></div></details>').join("")+'<label class="pi-audience">Set visibility for all entries<select class="field" data-audience><option value="">Choose visibility</option><option value="members">Approved church members</option><option value="leadership">Church administrators only</option></select></label><p class="section-note">Imports do not send individual push alerts.</p>';};
 review.addEventListener("input",e=>{const el=e.target,r=rows[Number(el.dataset.row)];if(!r||!el.dataset.field)return;r[el.dataset.field]=el.type==="checkbox"?el.checked:el.value;if(el.dataset.field==="name")review.querySelector('[data-name="'+el.dataset.row+'"]').textContent=r.name||"Name needed";});
 review.addEventListener("change",e=>{if(e.target.hasAttribute("data-audience")&&e.target.value){rows.forEach(r=>r.visibility=e.target.value);render();}});
 back.onclick=()=>{reviewing=false;review.hidden=true;input.hidden=false;back.hidden=true;next.textContent="Review list";status.textContent="";};
 next.onclick=async()=>{
  if(saving||marker!==session||!canImport())return;
  if(!reviewing){
   const lines=source.value.split(/\r?\n/).map(x=>x.trim().replace(/^(?:[-*•]\s+|\d+[.)]\s+)/,"")).filter(Boolean);
   if(!lines.length||lines.length>100){status.textContent="Enter between 1 and 100 prayer requests.";return;}
   rows=lines.map(line=>{const m=line.match(/^(.+?)(?:\s+[—–-]\s*|[—–:]\s*)(.*)$/);const r={name:m?m[1].trim():line,text:m?m[2].trim():"",category:"Other",visibility:"leadership",selected:true};r.selected=!duplicate(r);return r;});
   reviewing=true;input.hidden=true;review.hidden=false;back.hidden=false;next.textContent="Import selected";status.textContent="";render();return;
  }
  const selected=rows.filter(r=>r.selected).map(r=>({...r,name:r.name.trim(),text:r.text.trim()}));
  if(!selected.length){status.textContent="Select at least one request.";return;}
  if(selected.some(r=>r.name.length<2||r.name.length>80||r.text.length<3||r.text.length>2000||!categories.includes(r.category)||!["members","leadership"].includes(r.visibility))){status.textContent="Every selected request needs a valid name and details (3–2,000 characters).";return;}
  const seen=new Set();if(selected.some(r=>{const k=normalized(r.name)+"\n"+normalized(r.text);if(seen.has(k))return true;seen.add(k);return false;})){status.textContent="Remove or uncheck duplicate entries within this import.";return;}
  const shared=selected.filter(r=>r.visibility==="members").length;
  if(!confirm("Import "+selected.length+" prayer requests? "+shared+" will be visible to approved members; "+(selected.length-shared)+" will be administrators only."))return;
  saving=true;busy=true;dialog.querySelectorAll("button,input,select,textarea").forEach(e=>e.disabled=true);
  try{const batch=writeBatch(db);for(const r of selected)batch.set(doc(collection(db,"prayers")),{subjectName:r.name,text:r.text,category:r.category,visibility:r.visibility,beginDate:today(),answeredDate:"",answerText:"",status:"active",authorId:uid,authorName,createdAt:serverTimestamp(),updatedAt:serverTimestamp()});await batch.commit();saving=false;close();if(marker===session)setNotice(selected.length+" prayer requests imported.");}
  catch(e){status.textContent="Import not confirmed. Check your connection and prayer list before retrying ("+(e.code||"error")+").";saving=false;dialog.querySelectorAll("button,input,select,textarea").forEach(e=>e.disabled=false);}
  finally{if(marker===session)busy=false;}
 };
 dialog.showModal();
}
function handleClick(e){
 const b=e.target.closest("button");if(!b)return;
 if(b.id==="importPrayerList"){openPrayerImport();return;}
 if(b.id==="togglePrayerComposer"){const panel=currentRoot.querySelector("#prayerComposer");if(panel.open&&activeEdit){resetEdit();}else{panel.open=!panel.open;}b.setAttribute("aria-expanded",String(panel.open));}else if(b.dataset.selectPrayer){
   selectedPrayerId=b.dataset.selectPrayer===selectedPrayerId?"":b.dataset.selectPrayer;
   drawList();
 }else if(b.dataset.prayed){
   markPrayed(b.dataset.prayed);
 }else if(b.dataset.editPrayer){
   edit(b.dataset.editPrayer);
 }else if(b.id==="cancelPrayerEdit"){
   resetEdit();setNotice("");
 }
}
export function unmountPrayer(){
 session++;
 if(importDialog){importDialog.close();importDialog.remove();importDialog=null;}
 for(const fn of cleanup){try{fn();}catch{}}
 for(const stop of ownPrayerListeners.values()){try{stop();}catch{}}
 if(prayerRefreshTimer!==null){clearInterval(prayerRefreshTimer);prayerRefreshTimer=null;}
 cleanup=[];requestsById=new Map();prayed=new Map();loaded=new Set();errors=[];
 ownPrayerListeners=new Map();selectedPrayerId="";
 currentRoot=null;currentUser=null;currentProfile=null;activeEdit=null;busy=false;
}
export function mountPrayer(root,user,profile){
 unmountPrayer();
 currentRoot=root;currentUser=user;currentProfile=profile;
 if(!root)return;
 if(!canSeePrivate()){
   root.innerHTML=`<span class="eyebrow">Community</span><h1>Prayer Wall</h1>
   <p class="notice">${!user?"Sign in through More to view member prayer requests.":"Your membership must be approved before you can access prayer requests."}</p>`;
   return;
 }
 root.innerHTML=baseScreen();
 root.querySelector("#prayerForm").addEventListener("submit",submitPrayer);
 root.querySelector("#requestStatus").addEventListener("change",toggleAnswer);
 root.querySelector("#prayerUnspoken").addEventListener("change",toggleUnspoken);
 root.addEventListener("click",handleClick);
 if(new URLSearchParams(location.hash.split("?")[1]||"").get("request")==="1"){root.querySelector("#prayerComposer").open=true;root.querySelector("#togglePrayerComposer").setAttribute("aria-expanded","true");}
 // An open page automatically unlocks prayer checks when the hour expires.
 prayerRefreshTimer=setInterval(()=>{if(currentRoot)drawList();},15000);
 watchFeed();
}
