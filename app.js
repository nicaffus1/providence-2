import {mountStaff} from "./staff.js?v=289";
import {mountServingRoles} from "./serving-roles.js?v=285";
import {managementWorkflowMarkup,healthMarkup,mountManagementWorkflows,workflowNotice,recruitmentMarkup,mountRecruitment} from "./workflow-client.js?v=264";
import {mountConnect,watchConnectUnread} from "./connect.js?v=287";
let stopConnect=()=>{},stopConnectUnread=()=>{},stopActivityUnread=()=>{},stopProfileWatch=()=>{},profileGeneration=0;
import {mountCalendarAdmin} from "./calendar-admin.js?v=285";
import {managed} from "./ministry-permissions.js";
import {hubMarkup,categoryMarkup,mountUnifiedAdmin} from "./unified-admin.js?v=239";
import {mountChurchCalendar,mountResponsibilities} from "./church-schedule.js?v=301";
import {dashboardMarkup,personalHeaderMarkup,personalDetailMarkup,mountPersonalDetails} from "./my-providence.js?v=295";
import {mountDirectory,unmountDirectory,saveAccountPhoto} from "./member-directory.js?v=294";
let stopChurchCalendar=()=>{},stopHomeResponsibilities=()=>{},stopMyRoles=()=>{},stopComingUp=()=>{};
import {automationHubMarkup,mountAutomationHub} from "./admin-automations.js?v=301";
import { membersPage, mountMembers } from "./member-admin.js?v=301";
// PMBC live member access. Registration remains disabled until Firestore rules are published.
import { auth, db } from "./firebase.js";
import { PUSH_SENDER_URL } from "./push-sender-config.js";
import { mountPrayer, unmountPrayer } from "./prayer.js?v=274";
import { mountBulletin, unmountBulletin } from "./bulletin.js?v=243";
import { mountResourceHub, unmountResourceHub } from "./resource-hub.js?v=170";
import { mountAnsweredPrayers, unmountAnsweredPrayers } from "./answered-prayers.js?v=150";
import { mountBusinessMeetings, unmountBusinessMeetings } from "./business-meetings.js?v=270";
import { mountHelpBoard, unmountHelpBoard } from "./help-board.js?v=285";
import { mountCareBoard, unmountCareBoard } from "./care-board.js";
import { mountServe, unmountServe } from "./serve.js?v=301";
import { mountHomeUpdates, unmountHomeUpdates } from "./home-updates.js?v=268";
import { mountNotifications, unmountNotifications,watchActivityUnread } from "./notifications.js?v=295";
import {enablePush,pushSupport,devicePushEnabled,mountPushPreferences} from "./push-client.js?v=211";
import {mountSubstitutePreferences} from "./sunday-roster.js?v=275";
import { mountDailyVerse, unmountDailyVerse } from "./verse-of-day.js";
import { mountFacebookPosts, unmountFacebookPosts } from "./facebook-posts.js?v=200";
import {
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  signOut, onAuthStateChanged, sendPasswordResetEmail, sendEmailVerification
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  doc, getDoc, setDoc, serverTimestamp, collection, query,
  where, limit, getDocs, updateDoc, deleteDoc,onSnapshot
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";

const REGISTRATION_ENABLED = true; // Enabled after the owner confirmed secure Firestore rules were published.
const screen = document.getElementById("screen");
const navTabs = [...document.querySelectorAll("[data-tab]")];
let user = null, profile = null, accountError = "", authBusy = false;
let section = "home", authMode = "login", review = null, reviewFeedback="";

const THEME_KEY="pmbc-color-theme";
function savedTheme(){
 try{return localStorage.getItem(THEME_KEY)==="light"?"light":"dark";}catch{return "dark";}
}
function applyTheme(mode){
 const dark=mode==="dark";
 document.documentElement.classList.toggle("dark-mode",dark);
 document.documentElement.style.colorScheme=dark?"dark":"light";
 const meta=document.querySelector('meta[name="theme-color"]');
 if(meta)meta.setAttribute("content",dark?"#111e2b":"#dce6e0");
 const toggle=document.getElementById("darkModeToggle");
 if(toggle){toggle.checked=dark;toggle.setAttribute("aria-checked",String(dark));}
}
function setTheme(mode){
 try{localStorage.setItem(THEME_KEY,mode);}catch{}
 applyTheme(mode);
}
applyTheme(savedTheme());
const ACCESSIBILITY_KEY="pmbc-accessibility-mode";
function savedAccessibility(){try{return localStorage.getItem(ACCESSIBILITY_KEY)==="on";}catch{return false;}}
function applyAccessibility(enabled){
 document.documentElement.classList.toggle("accessible-mode",enabled);
 const toggle=document.getElementById("accessibilityToggle");
 if(toggle){toggle.checked=enabled;toggle.setAttribute("aria-checked",String(enabled));}
}
function setAccessibility(enabled){try{localStorage.setItem(ACCESSIBILITY_KEY,enabled?"on":"off");}catch{}applyAccessibility(enabled);}
applyAccessibility(savedAccessibility());

const escapeHTML = (x) => String(x ?? "").replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isApproved = () => profile?.status === "approved";
const isAdmin = () => isApproved() && profile?.role === "admin";
const canEditPage = page => isAdmin() || (isApproved() && Array.isArray(profile?.pagePermissions) && profile.pagePermissions.includes(page));
const signedInMessage = () => !user ? "Sign in to view private member information." : "Your membership is pending administrator approval.";
const info = (title, body) => `<article class="card"><strong class="itemtitle">${escapeHTML(title)}</strong><p>${escapeHTML(body)}</p></article>`;
const badge = (text) => `<span class="pill">${escapeHTML(text)}</span>`;

function givingCard(compact=false){
 const href="https://giv.li/amnptg";
 return compact
  ? `<a class="giving-home-link" href="${href}" target="_blank" rel="noopener noreferrer" aria-label="Give securely through Givelify"><span>Support Our Church</span><strong>Give Online <span aria-hidden="true">↗</span></strong></a>`
  : `<section class="card giving-card" aria-label="Online giving">
   <h2>Giving</h2>
   <p>Support the ministry of Providence Missionary Baptist Church through Givelify.</p>
   <a class="button giving-button" href="${href}" target="_blank" rel="noopener noreferrer">Give Online <span aria-hidden="true">↗</span></a>
   <p class="section-note">Givelify opens separately. PMBC does not collect or store your payment information.</p>
  </section>`;
}
function contactUs(){
 return `<section class="card contact-card" aria-label="Contact Providence">
  <h2>Contact Us</h2>
  <p>Have a question or something you'd like to share? Send the church a message.</p>
  <details class="contact-panel"><summary>Write a message <span aria-hidden="true">›</span></summary>
   <form id="contactForm" class="stack contact-form">
    <label for="contactTopic">What would you like to talk about?</label>
    <select class="field" id="contactTopic" name="topic" required>
     <option value="">Choose a topic</option>
     <option>General question</option>
     <option>Prayer request</option>
     <option>Talk with the pastor</option>
     <option>Visiting the church</option>
     <option>Church services or events</option>
     <option>Serving or volunteering</option>
     <option>Giving or donations</option>
     <option value="Something else">Something else</option>
    </select>
    <label for="contactName">Your name (optional)</label>
    <input class="field" id="contactName" name="name" maxlength="80" autocomplete="name" placeholder="Your name">
    <label for="contactMessage">Your message</label>
    <textarea class="field" id="contactMessage" name="message" rows="5" minlength="5" maxlength="3000" placeholder="Write your message here..." required></textarea>
    <button class="button" type="submit">Continue to email</button>
    <p class="section-note">Your email app will open with your message ready to send to church@providence.center. Review and tap Send there to deliver it. PMBC does not save this form.</p>
   </form>
  </details>
  <a class="contact-email" href="mailto:church@providence.center">Or email church@providence.center directly</a>
 </section>`;
}
function submitContact(event){
 event.preventDefault();
 const form=event.currentTarget;
 if(!form.reportValidity())return;
 const topic=String(form.elements.namedItem("topic").value||"").trim();
 const name=String(form.elements.namedItem("name").value||"").trim();
 const message=String(form.elements.namedItem("message").value||"").trim();
 if(!topic||message.length<5)return;
 const subject="PMBC Contact: "+topic;
 const body=(name?"From: "+name+"\n\n":"")+"Topic: "+topic+"\n\n"+message;
 const url="mailto:church@providence.center?subject="+encodeURIComponent(subject)+"&body="+encodeURIComponent(body);
 window.location.href=url;
}
function churchInfo(){
 return `<section class="card church-info" aria-label="Church information">
   <h2>Providence Missionary Baptist Church</h2>
   <p>We are a group of believers working together to share the gospel of Christ to our community and to the world! We love God and we love people!</p>
   <div class="church-contact">
     <div><strong>Location</strong><a href="https://www.google.com/maps/search/?api=1&query=1129%20CR%201265%2C%20Center%2C%20TX" target="_blank" rel="noopener noreferrer">1129 CR 1265, Center, TX</a></div>
     <div><strong>Website</strong><a href="https://providence.center" target="_blank" rel="noopener noreferrer">providence.center</a></div>
     <div><strong>Email</strong><a href="mailto:church@providence.center">church@providence.center</a></div>
     <div><strong>Facebook</strong><a href="https://www.facebook.com/share/19xnAkbkgi/" target="_blank" rel="noopener noreferrer">Providence Missionary Baptist Church</a></div>
   </div>
 </section>`;
}
function websiteHub(){
 return `<section class="website-quick-link" aria-label="Church website">
  <div><strong>Looking for church information?</strong><span>Service details, beliefs, and planning a visit</span></div>
  <a href="https://www.providence.center/" target="_blank" rel="noopener noreferrer">Church Website ↗</a>
 </section>`;
}
function facebookUpdates(){
 const page="https://www.facebook.com/providencembccenter/";
 return `<section class="home-facebook-section" aria-label="Church updates from Facebook">
  <div class="home-heading"><h2>Church Updates</h2>
  <a class="facebook-page-link" href="${page}" target="_blank" rel="noopener noreferrer">Facebook ↗</a></div>
  
  <div id="facebook-post-list" aria-live="polite"><p class="muted">Loading church updates…</p></div>
 </section>`;
}
function home() {
 return `<div class="compact-home"><section class="card hero home-welcome">
   <svg class="pine-hills" aria-hidden="true" viewBox="0 0 360 132" preserveAspectRatio="xMaxYMax slice">
   <defs><path id="pine" d="M0 0l-6 15 3-1-6 12 5-2-8 13h10v5h4v-5h10L4 24l5 2-6-12 3 1Z"/></defs>
   <circle cx="293" cy="61" r="27" fill="#f4d497"/>
   <path fill="#769c95" d="M0 125Q92 88 190 104T360 64V132H0Z"/>
   <path fill="#447677" d="M95 132Q223 68 360 99V132Z"/>
   <g fill="#27565c"><use href="#pine" x="241" y="69"/><use href="#pine" x="256" y="61"/><use href="#pine" x="330" y="58"/><use href="#pine" x="345" y="47"/>
   <path d="M0 108Q102 138 218 106T360 92V132H0Z"/></g>
   <path fill="#f6e6c4" d="M270 106V80l15-13 15 13v26zM280 74V59h10v15Z"/>
   <path fill="#c5b998" d="M300 80h24v26h-24z"/>
   <path fill="#153e47" d="M265 81l20-17h23l19 17h-27l-15-12-15 12zM279 59l6-18 6 18zm2 47V94a4 4 0 0 1 8 0v12zm23-18h3v8h-3zm8 0h3v8h-3z"/>
   <path stroke="#163f46" stroke-width="1.7" d="M285 34v12m-4-8h8"/>
   <g fill="#123b43"><use href="#pine" x="353" y="70"/><use href="#pine" x="335" y="81"/>
   <path d="M0 132Q105 110 180 120T360 98V132Z"/></g></svg>
   <h1>Welcome to Providence</h1>
   <p>Glorifying God and making His wonder known.</p>
 </section>

 <section class="p285-shortcuts" aria-label="Quick shortcuts"><a href="#calendar" ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18"/></svg><strong>Calendar</strong></a><a href="#serve" ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z"/><path d="M8 12h8m-4-4v8"/></svg><strong>Serve</strong></a><a href="#bulletin" ><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg><strong>Bulletin</strong></a><a href="https://www.youtube.com/@providencembc4487" target="_blank" rel="noopener noreferrer"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4.5 20 12 7 19.5z"/></svg><strong>Sermons</strong></a></section>
 <section id="daily-verse" class="daily-verse card" aria-label="Verse of the Day"></section>
 ${isApproved()?'<div id="home-responsibilities"></div>':'<a class="workflow-row p285-visit" href="#visitor"><strong>Plan your visit</strong><small>Times &amp; directions</small><span aria-hidden="true">›</span></a>'}
 <div id="updates-notice" class="notice" hidden></div>
 <section class="card home-updates home-upcoming-events" aria-label="Upcoming events">
   <div class="home-heading"><h2>Upcoming Events</h2><a class="p285-view-all" href="#calendar">View all ›</a>
     ${isAdmin()?`<details class="home-create" data-panel="create-event">
      <summary>+ Add</summary>
      <form class="stack update-editor" data-update-form="event">
       <label>Event title<input class="field" name="title" minlength="2" maxlength="100" required></label>
       <label>Details (optional)<textarea class="field" name="description" maxlength="1200" rows="3"></textarea></label>
       <label>Date<input class="field" name="date" type="date" required></label>
       <label>Start time (Central)<input class="field" type="time" name="time" value="09:00" required></label>
       <label>Duration (minutes)<input class="field" type="number" name="duration" min="1" max="10080" value="60" required></label>
       <label>Location (optional)<input class="field" name="location" maxlength="160"></label>
       <p class="section-note">Event disappears from Upcoming Events when it ends.</p>
       <button class="button" type="submit">Publish event</button>
      </form>
     </details>`:""}
   </div>
   <div id="home-events"><p class="muted">Loading events…</p></div>
   <div id="home-event-history"></div>
 </section>
 ${facebookUpdates()}
 </div>`;
}
function bulletin(){return '<div id="bulletin-root"></div>';}
function missions(){return '<div id="resource-root"></div>';}
function studies(){return '<div id="resource-root"></div>';}
function groups(){return '<div id="resource-root"></div>';}
function business(){return '<div id="business-root"></div>';}
function help(){return '<div id="help-root"></div>';}
function care(){return '<div id="care-root"></div>';}
function adminHub(){return hubMarkup(profile,managed(profile).length?managementWorkflowMarkup():"")+(isAdmin()?healthMarkup():"")+(isAdmin()||profile?.pagePermissions?.some(p=>["worship","nursery","cc","needs"].includes(p))?recruitmentMarkup():"");}
function visitor(){return `<section class="visitor-intro"><span class="eyebrow">Welcome to Providence</span><h1>Plan Your Visit</h1><p>We would be glad to worship with you at Providence Missionary Baptist Church in Center, Texas.</p></section>
 <article class="card"><h2>Come Visit</h2><p><strong>Providence Missionary Baptist Church</strong></p>
 <p>1129 CR 1265, Center, TX</p>
 <div class="visitor-action"><a class="button" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&query=1129%20CR%201265%2C%20Center%2C%20TX">Get Directions ↗</a>
 <a class="button outline" href="mailto:church@providence.center?subject=Planning%20a%20Visit">Ask a Question</a></div></article>
 <article class="card"><h2>What to Expect</h2><p>You'll find a congregation of believers gathering to worship God, hear the Scriptures, and encourage one another.</p>
 <details class="visitor-details"><summary>When are services?</summary><p>Sunday School — 10:00 a.m.<br>Sunday Service — 11:00 a.m.<br>Wednesday Service — 6:30 p.m.</p></details>
 <details class="visitor-details"><summary>Can I bring my children?</summary><p>Yes. Families and children are welcome. If you have questions about children's activities, please contact the church before your visit.</p></details>
 <details class="visitor-details"><summary>Do I need to make an account?</summary><p>No. Visitors can explore public church information without registering for member access.</p></details></article>
`;}
function prayer() {
 return '<div id="prayer-root"></div>';
}
function answered(){return '<div id="answered-root"></div>';}
function serve() {
 return '<div id="serve-root"></div>';
}
function notifications(){
 return '<div id="notifications-root"></div>';
}
function form() {
 let state = `<span class="eyebrow">Member access</span><h1>${authMode==="register"?"Request Membership":authMode==="reset"?"Reset Password":"Member Sign In"}</h1>
 <p class="muted">${authMode==="register"?"New accounts must be approved before private access is granted.":"PMBC uses your email and password."}</p>`;
 if(authMode==="register" && !REGISTRATION_ENABLED) return state + `<div class="notice">Registration is temporarily unavailable while we secure the member database.</div>
 <button type="button" class="button outline" data-authmode="login">Back to Sign In</button>`;
 state += `<form id="authForm" class="card stack" autocomplete="on">`;
 if(authMode==="register") state+=`<label for="displayName">Full Name</label><input class="field" id="displayName" name="displayName" minlength="2" maxlength="80" autocomplete="name" required>`;
 state += `<label for="email">Email Address</label><input class="field" type="email" id="email" name="email" autocomplete="email" required>`;
 if(authMode!=="reset") state +=`<label for="password">Password</label><input class="field" type="password" id="password" name="password" autocomplete="${authMode==="register"?"new-password":"current-password"}" minlength="6" required>`;
 state+=`<button class="button" type="submit" ${authBusy?"disabled":""}>${authBusy?"Please wait…":authMode==="register"?"Request Access":authMode==="reset"?"Send Reset Email":"Sign In"}</button></form>`;
 state+=`<div class="auth-links"><button data-authmode="login" type="button">Sign In</button>
 ${REGISTRATION_ENABLED?'<button data-authmode="register" type="button">Create Account</button>':''}
 <button data-authmode="reset" type="button">Forgot Password?</button></div>`;
 return state;
}
// Private, account-owned JPEG avatar. Re-encoding strips original file metadata.
function avatarRef(uid){return doc(db,"users",uid,"privateProfile","avatar");}
function validAvatar(value){return typeof value==="string"&&value.length<=100000&&/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(value);}
async function encodeAvatar(file){
 if(!file||!file.type.startsWith("image/")||file.size>20*1024*1024)throw Error("Choose an image smaller than 20 MB.");
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  if(!image.naturalWidth||!image.naturalHeight)throw Error("This image could not be opened.");
  const canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");
  if(!ctx)throw Error("Image processing is unavailable.");
  canvas.width=canvas.height=256;
  const side=Math.min(image.naturalWidth,image.naturalHeight);
  ctx.fillStyle="#ffffff";ctx.fillRect(0,0,256,256);
  ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,256,256);
  for(const quality of [.86,.72,.55,.4,.25]){
   const encoded=canvas.toDataURL("image/jpeg",quality);if(validAvatar(encoded))return encoded;
  }
  throw Error("This image could not be compressed. Choose a different picture.");
 }finally{URL.revokeObjectURL(url);}
}
function accountAvatarMarkup(){return '<section class="card account-avatar-editor"><div class="account-avatar-heading"><span class="my-initial account-avatar-preview" data-personal-avatar aria-hidden="true">'+escapeHTML(Array.from(profile?.displayName||"Member")[0].toUpperCase())+'</span><div><h2>Profile picture</h2><p class="section-note">Your picture for My Providence and the member directory when you choose to share it.</p></div></div><div class="account-avatar-actions"><label class="button outline account-avatar-choose" for="accountAvatarFile">Choose photo</label><input id="accountAvatarFile" type="file" accept="image/*" aria-label="Choose profile picture"><button type="button" class="button outline" id="accountAvatarRemove" hidden>Remove photo</button></div><p class="section-note" data-avatar-status role="status"></p></section>';}
function mountAccountAvatar(){
 const avatar=screen.querySelector("[data-personal-avatar]");if(!avatar||!user||!isApproved())return;
 const uid=user.uid,ref=avatarRef(uid),file=screen.querySelector("#accountAvatarFile"),remove=screen.querySelector("#accountAvatarRemove"),status=screen.querySelector("[data-avatar-status]");
 const initial=avatar.textContent;let busy=false,revision=0;
 const active=()=>avatar.isConnected&&auth.currentUser?.uid===uid;
 const show=value=>{if(!active())return;screen.querySelectorAll("[data-personal-avatar]").forEach(node=>{node.replaceChildren();if(validAvatar(value)){const img=document.createElement("img");img.src=value;img.alt="";node.append(img);}else node.textContent=initial;});if(remove)remove.hidden=!validAvatar(value);};
 const tell=message=>{if(active()&&status)status.textContent=message;};
 const toggle=on=>{busy=on;if(file)file.disabled=on;if(remove)remove.disabled=on;};
 getDoc(ref).then(s=>{if(!revision)show(s.data()?.image);}).catch(()=>{if(!revision&&file)tell("Profile picture is unavailable. Check that the latest Firebase rules are published.");});
 if(file)file.onchange=async()=>{const chosen=file.files?.[0];if(!chosen||busy||!active())return;revision++;toggle(true);tell("Saving picture…");try{const image=await encodeAvatar(chosen);if(!active())return;await saveAccountPhoto(uid,image);show(image);tell("Profile picture saved.");}catch(err){tell(err?.code==="permission-denied"?"Picture could not be saved. Updated Firebase rules must be published.":err?.message||"Unable to save picture.");}finally{toggle(false);file.value="";}};
 if(remove)remove.onclick=async()=>{if(busy||!active()||!confirm("Remove your profile picture?"))return;revision++;toggle(true);try{await saveAccountPhoto(uid,null);show(null);tell("Profile picture removed.");}catch{tell("Unable to remove picture.");}finally{toggle(false);}};
}
function account() {
 const approved=isApproved(),focus=new URLSearchParams(location.hash.split("?")[1]||"").get("focus");
 const group=(key,title,description,body,open=false)=>'<details class="account-pref-group" data-account-pref="'+key+'" '+(open?'open':'')+'><summary><span><strong>'+title+'</strong><small>'+description+'</small></span><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></summary><div class="account-pref-body">'+body+'</div></details>';
 const info=`<div class="settings-profile-info"><strong class="settings-member-name">${escapeHTML(profile?.displayName || user?.email || "PMBC Member")}</strong><div class="settings-info-row"><span>Email</span><strong>${escapeHTML(user?.email)}</strong></div><div class="settings-info-row"><span>Membership</span>${badge(approved?"Approved":profile?.status==="rejected"?"Not Approved":"Pending Approval")}</div>${!approved?'<p class="muted">An administrator must approve your account before private church content becomes available.</p>':""}</div>${approved?accountAvatarMarkup():""}`;
 return (!approved?'<h1>My Account</h1>':"")+'<section class="card account-preferences-list" aria-label="Account preferences">'+
 group("profile","Personal Information","Profile picture, name & email",info,!approved||focus==="profile")+
 (approved?group("directory","Directory &amp; Privacy","Choose what members can see",'<div class="settings-privacy" id="settings-privacy" tabindex="-1"><div id="member-directory"></div></div>',focus==="directory"):"")+
 (approved?group("notifications","Notifications","Phone alerts & preferences",alertSettingsMarkup(),["notifications","volunteer","preferences"].includes(focus)):"")+
 group("appearance","Appearance","Theme & accessibility",appearanceCard(),focus==="appearance")+
 group("security","Password &amp; Security","Reset your password",'<div class="settings-account"><button class="settings-action" type="button" id="resetAccountPassword"><span><strong>Reset password</strong><small>Send a password reset link to your email</small></span><span aria-hidden="true">›</span></button><p role="status" class="section-note" id="resetAccountStatus"></p></div>',focus==="security")+
 '</section><button class="button outline account-sign-out" id="signOut">Sign Out</button>';
}
function appearanceCard(){
 return ` <section class="card appearance-card" aria-label="Appearance settings">
  <h2>Appearance</h2>
  <label class="theme-toggle-row" for="darkModeToggle">
    <span><strong>Dark Mode</strong><small>Use a darker look for comfortable reading.</small></span>
    <input id="darkModeToggle" type="checkbox" role="switch" aria-label="Dark Mode" ${savedTheme()==="dark"?"checked":""}>
  </label>
  <label class="theme-toggle-row accessibility-toggle-row" for="accessibilityToggle">
    <span><strong>Accessibility Mode</strong><small>Larger text, clearer buttons and easier-to-read navigation.</small></span>
    <input id="accessibilityToggle" type="checkbox" role="switch" aria-label="Accessibility Mode" ${savedAccessibility()?"checked":""}>
  </label>
  <p class="section-note accessibility-device-note">Appearance settings are saved on this device.</p>
 </section>
`;
}

