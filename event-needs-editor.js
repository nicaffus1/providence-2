import {workflowNotice} from "./workflow-client.js?v=236";
import {centralMinute} from "./automation-config.js?v=207";
// Shared event form section. A need remains one helpRequests record, linked by eventId.
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {auth,db} from "./firebase.js";
import {collection,doc,writeBatch,serverTimestamp,runTransaction} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories=["Event Setup & Cleanup","Meals","Groceries & Essentials","Transportation","Errands & Shopping","Home or yard","Home Repairs","Cleaning & Organizing","Moving & Heavy Lifting","Vehicle Help","Childcare","Elderly & Homebound Support","Hospital & Recovery Support","Bereavement Support","Clothing & Household Items","Church Projects & Maintenance","Technology Help","Other"];
export function needsEditorMarkup(linked=[]){
 return '<section class="event-needs-editor"><div class="event-needs-heading"><strong>Church Needs <span class="muted">(optional)</span></strong><button type="button" class="button outline event-add-need" data-event-add-need>+ Add need</button></div><p class="section-note">Add volunteer opportunities for this event.</p><div data-event-existing>'+linked.map(n=>'<div class="event-existing-need"><span><strong>'+esc(n.title)+'</strong><small>'+esc(n.needTime||"During event")+' · '+esc(n.status==="completed"?"Completed":"Open")+'</small></span><a href="#serve?section=needs&need='+esc(n.id)+'">View ›</a></div>').join("")+'</div><div data-event-drafts></div></section>';
}
export function bindNeedsEditor(form,linked=[]){
 if(!form)return;
 if(!form.querySelector(".event-needs-editor"))form.querySelector('[type="submit"]').insertAdjacentHTML("beforebegin",needsEditorMarkup(linked));
 if(form.dataset.needsBound)return;form.dataset.needsBound="1";
 form.addEventListener("click",e=>{
  const add=e.target.closest("[data-event-add-need]"),remove=e.target.closest("[data-event-remove-need]");
  if(remove){remove.closest("[data-event-need-draft]").remove();return;}
  if(!add)return;
  const list=form.querySelector("[data-event-drafts]");if(list.children.length>=8)return;
  list.insertAdjacentHTML("beforeend",'<div class="event-need-draft stack" data-event-need-draft><div class="event-needs-heading"><strong>Volunteer need</strong><button type="button" class="event-need-remove" data-event-remove-need aria-label="Remove draft need">Remove</button></div><label>What is needed?<input class="field" data-need-title required minlength="3" maxlength="120" placeholder="Set up chairs"></label><label>Details<textarea class="field" data-need-details required minlength="5" maxlength="800" rows="2" placeholder="What should volunteers know?"></textarea></label><label>Category<select class="field" data-need-category>'+categories.map(x=>'<option>'+esc(x)+'</option>').join("")+'</select></label><label>Time (optional)<input class="field" type="time" data-need-time></label><details><summary>Additional options</summary><label>Volunteers needed (optional)<input class="field" type="number" min="1" max="100" data-need-limit></label><label><input type="checkbox" data-need-urgent> Time-sensitive need</label></details></div>');
  list.lastElementChild.querySelector("input").focus();
 });
}
export function readNeedDrafts(form){
 return [...form.querySelectorAll("[data-event-need-draft]")].map(row=>{
  const title=row.querySelector("[data-need-title]").value.trim(),details=row.querySelector("[data-need-details]").value.trim(),category=row.querySelector("[data-need-category]").value,needTime=row.querySelector("[data-need-time]").value;
  if(title.length<3||title.length>120||details.length<5||details.length>800||!categories.includes(category)|| (needTime&&!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(needTime)))throw Error("Complete each church need or remove its draft.");
  const volunteerLimit=Number(row.querySelector("[data-need-limit]").value||0),urgent=row.querySelector("[data-need-urgent]").checked;if(!Number.isInteger(volunteerLimit)||volunteerLimit<0||volunteerLimit>100)throw Error("Choose a valid volunteer limit.");return {title,details,category,needTime,...(volunteerLimit?{volunteerLimit}:{}),...(urgent?{urgent:true}:{})};
 });
}
export async function saveEventWithNeeds({id,values,drafts,uid,authorName,onResult,before,onSaving}){
 if(drafts.length>8)throw Error("Add up to eight needs per save.");
 if(drafts.length&&(!authorName||authorName.length<2))throw Error("Your member profile needs a display name.");
 if(id&&!before)throw Error("Reload the event before editing.");
 if(id&&before.active===false&&values.endsAt>centralMinute()&&values.startsAt!==before.startsAt){if(!confirm("This event was removed. Restore it and its unfinished volunteer needs with the new date?"))return null;values={...values,active:true};}
 const significant=!!id&&significantEventChange(before,values);
 const notify=significant?await chooseVolunteerNotification():false;
 if(notify===null)return null;
 onSaving?.();
 const ref=id?doc(db,"events",id):doc(collection(db,"events"));
 const additions=drafts.map(n=>({ref:doc(collection(db,"helpRequests")),data:{...n,eventId:ref.id,needDate:values.startsAt.slice(0,10),authorId:uid,authorName,status:"pending",createdAt:serverTimestamp(),updatedAt:serverTimestamp()}}));
 if(id){
  await runTransaction(db,async tx=>{
   const snap=await tx.get(ref),current=snap.data();
   if(!snap.exists()||["title","description","location","startsAt","endsAt","active","timeZone"].some(k=>(current[k]??"")!==(before[k]??"")))throw Error("This event changed since you opened it. Reload the event before saving; your changes were not saved.");
   tx.update(ref,values);for(const n of additions)tx.set(n.ref,n.data);
  });
 }else{
  const batch=writeBatch(db);batch.set(ref,{...values,timeZone:"America/Chicago",active:true,createdBy:uid,createdAt:serverTimestamp()});for(const n of additions)batch.set(n.ref,n.data);await batch.commit();
 }
 const messages=[];if(significant)messages.push(await volunteerNoticeResult("event",ref.id,notify));for(const n of additions)messages.push(await workflowNotice("need-created",n.ref.id));if(messages.length)onResult?.(messages.join(" "));return ref.id;
}

