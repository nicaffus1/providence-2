// One account picture; the directory stores an opt-in, synchronized copy.
import {db} from "./firebase.js";
import {collection,doc,onSnapshot,query,where,runTransaction,deleteField,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function validAvatar(value){return typeof value==="string"&&value.length<=100000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);}
const avatarRef=uid=>doc(db,"users",uid,"privateProfile","avatar");
const directoryRef=uid=>doc(db,"memberDirectory",uid);
// Atomically keep an already-shared directory picture in step with the account picture.
export async function saveAccountPhoto(uid,image){
 if(image!==null&&!validAvatar(image))throw Error("Invalid profile picture.");
 await runTransaction(db,async tx=>{
  const listing=await tx.get(directoryRef(uid)),d=listing.data();
  if(image)tx.set(avatarRef(uid),{image,updatedAt:serverTimestamp()});else tx.delete(avatarRef(uid));
  if(d?.visible===true&&validAvatar(d.photo))tx.update(directoryRef(uid),{photo:image||deleteField(),updatedAt:serverTimestamp()});
 });
}
// Existing photo sharing remains opt-in; correct legacy copies when the owner visits.
async function reconcileSharedPhoto(uid){
 return runTransaction(db,async tx=>{
  const [listing,profile]=await Promise.all([tx.get(directoryRef(uid)),tx.get(avatarRef(uid))]);
  const d=listing.data(),image=profile.data()?.image;
  if(d?.visible===true&&validAvatar(d.photo)&&d.photo!==image)tx.update(directoryRef(uid),{photo:validAvatar(image)?image:deleteField(),updatedAt:serverTimestamp()});
 });
}
const icon=(path)=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
const searchIcon=icon('<circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/>');
const messageIcon=icon('<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H9l-6 2 1.8-5.2A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 10h9M8 14h6"/>');
const phoneIcon=icon('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 18 18 0 0 1-7.9-2.8 18 18 0 0 1-5.5-5.5 18 18 0 0 1-2.8-8A2 2 0 0 1 5.6 3h3a2 2 0 0 1 2 1.7l.7 3a2 2 0 0 1-.6 2l-1.3 1.3a14 14 0 0 0 5.6 5.6l1.3-1.3a2 2 0 0 1 2-.6l3 .7a2 2 0 0 1 1.7 2Z"/>');
const initials=name=>String(name||"Member").trim().split(/\s+/).filter(Boolean).slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase()||"M";
const avatar=(name,photo)=>'<span class="md-avatar" aria-hidden="true"><span>'+esc(initials(name))+'</span>'+(validAvatar(photo)?'<img alt="" loading="lazy" src="'+esc(photo)+'">':"")+'</span>';
let root=null,stops=[],rows=[],mine=null,loaded=false,sessionUser=null,sessionProfile=null,profilePhoto="",photoLoaded=false,editorReady=false,busy=false;
function fallback(node){node.querySelectorAll(".md-avatar img").forEach(img=>{img.addEventListener("error",()=>img.hidden=true);if(img.complete&&!img.naturalWidth)img.hidden=true;});}
function renderList(){
 if(!root)return;const list=root.querySelector("[data-md-list]"),count=root.querySelector("[data-md-count]");if(!list||!count)return;
 const needle=(root.querySelector("[data-md-search]")?.value||"").trim().toLocaleLowerCase();
 const visible=rows.filter(r=>r.visible===true&&typeof r.displayName==="string").sort((a,b)=>a.displayName.localeCompare(b.displayName));
 const matches=visible.filter(r=>r.displayName.toLocaleLowerCase().includes(needle));
 count.textContent=loaded?(needle?matches.length+" of "+visible.length:visible.length)+" "+(visible.length===1?"member":"members"):"";
 if(!loaded){list.innerHTML='<p class="section-note md-empty">Loading members…</p>';return;}
 if(!matches.length){list.innerHTML='<p class="section-note md-empty">'+(needle?"No matching members.":"No members have opted into the directory yet.")+'</p>';return;}
 let letter="";
 list.innerHTML=matches.map(r=>{const first=Array.from(r.displayName.trim())[0]?.toUpperCase()||"#";const heading=first===letter?"":'<h2 class="md-letter">'+esc(first)+'</h2>';letter=first;const self=r.id===sessionUser?.uid,phone=r.showPhone&&typeof r.phone==="string"?r.phone.replace(/[^+0-9]/g,""):"";return heading+'<article class="md-person">'+avatar(r.displayName,r.photo)+'<div class="md-copy"><strong>'+esc(r.displayName)+(self?' <small class="md-you">You</small>':"")+'</strong>'+(phone?'<span>'+esc(r.phone)+'</span>':"")+'</div><div class="md-actions">'+(!self?'<a href="#connect?peer='+encodeURIComponent(r.id)+'" aria-label="Message '+esc(r.displayName)+'" title="Message">'+messageIcon+'</a>':"")+(phone&&!self?'<a href="tel:'+esc(phone)+'" aria-label="Call '+esc(r.displayName)+'" title="Call">'+phoneIcon+'</a>':"")+'</div></article>';}).join("");
 fallback(list);
}
function renderPreview(){
 const node=root?.querySelector("[data-md-preview]"),form=root?.querySelector("#directoryForm");if(!node||!form)return;
 node.innerHTML=avatar(form.elements.namedItem("displayName").value,profilePhoto);fallback(node);
 const share=form.elements.namedItem("sharePhoto"),hint=form.querySelector("[data-md-photo-hint]");
 share.disabled=!photoLoaded||!validAvatar(profilePhoto);
 hint.textContent=!photoLoaded?"Loading your profile picture…":validAvatar(profilePhoto)?"This is your account profile picture. Changes to a shared picture appear here automatically.":"Add a profile picture under Profile above.";
 const quick=root.querySelector("[data-md-share-quick]");if(quick)quick.hidden=!(mine?.visible===true&&validAvatar(profilePhoto)&&!validAvatar(mine?.photo));
}
function drawEditor(){
 if(!root||editorReady)return;editorReady=true;
 const el=root.querySelector("[data-md-editor]");if(!el)return;
 el.innerHTML='<details class="directory-editor" open><summary><span>My directory listing</span><span class="md-listing-state">'+(mine?.visible?"Visible":"Not listed")+'</span><span aria-hidden="true">›</span></summary><form id="directoryForm" class="stack"><div class="md-photo-editor"><div data-md-preview></div><div><strong>Profile picture</strong><p class="section-note" data-md-photo-hint></p></div></div><label class="resource-publish"><input type="checkbox" name="sharePhoto" '+(!mine||validAvatar(mine?.photo)?"checked":"")+'> Show my profile picture to approved members</label><label>Display name<input class="field" name="displayName" minlength="2" maxlength="80" required value="'+esc(mine?.displayName||sessionProfile?.displayName||"")+'"></label><label>Phone (optional)<input class="field" name="phone" type="tel" maxlength="30" value="'+esc(mine?.phone||"")+'"></label><label class="resource-publish"><input type="checkbox" name="showPhone" '+(mine?.showPhone?"checked":"")+'> Show my phone to other approved members</label><label class="resource-publish"><input type="checkbox" name="visible" '+(mine?.visible?"checked":"")+'> Include me in the member directory</label><button class="button" type="submit">Save my preferences</button><p role="status" class="section-note"></p></form></details><button class="md-share-quick" type="button" data-md-share-quick hidden>Show my profile picture in the directory ›</button><p class="section-note md-share-status" role="status" data-md-share-status></p>';
 const form=el.querySelector("form");
 form.elements.namedItem("displayName").addEventListener("input",renderPreview);form.addEventListener("submit",save);
 const quick=el.querySelector("[data-md-share-quick]"),status=el.querySelector("[data-md-share-status]");
 quick.onclick=async()=>{if(busy)return;const uid=sessionUser.uid;busy=true;quick.disabled=true;status.textContent="Updating…";try{
  await runTransaction(db,async tx=>{const [listing,profile]=await Promise.all([tx.get(directoryRef(uid)),tx.get(avatarRef(uid))]);const d=listing.data(),image=profile.data()?.image;if(d?.visible!==true||!validAvatar(image))throw Error("Your listing or profile picture is unavailable.");tx.update(directoryRef(uid),{photo:image,updatedAt:serverTimestamp()});});
  if(quick.isConnected){form.elements.namedItem("sharePhoto").checked=true;quick.hidden=true;status.textContent="Your profile picture is now shared.";}
 }catch(err){if(quick.isConnected)status.textContent=err?.code==="permission-denied"?"Photo sharing requires the updated Firebase rules.":err?.message||"Unable to share your picture.";}finally{if(quick.isConnected){busy=false;quick.disabled=false;}}};
 renderPreview();
}
async function save(e){
 e.preventDefault();if(busy||!sessionUser||sessionProfile?.status!=="approved")return;const f=e.currentTarget,status=f.querySelector('[role="status"]'),button=f.querySelector('[type="submit"]'),uid=sessionUser.uid;
 const data={displayName:String(f.elements.namedItem("displayName").value||"").trim(),phone:String(f.elements.namedItem("phone").value||"").trim(),contactEmail:"",visible:f.elements.namedItem("visible").checked,showPhone:f.elements.namedItem("showPhone").checked,showEmail:false};
 const share=f.elements.namedItem("sharePhoto").checked;
 if(data.displayName.length<2||data.displayName.length>80){status.textContent="Enter a name between 2 and 80 characters.";return;}if(data.showPhone&&!data.phone){status.textContent="Add a phone number before choosing to share it.";return;}
 if(!data.showPhone||!data.visible){data.phone="";data.showPhone=false;}if(share&&data.visible&&!photoLoaded){status.textContent="Wait for your profile picture to load before saving.";return;}
 busy=true;button.disabled=true;status.textContent="Saving…";
 try{await runTransaction(db,async tx=>{const profile=await tx.get(avatarRef(uid));const image=profile.data()?.image;const next={...data,updatedAt:serverTimestamp()};if(data.visible&&share&&validAvatar(image))next.photo=image;tx.set(directoryRef(uid),next);});if(!f.isConnected)return;if(!data.visible)f.elements.namedItem("showPhone").checked=false;f.elements.namedItem("phone").value=data.phone;root.querySelector(".md-listing-state").textContent=data.visible?"Visible":"Not listed";status.textContent="Preferences saved.";}
 catch(err){if(f.isConnected)status.textContent=err?.code==="permission-denied"&&share?"Photo sharing requires updated Firebase rules.":"Unable to save your preferences. Check access and try again.";}
 finally{if(f.isConnected){busy=false;button.disabled=false;}}
}
export function mountDirectory(target,user,profile,options={}){
 unmountDirectory();root=target;sessionUser=user;sessionProfile=profile;if(!root)return;
 root.innerHTML=options.settingsOnly?"":'<header class="resource-intro directory-intro"><h1>Member Directory</h1><p class="muted">Find and connect with your church family.</p></header>';
 if(!user||profile?.status!=="approved"){root.insertAdjacentHTML("beforeend",'<article class="card">Sign in with an approved church account to view or join the directory.</article>');return;}
 if(options.settingsOnly)root.innerHTML='<div class="md-editor md-settings-editor" data-md-editor><p class="section-note">Loading your listing…</p></div>';
 else root.insertAdjacentHTML("beforeend",'<a class="md-directory-settings" href="#account?view=settings&focus=directory">Manage my directory listing <span aria-hidden="true">›</span></a><label class="md-search">'+searchIcon+'<input type="search" data-md-search aria-label="Search members" placeholder="Search members" maxlength="80"></label><div class="md-count" data-md-count role="status"></div><div data-md-list></div>');
 root.querySelector("[data-md-search]")?.addEventListener("input",renderList);renderList();
 const me=directoryRef(user.uid);let reconciled=false;
 stops.push(onSnapshot(me,s=>{mine=s.exists()?s.data():null;if(options.settingsOnly){drawEditor();renderPreview();}if(!reconciled&&mine?.visible===true&&validAvatar(mine.photo)){reconciled=true;void reconcileSharedPhoto(user.uid).catch(err=>console.warn("Directory picture sync unavailable",err?.code));}},()=>{const el=root?.querySelector("[data-md-editor]");if(el)el.textContent="Unable to read your directory preferences.";}));
 if(options.settingsOnly)stops.push(onSnapshot(avatarRef(user.uid),s=>{profilePhoto=validAvatar(s.data()?.image)?s.data().image:"";photoLoaded=true;renderPreview();},()=>{photoLoaded=true;renderPreview();}));
 if(!options.settingsOnly)stops.push(onSnapshot(query(collection(db,"memberDirectory"),where("visible","==",true)),s=>{rows=s.docs.map(d=>({...d.data(),id:d.id}));loaded=true;renderList();},()=>{const el=root?.querySelector("[data-md-list]");if(el)el.textContent="Directory unavailable. Check access and try again.";}));
}
export function unmountDirectory(){stops.forEach(s=>s());stops=[];root=null;rows=[];mine=null;loaded=false;sessionUser=null;sessionProfile=null;profilePhoto="";photoLoaded=false;editorReady=false;busy=false;}
