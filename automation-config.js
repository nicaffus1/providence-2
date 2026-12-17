// Shared browser/Worker configuration. No credentials.
export const defaults=Object.freeze({businessReminders:true,phoneDelivery:true,quietHours:true,quietStart:21,quietEnd:8,lastMinuteVacancies:true,availability:true,substitutes:true,nursery:true,churchNeeds:true,prayerFollowup:true,weeklyDigest:true,sundayReminder:"Thursday",wednesdayReminder:"Monday",prayerReviewDays:30,digestDay:"Friday"});
export const days=["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
export function settings(data={}){
 const result={...defaults};
 for(const k of ["businessReminders","phoneDelivery","quietHours","lastMinuteVacancies","availability","substitutes","nursery","churchNeeds","prayerFollowup","weeklyDigest"])if(typeof data[k]==="boolean")result[k]=data[k];
 for(const k of ["quietStart","quietEnd"])if(Number.isInteger(data[k])&&data[k]>=0&&data[k]<=23)result[k]=data[k];
 if(result.quietStart===result.quietEnd){result.quietStart=21;result.quietEnd=8;}
 if(["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"].includes(data.sundayReminder))result.sundayReminder=data.sundayReminder;
 if(["Sunday","Monday","Tuesday"].includes(data.wednesdayReminder))result.wednesdayReminder=data.wednesdayReminder;
 if(days.includes(data.digestDay))result.digestDay=data.digestDay;
 if([14,30,60,90].includes(data.prayerReviewDays))result.prayerReviewDays=data.prayerReviewDays;
 return result;
}
export const dateKey=d=>d.toISOString().slice(0,10);
export function central(now=new Date()){const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",hourCycle:"h23",weekday:"long"}).formatToParts(now).map(p=>[p.type,p.value]));return {date:parts.year+"-"+parts.month+"-"+parts.day,hour:Number(parts.hour),day:parts.weekday};}
export function plus(date,n){const d=new Date(date+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+n);return dateKey(d);}
export function next(date,weekday){const d=new Date(date+"T12:00:00Z");return plus(date,(7+weekday-d.getUTCDay())%7);}
export function nextMonth(date){const d=new Date(date.slice(0,7)+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return dateKey(d).slice(0,7);}
export function nurserySignupOpen(schedule,slot){return schedule?.published===true||Array.isArray(schedule?.publishedScopes)&&schedule.publishedScopes.includes(String(slot).endsWith("_cc")?"cc":"nursery");}
export function monthlySlots(month){const d=next(month+"-01",0),slots=[];for(let date=d;date.slice(0,7)===month;date=plus(date,7)){slots.push(date+"_nursery");if(Number(date.slice(8))<=7)slots.push(date+"_cc");}return slots;}
const builtin=[["adult","Adult","school"],["young-adult","Young Adult","school"],["teen","Teen","school"],["primary","Primary","school"],["tiny-tots","Tiny Tots","school"],["superintendent","Devotion / Superintendent","worship"],["piano","Piano Player","worship"],["song","Song Leader","worship"],["sound","Sound Tech","worship"],["special","Special Music","worship"],["scripture","Closing Scripture","worship"],["wed-teacher","Teacher","teachers"],["wed-meal","Meal Provider","meals"]];
export function activeRoles(template,date,weekday){const roles=new Map(builtin.map(([id,label,group])=>[id,{id,label,group}]));for(const [id,data] of template)roles.set(id,{id,...data});return [...roles.values()].filter(p=>(weekday===3?["teachers","meals"]:["school","worship"]).includes(p.group)&&(!p.start||p.start<=date)&&(!p.end||date<p.end));}
export function isOpen(r={},w={}){return !w.substituteUid&&(!r.uid||w.unavailable===true);}
export function scheduledRegular(r={},w={}){return !!r.uid&&!r.uid.startsWith("roster:")&&!w.unavailable&&!w.substituteUid;}
export function prayerRecipients(users){return [...users].filter(([,u])=>u.status==="approved"&&Array.isArray(u.pagePermissions)&&u.pagePermissions.includes("prayer")).map(([id])=>id);}
export function stalePrayer(p,now,days){const stamp=Date.parse(p.updatedAt||p.createdAt||"");return p.status==="active"&&p.visibility==="members"&&Number.isFinite(stamp)&&stamp<=now-days*86400000;}

// Volunteer alert subscriptions; older devices retain existing nursery notices.
export const helpAlertCategories=["Meals","Groceries & Essentials","Transportation","Errands & Shopping","Home or yard","Home Repairs","Cleaning & Organizing","Moving & Heavy Lifting","Vehicle Help","Childcare","Elderly & Homebound Support","Hospital & Recovery Support","Bereavement Support","Clothing & Household Items","Church Projects & Maintenance","Event Setup & Cleanup","Technology Help","Other"];
export const defaultVolunteerInterests=["nursery","cc"];
export function volunteerInterests(pref){return Array.isArray(pref?.interests)?pref.interests:defaultVolunteerInterests;}
export function nurseryAlertRecipients(users,prefs,openSlots){const kinds=new Set(openSlots.map(id=>id.endsWith("_cc")?"cc":"nursery"));return [...users].filter(([id,u])=>u.status==="approved"&&volunteerInterests(prefs.get(id)).some(k=>kinds.has(k))).map(([id])=>id);}
export function needsAlertRecipients(users,prefs,needs,now){const categories=new Set(needs.filter(n=>n.status==="open"&&Number.isFinite(Date.parse(n.createdAt))&&Date.parse(n.createdAt)>now-86400000&&Date.parse(n.createdAt)<=now).map(n=>"need:"+n.category));return [...users].filter(([id,u])=>u.status==="approved"&&volunteerInterests(prefs.get(id)).some(k=>categories.has(k))).map(([id])=>id);}

 // Effective status is derived from the current event, never a stale copied date.
 export function centralMinute(now=new Date()){const p=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).formatToParts(now).map(x=>[x.type,x.value]));return p.year+"-"+p.month+"-"+p.day+"T"+p.hour+":"+p.minute;}
 export function needStatus(need,event,now=new Date()){
  if(need.status!=="open")return need.status;
  const stamp=centralMinute(now),day=stamp.slice(0,10);
  if(need.eventId){if(!event||event.active!==true)return "canceled";if(event.endsAt&&event.endsAt<=stamp)return "expired";}
  else if((need.expiresOn||need.needDate||"")&&(need.expiresOn||need.needDate)<day)return "expired";
  return "open";
 }

export function inQuietHours(cfg,hour){return cfg.quietHours&&(cfg.quietStart<cfg.quietEnd?hour>=cfg.quietStart&&hour<cfg.quietEnd:hour>=cfg.quietStart||hour<cfg.quietEnd);}
