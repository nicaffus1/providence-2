// Members-only answered prayer journal, preserving original prayer visibility.
import {db} from "./firebase.js";
import {collection,onSnapshot,query,where,doc,updateDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories=["Health & Healing","Family & Relationships","Spiritual Growth","Salvation","Provision & Work","Grief & Comfort","Church & Missions","Other"];
const day=d=>new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(d);
const beginning=x=>x.beginDate||(x.createdAt?.toDate?day(x.createdAt.toDate()):"");
const readable=d=>d?new Date(d+"T12:00:00Z").toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"}):"Not recorded";
let stops=[],root=null,byId=new Map(),loaded=0,hadError=false,member=null,admin=false,page=1,expanded="",editing="",message="",generation=0,prayerEditor=false;
const pageSize=12;
function shell(){
 root.innerHTML='<div class="prayer-page-heading"><h1>Prayer</h1><a class="prayer-add-request" href="#prayer?request=1"><span aria-hidden="true">+</span> Add Request</a></div><nav class="prayer-tabs" aria-label="Prayer views"><a href="#prayer" class="prayer-tab"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/></svg><span>Active Prayers</span></a><a href="#answered" class="prayer-tab selected" aria-current="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/><path d="m8.5 12 2.5 2.5 4.5-4.5"/></svg><span>Answered Prayers</span></a></nav><h2 class="prayer-journal-heading">Answered Prayers</h2><section class="card journal-filters"><label>Search prayers<input class="field" id="journalSearch" type="search" placeholder="Name, request or answer"></label><div class="journal-filter-grid"><label>Category<select class="field" id="journalCategory"><option value="">All categories</option>'+categories.map(c=>'<option>'+esc(c)+'</option>').join("")+'<option>Uncategorized</option></select></label><label>Answered year<select class="field" id="journalYear"><option value="">All years</option></select></label><label>Answered month<select class="field" id="journalMonth"><option value="">All months</option>'+Array.from({length:12},(_,i)=>'<option value="'+String(i+1).padStart(2,"0")+'">'+new Date(Date.UTC(2026,i,1)).toLocaleDateString("en-US",{month:"long",timeZone:"UTC"})+'</option>').join("")+'</select></label><label>Sort by<select class="field" id="journalSort"><option value="new">Newest answered</option><option value="old">Oldest answered</option><option value="name">Name A–Z</option></select></label></div></section><div id="journalMessage" role="status"></div><div id="journalResults"></div>';
 for(const el of root.querySelectorAll(".journal-filters input,.journal-filters select"))el.addEventListener(el.tagName==="INPUT"?"input":"change",()=>{page=1;expanded="";editing="";render();});
}
function render(){
 if(!root)return;
 const results=root.querySelector("#journalResults");if(!results)return;
 const entries=[...byId.values()].filter(x=>x.status==="answered");
 const years=[...new Set(entries.map(x=>x.answeredDate?.slice(0,4)).filter(Boolean))].sort().reverse();
 const yearEl=root.querySelector("#journalYear"),chosen=yearEl.value;yearEl.innerHTML='<option value="">All years</option>'+years.map(y=>'<option>'+esc(y)+'</option>').join("")+'<option value="unknown">Not recorded</option>';yearEl.value=chosen;if(yearEl.selectedIndex<0)yearEl.value="";
 const search=root.querySelector("#journalSearch").value.trim().toLowerCase(),category=root.querySelector("#journalCategory").value,year=yearEl.value,month=root.querySelector("#journalMonth").value,sort=root.querySelector("#journalSort").value;
 const filtered=entries.filter(x=>(!search||[x.subjectName,x.text,x.answerText,x.category].some(v=>String(v||"").toLowerCase().includes(search)))&&(!category||(x.category||"Uncategorized")===category)&&(!year||(year==="unknown"?!x.answeredDate:x.answeredDate?.startsWith(year)))&&(!month||x.answeredDate?.slice(5,7)===month));
 filtered.sort((a,b)=>sort==="name"?String(a.subjectName||"").localeCompare(b.subjectName||""):(sort==="old"?1:-1)*String(a.answeredDate||beginning(a)).localeCompare(String(b.answeredDate||beginning(b))));
 const totalPages=Math.max(1,Math.ceil(filtered.length/pageSize));page=Math.min(page,totalPages);
 root.querySelector("#journalMessage").textContent=message;
 if(hadError){results.innerHTML='<p class="error">Could not load answered prayers. Check membership access and Firebase permissions.</p>';return;}
 if(!loaded){results.innerHTML='<p class="muted">Loading answered prayers…</p>';return;}
 results.innerHTML='<section class="card journal-list"><p class="muted">'+filtered.length+' matching · '+entries.length+' total</p>'+(filtered.length?filtered.slice((page-1)*pageSize,page*pageSize).map(card).join(""):'<p>No matching answered prayers.</p>')+'</section>'+(totalPages>1?'<div class="meeting-nav"><button type="button" data-page="-1" '+(page===1?'disabled':'')+'>‹</button><span>Page '+page+' of '+totalPages+'</span><button type="button" data-page="1" '+(page===totalPages?'disabled':'')+'>›</button></div>':"");
 for(const b of results.querySelectorAll("[data-page]"))b.onclick=()=>{page+=Number(b.dataset.page);expanded="";editing="";render();};
 for(const b of results.querySelectorAll("[data-expand]"))b.onclick=()=>{expanded=expanded===b.dataset.expand?"":b.dataset.expand;editing="";render();};
 for(const b of results.querySelectorAll("[data-edit]"))b.onclick=()=>{editing=b.dataset.edit;render();};
 const form=results.querySelector("form");if(form)form.onsubmit=save;
}
function card(x){
 const id=esc(x.id),name=esc(x.subjectName||"Prayer Request"),canEdit=admin||x.authorId===member.uid||(prayerEditor&&x.visibility==="members");
 return '<article class="journal-entry"><button type="button" class="journal-row" data-expand="'+id+'" aria-expanded="'+(expanded===x.id)+'"><span><strong>'+name+'</strong><small>'+esc(x.category||"Uncategorized")+' · '+(x.answeredDate?"Answered "+readable(x.answeredDate):"Answer date not recorded")+'</small></span><span aria-hidden="true">'+(expanded===x.id?"⌃":"⌄")+'</span></button>'+(expanded!==x.id?"":'<div class="journal-detail"><p class="muted">Beginning: '+readable(beginning(x))+'<br>Answered: '+readable(x.answeredDate)+(x.visibility==="leadership"?' · Private request':"")+'</p><h3>Original request</h3><p>'+esc(x.text)+'</p><h3>How it was answered</h3><p>'+esc(x.answerText||"Not recorded yet.")+'</p>'+(canEdit?(editing===x.id?editor(x):'<button type="button" class="button outline" data-edit="'+id+'">Edit dates &amp; testimony</button>'):"")+'</div>')+'</article>';
}
function editor(x){return '<form class="stack journal-editor" data-id="'+esc(x.id)+'"><label>Category<select class="field" name="category">'+categories.map(c=>'<option '+(c===(x.category||"Other")?"selected":"")+'>'+esc(c)+'</option>').join("")+'</select></label><label>Beginning date<input class="field" type="date" name="beginDate" required max="'+day(new Date())+'" value="'+esc(beginning(x))+'"></label><label>Answered date<input class="field" type="date" name="answeredDate" required max="'+day(new Date())+'" value="'+esc(x.answeredDate||"")+'"></label><label>How was it answered?<textarea class="field" name="answerText" rows="4" maxlength="2000" required>'+esc(x.answerText||"")+'</textarea></label><p class="section-note">The original privacy setting remains unchanged.</p><button class="button" type="submit">Save testimony</button><p role="status" class="section-note"></p></form>';}
async function save(e){
 e.preventDefault();const f=e.currentTarget,x=byId.get(f.dataset.id);if(!x||!(admin||x.authorId===member.uid||(prayerEditor&&x.visibility==="members")))return;
 const values=Object.fromEntries(new FormData(f));values.answerText=values.answerText.trim();const status=f.querySelector("[role=status]");
 if(!values.answerText||values.answeredDate<values.beginDate||values.answeredDate>day(new Date())){status.textContent="Enter valid dates and a testimony.";return;}
 const marker=generation;f.querySelector("button").disabled=true;
 try{await updateDoc(doc(db,"prayers",x.id),{...values,updatedAt:serverTimestamp()});if(marker!==generation)return;editing="";message="Testimony saved.";render();}catch(err){if(marker===generation){status.textContent="Unable to save: "+(err.code||"network error");f.querySelector("button").disabled=false;}}
}
export function mountAnsweredPrayers(target,user,profile){
 unmountAnsweredPrayers();root=target;if(!root)return;
 if(!user||profile?.status!=="approved"){root.innerHTML='<h1>Answered Prayers</h1><p class="card">Sign in with an approved church account to view the prayer journal.</p>';return;}
 member=user;admin=profile.role==="admin";prayerEditor=!!profile.pagePermissions?.includes("prayer");shell();render();
 const marker=generation,col=collection(db,"prayers");
 const queries=admin?[query(col,where("status","==","answered"))]:[query(col,where("status","==","answered"),where("visibility","==","members")),query(col,where("status","==","answered"),where("authorId","==",user.uid))];
 const sets=queries.map(()=>new Map());
 queries.forEach((q,i)=>stops.push(onSnapshot(q,snap=>{if(marker!==generation)return;sets[i]=new Map(snap.docs.map(d=>[d.id,{id:d.id,...d.data()}]));byId=new Map(sets.flatMap(s=>[...s]));loaded++;if(!editing)render();},()=>{if(marker!==generation)return;hadError=true;render();})));
}
export function unmountAnsweredPrayers(){generation++;stops.forEach(s=>s());stops=[];root=null;byId=new Map();loaded=0;hadError=false;member=null;admin=false;prayerEditor=false;page=1;expanded="";editing="";message="";}
