import {db} from "./firebase.js";
import {collection,doc,getDocs,getDoc,query,where,setDoc} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {defaults,settings,days,central,next,activeRoles,isOpen,monthlySlots,prayerRecipients} from "./automation-config.js";
const getMap=async (...path)=>new Map((await getDocs(collection(db,...path))).docs.map(d=>[d.id,d.data()]));
const counter=async (path,field,value)=>(await getDocs(query(collection(db,path),where(field,"==",value)))).size;
export async function mountAutomationHub(root){
 if(!root)return;
 const summary=root.querySelector("#management-attention"),form=root.querySelector("#automation-settings"),status=root.querySelector("#automation-status");
 const day=central().date,sun=next(day,0),wed=next(day,3);
 const refs=[["Membership requests","#account?review=membership",counter("users","status","pending")],["Volunteer requests","#serve",counter("sundayRequests","status","pending")],["Unfilled worship roles","#serve",Promise.all([getMap("sundayTemplate"),getMap("sundayRoles"),getMap("sundayWeeks",sun,"roles"),getMap("sundayWeeks",wed,"roles")]).then(([t,r,s,w])=>activeRoles(t,sun,0).filter(p=>isOpen(r.get(p.id),s.get(p.id))).length+activeRoles(t,wed,3).filter(p=>isOpen(r.get(p.id),w.get(p.id))).length)],["Open nursery / CC","#serve?section=nursery",getDoc(doc(db,"nurseryMonths",sun.slice(0,7))).then(s=>{const v=s.data();return v?.published?monthlySlots(sun.slice(0,7)).filter(k=>k.slice(0,10)>=day&&!v.slots?.[k]?.uid).length:null;})]];
 if(summary)for(const [label,href,promise] of refs){const a=document.createElement("a");a.className="management-metric";a.href=href;const n=document.createElement("strong"),t=document.createElement("span");n.textContent="…";t.textContent=label;a.append(n,t);summary.append(a);promise.then(v=>n.textContent=v===null?"Draft":String(v)).catch(()=>n.textContent="—");}
 if(!form||!status)return;
 try{
  const snap=await getDoc(doc(db,"automationSettings","current"));if(!root.isConnected)return;
  const cfg=settings(snap.data());
  for(const [k,v] of Object.entries(cfg)){const el=form.elements.namedItem(k);if(el.type==="checkbox")el.checked=v;else el.value=String(v);}
  form.querySelector("fieldset").disabled=false;
  status.textContent="Settings loaded. Scheduled delivery requires the updated Cloudflare Worker.";
 }catch{status.textContent="Unable to load settings. Publish the updated Firestore rules.";}
 form.addEventListener("submit",async e=>{e.preventDefault();const button=form.querySelector("button");button.disabled=true;try{const values={};for(const k of Object.keys(defaults)){const el=form.elements.namedItem(k);values[k]=el.type==="checkbox"?el.checked:k==="prayerReviewDays"?Number(el.value):el.value;}await setDoc(doc(db,"automationSettings","current"),settings(values));status.textContent="Automation settings saved.";}catch{status.textContent="Unable to save settings. Check Firestore permissions.";}finally{button.disabled=false;}});
}
export function automationHubMarkup(){
 const opts=(values)=>values.map(v=>'<option value="'+v+'">'+v+'</option>').join("");
 return '<section class="card management-section"><h2>Needs attention</h2><div id="management-attention" class="management-metrics" aria-live="polite"></div></section><details class="card management-section" open><summary><strong>Reminder settings</strong></summary><form id="automation-settings" class="stack"><fieldset disabled class="automation-fields">'+[["availability","Weekly role reminders"],["substitutes","Legacy roster alerts"],["nursery","Monthly nursery scheduling"],["churchNeeds","Daily subscribed Church Needs alerts"],["prayerFollowup","Prayer request follow-up"],["weeklyDigest","Weekly church digest"]].map(([k,v])=>'<label class="theme-toggle-row"><span>'+v+'</span><input type="checkbox" name="'+k+'" role="switch"></label>').join("")+'<label>Sunday reminder<select class="field" name="sundayReminder">'+opts(days.slice(1))+'</select></label><label>Wednesday reminder<select class="field" name="wednesdayReminder">'+opts(days.slice(0,3))+'</select></label><label>Prayer review age (days)<select class="field" name="prayerReviewDays">'+opts([14,30,60,90])+'</select></label><p class="section-note">Monday review: only members explicitly granted Prayer &amp; Answered Prayers permission receive reminders. No private prayer details or requester notifications.</p><label>Digest delivery day<select class="field" name="digestDay">'+opts(days)+'</select></label><p class="section-note">Scheduled notices are prepared at 9 AM Central. Phone alerts require device opt-in.</p><button class="button" type="submit">Save automation settings</button></fieldset><p id="automation-status" class="section-note" role="status">Loading…</p></form></details>';
}