let stopAlertSettings=()=>{}, onboardingChecking=false, onboardingDialog=null;
const onboardingSeen=new Set();
const alertIcon='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="2" width="12" height="20" rx="2"/><path d="M10 18h4"/></svg>';
const volunteerIcon='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13h4l4 3h4a2 2 0 0 0 0-4h-3M3 20h12l6-5M12 8l-3-3a2 2 0 0 1 3-3 2 2 0 0 1 3 3Z"/></svg>';
function alertSettingsMarkup(){return '<section class="card account-alert-settings" id="account-notification-settings" tabindex="-1"><h2>Notifications</h2><div id="account-phone-setting"><label class="theme-toggle-row">'+alertIcon+'<span><strong>Phone Alerts</strong><small class="section-note" role="status">Checking this device…</small></span><input type="checkbox" role="switch" disabled aria-label="Phone alerts"></label></div><details class="notification-preferences-panel"><summary><strong>Notification preferences</strong></summary><div id="substitute-preferences"></div></details></section>';}
function mountAccountAlerts(){
 const root=screen.querySelector("#account-notification-settings");if(!root||!isApproved()||!user)return;
 mountPushPreferences(root.querySelector("#account-phone-setting"),user,profile);
 const panel=root.querySelector("details"),dispose=mountSubstitutePreferences(root.querySelector("#substitute-preferences"),user,profile)||(()=>{});
 stopAlertSettings=dispose;
 const focus=new URLSearchParams(location.hash.split("?")[1]||"").get("focus");if(["notifications","volunteer","preferences"].includes(focus)){panel.open=true;requestAnimationFrame(()=>{if(root.isConnected)root.scrollIntoView({block:"start"});});}
}
function installedApp(){return window.matchMedia("(display-mode: standalone)").matches||navigator.standalone===true;}
function rememberAlertPrompt(uid){onboardingSeen.add(uid);try{localStorage.setItem("pmbc-alert-intro-"+uid,"1");}catch{}}
function closeAlertIntro(){if(onboardingDialog){const d=onboardingDialog;onboardingDialog=null;d.remove();}}
async function maybeOfferAlerts(){
 if(onboardingChecking||onboardingDialog||!user||!isApproved()||onboardingSeen.has(user.uid))return;
 const uid=user.uid;onboardingChecking=true;
 try{
  const saved=await getDoc(doc(db,"notificationPreferences",uid));
  if(auth.currentUser?.uid!==uid||!isApproved()||onboardingDialog||document.querySelector("dialog[open]")||review)return;
  if(saved.exists()){onboardingSeen.add(uid);return;}
  const d=document.createElement("dialog");d.className="account-alert-intro notification-onboarding";d.setAttribute("aria-labelledby","alertIntroTitle");
  d.innerHTML='<h2 id="alertIntroTitle">Notification Preferences</h2><p>Choose the groups you want to hear from. You can change these anytime.</p><div data-intro-preferences></div>';
  document.body.append(d);onboardingDialog=d;
  let dispose=()=>{};
  const finish=()=>{dispose();rememberAlertPrompt(uid);closeAlertIntro();if(auth.currentUser?.uid===uid&&section==="account")render();};
  d.addEventListener("cancel",e=>e.preventDefault());
  dispose=mountSubstitutePreferences(d.querySelector("[data-intro-preferences]"),user,profile,{onboarding:true,onSaved:async()=>{
   dispose();
   const support=await pushSupport().catch(()=>({ready:false}));
   if(auth.currentUser?.uid!==uid||!d.isConnected)return;
   if(!support.ready||await devicePushEnabled(uid).catch(()=>false)){finish();return;}
   d.innerHTML='<h2 id="alertIntroTitle">Phone Alerts</h2><p>Your preferences are saved. Enable phone alerts on this device to receive them outside the app.</p><button type="button" class="button" data-enable-intro>Enable Phone Alerts</button><button type="button" class="button outline" data-dismiss-intro>Not now</button><p class="section-note" role="status"></p>';
   d.querySelector("[data-dismiss-intro]").onclick=finish;
   d.querySelector("[data-enable-intro]").onclick=async e=>{e.currentTarget.disabled=true;try{await enablePush(uid);finish();}catch(err){if(d.isConnected){d.querySelector("[role=status]").textContent=err.message||"Unable to enable phone alerts.";d.querySelector("[data-enable-intro]").disabled=false;}}};
  }});
  d.showModal();
 }catch{}finally{onboardingChecking=false;}
}

