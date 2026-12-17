import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {randomUUID} from "node:crypto";
import {validDate,weekday,roleId,rosterRoute,nurseryRoute} from "../church-workflows.js";
import {allowed} from "../ministry-permissions.js";
import {monthlySlots} from "../automation-config.js";
const source=readFileSync(new URL("./worker.js",import.meta.url),"utf8");
const from=source.indexOf("/* Verified administrative workflows"),to=source.indexOf("export default{",from);
assert.ok(from>=0&&to>from,"workflow helpers exist");
const str=stringValue=>({stringValue}),bool=booleanValue=>({booleanValue});
const arr=a=>({arrayValue:{values:a.map(str)}});
const prefix="projects/providence-2/databases/(default)/documents/";
const doc=(path,fields)=>({name:prefix+path,fields,updateTime:"2026-12-12T18:00:00Z"});
const account=(id,role="member",pagePermissions=[])=>doc("users/"+id,{displayName:str(id),status:str("approved"),role:str(role),pagePermissions:arr(pagePermissions)});
const slot="2027-01-03_cc",key=slot+"_volunteer";
function harness(initial={}){
 const store=new Map(Object.entries(initial)),commits=[];
 const field=(d,k)=>d?.fields?.[k]?.stringValue??d?.fields?.[k]?.booleanValue??null;
 const strings=(d,k)=>(d?.fields?.[k]?.arrayValue?.values||[]).map(v=>v.stringValue);
 const workerAllowed=(p,k)=>allowed({role:field(p,"role"),status:field(p,"status"),pagePermissions:strings(p,"pagePermissions")},k);
 const context=vm.createContext({DATABASE:"https://firestore.googleapis.com/v1/"+prefix.slice(0,-1),field,strings,workerAllowed,validDate,weekday,roleId,monthlySlots,rosterRoles:{adult:"Adult Sunday School",piano:"Piano Player","wed-teacher":"Wednesday Teacher"},rosterRoute,nurseryRoute,central:()=>({date:"2026-12-12"}),crypto:{randomUUID},deny:(m,status=403)=>Object.assign(Error(m),{status}),
 optionalDoc:async(_,p)=>store.get(p)||null,
 queryDocs:async(_,q)=>{const c=q.from[0].collectionId;const filter=q.where?.fieldFilter;return [...store.entries()].filter(([path,d])=>path.split("/").length===2&&path.startsWith(c+"/")&&(!filter||field(d,filter.field.fieldPath)===filter.value.stringValue)).map(([,d])=>d);},
 commitFirestore:async(_,__,writes)=>{commits.push(writes);return true;},
 queuedNoticeWrites:(name,id,notice,type)=>[{update:{name:name("notifications/"+id),fields:{notice,type}},currentDocument:{exists:false}},{update:{name:name("automationOutbox/"+id),fields:{type}},currentDocument:{exists:false}}]});
 vm.runInContext(source.slice(from,to)+"\nglobalThis.api={provWorkflowEvent,provNurseryRequests,provOverview,coverageAction};",context);
 return {api:context.api,commits,store};
}
const admins={"users/admin":account("admin","admin"),"users/cc-admin":account("cc-admin","member",["cc"]),"users/needs-admin":account("needs-admin","member",["needs"]),"users/prayer-admin":account("prayer-admin","member",["prayer"]),"users/volunteer":account("volunteer")};
const schedule=doc("nurseryMonths/2027-01",{published:bool(true),allowedSlots:arr([slot]),slots:{mapValue:{fields:{}}}});
const pending=doc("nurseryRequests/"+key,{uid:str("volunteer"),name:str("Volunteer"),slot:str(slot),status:str("pending")});
test("new need alerts only full and relevant delegated admins; forged author rejected",async()=>{
 const h=harness({...admins,"helpRequests/need1":doc("helpRequests/need1",{authorId:str("volunteer"),status:str("open")})});
 await assert.rejects(h.api.provWorkflowEvent("access","cc-admin",admins["users/cc-admin"],{type:"need-created",id:"need1"}),/Only the author/);
 const r=await h.api.provWorkflowEvent("access","volunteer",admins["users/volunteer"],{type:"need-created",id:"need1"});
 assert.equal(r.queued,true);
 const notice=h.commits[0][0].update.fields.notice;
 assert.deepEqual([...notice.recipientIds].sort(),["admin","needs-admin"]);assert.equal(notice.linkRoute,"serve?section=needs&need=need1");
});
test("leadership-only prayer request does not alert delegated prayer admin",async()=>{
 const h=harness({...admins,"prayers/prayer1":doc("prayers/prayer1",{authorId:str("volunteer"),status:str("active"),visibility:str("leadership")})});
 await h.api.provWorkflowEvent("access","volunteer",admins["users/volunteer"],{type:"prayer-created",id:"prayer1"});
 const notice=h.commits[0][0].update.fields.notice;assert.deepEqual([...notice.recipientIds],["admin"]);assert.ok(!notice.body.includes("volunteer"));
});
test("nursery request creates pending row plus inbox and outbox in one commit",async()=>{
 const h=harness({...admins,"nurseryMonths/2027-01":schedule});
 const r=await h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot});
 assert.equal(r.queued,true);assert.equal(h.commits.length,1);assert.equal(h.commits[0].length,3);
 assert.equal(h.commits[0][0].update.fields.status.stringValue,"pending");
 const notice=h.commits[0][1].update.fields.notice;assert.deepEqual([...notice.recipientIds].sort(),["admin","cc-admin"]);
});
test("only authorized admin approves and schedule changes atomically with decision",async()=>{
 const h=harness({...admins,"nurseryMonths/2027-01":schedule,["nurseryRequests/"+key]:pending});
 await assert.rejects(h.api.provNurseryRequests("access","needs-admin",admins["users/needs-admin"],{action:"approve",id:key}),/permission/);
 await assert.rejects(h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"approve",id:key}),/permission/);
 const r=await h.api.provNurseryRequests("access","cc-admin",admins["users/cc-admin"],{action:"approve",id:key});
 assert.equal(r.queued,true);const writes=h.commits[0];assert.equal(writes.length,4);
 assert.equal(writes[0].update.fields.status.stringValue,"approved");
 assert.equal(writes[1].update.fields.slots.mapValue.fields[slot].mapValue.fields.uid.stringValue,"volunteer");
 assert.equal(writes[1].currentDocument.updateTime,schedule.updateTime);
 assert.deepEqual([...writes[2].update.fields.notice.recipientIds],["volunteer"]);
});
test("occupied slots cannot be approved a second time",async()=>{
 const occupied=doc("nurseryMonths/2027-01",{...schedule.fields,slots:{mapValue:{fields:{[slot]:{mapValue:{fields:{uid:str("another")}}}}}}});
 const h=harness({...admins,"nurseryMonths/2027-01":occupied,["nurseryRequests/"+key]:pending});
 await assert.rejects(h.api.provNurseryRequests("access","admin",admins["users/admin"],{action:"approve",id:key}),/no longer open/);
 assert.equal(h.commits.length,0);
});
test("delegated approval center exposes only authorized ministry requests",async()=>{
 const h=harness({...admins,["nurseryRequests/"+key]:pending});
 const result=await h.api.provOverview("access",admins["users/cc-admin"]);
 assert.deepEqual([...result.sections.map(s=>s.label)],["Nursery & Children’s Church"]);
 assert.equal(result.sections[0].items[0].id,key);
 await assert.rejects(h.api.provOverview("access",admins["users/volunteer"]),/Administrator access required/);
});

