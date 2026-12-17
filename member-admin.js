import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {workflowCall} from "./workflow-client.js?v=264";
import { auth, db } from "./firebase.js";
import { rosterDefinitions, preferenceGroups, nextService } from "./sunday-roster.js?v=239";
import { sendPhonePush } from "./notifications.js?v=235";
import { collection, doc, getDocs, setDoc, addDoc, writeBatch, serverTimestamp, query, where, runTransaction } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

import {ministryPermissions} from "./ministry-permissions.js";
const pagePermissions=ministryPermissions.map(([key,label])=>[key,label]);
const permissionDescriptions={
 prayer:"Import and moderate member-visible prayers; record answers. No access to other members’ leadership-only requests.",
 worship:"Assign regular roles, arrange coverage, review serving offers and invite volunteers.",
 nursery:"Open nursery signups, assign volunteers and approve nursery requests.",
 cc:"Open Children’s Church signups, assign volunteers and approve its requests.",
 needs:"Approve and edit church needs, manage categories and recruit volunteers.",
 bulletin:"Edit, publish, unpublish and print the bulletin.",
 calendar:"Create, edit, archive and restore events. Permanent deletion requires full admin.",
 missions:"Manage missionary profiles, updates and publication.",
 studies:"Manage and publish Bible studies and church resources.",
 groups:"Review group requests; manage authorized groups and their members.",
 business:"Prepare agendas, record meetings, access private financial and benevolence drafts, publish minutes and record approvals."
};
const adminTitleOverrides={prayer:"Prayer",worship:"Worship",cc:"Children’s Church",needs:"Church Needs",bulletin:"Bulletin",calendar:"Calendar",groups:"Ministry Groups",studies:"Church Library",hymns:"Hymnal",business:"Business Meetings"};
function adminTitles(p){if(p.role==="admin")return ["Main Admin"];return pagePermissions.filter(([key])=>Array.isArray(p.pagePermissions)&&p.pagePermissions.includes(key)).map(([key,label])=>(adminTitleOverrides[key]||label)+" Admin");}
function option(value, label) { return new Option(label, value); }
const memberChevron='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