function accountPage() {
 const params=new URLSearchParams(location.hash.split("?")[1]||""),view=params.get("view");
 const settings=view==="settings",responsibilities=view==="responsibilities"||params.get("focus")==="absence";
 if(isApproved()&&!review){
  if(responsibilities&&!settings)return '<div class="account-page my-providence"><a class="my-back" href="#account">‹ My Providence</a><h1>My Responsibilities</h1><section class="p285-responsibilities"><div id="my-serving-roles"></div><div id="my-schedule"></div></section></div>';
  if(["groups","prayers","help","requests"].includes(view))return '<div class="account-page my-providence">'+personalDetailMarkup(view)+'</div>';
  return '<div class="account-page my-providence personal-tab-page">'+personalHeaderMarkup(profile,settings)+(settings?account():dashboardMarkup(profile))+'</div>';
 }
 return '<div class="account-page">'+(accountError?'<p role="alert" class="error">'+escapeHTML(accountError)+'</p>':"")+(user?(review&&isAdmin()?adminView():account()):form()+appearanceCard())+'</div>';
}
function connect(){
 if(!isApproved())return '<h1>Connect</h1><p class="notice">Sign in with an approved church account to receive church messages.</p><a class="button" href="#account">Sign in / Membership status</a>';
 return '<div class="connect-messaging" id="connect-root"></div>';
}

