import {queuedNoticeWrites} from "./automations.js";

const fail = (status,message) => Object.assign(new Error(message),{status});
const stringField = stringValue => ({stringValue});
const userId = id => typeof id==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
const groupId = id => typeof id==="string"&&/^[A-Za-z0-9_-]{1,160}$/.test(id);
const value = (record,key) => record?.fields?.[key]?.stringValue;
const membersOf = (record,key) => (record?.fields?.[key]?.arrayValue?.values||[]).map(item=>item.stringValue);

export async function saveConnectMessage(access,uid,input,{DATABASE,optionalDoc,commit}) {
  const {id,kind,peer,threadId} = input;
  const text = typeof input.text==="string"?input.text.trim():"";
  const announcement = input.announcement===true;
  if (typeof id!=="string"||!/^[A-Za-z0-9]{20}$/.test(id)||!["direct","group"].includes(kind)
      || !text||text.length>2000||!userId(uid)) throw fail(400,"Invalid message.");
  let root, members, recipients, group;
  if (kind==="direct") {
    if (!userId(peer)||peer===uid) throw fail(400,"Choose an approved member.");
    const recipient = await optionalDoc(access,"users/"+peer);
    if (value(recipient,"status")!=="approved") throw fail(403,"The member no longer has access.");
    members = [uid,peer].sort();
    root = "connectDirect/"+members.join("~");
    recipients = [peer];
  } else {
    if (!groupId(threadId)||announcement) throw fail(400,"Choose a group conversation.");
    group = threadId;
    const record = await optionalDoc(access,"contactGroups/"+group);
    const groupMembers = membersOf(record,"memberIds");
    if (!groupMembers.includes(uid)) throw fail(403,"You no longer have access to this group.");
    recipients = [...new Set(groupMembers)].filter(member=>userId(member)&&member!==uid);
    root = "connectGroups/"+group;
  }

  const now = new Date();
  const docName = path=>DATABASE.split("/v1/")[1]+"/"+path;
  const path = root+"/messages/"+id;
  const noticeId = "connect-"+id;
  const thread = kind+"-"+root.split("/").at(-1);
  const writes = [{
    update:{name:docName(root),fields:{
      lastMessageId:stringField(id),lastSender:stringField(uid),
      ...(members?{members:{arrayValue:{values:members.map(stringField)}}}:{})
    }},
    updateTransforms:[{fieldPath:"lastAt",setToServerValue:"REQUEST_TIME"}]
  },{
    update:{name:docName(path),fields:{
      sender:stringField(uid),text:stringField(text),...(announcement?{kind:stringField("announcement")}:{})
    }},
    currentDocument:{exists:false},
    updateTransforms:[{fieldPath:"sentAt",setToServerValue:"REQUEST_TIME"}]
  }];
  if (recipients.length) writes.push(...queuedNoticeWrites(docName,noticeId,{
    title:announcement?"New Connect announcement":"New Connect message",
    body:"Open Providence to read it.",kind:"connect",audience:"connect",recipientIds:recipients,
    linkTab:"connect",linkRoute:"connect?thread="+thread,active:true,createdBy:"system",
    ...(group?{groupId:group}:{})
  },"connectMessage",now));
  if (!await commit(DATABASE,access,writes)) {
    const existing = await optionalDoc(access,path);
    if (value(existing,"sender")!==uid||value(existing,"text")!==text||
        (value(existing,"kind")==="announcement")!==announcement) throw fail(409,"The message could not be saved. Retry it.");
    return {noticeId:recipients.length?noticeId:null,duplicate:true};
  }
  return {noticeId:recipients.length?noticeId:null};
}
