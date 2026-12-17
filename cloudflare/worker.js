import {monthlySlots,plus,activeRoles} from "../automation-config.js";
import {full,permittedScopes,canAccessGroup,canChangeGroup,legacyId} from "../group-access.js";
import {scopes,allowed,scopedRecipientIds} from "../ministry-permissions.js";
import {noticeRoute,rosterRoute,nurseryRoute,validDate,weekday,roleId} from "../church-workflows.js";
import {scheduledAutomations,dispatchQueuedNotice,commitFirestore,queuedNoticeWrites} from "./automations.js";
import {saveConnectMessage} from "./connect-notices.js";
import {settings,central} from "../automation-config.js";
import {createRemoteJWKSet,jwtVerify,importPKCS8,SignJWT} from "jose";

const PROJECT="providence-2";
const ORIGIN="https://nicaffus1.github.io";
const DATABASE="https://firestore.googleapis.com/v1/projects/"+PROJECT+"/databases/(default)/documents";
const JWT_KEYS=createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
const MAX_PER_BATCH=25; // Cloudflare Free has 50 external subrequests/request
const MAX_DEVICES=500;
const BATCH_TIMEOUT=10000;
const json=(value,status=200)=>new Response(JSON.stringify(value),{
 status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}
});
function cors(response,origin){
 const headers=new Headers(response.headers);
 if(origin===ORIGIN){headers.set("Access-Control-Allow-Origin",ORIGIN);headers.set("Vary","Origin");}
 headers.set("X-Content-Type-Options","nosniff");
 return new Response(response.body,{status:response.status,headers});
}
function field(doc,key){const v=doc?.fields?.[key];return v?.stringValue??v?.booleanValue??null;}
function encode(id){return encodeURIComponent(id);}
function fail(status,message){return json({error:message},status);}
async function verifiedUser(request){
 const auth=request.headers.get("Authorization")||"";
 if(!auth.startsWith("Bearer "))throw Object.assign(new Error("Sign in to PMBC to send alerts."),{status:401});
 const {payload}=await jwtVerify(auth.slice(7),JWT_KEYS,{
  issuer:"https://securetoken.google.com/"+PROJECT,audience:PROJECT,
  algorithms:["RS256"],clockTolerance:"30s"
 });
 if(typeof payload.sub!=="string"||!payload.sub||payload.sub.length>128)throw Error("Invalid Firebase user.");
 if(!Number.isFinite(payload.auth_time)||payload.auth_time>Date.now()/1000+30)throw Error("Invalid session.");
 return payload.sub;
}
async function serviceAccess(env){
 if(!env.FIREBASE_SERVICE_ACCOUNT_JSON)throw new Error("Worker Firebase credential has not been configured.");
 let service;
 try{service=JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);}catch{throw Error("Invalid Firebase credential JSON.");}
 if(service.project_id!==PROJECT||!service.client_email||!service.private_key)throw Error("Incorrect Firebase service account.");
 const now=Math.floor(Date.now()/1000);
 const key=await importPKCS8(service.private_key,"RS256");
 const assertion=await new SignJWT({scope:"https://www.googleapis.com/auth/cloud-platform"})
  .setProtectedHeader({alg:"RS256",typ:"JWT"}).setIssuer(service.client_email)
  .setAudience("https://oauth2.googleapis.com/token").setIssuedAt(now).setExpirationTime(now+3300).sign(key);
 const response=await fetch("https://oauth2.googleapis.com/token",{
  method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},
  body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})
 });
 if(!response.ok)throw Error("Unable to authorize Firebase service account ("+response.status+").");
 const value=await response.json();
 if(!value.access_token)throw Error("Missing Google access token.");
 return value.access_token;
}
async function firestore(url,access,method="GET",body){
 const response=await fetch(url,{
  method,headers:{"Authorization":"Bearer "+access,...(body?{"content-type":"application/json"}:{})},
  ...(body?{body:JSON.stringify(body)}:{})
 });
 if(!response.ok){
  if(response.status===409)return {exists:true};
  throw Error("Firebase database request failed ("+response.status+").");
 }
 return response.json();
}
async function optionalDoc(access,path){
 const response=await fetch(DATABASE+"/"+path,{headers:{Authorization:"Bearer "+access}});
 if(response.status===404)return null;
 if(!response.ok)throw Error("Roster lookup failed.");
 return response.json();
}
const rosterRoles={"adult":"Adult Sunday School","young-adult":"Young Adult Sunday School","teen":"Teen Sunday School","primary":"Primary Sunday School","tiny-tots":"Tiny Tots Sunday School","superintendent":"Devotion / Superintendent","piano":"Piano Player","song":"Song Leader","sound":"Sound Tech","special":"Special Music","scripture":"Closing Scripture","wed-teacher":"Wednesday Teacher","wed-meal":"Midweek Meal Provider"};
async function rosterNotice(access,uid,profile,input){
 const {event,date,role,requester}=input;
 if(typeof role!=="string"||(!Object.hasOwn(rosterRoles,role)&&!/^custom-[a-f0-9-]{36}$/.test(role))||typeof date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!["request","approval","vacancy","absence","broadcast","filled"].includes(event))throw Object.assign(Error("Invalid roster event."),{status:400});
 const fullAdmin=field(profile,"role")==="admin",admin=fullAdmin||workerAllowed(profile,"worship");
 const [regular,week,template]=await Promise.all([optionalDoc(access,"sundayRoles/"+role),optionalDoc(access,"sundayWeeks/"+date+"/roles/"+role),optionalDoc(access,"sundayTemplate/"+role)]);
 if((!template&&!Object.hasOwn(rosterRoles,role))||(field(template,"start")&&date<field(template,"start"))||(field(template,"end")&&date>=field(template,"end")))throw Object.assign(Error("Position is not scheduled for this service."),{status:409});
 const vacant=!field(week,"substituteUid")&&(!field(regular,"uid")||field(week,"unavailable")===true);
 let audience="targeted",recipients=[],title="",body="",version="";
 const label=field(template,"label")||rosterRoles[role], when=date;
 const service=new Date(date+"T12:00:00Z").getUTCDay()===3?"Wednesday":"Sunday";
 if(event==="filled"){
  const substitute=field(week,"substituteUid");if(!substitute||(!admin&&substitute!==uid))throw Object.assign(Error("Only the confirmed substitute or administrator may announce a filled position."),{status:403});
  const cfgDoc=await optionalDoc(access,"automationSettings/current");if(cfgDoc?.fields?.substitutes?.booleanValue===false)return null;
  const backups=await optionalDoc(access,"sundayBackups/"+role);const admins=await queryDocs(access,{from:[{collectionId:"users"}],where:{fieldFilter:{field:{fieldPath:"role"},op:"EQUAL",value:{stringValue:"admin"}}},limit:500});recipients=[...new Set([...(backups?.fields?.uids?.arrayValue?.values||[]).map(v=>v.stringValue),...admins.filter(a=>field(a,"status")==="approved").map(a=>a.name.split("/").at(-1))])].filter(v=>typeof v==="string"&&v!==substitute);if(!recipients.length)return null;title="Substitute position filled";body=label+" on "+date+" has been filled. Thank you for being willing to serve.";version=week.updateTime;
 }else if(event==="request"||event==="approval"){
  const target=event==="request"?uid:requester;
  if(typeof target!=="string"||!target||target.length>128||target.includes("/")||(event==="approval"&&!admin))throw Object.assign(Error("Not authorized."),{status:403});
  const req=await optionalDoc(access,"sundayRequests/"+encode(date+"_"+role+"_"+target));
  if(!req||field(req,"uid")!==target||field(req,"status")!==(event==="request"?"pending":"approved")||(event==="approval"&&field(week,"substituteUid")!==target))throw Object.assign(Error("Roster request not found or no longer current."),{status:409});
  version=req.updateTime;
  if(event==="request"){audience="targeted";recipients=await provAdmins(access,"worship");if(!recipients.length)return null;title="New serving request";body=String(field(req,"name"))+" requested "+label+" for "+when+".";}
  else{recipients=[target];title="Serving request approved";body="You are approved to serve as "+label+" on "+when+".";}
 }else{
  if(["absence","vacancy"].includes(event)){const cfgDoc=await optionalDoc(access,"automationSettings/current");if(cfgDoc?.fields?.substitutes?.booleanValue===false)return null;}
  if(event==="absence"){if(!field(regular,"uid")||field(week,"unavailable")!==true||(!admin&&field(regular,"uid")!==uid))throw Object.assign(Error("Only the assigned member or an administrator can report an absence."),{status:403});}
  else if(!vacant||(!admin&&(event!=="vacancy"||field(regular,"uid")!==uid||field(week,"unavailable")!==true)))throw Object.assign(Error("Only a current vacancy may be announced."),{status:403});
  title=service+" position open";body=label+" needs a volunteer on "+when+". Open Serve to request the role.";
  if(event==="absence"){title=service+" service absence";body=String(field(regular,"name")||"The regular member")+" is unavailable for "+label+" on "+when+"."+(vacant?" A substitute is needed.":" A substitute is already assigned.");}
  if(event==="broadcast"){if(!fullAdmin)throw Object.assign(Error("Only full administrators may notify the whole church."),{status:403});audience="members";version=input.broadcastId;if(typeof version!=="string"||!/^[-a-zA-Z0-9]{10,80}$/.test(version))throw Object.assign(Error("Invalid broadcast."),{status:400});}
  else{const backups=await optionalDoc(access,"sundayBackups/"+role);const admins=await queryDocs(access,{from:[{collectionId:"users"}],where:{fieldFilter:{field:{fieldPath:"role"},op:"EQUAL",value:{stringValue:"admin"}}},limit:500});recipients=[...new Set([...(backups?.fields?.uids?.arrayValue?.values||[]).map(v=>v.stringValue),...admins.filter(a=>field(a,"status")==="approved").map(a=>a.name.split("/").at(-1))].filter(v=>typeof v==="string"&&(v!==uid||admins.some(a=>a.name.endsWith("/"+v)&&field(a,"status")==="approved"))))];version=(week?.updateTime||"none")+"-"+(regular?.updateTime||"none");if(!recipients.length)return null;}
 }
 if(["vacancy","absence","filled"].includes(event)&&recipients.length){const prefs=await queryDocs(access,{from:[{collectionId:"volunteerAlertPreferences"}]});const muted=new Set(prefs.filter(p=>strings(p,"mutedRoles").includes(role)).map(p=>p.name.split("/").at(-1)));const admins=await queryDocs(access,{from:[{collectionId:"users"}],where:{fieldFilter:{field:{fieldPath:"role"},op:"EQUAL",value:{stringValue:"admin"}}},limit:500});const adminIds=new Set(admins.filter(a=>field(a,"status")==="approved").map(a=>a.name.split("/").at(-1)));recipients=recipients.filter(id=>!muted.has(id)||adminIds.has(id));if(!recipients.length)return null;}
 const raw=event+"|"+date+"|"+role+"|"+(event==="request"?uid:event==="approval"?requester:"")+"|"+version;
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,"0")).join("");
 const id="roster-"+hash;
 const fields={title:{stringValue:title},body:{stringValue:body},audience:{stringValue:audience},kind:{stringValue:"serve"},linkTab:{stringValue:"serve"},linkRoute:{stringValue:rosterRoute(date,role)},active:{booleanValue:true},createdBy:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}};
 if(audience==="targeted")fields.recipientIds={arrayValue:{values:recipients.map(v=>({stringValue:v}))}};
 const saved=await firestore(DATABASE+"/notifications?documentId="+encode(id),access,"POST",{fields});
 return {id,notice:saved.exists?await firestore(DATABASE+"/notifications/"+id,access):saved};
}
async function assignmentNotice(access,uid,profile,input){
 const {kind,role,date,slot,target}=input;
 if(typeof target!=="string"||!target||target.length>128||target.includes("/")||target.startsWith("roster:"))throw deny("Invalid member.",400);
 let record,label,route,assigned;
 if(kind==="nursery"){
  if(typeof slot!=="string"||!/^\d{4}-\d{2}-\d{2}_(nursery|cc)$/.test(slot)||!validDate(slot.slice(0,10))||weekday(slot.slice(0,10))!==0)throw deny("Invalid signup.",400);
  const scope=slot.endsWith("_cc")?"cc":"nursery";if(!workerAllowed(profile,scope))throw deny("Ministry permission required.");
  const month=slot.slice(0,7);record=await optionalDoc(access,"nurseryMonths/"+month);
  assigned=record?.fields?.slots?.mapValue?.fields?.[slot]?.mapValue?.fields?.uid?.stringValue;label=(scope==="cc"?"Children’s Church":"Nursery")+" on "+slot.slice(0,10);route=nurseryRoute(month);
 }else{
  if(!["regular","substitute"].includes(kind)||!workerAllowed(profile,"worship"))throw deny("Worship permission required.");
  if(!roleId(role)||!validDate(date)||![0,3].includes(weekday(date)))throw deny("Invalid assignment.",400);
  const template=await optionalDoc(access,"sundayTemplate/"+role);if(!template&&!Object.hasOwn(rosterRoles,role))throw deny("Unknown position.",400);
  record=await optionalDoc(access,kind==="regular"?"sundayRoles/"+role:"sundayWeeks/"+date+"/roles/"+role);
  assigned=field(record,kind==="regular"?"uid":"substituteUid");label=field(template,"label")||rosterRoles[role];if(kind==="substitute")label+=" on "+date;route=kind==="regular"?"serve?section=mine":rosterRoute(date,role);
 }
 if(!record||assigned!==target)throw deny("Assignment no longer current.",409);
 const member=await optionalDoc(access,"users/"+encode(target));if(field(member,"status")!=="approved")throw deny("Member is not approved.",409);
 const raw=kind+"|"+(slot||role)+"|"+(kind==="substitute"?date:"")+"|"+target+"|"+record.updateTime;
 const id="assignment-"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(raw))),b=>b.toString(16).padStart(2,"0")).join("");
 const title=kind==="regular"?"New regular serving assignment":"New serving assignment";
 const body="You have been assigned to "+label+". Open Serve to review your responsibilities.";
 const fields={title:{stringValue:title},body:{stringValue:body},audience:{stringValue:"targeted"},recipientIds:{arrayValue:{values:[{stringValue:target}]}},kind:{stringValue:"serve"},linkTab:{stringValue:"serve"},linkRoute:{stringValue:route},active:{booleanValue:true},createdBy:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}};
 const saved=await firestore(DATABASE+"/notifications?documentId="+encode(id),access,"POST",{fields});return {id,notice:saved.exists?await firestore(DATABASE+"/notifications/"+id,access):saved};
}
async function membershipRequestNotice(access,uid,profile){
 const id="membership-"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(uid))),b=>b.toString(16).padStart(2,"0")).join("");
 const fields={title:{stringValue:"New membership request"},body:{stringValue:String(field(profile,"displayName")||"A new member").slice(0,80)+" requested membership in PMBC. Open Your Account to review pending requests."},audience:{stringValue:"admins"},kind:{stringValue:"admin"},linkTab:{stringValue:"account"},active:{booleanValue:true},createdBy:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}};
 const saved=await firestore(DATABASE+"/notifications?documentId="+encode(id),access,"POST",{fields});
 return {id,notice:saved.exists?await firestore(DATABASE+"/notifications/"+id,access):saved};
}
async function substituteRequestNotice(access,uid,profile,input){
 const requestId=input.requestId;
 if(typeof requestId!=="string"||!/^[a-f0-9-]{36}$/.test(requestId))throw Object.assign(Error("Invalid substitute request."),{status:400});
 const pref=await optionalDoc(access,"substitutePreferences/"+encode(uid));
 if(field(pref,"requestId")!==requestId)throw Object.assign(Error("Request no longer current."),{status:409});
 const roles=(pref?.fields?.requestedRoles?.arrayValue?.values||[]).map(v=>v.stringValue).filter(v=>typeof v==="string");
 if(!roles.length||roles.length>100)throw Object.assign(Error("No requested positions."),{status:400});
 const id="subpref-"+Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(uid+"|"+requestId))),b=>b.toString(16).padStart(2,"0")).join("");
 const name=String(field(profile,"displayName")||"A member").slice(0,80);
 const fields={title:{stringValue:"Substitute approval requested"},body:{stringValue:name+" requested "+roles.length+" substitute position"+(roles.length===1?"":"s")+". Review Members & Groups under Church Administration."},audience:{stringValue:"admins"},kind:{stringValue:"admin"},linkTab:{stringValue:"members"},linkRoute:{stringValue:"members?filter=pending"},active:{booleanValue:true},createdBy:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}};
 const saved=await firestore(DATABASE+"/notifications?documentId="+encode(id),access,"POST",{fields});
 return {id,notice:saved.exists?await firestore(DATABASE+"/notifications/"+id,access):saved};
}
async function queryDocs(access,query){
 const response=await firestore(DATABASE+":runQuery",access,"POST",{structuredQuery:query});
 if(!Array.isArray(response))throw Error("Unexpected Firebase query result.");
 return response.flatMap(x=>x.document?[x.document]:[]);
}
function plainProfile(profile){return {status:field(profile,"status"),role:field(profile,"role"),pagePermissions:(profile?.fields?.pagePermissions?.arrayValue?.values||[]).map(v=>v.stringValue)};}
function workerAllowed(profile,scope){return allowed(plainProfile(profile),scope);}
const deny=(message,status=403)=>Object.assign(Error(message),{status});
async function approvedRoster(access){const docs=await queryDocs(access,{from:[{collectionId:"users"}],where:{fieldFilter:{field:{fieldPath:"status"},op:"EQUAL",value:{stringValue:"approved"}}},limit:501});if(docs.length>500)throw deny("Member limit exceeded.",409);return docs.map(d=>({id:d.name.split("/").at(-1),name:String(field(d,"displayName")||"Member")}));}
const strings=(d,k)=>(d?.fields?.[k]?.arrayValue?.values||[]).map(v=>v.stringValue).filter(v=>typeof v==="string");
const arr=v=>({arrayValue:{values:v.map(stringValue=>({stringValue}))}});
function groupData(d){return {id:d.name.split("/").at(-1),name:String(field(d,"name")||"Unnamed group"),memberIds:strings(d,"memberIds"),scopes:strings(d,"scopes"),version:d.updateTime||""};}
async function migrateGroups(access,profile){
 if(!full(profile))throw deny("Only full administrators can import existing groups.");
 // Explicit one-time import, safe to retry. Source records remain read-only.
 const marker=await optionalDoc(access,"groupMigration/v1");if(marker)return {done:true,imported:0};
 let imported=0;
 for(const scope of scopes){
  const parent=DATABASE+"/ministryGroupsAdmin/"+scope;
  const response=await firestore(parent+":runQuery",access,"POST",{structuredQuery:{from:[{collectionId:"groups"}],limit:501}});
  const docs=response.flatMap(x=>x.document?[x.document]:[]);if(docs.length>500)throw deny("Too many legacy groups; manual migration required.",409);
  for(const d of docs){
   const g=groupData(d),id=legacyId(scope,g.id);
   if(await optionalDoc(access,"contactGroups/"+encode(id)))continue;
   const result=await firestore(DATABASE+"/contactGroups?documentId="+encode(id),access,"POST",{fields:{name:{stringValue:g.name},memberIds:arr(g.memberIds),scopes:arr([scope])}});
   if(!result.exists)imported++;
  }
 }
 await firestore(DATABASE+"/groupMigration?documentId=v1",access,"POST",{fields:{completed:{booleanValue:true}}});return {done:true,imported};
}
async function unifiedGroups(access,p){
 if(!permittedScopes(p).length)throw deny("Administrative permission required.");
 const marker=await optionalDoc(access,"groupMigration/v1");
 const docs=await queryDocs(access,{from:[{collectionId:"contactGroups"}],limit:501});
 if(docs.length>500)throw deny("Group limit exceeded.",409);
 return {migrationPending:!marker,groups:docs.map(groupData).filter(g=>canAccessGroup(p,g)).map(g=>({...g,editable:canChangeGroup(p,g,g)}))};
}
async function saveUnifiedGroup(access,p,input){
 if(!permittedScopes(p).length)throw deny("Administrative permission required.");
 if(!await optionalDoc(access,"groupMigration/v1"))throw deny("Ask a full administrator to import existing groups first.",409);
 const id=input.id||"",name=typeof input.name==="string"?input.name.trim():"";
 if(id&&(typeof id!=="string"||!/^[a-zA-Z0-9_-]{1,160}$/.test(id)))throw deny("Invalid group.",400);
 const oldDoc=id?await optionalDoc(access,"contactGroups/"+encode(id)):null;
 if(id&&!oldDoc)throw deny("Group no longer exists.",404);
 const old=oldDoc?groupData(oldDoc):null;
 if(input.action==="delete"){
  if(!old||!canChangeGroup(p,old,old))throw deny("Group management permission required.");
  if(input.version!==old.version)throw deny("Group changed. Refresh before deleting.",409);
  await firestore(DATABASE+"/contactGroups/"+encode(id)+"?currentDocument.updateTime="+encode(old.version),access,"DELETE");return {ok:true};
 }
 if(!name||name.length>80||!Array.isArray(input.scopes)||input.scopes.some(s=>!scopes.includes(s))||!Array.isArray(input.memberIds)||input.memberIds.some(v=>typeof v!=="string"))throw deny("Invalid group details.",400);
 const accessScopes=[...new Set(input.scopes)],next={scopes:accessScopes};
 if(!canChangeGroup(p,old,next))throw deny("Group management permission required.");
 const roster=await approvedRoster(access),memberIds=scopedRecipientIds(input.memberIds,roster.map(x=>x.id));if(!memberIds.length||memberIds.length>100)throw deny("Select 1–100 approved members.",400);
 const fields={name:{stringValue:name},memberIds:arr(memberIds),scopes:arr(accessScopes)};
 if(old){if(input.version!==old.version)throw deny("Group changed. Refresh before saving.",409);
 const added=memberIds.filter(x=>!old.memberIds.includes(x)),removed=old.memberIds.filter(x=>!memberIds.includes(x));
 const writes=[{update:{name:oldDoc.name,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:{updateTime:old.version}}];
 for(const [ids,title,body] of [[added,"Added to a group","You have been added to "+name+"."],[removed,"Group membership changed","You are no longer a member of "+old.name+"."]])if(ids.length)writes.push(...queuedNoticeWrites(provDocName,"group-members-"+crypto.randomUUID(),{...provNotice(title,body,"connect",ids,"general"),phoneCategory:"messages"},"workflowNotice",new Date()));
 if(!await commitFirestore(DATABASE,access,writes))throw deny("Group changed. Refresh before saving.",409);return {id};}
 const newId=crypto.randomUUID();const writes=[{update:{name:provDocName("contactGroups/"+newId),fields},currentDocument:{exists:false}},...queuedNoticeWrites(provDocName,"group-members-"+newId,{...provNotice("Added to a group","You have been added to "+name+".","connect",memberIds,"general"),phoneCategory:"messages"},"workflowNotice",new Date())];if(!await commitFirestore(DATABASE,access,writes))throw deny("Group could not be created.",409);return {id:newId};
}
async function scopedNotice(access,uid,profile,input){
 const {scope,target,requestId,month}=input;if(!workerAllowed(profile,scope))throw deny("Ministry permission required.");
 if(typeof target!=="string"||! /^(person|group):[^/]{1,160}$/.test(target)||typeof requestId!=="string"||! /^[a-f0-9-]{36}$/.test(requestId))throw deny("Invalid recipient or request.",400);
 const title=typeof input.title==="string"?input.title.trim():"",body=typeof input.body==="string"?input.body.trim():"";if(title.length<2||title.length>100||body.length<3||body.length>500)throw deny("Check message length.",400);
 const approved=await approvedRoster(access),[kind,...rest]=target.split(":"),key=rest.join(":");let ids;
 if(kind==="person")ids=[key];else{const group=await optionalDoc(access,"contactGroups/"+encode(key));if(!group||!canAccessGroup(plainProfile(profile),groupData(group)))throw deny("Group not found or access denied.",404);if(!full(plainProfile(profile))&&!groupData(group).scopes.includes(scope))throw deny("Group is outside this ministry.",403);ids=strings(group,"memberIds");}
 const recipients=scopedRecipientIds(ids,approved.map(p=>p.id));if(!recipients.length||recipients.length>100)throw deny("Choose 1–100 approved recipients.",400);
 const id="ministry-"+uid+"-"+requestId;if(id.length>100)throw deny("Invalid sender identifier.",400);
 const routes={prayer:"prayer",worship:"serve",nursery:"serve",cc:"serve",needs:"serve",bulletin:"bulletin",calendar:"calendar",sermons:"more",missions:"more",studies:"more",groups:"more",hymns:"more"};
 const linkRoute=["nursery","cc"].includes(scope)&&typeof month==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month)?"serve?section=nursery&month="+month:scope==="needs"?"serve?section=needs":routes[scope];
 const fields={title:{stringValue:title},body:{stringValue:body},audience:{stringValue:"targeted"},kind:{stringValue:"general"},linkTab:{stringValue:routes[scope]},linkRoute:{stringValue:linkRoute},scope:{stringValue:scope},recipientIds:{arrayValue:{values:recipients.map(v=>({stringValue:v}))}},active:{booleanValue:true},createdBy:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}};
 const result=await firestore(DATABASE+"/notifications?documentId="+encode(id),access,"POST",{fields});
 if(result.exists)throw deny("This message was already submitted.",409);return {id,recipients:recipients.length};
}
function phoneCategory(notice,jobType){
 const explicit=field(notice,"phoneCategory");if(["messages","announcements","responsibilities","opportunities","prayer","events","business","digest"].includes(explicit))return explicit;
 if(field(notice,"urgent")===true)return "";
 if(jobType==="connectMessage")return field(notice,"title")==="New Connect announcement"?"announcements":"messages";
 if(jobType==="facebookPost")return "announcements";if(jobType==="weeklyDigest")return "digest";if(jobType==="businessReminders")return "business";if(jobType==="availability")return "responsibilities";if(["nursery","churchNeeds"].includes(jobType))return "opportunities";
 if(field(notice,"audience")==="members"&&field(notice,"kind")==="general")return "announcements";return "";
}
async function eligibleTokens(access,audience,recipients,notice=null,jobType=""){
 const delivery=await optionalDoc(access,"automationSettings/current");
 if(field(delivery,"phoneDelivery")===false)return [];
 const users=await queryDocs(access,{
  from:[{collectionId:"users"}],
  where:{fieldFilter:{field:{fieldPath:"status"},op:"EQUAL",value:{stringValue:"approved"}}},
  limit:500
 });
 const allowed=new Set(users.filter(u=>audience!=="targeted" || recipients.has(u.name.split("/").at(-1))).filter(u=>audience!=="admins"||field(u,"role")==="admin")
  .map(u=>u.name.split("/").at(-1)));
 const category=phoneCategory(notice,jobType);
 if(category){const prefs=await queryDocs(access,{from:[{collectionId:"notificationPreferences"}],limit:500});const byId=new Map(prefs.map(p=>[p.name.split("/").at(-1),p]));for(const id of allowed){const saved=byId.get(id);const enabled=saved?.fields?.[category]?.booleanValue??!["prayer","digest"].includes(category);if(!enabled)allowed.delete(id);}}
 // Single collection-group query avoids one network call per church member.
 const tokens=await queryDocs(access,{
  from:[{collectionId:"pushTokens",allDescendants:true}],limit:1000
 });
 const unique=new Set();
 for(const doc of tokens){
  const match=doc.name.match(/\/users\/([^/]+)\/pushTokens\/[^/]+$/);
  if(!match||!allowed.has(match[1])||field(doc,"enabled")!==true)continue;
  const token=field(doc,"token");
  if(typeof token==="string"&&token.length>30)unique.add(token);
 }
 if(unique.size>MAX_DEVICES)throw Error("Too many registered devices for the free-plan sender. Contact the administrator.");
 return [...unique].sort();
}
async function sendOne(access,token,notice,id,detailed=false){
 const tab=noticeRoute({kind:field(notice,"kind"),audience:field(notice,"audience"),title:field(notice,"title"),linkTab:field(notice,"linkTab"),linkRoute:field(notice,"linkRoute"),body:field(notice,"body")})||"notifications";
 const body={
  message:{
   token,
   data:{
    title:["targeted","prayer-review"].includes(field(notice,"audience"))&&field(notice,"kind")!=="serve"?"Providence message":String(field(notice,"title")).slice(0,100),
    body:["targeted","prayer-review"].includes(field(notice,"audience"))&&field(notice,"kind")!=="serve"?"Open Providence to read your message.":String(field(notice,"body")).slice(0,500),
    url:ORIGIN+"/providence-2/#"+tab,notificationId:id
   },
   webpush:{headers:{Urgency:"normal"}}
  }
 };
 try{
  const response=await fetch("https://fcm.googleapis.com/v1/projects/"+PROJECT+"/messages:send",{
   method:"POST",headers:{"Authorization":"Bearer "+access,"content-type":"application/json"},
   body:JSON.stringify(body),signal:AbortSignal.timeout(BATCH_TIMEOUT)
  });
  if(response.ok)return detailed?"accepted":true;
  if(detailed&&[429,500,503].includes(response.status))return "retry";
  return false;
 }catch{return false;}
}

