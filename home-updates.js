import {needStatus} from "./automation-config.js?v=207";
// Home announcements and events — public viewing, administrator-managed Firestore records.
import { db } from "./firebase.js";
import { collection,doc,addDoc,updateDoc,onSnapshot,serverTimestamp,query,where }
 from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import {needsEditorMarkup,bindNeedsEditor,readNeedDrafts,saveEventWithNeeds,chooseVolunteerNotification,volunteerNoticeResult} from "./event-needs-editor.js?v=213";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let approved=false,needs=new Map(),authorName="";
let root=null,admin=false,uid="",generation=0,subscriptions=[],timer=null;
let announcements=new Map(),events=new Map(),loaded=new Set(),errorMessages=new Map(),writing=new Set();
const durations=[60,90,120,180,240];
const fmtTime=time=>new Date(2000,0,1,Number(time.slice(0,2)),Number(time.slice(3)))
  .toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
function chicagoNow(){
 const parts={};
 for(const p of new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",
  year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"})
  .formatToParts(new Date()))parts[p.type]=p.value;
 return parts.year+"-"+parts.month+"-"+parts.day+"T"+parts.hour+":"+parts.minute;
}
function validDate(date){
 if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date))return false;
 const d=new Date(date+"T00:00:00Z");
 return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===date;
}
function dateLabel(date){
 if(!validDate(date))return date;
 return new Date(date+"T12:00:00Z").toLocaleDateString("en-US",
  {timeZone:"UTC",weekday:"short",month:"short",day:"numeric",year:"numeric"});
}
function timeOptions(selected="09:00"){
 return Array.from({length:48},(_,i)=>{
  const t=String(Math.floor(i/2)).padStart(2,"0")+":"+(i%2?"30":"00");
  return '<option value="'+t+'" '+(selected===t?"selected":"")+'>'+fmtTime(t)+'</option>';
 }).join("");
}
function minutesOptions(selected=60){
 return durations.map(n=>'<option value="'+n+'" '+(Number(selected)===n?"selected":"")+'>'+
  (n/60===1?"1 hour":(n%60===0?n/60:n/60)+" hours")+'</option>').join("");
}
function endTime(startsAt,minutes){
 if(!validDate(startsAt.slice(0,10))||
  !/^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(startsAt.slice(11))||
  startsAt.length!==16||!Number.isInteger(minutes)||minutes<1||minutes>10080)throw Error("Choose a valid date, start time and duration.");
 const start=new Date(startsAt+":00Z");
 if(Number.isNaN(start.getTime())||start.toISOString().slice(0,16)!==startsAt)throw Error("Invalid date or time.");
 return new Date(start.getTime()+minutes*60000).toISOString().slice(0,16);
}
function current(item,kind,now){
 return item.active===true&&(kind==="announcement"
   ?validDate(item.expiresOn)&&item.expiresOn>=now.slice(0,10)
   :typeof item.endsAt==="string"&&item.endsAt>now);
}
function announceList(){
 const now=chicagoNow();
 return [...announcements.entries()].filter(([,v])=>current(v,"announcement",now))
  .sort((a,b)=>a[1].expiresOn.localeCompare(b[1].expiresOn));
}
function eventList(){
 const now=chicagoNow();
 return [...events.entries()].filter(([,v])=>current(v,"event",now))
  .sort((a,b)=>a[1].startsAt.localeCompare(b[1].startsAt));
}
function form(kind,item=null,id=""){
 const editing=Boolean(item),event=kind==="event";
 const title=item?.title||"",description=item?.description||"";
 const date=event?(item?.startsAt||"").slice(0,10):item?.expiresOn||"";
 const time=event?(item?.startsAt||"").slice(11,16):"09:00";
 const duration=event&&item?.startsAt&&item?.endsAt?
  Math.round((new Date(item.endsAt+":00Z")-new Date(item.startsAt+":00Z"))/60000):60;
 const options='<label>Title<input class="field" name="title" minlength="2" maxlength="100" value="'+esc(title)+'" required></label>'+
 '<label>'+ (event?"Details (optional)":"Message")+
 '<textarea class="field" name="description" maxlength="1200" rows="3" '+(event?"":"required")+'>'+
 esc(description)+'</textarea></label>'+
 '<label>'+(event?"Event date":"Show announcement through")+
 '<input class="field" type="date" name="date" value="'+esc(date)+'" required></label>'+
 (event?'<label>Start time (Central)<input class="field" type="time" name="time" value="'+esc(time||"09:00")+'" required></label>'+
 '<label>Duration (minutes)<input class="field" type="number" min="1" max="10080" name="duration" value="'+esc(duration)+'" required></label>'+
 '<label>Location (optional)<input class="field" name="location" maxlength="160" value="'+esc(item?.location||"")+'"></label>'+
 '<p class="section-note">The event disappears from Upcoming Events after it ends.</p>':
 '<p class="section-note">This announcement disappears after the selected date (Central Time).</p>');
 return '<form class="stack update-editor" data-update-form="'+kind+'" data-record-id="'+esc(id)+'">'+
 options+(event?needsEditorMarkup([...needs.entries()].filter(([,n])=>n.eventId===id).map(([id,n])=>({id,...n}))):"")+'<button class="button" type="submit">'+(editing?"Save changes":"Publish "+(event?"event":"announcement"))+'</button></form>';
}
function row(kind,id,item){
 const event=kind==="event";
 const heading=event?
  dateLabel(item.startsAt.slice(0,10)).replace(/, \d{4}$/,"")+" · "+fmtTime(item.startsAt.slice(11))+
  "–"+fmtTime(item.endsAt.slice(11))+
  (item.endsAt.slice(0,10)!==item.startsAt.slice(0,10)?" (next day)":"")+
  "" :
  "Shown through "+dateLabel(item.expiresOn);
 const header='<strong class="itemtitle">'+esc(item.title)+'</strong><span class="update-meta">'+esc(heading)+'</span>';
 return (event?'<details class="card home-update-entry home-event-entry" data-panel="event-row:'+esc(id)+'"><summary class="home-event-summary"><span class="home-event-summary-copy">'+header+'</span><span class="home-event-chevron" aria-hidden="true">›</span></summary><div class="home-event-expanded">':'<article class="card home-update-entry"><strong class="itemtitle">'+esc(item.title)+'</strong><div class="update-meta">'+esc(heading)+'</div>')+
  (event&&item.location?'<div class="home-event-location">'+esc(item.location)+'</div>':"")+
  (item.description?'<p class="home-event-description">'+esc(item.description)+'</p>':"")+
  (event&&approved&&item.active?eventNeeds(id):"")+
  (admin?'<details class="home-manage" data-panel="'+kind+':'+esc(id)+'"><summary><span aria-hidden="true">✎</span> Edit</summary>'+
   form(kind,item,id)+
   (item.active?'<button type="button" class="button outline home-remove" data-update-remove="'+kind+'" data-id="'+esc(id)+'">Remove '+(event?"event":"announcement")+'</button>':
   '<button type="button" class="button outline" data-update-restore="'+kind+'" data-id="'+esc(id)+'">Restore</button>')+
   '</details>':"")+(event?'</div></details>':'</article>');
}
function eventNeeds(id){
 const linked=[...needs.entries()].filter(([,n])=>n.eventId===id&&needStatus(n,events.get(id))==="open");
 return linked.length?'<section class="home-event-needs"><h3>Church needs <span>'+linked.length+'</span></h3>'+linked.map(([key,n])=>'<a class="home-event-need" href="#serve?section=needs&need='+esc(key)+'"><span><strong>'+esc(n.title)+'</strong><small>'+esc(n.needTime?fmtTime(n.needTime):"During event")+'</small></span><span class="home-event-need-arrow" aria-hidden="true">›</span></a>').join("")+'</section>':"";
}
function eventSnapshot(f){return JSON.stringify([Object.fromEntries(new FormData(f)),Array.from(f.querySelectorAll("[data-event-need-draft]"),row=>Array.from(row.querySelectorAll("input,textarea,select"),el=>el.value))]);}
function trackEventForm(f){if(f.hasUnsavedEventChanges)return;let initial=eventSnapshot(f);f.eventOriginal=events.get(f.dataset.recordId)||null;f.hasUnsavedEventChanges=()=>eventSnapshot(f)!==initial;f.markEventSaved=()=>{initial=eventSnapshot(f);};}
function draw(){
 if(!root)return;
 const opened=new Set(),drafts=new Map(),liveForms=new Map();
 for(const pane of root.querySelectorAll("details[data-panel]")){
  if(!pane.open)continue;
  opened.add(pane.dataset.panel);
  const f=pane.querySelector(":scope > form[data-update-form]");
  if(f){drafts.set(pane.dataset.panel,Object.fromEntries([...new FormData(f).entries()]));if(f.dataset.updateForm==="event")liveForms.set(pane.dataset.panel,f);}
 }
 for(const kind of ["announcement","event"]){
  const container=root.querySelector("#home-"+kind+"s");
  if(!container)continue;
  const error=errorMessages.get(kind);
  const ready=loaded.has(kind);
  if(error){container.innerHTML='<p class="error">'+esc(error)+'</p>';continue;}
  if(!ready){container.innerHTML='<p class="muted">Loading '+kind+'s…</p>';continue;}
  const entries=kind==="event"?eventList():announceList();
  container.innerHTML=entries.length?entries.map(([id,item])=>row(kind,id,item)).join(""):
   '<div class="card empty-update"><p>No '+(kind==="event"?"upcoming events":"current announcements")+' at this time.</p></div>';
  const past=admin?[...(kind==="event"?events:announcements).entries()]
   .filter(([,v])=>!current(v,kind,chicagoNow())):[];
  past.sort((a,b)=>(b[1].startsAt||b[1].expiresOn||"").localeCompare(a[1].startsAt||a[1].expiresOn||""));
  const history=root.querySelector("#home-"+kind+"-history");
  if(history)history.innerHTML=admin&&past.length?
   '<details class="home-history" data-panel="history-'+kind+'"><summary>Past and removed '+kind+'s ('+past.length+')</summary>'+
   past.map(([id,v])=>row(kind,id,v)).join("")+'</details>':"";
 }
 for(const pane of root.querySelectorAll("details[data-panel]")){
  const key=pane.dataset.panel;
  pane.open=opened.has(key);
  const preserved=liveForms.get(key);let f=pane.querySelector(":scope > form[data-update-form]");if(preserved&&f&&f!==preserved){f.replaceWith(preserved);f=preserved;}
  const draft=drafts.get(key);
  if(draft&&f)for(const [name,value] of Object.entries(draft)){
   const control=f.elements.namedItem(name);if(control)control.value=value;
  }
 }
 for(const f of root.querySelectorAll('form[data-update-form="event"]')){bindNeedsEditor(f);trackEventForm(f);}
}
function notice(message,error=false){
 const box=root?.querySelector("#updates-notice");
 if(!box)return;
 box.hidden=!message;box.textContent=message;box.className=error?"error":"notice";
}
function formData(form,kind){
 const title=String(form.elements.namedItem("title").value).trim();
 const description=String(form.elements.namedItem("description").value).trim();
 const date=form.elements.namedItem("date").value;
 if(title.length<2||title.length>100||description.length>(1200)||!validDate(date))
  throw Error("Check the title, description, and calendar date.");
 if(kind==="announcement"){
  if(description.length<3)throw Error("Enter an announcement message.");
  return {title,description,expiresOn:date};
 }
 const time=form.elements.namedItem("time").value;
 const duration=Number(form.elements.namedItem("duration").value);
 const startsAt=date+"T"+time,endsAt=endTime(startsAt,duration);
 const location=String(form.elements.namedItem("location").value).trim();
 if(location.length>160)throw Error("Location is too long.");
 return {title,description,location,startsAt,endsAt,timeZone:"America/Chicago"};
}
async function save(event){
 event.preventDefault();if(!admin||!uid)return;
 const f=event.target,kind=f.dataset.updateForm,id=f.dataset.recordId;
 if(!["announcement","event"].includes(kind))return;
 const lock=kind+":"+(id||"new");if(writing.has(lock))return;
 let values,drafts=[];
 try{
  values=formData(f,kind);if(kind==="event")drafts=readNeedDrafts(f);
  const now=chicagoNow();
  if(!id&&(kind==="announcement"?values.expiresOn<now.slice(0,10):values.endsAt<=now))
   throw Error("Choose a future expiration or event end time.");
 }catch(err){notice(err.message,true);return;}
 const submit=f.querySelector('[type="submit"]');writing.add(lock);submit.disabled=true;
 try{
  const path=kind==="event"?"events":"announcements";
  let volunteerResult="";
  if(kind==="event"){const saved=await saveEventWithNeeds({id,values,drafts,uid,authorName,before:f.eventOriginal,onSaving:()=>{submit.textContent="Saving…";},onResult:value=>volunteerResult=value});if(saved===null){f.closest("details").open=false;f.markEventSaved?.();draw();return;}f.querySelector("[data-event-drafts]")?.replaceChildren();f.markEventSaved?.();}
  else if(id)await updateDoc(doc(db,path,id),values);
  else await addDoc(collection(db,path),{...values,active:true,createdBy:uid,createdAt:serverTimestamp()});
  // Close the form after a successful save; live snapshots refresh the list.
  const panel=f.closest("details");
  if(panel)panel.open=false;
  notice(volunteerResult||((kind==="event"?"Event":"Announcement")+(id?" updated.":" published.")));
  if(!id){f.reset();f.markEventSaved?.();}
 }catch(err){notice(err.message?.startsWith("This event changed")?err.message:"Could not save ("+(err.code||"error")+"). Check the published Firebase rules.",true);}
 finally{writing.delete(lock);if(submit.isConnected){submit.disabled=false;submit.textContent=id?"Save changes":"Publish "+kind;}}
}
async function toggle(kind,id,active){
 if(!admin||!["announcement","event"].includes(kind))return;
 const store=kind==="event"?events:announcements;
 const item=store.get(id);if(!item||item.active===active)return;
 if(kind!=="event"&&!active&&!window.confirm("Remove this "+kind+" from Home? Its record will be preserved."))return;
 const lock=kind+":"+id;if(writing.has(lock))return;writing.add(lock);
 try{
  const notify=kind==="event"?await chooseVolunteerNotification():false;if(notify===null)return;
  await updateDoc(doc(db,kind==="event"?"events":"announcements",id),{active});
  const volunteerResult=kind==="event"?await volunteerNoticeResult("event",id,notify):"";
  store.set(id,{...item,active});
  draw();
  notice(volunteerResult||((kind==="event"?"Event":"Announcement")+(active?" restored.":" removed.")));
 }catch(err){notice("Could not change this "+kind+" ("+(err.code||"error")+").",true);}
 finally{writing.delete(lock);}
}
function handleClick(event){
 const rem=event.target.closest("[data-update-remove]");
 if(rem){toggle(rem.dataset.updateRemove,rem.dataset.id,false);return;}
 const restore=event.target.closest("[data-update-restore]");
 if(restore)toggle(restore.dataset.updateRestore,restore.dataset.id,true);
}
export function unmountHomeUpdates(){
 generation++;
 for(const stop of subscriptions){try{stop();}catch{}}
 if(timer!==null){clearInterval(timer);timer=null;}
 subscriptions=[];root=null;admin=false;approved=false;needs=new Map();uid="";announcements=new Map();events=new Map();
 loaded=new Set();errorMessages=new Map();writing=new Set();
}
export function mountHomeUpdates(container,user,profile){
 unmountHomeUpdates();
 root=container;uid=user?.uid||"";
 authorName=profile?.displayName||"";approved=!!uid&&profile?.status==="approved";admin=approved&&profile.role==="admin";
 if(!root)return;
 root.addEventListener("submit",save);
 root.addEventListener("click",handleClick);
 const eventForm=root.querySelector('form[data-update-form="event"]:not([data-record-id])');
 if(eventForm){
   eventForm.elements.namedItem("time").value="09:00";
   eventForm.elements.namedItem("duration").value="60";bindNeedsEditor(eventForm);trackEventForm(eventForm);
 }
 const token=generation;
 for(const [kind,path] of [["event","events"]]){
  const reference=admin?collection(db,path):query(collection(db,path),where("active","==",true));
  const unsub=onSnapshot(reference,snap=>{
   if(token!==generation)return;
   const records=new Map(snap.docs.map(d=>[d.id,d.data()]));
   if(kind==="event")events=records;else announcements=records;
   loaded.add(kind);
   draw();
  },err=>{
   if(token!==generation)return;
   errorMessages.set(kind,"Unable to load "+kind+"s ("+(err.code||"error")+").");
   draw();
  });
  subscriptions.push(unsub);
 }
 if(approved)subscriptions.push(onSnapshot(query(collection(db,"helpRequests"),where("status","==","open")),snap=>{if(token!==generation)return;needs=new Map(snap.docs.map(d=>[d.id,d.data()]));draw();},()=>{}));
 timer=setInterval(draw,60000);
}