const beliefEntries=[["The Great Commandment","Christlike mutual love demonstrates discipleship, devotion to God and church authority; it underlies every command.","Matthew 22:35-40; John 13:34-35; John 15:12; 1 John 4:7-21; 1 John 5:1-3; Revelation 2:4-5"],["The Bible","All Scripture is verbally inspired, infallible and sufficient for belief and conduct.","Psalm 119:160; 2 Timothy 3:16-17"],["The Trinity","Father, Son and Spirit share equal divine perfection.","Matthew 28:19"],["Creation","Genesis faithfully recounts creation.","Genesis 1-2"],["Satan","A fallen angel opposing humanity and God, destined for eternal fire.","Isaiah 14:12-15; Ezekiel 28:11-19; Matthew 25:41; 2 Corinthians 4:4; Ephesians 6:10-17; Revelation 20:10"],["Virgin Birth","Jesus was virgin-born and sinless.","Matthew 1:18-20; 2 Corinthians 5:21; 1 Peter 2:22"],["Deity of Christ","Jesus Christ is divine.","John 10:30; John 1:1, 14; 2 Corinthians 5:19"],["Holy Spirit","The Spirit administers Christ’s churches.","Luke 24:49; John 14:16-17; Acts 1:4-5, 8; Acts 2:1-4"],["Spiritual Gifts","Miraculous gifts ceased with completed Scripture; faith, hope and love remain.","1 Corinthians 12-14"],["Man","Humanity bears God's image but became sinful through voluntary disobedience.","Genesis 1:26; Genesis 3:6-24; Romans 5:12,19"],["Suffering of Jesus","Christ died substitutionally for everyone, effectively for believers.","Isaiah 53:6; Hebrews 2:9; 1 Peter 2:24; 1 Peter 3:18; 2 Peter 3:9; 1 John 2:2"],["Resurrection","Christ rose bodily and ascended; believers will rise bodily.","Matthew 28:1-7; Acts 1:9-11; 1 Corinthians 15:42-58; 1 Thessalonians 4:13-18"],["Return of Christ","Christ returns personally and bodily before the millennium; righteous resurrection precedes it, unrighteous resurrection and eternal punishment follow.","John 14:1-6; 1 Thessalonians 4:13-18; 2 Thessalonians 2:8; Revelation 19; Revelation 20:4-6; Revelation 20:11-15; Revelation 21:8"],["Salvation","Grace saves through repentance and faith; the Spirit convicts, regenerates, indwells, seals and secures believers.","Luke 13:3-5; John 3:6; John 3:16-18; John 16:8,9; Acts 20:21; Romans 6:23; Romans 8:9-11; 1 Corinthians 6:19-20; Ephesians 2:8,9; Ephesians 4:30; Titus 3:5"],["Eternal Security","Believers remain eternally secure in Christ.","John 3:36; John 5:24; John 10:27-30; Romans 8:35-39; Hebrews 10:39; 1 Peter 1:5"],["God’s Children","God disciplines disobedient believers and rewards obedience.","Matthew 16:27; Matthew 25:14-23; John 1:12; Hebrews 12:5-11; 2 John 8; Revelation 22:12"],["The Church","Christ founded enduring, autonomous local covenant assemblies of baptized believers, entrusted exclusively with the Great Commission.","Matthew 4:18-22; Matthew 16:18; Matthew 28:19-20; Mark 1:14-20; John 1:35-51; Ephesians 3:21"],["Church Ordinances","Church-authorized Trinitarian immersion of repentant believers; memorial communion restricted to the observing church’s members.","Matthew 28:19-20; Acts 8:12, 38; Romans 6:4; 1 Corinthians 5:11-13; 1 Corinthians 11:1-2, 17-20, 26"],["Church Offices","Pastors and deacons are biblically qualified men.","Titus; 1 Timothy"],["Associations","Associations serve under church authority.","Matthew 20:25-28"],["Freedom of Worship","Religious liberty; civil obedience unless contrary to Scripture.","Romans 13:1-7; 1 Peter 2:13-15"],["Marriage","Marriage unites a man and woman.","Genesis 2:21-24; Matthew 19:4-6; Mark 10:6-9; 1 Corinthians 7:2-4; Ephesians 5:22-31"],["Gender","The church teaches that God assigns male or female sex and regards changing one's gender as sinful.","Genesis 1:27; 5:2; Matthew 19:4 and Mark 10:6; Job 40:8; Jeremiah 13:23"]];
function beliefs(){return '<a class="my-back" href="#more">‹ Church</a><h1>What We Believe</h1><p class="section-note">A concise guide to Providence’s published beliefs and Scripture references.</p><section class="card more-menu-group">'+beliefEntries.map(([title,body,refs])=>'<details class="visitor-details"><summary>'+escapeHTML(title)+'</summary><p>'+escapeHTML(body)+'</p><p class="section-note">'+escapeHTML(refs)+'</p></details>').join("")+'</section><p class="section-note"><a href="https://www.providence.center/about-us-alternate" target="_blank" rel="noopener noreferrer">Read the full official statement ↗</a></p>';}
function more() {
 const paths={
 staff:'<circle cx="9" cy="7" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2M17 4a3 3 0 0 1 0 6m1 3a5 5 0 0 1 3 5v2"/>',
 library:'<path d="M4 4h4v16H4zM10 4h4v16h-4zM16 5l3-1 4 15-3 1z"/>',
 beliefs:'<path d="M12 5v16M3 4h4a5 5 0 0 1 5 3 5 5 0 0 1 5-3h4v15h-4a5 5 0 0 0-5 2 5 5 0 0 0-5-2H3zM7 7v8m-2-5h4"/>',
 missions:'<path d="M3 11 21 3l-8 18-3-7-7-3zm7 3L21 3"/>',
 share:'<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.7 10.5 6.6-4M8.7 13.5l6.6 4"/>',
 giving:'<circle cx="16" cy="6" r="4"/><path d="M16 4v4m-2-2h4M2 13h4l4-2h4a2 2 0 0 1 0 4h-3m-9-2v7h4l5 1 10-5a2 2 0 0 0-2-3l-3 1M6 13v7"/>',
 calendar:'<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m5-1"/>',
 music:'<path d="M9 18V5l12-2v13M9 9l12-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="18" cy="16" rx="3" ry="2"/>',
 contact:'<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
 church:'<path d="M12 2v6m-3-3h6M3 21v-9l9-6 9 6v9H3Zm6 0v-6h6v6"/>',
 globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
 settings:'<circle cx="12" cy="12" r="3"/><path d="m10 3 4 0 1 3 3 1 3 3v4l-3 3-3 1-1 3h-4l-1-3-3-1-3-3v-4l3-3 3-1z"/>'
 };
 const icon=name=>'<svg class="more-menu-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>';
 const row=(name,label,href,external=false)=>'<a class="more-menu-row" href="'+href+'" '+(external?'target="_blank" rel="noopener noreferrer"':'')+'>'+icon(name)+'<strong>'+label+'</strong><span aria-hidden="true">'+(external?'↗':'›')+'</span></a>';
 const expand=(name,label,body)=>'<details class="more-menu-expand"><summary class="more-menu-row">'+icon(name)+'<strong>'+label+'</strong><span aria-hidden="true">›</span></summary><div class="more-menu-content">'+body+'</div></details>';
 return '<div class="compact-more"><h1>Church</h1><label class="church-search"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M15 15l6 6"/></svg><input id="church-search" type="search" autocomplete="off" aria-label="Search church links" placeholder="Search church links"></label><p id="church-results" role="status"></p><div class="more-quick-actions"><button type="button" id="sharePmbcApp" class="more-quick-action">'+icon("share")+'<strong>Share App</strong></button><a class="more-quick-action" href="https://giv.li/amnptg" target="_blank" rel="noopener noreferrer" aria-label="Give securely through Givelify">'+icon("giving")+'<strong>Giving</strong></a></div><p class="section-note" id="sharePmbcStatus" role="status" aria-live="polite"></p>'+
 (managed(profile).length?'<section class="card more-menu-group"><h2>Administration</h2>'+row("settings","Management Hub","#admin")+'</section>':"")+
 '<section class="card more-menu-group"><h2>Church Life</h2>'+(isApproved()?row("contact","Member Directory","#directory"):"")+row("calendar","Calendar &amp; Events","#calendar")+row("giving","Serving &amp; Church Needs","#serve")+row("library","Weekly Bulletin","#bulletin")+(isApproved()?row("calendar","Business Meetings","#business"):"")+'</section><section class="card more-menu-group"><h2>Resources</h2>'+row("music","Sermons","https://www.youtube.com/@providencembc4487",true)+row("library","Church Library","#studies")+row("missions","Missions &amp; Missionaries","#missions")+'</section>'+
 '<section class="card more-menu-group"><h2>About Providence</h2>'+row("staff","Staff &amp; Leaders","#staff")+row("church","Plan Your Visit","#visitor")+expand("contact","Contact Us",contactUs())+expand("church","Church Information",churchInfo())+row("beliefs","What We Believe","#beliefs")+row("globe","Church Website","https://www.providence.center/",true)+'</section>'+
'<p class="more-menu-footer">Providence Missionary Baptist Church</p></div>';
}
function bindChurchSearch(){
 const field=screen.querySelector("#church-search");
 const aliases={"#visitor":"times directions address location services","#staff":"pastor deacons","#serve":"volunteer nursery worship help","#directory":"people phone members","#admin":"admin permissions","#calendar":"schedule dates","Contact Us":"phone email","Giving":"donate tithe","Sermons":"watch youtube"};
 const groups=[...screen.querySelectorAll(".more-quick-actions,.more-menu-group")];
 field.addEventListener("input",()=>{
  const terms=field.value.trim().toLowerCase().split(/\s+/);
  let count=0;
  for(const group of groups){
   const start=count;
   for(const item of group.children){
    if(!item.matches("a,button,details"))continue;
    const label=item.querySelector("strong").textContent;
    const words=[label,group.querySelector("h2")?.textContent,aliases[item.getAttribute("href")||label],aliases[label]].join(" ").toLowerCase();
    item.hidden=!terms.every(term=>words.includes(term));
    if(!item.hidden)count++;
   }
   group.hidden=start===count;
  }
  screen.querySelector("#church-results").textContent=!terms[0]?"":count?count+" "+(count===1?"match":"matches"):"No links found. Try another word.";
 });
}
async function sharePmbcApp(){
 const url="https://nicaffus1.github.io/providence-2/#home";
 const title="Providence Missionary Baptist Church";
 const text="Stay connected with Providence Missionary Baptist Church through our church app.";
 const status=document.getElementById("sharePmbcStatus");
 if(navigator.share){
  try{await navigator.share({title,text,url});return;}
  catch(err){if(err?.name==="AbortError")return;}
 }
 try{
  await navigator.clipboard.writeText(url);
  if(status)status.textContent="Church app link copied! Paste it into a text or message.";
 }catch{
  window.prompt("Copy the church app link:",url);
  if(status)status.textContent="Copy this link to share the church app.";
 }
}
function adminView() {
 if(!review) return account();
 const list = review.map(m=>`<article class="card"><strong>${escapeHTML(m.displayName)}</strong>
 <p class="muted">${escapeHTML(m.email)}</p>
 <div class="button-row"><button class="button" data-approve="${escapeHTML(m.id)}">Approve</button>
 <button class="button outline" data-reject="${escapeHTML(m.id)}">Decline</button></div></article>`).join("");
 return `<span class="eyebrow">Admin · Membership</span><h2>Pending Requests</h2>
 <a class="workflow-row" href="#admin">‹ Management Hub</a><p role="status">${escapeHTML(reviewFeedback)}</p>
 ${list || '<p class="muted">No pending membership requests.</p>'}`;
}
const views = {staff:()=>'<div id="staff-root"></div>',beliefs,members:()=>isAdmin()?membersPage():"<p>Administrator access required.</p>",connect, home, prayer, serve, more, notifications, bulletin, visitor, missions, studies, groups, business, help, care, admin:adminHub,"ministry-admin":()=>'<a href="#admin-groups">Open Groups</a>',"admin-groups":()=>'<div id="unified-admin-root"></div>',"admin-communications":()=>'<div id="unified-admin-root"></div>',"admin-scheduling":()=>categoryMarkup(profile,"scheduling"),"admin-content":()=>categoryMarkup(profile,"content"),"admin-automations":()=>isAdmin()?'<a href="#admin">‹ Management Hub</a><h1>Automations</h1><div id="automation-page">'+automationHubMarkup()+'</div>':"<p>Administrator access required.</p>", answered, calendar:()=>'<div id="church-calendar"></div><div id="calendar-admin"></div>',directory:()=>'<div id="member-directory"></div>', account:accountPage};
let acceptedRoute=location.hash.slice(1), restoringRoute=false;
function hasUnsavedEventChanges(){return [...screen.querySelectorAll("form")].some(f=>typeof f.hasUnsavedEventChanges==="function"&&f.hasUnsavedEventChanges());}
function navigate(next) {
 if(restoringRoute){restoringRoute=false;return;}
 if(next!==acceptedRoute&&hasUnsavedEventChanges()&&!confirm("You have unsaved event changes. Leave without saving?")){restoringRoute=true;location.hash=acceptedRoute;return;}
 acceptedRoute=next;
 const params=new URLSearchParams(next.split("?")[1]||"");
 if(next.split("?")[0]==="notifications"&&["serve","alerts"].includes(params.get("panel"))){location.hash="account?view=settings&focus=volunteer";return;}
 const route = next.split("?")[0]==="church"?"more":next.split("?")[0];
 section = Object.hasOwn(views,route)?route:"home";if(section==="account"&&new URLSearchParams(next.split("?")[1]||"").get("review")!=="membership")review=null;render();
 if(section==="account"&&new URLSearchParams(next.split("?")[1]).get("review")==="membership"&&isAdmin())loadReview();
}
function render(){
 stopAlertSettings();stopAlertSettings=()=>{};
 const stopCalendar=stopChurchCalendar,stopResponsibilities=stopHomeResponsibilities,stopRoles=stopMyRoles,stopUpcoming=stopComingUp;stopChurchCalendar=()=>{};stopHomeResponsibilities=()=>{};stopMyRoles=()=>{};stopComingUp=()=>{};for(const stop of [stopCalendar,stopResponsibilities,stopRoles,stopUpcoming]){try{stop();}catch(err){console.error('Page cleanup failed',err);}}unmountDirectory();
 unmountPrayer();
 unmountBulletin();
 unmountResourceHub();
 unmountAnsweredPrayers();
 unmountBusinessMeetings();
 unmountHelpBoard();
 unmountCareBoard();
 unmountServe();
 unmountHomeUpdates();
 unmountNotifications();
 stopConnect();stopConnect=()=>{};
 unmountDailyVerse();
 unmountFacebookPosts();
 screen.innerHTML=views[section]();
 if(section==="more")bindChurchSearch();
 if(section==="connect")stopConnect=mountConnect(screen.querySelector("#connect-root"),user,profile);
 if(section==="calendar"){stopChurchCalendar=mountChurchCalendar(screen.querySelector("#church-calendar"),user,profile);mountCalendarAdmin(screen.querySelector("#calendar-admin"),user,profile);}
 if(section==="staff")mountStaff(screen.querySelector("#staff-root"),user,profile);
 if(section==="directory")mountDirectory(screen.querySelector("#member-directory"),user,profile);
 if(section==="account"&&isApproved()){const params=new URLSearchParams(location.hash.split("?")[1]||""),view=params.get("view");if(!review&&view==="settings"){mountDirectory(screen.querySelector("#member-directory"),user,profile,{settingsOnly:true});if(params.get("focus")==="directory")requestAnimationFrame(()=>screen.querySelector("#settings-privacy")?.scrollIntoView({block:"start"}));}else if(!review){stopComingUp=mountResponsibilities(screen.querySelector("#my-coming-up"),user,profile,{compact:true,dashboard:true,personalPreview:true});stopHomeResponsibilities=mountResponsibilities(screen.querySelector("#my-schedule"),user,profile,{dashboard:true,nonWorship:true});stopMyRoles=mountServingRoles(screen.querySelector("#my-serving-roles"),user,profile,"mine");mountPersonalDetails(screen,user,["groups","prayers","help","requests"].includes(view)?view:"");}}
 if(section==="admin-groups"||section==="admin-communications")mountUnifiedAdmin(screen.querySelector("#unified-admin-root"),user,profile,section==="admin-groups"?"groups":"communications");
 if(section==="admin-automations"&&isAdmin())mountAutomationHub(screen.querySelector("#automation-page"));
 if(section==="admin"&&managed(profile).length){mountManagementWorkflows(screen,user,profile);mountRecruitment(screen);}
 if(section==="members" && isAdmin()) mountMembers(screen.querySelector("#members-admin"));
 if(section==="home"){mountHomeUpdates(screen,user,profile);mountDailyVerse();mountFacebookPosts();if(isApproved())stopHomeResponsibilities=mountResponsibilities(screen.querySelector("#home-responsibilities"),user,profile,{compact:true,dashboard:true}); }
 if(section==="bulletin") mountBulletin(screen.querySelector("#bulletin-root"),canEditPage("bulletin"),isApproved());
 if(["missions","studies","groups"].includes(section)) mountResourceHub(screen.querySelector("#resource-root"),section,canEditPage(section),isApproved());
 if(section==="business") mountBusinessMeetings(screen.querySelector("#business-root"),user,profile);
 if(section==="help") mountHelpBoard(screen.querySelector("#help-root"),user,profile);
 if(section==="care") mountCareBoard(screen.querySelector("#care-root"),isAdmin());
 if(section==="notifications") mountNotifications(screen.querySelector("#notifications-root"),user,profile);
 if(section==="prayer"){mountPrayer(screen.querySelector("#prayer-root"),user,profile);if(new URLSearchParams(location.hash.split("?")[1]||"").get("import")==="1")screen.querySelector("#importPrayerList")?.click();}
 if(section==="answered") mountAnsweredPrayers(screen.querySelector("#answered-root"),user,profile);
 if(section==="serve") mountServe(screen.querySelector("#serve-root"),user,profile);
 const parentTab = {"admin-groups":"more","admin-communications":"connect","admin-scheduling":"more","admin-content":"more","admin-automations":"more","ministry-admin":"more",videos:"home",staff:"connect",directory:"connect",members:"more",visitor:"home",help:"more",groups:"connect",business:"more",answered:"prayer",bulletin:"more",calendar:"more",serve:"more",studies:"more",missions:"more",admin:"more",care:"more"}[section] || section;
 navTabs.forEach(button=>{
   const active = button.dataset.tab === parentTab;
   button.classList.toggle("active",active);
   button.setAttribute("aria-current",active ? "page" : "false");
 });
 const bell=document.getElementById("notificationBell");
 if(bell){bell.classList.toggle("active",section==="notifications");bell.setAttribute("aria-current",section==="notifications"?"page":"false");}
 const accountButton=document.getElementById("accountButton");
 if(accountButton){accountButton.classList.toggle("active",section==="account");accountButton.setAttribute("aria-current",section==="account"?"page":"false");}
 document.title="PMBC — "+(section==="more"?"Church":section==="account"?(review?"Membership Requests":new URLSearchParams(location.hash.split("?")[1]||"").get("view")==="settings"?"My Providence — My Account":"My Providence"):section==="notifications"?"Notifications":section[0].toUpperCase()+section.slice(1));
 screen.querySelectorAll("[data-go]").forEach(b=>b.addEventListener("click",()=>{location.hash=b.dataset.go;}));
 screen.querySelectorAll("[data-authmode]").forEach(b=>b.addEventListener("click",()=>{authMode=b.dataset.authmode;accountError="";render()}));
 if(section==="more"&&new URLSearchParams(location.hash.split("?")[1]||"").get("contact")==="1"){const contact=[...screen.querySelectorAll("details")].find(d=>d.querySelector("summary")?.textContent.includes("Contact Us"));if(contact){contact.open=true;contact.scrollIntoView({block:"start"});}}if(section==="account"&&new URLSearchParams(location.hash.split("?")[1]||"").get("focus")==="absence")screen.querySelector("#my-serving-roles")?.scrollIntoView({block:"start"});
 screen.querySelector("#sharePmbcApp")?.addEventListener("click",sharePmbcApp);
 screen.querySelector("#darkModeToggle")?.addEventListener("change",e=>setTheme(e.target.checked?"dark":"light"));
 screen.querySelector("#accessibilityToggle")?.addEventListener("change",e=>setAccessibility(e.target.checked));
 screen.querySelector("#contactForm")?.addEventListener("submit",submitContact);
 const af=screen.querySelector("#authForm");
 if(af)af.addEventListener("submit",submitAuth);
 if(section==="account"){mountAccountAvatar();mountAccountAlerts();}
 if(isApproved())maybeOfferAlerts();else closeAlertIntro();
 screen.querySelector("#signOut")?.addEventListener("click",async()=>{await signOut(auth);review=null;accountError="";});
 screen.querySelector("#resetAccountPassword")?.addEventListener("click",async e=>{const b=e.currentTarget,status=screen.querySelector("#resetAccountStatus"),email=auth.currentUser?.email;if(!email){status.textContent="No email address is available for this account.";return;}if(!confirm("Send a password reset link to your account email?"))return;b.disabled=true;try{await sendPasswordResetEmail(auth,email);if(status.isConnected)status.textContent="Reset link sent. Check your email.";}catch(err){if(status.isConnected)status.textContent=humanError(err);}finally{b.disabled=false;}});
 screen.querySelector("#reviewBtn")?.addEventListener("click",loadReview);
 screen.querySelector("#backToAccount")?.addEventListener("click",()=>{review=null;render()});
 screen.querySelectorAll("[data-approve]").forEach(b=>b.addEventListener("click",()=>decide(b.dataset.approve,"approved")));
 screen.querySelectorAll("[data-reject]").forEach(b=>b.addEventListener("click",()=>decide(b.dataset.reject,"rejected")));
}
const humanError = (err) => {
 const code=err?.code||"";
 const messages={
 "auth/invalid-credential":"Email or password is incorrect.",
 "auth/email-already-in-use":"An account with this email already exists.",
 "auth/weak-password":"Please use a stronger password.",
 "auth/too-many-requests":"Too many attempts. Please try again later.",
 "auth/unauthorized-domain":"This website needs to be added to Firebase authorized domains.",
 "permission-denied":"Database permission denied. Please confirm the secure Firestore rules are published.",
 "auth/network-request-failed":"Can't reach Firebase. Check your internet connection."
 };
 return messages[code] || "Something went wrong. "+(code||"Please try again.");
};
async function submitAuth(event) {
 event.preventDefault();if(authBusy)return;
 const data=new FormData(event.currentTarget);authBusy=true;accountError="";render();
 try {
   const email=String(data.get("email")||"").trim();
   if(authMode==="reset") {await sendPasswordResetEmail(auth,email);accountError="Password reset email requested. Check your inbox.";authMode="login";}
   else if(authMode==="register" && REGISTRATION_ENABLED){
     const name=String(data.get("displayName")||"").trim();
     if(name.length<2||name.length>80)throw new Error("Name must have 2–80 characters.");
     const credential=await createUserWithEmailAndPassword(auth,email,String(data.get("password")));
     await setDoc(doc(db,"users",credential.user.uid),{displayName:name,email:credential.user.email,role:"member",status:"pending",createdAt:serverTimestamp()});
     try{await notifyMembershipRequest(credential.user);}catch(e){console.warn("Membership saved; administrator alert not confirmed.",e);}
     await refreshProfile(credential.user);
   } else if(authMode==="login"){
     await signInWithEmailAndPassword(auth,email,String(data.get("password")));
   }
 }catch(err){accountError=humanError(err); if(err?.message?.startsWith("Name must"))accountError=err.message;}
 finally{authBusy=false;render();}
}
async function notifyMembershipRequest(current){
 const token=await current.getIdToken();let offset=0;
 for(let i=0;i<20;i++){const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/membership-request",{method:"POST",headers:{Authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({offset})});const report=await response.json();if(response.status===409&&report.done)return;if(!response.ok)throw Error(report.error||"Membership alert unavailable");if(report.done||report.nextOffset==null)return;offset=report.nextOffset;}
}
function startMemberIndicators(current){
 stopConnectUnread();stopActivityUnread();stopConnectUnread=watchConnectUnread(current,profile);stopActivityUnread=watchActivityUnread(current,profile);
}
const accessSignature=p=>JSON.stringify([p?.status,p?.role,[...(Array.isArray(p?.pagePermissions)?p.pagePermissions:[])].sort(),p?.displayName]);
async function refreshProfile(current){
 const generation=++profileGeneration;stopProfileWatch();stopProfileWatch=()=>{};stopConnectUnread();stopActivityUnread();stopConnectUnread=stopActivityUnread=()=>{};
 if(!current){user=null;profile=null;render();return}
 user=current;
 const ref=doc(db,"users",current.uid);
 try {
  const snapshot=await getDoc(ref);if(generation!==profileGeneration)return;
  profile=snapshot.exists()?snapshot.data():null;
  if(!profile) accountError="Your account has no membership record. Ask an administrator to check setup.";
 }catch(err){if(generation!==profileGeneration)return;profile=null;accountError=humanError(err)}
 startMemberIndicators(current);render();
 stopProfileWatch=onSnapshot(ref,snapshot=>{if(generation!==profileGeneration)return;const next=snapshot.exists()?snapshot.data():null,changed=accessSignature(profile)!==accessSignature(next);profile=next;if(changed){accountError=next?"":"Your account has no membership record.";review=null;startMemberIndicators(current);render();if(section==="account"&&isAdmin()&&new URLSearchParams(location.hash.split("?")[1]).get("review")==="membership")void loadReview();}},()=>{});
}
async function loadReview() {
 if(!isAdmin())return;
 try {
  const q=query(collection(db,"users"),where("status","==","pending"));
  const snap=await getDocs(q);
  review=snap.docs.map(x=>({id:x.id,...x.data()}));
  accountError="";render();
 }catch(err){accountError=humanError(err);render();}
}
async function decide(uid,status) {
 if(!isAdmin() || !review?.some(x=>x.id===uid))return;
 if(!window.confirm(status==="approved"?"Approve this member for private church access?":"Decline this membership request?"))return;
 try {await updateDoc(doc(db,"users",uid),{status});reviewFeedback=status==="approved"?"Membership approved. "+await workflowNotice("membership-decision",uid):"Membership declined. The member can see their status when signing in.";await loadReview();}
 catch(err){accountError=humanError(err);render()}
}

const quickButton=document.querySelector("#quickAdd");
function openQuickAdd(){
 const previous=document.activeElement;
 const actions=isApproved()?[
 ["Request Prayer","Share a prayer request","prayer?request=1","♡"],
 ["Send a Message","Contact a member or group","connect?compose=message","<svg aria-hidden=\"true\" viewBox=\"0 0 24 24\" width=\"23\" height=\"23\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 11.5a8.5 8.5 0 0 1-8.5 8.5H9l-6 2 1.8-5.2A8.5 8.5 0 1 1 21 11.5Z\"/><path d=\"M8 10h9M8 14h6\"/></svg>"],
 ["Share a Need","Ask the church for practical help","serve?section=needs&create=1","+"],
 ["Report an Absence","Choose your serving role and date","account?focus=absence","◷"],
 ["Volunteer to Serve","Find open serving positions and church needs","serve?section=worship","<svg aria-hidden=\"true\" viewBox=\"0 0 24 24\" width=\"23\" height=\"23\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M19.4 14.4 21 12.8a5.5 5.5 0 0 0-9-6.5 5.5 5.5 0 0 0-9 6.5L12 22l2.2-2.2\"/><path d=\"m12 6.3-3 3a2.1 2.1 0 0 0 3 3l1.2-1.2 6.3 6.3a2.1 2.1 0 0 1-3 3L14 18\"/></svg>"],
 ...(canEditPage("calendar")?[["Create Event","Add to the church calendar","calendar?create=1","▦"]]:[]),
 ...(isAdmin()?[["Publish Announcement","Send a church message","connect?compose=announcement","<svg aria-hidden=\"true\" viewBox=\"0 0 24 24\" width=\"23\" height=\"23\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M21 11.5a8.5 8.5 0 0 1-8.5 8.5H9l-6 2 1.8-5.2A8.5 8.5 0 1 1 21 11.5Z\"/><path d=\"M8 10h9M8 14h6\"/></svg>"]]:[]),
 ...(canEditPage("prayer")?[["Import Prayer List","Add several prayer requests","prayer?request=1&import=1","≡"]]:[])
 ]:[["Sign In / Join","Access member actions","account","+"],["Plan Your Visit","Service times and directions","visitor","⌂"],["Contact Providence","Church contact information","more?contact=1","✉"]];
 const dialog=document.createElement("dialog");dialog.className="p285-quick-sheet";dialog.setAttribute("aria-labelledby","p285-quick-title");dialog.innerHTML='<div class="p285-grab" aria-hidden="true"></div><header><h2 id="p285-quick-title">What would you like to do?</h2><button type="button" data-quick-close aria-label="Close">×</button></header><div class="p285-quick-items">'+actions.map(([title,detail,route,icon])=>'<button type="button" data-quick-route="'+route+'"><span class="p285-action-icon" aria-hidden="true">'+icon+'</span><span><strong>'+title+'</strong><small>'+detail+'</small></span><span aria-hidden="true">›</span></button>').join("")+'</div>';
 document.body.append(dialog);quickButton?.setAttribute("aria-expanded","true");
 dialog.addEventListener("close",()=>{dialog.remove();quickButton?.setAttribute("aria-expanded","false");if(previous?.isConnected&&previous===quickButton)previous.focus({preventScroll:true});},{once:true});
 dialog.addEventListener("click",e=>{if(e.target===dialog){const r=dialog.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)dialog.close();return;}if(e.target.closest("[data-quick-close]")){dialog.close();return;}const b=e.target.closest("[data-quick-route]");if(!b)return;const route=b.dataset.quickRoute;dialog.close();if(location.hash.slice(1)===route)navigate(route);else location.hash=route;});
 dialog.showModal();
}
quickButton?.addEventListener("click",openQuickAdd);

