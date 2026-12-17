import {db} from "./firebase.js";
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {doc,getDoc,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const entries=[
  {
    "name": "Hayden Wilkes",
    "role": "Pastor",
    "aliases": [
      "Hayden Wilkes"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_0dc0632b50d249f98b22da8e9ff6d5b5/2024-09-03T21%3A37%3A13.839Z/IMG_7467.jpeg"
  },
  {
    "name": "Nic & Shelby Wheeler",
    "role": "Deacon (Nic) / Youth Directors",
    "aliases": [
      "Nic Wheeler",
      "Shelby Wheeler",
      "Nicholas Wheeler"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_dc710fbd291c4e0dab360d26edc760df/2024-09-03T21%3A39%3A14.258Z/402876348_10168205156565177_766546442046493806_n.jpg"
  },
  {
    "name": "Richard Livingston",
    "role": "Deacon / Sunday School Teacher",
    "aliases": [
      "Richard Livingston"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_6c97ef2ec73547aaa4b6fed6ca6fdc0e/2024-09-03T21%3A46%3A00.384Z/144299912_244062993871873_2735889735105921861_n.jpg"
  },
  {
    "name": "James Livingston",
    "role": "Deacon / Adult Class Teacher",
    "aliases": [
      "James Livingston"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_daf269a8a3244cfda8817b4491c462de/2024-09-03T21%3A53%3A54.721Z/449208230_8189525521078812_1255553215415174997_n.jpg"
  },
  {
    "name": "Bubba & Debbie Bell",
    "role": "Deacon / Song Leader / Sunday School Teacher / Clerk",
    "aliases": [
      "Bubba Bell",
      "Debbie Bell"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_e52a0c72e62743268db20031375b71bb/2024-09-03T21%3A50%3A17.635Z/415135284_10161610630709155_6034998871058604251_n.jpg"
  },
  {
    "name": "Chance David",
    "role": "Deacon",
    "aliases": [
      "Chance David"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_8acf77589e0f4437b830fd86c1ac0a35/2024-09-03T21%3A55%3A40.281Z/340659624_1186520695349628_6407699945333799332_n.jpg"
  },
  {
    "name": "Benny Holt",
    "role": "Deacon",
    "aliases": [
      "Benny Holt"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_814cca82dd45437d8e829943ced18c4b/2024-09-03T22%3A05%3A42.969Z/240213771_4367771699950404_1980070510543786095_n.jpg"
  },
  {
    "name": "Ken & Tammy Muckelroy",
    "role": "Church Treasurers",
    "aliases": [
      "Ken Muckelroy",
      "Tammy Muckelroy"
    ],
    "photo": "https://cdn1.nucleus-cdn.church/church_5a184203f06d401db7f406b5eeedba00/file_92ccafbd0ab54101a374285ffb2a3000/2024-09-03T22%3A01%3A58.167Z/271383829_5044595532220301_7988582373289731247_n.jpg"
  }
];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const chevron='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';
export function mountStaff(root,user,profile){
 if(!root)return;
 const approved=!!user&&profile?.status==="approved",admin=approved&&profile.role==="admin";
 root.innerHTML='<a class="my-back" href="#more">‹ More</a><h1>Staff &amp; Leaders</h1><p class="section-note">We’re here to serve you.</p><section class="card staff-list">'+entries.map((p,i)=>'<details class="staff-entry" data-staff="'+i+'"><summary><span class="staff-avatar"><span>'+esc(p.name.split(/\s+/).filter(x=>x!=="&").slice(0,2).map(x=>x[0]).join(""))+'</span><img src="'+esc(p.photo)+'" alt="" loading="lazy" referrerpolicy="no-referrer"></span><span class="staff-copy"><strong>'+esc(p.name)+'</strong><small>'+esc(p.role)+'</small></span>'+chevron+'</summary><div class="staff-actions"><div data-staff-contact><p class="section-note">'+(approved?"Loading contact options…":"Sign in to send a private message.")+'</p></div>'+(!approved?'<a class="button outline" href="#account">Sign in</a>':"")+'<a class="staff-church-contact" href="mailto:church@providence.center?subject='+encodeURIComponent("Contact "+p.name)+'">Contact through the church office</a>'+(admin?'<details class="staff-admin"><summary>Manage contact links</summary><div data-staff-editor></div></details>':"")+'</div></details>').join("")+'</section>';
 for(const img of root.querySelectorAll(".staff-avatar img")){img.addEventListener("error",()=>img.hidden=true);if(img.complete&&!img.naturalWidth)img.hidden=true;}
 if(!approved)return;
 const config=doc(db,"churchSettings","staffContacts");
 let people=[],mapping={};
 async function load(){
  try{
   const res=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/connect-roster",{method:"POST",headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},body:"{}"});
   if(!res.ok)throw Error("Member list unavailable.");
   people=(await res.json()).members||[];
   const snap=await getDoc(config);mapping=snap.exists()?snap.data().links||{}:{};
   if(!root.isConnected)return;
   render();
  }catch{if(root.isConnected)root.querySelectorAll("[data-staff-contact]").forEach(el=>el.textContent="Private contact links are not available. Use the church office option.");}
 }
 function render(){
  entries.forEach((p,i)=>{
   const row=root.querySelector('[data-staff="'+i+'"]'),box=row.querySelector("[data-staff-contact]"),editor=row.querySelector("[data-staff-editor]");
   const linked=Array.isArray(mapping[i])?mapping[i]:[];
   const contacts=linked.map(id=>people.find(x=>x.id===id)).filter(x=>x&&x.id!==user.uid);
   box.innerHTML=contacts.length?contacts.map(x=>'<a class="button outline" href="#connect?peer='+encodeURIComponent(x.id)+'">Message '+esc(x.name)+'</a>').join(""):'<p class="section-note">No private app contact linked yet.</p>';
   if(!editor)return;
   editor.innerHTML='<p class="section-note">Choose the correct approved member account'+(p.name.includes("&")?" for each person":"")+'.</p>'+p.aliases.filter(x=>x!=="Nicholas Wheeler").map((name,j)=>'<label>'+esc(name)+'<select class="field" data-staff-link><option value="">Not linked</option>'+people.slice().sort((a,b)=>a.name.localeCompare(b.name)).map(x=>'<option value="'+esc(x.id)+'" '+(linked[j]===x.id?"selected":"")+'>'+esc(x.name)+'</option>').join("")+'</select></label>').join("")+'<button type="button" class="button outline">Save contact links</button><p role="status"></p>';
   editor.querySelector("button").onclick=async e=>{
    const b=e.currentTarget,status=editor.querySelector("[role=status]");b.disabled=true;
    try{const links=Array.from(editor.querySelectorAll("select"),x=>x.value);await setDoc(config,{links:{[i]:links},updatedAt:serverTimestamp()},{merge:true});mapping[i]=links;render();row.querySelector("[data-staff-editor] [role=status]").textContent="Saved.";}
    catch{status.textContent="Unable to save. Check Firebase rules.";b.disabled=false;}
   };
  });
 }
 load();
}
