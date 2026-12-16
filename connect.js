import {mountGroupRequests} from "./group-requests.js?v=236";
import {db} from "./firebase.js";
import {PUSH_SENDER_URL} from "./push-sender-config.js";
import {
  collection, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, setDoc, startAfter, where
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({
  "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"
}[char]));
const PAGE_SIZE = 25;
const MAX_LOADED_MESSAGES = 100;
const INBOX_PAGE = 25;
const MAX_RECIPIENTS = 25; // Manual selection limit; administrators may select the full approved roster.
const icons = {
  search:'<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15 15 4.3 4.3"/>',
  compose:'<path d="M12 5H5v14h14v-7M10 14l.7-3.3L17 4.4a1.7 1.7 0 0 1 2.4 2.4L13 13z"/>',
  announcement:'<path d="M4 10v4h4l8 4V6l-8 4H4zm4 4 2 5m9-9 2-2m-2 6 2 2"/>',
  conversation:'<path d="M19 11a7 5 0 0 1-7 5H7l-3 3v-5a5 5 0 0 1 1-7 7 5 0 0 1 14 4Z"/><path d="M8 11h.1m3.9 0h.1m3.9 0h.1"/>',
  close:'<path d="m6 6 12 12M6 18 18 6"/>'
};
const icon = name => '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[name]+'</svg>';
function initials(name) {
  return name.trim().split(/\s+/).slice(0,2).map(word=>Array.from(word)[0]||"").join("").toLocaleUpperCase()||"?";
}
const inboxDate = new Intl.DateTimeFormat(undefined,{month:"short",day:"numeric"});
const todayTime = new Intl.DateTimeFormat(undefined,{hour:"numeric",minute:"2-digit"});
function stamp(timestamp) {
  if (!timestamp) return "";
  const date=timestamp.toDate();
  return (date.toDateString()===new Date().toDateString()?todayTime:inboxDate).format(date);
}
const MAX_TEXT = 2000;
const millis = value => value?.toMillis?.() || 0;
const dateFormat = new Intl.DateTimeFormat(undefined, {
  month:"short", day:"numeric", hour:"numeric", minute:"2-digit"
});
const dateLabel = timestamp => timestamp ? dateFormat.format(timestamp.toDate()) : "";
const sorted = (a,b) => a.name.localeCompare(b.name);
const pair = (first,second) => [first,second].sort();

async function roster(user, signal) {
  const response = await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/connect-roster", {
    method:"POST", signal,
    headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},
    body:"{}"
  });
  if (!response.ok) throw Error("Could not load members and groups.");
  return response.json();
}

