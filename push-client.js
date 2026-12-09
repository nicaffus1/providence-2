// PMBC opt-in browser push registration. Never stores server credentials in the client.
import { firebaseApp,db } from "./firebase.js";
import { PUBLIC_VAPID_KEY } from "./push-config.js";
import { doc,setDoc,getDoc,deleteDoc,serverTimestamp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { getMessaging,getToken,isSupported,deleteToken } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging.js";

export function pushConfigured(){return Boolean(PUBLIC_VAPID_KEY&&PUBLIC_VAPID_KEY.trim().length>20);}
export async function pushSupport(){
 if(!pushConfigured())return {ready:false,reason:"Push setup is pending: an administrator must add the Firebase public Web Push key."};
 if(!("serviceWorker" in navigator)||!("Notification" in window))
  return {ready:false,reason:"This device or browser does not support web push notifications."};
 const supports=await isSupported().catch(()=>false);
 if(!supports)return {ready:false,reason:"Web push isn't supported here. On iPhone, open the app from its Home Screen icon."};
 return {ready:true,reason:Notification.permission==="granted"?"Notifications are allowed on this device.":"Enable phone alerts for PMBC."};
}
async function tokenId(token){
 const bytes=new TextEncoder().encode(token);
 const hash=await crypto.subtle.digest("SHA-256",bytes);
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
export async function enablePush(uid){
 if(!uid)throw Error("Sign in before enabling notifications.");
 if(!pushConfigured())throw Error("Firebase Web Push public key is not configured yet.");
 if(!("serviceWorker" in navigator)||!("Notification" in window))
  throw Error("This browser does not support phone push alerts.");
 // iOS requires the permission prompt to originate directly from a button tap,
 // before any asynchronous check can lose the user gesture.
 const permission=await Notification.requestPermission();
 if(permission!=="granted")throw Error("Notification permission was not granted. Check your device's notification settings.");
 const support=await pushSupport();
 if(!support.ready)throw Error(support.reason);
 const reg=await navigator.serviceWorker.ready;
 const messaging=getMessaging(firebaseApp);
 const token=await getToken(messaging,{vapidKey:PUBLIC_VAPID_KEY,serviceWorkerRegistration:reg});
 if(!token)throw Error("Firebase couldn't create a push token for this device.");
 const id=await tokenId(token);
 await setDoc(doc(db,"users",uid,"pushTokens",id),{
  token,enabled:true,platform:"web",updatedAt:serverTimestamp()
 },{merge:true});
 try{localStorage.setItem("pmbc-push-token-"+uid,id);}catch{}
 invalidatePushStatus();
 return {message:"This device is ready for manual Firebase push alerts.",token};
}

// Share in-flight reads across screens; never create a messaging token just to display status.
let pushStatusCache=null;
let pushStatusPending=null;
let pushStatusVersion=0;
function invalidatePushStatus(){pushStatusVersion++;pushStatusCache=null;pushStatusPending=null;}
export async function devicePushEnabled(uid){
 if(!uid||!("Notification" in window)||Notification.permission!=="granted")return false;
 const key=uid+":"+Notification.permission;
 if(pushStatusCache?.key===key&&Date.now()<pushStatusCache.until)return pushStatusCache.value;
 if(pushStatusPending?.key===key)return pushStatusPending.promise;
 const version=pushStatusVersion;
 const promise=(async()=>{
  let id="";try{id=localStorage.getItem("pmbc-push-token-"+uid)||"";}catch{}
  // For older installs, read the token only on a deliberate settings check.
  if(!id){
   const support=await pushSupport();if(!support.ready)return false;
   const reg=await navigator.serviceWorker.getRegistration();
   if(!reg?.active)return false;
   const subscription=await reg.pushManager.getSubscription();
   if(!subscription)return false;
   const token=await getToken(getMessaging(firebaseApp),{vapidKey:PUBLIC_VAPID_KEY,serviceWorkerRegistration:reg});
   if(!token)return false;
   id=await tokenId(token);
  }
  const snap=await getDoc(doc(db,"users",uid,"pushTokens",id));
  const value=snap.exists()&&snap.data().enabled===true;
  if(value){try{localStorage.setItem("pmbc-push-token-"+uid,id);}catch{}}
  return value;
 })();
 pushStatusPending={key,promise};
 try{const value=await promise;if(version===pushStatusVersion)pushStatusCache={key,value,until:Date.now()+30000};return value;}
 finally{if(pushStatusPending?.promise===promise)pushStatusPending=null;}
}
export async function disablePush(uid){
 if(!uid)throw Error("Sign in first.");
 let id="";try{id=localStorage.getItem("pmbc-push-token-"+uid)||"";}catch{}
 if("Notification" in window&&Notification.permission==="granted"){
  const reg=await navigator.serviceWorker.ready;
  const token=await getToken(getMessaging(firebaseApp),{vapidKey:PUBLIC_VAPID_KEY,serviceWorkerRegistration:reg});
  if(token)id=await tokenId(token);
 }
 if(id)await deleteDoc(doc(db,"users",uid,"pushTokens",id));
 try{localStorage.removeItem("pmbc-push-token-"+uid);}catch{}
 invalidatePushStatus();
}
export function mountPushPreferences(root,user,profile){
 if(!root||!user||profile?.status!=="approved")return;
 const toggle=root.querySelector("input"),status=root.querySelector("[role=status]");
 toggle.disabled=true;
 const refresh=async()=>{try{const support=await pushSupport();if(!root.isConnected)return;status.textContent=support.reason;if(!support.ready)return;toggle.checked=await devicePushEnabled(user.uid);if(!root.isConnected)return;status.textContent=toggle.checked?"Phone alerts are enabled on this device.":"Phone alerts are off on this device.";toggle.disabled=false;}catch(e){if(root.isConnected)status.textContent="Could not check phone alerts: "+(e.code||e.message);}};
 toggle.onchange=async()=>{const on=toggle.checked;toggle.disabled=true;try{if(on)await enablePush(user.uid);else await disablePush(user.uid);if(root.isConnected)status.textContent=on?"Phone alerts enabled.":"Phone alerts disabled for this account on this device.";}catch(e){if(root.isConnected){toggle.checked=!on;status.textContent=e.message||"Unable to change phone alerts.";}}finally{if(root.isConnected)toggle.disabled=false;}};
 refresh();
}