export async function mountMembers(root) {
 const feedback = root.querySelector("[role=status]");
 const controls = root.querySelector("fieldset");
 const member = root.querySelector("#member-choice");
 let members;
 mountMemberAlertReport(root);
 const pendingFor=()=>[];
 const directory=root.querySelector("#member-directory-list"),search=root.querySelector("#member-directory-search"),permissionBox=root.querySelector("#page-permission-options"),filter=root.querySelector("#member-directory-filter"),pager=root.querySelector("#member-directory-pager"),editor=root.querySelector("#member-profile-editor");
 let page=0,expanded="",pageSize=15;
 
 function selectMember(id){if(member.value!==id){member.value=id;member.onchange();editor.querySelectorAll("details").forEach(d=>d.open=false);}expanded=id;}
 function drawDirectory(){
  if(!members)return;
  editor.hidden=true;root.querySelector("#member-editor-parking").append(editor);
  directory.replaceChildren();
  const q=search.value.trim().toLowerCase(),mode=filter.value;
  const results=[...members].filter(([id,p])=>[p.displayName,p.email,...adminTitles(p)].join(" ").toLowerCase().includes(q)&&(mode==="all"||(mode==="admin"&&adminTitles(p).length>0)||(mode==="pending"&&pendingFor(id).length)));
  page=Math.max(0,Math.min(page,Math.max(0,Math.ceil(results.length/pageSize)-1)));
  const visible=results.slice(page*pageSize,(page+1)*pageSize);
  if(!visible.length)directory.textContent="No matching members.";
  for(const [id,p] of visible){
   const row=document.createElement("article"),head=document.createElement("button"),name=document.createElement("span"),meta=document.createElement("small"),arrow=document.createElement("span");
   row.className="directory-admin-row compact-member-row";head.type="button";head.className="member-row-toggle";head.setAttribute("aria-expanded",String(expanded===id));name.textContent=p.displayName||p.email||id;name.className="member-row-name";const count=pendingFor(id).length;meta.textContent=[...adminTitles(p),count?count+" requested":""].filter(Boolean).join(" · ");meta.className="member-row-meta";meta.style.whiteSpace="normal";meta.style.overflowWrap="anywhere";arrow.className="member-row-chevron";arrow.innerHTML=memberChevron;arrow.setAttribute("aria-hidden","true");head.append(name,meta,arrow);row.append(head);
   head.onclick=()=>{if(expanded===id){expanded="";}else{selectMember(id);}drawDirectory();};
   if(expanded===id){selectMember(id);const email=document.createElement("small"),actions=document.createElement("div");email.textContent=p.email||"No email";email.className="member-row-email";actions.className="directory-admin-actions";if(id!==auth.currentUser.uid){const btn=document.createElement("button");btn.type="button";btn.className="button outline";btn.textContent="Message";btn.onclick=()=>{location.hash="connect?peer="+encodeURIComponent(id);};actions.append(btn);}if(p.email){const link=document.createElement("a");link.className="button outline";link.href="mailto:"+encodeURIComponent(p.email).replace(/%40/g,"@");link.textContent="Email";actions.append(link);}row.append(email,actions,editor);editor.hidden=false;}
   directory.append(row);
  }
  pager.replaceChildren();if(results.length){const prev=document.createElement("button"),next=document.createElement("button"),label=document.createElement("small");prev.type=next.type="button";prev.textContent="‹";next.textContent="›";prev.setAttribute("aria-label","Previous page");next.setAttribute("aria-label","Next page");prev.disabled=page===0;next.disabled=(page+1)*pageSize>=results.length;label.textContent=(page*pageSize+1)+"–"+Math.min((page+1)*pageSize,results.length)+" of "+results.length;prev.onclick=()=>{page--;expanded="";drawDirectory();};next.onclick=()=>{page++;expanded="";drawDirectory();};pager.append(prev,label,next);}
 }
 search.oninput=()=>{page=0;expanded="";drawDirectory();};filter.onchange=()=>{page=0;expanded="";drawDirectory();};
 member.onchange=()=>{const p=members?.get(member.value);permissionBox.replaceChildren();for(const [key,label] of pagePermissions){const row=document.createElement("label"),box=document.createElement("input");box.type="checkbox";box.value=key;box.checked=p?.role==="admin"||!!p?.pagePermissions?.includes(key);box.disabled=!p||p.role==="admin";row.className="permission-choice"+(key==="business"?" permission-sensitive":"");const copy=document.createElement("span"),title=document.createElement("strong"),description=document.createElement("small");title.textContent=label;description.textContent=permissionDescriptions[key]||"";copy.append(title,description);if(key==="business"){const warning=document.createElement("small");warning.className="permission-warning";warning.textContent="Sensitive access — trusted meeting managers only.";copy.append(warning);}row.append(box,copy);permissionBox.append(row);}root.querySelector("#save-page-permissions").disabled=!p||p.role==="admin";const roleButton=root.querySelector("#change-admin-role");roleButton.disabled=!p||member.value===auth.currentUser.uid;roleButton.textContent=p?.role==="admin"?"Change to regular member":"Make full administrator";root.querySelector("#member-role-status").textContent=p?.role==="admin"?"Full administrator — access to all management areas.":adminTitles(p||{}).join(", ")||"Regular member";};
 const rosterList=root.querySelector("#all-roster-members"), rosterName=root.querySelector("#new-roster-name");
 async function refresh() {
  const [people, manual] = await Promise.all([
   getDocs(query(collection(db,"users"),where("status","==","approved"))),
   getDocs(collection(db,"rosterMembers"))
  ]);
  members = new Map(people.docs.map(d=>[d.id,d.data()]).sort((a,b)=>(a[1].displayName||"").localeCompare(b[1].displayName||"")));
  const removed=await getDocs(query(collection(db,"users"),where("status","==","removed")));const removedList=root.querySelector("#removed-members-list");removedList.replaceChildren();root.querySelector("#removed-members-count").textContent=String(removed.size);for(const d of removed.docs){const p=d.data(),row=document.createElement("div"),label=document.createElement("p"),button=document.createElement("button");row.className="directory-admin-row";label.textContent=p.displayName||p.email||d.id;button.type="button";button.className="button outline";button.textContent="Restore membership";button.onclick=()=>run(async()=>{if(!confirm("Restore "+label.textContent+" as a regular member? Previous assignments and permissions will not be restored."))return;await registeredAction(d.id,"restore");await refresh();feedback.textContent="Membership restored. New permissions and assignments require approval.";});row.append(label,button);removedList.append(row);}if(!removed.size)removedList.textContent="No removed members.";
  const selectedId=member.value;
  member.replaceChildren(option("","Choose a member"));
  for(const [id,p] of members){
   const label = (p.displayName || p.email || id) + (adminTitles(p).length ? " · "+adminTitles(p).join(" · ") : "") + (id === auth.currentUser.uid ? " · You" : "") + (p.email ? " (" + p.email + ")" : "");
   member.add(option(id,label));
  }
  root.querySelector("#roster-count").textContent=members.size+" approved members";
  rosterList.replaceChildren();
  const entries=manual.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>a.name.localeCompare(b.name));
  const active=entries.filter(p=>!p.archived),archived=entries.filter(p=>p.archived);
  function button(label,action){const b=document.createElement("button");b.type="button";b.className="button outline";b.textContent=label;b.onclick=()=>run(action);return b;}
  async function offlineAction(p,action,extra={}){const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/offline-member",{method:"POST",headers:{Authorization:"Bearer "+await auth.currentUser.getIdToken(),"content-type":"application/json"},body:JSON.stringify({id:p.id,action,...extra})});const result=await response.json();if(!response.ok)throw Error(result.error||"Offline member action failed.");return result;}
  const describe=c=>c.regular+" regular worship, "+c.substitutes+" upcoming coverage assignments, "+c.nursery+" upcoming nursery / CC assignments.";
  function renderOffline(p,container){
   const row=document.createElement("details"),head=document.createElement("summary"),detail=document.createElement("p"),actions=document.createElement("div");
   row.className="directory-admin-row";head.textContent=p.name;detail.className="section-note";detail.textContent=p.linkedUid?"Linked to "+(members.get(p.linkedUid)?.displayName||"registered account"):p.archived?"Archived":"No app account";actions.className="directory-admin-actions";row.append(head,detail,actions);
   if(!p.archived){
    const input=document.createElement("input");input.className="field";input.value=p.name;input.maxLength=80;input.setAttribute("aria-label","Offline member name");row.append(input);
    row.append(button("Save name",async()=>{const name=input.value.trim();if(name===p.name)return;if(!name||name.length>80)throw Error("Enter a valid name.");await offlineAction(p,"rename",{name});await refresh();feedback.textContent="Name and current serving assignments updated."; }));
    actions.append(button("View assignments",async()=>{const result=await offlineAction(p,"inspect");detail.textContent=describe(result.counts);}));
    actions.append(button("Archive",async()=>{if(!confirm("Archive "+p.name+"? Current assignments must be reassigned first."))return;await offlineAction(p,"archive");await refresh();feedback.textContent="Offline member archived."; }));
    const link=document.createElement("details"),summary=document.createElement("summary"),select=document.createElement("select"),note=document.createElement("p");summary.textContent="Link registered account";select.className="field";select.setAttribute("aria-label","Registered account to link");select.append(option("","Choose registered member"));for(const [id,m] of members)select.append(option(id,(m.displayName||id)+(m.email?" · "+m.email:"")));note.className="section-note";note.textContent="Only link the same person. Current and future assignments transfer; past records remain unchanged.";link.append(summary,note,select,button("Link account",async()=>{const target=select.value;if(!members.has(target))throw Error("Choose a registered member.");if(!confirm("Link "+p.name+" to "+members.get(target).displayName+"? This transfers current and future assignments and archives the offline entry. This cannot be automatically undone."))return;const result=await offlineAction(p,"link",{target});await refresh();feedback.textContent="Account linked. "+describe(result.counts);}));row.append(link);
   }else if(!p.linkedUid)actions.append(button("Restore",async()=>{await offlineAction(p,"restore");await refresh();feedback.textContent="Offline member restored.";}));
   container.append(row);
  }
  for(const p of active)renderOffline(p,rosterList);
  if(!active.length){const empty=document.createElement("p");empty.className="muted";empty.textContent="No active offline members.";rosterList.append(empty);}
  if(archived.length){const archive=document.createElement("details"),heading=document.createElement("summary");heading.textContent="Archived / linked members ("+archived.length+")";archive.append(heading);for(const p of archived)renderOffline(p,archive);rosterList.append(archive);}
  root.querySelector("#all-roster-count").textContent=active.length+(active.length===1?" offline member":" offline members");
  root.querySelector("#offline-roster-count").textContent=String(active.length);
  if(members.has(selectedId))member.value=selectedId;else expanded="";member.onchange();drawDirectory();
 }
 async function run(action){
  controls.disabled=true;
  feedback.textContent="";
  try{await action();}catch(e){feedback.textContent=e.message||"Could not complete this action.";}
  finally{controls.disabled=false;}
 }
 root.querySelector("#change-admin-role").onclick=()=>run(async()=>{const id=member.value,p=members.get(id);if(!p||id===auth.currentUser.uid)throw Error("Choose another approved member.");const next=p.role==="admin"?"member":"admin";if(!confirm(next==="admin"?"Give "+(p.displayName||"this member")+" full administrator access, including private leadership information and member management?":"Remove full administrator access from "+(p.displayName||"this member")+"? Any separately assigned page permissions remain."))return;await setDoc(doc(db,"users",id),{role:next},{merge:true});await refresh();feedback.textContent=next==="admin"?"Full administrator access granted. Ask the member to reopen Providence.":"Full administrator access removed.";});
 root.querySelector("#save-page-permissions").onclick=()=>run(async()=>{const id=member.value,p=members.get(id);if(!p||p.role==="admin")throw Error("Choose a non-administrator member.");const permissions=Array.from(permissionBox.querySelectorAll("input:checked"),b=>b.value);if(permissions.includes("business")&&!p.pagePermissions?.includes("business")&&!confirm("Grant Business Meetings access? This includes private financial and benevolence drafts, and authority to publish minutes. Only grant this to an authorized meeting manager."))return;await setDoc(doc(db,"users",id),{pagePermissions:permissions},{merge:true});await refresh();feedback.textContent="Page permissions saved. Member may need to reopen the app.";});
 root.querySelector("#add-roster-member").onclick=()=>run(async()=>{
  const name=rosterName.value.trim();
  if(!name||name.length>80)throw Error("Enter a name (up to 80 characters).");
  const existing=await getDocs(collection(db,"rosterMembers"));
  const normalized=name.toLowerCase();
  if(existing.docs.some(d=>!d.data().archived&&d.data().name.toLowerCase()===normalized)||[...members.values()].some(p=>(p.displayName||"").trim().toLowerCase()===normalized))throw Error("A member with that name already exists.");
  await addDoc(collection(db,"rosterMembers"),{name});
  rosterName.value="";await refresh();feedback.textContent="Scheduling member added.";
 });
 async function registeredAction(id,action,extra={}){
  const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/registered-member",{method:"POST",headers:{Authorization:"Bearer "+await auth.currentUser.getIdToken(),"content-type":"application/json"},body:JSON.stringify({id,action,...extra})});
  const result=await response.json();if(!response.ok)throw Error(result.error||"Member action failed.");return result;
 }
 root.querySelector("#remove-member").onclick=()=>run(async()=>{
  const id=member.value,p=members.get(id);if(!p)throw Error("Choose a member first.");
  if(id===auth.currentUser.uid)throw Error("You cannot remove your own administrator access.");
  feedback.textContent="Checking assignments and memberships…";
  const {counts}=await registeredAction(id,"inspect");
  const dialog=document.createElement("dialog");dialog.className="account-alert-intro";
  const heading=document.createElement("h2");heading.textContent="Remove member access?";
  const name=document.createElement("p");name.textContent=p.displayName||p.email;
  const summary=document.createElement("div");summary.style.textAlign="left";
  for(const [key,label] of Object.entries({regular:"Regular worship assignments",substitutes:"Upcoming coverage assignments",nursery:"Nursery & CC assignments",needs:"Church Needs commitments",groups:"Group memberships",approvals:"Legacy opening preferences",pending:"Pending serving offers"})){const line=document.createElement("p");line.textContent=label+": "+counts[key];summary.append(line);}
  const note=document.createElement("p");note.textContent="Future assignments will be released. Permissions, group membership and phone alerts will be revoked. Past dated records are preserved.";
  const yes=document.createElement("button"),no=document.createElement("button");yes.type=no.type="button";yes.className="button";no.className="button outline";yes.textContent="Remove member access";no.textContent="Cancel";dialog.append(heading,name,summary,note,yes,no);document.body.append(dialog);
  const accepted=await new Promise(resolve=>{const close=v=>{dialog.remove();resolve(v);};yes.onclick=()=>close(true);no.onclick=()=>close(false);dialog.addEventListener("cancel",e=>{e.preventDefault();close(false);});dialog.showModal();});
  if(!accepted){feedback.textContent="Removal canceled.";return;}
  await registeredAction(id,"remove",{counts});await refresh();feedback.textContent="Member access removed and future assignments released.";
 });
 try{await refresh();controls.disabled=false;}catch(e){feedback.textContent="Unable to load member management: "+e.message;}
}