const CHANNEL_URL="https://www.youtube.com/@providencembc4487";
const YOUTUBE_VIDEO=/^[A-Za-z0-9_-]{11}$/;
function xmlUnescape(input){
 return String(input).replace(/&#(x[0-9a-f]+|\d+);|&(amp|lt|gt|quot|apos);/gi,(full,number,named)=>{
  if(number){const point=number[0].toLowerCase()==="x"?parseInt(number.slice(1),16):parseInt(number,10);
   return point>=32&&point<=0x10ffff?String.fromCodePoint(point):"";}
  return {amp:"&",lt:"<",gt:">",quot:'"',apos:"'"}[named]||full;
 });
}
function extractChannelId(page){
 const match=page.match(/(?:\"channelId\"|\"externalId\"|\"browseId\")\s*:\s*\"(UC[A-Za-z0-9_-]{22})\"/)
  ||page.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})/);
 return match?.[1]||"";
}
function parseVideos(xml){
 const entries=xml.match(/<entry>[\s\S]*?<\/entry>/g)||[];
 return entries.slice(0,10).map(entry=>{
  const id=entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1]||"";
  const title=entry.match(/<title>([\s\S]*?)<\/title>/)?.[1]||"";
  const published=entry.match(/<published>([^<]+)<\/published>/)?.[1]||"";
  return {id,title:xmlUnescape(title),published,
   url:"https://www.youtube.com/watch?v="+id,
   thumbnail:"https://i.ytimg.com/vi/"+id+"/hqdefault.jpg"};
 }).filter(v=>YOUTUBE_VIDEO.test(v.id)&&v.title.length>0);
}
async function loadVideos(){
 const channel=await fetch(CHANNEL_URL,{headers:{"User-Agent":"Mozilla/5.0 (compatible; PMBCVideoFeed/1.0)"}});
 if(!channel.ok)throw Error("YouTube channel lookup unavailable");
 const html=(await channel.text()).slice(0,3000000);
 const id=extractChannelId(html);
 if(!id)throw Error("Unable to find the channel's YouTube ID");
 const rss=await fetch("https://www.youtube.com/feeds/videos.xml?channel_id="+id);
 if(!rss.ok)throw Error("YouTube upload feed unavailable");
 const videos=parseVideos(await rss.text());
 if(!videos.length)throw Error("The channel feed has no public videos");
 return {videos,channel:CHANNEL_URL,updatedAt:new Date().toISOString()};
}
async function videosResponse(request,origin){
 const key=new Request("https://pmbc-video-cache.invalid/latest",{method:"GET"});
 const cache=caches.default;
 const cached=await cache.match(key);
 if(cached)return cors(cached,origin);
 try{
  const payload=await loadVideos();
  const response=new Response(JSON.stringify(payload),{
   headers:{"content-type":"application/json; charset=utf-8",
    "cache-control":"public, max-age=900","X-Content-Type-Options":"nosniff"}
  });
  await cache.put(key,response.clone());
  return cors(response,origin);
 }catch(error){
  return cors(json({error:"Unable to load recent videos right now.",channel:CHANNEL_URL},503),origin);
 }
}