export async function notifyNeedChange(type,id){
 const user=auth.currentUser;if(!user)throw Error("Sign in to notify volunteers.");
 const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/need-change",{method:"POST",headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},body:JSON.stringify({type,id})});
 if(!response.ok)throw Error("Volunteer notification could not be queued.");
 return response.json();
}
export function significantEventChange(before,after){return ["startsAt","endsAt","location","active"].some(k=>k in after&&before?.[k]!==after[k]);}

let choiceDialog=null;
export function chooseVolunteerNotification(){
 if(choiceDialog)return Promise.resolve(null);
 return new Promise(resolve=>{
  const dialog=document.createElement("dialog");choiceDialog=dialog;dialog.className="account-alert-intro";dialog.setAttribute("aria-labelledby","needNotifyTitle");
  dialog.innerHTML='<h2 id="needNotifyTitle">Notify affected members?</h2><p>You are making a significant change. Would you like to notify affected members? Event changes also notify the church.</p><button type="button" class="button" data-choice="notify">Save &amp; Notify</button><button type="button" class="button outline" data-choice="silent">Save without notifying</button><button type="button" class="button outline" data-choice="discard">Discard changes</button>';
  document.body.append(dialog);let settled=false;
  const finish=value=>{if(settled)return;settled=true;choiceDialog=null;dialog.close();dialog.remove();resolve(value);};
  dialog.addEventListener("cancel",e=>{e.preventDefault();finish(null);});
  dialog.addEventListener("click",e=>{const b=e.target.closest("[data-choice]");if(b)finish(b.dataset.choice==="discard"?null:b.dataset.choice==="notify");});
  try{dialog.showModal();}catch{finish(null);}
 });
}
export async function volunteerNoticeResult(type,id,notify){
 if(!notify)return "Saved without notifying volunteers.";
 try{const result=await notifyNeedChange(type,id);return result.queued?"Saved. Notification queued.":"Saved. No affected volunteers to notify.";}catch{return "Saved, but volunteer notification could not be confirmed. Do not repeat the edit just to resend.";}
}
