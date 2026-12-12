import {db} from "./firebase.js";
import {collection,getDocs,query,where} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {central,plus,activeRoles} from "./automation-config.js";
import {weekday,validDate,rosterRoute} from "./church-workflows.js";
import {workflowCall} from "./workflow-client.js?v=239";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const map=async (...path)=>new Map((await getDocs(collection(db,...path))).docs.map(d=>[d.id,d.data()]));
const dayLabel=date=>new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"});
const label=r=>r.group==="school"?r.label+" Sunday School":r.id==="wed-teacher"?"Wednesday Teacher":r.label;
const time=r=>r.group==="school"?"10:00 AM":weekday(r.date)===3?"6:30 PM":"11:00 AM";
const button=(action,r,text)=>'<button type="button" class="button outline" data-coverage-action="'+action+'" data-date="'+esc(r.date)+'" data-role="'+esc(r.id)+'">'+text+'</button>';
export function mountServingRoles(root,user,profile,mode="open"){
 if(!root||!user||profile?.status!=="approved")return ()=>{};
 const admin=profile.role==="admin"||profile.pagePermissions?.includes("worship"),params=new URLSearchParams(location.hash.split("?")[1]||""),today=central().date;
 let from=validDate(params.get("date"))&&params.get("date")>today?params.get("date"):today,disposed=false,busy=false,generation=0,rows=[],roles=[],message="",failed=false,loaded=false;const expanded=new Set();
 const adminLink=admin?'<a class="workflow-row" href="#serve?section=worship&manage=roles">Manage church roles ›</a>':"";
 const refresh=async()=>{const token=++generation;loaded=false;failed=false;draw();try{
  const dates=[];for(let d=from;d<=plus(from,34);d=plus(d,1))if([0,3].includes(weekday(d)))dates.push(d);
  const [t,r,weeks,offers]=await Promise.all([map("sundayTemplate"),map("sundayRoles"),Promise.all(dates.map(async d=>[d,await map("sundayWeeks",d,"roles")])),getDocs(query(collection(db,"sundayRequests"),where("uid","==",user.uid)))]);
  if(disposed||token!==generation)return;
  const requests=new Map(offers.docs.map(d=>{const v=d.data();return [v.date+"_"+v.role,v.status];}));
  roles=[...new Map([0,3].flatMap(w=>activeRoles(t,today,w)).map(p=>[p.id,p])).values()].filter(p=>r.get(p.id)?.uid===user.uid);
  rows=weeks.flatMap(([date,w])=>activeRoles(t,date,weekday(date)).map(p=>{const regular=r.get(p.id)||{},week=w.get(p.id)||{};return {...p,date,owner:regular.uid||"",cover:week.substituteUid||"",absent:week.unavailable===true,request:requests.get(date+"_"+p.id)||""};}));
  loaded=true;
 }catch(e){if(disposed||token!==generation)return;failed=true;message="Could not load serving opportunities. "+(e.message||"Check your connection.");}draw();};
 function draw(){
  if(disposed)return;
  for(const d of root.querySelectorAll("details[data-my-role]")){if(d.open)expanded.add(d.dataset.myRole);else expanded.delete(d.dataset.myRole);}
  const status=message?'<p role="status" class="section-note">'+esc(message)+'</p>':"";
  const controls='<div class="button-row"><button type="button" class="button outline" data-coverage-refresh '+(busy?"disabled":"")+'>Refresh</button><label>Starting date <input type="date" class="field" data-coverage-from min="'+today+'" value="'+esc(from)+'"></label></div>';
  if(mode==="open"){
   const open=rows.filter(r=>!r.cover&&(r.absent||r.request==="pending"));
   const visible=open.filter(r=>r.owner!==user.uid);
   root.innerHTML='<section class="card"><h2>Worship Services</h2><p class="section-note">Offer to cover an open position. An administrator must approve your offer before you serve.</p>'+adminLink+'<a class="workflow-row" href="#account">My roles &amp; coverage ›</a>'+status+controls+(!loaded?(failed?"":'<p class="section-note">Checking openings…</p>'):visible.length?visible.map((r,i)=>((i===0||visible[i-1].date!==r.date)?'<h3 class="roster-group">'+esc(dayLabel(r.date))+'</h3>':"")+'<article class="approval-item"><strong>'+esc(label(r))+'</strong><small>'+esc(time(r))+'</small>'+(r.request==="pending"?'<small>Offer awaiting approval</small>'+button("withdraw",r,"Withdraw offer"):button("offer",r,"Offer to serve"))+'</article>').join(""):open.length?'<p class="section-note">No other openings. Your own absences are listed in My Providence.</p>':'<p class="section-note">No coverage is needed for the selected dates.</p>')+'</section>';
  }else{
   const own=rows.filter(r=>r.owner===user.uid),cover=rows.filter(r=>r.cover===user.uid&&r.owner!==user.uid);
   root.innerHTML='<section class="card my-dashboard-section"><h2>My Roles</h2><p class="section-note">Your regular roles continue unless an administrator changes them. Report only the dates you cannot serve.</p>'+status+controls+(!loaded?(failed?"":'<p class="section-note">Loading your roles…</p>'):roles.length?roles.map(p=>'<details class="approval-group" data-my-role="'+esc(p.id)+'" '+(expanded.has(p.id)?"open":"")+'> <summary><strong>'+esc(label(p))+'</strong><span>'+ (["teachers","meals"].includes(p.group)?"Wednesdays":"Sundays")+'</span></summary>'+own.filter(r=>r.id===p.id).map(r=>'<div class="approval-item"><strong>'+esc(dayLabel(r.date))+'</strong><small>'+esc(r.absent?r.cover?"Covered by another member":"Coverage needed":"You are scheduled")+'</small>'+(r.absent?r.cover?'<small>Contact the administrator to change confirmed coverage.</small>':button("return",r,"I can serve after all"):button("absent",r,"Unable to serve"))+'</div>').join("")+'</details>').join(""):'<p class="section-note">No regular roles assigned.</p>')+'</section><section class="card my-dashboard-section"><h2>Positions I’m Covering</h2>'+(!loaded?(failed?'<p class="section-note">Could not check coverage.</p>':'<p class="section-note">Checking coverage…</p>'):cover.length?cover.map(r=>'<article class="approval-item"><strong>'+esc(label(r))+'</strong><small>'+esc(dayLabel(r.date)+" · "+time(r))+'</small></article>').join(""):'<p class="section-note">No upcoming coverage assignments.</p>')+'<a class="workflow-row" href="#serve?section=worship">Find serving opportunities ›</a></section>';
  }
  if(busy)root.querySelectorAll("button,input").forEach(b=>b.disabled=true);
 }
 const click=async e=>{const b=e.target.closest("button");if(!b||busy)return;if(b.hasAttribute("data-coverage-refresh")){message="";void refresh();return;}const action=b.dataset.coverageAction;if(!action)return;
 if(action==="absent"&&!confirm("Report that you cannot serve on "+dayLabel(b.dataset.date)+"? This will open the position for other members."))return;
 if(action==="withdraw"&&!confirm("Withdraw your offer?"))return;
 busy=true;message="Saving…";draw();try{const result=await workflowCall("/coverage-action",{action,date:b.dataset.date,role:b.dataset.role});message=action==="offer"?"Offer submitted. Wait for administrator approval.":action==="absent"?"Absence saved. The position is now open.":action==="return"?"Availability restored.": "Offer withdrawn.";if(result.queued)message+=" In-app notification saved; phone delivery queued.";else if(["offer","absent"].includes(action)&&!result.already)message+=" No eligible notification recipients were found.";await refresh();}catch(err){message=err.message||"Could not save."; }finally{busy=false;draw();}};
 const change=e=>{if(e.target.hasAttribute("data-coverage-from")&&validDate(e.target.value)&&e.target.value>=today){from=e.target.value;message="";void refresh();}};
 const visibility=()=>{if(!document.hidden&&!busy)void refresh();};
 root.addEventListener("click",click);root.addEventListener("change",change);document.addEventListener("visibilitychange",visibility);void refresh();return ()=>{disposed=true;generation++;root.removeEventListener("click",click);root.removeEventListener("change",change);document.removeEventListener("visibilitychange",visibility);};
}