function mountMemberAlertReport(root){
 const panel=root.querySelector("#member-alert-report");if(!panel)return;
 const summary=panel.querySelector("[data-alert-summary]"),status=panel.querySelector("[data-alert-status]"),list=panel.querySelector("[data-alert-list]"),filter=panel.querySelector("[data-alert-filter]"),search=panel.querySelector("[data-alert-search]"),refresh=panel.querySelector("[data-alert-refresh]");
 let records=null,busy=false;
 function draw(){
  if(!records)return;
  const mode=filter.value,q=search.value.trim().toLocaleLowerCase(),rows=records.filter(r=>r.name.toLocaleLowerCase().includes(q)&&(mode==="all"||(mode==="enabled"&&r.devices>0)||(mode==="unregistered"&&r.devices===0)||(mode==="unknown"&&r.devices===null)));
  list.replaceChildren();
  for(const r of rows){const row=document.createElement("div"),name=document.createElement("span"),state=document.createElement("span");row.className="member-alert-row";name.textContent=r.name;state.className="member-alert-state "+(r.devices>0?"registered":r.devices===0?"unregistered":"unknown");state.textContent=r.devices>0?"Enabled · "+r.devices+" device"+(r.devices===1?"":"s"):r.devices===0?"Not registered":"Unknown";row.append(name,state);list.append(row);}
  if(!rows.length){const empty=document.createElement("p");empty.className="section-note";empty.textContent="No matching members.";list.append(empty);}
 }
 async function load(){
  if(busy)return;busy=true;refresh.disabled=true;status.textContent="Checking registrations…";try{
   const data=await workflowCall("/admin-health");
   if(!Array.isArray(data.memberAlertRegistrations))throw Error("Member registration report requires the updated notification service.");
   if(!panel.isConnected)return;
   records=data.memberAlertRegistrations.filter(r=>typeof r.name==="string"&&(r.devices===null||(Number.isInteger(r.devices)&&r.devices>=0))).sort((a,b)=>a.name.localeCompare(b.name));
   const enabled=records.filter(r=>r.devices>0).length,off=records.filter(r=>r.devices===0).length,unknown=records.filter(r=>r.devices===null).length;
   summary.textContent=enabled+" enabled · "+off+" not registered"+(unknown?" · "+unknown+" unknown":"");
   status.textContent=data.registrationReportComplete===false?"Registration scan reached its limit. Unconfirmed members are marked Unknown.":"Checked "+new Date().toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})+".";
   draw();
  }catch(e){if(panel.isConnected){records=null;list.replaceChildren();summary.textContent="";status.textContent=e.message||"Unable to check registrations.";}}
  finally{busy=false;refresh.disabled=false;}
 }
 panel.addEventListener("toggle",()=>{if(panel.open&&!records)void load();});refresh.onclick=load;filter.onchange=draw;search.oninput=draw;
}
export function membersPage(){
 return `<a class="workflow-row" href="#admin">‹ Management Hub</a><h1>Members</h1><a class="button outline" href="#account?review=membership">Review membership requests</a><div id="members-admin"><p role="status" aria-live="polite"></p><fieldset disabled>
 <section class="card compact-directory"><h2>Member Directory</h2><div class="member-directory-counts"><small id="roster-count"></small></div><input class="field" id="member-directory-search" type="search" placeholder="Search name, email or admin title" aria-label="Search member directory"><select class="field" id="member-directory-filter" aria-label="Filter members"><option value="all">All members</option><option value="admin">Administrators</option></select><div id="member-directory-list"></div><div id="member-directory-pager"></div><select id="member-choice" hidden aria-label="Selected member"></select><div id="member-editor-parking"><div id="member-profile-editor" hidden><section class="page-permission-editor"><h3>Account access</h3><p id="member-role-status" class="section-note"></p><button type="button" class="button outline" id="change-admin-role">Make full administrator</button><p class="section-note">Full administrators can manage all pages and members. For limited access, use page permissions below.</p></section> <details class="page-permission-editor"><summary><span>Assign page permissions</span>${memberChevron}</summary><p class="section-note">Choose only the ministries this member is responsible for. Page permissions also allow limited ministry management and communications.</p><div id="page-permission-options"></div><button type="button" class="button" id="save-page-permissions">Save permissions</button></details><a class="workflow-row member-role-link" href="#serve?section=worship&manage=roles"><span>Manage regular church roles</span><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a><button type="button" class="button outline" id="remove-member">Remove member access</button></div></div></section>
 <details class="card member-collapsible" id="member-alert-report"><summary><span>Phone Alerts</span><small data-alert-summary></small>${memberChevron}</summary><div class="member-alert-report-body"><p class="section-note">Approved members with registered alert devices. Registration does not guarantee a phone displays every notification.</p><div class="member-alert-tools"><select class="field" data-alert-filter aria-label="Filter phone alert status"><option value="all">All members</option><option value="enabled">Enabled</option><option value="unregistered">Not registered</option><option value="unknown">Unknown</option></select><button type="button" class="button outline" data-alert-refresh>Refresh</button></div><input type="search" class="field" data-alert-search placeholder="Search members" aria-label="Search phone alert report"><p class="section-note" role="status" data-alert-status></p><div data-alert-list></div></div></details>
 <details class="card member-collapsible full-member-roster"><summary><span class="offline-roster-title">Offline Members</span><span id="offline-roster-count" class="offline-roster-count" aria-label="Offline member count"></span><svg class="roster-chevron" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary><div class="roster-body"><p class="muted roster-description">Add church members who do not use the app. They can be assigned to serving positions, but cannot receive app messages. Registered members are already listed in the Member Directory above.</p><details class="roster-list-disclosure"><summary><span>View offline members</span><span id="all-roster-count" class="muted"></span>${memberChevron}</summary><div id="all-roster-members"></div></details><div class="roster-add"><h3>Add an offline member</h3><label for="new-roster-name">Full name</label><div class="roster-add-controls"><input class="field" id="new-roster-name" maxlength="80" placeholder="Enter full name"><button type="button" class="button" id="add-roster-member">Add member</button></div></div></div></details>
<details class="card member-collapsible"><summary><span>Removed Members</span><span id="removed-members-count" class="muted"></span>${memberChevron}</summary><div id="removed-members-list"></div></details>
</fieldset></div>`;
}