const FACEBOOK_PAGE_URL="https://www.facebook.com/providencembccenter/";
const FACEBOOK_API_VERSION="v27.0";
const FB_POST_PATTERN=/^[0-9]+_[0-9]+$/;
async function facebookPostsResponse(env,origin){
 if(!env.FACEBOOK_PAGE_ID||!env.FACEBOOK_PAGE_ACCESS_TOKEN){
  return cors(json({connected:false,posts:[],message:"The church Facebook Page connection still needs to be authorized."}),origin);
 }
 const id=String(env.FACEBOOK_PAGE_ID).trim();
 if(!/^[0-9]{5,30}$/.test(id))return cors(fail(503,"Facebook Page ID is not configured correctly."),origin);
 // Cache only successful, authorized feed responses. No access token appears in URL exposed to visitors.
 const cache=caches.default;
 const cacheKey=new Request("https://pmbc-facebook-cache.invalid/latest/"+id);
 const saved=await cache.match(cacheKey);
 if(saved)return cors(saved,origin);
 const endpoint=new URL("https://graph.facebook.com/"+FACEBOOK_API_VERSION+"/"+id+"/posts");
 endpoint.searchParams.set("fields","id,message,created_time,permalink_url,full_picture,attachments{media_type,media,subattachments}");
 endpoint.searchParams.set("limit","10");
 try{
  const response=await fetch(endpoint.href,{
   headers:{"Authorization":"Bearer "+env.FACEBOOK_PAGE_ACCESS_TOKEN,"Accept":"application/json"},
   signal:AbortSignal.timeout(10000)
  });
  if(!response.ok){
   // Do not expose Meta error bodies, access tokens, or permissions details to clients.
   return cors(json({connected:false,posts:[],message:"Facebook could not return church posts. The Page connection may need attention."},503),origin);
  }
  const result=await response.json();
  if(!Array.isArray(result.data))throw Error("Unexpected Meta response");
  const posts=result.data.filter(post=>typeof post.id==="string"&&
    (FB_POST_PATTERN.test(post.id)||/^[0-9]{5,30}$/.test(post.id))).map(post=>{
   const media=post.attachments?.data?.[0];
   const photos=[];
   const pushPhoto=url=>{
    if(typeof url!=="string")return;
    try{
     const parsed=new URL(url);
     if(parsed.protocol!=="https:"||photos.length>=4)return;
     photos.push(url);
    }catch{}
   };
   pushPhoto(media?.media?.image?.src||post.full_picture);
   for(const child of media?.subattachments?.data||[])pushPhoto(child?.media?.image?.src);
   const permalink=typeof post.permalink_url==="string"&&
    /^https:\/\/(www\.|m\.)?facebook\.com\//.test(post.permalink_url)
      ?post.permalink_url:FACEBOOK_PAGE_URL;
   return {
    id:post.id,
    message:typeof post.message==="string"?post.message.slice(0,4000):"",
    createdAt:typeof post.created_time==="string"?post.created_time:"",
    url:permalink,
    images:photos
   };
  }).filter(post=>post.message||post.images.length);
  const payload={connected:true,posts,updatedAt:new Date().toISOString()};
  const output=new Response(JSON.stringify(payload),{
   headers:{"content-type":"application/json; charset=utf-8",
    "cache-control":"public, max-age=900","X-Content-Type-Options":"nosniff"}
  });
  await cache.put(cacheKey,output.clone());
  return cors(output,origin);
 }catch{
  return cors(json({connected:false,posts:[],message:"Could not load Facebook updates right now."},503),origin);
 }
}


// Poll the existing authorized public church feed; do not notify for historical posts.
async function pollFacebookNotifications(controller,env){
 const now=new Date(controller.scheduledTime);
 const response=await fetch("https://pmbc-push-sender.nicholasleewheeler.workers.dev/facebook-posts",{headers:{Origin:ORIGIN},signal:AbortSignal.timeout(10000)});
 if(!response.ok)return;
 const feed=await response.json();
 if(!feed.connected||!Array.isArray(feed.posts))return;
 const access=await serviceAccess(env),path="automationState/facebook",state=await optionalDoc(access,path);
 const docName=p=>DATABASE.split("/v1/")[1]+"/"+p;
 const watermark=field(state,"since");
 if(!watermark){
  await commitFirestore(DATABASE,access,[{update:{name:docName(path),fields:{since:{stringValue:now.toISOString()}}},currentDocument:{exists:false}}]);
  return;
 }
 const posts=feed.posts.filter(p=>typeof p.id==="string"&&/^[0-9_]{5,65}$/.test(p.id)&&Number.isFinite(Date.parse(p.createdAt))&&Date.parse(p.createdAt)>Date.parse(watermark)&&Date.parse(p.createdAt)<=now.getTime()).sort((a,b)=>Date.parse(a.createdAt)-Date.parse(b.createdAt));
 for(const post of posts){
  const id="auto-facebook-"+post.id;
  const notice={title:"New church update",body:String(post.message||"Providence shared a new photo or update.").trim().slice(0,500)||"Providence shared a new update.",kind:"general",linkTab:"home",audience:"members",active:true,createdBy:"system"};
  if(!await commitFirestore(DATABASE,access,queuedNoticeWrites(docName,id,notice,"facebookPost",now))&&!await optionalDoc(access,"notifications/"+id))throw Error("Facebook notification could not be queued");
 }
 // Keep the watermark at the newest observed post, not the poll time (the feed is cached).
 if(posts.length){const since=new Date(Math.max(...posts.map(p=>Date.parse(p.createdAt)))).toISOString();await commitFirestore(DATABASE,access,[{update:{name:docName(path),fields:{since:{stringValue:since}}},updateMask:{fieldPaths:["since"]},currentDocument:{updateTime:state.updateTime}}]);}
}


