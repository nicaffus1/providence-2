import {ministryRequest} from "./ministry-client.js";
// Opt-in member directory; no automatic sharing of membership profiles.
import {db} from "./firebase.js";
import {collection,doc,onSnapshot,query,where,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let root=null,stops=[],rows=[],mine=null,loaded=false,sessionUser=null,sessionProfile=null,people=[],searchText="",page=0,expanded="",rosterLoaded=false,session=0;
function draw(){
 if(!root)return;
 const permitted=!!sessionUser&&sessionProfile?.status==="approved";
 root.innerHTML='<header class="resource-intro"><span class="eyebrow">Church Family</span><h1>Member Directory</h1><p class="muted">Find approved church members. Phone and email details are shared only with permission.</p></header>'+
 (!permitted?'<article class="card">Sign in with an approved church account to view or join the directory.</article>':
 '<div class="card"><details class="directory-editor"><summary>My directory listing</summary>'+
 '<form id="directoryForm" class="stack">'+
 '<label>Display name<input class="field" name="displayName" minlength="2" maxlength="80" required value="'+esc(mine?.displayName||sessionProfile?.displayName||"")+'"></label>'+
 '<label>Phone (optional)<input class="field" name="phone" type="tel" maxlength="30" value="'+esc(mine?.phone||"")+'"></label>'+
 '<label>Email (optional)<input class="field" name="contactEmail" type="email" maxlength="160" value="'+esc(mine?.contactEmail||"")+'"></label>'+
 '<label class="resource-publish"><input type="checkbox" name="showPhone" '+(mine?.showPhone?"checked":"")+'> Show my phone to other approved members</label>'+
 '<label class="resource-publish"><input type="checkbox" name="showEmail" '+(mine?.showEmail?"checked":"")+'> Show my email to other approved members</label>'+
 '<label class="resource-publish"><input type="checkbox" name="visible" '+(mine?.visible?"checked":"")+'> Share my selected contact details in the directory</label>'+
 '<button class="button" type="submit">Save my preferences</button><p role="status" class="section-note"></p></form></details></div>'+
 '<section class="card compact-directory" id="directoryRoster"><p class="section-note" data-directory-count></p><input class="field" type="search" data-directory-search placeholder="Search members" aria-label="Search members" value="'+esc(searchText)+'"><div data-directory-list></div><div class="directory-pager" data-directory-pager></div></section>'));
 drawRoster();
 const input=root.querySelector("[data-directory-search]");if(input)input.oninput=()=>{searchText=input.value;page=0;expanded="";drawRoster();};
 root.querySelector("#directoryForm")?.addEventListener("submit",save);
}
function drawRoster(){
 const list=root?.querySelector("[data-directory-list]"),pager=root?.querySelector("[data-directory-pager]"),count=root?.querySelector("[data-directory-count]");if(!list)return;
 count.textContent=rosterLoaded?people.length+" approved members":"Loading approved members…";
 const details=new Map(rows.filter(r=>r.visible).map(r=>[r.id,r]));
 const q=searchText.trim().toLowerCase(),size=15;
 const matches=people.filter(p=>p.name.toLowerCase().includes(q)).sort((a,b)=>a.name.localeCompare(b.name));
 page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(matches.length/size)-1)));
 list.innerHTML=matches.length?matches.slice(page*size,(page+1)*size).map(p=>{const d=details.get(p.id),open=expanded===p.id;return '<article class="directory-admin-row compact-member-row"><button class="member-row-toggle" type="button" data-member="'+esc(p.id)+'" aria-expanded="'+open+'"><span class="member-row-name">'+esc(p.name)+'</span><span aria-hidden="true">'+(open?"⌃":"⌄")+'</span></button>'+(open?'<div class="directory-admin-actions">'+(p.id!==sessionUser.uid?'<a class="button outline" href="#connect?peer='+encodeURIComponent(p.id)+'">Message</a>':"")+(d?.showPhone&&d.phone?'<a class="button outline" href="tel:'+esc(d.phone.replace(/[^+0-9]/g,""))+'">'+esc(d.phone)+'</a>':"")+(d?.showEmail&&d.contactEmail?'<a class="button outline" href="mailto:'+encodeURIComponent(d.contactEmail)+'">Email</a>':"")+'</div>':"")+'</article>';}).join(""):rosterLoaded?'<p class="section-note">No matching members.</p>':"";
 list.onclick=e=>{const b=e.target.closest("[data-member]");if(b){expanded=expanded===b.dataset.member?"":b.dataset.member;drawRoster();}};
 pager.innerHTML=matches.length>size?'<button type="button" data-prev '+(page===0?"disabled":"")+'>‹</button><small>'+(page*size+1)+"–"+Math.min((page+1)*size,matches.length)+" of "+matches.length+'</small><button type="button" data-next '+((page+1)*size>=matches.length?"disabled":"")+'>›</button>':"";
 pager.onclick=e=>{if(e.target.closest("[data-prev]"))page--;else if(e.target.closest("[data-next]"))page++;else return;expanded="";drawRoster();};
}
async function save(e){
 e.preventDefault();if(!sessionUser||sessionProfile?.status!=="approved")return;
 const f=e.currentTarget,status=f.querySelector('[role="status"]'),button=f.querySelector("button");
 const data={
  displayName:String(f.elements.namedItem("displayName").value||"").trim(),
  phone:String(f.elements.namedItem("phone").value||"").trim(),
  contactEmail:String(f.elements.namedItem("contactEmail").value||"").trim(),
  visible:f.elements.namedItem("visible").checked,
  showPhone:f.elements.namedItem("showPhone").checked,
  showEmail:f.elements.namedItem("showEmail").checked
 };
 if(data.displayName.length<2||data.displayName.length>80){status.textContent="Enter a name between 2 and 80 characters.";return;}
 if(data.showPhone&&!data.phone||data.showEmail&&!data.contactEmail){status.textContent="Add contact information before choosing to share it.";return;}
 // Do not store hidden contact information inside readable directory documents.
 if(!data.showPhone)data.phone="";
 if(!data.showEmail)data.contactEmail="";
 button.disabled=true;status.textContent="Saving…";
 try{await setDoc(doc(db,"memberDirectory",sessionUser.uid),{...data,updatedAt:serverTimestamp()});status.textContent="Preferences saved.";}
 catch(err){status.textContent="Unable to save: "+(err?.code||"check access");}
 finally{button.disabled=false;}
}
export function mountDirectory(target,user,profile){
 unmountDirectory();root=target;sessionUser=user;sessionProfile=profile;draw();
 if(!user||profile?.status!=="approved")return;
 const token=++session;ministryRequest("/connect-roster",{}).then(r=>{if(token!==session||!root)return;people=r.members||[];rosterLoaded=true;drawRoster();}).catch(()=>{if(token===session&&root){const count=root.querySelector("[data-directory-count]");if(count)count.textContent="Unable to load members. Reopen the directory to retry.";}});
 const me=doc(db,"memberDirectory",user.uid);
 stops.push(onSnapshot(me,s=>{mine=s.exists()?s.data():null;draw();},()=>{if(root)root.innerHTML='<p class="error">Unable to read your directory preferences.</p>';}));
 stops.push(onSnapshot(query(collection(db,"memberDirectory"),where("visible","==",true)),s=>{rows=s.docs.map(d=>({id:d.id,...d.data()}));loaded=true;drawRoster();},()=>{if(root)root.innerHTML='<p class="error">Directory permission unavailable. Check the Firestore rules.</p>';}));
}
export function unmountDirectory(){stops.forEach(s=>s());stops=[];root=null;rows=[];mine=null;loaded=false;sessionUser=null;sessionProfile=null;people=[];searchText="";page=0;expanded="";rosterLoaded=false;session++;}