export function mountConnect(root, user, profile) {
  if (!root) return () => {};
  if (!user || profile?.status !== "approved") {
    root.innerHTML = '<h1>Connect</h1><p class="notice">'+(user
      ? 'Your membership must be approved before you can send messages.'
      : 'Sign in to message church members and groups.')+
      '</p><a class="button outline" href="#account">'+(user?'View membership status':'Sign in')+'</a>';
    return () => {};
  }

  const uid = user.uid;
  const request = new AbortController();
  const pendingSends = new Map();
  let linkedThread = new URLSearchParams(location.hash.split("?")[1]).get("thread");
  let linkedDeacon = new URLSearchParams(location.hash.split("?")[1]||"").get("deacon")==="1";
  let linkedPeer = new URLSearchParams(location.hash.split("?")[1]).get("peer");
  const listeners = [];
  const people = new Map(), groups = new Map(), direct = new Map(), groupActivity = new Map();
  const receipts = new Map(), savingReceipts = new Map();
  let loading = true, rosterFailed = false, inboxFailed = false;
  let current = null, stopMessages = null;
  let filter = new URLSearchParams(location.hash.split("?")[1]||"").get("filter")==="group"?"group":"all", composeMode = "", active = true, visibleCount = INBOX_PAGE;
  let announcementBusy = false, allAnnouncement = false;
  const canBroadcastAll = profile.role === "admin";
  const allPeers = () => [...people.keys()].filter(id=>id!==uid);
  const selected = new Set(), previews = new Map();
  let messages = [], listening = false, sentBusy = false, threadVersion = 0;
  let hasOlder=false, previousTop=0, restoringHistory=false;
  let messageDocs=[], latestDocs=[], latestHasOlder=false, historyMode=false, loadingOlder=false, historyEpoch=0;

  root.innerHTML = `
    <section data-connect-inbox aria-label="Message inbox">
      <div class="connect-heading">
        <h1>Messages</h1>
        <button type="button" class="connect-icon" data-connect-search aria-label="Search conversations" aria-controls="connect-inbox-search" aria-expanded="false">${icon("search")}</button>
      </div>
      <button type="button" class="deacon-contact-row" data-contact-deacon><span>Contact a Deacon</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></button>
      <div class="p285-connect-links"><a href="#directory">Member directory</a><a href="#staff">Staff &amp; leaders</a></div><div class="connect-filters" role="group" aria-label="Filter conversations">
        <button type="button" data-connect-filter="all" aria-pressed="true">Inbox</button>
        <button type="button" data-connect-filter="unread" aria-pressed="false">Unread</button>
        <button type="button" data-connect-filter="group" aria-pressed="false">Groups</button>
      </div>
      <input id="connect-inbox-search" class="field" type="search" aria-label="Search conversations" placeholder="Search conversations" maxlength="80" hidden>
      <p class="section-note" data-connect-delivery role="status" hidden></p>
      <div data-group-requests hidden></div><div class="connect-inbox-list" data-connect-list></div>
      <button type="button" class="button outline" data-connect-more hidden>More conversations</button>
      <div class="connect-action-bar"><button type="button" class="connect-new" data-connect-new aria-label="New message" title="New message">${icon("compose")}</button></div>
    </section>
    <section data-connect-thread hidden aria-label="Conversation"></section>
    <dialog class="connect-sheet" aria-labelledby="connect-sheet-title">
      <div class="connect-sheet-heading">
        <h2 id="connect-sheet-title" tabindex="-1">New message</h2>
        <button type="button" class="connect-icon" data-connect-dismiss aria-label="Close">${icon("close")}</button>
      </div>
      <div class="connect-sheet-body" data-connect-sheet-body></div>
    </dialog>`;
  const inbox = root.querySelector("[data-connect-inbox]");
  const list = root.querySelector("[data-connect-list]");
  const requestBox=root.querySelector("[data-group-requests]");const stopRequests=mountGroupRequests(requestBox,user,profile);
  const inboxSearch = root.querySelector("#connect-inbox-search");
  const thread = root.querySelector("[data-connect-thread]");
  const dialog = root.querySelector("dialog");
  const sheetTitle = dialog.querySelector("#connect-sheet-title");
  const sheetBody = dialog.querySelector("[data-connect-sheet-body]");
  // iOS standalone PWAs keep the layout viewport tall when the keyboard opens.
  // Position the sheet inside the visual viewport instead of behind the keyboard.
  const viewport=window.visualViewport;
  let sheetFrame=0;
  function fitSheet(){
    cancelAnimationFrame(sheetFrame);
    sheetFrame=requestAnimationFrame(()=>{
      if(!dialog.open)return;
      const height=viewport?.height||window.innerHeight, top=viewport?.offsetTop||0;
      const width=viewport?.width||window.innerWidth,left=viewport?.offsetLeft||0;
      dialog.style.setProperty("--sheet-top",top+"px");
      dialog.style.setProperty("--sheet-height",height+"px");
      dialog.style.setProperty("--sheet-width",width+"px");
      dialog.style.setProperty("--sheet-left",left+"px");
      dialog.classList.toggle("keyboard-visible",height<window.innerHeight-100);
    });
  }
  const sheetObserver=new MutationObserver(fitSheet);
  sheetObserver.observe(dialog,{attributes:true,attributeFilter:["open"]});
  viewport?.addEventListener("resize",fitSheet);
  viewport?.addEventListener("scroll",fitSheet);
  window.addEventListener("resize",fitSheet);
  dialog.addEventListener("focusin",fitSheet);
  dialog.addEventListener("focusout",fitSheet);

  const directQuery = query(collection(db,"connectDirect"),where("members","array-contains",uid));
  const readsCollection = collection(db,"users",uid,"connectReads");

  function inboxRows() {
    const groupRows = [...groups.values()].map(group=>({
      ...group, kind:"group", activity:groupActivity.get(group.id)
    }));
    const directRows = [...direct].map(([id,activity])=>{
      const peer = activity.members.find(member=>member!==uid);
      return {kind:"direct",id,peer,name:people.get(peer)?.name || "Church member",activity};
    });
    return [...directRows,...groupRows];
  }

  function rowKey(row) {
    return row.kind+"-"+row.id;
  }

  function isUnread(row) {
    return row.activity?.lastSender !== uid && millis(row.activity?.lastAt) > millis(receipts.get(rowKey(row)));
  }

  function loadPreview(row) {
    const id = row.activity?.lastMessageId;
    const key = rowKey(row);
    if (!id || previews.get(key)?.id === id) return;
    const entry = {id};
    previews.set(key,entry);
    getDoc(doc(parentRef(row),"messages",id)).then(record=>{
      if (!active || previews.get(key)!==entry) return;
      entry.message = record.data();
      const snippet = list.querySelector('[data-connect-open="'+CSS.escape(key)+'"] .connect-snippet');
      if (snippet) snippet.textContent = previewText(row,entry.message);
    }).catch(()=>{});
  }

  function previewText(row,message) {
    if (!message) return row.kind==="group"?"Group conversation":"";
    const prefix = message.kind==="announcement"?"Announcement: ":message.sender===uid?"You: ":"";
    return prefix+message.text;
  }

  function renderList() {
    requestBox.hidden=filter!=="group";
    const all = inboxRows();
    for (const button of root.querySelectorAll("[data-connect-filter]")) {
      const key = button.dataset.connectFilter;
      const count = key==="unread"?all.filter(isUnread).length:0;
      button.setAttribute("aria-pressed",String(key===filter));
      button.textContent = key==="all"?"Inbox":key==="group"?"Groups":count?"Unread ("+count+")":"Unread";
    }
    const needle = inboxSearch.hidden ? "" : inboxSearch.value.trim().toLocaleLowerCase();
    const rows = all.filter(row=>(filter!=="group"||row.kind==="group")
      && (filter!=="unread"||isUnread(row))
      && (filter!=="all"||row.activity||needle)
      && row.name.toLocaleLowerCase().includes(needle))
      .sort((a,b)=>millis(b.activity?.lastAt)-millis(a.activity?.lastAt)||sorted(a,b));
    const moreButton=inbox.querySelector("[data-connect-more]");moreButton.hidden=rows.length<=visibleCount;moreButton.style.display=moreButton.hidden?"none":"";
    if (!rows.length) {
      const empty = needle?"No matching conversations.":filter==="unread"?"You’re caught up.":filter==="group"
        ? (rosterFailed?"Groups could not load. Reopen Connect to retry.":"Your church groups will appear here.")
        : (inboxFailed?"Messages could not load. Reopen Connect to retry.":"Start a conversation using the compose button.");
      list.innerHTML = '<p class="connect-empty">'+(loading?"Loading conversations…":empty)+'</p>';
      return;
    }
    list.innerHTML = rows.slice(0,visibleCount).map(row=>{
      loadPreview(row);
      const unread = isUnread(row);
      const cached = previews.get(rowKey(row));
      const latest = cached?.id === row.activity?.lastMessageId ? cached?.message : null;
      const snippet = previewText(row,latest);
      return `<button type="button" class="connect-row ${unread?"connect-unread":""}" data-connect-open="${escape(rowKey(row))}">
        <span class="connect-avatar ${row.kind==="group"?"connect-avatar-group":""}" aria-hidden="true">${escape(initials(row.name))}</span>
        <span class="connect-row-copy"><strong>${escape(row.name)}</strong><span class="connect-snippet">${escape(snippet)}</span></span>
        <span class="connect-row-meta">${escape(stamp(row.activity?.lastAt))}${unread?'<span class="connect-unread-dot" aria-label="Unread"></span>':""}</span>
      </button>`;
    }).join("");
  }

  let deaconBusy=false;
  async function showDeacons(){
    if(deaconBusy||announcementBusy)return;
    composeMode="deacon";
    sheetTitle.textContent="Contact a Deacon";
    sheetBody.innerHTML='<p class="section-note">Loading deacons…</p>';
    if(!dialog.open)dialog.showModal();
    try{
      if(loading||rosterFailed)throw Error("Member list is unavailable. Reopen Connect and try again.");
      const snap=await getDocs(collection(db,"deaconDirectory"));
      if(!active||!dialog.open||composeMode!=="deacon")return;
      const ids=snap.docs.filter(d=>d.data().active===true&&d.id!==uid&&people.has(d.id)).map(d=>d.id).sort((a,b)=>people.get(a).name.localeCompare(people.get(b).name));
      if(!ids.length){sheetBody.innerHTML='<p class="section-note">No deacons are currently designated for app contact. Please contact the church directly.</p>';return;}
      sheetBody.innerHTML='<form class="deacon-contact-form stack"><p class="section-note">Reach out for guidance, assistance or a private conversation.</p><label>Who would you like to contact?<select class="field" name="recipient"><option value="any">One deacon (chosen for you)</option>'+ids.map(id=>'<option value="'+escape(id)+'">'+escape(people.get(id).name)+'</option>').join("")+(ids.length>1?'<option value="all">All designated deacons</option>':"")+'</select></label><label>Message<textarea class="field" name="message" rows="4" maxlength="1950" required placeholder="Share what you feel comfortable sharing…"></textarea></label><p class="section-note">Each selected deacon receives a separate private Connect message. Replies are one-to-one. Phone alerts may show a message preview.</p><button type="submit" class="button">Send private message</button><p role="status"></p></form>';
      const form=sheetBody.querySelector("form"),recipient=form.elements.recipient,input=form.elements.message,button=form.querySelector("button"),report=form.querySelector("[role=status]");let remaining=null,content="";
      form.addEventListener("submit",async e=>{
        e.preventDefault();e.stopPropagation();if(deaconBusy||!active)return;
        if(!remaining){
          const value=input.value.trim();if(!value)return;
          const fresh=await getDocs(collection(db,"deaconDirectory")).catch(()=>null);
          if(!fresh){report.textContent="Unable to verify current deacons. Try again.";return;}
          const eligible=fresh.docs.filter(d=>d.data().active===true&&ids.includes(d.id)).map(d=>d.id);
          const choice=recipient.value;remaining=choice==="all"?ids.filter(id=>eligible.includes(id)):choice==="any"?eligible.slice(0,1):eligible.includes(choice)?[choice]:[];
          if(!remaining.length){remaining=null;report.textContent="No selected deacon is currently available. Reopen this menu.";return;}
          if(!confirm("Send your private message to "+remaining.map(id=>people.get(id).name).join(", ")+"?")){remaining=null;return;}
          content="Deacon contact request:\n"+value;
        }
        deaconBusy=true;button.disabled=true;recipient.disabled=true;input.readOnly=true;dialog.querySelector("[data-connect-dismiss]").disabled=true;
        let sent=0;
        for(const peer of [...remaining]){
          try{await postMessage({kind:"direct",id:pair(uid,peer).join("~"),peer},content);remaining=remaining.filter(id=>id!==peer);sent++;}catch{}
        }
        deaconBusy=false;dialog.querySelector("[data-connect-dismiss]").disabled=false;
        if(!active)return;
        if(!remaining.length){dialog.close();const notice=inbox.querySelector("[data-connect-delivery]");notice.hidden=false;notice.textContent="Private message sent. Replies will appear in your inbox.";renderList();}
        else{report.textContent=sent+" sent this attempt. "+remaining.length+" unconfirmed. Retry remaining recipients only.";button.textContent="Retry remaining";button.disabled=false;}
      });
    }catch(e){if(active&&dialog.open&&composeMode==="deacon")sheetBody.textContent=e.message||"Unable to load deacons.";}
  }
  function showCompose() {
    selected.clear(); allAnnouncement=false;
    composeMode = "choose";
    sheetTitle.textContent = "New message";
    sheetBody.innerHTML = `
      <button type="button" class="connect-choice" data-connect-compose="announcement">
        <span class="connect-choice-icon">${icon("announcement")}</span>
        <span><strong>Announcement</strong><small>Send to several people privately. Replies stay one-to-one.</small></span>
      </button>
      <button type="button" class="connect-choice" data-connect-compose="conversation">
        <span class="connect-choice-icon">${icon("conversation")}</span>
        <span><strong>Conversation</strong><small>Message one person or chat with an existing group.</small></span>
      </button>`;
    if (!dialog.open) dialog.showModal();
    sheetTitle.focus();
  }

  function chooseRecipients(mode) {
    selected.clear(); allAnnouncement=false;
    composeMode = mode;
    sheetTitle.textContent = mode==="announcement"?"Announcement recipients":"Start a conversation";
    sheetBody.innerHTML = `<input class="field" data-connect-recipient-search type="search" aria-label="Find recipients" placeholder="Search members${mode==="conversation"?" and groups":""}" maxlength="80">
      ${mode==="announcement"&&canBroadcastAll?'<button type="button" class="connect-select-all" data-connect-all aria-pressed="false" disabled><span>All members</span><small data-connect-all-count></small></button>':""}
      <div class="connect-recipient-list" data-connect-recipients></div>
      ${mode==="announcement"?'<div class="connect-picker-footer"><span data-connect-selected role="status"></span><button type="button" class="button" data-connect-next disabled>Next</button></div>':""}`;
    renderRecipients();
    sheetTitle.focus({preventScroll:true});
    fitSheet();
  }

  function renderRecipients() {
    const target = sheetBody.querySelector("[data-connect-recipients]");
    if (!target) return;
    if (loading || rosterFailed) {
      target.innerHTML = '<p class="connect-empty">'+(rosterFailed?"Could not load recipients. Reopen Connect to retry.":"Loading recipients…")+'</p>';
      return;
    }
    const allButton=sheetBody.querySelector("[data-connect-all]");
    if(allButton){const ids=allPeers();allButton.disabled=!ids.length;allButton.setAttribute("aria-pressed",String(ids.length>0&&ids.every(id=>selected.has(id))));allButton.querySelector("small").textContent=ids.length+" members";}
    const needle = sheetBody.querySelector("input").value.trim().toLocaleLowerCase();
    const visible = item=>item.name.toLocaleLowerCase().includes(needle);
    const peopleRows = [...people.values()].filter(person=>person.id!==uid&&visible(person)).sort(sorted);
    const groupRows = composeMode==="conversation"?[...groups.values()].filter(visible).sort(sorted):[];
    const pickerRow = (item,isGroup=false)=>{
      const checked = selected.has(item.id)&&!isGroup;
      return `<button type="button" class="connect-recipient" ${isGroup?'data-connect-group':'data-connect-peer'}="${escape(item.id)}" ${composeMode==="announcement"?'aria-pressed="'+checked+'"':""}>
        <span class="connect-avatar ${isGroup?"connect-avatar-group":""}" aria-hidden="true">${checked?"✓":escape(initials(item.name))}</span>
        <strong>${escape(item.name)}</strong>
      </button>`;
    };
    target.innerHTML = (groupRows.length?'<h3>Groups</h3>'+groupRows.map(item=>pickerRow(item,true)).join(""):"")
      +(peopleRows.length?'<h3>Members</h3>'+peopleRows.map(item=>pickerRow(item)).join(""):"")
      +(!groupRows.length&&!peopleRows.length?'<p class="connect-empty">No matching recipients.</p>':"");
    const counter = sheetBody.querySelector("[data-connect-selected]");
    if (counter) {
      counter.textContent = selected.size+" selected"+(!canBroadcastAll&&selected.size===MAX_RECIPIENTS?" · limit reached":"");
      sheetBody.querySelector("[data-connect-next]").disabled = !selected.size;
    }
  }

  function writeAnnouncement() {
    composeMode = "draft";
    sheetTitle.textContent = "Write announcement";
    sheetBody.innerHTML = `<form class="connect-announcement-form">
      <p data-connect-announcement-to></p>
      <label for="connect-announcement">Message</label>
      <textarea class="field" id="connect-announcement" name="message" rows="4" maxlength="${MAX_TEXT}" required></textarea>
      <p data-connect-send-report role="status"></p>
      <button type="submit" class="button">Send announcement</button>
    </form>`;
    sheetBody.querySelector("[data-connect-announcement-to]").textContent =
      allAnnouncement?"To all members ("+selected.size+")":"To "+[...selected].map(id=>people.get(id)?.name||"Church member").join(", ");
    sheetBody.querySelector("textarea").focus();
  }

  function parentRef({kind,id}) {
    return doc(db,kind==="group"?"connectGroups":"connectDirect",id);
  }
  function setThreadStatus(value) {
    const status = thread.querySelector("[data-connect-status]");
    if (status) status.textContent = value;
  }

  function markRead() {
    if(historyMode)return;
    const latest = messages.at(-1)?.sentAt;
    if (!latest || !current || document.visibilityState === "hidden") return;
    const key = current.kind+"-"+current.id;
    if (millis(latest) <= Math.max(millis(receipts.get(key)),millis(savingReceipts.get(key)))) return;
    savingReceipts.set(key,latest);
    setDoc(doc(readsCollection,key),{readAt:latest}).catch(error=>{
      if (error.code !== "permission-denied") console.warn("Connect read receipt was not saved", error);
    }).finally(()=>{
      if (savingReceipts.get(key)===latest) savingReceipts.delete(key);
    });
  }

  function renderHistory(hasMore) {
    const history = thread.querySelector("[data-connect-history]");
    hasOlder=hasMore;
    const older=thread.querySelector("[data-connect-older]");
    const oldHeight=history.scrollHeight,oldTop=history.scrollTop;
    const anchor=[...history.querySelectorAll("[data-message-id]")].find(el=>el.offsetTop+el.offsetHeight>=history.scrollTop+history.offsetTop);
    const anchorId=anchor?.dataset.messageId,anchorY=anchor?.getBoundingClientRect().top;
    older.hidden=!(hasMore&&historyMode&&history.scrollTop<=32);
    thread.querySelector("[data-connect-latest]").hidden=!historyMode;
    const follow = !history.children.length || history.scrollHeight-history.scrollTop-history.clientHeight < 72;
    history.innerHTML = messages.length ? messages.map((message,index)=>{
      const author = message.sender===uid?"You":people.get(message.sender)?.name||"Church member";
      return `<article data-message-id="${escape(messageDocs[index]?.id||"")}" class="connect-message ${message.sender===uid?"connect-message-own":""}">
        <small>${message.kind==="announcement"?"Announcement · ":""}${escape(author)}${message.sentAt?" · "+escape(dateLabel(message.sentAt)):""}</small>
        <p>${escape(message.text)}</p>
      </article>`;
    }).join("") : '<p class="section-note">No messages yet.</p>';
    if(restoringHistory){const match=[...history.querySelectorAll("[data-message-id]")].find(el=>el.dataset.messageId===anchorId);history.scrollTop=match&&anchorY!=null?history.scrollTop+match.getBoundingClientRect().top-anchorY:Math.max(0,oldTop+history.scrollHeight-oldHeight);restoringHistory=false;}else if(follow)history.scrollTop=history.scrollHeight;
    previousTop=history.scrollTop;
    markRead();
  }

  function watchMessages() {
    if (!current || listening || (current.kind==="direct" && !direct.has(current.id))) return;
    listening = true;
    const version = threadVersion;
    const ref = collection(parentRef(current),"messages");
    stopMessages = onSnapshot(query(ref,orderBy("sentAt","desc"),limit(PAGE_SIZE+1)), snapshot=>{
      if (!active || version!==threadVersion) return;
      latestDocs=snapshot.docs.slice(0,PAGE_SIZE).reverse();latestHasOlder=snapshot.size>PAGE_SIZE;
      if(historyMode)return;
      messageDocs=latestDocs.slice();messages=messageDocs.map(d=>d.data());
      renderHistory(latestHasOlder);
    }, error=>{
      if (!active || version!==threadVersion) return;
      const history = thread.querySelector("[data-connect-history]");
      history.textContent = error.code==="permission-denied"
        ? "You no longer have access to this conversation."
        : "Could not load messages. Go back and reopen the conversation to retry.";
      thread.querySelector("form").hidden = error.code==="permission-denied";
      setThreadStatus("");
    });
  }


  function jumpLatest(){
    historyEpoch++;historyMode=false;loadingOlder=false;restoringHistory=false;
    messageDocs=latestDocs.slice();messages=messageDocs.map(d=>d.data());
    renderHistory(latestHasOlder);
    const history=thread.querySelector("[data-connect-history]");history.scrollTop=history.scrollHeight;previousTop=history.scrollTop;
    setThreadStatus("");
  }
  async function loadOlder(){
    if(!current||!hasOlder||loadingOlder||!messageDocs.length)return;
    const version=threadVersion,epoch=++historyEpoch,oldest=messageDocs[0];
    const button=thread.querySelector("[data-connect-older]");
    loadingOlder=true;historyMode=true;button.disabled=true;
    thread.querySelector("[data-connect-latest]").hidden=false;
    try{
      const snapshot=await getDocs(query(collection(parentRef(current),"messages"),orderBy("sentAt","desc"),startAfter(oldest),limit(PAGE_SIZE+1)));
      if(!active||version!==threadVersion||epoch!==historyEpoch)return;
      const older=snapshot.docs.slice(0,PAGE_SIZE).reverse();
      const existing=new Set(messageDocs.map(d=>d.id));
      messageDocs=[...older.filter(d=>!existing.has(d.id)),...messageDocs].slice(0,MAX_LOADED_MESSAGES);
      messages=messageDocs.map(d=>d.data());restoringHistory=true;
      renderHistory(snapshot.size>PAGE_SIZE);
      setThreadStatus("");
    }catch(error){if(active&&version===threadVersion&&epoch===historyEpoch){setThreadStatus("Could not load earlier messages. Please retry.");button.hidden=false;}}
    finally{if(active&&version===threadVersion&&epoch===historyEpoch){loadingOlder=false;button.disabled=false;}}
  }

  function openThread(kind, id, peer) {
    stopMessages?.();
    stopMessages = null;
    listening = false;
    hasOlder=false;previousTop=0;restoringHistory=false;
    messageDocs=[];latestDocs=[];latestHasOlder=false;historyMode=false;loadingOlder=false;historyEpoch++;
    messages = [];
    sentBusy = false;
    threadVersion++;
    current = {kind,id,peer};
    inbox.hidden = true;
    thread.hidden = false;
    const name = kind==="group"?groups.get(id)?.name:people.get(peer)?.name;
    thread.innerHTML = `<button type="button" class="button outline" data-connect-back>‹ Inbox</button>
      <h2 tabindex="-1" data-connect-title>${escape(name||"Church member")}</h2>
      <button type="button" class="connect-older-link" data-connect-older hidden>Load earlier messages</button>
      <button type="button" class="connect-older-link" data-connect-latest hidden>Back to latest messages</button>
      <div class="connect-history" data-connect-history role="log" aria-label="Messages"></div>
      <form class="connect-compose">
        <label for="connect-message">Message</label>
        <textarea id="connect-message" class="field" name="message" rows="2" maxlength="${MAX_TEXT}" required></textarea>
        <button type="submit" class="button">Send</button>
      </form>
      <p class="section-note" role="status" data-connect-status></p>`;
    const composer=thread.querySelector("#connect-message");
    function resizeComposer(){composer.style.height="auto";const max=Math.min(144,Math.max(76,Math.round((window.visualViewport?.height||window.innerHeight)*.32)));const border=composer.offsetHeight-composer.clientHeight;composer.style.height=Math.min(max,Math.max(48,composer.scrollHeight+border))+"px";}
    // On mobile, blurring the composer before click moves the Send button.
    // Preserve focus until the actual tap submits the form.
    const sendButton=thread.querySelector(".connect-compose button[type=submit]");
    const retainComposerFocus=e=>{if(document.activeElement===composer&&e.button===0&&e.cancelable)e.preventDefault();};
    sendButton.addEventListener("pointerdown",retainComposerFocus);
    sendButton.addEventListener("mousedown",retainComposerFocus);
    sendButton.addEventListener("touchstart",e=>{if(document.activeElement===composer&&e.cancelable)e.preventDefault();},{passive:false});
    sendButton.addEventListener("touchend",e=>{if(!e.cancelable)return;e.preventDefault();if(!sendButton.disabled)sendButton.form.requestSubmit(sendButton);},{passive:false});
    composer.addEventListener("input",resizeComposer);
    composer.addEventListener("focus",resizeComposer);
    resizeComposer();
    const history=thread.querySelector("[data-connect-history]");
    history.addEventListener("scroll",()=>{const top=history.scrollTop;const older=thread.querySelector("[data-connect-older]");if(older){if(hasOlder&&top<previousTop&&top<=32)older.hidden=false;else if(top>32||!hasOlder)older.hidden=true;}previousTop=top;},{passive:true});
    thread.querySelector("[data-connect-title]").focus();
    if (kind==="direct"&&!direct.has(id)) renderHistory(false);
    watchMessages();
  }

  async function postMessage(target, content, kind) {
    const key = JSON.stringify([target.kind,target.id,content,kind]);
    if (!pendingSends.has(key)) {
      if (pendingSends.size>=50) pendingSends.delete(pendingSends.keys().next().value);
      pendingSends.set(key,doc(collection(parentRef(target),"messages")).id);
    }
    const response = await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/connect-message", {
      method:"POST",
      headers:{Authorization:"Bearer "+await user.getIdToken(),"content-type":"application/json"},
      body:JSON.stringify({
        id:pendingSends.get(key),kind:target.kind,peer:target.peer,
        threadId:target.id,text:content,announcement:kind==="announcement"
      })
    });
    if (!response.ok) {
      const body=await response.json().catch(()=>null);
      throw Error(body?.error||"Message delivery failed.");
    }
    pendingSends.delete(key);
  }

  function openLinkedThread() {
    if(current)return;
    if(linkedPeer&&!loading&&!rosterFailed){const peer=linkedPeer;linkedPeer=null;if(peer!==uid&&people.has(peer)){openThread("direct",pair(uid,peer).join("~"),peer);return;}const status=inbox.querySelector("[data-connect-delivery]");status.hidden=false;status.textContent="This member is not available for messaging.";}
    if (!linkedThread||current) return;
    const row = inboxRows().find(item=>rowKey(item)===linkedThread);
    if (!row) return;
    linkedThread=null;
    openThread(row.kind,row.id,row.peer);
  }

  async function sendAnnouncement(form) {
    if (announcementBusy || !selected.size) return;
    const input = form.elements.message;
    const content = input.value.trim();
    if (!content || content.length>MAX_TEXT) return;
    const report = form.querySelector("[data-connect-send-report]");
    const button = form.querySelector('button[type="submit"]');
    const dismiss = dialog.querySelector("[data-connect-dismiss]");
    if(allAnnouncement&&!confirm("Send this announcement privately to all "+selected.size+" members?"))return;
    announcementBusy = true;
    input.readOnly = true;
    button.disabled = true;
    dismiss.disabled = true;
    report.textContent = "Sending private copies…";
    let delivered = 0;
    const total=selected.size;
    for (const peer of [...selected]) {
      try {
        await postMessage({kind:"direct",id:pair(uid,peer).join("~"),peer},content,"announcement");
        selected.delete(peer);
        delivered++;
      } catch { /* Keep failed recipients selected so a retry sends only to them. */ }
      if(active)report.textContent=delivered+" of "+total+" sent…";
    }
    announcementBusy = false; allAnnouncement=false;
    dismiss.disabled = false;
    if (!active || !dialog.open) return;
    if (!selected.size) {
      dialog.close();
      const status = inbox.querySelector("[data-connect-delivery]");
      status.hidden = false;
      status.textContent = "Announcement sent.";
      return;
    }
    report.textContent = delivered+" sent. "+selected.size+" could not be reached. Retry sends only to those recipients.";
    form.querySelector("[data-connect-announcement-to]").textContent =
      "Remaining: "+[...selected].map(id=>people.get(id)?.name||"Church member").join(", ");
    button.textContent = "Retry remaining";
    button.disabled = false;
  }

  async function send(event) {
    event.preventDefault();
    if (!current || sentBusy) return;
    const form = event.target;
    const input = form.elements.message;
    const content = input.value.trim();
    if (!content || content.length>MAX_TEXT) {
      setThreadStatus("Enter a message between 1 and 2,000 characters.");
      return;
    }
    const version = threadVersion;
    const button = form.querySelector("button");
    sentBusy = true;
    // Do not make the focused textarea read-only: iOS can dismiss its keyboard.
    button.disabled = true;
    setThreadStatus("Sending…");
    try {
      await postMessage(current,content);
      if (!active || version!==threadVersion) return;
      if(input.value.trim()===content)input.value = "";
      input.dispatchEvent(new Event("input"));
      if(historyMode)jumpLatest();
      setThreadStatus("");
      renderList();
    } catch (error) {
      if (active && version===threadVersion) setThreadStatus("Could not send. Your message is still here.");
    } finally {
      if (active && version===threadVersion) {
        sentBusy = false;
        button.disabled = false;
        if(document.activeElement===input)input.focus({preventScroll:true});
      }
    }
  }

  function click(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if(button.hasAttribute("data-contact-deacon")){showDeacons();return;}
    if (button.hasAttribute("data-connect-back")) {
      threadVersion++;
      stopMessages?.();
      stopMessages = null;
      current = null;
      thread.hidden = true;
      thread.replaceChildren();
      inbox.hidden = false;
      renderList();
      inbox.querySelector('[aria-pressed="true"]')?.focus();
    } else if (button.hasAttribute("data-connect-older")) {
      loadOlder();
    } else if (button.hasAttribute("data-connect-latest")) {
      jumpLatest();
    } else if (button.dataset.connectFilter) {
      filter = button.dataset.connectFilter;
      visibleCount = INBOX_PAGE;
      renderList();
    } else if (button.hasAttribute("data-connect-more")) {
      visibleCount += INBOX_PAGE;
      renderList();
    } else if (button.hasAttribute("data-connect-search")) {
      inboxSearch.hidden = !inboxSearch.hidden;
      button.setAttribute("aria-expanded",String(!inboxSearch.hidden));
      visibleCount = INBOX_PAGE;
      if (!inboxSearch.hidden) inboxSearch.focus();
      renderList();
    } else if (button.hasAttribute("data-connect-new")) {
      showCompose();
    } else if (button.hasAttribute("data-connect-dismiss")) {
      if (!announcementBusy&&!deaconBusy) dialog.close();
    } else if (button.dataset.connectCompose) {
      chooseRecipients(button.dataset.connectCompose);
    } else if(button.hasAttribute("data-connect-all")&&canBroadcastAll&&composeMode==="announcement"&&!loading&&!rosterFailed){
      const ids=allPeers();const already=ids.length>0&&ids.every(id=>selected.has(id));selected.clear();if(!already)ids.forEach(id=>selected.add(id));allAnnouncement=!already;renderRecipients();
    } else if (button.hasAttribute("data-connect-next")) {
      if (selected.size) writeAnnouncement();
    } else if (button.dataset.connectGroup) {
      dialog.close();
      openThread("group",button.dataset.connectGroup);
    } else if (button.dataset.connectPeer) {
      const peer = button.dataset.connectPeer;
      if (composeMode==="announcement") {
        if (selected.has(peer)) selected.delete(peer);
        else if (canBroadcastAll||selected.size<MAX_RECIPIENTS) selected.add(peer);
        allAnnouncement=canBroadcastAll&&allPeers().length>0&&allPeers().every(id=>selected.has(id));
        button.setAttribute("aria-pressed",String(selected.has(peer)));
        button.querySelector(".connect-avatar").textContent = selected.has(peer)?"✓":initials(people.get(peer)?.name||"");
        const footer = sheetBody.querySelector("[data-connect-selected]");
        footer.textContent = selected.size+" selected"+(!canBroadcastAll&&selected.size===MAX_RECIPIENTS?" · limit reached":"");
        sheetBody.querySelector("[data-connect-next]").disabled = !selected.size;
        const allButton=sheetBody.querySelector("[data-connect-all]");if(allButton)allButton.setAttribute("aria-pressed",String(allAnnouncement));
      } else {
        dialog.close();
        openThread("direct",pair(uid,peer).join("~"),peer);
      }
    } else if (button.dataset.connectOpen) {
      const row = inboxRows().find(item=>rowKey(item)===button.dataset.connectOpen);
      if (row) openThread(row.kind,row.id,row.peer);
    }
  }

  function submit(event) {
    if (event.target.matches(".connect-announcement-form")) {
      event.preventDefault();
      sendAnnouncement(event.target);
    } else send(event);
  }

  function filterInput(event) {
    if (event.target===inboxSearch) {
      visibleCount = INBOX_PAGE;
      renderList();
    } else if (event.target.matches("[data-connect-recipient-search]")) renderRecipients();
  }

  function preventClose(event) {
    if (announcementBusy||deaconBusy) event.preventDefault();
  }

  root.addEventListener("click",click);
  root.addEventListener("submit",submit);
  root.addEventListener("input",filterInput);
  dialog.addEventListener("cancel",preventClose);
  document.addEventListener("visibilitychange",markRead);
  listeners.push(onSnapshot(directQuery,snapshot=>{
    direct.clear();
    snapshot.forEach(record=>direct.set(record.id,record.data()));
    renderList();
    if (current?.kind==="direct") watchMessages();
    openLinkedThread();
  },()=>{
    inboxFailed=true;
    renderList();
  }));
  listeners.push(onSnapshot(readsCollection,snapshot=>{
    receipts.clear();
    snapshot.forEach(record=>receipts.set(record.id,record.data().readAt));
    renderList();
  },()=>{}));

  roster(user,request.signal).then(result=>{
    if (!active) return;
    for (const person of result.members) people.set(person.id,person);
    for (const group of result.groups) {
      groups.set(group.id,group);
      listeners.push(onSnapshot(parentRef({kind:"group",id:group.id}),record=>{
        groupActivity.set(group.id,record.data());
        renderList();
      },()=>{
        groups.delete(group.id);
        groupActivity.delete(group.id);
        renderList();
      }));
    }
    if (current) {
      const name = current.kind==="group"?groups.get(current.id)?.name:people.get(current.peer)?.name;
      if (name) thread.querySelector("[data-connect-title]").textContent = name;
    }
  }).catch(()=>{
    rosterFailed=true;
  }).finally(()=>{
    if (active) {loading=false;renderList();renderRecipients();openLinkedThread();if(linkedDeacon){linkedDeacon=false;showDeacons();}}
  });
  renderList();
  const quickParams=new URLSearchParams(location.hash.split("?")[1]||"");
  if(quickParams.get("compose")==="message"){showCompose();chooseRecipients("conversation");}
  if(quickParams.get("compose")==="announcement"&&canBroadcastAll){showCompose();chooseRecipients("announcement");}
  if(quickParams.get("requestGroup")==="1"&&filter==="group"){const d=requestBox.querySelector("details");if(d){d.open=true;d.scrollIntoView({block:"start"});}}

  return () => {
    active = false;
    request.abort();stopRequests();
    cancelAnimationFrame(sheetFrame);sheetObserver.disconnect();viewport?.removeEventListener("resize",fitSheet);viewport?.removeEventListener("scroll",fitSheet);window.removeEventListener("resize",fitSheet);dialog.removeEventListener("focusin",fitSheet);dialog.removeEventListener("focusout",fitSheet);
    stopMessages?.();
    for (const stop of listeners) stop();
    root.removeEventListener("click",click);
    root.removeEventListener("submit",submit);
    root.removeEventListener("input",filterInput);
    dialog.removeEventListener("cancel",preventClose);
    document.removeEventListener("visibilitychange",markRead);
  };
}