async function needChangeNotice(access,uid,profile,input){
 const type=input.type,id=input.id;
 if(!["event","need"].includes(type)||typeof id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw Object.assign(Error("Invalid record"),{status:400});
 const record=await optionalDoc(access,(type==="event"?"events/":"helpRequests/")+id);
 if(!record)throw Object.assign(Error("Record unavailable"),{status:404});
 const linked=type==="need"&&field(record,"eventId")?await optionalDoc(access,"events/"+encode(field(record,"eventId"))):null;
 const allowed=type==="event"?workerAllowed(profile,"calendar"):workerAllowed(profile,"needs")||field(record,"authorId")===uid||field(linked,"createdBy")===uid;
 if(!allowed)throw Object.assign(Error("Permission required"),{status:403});
 const needs=type==="need"?[record]:await queryDocs(access,{from:[{collectionId:"helpRequests"}],where:{fieldFilter:{field:{fieldPath:"eventId"},op:"EQUAL",value:{stringValue:id}}}});
 const eligible=needs.filter(n=>type==="need"||field(n,"status")==="open");
 const recipients=new Set();
 // Read offers directly beneath each affected need, avoiding a collection-group index and global limit.
 for(const n of eligible){
  const key=n.name.split("/").at(-1);
  const results=await firestore(DATABASE+"/helpRequests/"+encode(key)+":runQuery",access,"POST",{structuredQuery:{from:[{collectionId:"offers"}]}});
  if(!Array.isArray(results))throw Error("Volunteer lookup failed.");
  for(const row of results){const o=row.document;if(o){const member=field(o,"memberId")||o.name.split("/").at(-1);if(member)recipients.add(member);}}
 }
 const volunteers=[...recipients];
 if(type==="event"){const people=await approvedRoster(access);for(const p of people)recipients.add(p.id);}
 if(!recipients.size)return {queued:false};
 const canceled=type==="event"?field(record,"active")===false:field(record,"status")==="canceled";
 const version=String(record.updateTime||"");if(!version)throw Error("Missing record version");
 const hash=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(type+":"+id+":"+version));
 const noticeId="need-change-"+Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,"0")).join("").slice(0,40);
 const notice={title:canceled?(type==="event"?"Church event canceled":"Church need canceled"):(type==="event"?"Church event updated":"Church need updated"),body:String(field(record,"title")||"Church activity")+" — "+(canceled?"This commitment has been canceled.":"Please review the updated details."),kind:"serve",linkTab:type==="event"?"calendar":"serve",linkRoute:type==="event"?"calendar":"serve?section=needs&need="+id,audience:"targeted",recipientIds:[...recipients],active:true,createdBy:"system"};
 const docName=p=>DATABASE.split("/v1/")[1]+"/"+p;
 const writes=[];
 if(volunteers.length)writes.push(...queuedNoticeWrites(docName,noticeId,{...notice,recipientIds:volunteers},"needChange",new Date()));
 const others=[...recipients].filter(x=>!volunteers.includes(x));
 if(type==="event"&&others.length)writes.push(...queuedNoticeWrites(docName,noticeId+"-event",{...notice,kind:"general",body:String(field(record,"title")||"Church event")+" — "+(canceled?"This event has been canceled.":"Please review the updated event details."),recipientIds:others,phoneCategory:"events"},"needChange",new Date()));
 const primary=volunteers.length?noticeId:noticeId+"-event";
 const committed=await commitFirestore(DATABASE,access,writes);
 if(!committed&&!await optionalDoc(access,"automationOutbox/"+primary))throw Error("Volunteer notification queue commit failed.");
 return {queued:true,noticeId:primary};
}


async function deleteArchivedEvent(access,profile,input){
 if(field(profile,"role")!=="admin")throw deny("Only the main administrator can permanently delete events.");
 const id=input.id;if(typeof id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(id))throw deny("Invalid event.",400);
 const event=await optionalDoc(access,"events/"+encode(id));
 if(!event)throw deny("Event no longer exists.",404);
 if(field(event,"active")!==false)throw deny("Remove the event before permanently deleting it.",409);
 const linked=await queryDocs(access,{from:[{collectionId:"helpRequests"}],where:{fieldFilter:{field:{fieldPath:"eventId"},op:"EQUAL",value:{stringValue:id}}},limit:1});
 if(linked.length)throw deny("This event has linked Church Needs. Keep it archived to preserve volunteer history.",409);
 if(!event.updateTime)throw Error("Event version unavailable.");
 const deleted=await commitFirestore(DATABASE,access,[{delete:event.name,currentDocument:{updateTime:event.updateTime}}]);
 if(!deleted)throw deny("Event changed. Refresh and try again.",409);
 return {deleted:true};
}


async function offlineMemberAction(access,profile,input){
 if(field(profile,"role")!=="admin")throw deny("Administrator access required.");
 const {id,action}=input;
 if(typeof id!=="string"||!/^[A-Za-z0-9]{1,128}$/.test(id)||!["inspect","rename","archive","restore","link"].includes(action))throw deny("Invalid offline member action.",400);
 const record=await optionalDoc(access,"rosterMembers/"+id);
 if(!record)throw deny("Offline member not found.",404);
 const uid="roster:"+id,oldName=field(record,"name"),archived=field(record,"archived")===true;
 const equal=(key,value)=>({fieldFilter:{field:{fieldPath:key},op:"EQUAL",value:{stringValue:value}}});
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(p=>[p.type,p.value]));const today=parts.year+"-"+parts.month+"-"+parts.day;
 const [regular,weekly,months]=await Promise.all([
  queryDocs(access,{from:[{collectionId:"sundayRoles"}],where:equal("uid",uid)}),
  queryDocs(access,{from:[{collectionId:"roles",allDescendants:true}],where:equal("substituteUid",uid)}),
  queryDocs(access,{from:[{collectionId:"nurseryMonths"}],where:{fieldFilter:{field:{fieldPath:"__name__"},op:"GREATER_THAN_OR_EQUAL",value:{referenceValue:DATABASE.split("/v1/")[1]+"/nurseryMonths/"+today.slice(0,7)}}}})
 ]);
 const weeks=weekly.filter(d=>{const m=d.name.match(/\/sundayWeeks\/([^/]+)\/roles\/[^/]+$/);return m&&m[1]>=today;});
 const slotMatches=months.flatMap(d=>Object.entries(d.fields?.slots?.mapValue?.fields||{}).filter(([k,v])=>k.slice(0,10)>=today&&v.mapValue?.fields?.uid?.stringValue===uid).map(([k])=>({date:k,doc:d})));
 const counts={regular:regular.length,substitutes:weeks.length,nursery:slotMatches.length};
 if(action==="inspect")return {counts};
 if(action==="archive"&&(regular.length||weeks.length||slotMatches.length))throw deny("Reassign current serving assignments before archiving this member.",409);
 if(action==="restore"&&field(record,"linkedUid"))throw deny("This member has already been linked to a registered account.",409);
 if(action==="restore"&&!archived||action==="archive"&&archived)return {saved:true,counts};
 if((action==="rename"||action==="link")&&archived)throw deny("Restore this offline member first.",409);
 let name=oldName,target=uid;
 if(action==="rename"){name=String(input.name||"").trim();if(!name||name.length>80)throw deny("Enter a valid name.",400);}
 if(action==="link"){
  if(typeof input.target!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(input.target))throw deny("Choose a registered member.",400);
  const person=await optionalDoc(access,"users/"+encode(input.target));
  if(field(person,"status")!=="approved")throw deny("Choose an approved registered member.",409);
  target=input.target;name=field(person,"displayName");if(!name)throw deny("Registered member has no name.",409);
 }
 if(action==="rename"||action==="restore"){
  const [people,offline]=await Promise.all([queryDocs(access,{from:[{collectionId:"users"}],where:equal("status","approved")}),queryDocs(access,{from:[{collectionId:"rosterMembers"}]})]);
  const normalized=name.trim().toLowerCase();
  if(people.some(d=>String(field(d,"displayName")||"").trim().toLowerCase()===normalized)||offline.some(d=>d.name!==record.name&&field(d,"archived")!==true&&String(field(d,"name")||"").trim().toLowerCase()===normalized))throw deny("An active member with that name already exists. Link instead if appropriate.",409);
 }
 const str=stringValue=>({stringValue}),bool=booleanValue=>({booleanValue});
 const patch=(d,fields)=>({update:{name:d.name,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:{updateTime:d.updateTime}});
 const writes=[];
 if(action==="rename"||action==="link"){
  for(const d of regular)writes.push(patch(d,{uid:str(target),name:str(name)}));
  for(const d of weeks)writes.push(patch(d,{substituteUid:str(target),substituteName:str(name)}));
  for(const d of new Set(slotMatches.map(x=>x.doc))){
   const slots=structuredClone(d.fields.slots);
   for(const x of slotMatches.filter(x=>x.doc===d))slots.mapValue.fields[x.date]={mapValue:{fields:{uid:str(target),name:str(name)}}};
   writes.push(patch(d,{slots}));
  }
 }
 const change=action==="rename"?{name:str(name)}:action==="link"?{archived:bool(true),linkedUid:str(target)}:{archived:bool(action==="archive")};
 writes.push(patch(record,change));
 if(writes.length>450)throw deny("Too many assignments to safely update in one operation.",409);
 if(!await commitFirestore(DATABASE,access,writes))throw deny("A record changed while saving. Refresh and try again.",409);
 return {saved:true,counts};
}


async function registeredMemberAction(access,actor,profile,input){
 if(field(profile,"role")!=="admin")throw deny("Administrator access required.");
 const {id,action}=input;
 if(typeof id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!["inspect","remove","restore"].includes(action))throw deny("Invalid member action.",400);
 if(id===actor)throw deny("You cannot remove your own administrator access.",409);
 const person=await optionalDoc(access,"users/"+encode(id));
 if(!person)throw deny("Member not found.",404);
 const str=stringValue=>({stringValue}),bool=booleanValue=>({booleanValue});
 const patch=(d,fields)=>({update:{name:d.name,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:{updateTime:d.updateTime}});
 const del=d=>({delete:d.name,currentDocument:{updateTime:d.updateTime}});
 const filter=(key,value,op="EQUAL")=>({fieldFilter:{field:{fieldPath:key},op,value:str(value)}});
 const query=(collectionId,where,allDescendants=false)=>queryDocs(access,{from:[{collectionId,...(allDescendants?{allDescendants:true}:{})}],...(where?{where}:{})});
 if(action==="restore"&&field(person,"status")!=="removed")throw deny("Choose a removed member.",409);
 if(action!=="restore"&&field(person,"status")!=="approved")throw deny("Choose an approved member.",409);
 const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date()).map(p=>[p.type,p.value]));
 const today=parts.year+"-"+parts.month+"-"+parts.day;
 const [regular,weekly,months,groups,backups,requests,offers,directory,prefs,alerts,tokens]=await Promise.all([
 query("sundayRoles",filter("uid",id)),query("roles",filter("substituteUid",id),true),query("nurseryMonths"),query("contactGroups"),query("sundayBackups"),query("sundayRequests",filter("uid",id)),query("offers",filter("memberId",id),true),optionalDoc(access,"memberDirectory/"+encode(id)),optionalDoc(access,"substitutePreferences/"+encode(id)),optionalDoc(access,"volunteerAlertPreferences/"+encode(id)),firestore(DATABASE+"/users/"+encode(id)+":runQuery",access,"POST",{structuredQuery:{from:[{collectionId:"pushTokens"}]}})
 ]);
 const futureWeeks=weekly.filter(d=>{const m=d.name.match(/\/sundayWeeks\/([^/]+)\/roles\/[^/]+$/);return m&&m[1]>=today;});
 const slotMatches=months.flatMap(d=>Object.entries(d.fields?.slots?.mapValue?.fields||{}).filter(([k,v])=>k.slice(0,10)>=today&&v.mapValue?.fields?.uid?.stringValue===id).map(([k])=>({date:k,doc:d})));
 const groupMatches=groups.filter(d=>strings(d,"memberIds").includes(id)||strings(d,"leaderIds").includes(id));
 const backupMatches=backups.filter(d=>strings(d,"uids").includes(id));
 const pending=requests.filter(d=>field(d,"status")==="pending"&&field(d,"date")>=today);
 const activeOffers=[];
 for(const o of offers){
  const m=o.name.match(/\/helpRequests\/([^/]+)\/offers\/[^/]+$/);if(!m)continue;
  const need=await optionalDoc(access,"helpRequests/"+encode(m[1]));if(field(need,"status")!=="open")continue;
  const eventId=field(need,"eventId"),event=eventId?await optionalDoc(access,"events/"+encode(eventId)):null;
  const end=field(event,"endsAt"),date=field(need,"expiresOn")||field(need,"needDate");
  if(eventId?field(event,"active")===true&&(!end||end>=today):!date||date>=today)activeOffers.push(o);
 }
 const counts={regular:regular.length,substitutes:futureWeeks.length,nursery:slotMatches.length,needs:activeOffers.length,groups:groupMatches.length,approvals:backupMatches.length,pending:pending.length};
 if(action==="inspect")return {counts};
 if(action==="remove"&&JSON.stringify(input.counts)!==JSON.stringify(counts))throw deny("Assignments changed. Review the updated removal preview.",409);
 const writes=[patch(person,{status:str(action==="restore"?"approved":"removed"),role:str("member"),pagePermissions:arr([])})];
 for(const d of regular)writes.push(patch(d,{uid:str(""),name:str("")}));
 for(const d of futureWeeks)writes.push(patch(d,{unavailable:bool(true),substituteUid:str(""),substituteName:str("")}));
 for(const d of new Set(slotMatches.map(x=>x.doc))){const slots=structuredClone(d.fields.slots);for(const x of slotMatches.filter(x=>x.doc===d))delete slots.mapValue.fields[x.date];writes.push(patch(d,{slots}));}
 for(const d of groupMatches){const fields={memberIds:arr(strings(d,"memberIds").filter(x=>x!==id))};if(d.fields?.leaderIds)fields.leaderIds=arr(strings(d,"leaderIds").filter(x=>x!==id));writes.push(patch(d,fields));}
 for(const d of backupMatches)writes.push(patch(d,{uids:arr(strings(d,"uids").filter(x=>x!==id))}));
 for(const d of pending)writes.push(patch(d,{status:str("declined")}));
 for(const d of [...activeOffers,directory,prefs,alerts,...tokens.flatMap(x=>x.document?[x.document]:[])].filter(Boolean))writes.push(del(d));
 if(writes.length>450)throw deny("Too many records to safely update at once. Contact the administrator.",409);
 if(!await commitFirestore(DATABASE,access,writes))throw deny("A record changed. Review and try again.",409);
 return {saved:true,counts};
}


