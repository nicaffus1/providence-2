import {db} from "./firebase.js";
import {loadRoster} from "./church-schedule.js";
import {collection,doc,query,where,onSnapshot,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const escapeHTML=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
// Structured editor serializes to the existing order-of-service text field.
const worshipFields=[
 ["opening","Opening Scripture","Scripture reference"],
 ["announcements","Announcements & Prayer Request",null],
 ["offering","Offering",null],
 ["call","Call to Worship","Scripture reference"],
 ["songs","Congregational Singing","Hymn number and title"],
 ["special","Special","Song or person (optional)"],
 ["sermon","Sermon","Title or Scripture (optional)"],
 ["invitation","Hymn of Invitation","Hymn number and title"],
 ["closing","Closing Scripture","Scripture reference"]
];
function parseOrder(order){
 const values={songs:[]};let current="",recognized=new Set(),unknown=[];
 for(const raw of String(order||"").split("\n")){
  const line=raw.trim();if(!line)continue;
  const normalized=line.toLowerCase().replace(/&/g," ").replace(/\s+/g," ");
  const field=worshipFields.find(([key,label])=>{
   const prefix=label.toLowerCase().replace(/&/g," ").replace(/\s+/g," ");
   return normalized===prefix||normalized.startsWith(prefix+" —")||normalized.startsWith(prefix+":")||normalized.startsWith(prefix+" (");
  });
  if(field){const [key,label]=field;current=key;recognized.add(key);
   const prefix=key==="announcements"?/^announcements\s*(?:&\s*)?prayer request/i:new RegExp("^"+label,"i");
   const tail=line.replace(prefix,"").trim().replace(/^[:—]\s*/,"").replace(/^\((.*)\)$/,"$1").trim();
   if(tail&&!(key==="songs"&&tail.toLowerCase()==="book")){if(key==="songs")values.songs.push(tail);else values[key]=tail;}continue;
  }
  if(current==="songs")values.songs.push(line);else if(current==="invitation"&&!values.invitation)values.invitation=line;else unknown.push(line);
 }
 return {values,legacy:!!order&&(recognized.size!==worshipFields.length||unknown.length>0)};
}
function worshipDisplay(order){
 if(!order)return "";
 const {values,legacy}=parseOrder(order);
 if(legacy)return item("Order of Service",order,"bulletin-order");
 return '<section class="bulletin-part bulletin-order"><h3 class="bulletin-section-title">Order of Service</h3><div class="worship-display">'+worshipFields.map(([key,label])=>{
  const value=key==="songs"?values.songs:values[key];
  return '<div class="worship-display-row"><h4 class="worship-item-title">'+escapeHTML(label)+'</h4>'+(key==="songs"?(value.length?'<ul>'+value.map(song=>'<li>'+escapeHTML(song)+'</li>').join("")+'</ul>':""):(value?'<span>'+escapeHTML(value)+'</span>':""))+'</div>';
 }).join("")+'</div></section>';
}
const input=(key,placeholder,value="")=>'<input class="field" name="worship_'+key+'" maxlength="160" placeholder="'+escapeHTML(placeholder)+'" value="'+escapeHTML(value)+'">';

// KJV chapter/verse counts (66 books, 1,189 chapters, 31,102 verses).
// Source: https://github.com/tuxr/bible-data/blob/main/Sources/BibleFormat/Resources/versification/eng.json
const scriptureBooks=[["Gen",[31,25,24,26,32,22,24,22,29,32,32,20,18,24,21,16,27,33,38,18,34,24,20,67,34,35,46,22,35,43,55,32,20,31,29,43,36,30,23,23,57,38,34,34,28,34,31,22,33,26]],["Exo",[22,25,22,31,23,30,25,32,35,29,10,51,22,31,27,36,16,27,25,26,36,31,33,18,40,37,21,43,46,38,18,35,23,35,35,38,29,31,43,38]],["Lev",[17,16,17,35,19,30,38,36,24,20,47,8,59,57,33,34,16,30,37,27,24,33,44,23,55,46,34]],["Num",[54,34,51,49,31,27,89,26,23,36,35,16,33,45,41,50,13,32,22,29,35,41,30,25,18,65,23,31,40,16,54,42,56,29,34,13]],["Deut",[46,37,29,49,33,25,26,20,29,22,32,32,18,29,23,22,20,22,21,20,23,30,25,22,19,19,26,68,29,20,30,52,29,12]],["Josh",[18,24,17,24,15,27,26,35,27,43,23,24,33,15,63,10,18,28,51,9,45,34,16,33]],["Judg",[36,23,31,24,31,40,25,35,57,18,40,15,25,20,20,31,13,31,30,48,25]],["Ruth",[22,23,18,22]],["1 Sam",[28,36,21,22,12,21,17,22,27,27,15,25,23,52,35,23,58,30,24,42,15,23,29,22,44,25,12,25,11,31,13]],["2 Sam",[27,32,39,12,25,23,29,18,13,19,27,31,39,33,37,23,29,33,43,26,22,51,39,25]],["1 Kgs",[53,46,28,34,18,38,51,66,28,29,43,33,34,31,34,34,24,46,21,43,29,53]],["2 Kgs",[18,25,27,44,27,33,20,29,37,36,21,21,25,29,38,20,41,37,37,21,26,20,37,20,30]],["1 Chr",[54,55,24,43,26,81,40,40,44,14,47,40,14,17,29,43,27,17,19,8,30,19,32,31,31,32,34,21,30]],["2 Chr",[17,18,17,22,14,42,22,18,31,19,23,16,22,15,19,14,19,34,11,37,20,12,21,27,28,23,9,27,36,27,21,33,25,33,27,23]],["Ezra",[11,70,13,24,17,22,28,36,15,44]],["Neh",[11,20,32,23,19,19,73,18,38,39,36,47,31]],["Esth",[22,23,15,17,14,14,10,17,32,3]],["Job",[22,13,26,21,27,30,21,22,35,22,20,25,28,22,35,22,16,21,29,29,34,30,17,25,6,14,23,28,25,31,40,22,33,37,16,33,24,41,30,24,34,17]],["Ps",[6,12,8,8,12,10,17,9,20,18,7,8,6,7,5,11,15,50,14,9,13,31,6,10,22,12,14,9,11,12,24,11,22,22,28,12,40,22,13,17,13,11,5,26,17,11,9,14,20,23,19,9,6,7,23,13,11,11,17,12,8,12,11,10,13,20,7,35,36,5,24,20,28,23,10,12,20,72,13,19,16,8,18,12,13,17,7,18,52,17,16,15,5,23,11,13,12,9,9,5,8,28,22,35,45,48,43,13,31,7,10,10,9,8,18,19,2,29,176,7,8,9,4,8,5,6,5,6,8,8,3,18,3,3,21,26,9,8,24,13,10,7,12,15,21,10,20,14,9,6]],["Prov",[33,22,35,27,23,35,27,36,18,32,31,28,25,35,33,33,28,24,29,30,31,29,35,34,28,28,27,28,27,33,31]],["Eccl",[18,26,22,16,20,12,29,17,18,20,10,14]],["Song",[17,17,11,16,16,13,13,14]],["Isa",[31,22,26,6,30,13,25,22,21,34,16,6,22,32,9,14,14,7,25,6,17,25,18,23,12,21,13,29,24,33,9,20,24,17,10,22,38,22,8,31,29,25,28,28,25,13,15,22,26,11,23,15,12,17,13,12,21,14,21,22,11,12,19,12,25,24]],["Jer",[19,37,25,31,31,30,34,22,26,25,23,17,27,22,21,21,27,23,15,18,14,30,40,10,38,24,22,17,32,24,40,44,26,22,19,32,21,28,18,16,18,22,13,30,5,28,7,47,39,46,64,34]],["Lam",[22,22,66,22,22]],["Ezek",[28,10,27,17,17,14,27,18,11,22,25,28,23,23,8,63,24,32,14,49,32,31,49,27,17,21,36,26,21,26,18,32,33,31,15,38,28,23,29,49,26,20,27,31,25,24,23,35]],["Dan",[21,49,30,37,31,28,28,27,27,21,45,13]],["Hos",[11,23,5,19,15,11,16,14,17,15,12,14,16,9]],["Joel",[20,32,21]],["Amos",[15,16,15,13,27,14,17,14,15]],["Obad",[21]],["Jonah",[17,10,10,11]],["Mic",[16,13,12,13,15,16,20]],["Nah",[15,13,19]],["Hab",[17,20,19]],["Zeph",[18,15,20]],["Hag",[15,23]],["Zech",[21,13,10,14,11,15,14,23,17,12,17,14,9,21]],["Mal",[14,17,18,6]],["Matt",[25,23,17,25,48,34,29,34,38,42,30,50,58,36,39,28,27,35,30,34,46,46,39,51,46,75,66,20]],["Mark",[45,28,35,41,43,56,37,38,50,52,33,44,37,72,47,20]],["Luke",[80,52,38,44,39,49,50,56,62,42,54,59,35,35,32,31,37,43,48,47,38,71,56,53]],["John",[51,25,36,54,47,71,53,59,41,42,57,50,38,31,27,33,26,40,42,31,25]],["Acts",[26,47,26,37,42,15,60,40,43,48,30,25,52,28,41,40,34,28,41,38,40,30,35,27,27,32,44,31]],["Rom",[32,29,31,25,21,23,25,39,33,21,36,21,14,23,33,27]],["1 Cor",[31,16,23,21,13,20,40,13,27,33,34,31,13,40,58,24]],["2 Cor",[24,17,18,18,21,18,16,24,15,18,33,21,14]],["Gal",[24,21,29,31,26,18]],["Eph",[23,22,21,32,33,24]],["Phil",[30,30,21,23]],["Col",[29,23,25,18]],["1 Thess",[10,20,13,18,28]],["2 Thess",[12,17,18]],["1 Tim",[20,15,16,16,25,21]],["2 Tim",[18,26,17,22]],["Titus",[16,15,15]],["Philem",[25]],["Heb",[14,18,19,16,14,20,28,13,28,39,40,29,25]],["Jas",[27,26,18,17,20]],["1 Pet",[25,25,22,19,14]],["2 Pet",[21,22,18]],["1 John",[10,29,24,21,21]],["2 John",[13]],["3 John",[14]],["Jude",[25]],["Rev",[20,29,22,11,14,17,17,13,21,11,19,17,18,20,8,21,18,24,21,15,27,21]]];
const scriptureKeys=new Set(["opening","call","closing"]);
function scriptureField(key,label,value){
 return '<div class="bulletin-slot"><label for="scripture-'+key+'">'+label+'</label><input id="scripture-'+key+'" type="hidden" name="worship_'+key+'" value="'+escapeHTML(value)+'"><button type="button" class="button outline" data-scripture-key="'+key+'" style="width:100%;text-align:left;min-height:44px">'+escapeHTML(value||"Select Scripture")+'</button></div>';
}
function scripturePicker(form,key){
 const input=form.elements.namedItem("worship_"+key),trigger=form.querySelector('[data-scripture-key="'+key+'"]');
 if(!input||!trigger)return;
 const dialog=document.createElement("dialog");dialog.style.cssText="width:min(92vw,420px);max-height:80dvh;overflow:auto;padding:16px;border:1px solid #8799ad66;border-radius:16px;background:Canvas;color:CanvasText";
 const title=worshipFields.find(f=>f[0]===key)?.[1]||"Scripture";
 let book=-1,chapter=0,start=0,end=0,step="book";
 const existing=input.value.match(/^(.+?)\s+(\d+):(\d+)(?:[-–](\d+))?$/);
 if(existing){const i=scriptureBooks.findIndex(b=>b[0].toLowerCase()===existing[1].toLowerCase());if(i>=0&&scriptureBooks[i][1][Number(existing[2])-1]>=Number(existing[3])){book=i;chapter=Number(existing[2]);start=Number(existing[3]);end=Math.min(scriptureBooks[i][1][chapter-1],Math.max(start,Number(existing[4]||start)));}}
 const numbers=n=>Array.from({length:n},(_,i)=>i+1);
 const grid=(items,kind)=>'<div style="display:grid;grid-template-columns:repeat('+ (kind==="book"?4:6) +',minmax(0,1fr));gap:6px;margin:12px 0">'+items.map((v,i)=>'<button type="button" class="button outline" style="margin:0;padding:7px 2px;min-width:0;min-height:40px;font-size:13px" data-pick="'+(kind==="book"?i:v)+'">'+escapeHTML(v)+'</button>').join("")+'</div>';
 function drawPicker(){
  const ref=book<0?"":scriptureBooks[book][0]+(chapter?" "+chapter:"")+(start?":"+start:"")+(end>start?"–"+end:"");
  dialog.innerHTML='<div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h2 style="margin:0;font-size:19px">'+escapeHTML(title)+'</h2><button type="button" class="button outline" data-close-picker aria-label="Close">×</button></div><p class="section-note">'+escapeHTML(ref||"Choose a Bible book")+'</p>'+
  (step==="book"?'<strong>Old Testament</strong>'+grid(scriptureBooks.slice(0,39).map(b=>b[0]),"book")+'<strong>New Testament</strong>'+grid(scriptureBooks.slice(39).map(b=>b[0]),"book").replace(/data-pick="(\d+)"/g,(_,n)=>'data-pick="'+(Number(n)+39)+'"'):
   '<button type="button" class="button outline" data-picker-back>‹ Back</button><h3 style="font-size:16px">'+(step==="chapter"?"Choose chapter":step==="start"?"Choose starting verse":"Choose ending verse (optional)")+'</h3>'+grid(step==="chapter"?numbers(scriptureBooks[book][1].length):step==="start"?numbers(scriptureBooks[book][1][chapter-1]):numbers(scriptureBooks[book][1][chapter-1]).filter(n=>n>=start),step))+
  (start&&step==="end"?'<button type="button" class="button" data-picker-save style="width:100%">Use '+escapeHTML(ref)+'</button>':"")+
  '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px"><button type="button" class="button outline" data-picker-manual>Enter manually</button><button type="button" class="button outline" data-picker-clear>Clear</button></div>';
 }
 function apply(value){input.value=value;trigger.textContent=value||"Select Scripture";dirty=true;dialog.close();}
 dialog.addEventListener("click",e=>{const b=e.target.closest("button");if(!b)return;
  if(b.hasAttribute("data-close-picker")){dialog.close();return;}
  if(b.hasAttribute("data-picker-clear")){apply("");return;}
  if(b.hasAttribute("data-picker-manual")){const value=window.prompt("Scripture reference",input.value);if(value!==null)apply(value.trim().slice(0,160));return;}
  if(b.hasAttribute("data-picker-save")){apply(scriptureBooks[book][0]+" "+chapter+":"+start+(end>start?"–"+end:""));return;}
  if(b.hasAttribute("data-picker-back")){if(step==="chapter"){step="book";book=-1;chapter=start=end=0;}else if(step==="start"){step="chapter";chapter=start=end=0;}else{step="start";start=end=0;}drawPicker();return;}
  if(!b.hasAttribute("data-pick"))return;const n=Number(b.dataset.pick);
  if(step==="book"){book=n;chapter=start=end=0;step="chapter";}else if(step==="chapter"){chapter=n;start=end=0;step="start";}else if(step==="start"){start=end=n;step="end";}else{end=n;apply(scriptureBooks[book][0]+" "+chapter+":"+start+(end>start?"–"+end:""));return;}drawPicker();dialog.scrollTop=0;
 });
 dialog.addEventListener("close",()=>{dialog.remove();trigger.focus();},{once:true});
 form.append(dialog);drawPicker();dialog.showModal();
}

function songRow(value=""){return '<div class="bulletin-song-row">'+input("song","Hymn number and title",value)+'<button type="button" class="button outline" data-remove-song aria-label="Remove hymn">−</button></div>';}
function structuredEditor(order){
 const {values,legacy}=parseOrder(order);
 return '<fieldset class="bulletin-fields"><legend>Order of worship</legend><p class="section-note">Edit the individual fields below. The service headings stay in place.</p>'+
 worshipFields.map(([key,label,placeholder])=>key==="songs"?'<div class="bulletin-slot"><strong>'+label+' (Book)</strong><div id="bulletinSongs">'+(values.songs.length?values.songs:["","",""]).map(songRow).join("")+'</div><button type="button" class="button outline" id="addBulletinSong">+ Add hymn</button></div>':scriptureKeys.has(key)?scriptureField(key,label,values[key]||""):placeholder?'<label class="bulletin-slot">'+label+input(key,placeholder,values[key]||"")+'</label>':'<div class="bulletin-fixed">'+label+'</div>').join("")+
 '<button type="button" class="button outline" id="clearBulletinFields">Clear worship fields</button>'+
 (legacy?'<details class="bulletin-legacy"><summary>Previous custom order (optional)</summary><label>Previous order<textarea class="field" name="legacyOrder" rows="8" maxlength="2500">'+escapeHTML(order)+'</textarea></label><label><input type="checkbox" name="useLegacy"> Keep original custom order instead of replacing it</label></details>':'')+'</fieldset>';
}
function orderFromForm(form){
 if(form.elements.namedItem("useLegacy")?.checked)return form.elements.namedItem("legacyOrder").value.trim();
 return worshipFields.flatMap(([key,label,placeholder])=>{
  if(key==="songs")return [label+" (Book)",...Array.from(form.querySelectorAll('[name="worship_song"]'),el=>el.value.trim()).filter(Boolean)];
  const value=placeholder?form.elements.namedItem("worship_"+key)?.value.trim():"";
  return [label+(value?" — "+value:"")];
 }).join("\n");
}
function readRecord(form){
 const record={};for(const f of fields)record[f]=f==="order"?orderFromForm(form):String(form.elements.namedItem(f).value||"").trim();
 record.published=true;return record;
}
const fields=["date","theme","scripture","order","announcements","notes"];
let stop=null,root=null,admin=false,member=false,latest=null,saving=false,dirty=false,session=0;
const upcoming=()=>{const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());const d=new Date(p+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(7-d.getUTCDay())%7);return d.toISOString().slice(0,10);};
const item=(label,value,extra="")=>value?'<section class="bulletin-part '+extra+'"><h3 class="bulletin-section-title">'+label+'</h3><div class="bulletin-lines">'+escapeHTML(value).replace(/\n/g,"<br>")+'</div></section>':"";
function draw(){
 if(!root)return;
 const data=latest;
 root.innerHTML='<div class="bulletin-head"><span class="eyebrow">Worship together</span><h1>Sunday Bulletin</h1><p class="muted">The weekly order of worship, Scripture, and church announcements.</p></div>'+
 (!data||(!data.published&&!admin)?'<article class="card"><p>The bulletin has not been published yet. Check back before the next service.</p></article>':
 '<article class="card bulletin-paper" id="printBulletin"><p class="bulletin-print-title">Providence Missionary Baptist Church</p><p class="eyebrow">'+escapeHTML(data.date||"Sunday Worship")+'</p>'+
 '<h2 class="bulletin-theme">'+escapeHTML(data.theme||"Worship Service")+'</h2>'+
 item("Scripture Reading",data.scripture)+worshipDisplay(data.order)+
 item("Announcements",data.announcements)+item("Sermon Notes",data.notes)+'</article>')+
 (admin?'<button type="button" class="button outline bulletin-print" id="printBulletinButton">Print bulletin</button><details class="card bulletin-editor" open><summary>Edit current bulletin</summary><form id="bulletinForm" class="stack">'+
 '<label>Service date<input class="field" type="date" name="date" value="'+escapeHTML(data?.date||upcoming())+'" required></label>'+
 '<label>Service theme / title<input class="field" name="theme" maxlength="120" value="'+escapeHTML(data?.theme||"")+'" placeholder="Sunday Worship"></label>'+
 '<label>Scripture reading<textarea class="field" name="scripture" rows="2" maxlength="1000"></textarea></label>'+
 (member?'<section class="workflow-roster-import"><button type="button" class="button outline" id="importWorshipRoster">Load worship roster for selected Sunday</button><div id="bulletinRosterPreview" aria-live="polite"></div><p class="section-note">Review names before inserting. Existing Scripture and hymn fields are never replaced automatically.</p></section>':"")+
 structuredEditor(data?.order||"")+
 '<label>Announcements<textarea class="field" name="announcements" rows="5" maxlength="2500"></textarea></label>'+
 '<label>Sermon notes<textarea class="field" name="notes" rows="5" maxlength="2500"></textarea></label>'+
 '<p class="section-note">Saving replaces the current bulletin immediately for everyone. Change the service date for next Sunday.</p>'+
 '<button class="button" type="submit">Save &amp; Publish Bulletin</button><p class="section-note" id="bulletinStatus" role="status"></p></form></details>':"");
 const form=root.querySelector("#bulletinForm");if(!form)return;
 for(const f of ["scripture","announcements","notes"])form.elements.namedItem(f).value=data?.[f]||"";
 form.addEventListener("input",()=>{dirty=true;});
 form.addEventListener("change",()=>{dirty=true;});
 for(const button of form.querySelectorAll("[data-scripture-key]"))button.onclick=()=>scripturePicker(form,button.dataset.scriptureKey);
 const songs=form.querySelector("#bulletinSongs");
 form.querySelector("#addBulletinSong").onclick=()=>{if(songs.children.length>=10)return;dirty=true;songs.insertAdjacentHTML("beforeend",songRow());songs.lastElementChild.querySelector("input").focus();};
 songs.addEventListener("click",e=>{const b=e.target.closest("[data-remove-song]");if(b){dirty=true;b.closest(".bulletin-song-row").remove();}});
 form.querySelector("#clearBulletinFields").onclick=()=>{if(!confirm("Clear the worship fields for a new service? Announcements and notes will remain."))return;dirty=true;for(const el of form.querySelectorAll('[name^="worship_"]'))el.value="";for(const b of form.querySelectorAll("[data-scripture-key]"))b.textContent="Select Scripture";songs.innerHTML=songRow()+songRow()+songRow();const legacy=form.elements.namedItem("useLegacy");if(legacy)legacy.checked=false;form.elements.namedItem("date").value=upcoming();};
 root.querySelector("#printBulletinButton").onclick=()=>{const record=readRecord(form);const paper=document.createElement("article");paper.className="bulletin-print-only";paper.innerHTML="<h1>Providence Missionary Baptist Church</h1><p>"+escapeHTML(record.date)+"</p><h2>"+escapeHTML(record.theme||"Sunday Worship")+"</h2>"+item("Scripture Reading",record.scripture)+worshipDisplay(record.order)+item("Announcements",record.announcements)+item("Sermon Notes",record.notes);document.querySelectorAll(".bulletin-print-only").forEach(el=>el.remove());document.body.append(paper);window.addEventListener("afterprint",()=>paper.remove(),{once:true});window.print();};
 const importer=form.querySelector("#importWorshipRoster");if(importer)importer.onclick=async()=>{const preview=form.querySelector("#bulletinRosterPreview"),date=form.elements.namedItem("date").value;importer.disabled=true;preview.textContent="Loading roster…";try{const rows=await loadRoster(date);if(!form.isConnected)return;if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}preview.replaceChildren();const heading=document.createElement("strong");heading.textContent="Worship assignments for "+date;preview.append(heading);const list=document.createElement("ul");for(const r of rows.filter(v=>v.group==="worship")){const li=document.createElement("li");li.textContent=r.label+": "+(r.assignment?.name||"Unfilled");list.append(li);}preview.append(list);const b=document.createElement("button");b.type="button";b.className="button outline";b.textContent="Fill empty Special Music field";b.onclick=()=>{if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}const field=form.elements.namedItem("worship_special"),name=rows.find(r=>r.id==="special")?.assignment?.name;if(!name){b.textContent="No Special Music assignment";return;}if(field.value.trim()){b.textContent="Existing entry kept";return;}field.value=name.slice(0,160);dirty=true;b.textContent="Special Music inserted";};preview.append(b);const append=document.createElement("button");append.type="button";append.className="button outline";append.textContent="Add worship assignments to announcements";append.onclick=()=>{if(form.elements.namedItem("date").value!==date){preview.textContent="Date changed. Load the roster again.";return;}const f=form.elements.namedItem("announcements"),block="Worship assignments — "+date+"\n"+rows.filter(r=>r.group==="worship"&&r.assignment?.name).map(r=>r.label+": "+r.assignment.name).join("\n");if(f.value.includes(block)){append.textContent="Already included";return;}const value=[f.value.trim(),block].filter(Boolean).join("\n\n");if(value.length>2500){append.textContent="Announcements too long";return;}if(!confirm("Add assigned volunteer names to the publicly published bulletin when you save?"))return;f.value=value;dirty=true;append.textContent="Assignments added";};preview.append(append);}catch(e){preview.textContent=e.message||"Unable to load roster.";}finally{importer.disabled=false;}};
 form.addEventListener("submit",save);
}
async function save(e){
 e.preventDefault();if(!admin||saving)return;
 const form=e.currentTarget,submit=form.querySelector('button[type="submit"]'),status=form.querySelector("#bulletinStatus");
 const record=readRecord(form);
 if(record.order.length>2500){status.textContent="The order of worship is too long. Please shorten it.";return;}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(record.date)){status.textContent="Choose a service date.";return;}
 const marker=session;saving=true;submit.disabled=true;status.textContent="Saving…";
 try{await setDoc(doc(db,"churchBulletins","current"),{...record,updatedAt:serverTimestamp()});
 if(marker!==session)return;latest=record;dirty=false;saving=false;draw();root.querySelector("#bulletinStatus").textContent="Bulletin saved and published.";root.querySelector("#printBulletin")?.scrollIntoView({behavior:"smooth",block:"start"}); }catch(err){if(marker===session)status.textContent="Could not save: "+(err?.code||"check access and Firestore rules");}
 finally{if(marker===session){saving=false;submit.disabled=false;}}
}
export function mountBulletin(target,isAdmin,isMember=false){
 unmountBulletin();root=target;admin=!!isAdmin;member=!!isMember;
 root.innerHTML='<p class="muted">Loading bulletin…</p>';
 const source=admin?doc(db,"churchBulletins","current"):query(collection(db,"churchBulletins"),where("published","==",true));
 const marker=session;
 stop=onSnapshot(source,snap=>{
  if(marker!==session||saving||(admin&&dirty))return;
  latest=admin?(snap.exists()?snap.data():null):(snap.docs.find(d=>d.id==="current")?.data()||null);
  draw();
 },err=>{
  if(marker===session&&root&&!dirty)root.innerHTML='<p class="error">Unable to load the bulletin ('+escapeHTML(err?.code||"connection error")+').</p>';
 });
}
export function unmountBulletin(){session++;saving=false;dirty=false;if(stop){stop();stop=null;}root=null;latest=null;admin=false;member=false;}