/* Navigation badge: use the same private thread metadata and read receipts as Connect. */
export function watchConnectUnread(user,profile){
 const button=document.querySelector('[data-tab="connect"]');
 if(!button)return ()=>{};
 let dot=button.querySelector(".connect-nav-unread");
 if(!dot){dot=document.createElement("span");dot.className="connect-nav-unread";dot.hidden=true;dot.setAttribute("aria-hidden","true");(button.querySelector(".glyph")||button).append(dot);}
 const show=visible=>{dot.hidden=!visible;button.setAttribute("aria-label",visible?"Connect, unread messages":"Connect");};
 show(false);
 if(!user||profile?.status!=="approved")return ()=>{};
 const uid=user.uid,controller=new AbortController(),stops=[],directs=new Map(),groupRows=new Map(),reads=new Map(),groupStops=new Map();
 let active=true,receiptsReady=false,loadingGroups=false;
 const render=()=>{if(!active)return;const unread=([key,row])=>row?.lastSender!==uid&&millis(row?.lastAt)>millis(reads.get(key));show(receiptsReady&&([...directs,...groupRows].some(unread)));};
 const stop=()=>{active=false;controller.abort();for(const f of stops)f();for(const f of groupStops.values())f();show(false);};
 stops.push(onSnapshot(query(collection(db,"connectDirect"),where("members","array-contains",uid)),snap=>{directs.clear();snap.forEach(d=>directs.set("direct-"+d.id,d.data()));render();},()=>{directs.clear();render();}));
 stops.push(onSnapshot(collection(db,"users",uid,"connectReads"),snap=>{reads.clear();snap.forEach(d=>reads.set(d.id,d.data().readAt));receiptsReady=true;render();},()=>{receiptsReady=false;render();}));
 async function refreshGroups(){
  if(!active||loadingGroups)return;loadingGroups=true;
  try{const result=await roster(user,controller.signal);if(!active)return;const ids=new Set(result.groups.map(g=>g.id));
   for(const [id,unsub] of groupStops)if(!ids.has(id)){unsub();groupStops.delete(id);groupRows.delete("group-"+id);}
   for(const id of ids)if(!groupStops.has(id)){groupStops.set(id,onSnapshot(doc(db,"connectGroups",id),snap=>{if(active){groupRows.set("group-"+id,snap.data());render();}},()=>{groupRows.delete("group-"+id);render();}));}
   render();
  }catch{}finally{loadingGroups=false;}
 }
 refreshGroups();
 const refresh=()=>{if(document.visibilityState!=="hidden")refreshGroups();};
 document.addEventListener("visibilitychange",refresh);window.addEventListener("hashchange",refresh);
 return ()=>{document.removeEventListener("visibilitychange",refresh);window.removeEventListener("hashchange",refresh);stop();};
}
