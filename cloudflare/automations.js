import {rosterRoute,nurseryRoute} from "../church-workflows.js";
import {central,plus,next,nextMonth,monthlySlots,nurserySignupOpen,activeRoles,isOpen,scheduledRegular,prayerRecipients,stalePrayer,settings,nurseryAlertRecipients,needsAlertRecipients,needStatus} from "../automation-config.js";
const BASE="https://nicaffus1.github.io/providence-2/";
const idOf=d=>d.name.split("/").at(-1);
function decode(v){if(!v)return null;if("stringValue" in v)return v.stringValue;if("booleanValue" in v)return v.booleanValue;if("integerValue" in v)return Number(v.integerValue);if("timestampValue" in v)return v.timestampValue;if("arrayValue" in v)return (v.arrayValue.values||[]).map(decode);if("mapValue" in v)return data(v.mapValue);return null;}
const data=d=>Object.fromEntries(Object.entries(d?.fields||{}).map(([k,v])=>[k,decode(v)]));
function encode(v){if(typeof v==="string")return {stringValue:v};if(typeof v==="boolean")return {booleanValue:v};if(typeof v==="number")return {integerValue:String(v)};if(Array.isArray(v))return {arrayValue:{values:v.map(encode)}};if(v&&typeof v==="object")return {mapValue:{fields:fields(v)}};throw Error("Invalid Firestore value");}
const fields=obj=>Object.fromEntries(Object.entries(obj).map(([k,v])=>[k,encode(v)]));
const map=docs=>new Map(docs.map(d=>[idOf(d),data(d)]));
const filter=(fieldPath,value)=>({fieldFilter:{field:{fieldPath},op:"EQUAL",value:encode(value)}});
const bodyText=parts=>parts.filter(Boolean).join("\n").slice(0,500);
const uniq=values=>[...new Set(values)];
export function queuedNoticeWrites(docName,id,notice,type,now){
 const timestamp=now.toISOString();
 const create=(path,values)=>({update:{name:docName(path),fields:values},currentDocument:{exists:false}});
 return [
  create("notifications/"+id,{...fields(notice),createdAt:{timestampValue:timestamp}}),
  create("automationOutbox/"+id,fields({state:"pending",type,cursor:"",created:timestamp,sent:0,failed:0}))
 ];
}
export async function commitFirestore(DATABASE,access,writes){
 const response=await fetch(DATABASE+":commit",{method:"POST",headers:{Authorization:"Bearer "+access,"content-type":"application/json"},body:JSON.stringify({writes})});
 if(response.ok)return true;
 const failure=await response.json().catch(()=>null);
 if([409,412].includes(response.status)||["ALREADY_EXISTS","ABORTED","FAILED_PRECONDITION"].includes(failure?.error?.status))return false;
 throw Error("Notification database commit failed ("+response.status+")");
}
// Queue priority ages out after 15 minutes so routine notices cannot starve.
export function queueOrder(a,b,now=Date.now()){
 const score=j=>now-Date.parse(j.created)>=900000?0:["connectMessage","workflowNotice","needChange","lastMinuteVacancies"].includes(j.type)?1:2;
 return score(a)-score(b)||String(a.created).localeCompare(String(b.created));
}
export function queueBatch(tokens,job,limit=10){
 const retry=new Set(job.retryTokens||[]);
 return [...tokens.filter(t=>retry.has(t)),...tokens.filter(t=>t>String(job.cursor||"")&&!retry.has(t))].slice(0,limit);
}
export async function dispatchQueuedNotice(access,q,cfg,api){
 if(!q||data(q).state!=="pending"||Date.parse(data(q).retryAfter||"")>Date.now())return;
 const {DATABASE,optionalDoc,queryDocs,eligibleTokens,sendOne}=api;
 const get=path=>optionalDoc(access,path);
 const query=(collectionId,where)=>queryDocs(access,{from:[{collectionId}],where});
 const commit=writes=>commitFirestore(DATABASE,access,writes);
 const patch=(path,obj,doc)=>({update:{name:DATABASE.split("/v1/")[1]+"/"+path,fields:fields(obj)},
  updateMask:{fieldPaths:Object.keys(obj)},currentDocument:{updateTime:doc.updateTime}});
  const id=idOf(q),job=data(q),notice=await get("notifications/"+id),n=data(notice);
  const alwaysSend=job.type==="connectMessage"||job.type==="facebookPost"||job.type==="needChange"||job.type==="workflowNotice";
  if(!notice||n.active!==true||(!alwaysSend&&!cfg[job.type])){await commit([patch("automationOutbox/"+id,{state:"cancelled"},q)]);return;}
  const liveCfg=settings(data(await get("automationSettings/current")));
  if(!liveCfg.phoneDelivery){await commit([patch("automationOutbox/"+id,{state:"suppressed"},q)]);return;}
  const hour=central(new Date()).hour;
  if(liveCfg.quietHours&&(liveCfg.quietStart<liveCfg.quietEnd?hour>=liveCfg.quietStart&&hour<liveCfg.quietEnd:hour>=liveCfg.quietStart||hour<liveCfg.quietEnd)&&!(n.urgent===true&&hour>=7&&hour<8))return;
  let recipients=n.recipientIds||[];
  if(job.type==="connectMessage"&&n.groupId){const group=data(await get("contactGroups/"+n.groupId));recipients=recipients.filter(uid=>group.memberIds?.includes(uid));}
  if(n.audience==="prayer-review"){const users=map(await query("users",filter("status","approved")));const eligible=prayerRecipients(users);recipients=recipients.filter(id=>eligible.includes(id));}
  const tokens=await eligibleTokens(access,n.audience==="members"?"members":"targeted",new Set(recipients),notice,job.type);
  const batch=queueBatch(tokens,job),retrySet=new Set(job.retryTokens||[]),cursor=batch.reduce((max,t)=>t>max?t:max,job.cursor||"");
  const path="automationOutbox/"+id;
  if(!await commit([patch(path,{state:"sending",cursor,attemptedAt:new Date().toISOString()},q)]))return;
  let sent=0,failed=0;const retryTokens=tokens.filter(t=>retrySet.has(t)&&!batch.includes(t)),attempts=job.retryAttempts||0;
  for(let i=0;i<batch.length;i+=5){const slice=batch.slice(i,i+5);const result=await Promise.all(slice.map(t=>sendOne(access,t,notice,id,true)));result.forEach((v,j)=>{if(v===true||v==="accepted")sent++;else if(v==="retry"&&attempts<3)retryTokens.push(slice[j]);else failed++;});}
  const more=tokens.some(t=>t>cursor),pending=more||retryTokens.length>0,claimed=await get(path);
  await commit([patch(path,{state:pending?"pending":"done",sent:(job.sent||0)+sent,failed:(job.failed||0)+failed,retryTokens,retryAttempts:retryTokens.length?attempts+1:0,retryAfter:retryTokens.length&&!more?new Date(Date.now()+60000).toISOString():"",lastAttemptAt:new Date().toISOString(),...(pending?{}:{completedAt:new Date().toISOString()})},claimed)]);
  console.log("PMBC automation dispatch",id,sent,failed,retryTokens.length);
}
export async function scheduledAutomations(controller,env,api){
 const {serviceAccess,firestore,optionalDoc,queryDocs,eligibleTokens,sendOne,DATABASE}=api;
 const now=new Date(controller.scheduledTime),clock=central(now);
 const access=await serviceAccess(env);
 const get=path=>optionalDoc(access,path);
 const cfg=settings(data(await get("automationSettings/current")));
 const query=async (path,where)=>{const bits=path.split("/"),collectionId=bits.pop(),parent=bits.length?"/"+bits.join("/"):"";if(!parent)return queryDocs(access,{from:[{collectionId}],...(where?{where}:{})});const result=await firestore(DATABASE+parent+":runQuery",access,"POST",{structuredQuery:{from:[{collectionId}],...(where?{where}:{})}});return result.flatMap(x=>x.document?[x.document]:[]);};
 const root=DATABASE.split("/v1/")[1].replace(/\/documents$/,"");
 const docName=path=>root+"/documents/"+path;
 const commit=async writes=>{const response=await fetch(DATABASE+":commit",{method:"POST",headers:{Authorization:"Bearer "+access,"content-type":"application/json"},body:JSON.stringify({writes})});if(response.status===409||response.status===412)return false;if(!response.ok)throw Error("Automation database commit failed ("+response.status+")");return true;};
 const newDoc=(path,obj)=>({update:{name:docName(path),fields:fields(obj)},currentDocument:{exists:false}});
 const patch=(path,obj,doc)=>({update:{name:docName(path),fields:fields(obj)},updateMask:{fieldPaths:Object.keys(obj)},currentDocument:{updateTime:doc.updateTime}});
 // Atomic inbox + delivery queue: duplicate cron invocations cannot create duplicate notices.
 async function publish(type,key,title,body,kind,linkTab,recipientIds,audience="targeted",linkRoute=""){
  const id="auto-"+type+"-"+key,recipients=uniq(recipientIds||[]);
  if(audience!=="members"&&!recipients.length)return;
  const notice={title,body:body.slice(0,500),kind,linkTab,...(type==="lastMinuteVacancies"?{urgent:true}:{}),...(linkRoute?{linkRoute}:{}),audience,active:true,createdBy:"system",...(audience==="members"?{}:{recipientIds:recipients})};
  const write=newDoc("notifications/"+id,notice);write.update.fields.createdAt={timestampValue:now.toISOString()};
  await commit([write,newDoc("automationOutbox/"+id,{state:"pending",type,cursor:"",created:now.toISOString(),sent:0,failed:0})]);
 }
 // Two bounded batches per minute; each makes at most ten FCM calls.
 async function dispatch(){const pending=await query("automationOutbox",filter("state","pending"));const ready=pending.filter(d=>!(Date.parse(data(d).retryAfter||"")>Date.now())).sort((a,b)=>queueOrder(data(a),data(b)));for(const q of ready.slice(0,2)){try{await dispatchQueuedNotice(access,q,cfg,api);}catch(e){console.warn("Queue item deferred",idOf(q));}}}
 // Plan at 9am Central; other quarter-hours deliver the saved queue.
 const early=cfg.lastMinuteVacancies&&now.getUTCMinutes()===0&&((clock.day==="Sunday"&&clock.hour===7)||(clock.day==="Wednesday"&&clock.hour===8));
 if(!early&&(clock.hour!==9||now.getUTCMinutes()!==0)){await dispatch();return;}
 const date=clock.date,users=map(await query("users",filter("status","approved")));
 const approved=[...users.keys()],isApproved=id=>users.has(id);
 const prefs=(cfg.nursery||cfg.churchNeeds)?map(await query("volunteerAlertPreferences")):new Map();
 if(early){
  const weekday=clock.day==="Sunday"?0:3;
  const [template,regular,week]=await Promise.all([query("sundayTemplate").then(map),query("sundayRoles").then(map),query("sundayWeeks/"+date+"/roles").then(map)]);
  const openings=activeRoles(template,date,weekday).filter(p=>isOpen(regular.get(p.id),week.get(p.id)));
  const adminIds=[...users].filter(([,u])=>u.role==="admin"||u.pagePermissions?.includes("worship")).map(([id])=>id);
  if(openings.length)await publish("lastMinuteVacancies",date,"Serving coverage needed today",bodyText([openings.length+" positions remain open today.",...openings.map(p=>p.label),"Open Serve to arrange coverage."]),"serve","serve",adminIds);
  const q=await get("automationOutbox/auto-lastMinuteVacancies-"+date);if(q)await dispatchQueuedNotice(access,q,cfg,api);return;
 }
 if(cfg.businessReminders){
  const events=(await query("events",filter("active",true))).map(d=>({id:idOf(d),...data(d)}));
  for(const e of events.filter(e=>/\bbusiness\s+meeting\b/i.test(e.title||"")&&[plus(date,1),plus(date,7)].includes(String(e.startsAt||"").slice(0,10))).slice(0,10)){
   const leaders=[...users].filter(([,u])=>u.role==="admin"||u.pagePermissions?.includes("business")).map(([id])=>id);
   const tomorrow=String(e.startsAt).slice(0,10)===plus(date,1);
   await publish("businessReminders",e.id+"-"+date,tomorrow?"Business meeting tomorrow":"Business meeting preparation",tomorrow?"A business meeting is on tomorrow's church calendar. Open Calendar for details.":"A business meeting is one week away. Review the agenda and preparation in Providence.","general",tomorrow?"calendar":"business",tomorrow?approved:leaders);
  }
 }
 const availabilityDay=cfg.availability&&(clock.day===cfg.sundayReminder||clock.day===cfg.wednesdayReminder);
 const digestDay=cfg.weeklyDigest&&clock.day===cfg.digestDay;
 if(availabilityDay||digestDay){
  const [template,regular]=await Promise.all([query("sundayTemplate").then(map),query("sundayRoles").then(map)]);
  for(const [weekday,day,label] of [[0,cfg.sundayReminder,"Sunday"],[3,cfg.wednesdayReminder,"Wednesday"]]){
   if(!cfg.availability||clock.day!==day)continue;
   const serviceDate=next(date,weekday),week=map(await query("sundayWeeks/"+serviceDate+"/roles"));
   const recipients=activeRoles(template,serviceDate,weekday).filter(p=>scheduledRegular(regular.get(p.id),week.get(p.id))).map(p=>regular.get(p.id).uid).filter(isApproved);
   await publish("availability",serviceDate,label+" role reminder","Your regular role is scheduled for "+label+" "+serviceDate+". No confirmation is needed. If you cannot serve, report the absence in My Providence.","serve","account",recipients,"targeted","account");
  }
  if(digestDay){
   const end=plus(date,7),sun=next(date,0),wed=next(date,3);
   const [sw,ww,events,announcements,needs,bulletin,nursery]=await Promise.all([query("sundayWeeks/"+sun+"/roles").then(map),query("sundayWeeks/"+wed+"/roles").then(map),query("events",filter("active",true)),query("announcements",filter("active",true)),query("helpRequests",filter("status","open")),get("churchBulletins/current"),get("nurseryMonths/"+sun.slice(0,7))]);
   const openings=activeRoles(template,sun,0).filter(p=>isOpen(regular.get(p.id),sw.get(p.id))).length+activeRoles(template,wed,3).filter(p=>isOpen(regular.get(p.id),ww.get(p.id))).length;
   const nd=data(nursery),nurseryOpen=monthlySlots(sun.slice(0,7)).filter(k=>nurserySignupOpen(nd,k)&&k.slice(0,10)>=date&&k.slice(0,10)<end&&!nd.slots?.[k]?.uid).length;
   const e=events.map(data).filter(v=>v.startsAt>=date&&v.startsAt<end).sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
   const a=announcements.map(data).filter(v=>v.expiresOn>=date);
   const b=data(bulletin);
   const body=bodyText(["Sunday "+sun+" • Wednesday "+wed,openings+" worship positions open; "+nurseryOpen+" nursery/CC spots open; "+needs.length+" church needs.",b.published&&b.date>=date&&b.date<end?"Sunday bulletin available.":"",...e.slice(0,2).map(v=>v.startsAt.slice(5,10)+" "+v.title),...a.slice(0,2).map(v=>v.title),"Open Providence for details."]);
   await publish("weeklyDigest",date,"This week at Providence",body,"general","home",[],"members","calendar");
  }
 }
 if(cfg.nursery){
  const month=nextMonth(date),current=date.slice(0,7),path="nurseryMonths/"+month;
  let record=await get(path);
  // A missing next-month document is opened automatically. Existing drafts or closures are respected.
  if(!record){await commit([newDoc(path,{published:true,slots:{},allowedSlots:monthlySlots(month)})]);record=await get(path);}
  {const currentSchedule=data(record),open=monthlySlots(month).filter(k=>nurserySignupOpen(currentSchedule,k)&&!currentSchedule.slots?.[k]?.uid);if(open.length)await publish("nursery",month,"Nursery & Children's Church signup","A signup you follow has open spots for "+month+". Choose an available Sunday.","serve","serve",nurseryAlertRecipients(users,prefs,open),"targeted",nurseryRoute(month));}
  if(clock.day==="Thursday"){const cur=data(await get("nurseryMonths/"+current));const open=monthlySlots(current).filter(k=>nurserySignupOpen(cur,k)&&k.slice(0,10)>=date&&k.slice(0,10)<=plus(date,7)&&!cur.slots?.[k]?.uid);if(open.length)await publish("nursery",date,"Nursery / Children's Church volunteers needed","A signup you follow has an upcoming opening. Open Serve to choose a date.","serve","serve",nurseryAlertRecipients(users,prefs,open),"targeted",nurseryRoute(current));}
 }
 if(cfg.churchNeeds){const eventMap=map(await query("events",filter("active",true)));const needs=(await query("helpRequests",filter("status","open"))).map(data).filter(n=>needStatus(n,eventMap.get(n.eventId),now)==="open");await publish("churchNeeds",date,"New Church Needs","New requests match your volunteer alert preferences. Open Church Needs to see how you can help.","serve","serve",needsAlertRecipients(users,prefs,needs,now.getTime()),"targeted","serve?section=needs");}
 // Only explicitly designated Prayer page administrators; no fallback to general admins.
 // Delegated page administrators may review member-visible prayers only.
 if(cfg.prayerFollowup&&clock.day==="Monday"){
  const recipients=prayerRecipients(users);
  if(recipients.length){const prayers=await query("prayers",filter("status","active"));if(prayers.some(p=>stalePrayer(data(p),now.getTime(),cfg.prayerReviewDays)))await publish("prayerFollowup",date,"Prayer page review","Some active member-visible prayer requests have not been updated recently. Please review the Prayer page when you can.","prayer","prayer",recipients,"prayer-review");}
 }
}