/* Verified administrative workflows, with atomic inbox and delivery queue. */
const provId=v=>typeof v==="string"&&/^[A-Za-z0-9_-]{1,180}$/.test(v);
const provDocName=p=>DATABASE.split("/v1/")[1]+"/"+p;
const provStr=stringValue=>({stringValue});
const provFilter=(key,value)=>({fieldFilter:{field:{fieldPath:key},op:"EQUAL",value:provStr(value)}});
const provQuery=(access,collectionId,where,limit=500)=>queryDocs(access,{from:[{collectionId}],...(where?{where}:{}),limit});
const provUid=d=>d.name.split("/").at(-1);
const provPatch=(d,fields)=>({update:{name:d.name,fields},updateMask:{fieldPaths:Object.keys(fields)},currentDocument:{updateTime:d.updateTime}});
async function provAdmins(access,scope,privateOnly=false){
 const people=await provQuery(access,"users",provFilter("status","approved"));
 return people.filter(p=>field(p,"role")==="admin"||(!privateOnly&&scope&&workerAllowed(p,scope))).map(provUid);
}
function provNotice(title,body,route,ids,kind="admin"){
 return {title,body,linkTab:route.split("?")[0],linkRoute:route,audience:"targeted",recipientIds:[...new Set(ids.filter(provId))],kind,active:true,createdBy:"system"};
}
async function provQueue(access,id,notice,writes=[]){
 const all=[...writes,...(notice.recipientIds.length?queuedNoticeWrites(provDocName,id,notice,"workflowNotice",new Date()):[])];
 if(!all.length)return {saved:true,queued:false};
 if(!await commitFirestore(DATABASE,access,all)){
  if(!writes.length&&await optionalDoc(access,"notifications/"+id))return {saved:true,queued:true,duplicate:true,noticeId:id};
  throw deny("This request changed. Refresh and try again.",409);
 }
 return {saved:true,queued:!!notice.recipientIds.length,noticeId:notice.recipientIds.length?id:null};
}
async function recruitmentOverview(access,profile){
 const result=[],today=central().date;
 if(workerAllowed(profile,"needs")){const rows=await provQuery(access,"helpRequests",provFilter("status","open"));for(const n of rows){const eventId=field(n,"eventId"),event=eventId?await optionalDoc(access,"events/"+encode(eventId)):null;if(eventId&&(!event||field(event,"active")!==true)||!eventId&&(field(n,"expiresOn")||field(n,"needDate")||today)<today)continue;const limit=Number(n.fields?.volunteerLimit?.integerValue||0),count=Number(n.fields?.volunteerCount?.integerValue||0);if(limit&&count>=limit)continue;result.push({kind:"need",id:provUid(n),title:field(n,"title")||"Church need",detail:field(n,"category")||"",route:"serve?section=needs&need="+provUid(n)});}}
 if(workerAllowed(profile,"nursery")||workerAllowed(profile,"cc")){const m=new Date(today.slice(0,7)+"-01T12:00:00Z");for(let i=0;i<2;i++){const month=m.toISOString().slice(0,7);m.setUTCMonth(m.getUTCMonth()+1);const n=await optionalDoc(access,"nurseryMonths/"+month);const slots=monthlySlots(month).filter(slot=>provNurseryOpen(n,slot)&&slot.slice(0,10)>=today&&workerAllowed(profile,provNurseryScope(slot))&&!provSlotOccupant(n,slot));if(slots.length)result.push({kind:"nursery",month,title:"Nursery & Children’s Church",detail:month+" · "+slots.length+" open",route:nurseryRoute(month)});}}
 if(workerAllowed(profile,"worship")){const [templates,regular]=await Promise.all([provQuery(access,"sundayTemplate"),provQuery(access,"sundayRoles")]);const t=new Map(templates.map(d=>[provUid(d),Object.fromEntries(["label","group","start","end"].map(k=>[k,field(d,k)]))])),r=new Map(regular.map(d=>[provUid(d),d]));for(let offset=0;offset<15;offset++){const date=plus(today,offset),day=weekday(date);if(![0,3].includes(day))continue;const weeks=await provQuery(access,"sundayWeeks/"+date+"/roles"),v=new Map(weeks.map(d=>[provUid(d),d]));for(const p of activeRoles(t,date,day)){if(field(v.get(p.id),"substituteUid")||field(r.get(p.id),"uid")&&field(v.get(p.id),"unavailable")!==true)continue;result.push({kind:"worship",role:p.id,date,title:p.label,detail:date,route:rosterRoute(date,p.id)});}}}
 return {items:result.slice(0,100)};
}
async function inviteInterested(access,uid,profile,input){
 const {kind,id,date,role,month}=input;let title,body,route,interestKeys=[],roleKeys=[],openCount=0;
 if(kind==="need"){
  if(!workerAllowed(profile,"needs")||!provId(id))throw deny("Church Needs permission required.");
  const n=await optionalDoc(access,"helpRequests/"+id);if(field(n,"status")!=="open")throw deny("Need is not open.",409);
  const eventId=field(n,"eventId"),event=eventId?await optionalDoc(access,"events/"+encode(eventId)):null;
  const today=central().date;if(eventId&&(!event||field(event,"active")!==true)||!eventId&&(field(n,"expiresOn")||field(n,"needDate")||today)<today)throw deny("Need has expired.",409);
  const limit=Number(n.fields?.volunteerLimit?.integerValue||0),count=Number(n.fields?.volunteerCount?.integerValue||0);if(limit&&count>=limit)throw deny("All spots are filled.",409);
  interestKeys=["need:"+field(n,"category")];title="Volunteers needed";body=String(field(n,"title")||"A church need")+" needs help. Open Providence for details.";route="serve?section=needs&need="+id;
 }else if(kind==="nursery"){
  if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!["nursery","cc"].some(k=>workerAllowed(profile,k)))throw deny("Nursery or Children’s Church permission required.");
  const n=await optionalDoc(access,"nurseryMonths/"+month);
  const slots=monthlySlots(month).filter(slot=>provNurseryOpen(n,slot)&&slot.slice(0,10)>=central().date&&workerAllowed(profile,provNurseryScope(slot))&&!provSlotOccupant(n,slot));interestKeys=[...new Set(slots.map(slot=>slot.endsWith("_cc")?"cc":"nursery"))];if(!slots.length)throw deny("No open positions.",409);
  title="Nursery / Children’s Church volunteers needed";body="An upcoming signup you follow has open spots. Open Providence to select a date.";route=nurseryRoute(month);
 }else if(kind==="worship"){
  if(!workerAllowed(profile,"worship")||!validDate(date)||![0,3].includes(weekday(date))||date<central().date||(!input.allOpen&&!roleId(role)))throw deny("Worship permission required.");
  const [templates,regular]=await Promise.all([provQuery(access,"sundayTemplate"),provQuery(access,"sundayRoles")]);
  const t=new Map(templates.map(d=>[provUid(d),Object.fromEntries(["label","group","start","end"].map(k=>[k,field(d,k)]))])),r=new Map(regular.map(d=>[provUid(d),d]));
  const candidates=activeRoles(t,date,weekday(date)).filter(p=>input.allOpen===true||p.id===role);
  const checked=await Promise.all(candidates.map(async p=>({p,w:await optionalDoc(access,"sundayWeeks/"+date+"/roles/"+p.id)})));
  const openings=checked.filter(({p,w})=>!field(w,"substituteUid")&&(!field(r.get(p.id),"uid")||field(w,"unavailable")===true)).map(x=>x.p);
  if(!openings.length)throw deny("No open positions for this service.",409);
  roleKeys=openings.map(p=>p.id);openCount=roleKeys.length;title="Serving opportunities";
  body=date+": "+openings.map(p=>p.group==="school"?p.label+" Sunday School":rosterRoles[p.id]||p.label).join(", ")+". Open Providence to see available positions.";
  route=input.allOpen===true?"serve?section=worship&date="+date:rosterRoute(date,role);
 }else throw deny("Unknown invitation.",400);
 const [people,alerts,roles,phone]=await Promise.all([provQuery(access,"users",provFilter("status","approved")),provQuery(access,"volunteerAlertPreferences"),provQuery(access,"substitutePreferences"),provQuery(access,"notificationPreferences")]);
 const ap=new Map(alerts.map(d=>[provUid(d),d])),rp=new Map(roles.map(d=>[provUid(d),d])),pp=new Map(phone.map(d=>[provUid(d),d]));
 const ids=people.map(provUid).filter(id=>id!==uid&&field(pp.get(id),"opportunities")!==false&&(roleKeys.length?roleKeys.some(k=>strings(rp.get(id),"roles").includes(k)&&!strings(ap.get(id),"mutedRoles").includes(k)):interestKeys.some(k=>strings(ap.get(id),"interests").includes(k))));
 if(input.preview===true)return {recipients:ids.length,openCount};
 if(!ids.length)return {recipients:0,queued:false};
 const result=await provQueue(access,"invite-"+crypto.randomUUID(),{...provNotice(title,body,route,ids,"serve"),phoneCategory:"opportunities"});return {...result,recipients:ids.length};
}
async function needReviewAction(access,uid,profile,input){
 if(!workerAllowed(profile,"needs"))throw deny("Church Needs administrator permission required.");
 const {id,action}=input;if(!provId(id)||!["approve","decline"].includes(action))throw deny("Invalid review.",400);
 const item=await optionalDoc(access,"helpRequests/"+id);if(!item||field(item,"status")!=="pending")throw deny("This need is no longer awaiting approval.",409);
 if(action==="approve"){const eventId=field(item,"eventId"),event=eventId?await optionalDoc(access,"events/"+encode(eventId)):null;const now=central(new Date()).date;if(eventId&&(!event||field(event,"active")!==true)||!eventId&&(field(item,"expiresOn")||field(item,"needDate")||now)<now)throw deny("This need has expired or its event is unavailable.",409);}
 const status=action==="approve"?"open":"declined",write=provPatch(item,{status:provStr(status),updatedAt:{timestampValue:new Date().toISOString()}});
 const notice=provNotice(action==="approve"?"Church need approved":"Church need declined",action==="approve"?"Your need was approved and is now visible to the church.":"Your submitted need was declined. Contact a Church Needs administrator with questions.","serve?section=needs&need="+id,[field(item,"authorId")],"serve");
 return provQueue(access,"need-decision-"+id,notice,[write]);
}
async function needOfferAction(access,uid,profile,input){
 const id=input.id,action=input.action;if(!provId(id)||!["join","withdraw"].includes(action))throw deny("Invalid offer.",400);
 const need=await optionalDoc(access,"helpRequests/"+id);if(!need||field(need,"status")!=="open")throw deny("This need is no longer open.",409);
 const eventId=field(need,"eventId"),event=eventId?await optionalDoc(access,"events/"+encode(eventId)):null;
 if(eventId&&(!event||field(event,"active")!==true))throw deny("This event is no longer open.",409);
 const today=central(new Date()).date;if(!eventId&&(field(need,"expiresOn")||field(need,"needDate")||today)<today)throw deny("This need has expired.",409);
 const path="helpRequests/"+id+"/offers/"+uid,old=await optionalDoc(access,path);
 if(action==="join"&&old||action==="withdraw"&&!old)return {saved:true,queued:false,already:true};
 const offerRows=await firestore(DATABASE+"/helpRequests/"+encode(id)+":runQuery",access,"POST",{structuredQuery:{from:[{collectionId:"offers"}]}});
 if(!Array.isArray(offerRows))throw Error("Unable to verify current volunteers.");
 const count=offerRows.filter(x=>x.document).length,limit=Number(need.fields?.volunteerLimit?.integerValue||0);
 if(action==="join"&&limit>0&&count>=limit)throw deny("All volunteer spots have been filled.",409);
 const counter=provPatch(need,{volunteerCount:{integerValue:String(Math.max(0,count+(action==="join"?1:-1)))}});
 const write=action==="join"?{update:{name:provDocName(path),fields:{memberId:provStr(uid),memberName:provStr(String(field(profile,"displayName")||"Member")),createdAt:{timestampValue:new Date().toISOString()}}},currentDocument:{exists:false}}:{delete:old.name,currentDocument:{updateTime:old.updateTime}};
 const recipients=[field(need,"authorId"),field(event,"createdBy")].filter(x=>x&&x!==uid);
 const notice=provNotice(action==="join"?"Someone volunteered":"Volunteer withdrew",String(field(profile,"displayName")||"A member")+(action==="join"?" volunteered for ":" withdrew from ")+String(field(need,"title")||"a church need")+".","serve?section=needs&need="+id,recipients,"serve");
 return provQueue(access,"need-offer-"+crypto.randomUUID(),notice,[counter,write]);
}
async function assignmentChangeAction(access,uid,profile,input){
 const {kind,role,date,slot,target}=input;
 if(typeof target!=="string"||target.length>135||target&&!provId(target)&&!/^roster:[A-Za-z0-9_-]{1,128}$/.test(target))throw deny("Invalid member.",400);
 let record,path,fields,previous,label,route;
 if(kind==="nursery"){
  if(!provSlot(slot)||slot.slice(0,10)<central().date||!workerAllowed(profile,provNurseryScope(slot)))throw deny("Ministry permission required.");
  path="nurseryMonths/"+slot.slice(0,7);record=await optionalDoc(access,path);if(!record)throw deny("Schedule not found.",404);
  const slots={...(record.fields?.slots?.mapValue?.fields||{})};previous=provSlotOccupant(record,slot);label=provNurseryLabel(slot)+" on "+slot.slice(0,10);route=nurseryRoute(slot.slice(0,7));
  if(target.startsWith("roster:"))throw deny("Choose an approved member.",400);
  let member=null;if(target){member=await optionalDoc(access,"users/"+encode(target));if(field(member,"status")!=="approved")throw deny("Member is not approved.",409);}
  if(target)slots[slot]={mapValue:{fields:{uid:provStr(target),name:provStr(String(field(member,"displayName")||"Member"))}}};else delete slots[slot];
  fields={...record.fields,slots:{mapValue:{fields:slots}},lastChanged:provStr(slot)};
 }else{
  if(!["regular","substitute"].includes(kind)||!workerAllowed(profile,"worship")||!roleId(role)||!validDate(date)||![0,3].includes(weekday(date))||date<central().date)throw deny("Worship permission required.");
  const template=await optionalDoc(access,"sundayTemplate/"+role);if(!template&&!Object.hasOwn(rosterRoles,role))throw deny("Unknown position.",400);
  label=field(template,"label")||rosterRoles[role];route=kind==="regular"?"account":rosterRoute(date,role);
  path=kind==="regular"?"sundayRoles/"+role:"sundayWeeks/"+date+"/roles/"+role;record=await optionalDoc(access,path);previous=field(record,kind==="regular"?"uid":"substituteUid");
  let name="";if(target){const offline=target.startsWith("roster:"),member=await optionalDoc(access,(offline?"rosterMembers/":"users/")+encode(offline?target.slice(7):target));if(!member||(!offline&&field(member,"status")!=="approved")||(offline&&field(member,"archived")===true))throw deny("Member is unavailable.",409);name=String(field(member,offline?"name":"displayName")||"Member");}
  if(kind==="regular")fields={uid:provStr(target),name:provStr(name)};
  else{const regular=await optionalDoc(access,"sundayRoles/"+role);if(target&&field(regular,"uid")&&field(record,"unavailable")!==true&&!previous)throw deny("Mark the regular volunteer unavailable first.",409);fields={unavailable:{booleanValue:target?true:field(record,"unavailable")===true},substituteUid:provStr(target),substituteName:provStr(name)};label+=" on "+date;}
 }
 if((previous||"")===target)return {saved:true,queued:false,already:true};
 const writes=[{update:{name:provDocName(path),fields},currentDocument:record?{updateTime:record.updateTime}:{exists:false}}];
 const add=(person,title,body)=>{if(provId(person))writes.push(...queuedNoticeWrites(provDocName,"assignment-change-"+crypto.randomUUID(),provNotice(title,body,route,[person],"serve"),"workflowNotice",new Date()));};
 add(previous,"Serving assignment removed","Your assignment for "+label+" was removed or reassigned. Open Providence to review.");
 add(target,"New serving assignment","You have been assigned to "+label+". Open Providence to review.");
 if(!await commitFirestore(DATABASE,access,writes))throw deny("Assignment changed. Refresh and try again.",409);
 return {saved:true,queued:writes.length>1};
}
async function provWorkflowEvent(access,uid,profile,input){
 const {type,id}=input;
 if(!provId(id)||!["need-created","prayer-created","group-request","group-decision","membership-decision","prayer-answered","bulletin-published","business-approved"].includes(type))throw deny("Invalid workflow event.",400);
 const path={"need-created":"helpRequests","prayer-created":"prayers","group-request":"groupProposals","group-decision":"groupProposals","membership-decision":"users","prayer-answered":"prayers","bulletin-published":"churchBulletins","business-approved":"businessMeetingRecords"}[type];
 const item=await optionalDoc(access,path+"/"+encodeURIComponent(id));if(!item)throw deny("Record no longer exists.",404);
 let notice,key=type+"-"+id;
 if(type==="bulletin-published"||type==="business-approved"){
  const bulletin=type==="bulletin-published";if(!workerAllowed(profile,bulletin?"bulletin":"business"))throw deny("Publication permission required.");
  if(bulletin?field(item,"published")!==true:field(item,"status")!=="approved"||!field(item,"minutes"))throw deny("Record is not published.");
  const people=await approvedRoster(access);key+="-"+(bulletin?field(item,"date"):id);
  notice={...provNotice(bulletin?"New Sunday bulletin":"Approved business meeting minutes",bulletin?"The Sunday bulletin is available in Providence.":"Approved minutes are available in Providence.",bulletin?"bulletin":"business",people.map(p=>p.id),"general"),phoneCategory:bulletin?"digest":"business"};
 }else if(type==="prayer-answered"){
  if(field(item,"status")!=="answered"||(field(item,"authorId")!==uid&&!(field(profile,"role")==="admin"||(field(item,"visibility")==="members"&&workerAllowed(profile,"prayer")))))throw deny("Prayer permission required.");
  if(field(item,"visibility")!=="members")return {saved:true,queued:false};
  const people=await approvedRoster(access);key+="-"+field(item,"answeredDate");
  notice={...provNotice("Answered prayer","An answered prayer is available on the Prayer page.","prayer",people.map(p=>p.id),"prayer"),phoneCategory:"prayer"};
 }else if(type==="need-created"){
  if(field(item,"authorId")!==uid||!["pending","open"].includes(field(item,"status")))throw deny("Only the author may submit a need.");
  notice=provNotice(field(item,"status")==="pending"?"Church need awaiting approval":"New church need",field(item,"status")==="pending"?"A member submitted a need. Review and approve or decline it.":"A member shared a church need. Open Providence to review it.","serve?section=needs&need="+id,await provAdmins(access,"needs"),"serve");
 }else if(type==="prayer-created"){
  if(field(item,"authorId")!==uid||field(item,"status")!=="active")throw deny("Only the author may announce a new prayer request.");
  notice=provNotice("New prayer request","Open Providence to review a prayer request.","prayer?request="+id,await provAdmins(access,"prayer",field(item,"visibility")!=="members"),"prayer");
 }else if(type==="group-request"){
  if(field(item,"creatorId")!==uid||field(item,"status")!=="pending")throw deny("Only the requester may announce a pending group.");
  notice=provNotice("New group request","A member requested a new group. Review the request in Management Hub.","admin-groups",await provAdmins(access,"groups"));
 }else if(type==="group-decision"){
  if(!workerAllowed(profile,"groups")||!["approved","declined"].includes(field(item,"status")))throw deny("Group approval permission required.");
  const status=field(item,"status");key+="-"+status;notice=provNotice("Group request "+status,"Your group request was "+status+".","connect",[field(item,"creatorId")],"general");
 }else{
  if(field(profile,"role")!=="admin"||!["approved","rejected"].includes(field(item,"status")))throw deny("Membership approval permission required.");
  const status=field(item,"status");key+="-"+status;notice=provNotice("Membership "+status,"Your membership request was "+status+".","account",[id],"general");
 }
 return provQueue(access,key,notice);
}
const provSlot=v=>typeof v==="string"&&/^\d{4}-\d{2}-\d{2}_(nursery|cc)$/.test(v)&&validDate(v.slice(0,10))&&weekday(v.slice(0,10))===0&&(!v.endsWith("_cc")||Number(v.slice(8,10))<=7);
const provNurseryScope=s=>s.endsWith("_cc")?"cc":"nursery";
const provNurseryLabel=s=>s.endsWith("_cc")?"Children’s Church":"Nursery";
// Published months define every normal Sunday slot. Older records can have a stale
// allowedSlots array or an empty placeholder map; neither is an assignment.
const provSlotOccupant=(schedule,slot)=>field(schedule?.fields?.slots?.mapValue?.fields?.[slot]?.mapValue,"uid");
function provNurseryOpen(schedule,slot){return field(schedule,"published")===true||strings(schedule,"publishedScopes").includes(provNurseryScope(slot));}
async function provOpenNursery(access,profile,input){
 const {month,scope}=input;
 if(!["nursery","cc"].includes(scope)||!workerAllowed(profile,scope))throw deny("Ministry permission required.");
 if(typeof month!=="string"||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||!monthlySlots(month).some(s=>provNurseryScope(s)===scope&&s.slice(0,10)>=central().date))throw deny("Choose a month with upcoming services.",400);
 const path="nurseryMonths/"+month,record=await optionalDoc(access,path);
 if(field(record,"published")===true||strings(record,"publishedScopes").includes(scope))return {saved:true,already:true};
 const opened=[...new Set([...strings(record,"publishedScopes").filter(s=>["nursery","cc"].includes(s)),scope])],slots=record?.fields?.slots?.mapValue?.fields||{};
 const ids=[...new Set([...monthlySlots(month),...strings(record,"allowedSlots"),...Object.keys(slots)])];
 if(ids.length>10)throw deny("This schedule contains too many legacy positions. Ask a full administrator to review it.",409);
 const fields={...(record?.fields||{}),published:{booleanValue:opened.length===2},slots:{mapValue:{fields:slots}},allowedSlots:{arrayValue:{values:ids.map(provStr)}}};
 if(opened.length===2)delete fields.publishedScopes;else fields.publishedScopes={arrayValue:{values:opened.map(provStr)}};
 if(!await commitFirestore(DATABASE,access,[{update:{name:provDocName(path),fields},currentDocument:record?{updateTime:record.updateTime}:{exists:false}}]))throw deny("Schedule changed. Refresh and try again.",409);
 return {saved:true};
}
async function provOwnNurserySignup(access,uid,profile,input){
 const {slot,action}=input;
 if(!provSlot(slot)||slot.slice(0,10)<central().date)throw deny("Choose an upcoming slot.",400);
 const record=await optionalDoc(access,"nurseryMonths/"+slot.slice(0,7));
 if(!record||!provNurseryOpen(record,slot))throw deny("Signups are not open for this ministry.",409);
 const occupant=provSlotOccupant(record,slot),slots={...(record.fields?.slots?.mapValue?.fields||{})};
 if(action==="claim"){
  if(!workerAllowed(profile,provNurseryScope(slot)))throw deny("Submit a serving request for approval.");
  if(occupant)throw deny("This position has already been filled.",409);
  slots[slot]={mapValue:{fields:{uid:provStr(uid),name:provStr(String(field(profile,"displayName")||"Member"))}}};
 }else{
  if(occupant!==uid)throw deny("Only the assigned member may cancel.");
  delete slots[slot];
 }
 const ids=[...new Set([...strings(record,"allowedSlots"),...Object.keys(slots),slot])];
 if(ids.length>10)throw deny("This schedule contains too many legacy positions.",409);
 if(!await commitFirestore(DATABASE,access,[provPatch(record,{slots:{mapValue:{fields:slots}},allowedSlots:{arrayValue:{values:ids.map(provStr)}},lastChanged:provStr(slot)})]))throw deny("Schedule changed. Refresh and try again.",409);
 return {saved:true};
}
function provNurseryAvailability(schedule,slot,day){
 if(!provSlot(slot)||slot.slice(0,10)<day)return "This service date has passed or is not a scheduled slot.";
 if(!provNurseryOpen(schedule,slot))return "Requests are not open for this ministry.";
 if(provSlotOccupant(schedule,slot))return "This position has already been filled.";
 return "";
}
async function provNurseryRequests(access,uid,profile,input){
 const action=input.action;
 if(action==="open-signups")return provOpenNursery(access,profile,input);
 if(action==="claim"||action==="cancel")return provOwnNurserySignup(access,uid,profile,input);
 if(action==="list"){
  const rows=await provQuery(access,"nurseryRequests",provFilter("uid",uid));
  const history=rows.filter(d=>provSlot(field(d,"slot"))).map(d=>({id:provUid(d),slot:field(d,"slot"),status:field(d,"status")})).sort((a,b)=>b.slot.localeCompare(a.slot));
  return {requests:history.filter(d=>d.status==="pending"),history};
 }
 if(action==="request"){
  const slot=input.slot;if(!provSlot(slot)||slot.slice(0,10)<central(new Date()).date)throw deny("Choose an upcoming slot.",400);
  const schedule=await optionalDoc(access,"nurseryMonths/"+slot.slice(0,7));
  const unavailable=provNurseryAvailability(schedule,slot,central(new Date()).date);if(unavailable)throw deny(unavailable,409);
  const id=slot+"_"+uid,old=await optionalDoc(access,"nurseryRequests/"+id);
  if(field(old,"status")==="pending")return {saved:true,queued:false,alreadyPending:true};
  const fields={uid:provStr(uid),name:provStr(String(field(profile,"displayName")||"Member").slice(0,80)),slot:provStr(slot),status:provStr("pending"),createdAt:{timestampValue:new Date().toISOString()}};
  const write={update:{name:provDocName("nurseryRequests/"+id),fields},currentDocument:old?{updateTime:old.updateTime}:{exists:false}};
  return provQueue(access,"nursery-request-"+crypto.randomUUID(),provNotice("New "+provNurseryLabel(slot)+" request","A member requested to serve on "+slot.slice(0,10)+". Review in Management Hub.","admin",await provAdmins(access,provNurseryScope(slot))),[write]);
 }
 const id=input.id;if(!provId(id)||!["withdraw","approve","decline"].includes(action))throw deny("Invalid request action.",400);
 const item=await optionalDoc(access,"nurseryRequests/"+id),slot=field(item,"slot"),target=field(item,"uid");
 if(!item||!provSlot(slot)||field(item,"status")!=="pending")throw deny("This request is no longer pending.",409);
 if(action==="withdraw"){if(target!==uid)throw deny("Only the requester may withdraw.");if(!await commitFirestore(DATABASE,access,[provPatch(item,{status:provStr("withdrawn")})]))throw deny("Request changed.",409);return {saved:true};}
 if(!workerAllowed(profile,provNurseryScope(slot)))throw deny("Ministry approval permission required.");
 const writes=[provPatch(item,{status:provStr(action==="approve"?"approved":"declined"),reviewedAt:{timestampValue:new Date().toISOString()},reviewedBy:provStr(uid)})];
 if(action==="approve"){
  const [schedule,member]=await Promise.all([optionalDoc(access,"nurseryMonths/"+slot.slice(0,7)),optionalDoc(access,"users/"+encodeURIComponent(target))]);
  const slots={...(schedule?.fields?.slots?.mapValue?.fields||{})};
  const unavailable=provNurseryAvailability(schedule,slot,central(new Date()).date);if(unavailable||field(member,"status")!=="approved")throw deny("The slot is no longer open or the member is not approved. "+unavailable,409);
  slots[slot]={mapValue:{fields:{uid:provStr(target),name:provStr(String(field(member,"displayName")||"Member"))}}};
  const allowedSlots=[...new Set([...strings(schedule,"allowedSlots"),...Object.keys(slots)])];
  if(allowedSlots.length>10)throw deny("This schedule contains too many legacy positions. Ask a full administrator to review it.",409);
  writes.push(provPatch(schedule,{slots:{mapValue:{fields:slots}},allowedSlots:{arrayValue:{values:allowedSlots.map(provStr)}},lastChanged:provStr(slot)}));
 }
 const status=action==="approve"?"approved":"declined";
 return provQueue(access,"nursery-decision-"+crypto.randomUUID(),provNotice(provNurseryLabel(slot)+" request "+status,"Your request for "+slot.slice(0,10)+" was "+status+".",nurseryRoute(slot.slice(0,7)),[target],"serve"),writes);
}

