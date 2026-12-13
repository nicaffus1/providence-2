
import {db} from "./firebase.js";
import {doc,getDoc,runTransaction,onSnapshot} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const initial=[{"id":"Meals","label":"Meals","active":true},{"id":"Groceries & Essentials","label":"Groceries & Essentials","active":true},{"id":"Transportation","label":"Transportation","active":true},{"id":"Errands & Shopping","label":"Errands & Shopping","active":true},{"id":"Home or yard","label":"Home or yard","active":true},{"id":"Home Repairs","label":"Home Repairs","active":true},{"id":"Cleaning & Organizing","label":"Cleaning & Organizing","active":true},{"id":"Moving & Heavy Lifting","label":"Moving & Heavy Lifting","active":true},{"id":"Vehicle Help","label":"Vehicle Help","active":true},{"id":"Childcare","label":"Childcare","active":true},{"id":"Elderly & Homebound Support","label":"Elderly & Homebound Support","active":true},{"id":"Hospital & Recovery Support","label":"Hospital & Recovery Support","active":true},{"id":"Bereavement Support","label":"Bereavement Support","active":true},{"id":"Clothing & Household Items","label":"Clothing & Household Items","active":true},{"id":"Church Projects & Maintenance","label":"Church Projects & Maintenance","active":true},{"id":"Event Setup & Cleanup","label":"Event Setup & Cleanup","active":true},{"id":"Technology Help","label":"Technology Help","active":true},{"id":"Other","label":"Other","active":true}];
export const defaultCategories=()=>initial.map(x=>({...x}));
const ref=()=>doc(db,"churchSettings","needCategories");
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
export function categoryRows(snapshot){if(!snapshot.exists())return defaultCategories();const d=snapshot.data();return d.order.map(id=>({id,label:d.labels[id],active:d.active.includes(id)}));}
export async function loadCategories(){return categoryRows(await getDoc(ref()));}
export function watchCategories(fn,fail){return onSnapshot(ref(),s=>fn(categoryRows(s)),fail);}
export function categoryOptions(rows,current=""){const active=rows.filter(r=>r.active||r.id===current);if(current&&!active.some(r=>r.id===current))active.push({id:current,label:current});return active.map(r=>'<option value="'+esc(r.id)+'" '+(r.id===current?"selected":"")+'>'+esc(r.label)+'</option>').join("");}
export function manageCategories(onSaved){
 const dialog=document.createElement("dialog");
 dialog.className="need-category-dialog";
 dialog.setAttribute("aria-labelledby","needCategoryTitle");
 dialog.innerHTML='<header class="nc-header"><div><h2 id="needCategoryTitle">Categories</h2><p>Church Needs</p></div><button type="button" class="nc-icon" data-category-close aria-label="Close">×</button></header><div class="nc-body"><div class="nc-section-heading"><h3>Active categories <small data-active-count></small></h3><button type="button" class="nc-text" data-category-add disabled>+ Add</button></div><p class="nc-hint">Tap a category to edit its name or order.</p><div data-category-list></div><div data-category-editor hidden></div><details class="nc-retired" hidden><summary>Retired categories <span data-retired-count></span></summary><div data-retired-list></div></details></div><footer class="nc-footer"><p role="status" aria-live="polite"></p><div class="nc-footer-actions"><button type="button" class="button outline" data-category-close>Cancel</button><button type="button" class="button" data-category-save disabled>Save changes</button></div></footer>';
 document.body.append(dialog);
 const list=dialog.querySelector("[data-category-list]"), retired=dialog.querySelector("[data-retired-list]"), retiredSection=retired.closest("details"), editor=dialog.querySelector("[data-category-editor]"),status=dialog.querySelector("[role=status]"),save=dialog.querySelector("[data-category-save]"),add=dialog.querySelector("[data-category-add]");
 let rows=[],base=null,busy=false,ready=false,editing=null;
 const rowMarkup=(r,i)=>'<button type="button" class="nc-list-row" data-category-edit="'+i+'"><span>'+esc(r.label||"New category")+'</span><span aria-hidden="true">›</span></button>';
 const render=()=>{
 const active=rows.filter(r=>r.active),inactive=rows.filter(r=>!r.active);
 dialog.querySelector("[data-active-count]").textContent=active.length;
 dialog.querySelector("[data-retired-count]").textContent=inactive.length;
 list.innerHTML=rows.map((r,i)=>r.active?rowMarkup(r,i):"").join("");
 retired.innerHTML=rows.map((r,i)=>!r.active?rowMarkup(r,i):"").join("");
 retiredSection.hidden=!inactive.length;
 editor.hidden=editing===null;
 if(editing!==null){const r=rows[editing], peers=rows.map((x,i)=>x.active?i:-1).filter(i=>i>=0),pos=peers.indexOf(editing);editor.innerHTML='<div class="nc-edit-head"><strong>Edit category</strong><button type="button" class="nc-text" data-category-done>Done</button></div><label>Name<input class="field" maxlength="60" data-category-name value="'+esc(r.label)+'"></label>'+(r.active?'<div class="nc-order"><span>Display order</span><div><button type="button" class="nc-icon" data-category-up '+(pos<=0?"disabled":"")+' aria-label="Move earlier">↑</button><button type="button" class="nc-icon" data-category-down '+(pos>=peers.length-1?"disabled":"")+' aria-label="Move later">↓</button></div></div>':"")+'<button type="button" class="nc-text nc-retire-action" data-category-toggle>'+(r.active?"Retire category":"Restore category")+'</button><p class="nc-hint">Retiring hides it from new requests. Existing records are kept.</p>';}
 };
 const finishEdit=()=>{if(editing!==null&&!rows[editing].label.trim()){status.textContent="Enter a category name.";return false;}editing=null;status.textContent="";render();return true;};
 const close=()=>{if(!busy){dialog.close();dialog.remove();}};
 dialog.addEventListener("cancel",e=>{e.preventDefault();close();});
 dialog.addEventListener("input",e=>{if(e.target.hasAttribute("data-category-name")&&editing!==null)rows[editing].label=e.target.value;});
 dialog.addEventListener("click",async e=>{
 const b=e.target.closest("button");if(!b||busy)return;
 if(b.hasAttribute("data-category-close")){close();return;}
 if(!ready)return;
 if(b.hasAttribute("data-category-add")){if(!finishEdit())return;if(rows.length>=80){status.textContent="Maximum 80 categories.";return;}rows.push({id:"custom-"+crypto.randomUUID(),label:"",active:true});editing=rows.length-1;render();editor.scrollIntoView({block:"nearest"});editor.querySelector("input").focus();return;}
 if(b.hasAttribute("data-category-edit")){const id=Number(b.dataset.categoryEdit);if(!finishEdit())return;editing=id;render();editor.scrollIntoView({block:"nearest"});return;}
 if(b.hasAttribute("data-category-done")){finishEdit();return;}
 if(editing!==null&&(b.hasAttribute("data-category-up")||b.hasAttribute("data-category-down"))){const peers=rows.map((x,i)=>x.active?i:-1).filter(i=>i>=0),pos=peers.indexOf(editing),j=peers[pos+(b.hasAttribute("data-category-up")?-1:1)];if(j!==undefined){[rows[editing],rows[j]]=[rows[j],rows[editing]];editing=j;render();}return;}
 if(editing!==null&&b.hasAttribute("data-category-toggle")){if(!rows[editing].label.trim()){status.textContent="Enter a category name.";return;}if(rows[editing].active&&rows.filter(r=>r.active).length===1){status.textContent="Keep at least one active category.";return;}rows[editing].active=!rows[editing].active;finishEdit();return;}
 if(!b.hasAttribute("data-category-save"))return;
 rows=rows.map(r=>({...r,label:r.label.trim()}));const active=rows.filter(r=>r.active);
 if(!active.length||rows.some(r=>!r.label||r.label.length>60)||new Set(active.map(r=>r.label.toLowerCase())).size!==active.length){status.textContent="Enter unique names and keep at least one active category.";return;}
 busy=true;save.disabled=true;try{const payload={order:rows.map(r=>r.id),active:active.map(r=>r.id),labels:Object.fromEntries(rows.map(r=>[r.id,r.label]))};await runTransaction(db,async tx=>{const snap=await tx.get(ref());if(JSON.stringify(categoryRows(snap))!==base)throw Error("Categories changed. Reopen the editor and try again.");tx.set(ref(),payload);});busy=false;close();onSaved?.();}catch(e){status.textContent="Could not save: "+(e.message||e.code);busy=false;save.disabled=false;}
 });
 dialog.showModal();loadCategories().then(v=>{if(!dialog.isConnected)return;rows=v;base=JSON.stringify(v);ready=true;render();save.disabled=false;add.disabled=false;}).catch(()=>{status.textContent="Could not load categories. Check Firestore permissions.";});
}