test("published legacy slots with missing allowedSlots or empty assignment are requestable and repaired on approval",async()=>{
 const legacy=doc("nurseryMonths/2027-01",{published:bool(true),allowedSlots:arr([]),slots:{mapValue:{fields:{[slot]:{mapValue:{fields:{uid:str(""),name:str("")}}}}}}});
 const h=harness({...admins,"nurseryMonths/2027-01":legacy,["nurseryRequests/"+key]:pending});
 const fresh=harness({...admins,"nurseryMonths/2027-01":legacy});
 assert.equal((await fresh.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot})).saved,true);
 await h.api.provNurseryRequests("access","cc-admin",admins["users/cc-admin"],{action:"approve",id:key});
 const saved=h.commits[0][1].update.fields;
 assert.ok(saved.allowedSlots.arrayValue.values.some(v=>v.stringValue===slot));
 assert.equal(saved.slots.mapValue.fields[slot].mapValue.fields.uid.stringValue,"volunteer");
});
test("unpublished months and invalid CC dates cannot be requested",async()=>{
 const h=harness({...admins,"nurseryMonths/2027-01":doc("nurseryMonths/2027-01",{published:bool(false)})});
 await assert.rejects(h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot}),/not open/);
 await assert.rejects(h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot:"2027-01-10_cc"}),/upcoming slot/);
});
test("member can see own request history, never another member's history",async()=>{
 const other=doc("nurseryRequests/other",{uid:str("admin"),slot:str(slot),status:str("pending")});
 const declined=doc("nurseryRequests/declined",{uid:str("volunteer"),slot:str("2027-01-10_nursery"),status:str("declined")});
 const h=harness({...admins,["nurseryRequests/"+key]:pending,"nurseryRequests/other":other,"nurseryRequests/declined":declined});
 const v=await h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"list"});
 assert.equal(v.requests.length,1);assert.equal(v.history.length,2);assert.ok(v.history.some(x=>x.status==="declined"));
});

