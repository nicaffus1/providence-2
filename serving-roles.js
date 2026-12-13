import {db} from "./firebase.js";
import {collection,getDocs,query,where} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {central,plus,next,activeRoles} from "./automation-config.js";
import {weekday,validDate} from "./church-workflows.js";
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
 const first=(w=service)=>next(today,w);
 let day=validDate(requested)&&weekday(requested)===service&&requested>=first()?requested:first(),disposed=false,busy=false,generation=0,rows=[],message="",failed=false,loaded=false;
 const weekOffset=()=>Math.round((Date.parse(day+"T12:00:00Z")-Date.parse(first()+"T12:00:00Z"))/86400000);
 const serviceDate=w=>plus(first(w),weekOffset());
 const available=r=>!r.cover&&(!r.owner||r.absent||r.request==="pending")&&r.owner!==user.uid;
 const adminLink=admin?'<a class="workflow-row" href="#serve?section=worship&manage=roles">Manage church roles ›</a>':"";
 const invitationRows=()=>rows.filter(r=>r.date===day&&!r.cover&&(!r.owner||r.absent));
 const invitationText=()=> "Volunteers are needed for "+dayLabel(day)+" at Providence: "+invitationRows().map(r=>label(r)+" ("+time(r)+")").join(", ")+". See openings: "+location.origin+location.pathname+"#serve?section=worship&date="+day;
 const invitationPanel=()=>{const count=invitationRows().length;return '<section class="nursery-admin nursery-invitation" aria-label="Volunteer invitations"><div class="nursery-admin-heading"><h3>Invite Volunteers</h3></div><p class="section-note">'+(count?count+' open '+(count===1?'position needs':'positions need')+' a volunteer for '+esc(dayLabel(day))+'.':'All positions are filled for this service.')+'</p>'+(count?'<p class="section-note">One notification for all open positions, sent to members who selected at least one matching role (including all roles).</p><button type="button" class="button nursery-invite-primary" data-coverage-action="invite-all">Send Push Notification</button><div class="nursery-invite-secondary"><button type="button" class="button outline" data-coverage-action="invite-text">Send Text</button><button type="button" class="button outline" data-coverage-action="invite-copy">Copy Invitation</button></div>':'')+'</section>';};
 const refresh=async()=>{const token=++generation;loaded=false;failed=false;draw();try{
  // Fetch both dates in the selected service pair for the tab counts.
  const dates=[serviceDate(0),serviceDate(3)];if(mode==="mine")for(let d=today;d<=plus(today,34);d=plus(d,1))if([0,3].includes(weekday(d))&&!dates.includes(d))dates.push(d);
  dates.sort();
  const [t,r,weeks,offers]=await Promise.all([map("sundayTemplate"),map("sundayRoles"),Promise.all(dates.map(async d=>[d,await map("sundayWeeks",d,"roles")])),getDocs(query(collection(db,"sundayRequests"),where("uid","==",user.uid)))]);
  if(disposed||token!==generation)return;
  const requests=new Map(offers.docs.map(d=>{const v=d.data();return [v.date+"_"+v.role,v.status];}));
  rows=weeks.flatMap(([date,w])=>activeRoles(t,date,weekday(date)).map(p=>{const regular=r.get(p.id)||{},week=w.get(p.id)||{};return {...p,date,owner:regular.uid||"",cover:week.substituteUid||"",absent:week.unavailable===true,request:requests.get(date+"_"+p.id)||""};}));
  loaded=true;
 }catch(e){if(disposed||token!==generation)return;failed=true;message="Could not load serving opportunities. "+(e.message||"Check your connection.");}draw();};
 function draw(){
  if(disposed)return;
  const status=message?'<p role="status" class="section-note">'+esc(message)+'</p>':"";
  const controls='<div class="coverage-service-tabs" role="group" aria-label="Service day">'+[[0,"Sunday"],[3,"Wednesday"]].map(([w,name])=>{const count=loaded?rows.filter(r=>r.date===serviceDate(w)&&available(r)).length:null;return '<button type="button" data-coverage-service="'+w+'" aria-pressed="'+(service===w)+'" '+(busy?"disabled":"")+'><span>'+name+'</span>'+(mode==="open"?'<small class="coverage-tab-count">'+(count===null?failed?"Unavailable":"Checking…":count+" open")+'</small>':"")+'</button>';}).join("")+'</div><div class="coverage-date-nav"><button type="button" data-coverage-week="-7" aria-label="Previous service" '+(busy||day<=first()?"disabled":"")+'>‹</button><strong aria-live="polite">'+esc(dayLabel(day))+'</strong><button type="button" data-coverage-week="7" aria-label="Next service" '+(busy?"disabled":"")+'>›</button></div>';
  const heading=title=>'<div class="coverage-heading serve-common-heading"><h2>'+title+'</h2><button class="coverage-refresh" type="button" data-coverage-refresh aria-label="Refresh serving information" title="Refresh" '+(busy?"disabled":"")+'><svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg><span>Refresh</span></button></div>';
  const waiting=text=>'<p class="section-note">'+esc(failed?"Unable to load. Refresh to try again.":text)+'</p>';
  const visible=rows.filter(r=>r.date===day&&available(r));
  const own=rows.filter(r=>r.date===day&&r.owner===user.uid);
  const cover=rows.filter(r=>r.cover===user.uid&&r.owner!==user.uid&&(mode==="mine"||r.date===day));
  const personal=(!loaded?waiting("Checking your roles…"):own.length?own.map(r=>'<article class="coverage-personal-row"><div class="coverage-personal-copy"><strong>'+esc(label(r))+'</strong><small>'+esc(time(r)+" · "+(r.absent?r.cover?"Covered by another member":"Coverage needed":"You are scheduled"))+'</small></div>'+(r.absent?r.cover?'<small class="section-note">Contact the administrator to change confirmed coverage.</small>':button("return",r,"I can serve after all"):button("absent",r,"Unable to serve"))+'</article>').join(""):'<p class="section-note">No regular roles assigned for this service.</p>');
  const covering=(!loaded?waiting("Checking coverage…"):cover.length?cover.map(r=>'<article class="coverage-personal-row"><div class="coverage-personal-copy"><strong>'+esc(label(r))+'</strong><small>'+esc((mode==="mine"?dayLabel(r.date)+" · ":"")+time(r))+'</small></div><small class="coverage-confirmed">Confirmed</small></article>').join(""):'<p class="section-note">'+(mode==="mine"?"No upcoming coverage assignments.":"No coverage assignments for this service.")+'</p>');
  if(mode==="open"){
   root.innerHTML='<section class="card coverage-main">'+heading("Worship Services")+adminLink+status+controls+'<div class="coverage-subsection"><h3>Available Positions</h3>'+(!loaded?waiting("Checking openings…"):visible.length?visible.map(r=>'<article class="approval-item serve-opportunity-row"><div class="serve-opportunity-copy"><strong>'+esc(label(r))+'</strong><small>'+esc(time(r))+'</small>'+(r.request==="pending"?'<small>Offer awaiting approval</small>':"")+'</div><div class="serve-opportunity-actions">'+(r.request==="pending"?button("withdraw",r,"Withdraw offer"):button("offer",r,"Offer to serve"))+'</div></article>').join(""):'<p class="section-note">No positions available to you for this service.</p>')+(loaded&&visible.length?'<p class="section-note">Offers require administrator approval.</p>':"")+'</div><div class="coverage-subsection"><h3>My Roles</h3>'+personal+'</div><div class="coverage-subsection"><h3>Positions I’m Covering</h3>'+covering+'</div>'+(admin&&loaded?invitationPanel():"")+'</section>';
  }else{
   root.innerHTML='<section class="card my-dashboard-section">'+heading("My Roles")+status+controls+personal+'</section><section class="card my-dashboard-section"><h2>Positions I’m Covering</h2>'+covering+'<a class="workflow-row" href="#serve?section=worship">Find serving opportunities ›</a></section>';
  }
  if(busy)root.querySelectorAll("button,input").forEach(b=>b.disabled=true);
 }
 const click=async e=>{const b=e.target.closest("button");if(!b||busy)return;if(b.hasAttribute("data-coverage-refresh")){message="";void refresh();return;}if(b.hasAttribute("data-coverage-service")){const w=Number(b.dataset.coverageService);if(![0,3].includes(w)||w===service)return;const target=serviceDate(w);service=w;day=target;message="";void refresh();return;}if(b.hasAttribute("data-coverage-week")){const target=plus(day,Number(b.dataset.coverageWeek));if(target<first())return;day=target;message="";void refresh();return;}const action=b.dataset.coverageAction;if(!action)return;
 if(action.startsWith("invite-")){if(!admin||!loaded||!invitationRows().length)return;if(action==="invite-text"){location.href="sms:"+(/iPhone|iPad|iPod/.test(navigator.userAgent)?"&":"?")+"body="+encodeURIComponent(invitationText());return;}busy=true;message="";draw();try{if(action==="invite-copy"){await navigator.clipboard.writeText(invitationText());message="Invitation copied.";}else if(action==="invite-all"){const input={kind:"worship",date:day,allOpen:true},preview=await workflowCall("/invite-interested",{...input,preview:true});if(!preview.recipients)message="No members have selected these roles.";else if(confirm("Invite "+preview.recipients+" interested members to "+preview.openCount+" open positions?")){const result=await workflowCall("/invite-interested",input);message="Invitation queued for "+result.recipients+" interested members.";}}}catch(e){message=e.message||"Unable to complete invitation.";}finally{busy=false;draw();}return;}
 if(action==="absent"&&!confirm("Report that you cannot serve on "+dayLabel(b.dataset.date)+"? This will open the position for other members."))return;
 if(action==="withdraw"&&!confirm("Withdraw your offer?"))return;
 busy=true;message="Saving…";draw();try{const result=await workflowCall("/coverage-action",{action,date:b.dataset.date,role:b.dataset.role});message=action==="offer"?"Offer submitted. Wait for administrator approval.":action==="absent"?"Absence saved. The position is now open.":action==="return"?"Availability restored.": "Offer withdrawn.";if(result.queued)message+=" In-app notification saved; phone delivery queued.";else if(["offer","absent"].includes(action)&&!result.already)message+=" No eligible notification recipients were found.";await refresh();}catch(err){message=err.message||"Could not save."; }finally{busy=false;draw();}};
 const visibility=()=>{if(!document.hidden&&!busy)void refresh();};
 root.addEventListener("click",click);document.addEventListener("visibilitychange",visibility);void refresh();return ()=>{disposed=true;generation++;root.removeEventListener("click",click);document.removeEventListener("visibilitychange",visibility);};
}
