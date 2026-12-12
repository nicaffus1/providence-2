import {auth} from "./firebase.js";
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {devicePushEnabled,pushSupport,enablePush} from "./push-client.js?v=211";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export async function workflowCall(path,input={}){
 const user=auth.currentUser;if(!user)throw Error("Sign in first.");
 const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+path,{method:"POST",headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},body:JSON.stringify(input),signal:AbortSignal.timeout(25000)});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(result.error||"Notification service unavailable ("+response.status+").");
 return result;
}
export async function workflowNotice(type,id){
 try{const result=await workflowCall("/workflow-notice",{type,id});return result.queued?"Alert saved to the recipient’s Activity inbox; phone delivery queued.":"Saved, but no eligible recipients were found.";}
 catch(e){return "Saved, but notification could not be confirmed: "+e.message;}
}
export const managementWorkflowMarkup=()=>'<section class="card management-section" id="approval-center"><div class="workflow-heading"><h2>Approvals</h2><button class="button outline" type="button" data-workflow-refresh>Refresh</button></div><p class="section-note">All requests you are authorized to review.</p><div data-approval-items><p class="section-note">Checking requests…</p></div><p role="status" data-approval-status></p></section>';
export const healthMarkup=()=>'<section class="card management-section" id="system-health"><div class="workflow-heading"><h2>System health</h2><button class="button outline" data-health-refresh>Check</button></div><p class="section-note">Check real notification registration and delivery results, not just whether a feature is configured.</p><div data-health-results><p class="section-note">Select Check to diagnose.</p></div><div class="button-row"><button type="button" class="button outline" data-health-enable>Enable / repair this device</button><button type="button" class="button" data-health-test>Send test to me</button></div><p class="section-note">Test alerts go only to your own registered devices. Accepted means Firebase accepted the push, not that the phone displayed it.</p><p data-health-status role="status"></p></section>';
export function mountManagementWorkflows(root,user,profile){
 if(!root||!user||profile?.status!=="approved")return;
 const items=root.querySelector("[data-approval-items]"),status=root.querySelector("[data-approval-status]"),health=root.querySelector("[data-health-results]"),healthStatus=root.querySelector("[data-health-status]");
 let busy=false,healthBusy=false;
 async function approvals(){
  if(!items)return;items.innerHTML='<p class="section-note">Checking requests…</p>';
  try{const data=await workflowCall("/admin-overview");if(!root.isConnected)return;
   items.innerHTML=data.sections.map(s=>'<details class="approval-group" '+(s.items?.length||s.error?"open":"")+'><summary><strong>'+esc(s.label)+'</strong><span>'+esc(s.error?"Needs attention":s.items.length+" pending")+'</span></summary>'+(s.error?'<p class="error">'+esc(s.error)+'</p>':s.items.length?s.items.map(x=>'<article class="approval-item"><strong>'+esc(x.title)+'</strong><small>'+esc(x.detail)+'</small><div class="button-row">'+(["nursery","coverage"].includes(x.type)?["approve","decline"].map(a=>'<button type="button" class="button '+(a==="decline"?"outline":"")+'" data-approval-decision="'+a+'" data-type="'+esc(x.type)+'" data-id="'+esc(x.id)+'" data-date="'+esc(x.date||"")+'" data-role="'+esc(x.role||"")+'" data-target="'+esc(x.target||"")+'">'+(a==="approve"?"Approve":"Decline")+'</button>').join(""):'')+'<a class="workflow-row" href="#'+esc(x.route)+'">'+(x.type==="nursery"?"View schedule":"Review request")+' ›</a></div></article>').join(""):'<p class="section-note">No pending requests.</p>')+'</details>').join("")||'<p class="section-note">No approval categories assigned to you.</p>';
  }catch(e){items.textContent="Unable to load approvals: "+e.message;}
 }
 async function check(){
  if(!health||healthBusy)return;healthBusy=true;health.textContent="Checking live services…";
  try{const [d,device,support,facebook]=await Promise.all([workflowCall("/admin-health"),devicePushEnabled(user.uid).catch(()=>false),pushSupport().catch(()=>({reason:"Device support check failed."})),fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/facebook-posts",{credentials:"omit",signal:AbortSignal.timeout(12000)}).then(async r=>{const v=await r.json();return r.ok&&v.connected?String(v.posts?.length||0)+" posts returned":"Feed unavailable";}).catch(()=>"Feed check failed")]);if(!root.isConnected)return;
   health.innerHTML='<div class="health-line"><strong>Backend &amp; database</strong><span>Responding</span></div><div class="health-line"><strong>This device</strong><span>'+esc(device?"Registered":"Not registered")+'</span></div><p class="section-note">'+esc(support.reason)+'</p><div class="health-line"><strong>Members with phone alerts</strong><span>'+d.membersWithAlerts+' / '+d.approved+'</span></div><div class="health-line"><strong>Your registered devices</strong><span>'+d.ownDevices+'</span></div><div class="health-line"><strong>Facebook credentials</strong><span>'+(d.facebookConfigured?esc(facebook):"Credentials missing")+'</span></div><details><summary>Administrator registrations</summary>'+d.admins.map(a=>'<div class="health-line"><span>'+esc(a.name)+'</span><strong>'+a.devices+' device(s)</strong></div>').join("")+'</details><details><summary>Recent notification delivery</summary>'+(d.recent.length?d.recent.map(a=>'<div class="health-delivery"><strong>'+esc(a.kind)+'</strong><small>'+esc(a.time?new Date(a.time).toLocaleString():"")+'</small><span>'+esc(a.state)+' · '+a.sent+' accepted · '+a.failed+' failed</span></div>').join(""):'<p class="section-note">No recorded delivery attempts.</p>')+'</details>';
  }catch(e){health.textContent="Health check failed: "+e.message;}finally{healthBusy=false;}
 }
 root.querySelector("[data-workflow-refresh]")?.addEventListener("click",approvals);
 root.querySelector("[data-health-refresh]")?.addEventListener("click",check);
 root.querySelector("[data-health-enable]")?.addEventListener("click",async e=>{const b=e.currentTarget;b.disabled=true;try{await enablePush(user.uid);healthStatus.textContent="This device was registered. Use Send test to me to confirm.";await check();}catch(err){healthStatus.textContent=err.message;}finally{b.disabled=false;}});
 root.querySelector("[data-health-test]")?.addEventListener("click",async e=>{const b=e.currentTarget;b.disabled=true;healthStatus.textContent="Sending private test…";try{const r=await workflowCall("/test-notification");healthStatus.textContent=r.total?r.sent+" accepted, "+r.failed+" failed of "+(r.attempted??r.total)+" attempted. Confirm your phone displayed it.":"No registered devices. Enable alerts on your phone first.";await check();}catch(err){healthStatus.textContent=err.message;}finally{b.disabled=false;}});
 items?.addEventListener("click",async e=>{const b=e.target.closest("[data-approval-decision]");if(!b||busy)return;if(!confirm("Confirm "+b.dataset.approvalDecision+"?"))return;busy=true;b.disabled=true;try{const r=await workflowCall(b.dataset.type==="coverage"?"/coverage-action":"/nursery-requests",b.dataset.type==="coverage"?{action:b.dataset.approvalDecision,date:b.dataset.date,role:b.dataset.role,target:b.dataset.target}:{action:b.dataset.approvalDecision,id:b.dataset.id});status.textContent="Decision saved. "+(r.queued?"Member notification queued.":"No eligible notification recipients.");await approvals();}catch(err){status.textContent=err.message;}finally{busy=false;b.disabled=false;}});
 if(items)approvals();
}
