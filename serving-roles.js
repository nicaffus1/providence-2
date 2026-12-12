import {db} from "./firebase.js";
import {collection,getDocs,query,where} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {central,plus,next,activeRoles} from "./automation-config.js";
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
 const requested=params.get("date");
 let service=validDate(requested)&&weekday(requested)===3||params.get("service")==="Wednesday"?3:0;
 const first=()=>next(today,service);
 let day=validDate(requested)&&weekday(requested)===service&&requested>=first()?requested:first(),disposed=false,busy=false,generation=0,rows=[],roles=[],message="",failed=false,loaded=false;const expanded=new Set();
 const adminLink=admin?'<a class="workflow-row" href="#serve?section=worship&manage=roles">Manage church roles ›</a>':"";
 const refresh=async()=>{const token=++generation;loaded=false;failed=false;draw();try{
  // Serve displays exactly one service. Personal coverage still lists the next five weeks.
  const dates=[day];if(mode==="mine")for(let d=today;d<=plus(today,34);d=plus(d,1))if([0,3].includes(weekday(d))&&!dates.includes(d))dates.push(d);
  dates.sort();
  const [t,r,weeks,offers]=await Promise.all([map("sundayTemplate"),map("sundayRoles"),Promise.all(dates.map(async d=>[d,await map("sundayWeeks",d,"roles")])),getDocs(query(collection(db,"sundayRequests"),where("uid","==",user.uid)))]);
  if(disposed||token!==generation)return;
  const requests=new Map(offers.docs.map(d=>{const v=d.data();return [v.date+"_"+v.role,v.status];}));
  roles=activeRoles(t,day,service).filter(p=>r.get(p.id)?.uid===user.uid);
  rows=weeks.flatMap(([date,w])=>activeRoles(t,date,weekday(date)).map(p=>{const regular=r.get(p.id)||{},week=w.get(p.id)||{};return {...p,date,owner:regular.uid||"",cover:week.substituteUid||"",absent:week.unavailable===true,request:requests.get(date+"_"+p.id)||""};}));
  loaded=true;
 }catch(e){if(disposed||token!==generation)return;failed=true;message="Could not load serving opportunities. "+(e.message||"Check your connection.");}draw();};
 function draw(){
  if(disposed)return;
  for(const d of root.querySelectorAll("details[data-my-role]")){if(d.open)expanded.add(d.dataset.myRole);else expanded.delete(d.dataset.myRole);}
  const status=message?'<p role="status" class="section-note">'+esc(message)+'</p>':"";
  const controls='<div class="coverage-service-tabs" role="group" aria-label="Service day">'+[[0,"Sunday"],[3,"Wednesday"]].map(([w,name])=>'<button type="button" data-coverage-service="'+w+'" aria-pressed="'+(service===w)+'" '+(busy?"disabled":"")+'>'+name+'</button>').join("")+'</div><div class="coverage-date-nav"><button type="button" data-coverage-week="-7" aria-label="Previous service" '+(busy||day<=first()?"disabled":"")+'>‹</button><strong aria-live="polite">'+esc(dayLabel(day))+'</strong><button type="button" data-coverage-week="7" aria-label="Next service" '+(busy?"disabled":"")+'>›</button></div>';
  const heading=title=>'<div class="coverage-heading"><h2>'+title+'</h2><button class="coverage-refresh" type="button" data-coverage-refresh aria-label="Refresh serving information" title="Refresh" '+(busy?"disabled":"")+'><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg><span>Refresh</span></button></div>';
  if(mode==="open"){
   const open=rows.filter(r=>r.date===day&&!r.cover&&(r.absent||r.request==="pending"));
   const visible=open.filter(r=>r.owner!==user.uid);
   root.innerHTML='<section class="card">'+heading('Worship Services')+'<p class="section-note">Offer to cover an open position. An administrator must approve your offer before you serve.</p>'+adminLink+'<a class="workflow-row" href="#account">My roles &amp; coverage ›</a>'+status+controls+(!loaded?(failed?"":'<p class="section-note">Checking openings…</p>'):visible.length?visible.map((r,i)=>'<article class="approval-item"><strong>'+esc(label(r))+'</strong><small>'+esc(time(r))+'</small>'+(r.request==="pending"?'<small>Offer awaiting approval</small>'+button("withdraw",r,"Withdraw offer"):button("offer",r,"Offer to serve"))+'</article>').join(""):open.length?'<p class="section-note">No other openings. Your own absences are listed in My Providence.</p>':'<p class="section-note">No coverage is needed for this service.</p>')+'</section>';
  }else{
   const own=rows.filter(r=>r.date===day&&r.owner===user.uid),cover=rows.filter(r=>r.cover===user.uid&&r.owner!==user.uid);
   root.innerHTML='<section class="card my-dashboard-section">'+heading('My Roles')+'<p class="section-note">Your regular roles continue unless an administrator changes them. Report only the dates you cannot serve.</p>'+status+controls+(!loaded?(failed?"":'<p class="section-note">Loading your roles…</p>'):roles.length?roles.map(p=>'<details class="approval-group" data-my-role="'+esc(p.id)+'" '+(expanded.has(p.id)?"open":"")+'> <summary><strong>'+esc(label(p))+'</strong><span>'+ (["teachers","meals"].includes(p.group)?"Wednesdays":"Sundays")+'</span></summary>'+own.filter(r=>r.id===p.id).map(r=>'<div class="approval-item"><strong>'+esc(dayLabel(r.date))+'</strong><small>'+esc(r.absent?r.cover?"Covered by another member":"Coverage needed":"You are scheduled")+'</small>'+(r.absent?r.cover?'<small>Contact the administrator to change confirmed coverage.</small>':button("return",r,"I can serve after all"):button("absent",r,"Unable to serve"))+'</div>').join("")+'</details>').join(""):'<p class="section-note">No regular roles assigned for this service.</p>')+'</section><section class="card my-dashboard-section"><h2>Positions I’m Covering</h2>'+(!loaded?(failed?'<p class="section-note">Could not check coverage.</p>':'<p class="section-note">Checking coverage…</p>'):cover.length?cover.map(r=>'<article class="approval-item"><strong>'+esc(label(r))+'</strong><small>'+esc(dayLabel(r.date)+" · "+time(r))+'</small></article>').join(""):'<p class="section-note">No upcoming coverage assignments.</p>')+'<a class="workflow-row" href="#serve?section=worship">Find serving opportunities ›</a></section>';
  }
  if(busy)root.querySelectorAll("button,input").forEach(b=>b.disabled=true);
 }
 const click=async e=>{const b=e.target.closest("button");if(!b||busy)return;if(b.hasAttribute("data-coverage-refresh")){message="";void refresh();return;}if(b.hasAttribute("data-coverage-service")){const w=Number(b.dataset.coverageService);if(![0,3].includes(w)||w===service)return;service=w;day=first();message="";void refresh();return;}if(b.hasAttribute("data-coverage-week")){const target=plus(day,Number(b.dataset.coverageWeek));if(target<first())return;day=target;message="";void refresh();return;}const action=b.dataset.coverageAction;if(!action)return;
 if(action==="absent"&&!confirm("Report that you cannot serve on "+dayLabel(b.dataset.date)+"? This will open the position for other members."))return;
 if(action==="withdraw"&&!confirm("Withdraw your offer?"))return;
 busy=true;message="Saving…";draw();try{const result=await workflowCall("/coverage-action",{action,date:b.dataset.date,role:b.dataset.role});message=action==="offer"?"Offer submitted. Wait for administrator approval.":action==="absent"?"Absence saved. The position is now open.":action==="return"?"Availability restored.": "Offer withdrawn.";if(result.queued)message+=" In-app notification saved; phone delivery queued.";else if(["offer","absent"].includes(action)&&!result.already)message+=" No eligible notification recipients were found.";await refresh();}catch(err){message=err.message||"Could not save."; }finally{busy=false;draw();}};
 const visibility=()=>{if(!document.hidden&&!busy)void refresh();};
 root.addEventListener("click",click);document.addEventListener("visibilitychange",visibility);void refresh();return ()=>{disposed=true;generation++;root.removeEventListener("click",click);document.removeEventListener("visibilitychange",visibility);};
}