// Coverage uses the existing regular roles, dated assignments and request records.
// Old substitute lists are notification interests only, never permission to claim.
async function coverageAction(access,uid,profile,input){
 const {action,date,role}=input,admin=workerAllowed(profile,"worship");
 if(!validDate(date)||![0,3].includes(weekday(date))||!roleId(role)||date<central().date)throw deny("Choose an upcoming service and position.",400);
 const regPath="sundayRoles/"+role,weekPath="sundayWeeks/"+date+"/roles/"+role;
 const [regular,week,template]=await Promise.all([optionalDoc(access,regPath),optionalDoc(access,weekPath),optionalDoc(access,"sundayTemplate/"+role)]);
 const group=field(template,"group")||(["adult","young-adult","teen","primary","tiny-tots"].includes(role)?"school":role==="wed-teacher"?"teachers":role==="wed-meal"?"meals":"worship");
 if((!template&&!Object.hasOwn(rosterRoles,role))||(weekday(date)===3?!["teachers","meals"].includes(group):!["school","worship"].includes(group))||(field(template,"start")&&date<field(template,"start"))||(field(template,"end")&&date>=field(template,"end")))throw deny("That position is not scheduled for this date.",409);
 const owner=field(regular,"uid")||"",cover=field(week,"substituteUid")||"",absent=field(week,"unavailable")===true,open=!cover&&(!owner||absent),label=field(template,"label")||rosterRoles[role]||role;
 const target=["approve","decline"].includes(action)?input.target:uid;
 if(!provId(target))throw deny("Invalid member.",400);
 const path="sundayRequests/"+date+"_"+role+"_"+target;
 const req=await optionalDoc(access,path),status=field(req,"status"),route=rosterRoute(date,role);
 // REST Write accepts update/delete/transform, not a standalone verify operation.
 const check=(p,d)=>({update:{name:provDocName(p),fields:d?.fields||(p===regPath?{uid:provStr(""),name:provStr("")}:{unavailable:{booleanValue:false},substituteUid:provStr(""),substituteName:provStr("")})},currentDocument:d?{updateTime:d.updateTime}:{exists:false}});
 const write=(p,d,fields)=>({update:{name:provDocName(p),fields},currentDocument:d?{updateTime:d.updateTime}:{exists:false}});
 const weekly=(unavailable,person="",name="")=>write(weekPath,week,{unavailable:{booleanValue:unavailable},substituteUid:provStr(person),substituteName:provStr(name)});
 const queue=(notice,writes)=>provQueue(access,"coverage-"+crypto.randomUUID(),notice,writes);
 const save=async writes=>{if(!await commitFirestore(DATABASE,access,writes))throw deny("This position changed. Refresh and try again.",409);return {saved:true,queued:false};};
 async function interested(){
  const [people,prefs,backups,alerts]=await Promise.all([provQuery(access,"users",provFilter("status","approved")),provQuery(access,"substitutePreferences"),optionalDoc(access,"sundayBackups/"+role),provQuery(access,"volunteerAlertPreferences")]);
  const roles=new Map(prefs.map(d=>[provUid(d),strings(d,"roles")])),muted=new Map(alerts.map(d=>[provUid(d),strings(d,"mutedRoles")])),legacy=strings(backups,"uids");
  return people.filter(p=>{const id=provUid(p);return field(p,"role")==="admin"||workerAllowed(p,"worship")||(id!==uid&&id!==owner&&!muted.get(id)?.includes(role)&&(roles.get(id)?.includes(role)||legacy.includes(id)));}).map(provUid);
 }
 if(action==="absent"){
  if(!owner||(owner!==uid&&!admin))throw deny("Only the assigned member or worship administrator can report an absence.");
  if(absent)return {saved:true,already:true};
  if(cover)throw deny("Coverage is already assigned.",409);
  return queue({...provNotice("Serving opportunity","Coverage is needed for "+label+" on "+date+".","serve?service="+(weekday(date)===3?"Wednesday":"Sunday")+"&date="+date+"&role="+role,await interested(),"serve"),urgent:date===central(new Date()).date},[check(regPath,regular),weekly(true)]);
 }
 if(action==="return"){
  if(!owner||(owner!==uid&&!admin))throw deny("Only the assigned member or worship administrator can change availability.");
  if(cover)throw deny("Someone is already covering this date. Contact your worship administrator.",409);
  if(!absent)return {saved:true,already:true};
  const offers=(await provQuery(access,"sundayRequests",provFilter("date",date))).filter(d=>field(d,"role")===role&&field(d,"status")==="pending");
  if(offers.length)throw deny("There are pending offers for this date. Ask your administrator to resolve them before canceling the opening.",409);
  return save([check(regPath,regular),weekly(false)]);
 }
 if(action==="offer"){
  if(owner===uid||!open)throw deny("This position is not available for you to cover.",409);
  if(status==="pending")return {saved:true,already:true};
  return queue(provNotice("New serving offer",String(field(profile,"displayName")||"A member")+" offered to cover "+label+" on "+date+".","admin",await provAdmins(access,"worship")),[check(regPath,regular),check(weekPath,week),write(path,req,{date:provStr(date),role:provStr(role),uid:provStr(uid),name:provStr(String(field(profile,"displayName")||"Member")),status:provStr("pending")})]);
 }
 if(action==="withdraw"){
  if(status!=="pending")throw deny("This offer is no longer pending.",409);
  return save([provPatch(req,{status:provStr("withdrawn")})]);
 }
 if(!admin||!["approve","decline"].includes(action))throw deny("Worship administrator access required.");
 if(status!=="pending")throw deny("This offer is no longer pending.",409);
 if(action==="decline")return queue(provNotice("Serving offer declined","Your offer for "+label+" on "+date+" was declined.","account",[target],"serve"),[provPatch(req,{status:provStr("declined")})]);
 if(!open||target===owner)throw deny("This position is already covered or has changed.",409);
 const member=await optionalDoc(access,"users/"+target);if(field(member,"status")!=="approved")throw deny("This member is no longer approved.",409);
 const other=(await provQuery(access,"sundayRequests",provFilter("date",date))).filter(d=>field(d,"role")===role&&field(d,"status")==="pending"&&field(d,"uid")!==target);
 const writes=[check(regPath,regular),weekly(true,target,String(field(member,"displayName")||"Member")),provPatch(req,{status:provStr("approved")})];
 // Resolve competing offers in the same transaction, with their own inbox notices.
 for(const d of other.slice(0,100)){const person=field(d,"uid");writes.push(provPatch(d,{status:provStr("declined")}));if(provId(person))writes.push(...queuedNoticeWrites(provDocName,"coverage-"+crypto.randomUUID(),provNotice("Serving position covered",label+" on "+date+" has been filled. Thank you for offering.","account",[person],"serve"),"workflowNotice",new Date()));}
 return queue(provNotice("Serving offer approved","You are covering "+label+" on "+date+". See My Providence.","account",[target],"serve"),writes);
}