test("regular member reports absence, interested members and worship admins receive alert, no automatic coverage",async()=>{
 const reg=doc("sundayRoles/adult",{uid:str("volunteer"),name:str("Volunteer")});
 const h=harness({...admins,"sundayRoles/adult":reg,"substitutePreferences/cc-admin":doc("substitutePreferences/cc-admin",{roles:arr(["adult"])})});
 const result=await h.api.coverageAction("access","volunteer",admins["users/volunteer"],{action:"absent",date:"2026-12-20",role:"adult"});
 assert.equal(result.queued,true);const writes=h.commits[0];assert.equal(writes[1].update.fields.unavailable.booleanValue,true);assert.equal(writes[1].update.fields.substituteUid.stringValue,"");assert.deepEqual([...writes[2].update.fields.notice.recipientIds].sort(),["admin","cc-admin"]);
});
test("offer requires approval, and approval cannot be performed by volunteer",async()=>{
 const date="2026-12-20",role="adult",reg=doc("sundayRoles/adult",{uid:str("admin")}),week=doc("sundayWeeks/"+date+"/roles/adult",{unavailable:bool(true),substituteUid:str(""),substituteName:str("")}),request=doc("sundayRequests/"+date+"_adult_volunteer",{uid:str("volunteer"),role:str(role),date:str(date),status:str("pending")});
 const initial={...admins,"sundayRoles/adult":reg,["sundayWeeks/"+date+"/roles/adult"]:week};
 const h=harness(initial);
 const offered=await h.api.coverageAction("access","volunteer",admins["users/volunteer"],{action:"offer",date,role});
 assert.equal(offered.queued,true);assert.equal(h.commits[0][2].update.fields.status.stringValue,"pending");
 const k=harness({...initial,["sundayRequests/"+date+"_adult_volunteer"]:request});
 await assert.rejects(k.api.coverageAction("access","volunteer",admins["users/volunteer"],{action:"approve",date,role,target:"volunteer"}),/administrator/);
 await k.api.coverageAction("access","admin",admins["users/admin"],{action:"approve",date,role,target:"volunteer"});
 assert.equal(k.commits[0][1].update.fields.substituteUid.stringValue,"volunteer");assert.equal(k.commits[0][2].update.fields.status.stringValue,"approved");
});

test("delegated CC administrator opens only CC, preserving other assignments",async()=>{
 const existing=doc("nurseryMonths/2027-01",{published:bool(false),allowedSlots:arr([slot]),slots:{mapValue:{fields:{}}}});
 const h=harness({...admins,"nurseryMonths/2027-01":existing});
 await assert.rejects(h.api.provNurseryRequests("access","cc-admin",admins["users/cc-admin"],{action:"open-signups",month:"2027-01",scope:"nursery"}),/Ministry permission/);
 await h.api.provNurseryRequests("access","cc-admin",admins["users/cc-admin"],{action:"open-signups",month:"2027-01",scope:"cc"});
 const fields=h.commits[0][0].update.fields;
 assert.equal(fields.published.booleanValue,false);
 assert.deepEqual(Array.from(fields.publishedScopes.arrayValue.values,v=>v.stringValue),["cc"]);
 const partial=doc("nurseryMonths/2027-01",fields);
 const h2=harness({...admins,"nurseryMonths/2027-01":partial});
 await assert.rejects(h2.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot:"2027-01-03_nursery"}),/not open/);
 assert.equal((await h2.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"request",slot})).queued,true);
 await h2.api.provNurseryRequests("access","admin",admins["users/admin"],{action:"open-signups",month:"2027-01",scope:"nursery"});
 const both=h2.commits[1][0].update.fields;
 assert.equal(both.published.booleanValue,true);assert.equal("publishedScopes" in both,false);
});
test("regular members cannot claim partial signup directly or cancel another member",async()=>{
 const partial=doc("nurseryMonths/2027-01",{published:bool(false),publishedScopes:arr(["cc"]),allowedSlots:arr([slot]),slots:{mapValue:{fields:{}}}});
 const h=harness({...admins,"nurseryMonths/2027-01":partial});
 await assert.rejects(h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"claim",slot}),/approval/);
 await assert.rejects(h.api.provNurseryRequests("access","volunteer",admins["users/volunteer"],{action:"cancel",slot}),/assigned member/);
});
