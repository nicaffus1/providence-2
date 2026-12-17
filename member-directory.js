// Opt-in directory: private account pictures are never shared automatically.
import {db} from "./firebase.js";
import {collection,doc,onSnapshot,query,where,setDoc,getDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function validAvatar(value){return typeof value==="string"&&value.length<=100000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);}
async function encodeAvatar(file){
 if(!file||!file.type.startsWith("image/")||file.size>20*1024*1024)throw Error("Choose an image smaller than 20 MB.");
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  if(!image.naturalWidth||!image.naturalHeight)throw Error("This image could not be opened.");
  const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Image processing is unavailable.");
  canvas.width=canvas.height=256;
  const side=Math.min(image.naturalWidth,image.naturalHeight);
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,256,256);
  ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,256,256);
  for(const quality of [.86,.72,.55,.4,.25]){
   const encoded=canvas.toDataURL("image/jpeg",quality);if(validAvatar(encoded))return encoded;
  }
  throw Error("This image could not be compressed. Choose a different picture.");
 }finally{URL.revokeObjectURL(url);}
}

const icon=(path)=>'<svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
const searchIcon=icon('<circle cx="11" cy="11" r="7"/><path d="m16 16 5 5"/>');
const messageIcon=icon('<path d="M21 11.5a8.5 8.5 0 0 1-8.5 8.5H9l-6 2 1.8-5.2A8.5 8.5 0 1 1 21 11.5Z"/><path d="M8 10h9M8 14h6"/>');
const phoneIcon=icon('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 18 18 0 0 1-7.9-2.8 18 18 0 0 1-5.5-5.5 18 18 0 0 1-2.8-8A2 2 0 0 1 5.6 3h3a2 2 0 0 1 2 1.7l.7 3a2 2 0 0 1-.6 2l-1.3 1.3a14 14 0 0 0 5.6 5.6l1.3-1.3a2 2 0 0 1 2-.6l3 .7a2 2 0 0 1 1.7 2Z"/>');
const initials=name=>String(name||"Member").trim().split(/\s+/).filter(Boolean).slice(0,2).map(s=>Array.from(s)[0]).join("").toUpperCase()||"M";
const avatar=(name,photo)=>'<span class="md-avatar" aria-hidden="true"><span>'+esc(initials(name))+'</span>'+(validAvatar(photo)?'<img alt="" loading="lazy" src="'+esc(photo)+'">':"")+'</span>';
let root=null,stops=[],rows=[],mine=null,loaded=false,sessionUser=null,sessionProfile=null,photoDraft="",editorReady=false,busy=false;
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
function renderPreview(){const node=root?.querySelector("[data-md-preview]"),form=root?.querySelector("#directoryForm");if(!node||!form)return;node.innerHTML=avatar(form.elements.namedItem("displayName").value,photoDraft);fallback(node);form.querySelector("[data-md-remove]").hidden=!photoDraft;}
function drawEditor(){
 if(!root||editorReady)return;editorReady=true;photoDraft=validAvatar(mine?.photo)?mine.photo:"";
 const el=root.querySelector("[data-md-editor]");if(!el)return;
 el.innerHTML='<details class="directory-editor"><summary><span>My directory listing</span><span class="md-listing-state">'+(mine?.visible?"Visible":"Not listed")+'</span><span aria-hidden="true">›</span></summary><form id="directoryForm" class="stack"><div class="md-photo-editor"><div data-md-preview></div><div class="md-photo-buttons"><label class="button outline md-photo-choose">Choose photo<input type="file" accept="image/*" data-md-file aria-label="Choose directory photo"></label><button type="button" class="button outline" data-md-use>Use profile picture</button><button type="button" class="button outline" data-md-remove hidden>Remove photo</button></div></div><p class="section-note">Only approved members can see your directory picture when you opt in. Your private profile picture stays private unless you choose to share a copy here.</p><label>Display name<input class="field" name="displayName" minlength="2" maxlength="80" required value="'+esc(mine?.displayName||sessionProfile?.displayName||"")+'"></label><label>Phone (optional)<input class="field" name="phone" type="tel" maxlength="30" value="'+esc(mine?.phone||"")+'"></label><label class="resource-publish"><input type="checkbox" name="showPhone" '+(mine?.showPhone?"checked":"")+'> Show my phone to other approved members</label><label class="resource-publish"><input type="checkbox" name="visible" '+(mine?.visible?"checked":"")+'> Include me in the member directory</label><button class="button" type="submit">Save my preferences</button><p role="status" class="section-note"></p></form></details>';
 const form=el.querySelector("form"),status=form.querySelector('[role="status"]');const active=()=>form.isConnected&&root?.contains(form);
 const changePhoto=async fn=>{if(busy)return;busy=true;status.textContent="Preparing picture…";try{const value=await fn();if(active()){photoDraft=value;renderPreview();status.textContent="Picture ready. Save preferences to share it.";}}catch(e){if(active())status.textContent=e.message||"Unable to prepare picture.";}finally{if(active())busy=false;}};
 form.querySelector("[data-md-file]").onchange=e=>{const file=e.target.files?.[0];e.target.value="";if(file)void changePhoto(()=>encodeAvatar(file));};
 form.querySelector("[data-md-use]").onclick=()=>void changePhoto(async()=>{const snap=await getDoc(doc(db,"users",sessionUser.uid,"privateProfile","avatar"));const value=snap.data()?.image;if(!validAvatar(value))throw Error("No saved profile picture. Choose a photo instead.");return value;});
 form.querySelector("[data-md-remove]").onclick=()=>{if(busy)return;photoDraft="";renderPreview();status.textContent="Save preferences to remove the directory picture.";};
 form.elements.namedItem("displayName").addEventListener("input",renderPreview);form.addEventListener("submit",save);renderPreview();
}
async function save(e){
 e.preventDefault();if(busy||!sessionUser||sessionProfile?.status!=="approved")return;const f=e.currentTarget,status=f.querySelector('[role="status"]'),button=f.querySelector('[type="submit"]');
 const data={displayName:String(f.elements.namedItem("displayName").value||"").trim(),phone:String(f.elements.namedItem("phone").value||"").trim(),contactEmail:"",visible:f.elements.namedItem("visible").checked,showPhone:f.elements.namedItem("showPhone").checked,showEmail:false};
 if(data.displayName.length<2||data.displayName.length>80){status.textContent="Enter a name between 2 and 80 characters.";return;}if(data.showPhone&&!data.phone){status.textContent="Add a phone number before choosing to share it.";return;}
 if(!data.showPhone||!data.visible){data.phone="";data.showPhone=false;}if(data.visible&&validAvatar(photoDraft))data.photo=photoDraft;
 busy=true;button.disabled=true;status.textContent="Saving…";
 try{await setDoc(doc(db,"memberDirectory",sessionUser.uid),{...data,updatedAt:serverTimestamp()});if(!f.isConnected)return;photoDraft=data.photo||"";if(!data.visible)f.elements.namedItem("showPhone").checked=false;f.elements.namedItem("phone").value=data.phone;renderPreview();root.querySelector(".md-listing-state").textContent=data.visible?"Visible":"Not listed";status.textContent="Preferences saved.";}
 catch(err){if(f.isConnected)status.textContent=err?.code==="permission-denied"&&data.photo?"Photo sharing requires updated Firebase rules. Remove the photo to save your listing without it.":"Unable to save your preferences. Check access and try again.";}
 finally{if(f.isConnected){busy=false;button.disabled=false;}}
}
export function mountDirectory(target,user,profile){
 unmountDirectory();root=target;sessionUser=user;sessionProfile=profile;if(!root)return;
 root.innerHTML='<header class="resource-intro directory-intro"><h1>Member Directory</h1><p class="muted">Find and connect with your church family.</p></header>';
 if(!user||profile?.status!=="approved"){root.insertAdjacentHTML("beforeend",'<article class="card">Sign in with an approved church account to view or join the directory.</article>');return;}
 root.insertAdjacentHTML("beforeend",'<div class="md-editor card" data-md-editor><p class="section-note">Loading your listing…</p></div><label class="md-search">'+searchIcon+'<input type="search" data-md-search aria-label="Search members" placeholder="Search members" maxlength="80"></label><div class="md-count" data-md-count role="status"></div><div data-md-list></div>');
 root.querySelector("[data-md-search]").addEventListener("input",renderList);renderList();
 const me=doc(db,"memberDirectory",user.uid);
 stops.push(onSnapshot(me,s=>{mine=s.exists()?s.data():null;drawEditor();},()=>{const el=root?.querySelector("[data-md-editor]");if(el)el.textContent="Unable to read your directory preferences.";}));
 stops.push(onSnapshot(query(collection(db,"memberDirectory"),where("visible","==",true)),s=>{rows=s.docs.map(d=>({...d.data(),id:d.id}));loaded=true;renderList();},()=>{const el=root?.querySelector("[data-md-list]");if(el)el.textContent="Directory unavailable. Check access and try again.";}));
}
export function unmountDirectory(){stops.forEach(s=>s());stops=[];root=null;rows=[];mine=null;loaded=false;sessionUser=null;sessionProfile=null;photoDraft="";editorReady=false;busy=false;}