async function provOverview(access,profile){
 const fullAdmin=field(profile,"role")==="admin",allowedScope=s=>workerAllowed(profile,s);
 if(!fullAdmin&&!strings(profile,"pagePermissions").length)throw deny("Administrator access required.");
 const sections=[],pending=provFilter("status","pending");
 const load=async(label,fn)=>{try{sections.push({label,items:await fn()});}catch{sections.push({label,error:"Could not load. Check backend permissions or retry."});}};
 if(fullAdmin)await load("Membership",async()=>(await provQuery(access,"users",pending)).map(d=>({title:field(d,"displayName")||"New member",detail:field(d,"email")||"",route:"account?review=membership"})));
 if(allowedScope("worship"))await load("Worship serving requests",async()=>(await provQuery(access,"sundayRequests",pending)).map(d=>({title:field(d,"name")||"Member",detail:String(field(d,"role"))+" · "+String(field(d,"date")),type:"coverage",id:provUid(d),date:field(d,"date"),role:field(d,"role"),target:field(d,"uid"),route:rosterRoute(field(d,"date"),field(d,"role"))})));
 if(allowedScope("nursery")||allowedScope("cc"))await load("Nursery & Children’s Church",async()=>(await provQuery(access,"nurseryRequests",pending)).filter(d=>provSlot(field(d,"slot"))&&allowedScope(provNurseryScope(field(d,"slot")))).map(d=>({title:field(d,"name")||"Member",detail:provNurseryLabel(field(d,"slot"))+" · "+field(d,"slot").slice(0,10),id:provUid(d),type:"nursery",route:nurseryRoute(field(d,"slot").slice(0,7))})));
 if(allowedScope("needs"))await load("Church Needs",async()=>(await provQuery(access,"helpRequests",pending)).map(d=>({title:field(d,"title")||"Church need",detail:(field(d,"authorName")||"Member")+" · "+(field(d,"details")||""),id:provUid(d),type:"need",route:"serve?section=needs&need="+provUid(d)})));
 if(allowedScope("groups"))await load("Group requests",async()=>(await provQuery(access,"groupProposals",pending)).map(d=>({title:field(d,"name")||"New group",detail:"Pending group creation",route:"admin-groups"})));
 return {sections};
}
async function provHealth(access,uid,profile,env){
 if(field(profile,"role")!=="admin")throw deny("Administrator access required.");
 const [people,tokens,dispatch,outbox]=await Promise.all([
  provQuery(access,"users",provFilter("status","approved")),
  queryDocs(access,{from:[{collectionId:"pushTokens",allDescendants:true}],limit:1000}),
  queryDocs(access,{from:[{collectionId:"notificationDispatch"}],orderBy:[{field:{fieldPath:"createdAt"},direction:"DESCENDING"}],limit:10}),
  queryDocs(access,{from:[{collectionId:"automationOutbox"}],orderBy:[{field:{fieldPath:"created"},direction:"DESCENDING"}],limit:15})
 ]);
 const enabled=new Map();for(const d of tokens){const match=d.name.match(/\/users\/([^/]+)\/pushTokens\/[^/]+$/);if(match&&field(d,"enabled")===true&&String(field(d,"token")||"").length>30)enabled.set(match[1],(enabled.get(match[1])||0)+1);}
 const number=(d,k)=>Number(d.fields?.[k]?.integerValue||0),time=d=>d.fields?.createdAt?.timestampValue||field(d,"created")||"";
 const recent=[...dispatch.map(d=>({kind:"Manual",state:field(d,"state"),sent:number(d,"sent"),failed:number(d,"failed"),time:time(d)})),...outbox.map(d=>({kind:field(d,"type")||"Automatic",state:field(d,"state"),sent:number(d,"sent"),failed:number(d,"failed"),time:time(d),lastAttempt:field(d,"lastAttemptAt"),completed:field(d,"completedAt")}))].sort((a,b)=>b.time.localeCompare(a.time)).slice(0,15);
 return {backend:"queue-264",approved:people.length,membersWithAlerts:people.filter(d=>enabled.has(provUid(d))).length,memberAlertRegistrations:people.map(d=>({id:provUid(d),name:field(d,"displayName")||"Member",devices:enabled.get(provUid(d))||(tokens.length>=1000?null:0)})),registrationReportComplete:tokens.length<1000,admins:people.filter(d=>field(d,"role")==="admin").map(d=>({name:field(d,"displayName")||"Admin",devices:enabled.get(provUid(d))||0})),ownDevices:enabled.get(uid)||0,facebookConfigured:!!(env.FACEBOOK_PAGE_ID&&env.FACEBOOK_PAGE_ACCESS_TOKEN),recent};
}
async function provTest(access,uid,profile){
 if(field(profile,"role")!=="admin")throw deny("Administrator access required.");
 const tokens=await eligibleTokens(access,"targeted",new Set([uid]));if(!tokens.length)return {total:0,sent:0,failed:0};
 const id="test-"+crypto.randomUUID(),n=provNotice("Providence test notification","This is a private test of your phone alerts.","notifications",[uid],"general");
 const fields={title:provStr(n.title),body:provStr(n.body),kind:provStr(n.kind),linkTab:provStr("notifications"),linkRoute:provStr("notifications"),audience:provStr("targeted"),recipientIds:{arrayValue:{values:[provStr(uid)]}},active:{booleanValue:true},createdBy:provStr("system"),createdAt:{timestampValue:new Date().toISOString()}};
 const notice=await firestore(DATABASE+"/notifications?documentId="+id,access,"POST",{fields});
 const batch=tokens.slice(0,20),results=await Promise.all(batch.map(t=>sendOne(access,t,notice,id)));
 return {total:tokens.length,sent:results.filter(Boolean).length,failed:results.filter(v=>!v).length,attempted:batch.length};
}