window.addEventListener("hashchange",()=>navigate(location.hash.slice(1)));
window.addEventListener("beforeunload",e=>{if(hasUnsavedEventChanges()){e.preventDefault();e.returnValue="";}});
navTabs.forEach(b=>b.addEventListener("click",()=>{if(section===b.dataset.tab&&!location.hash.includes("?"))screen.scrollTop=0;else location.hash=b.dataset.tab;}));
document.querySelector("#notificationBell")?.addEventListener("click",()=>{location.hash="notifications";});
document.querySelector("#accountButton")?.addEventListener("click",()=>{location.hash="account";});
function openNotificationRoute(route){if(typeof route!=="string"||route.length>300||!Object.hasOwn(views,route.split("?")[0]))return;if(location.hash.slice(1)===route)navigate(route);else location.hash=route;}
navigator.serviceWorker?.addEventListener("message",event=>{if(event.data?.type==="PROVIDENCE_NOTIFICATION_ROUTE"){openNotificationRoute(event.data.route);event.ports?.[0]?.postMessage("handled");}});
const launchUrl=new URL(location.href),launchRoute=launchUrl.searchParams.get("notificationRoute");
if(launchRoute&&launchRoute.length<=300&&Object.hasOwn(views,launchRoute.split("?")[0])){launchUrl.searchParams.delete("notificationRoute");launchUrl.hash=launchRoute;history.replaceState(history.state,"",launchUrl.href);}
navigate(location.hash.slice(1));
onAuthStateChanged(auth,async u=>{accountError="";review=null;await refreshProfile(u);if(section==="account"&&isAdmin()&&new URLSearchParams(location.hash.split("?")[1]).get("review")==="membership")await loadReview();});

