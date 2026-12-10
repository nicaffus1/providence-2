// Shared event form section. A need remains one helpRequests record, linked by eventId.
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {auth,db} from "./firebase.js";
import {collection,doc,writeBatch,serverTimestamp,getDoc} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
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
  list.insertAdjacentHTML("beforeend",'<div class="event-need-draft stack" data-event-need-draft><div class="event-needs-heading"><strong>Volunteer need</strong><button type="button" class="event-need-remove" data-event-remove-need aria-label="Remove draft need">Remove</button></div><label>What is needed?<input class="field" data-need-title required minlength="3" maxlength="120" placeholder="Set up chairs"></label><label>Details<textarea class="field" data-need-details required minlength="5" maxlength="800" rows="2" placeholder="What should volunteers know?"></textarea></label><label>Category<select class="field" data-need-category>'+categories.map(x=>'<option>'+esc(x)+'</option>').join("")+'</select></label><label>Time (optional)<input class="field" type="time" data-need-time></label></div>');
  list.lastElementChild.querySelector("input").focus();
 });
}
export function readNeedDrafts(form){
 return [...form.querySelectorAll("[data-event-need-draft]")].map(row=>{
  const title=row.querySelector("[data-need-title]").value.trim(),details=row.querySelector("[data-need-details]").value.trim(),category=row.querySelector("[data-need-category]").value,needTime=row.querySelector("[data-need-time]").value;
  if(title.length<3||title.length>120||details.length<5||details.length>800||!categories.includes(category)|| (needTime&&!/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(needTime)))throw Error("Complete each church need or remove its draft.");
  return {title,details,category,needTime};
 });
}
export async function saveEventWithNeeds({id,values,drafts,uid,authorName}){
 if(drafts.length>8)throw Error("Add up to eight needs per save.");
 if(drafts.length&&(!authorName||authorName.length<2))throw Error("Your member profile needs a display name.");
 const ref=id?doc(db,"events",id):doc(collection(db,"events")),batch=writeBatch(db);
 const before=id?(await getDoc(ref)).data():null;
 if(id)batch.update(ref,values);else batch.set(ref,{...values,timeZone:"America/Chicago",active:true,createdBy:uid,createdAt:serverTimestamp()});
 for(const n of drafts)batch.set(doc(collection(db,"helpRequests")),{...n,eventId:ref.id,needDate:values.startsAt.slice(0,10),authorId:uid,authorName,status:"open",createdAt:serverTimestamp(),updatedAt:serverTimestamp()});
 await batch.commit();if(id&&significantEventChange(before,values)){try{await notifyNeedChange("event",id);}catch{throw Error("Event saved, but volunteer notification could not be queued.");}}return ref.id;
}

export async function notifyNeedChange(type,id){
 const user=auth.currentUser;if(!user)throw Error("Sign in to notify volunteers.");
 const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/need-change",{method:"POST",headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},body:JSON.stringify({type,id})});
 if(!response.ok)throw Error("Volunteer notification could not be queued.");
 return response.json();
}
export function significantEventChange(before,after){return ["startsAt","endsAt","location","active"].some(k=>k in after&&before?.[k]!==after[k]);}