export default{
 async scheduled(controller,env){try{if(new Date(controller.scheduledTime).getUTCMinutes()%15===0)await pollFacebookNotifications(controller,env);}catch(e){console.warn("Facebook notification poll failed");}await scheduledAutomations(controller,env,{serviceAccess,firestore,optionalDoc,queryDocs,eligibleTokens,sendOne,DATABASE});},
 async fetch(request,env,context){
  const origin=request.headers.get("Origin")||"";
  if(request.method==="OPTIONS"){
   return cors(new Response(null,{status:204,headers:{
    "Access-Control-Allow-Methods":"POST, OPTIONS",
    "Access-Control-Allow-Headers":"Authorization, Content-Type",
    "Access-Control-Max-Age":"3600"
   }}),origin);
  }
  if(origin!==ORIGIN)return cors(fail(403,"This service accepts requests only from PMBC."),origin);
  if(request.method==="GET"&&new URL(request.url).pathname==="/videos")
   return videosResponse(request,origin);
  if(request.method==="GET"&&new URL(request.url).pathname==="/facebook-posts")
   return facebookPostsResponse(env,origin);
  if(request.method!=="POST"||!["/send","/assignment-alert","/roster-alert","/substitute-request","/membership-request","/ministry-members","/ministry-message","/groups-list","/my-groups","/connect-roster","/connect-message","/groups-save","/groups-import","/need-change","/event-delete","/offline-member","/registered-member","/workflow-notice","/nursery-requests","/admin-overview","/admin-health","/test-notification","/coverage-action","/need-offer","/assignment-change","/need-review","/invite-interested","/recruitment-overview"].includes(new URL(request.url).pathname))return cors(fail(404,"Not found."),origin);
  try{
   const uid=await verifiedUser(request);
   const input=await request.json(),offset=input.offset??0;
   if(!Number.isInteger(offset)||offset<0||offset>MAX_DEVICES||offset%MAX_PER_BATCH!==0)return cors(fail(400,"Invalid offset."),origin);
   const access=await serviceAccess(env);
   const profile=await firestore(DATABASE+"/users/"+encode(uid),access);
   const membershipRequest=new URL(request.url).pathname==="/membership-request";
   if(membershipRequest?(field(profile,"status")!=="pending"||field(profile,"role")!=="member"):field(profile,"status")!=="approved")return cors(fail(403,"Membership status does not permit this action."),origin);
   const path=new URL(request.url).pathname;
   if(path==="/need-offer"||path==="/assignment-change"||path==="/need-review"||path==="/invite-interested"){const result=path==="/invite-interested"?await inviteInterested(access,uid,profile,input):path==="/need-review"?await needReviewAction(access,uid,profile,input):path==="/need-offer"?await needOfferAction(access,uid,profile,input):await assignmentChangeAction(access,uid,profile,input);if(result.noticeId&&!result.duplicate)context.waitUntil(optionalDoc(access,"automationOutbox/"+result.noticeId).then(job=>dispatchQueuedNotice(access,job,{},{DATABASE,optionalDoc,queryDocs,eligibleTokens,sendOne})).catch(()=>{}));return cors(json(result),origin);}
   if(path==="/recruitment-overview")return cors(json(await recruitmentOverview(access,profile)),origin);
   if(path==="/admin-overview")return cors(json(await provOverview(access,profile)),origin);
   if(path==="/admin-health")return cors(json(await provHealth(access,uid,profile,env)),origin);
   if(path==="/test-notification")return cors(json(await provTest(access,uid,profile)),origin);
   if(path==="/workflow-notice"||path==="/nursery-requests"||path==="/coverage-action"){
    const result=path==="/workflow-notice"?await provWorkflowEvent(access,uid,profile,input):path==="/coverage-action"?await coverageAction(access,uid,profile,input):await provNurseryRequests(access,uid,profile,input);
    if(result.noticeId&&!result.duplicate)context.waitUntil(optionalDoc(access,"automationOutbox/"+result.noticeId).then(job=>dispatchQueuedNotice(access,job,{},{DATABASE,optionalDoc,queryDocs,eligibleTokens,sendOne})).catch(()=>console.warn("Workflow delivery deferred",result.noticeId)));
    return cors(json(result),origin);
   }

   if(path==="/registered-member")return cors(json(await registeredMemberAction(access,uid,profile,input)),origin);
   if(path==="/offline-member")return cors(json(await offlineMemberAction(access,profile,input)),origin);
   if(path==="/event-delete")return cors(json(await deleteArchivedEvent(access,profile,input)),origin);
   if(path==="/need-change"){const result=await needChangeNotice(access,uid,profile,input);if(result.noticeId)context.waitUntil(optionalDoc(access,"automationOutbox/"+result.noticeId).then(job=>dispatchQueuedNotice(access,job,{},{DATABASE,optionalDoc,queryDocs,eligibleTokens,sendOne})).catch(()=>console.warn("Volunteer delivery deferred",result.noticeId)));return cors(json(result),origin);}
   if(path==="/connect-message"){
    const result=await saveConnectMessage(access,uid,input,{DATABASE,optionalDoc,commit:commitFirestore});
    if(result.noticeId){
     context.waitUntil(optionalDoc(access,"automationOutbox/"+result.noticeId)
      .then(job=>dispatchQueuedNotice(access,job,{},{DATABASE,optionalDoc,queryDocs,eligibleTokens,sendOne}))
      .catch(()=>console.warn("Connect phone delivery deferred",result.noticeId)));
    }
    return cors(json({saved:true}),origin);
   }
   if(path==="/ministry-members"){if(!workerAllowed(profile,input.scope))return cors(fail(403,"Ministry permission required."),origin);return cors(json({members:await approvedRoster(access)}),origin);}
   if(path==="/my-groups"||path==="/connect-roster"){
    const myGroups=queryDocs(access,{
     from:[{collectionId:"contactGroups"}],
     where:{fieldFilter:{field:{fieldPath:"memberIds"},op:"ARRAY_CONTAINS",value:{stringValue:uid}}}
    });
    const [docs,members]=await Promise.all([myGroups,path==="/connect-roster"?approvedRoster(access):null]);
    const groups=docs.map(d=>({id:d.name.split("/").at(-1),name:String(field(d,"name")||"Unnamed group")}))
     .sort((a,b)=>a.name.localeCompare(b.name));
    return cors(json(members?{groups,members}:{groups}),origin);
   }
   if(path==="/groups-list")return cors(json(await unifiedGroups(access,plainProfile(profile))),origin);
   if(path==="/groups-save")return cors(json(await saveUnifiedGroup(access,plainProfile(profile),input)),origin);
   if(path==="/groups-import")return cors(json(await migrateGroups(access,plainProfile(profile))),origin);
   if(path==="/ministry-message")return cors(json(await scopedNotice(access,uid,profile,input)),origin);
   let notificationId,notice;
   if(membershipRequest||["/assignment-alert","/roster-alert","/substitute-request"].includes(path)){
    const event=path==="/assignment-alert"?await assignmentNotice(access,uid,profile,input):membershipRequest?await membershipRequestNotice(access,uid,profile):new URL(request.url).pathname==="/substitute-request"?await substituteRequestNotice(access,uid,profile,input):await rosterNotice(access,uid,profile,input);
    if(!event)return cors(json({sent:0,failed:0,total:0,done:true}),origin);
    notificationId=event.id;notice=event.notice;
   }else{
    notificationId=input.notificationId;
    if(typeof notificationId!=="string"||!(/^[A-Za-z0-9_-]{10,100}$/.test(notificationId)))return cors(fail(400,"Invalid notification request."),origin);
    notice=await firestore(DATABASE+"/notifications/"+encode(notificationId),access);
    if(field(profile,"role")!=="admin"&&(!workerAllowed(profile,field(notice,"scope"))||field(notice,"audience")!=="targeted"||!notificationId.startsWith("ministry-")))return cors(fail(403,"Ministry notification permission required."),origin);
    if(field(notice,"createdBy")!==uid||field(notice,"active")!==true)return cors(fail(403,"You can send only your own active administrator notices."),origin);
   }
   const audience=field(notice,"audience");
   if(!["members","admins","targeted"].includes(audience))return cors(fail(403,"Invalid audience."),origin);
   const recipients=new Set((notice.fields?.recipientIds?.arrayValue?.values||[]).map(v=>v.stringValue));
   const tokens=await eligibleTokens(access,audience,recipients,notice);
   const batch=tokens.slice(offset,offset+MAX_PER_BATCH);
   if(!batch.length)return cors(json({sent:0,failed:0,total:tokens.length,done:true}),origin);

   const claimId="manual-"+notificationId+"-"+offset;
   const claim=await firestore(DATABASE+"/notificationDispatch?documentId="+encode(claimId),access,"POST",{
    fields:{state:{stringValue:"started"},noticeId:{stringValue:notificationId},
     authorId:{stringValue:uid},createdAt:{timestampValue:new Date().toISOString()}}
   });
   if(claim.exists)return cors(json({
    error:"This notification batch was already submitted. It will not be resent automatically.",
    sent:0,failed:0,total:tokens.length,done:true
   },409),origin);
   // Concurrency capped to avoid overwhelming FCM and small Cloudflare account.
   let sent=0,failed=0;
   for(let i=0;i<batch.length;i+=5){
    const responses=await Promise.all(batch.slice(i,i+5).map(t=>sendOne(access,t,notice,notificationId)));
    sent+=responses.filter(Boolean).length;
    failed+=responses.filter(x=>!x).length;
   }
   await firestore(DATABASE+"/notificationDispatch/"+encode(claimId)+
    "?updateMask.fieldPaths=state&updateMask.fieldPaths=sent&updateMask.fieldPaths=failed",
    access,"PATCH",{fields:{state:{stringValue:"completed"},
     sent:{integerValue:String(sent)},failed:{integerValue:String(failed)}}});
   return cors(json({sent,failed,total:tokens.length,
    nextOffset:offset+batch.length<tokens.length?offset+MAX_PER_BATCH:null,
    done:offset+batch.length>=tokens.length}),origin);
  }catch(error){
   return cors(fail(error.status||500,error.status?error.message:
    "Push sender failed. Verify Cloudflare secrets, permissions, and deployment logs."),origin);
  }
 }
};
