(function(){
const el=(id)=>document.getElementById(id);
function make(tag,text,cls){const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;}
const formatDate=(v)=>v?.toDate?new Intl.DateTimeFormat("en-PH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Manila"}).format(v.toDate()):"—";
const time=(v)=>v?.toMillis?.()||0;
const MAX=400;
function mountQrAdmin({auth,db,fs,onIdTokenChanged}){
  const root=el("qrAdmin"),content=el("qrContent");
  const {collection,query,where,getDocs,getDoc,doc,onSnapshot,runTransaction,serverTimestamp,setDoc}=fs;
  const api=window.RecitationQrApi.create({auth,db,fs});
  const call=(name,data)=>api[name](data);
  const {printChits,pdfFilename}=window.RecitationQrPrint;
  const {subjectOf}=window.RecitationQrApi;
  let allBatches=[],allCodes=[],rawCodes=[],claimLogs=[],rawTotals=[],totals=[],listeners=[],mode="mixed",page=0,busy=false,session=0,adminUid=null;
  let pending=null,subject="ICT 8";
  let sectionNames=[],savedAssignments=new Map(),draftAssignments=new Map(),sectionsLoaded=false,settingsLoaded=false,assignmentDirty=false,savingSubjects=false;
  function renderSubjectStatus(){
    const count=[...savedAssignments.values()].filter(v=>v===subject).length;
    el("qrSubjectStatus").textContent=!settingsLoaded?"Loading saved subject assignments…":count?subject+" · "+count+" assigned section"+(count===1?"":"s")+". All PDFs contain only this subject.":"No sections assigned to "+subject+". Open Subject Settings and save assignments before generating.";
    el("qrGenerate").disabled=busy||!settingsLoaded||!count;
  }
  function setSubject(next){
    subject=next;
    document.querySelectorAll("[data-qr-subject]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.qrSubject===subject)));
    updateQty();renderSubjectStatus();
  }
  function renderAssignments(){
    const list=el("qrSectionAssignments");
    const names=[...new Set([...sectionNames,...savedAssignments.keys(),...draftAssignments.keys()])].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true}));
    list.replaceChildren();
    if(!sectionsLoaded||!settingsLoaded){list.append(make("p","Loading registered sections…","qr-preview-note"));}
    else if(!names.length){list.append(make("p","No sections found. Add or import student sections first.","qr-preview-note"));}
    else for(const name of names){
      const row=make("label",null,"qr-section-row"),sel=make("select");row.append(make("span",name));sel.setAttribute("aria-label","Subject for "+name);
      sel.add(new Option("Unassigned",""));sel.add(new Option("ICT 8","ICT 8"));sel.add(new Option("ICT 10","ICT 10"));
      sel.value=draftAssignments.get(name)||"";sel.disabled=savingSubjects;
      sel.onchange=()=>{draftAssignments.set(name,sel.value);assignmentDirty=true;el("qrSaveSubjects").disabled=false;};
      row.append(sel);list.append(row);
    }
    el("qrSaveSubjects").disabled=savingSubjects||!sectionsLoaded||!settingsLoaded||!assignmentDirty;
    renderSubjectStatus();
  }
  async function saveAssignments(){
    if(savingSubjects||!adminUid||!assignmentDirty||!sectionsLoaded||!settingsLoaded)return;
    const config={ict8Sections:[],ict10Sections:[],updatedAt:serverTimestamp()};
    for(const [name,sub] of draftAssignments){if(sub==="ICT 8")config.ict8Sections.push(name);else if(sub==="ICT 10")config.ict10Sections.push(name);}
    if(!confirm("Save subject assignments? Only the selected sections may redeem each subject's chits."))return;
    const owner=adminUid;savingSubjects=true;renderAssignments();
    try{
      await setDoc(doc(db,"settings","qrSubjectSections"),config);
      if(owner!==adminUid)return;
      savedAssignments=new Map([...draftAssignments].filter(([,v])=>v));assignmentDirty=false;
      status("Subject assignments saved. ICT 8 and ICT 10 redemption is restricted to their assigned sections.");
    }catch(e){status("Could not save subject assignments: "+e.message,true);}
    finally{if(owner===adminUid){savingSubjects=false;renderAssignments();}}
  }
  const selected=new Set(); let filteredUnused=[], deleting=false;
  function bulkState(){el("qrSelectedCount").textContent=selected.size+" selected";for(const id of ["qrSelectAll","qrClearSelection","qrDeleteSelected","qrDeleteBatch","qrDeleteAll"])el(id).disabled=deleting||busy||(id==="qrDeleteSelected"&&!selected.size)||(id==="qrDeleteBatch"&&!el("qrFilterBatch").value);}
  async function bulkDelete(ids){
    if(deleting||busy||!adminUid)return; ids=[...new Set(ids)]; if(!ids.length)return;
    if(!confirm("Permanently disable "+ids.length+" unused chits? Student points will not change."))return;
    deleting=true;bulkState();const owner=adminUid;let done=0,skipped=0,failed=0;
    try{for(let i=0;i<ids.length;i+=8){if(adminUid!==owner){failed+=ids.length-i;break;} await Promise.all(ids.slice(i,i+8).map(async code=>{try{const r=await call("disableQrChit",{code});if(r.status==="disabled")done++;else skipped++;}catch(e){failed++;}}));status("Deleting: "+(done+skipped+failed)+" / "+ids.length);}}finally{deleting=false;selected.clear();renderMonitor();status(done+" disabled; "+skipped+" skipped; "+failed+" failed.",failed>0);}
  }
  const values=[1,2,3,5];
  const qty=values.map(n=>el("qrQty"+n));
  const status=(message,error=false)=>{el("qrStatus").textContent=message;el("qrStatus").dataset.error=String(error);};
  const storageKey=()=> "rcQrLocalPending:"+adminUid;
  const urlInput=el("qrPublicUrl");
  try{urlInput.value=localStorage.getItem("rcQrRedemptionUrl")||new URL("redeem.html",location.href).href;}catch{urlInput.value=new URL("redeem.html",location.href).href;}
  urlInput.addEventListener("change",()=>{try{localStorage.setItem("rcQrRedemptionUrl",urlInput.value.trim());}catch{}});
  function restorePending(){try{pending=JSON.parse(localStorage.getItem(storageKey())||"null");}catch{pending=null;}}
  function savePending(value){pending=value;try{value?localStorage.setItem(storageKey(),JSON.stringify(value)):localStorage.removeItem(storageKey());}catch{}}
  function setBusy(value){busy=value;renderSubjectStatus();el("qrPrint").disabled=value||!el("qrBatch").value||!!allBatches.find(b=>b.batchId===el("qrBatch").value)?.pdfIssuedAt;el("qrGenerate").textContent=value?"PLEASE WAIT…":"GENERATE PRINTABLE PDF";qty.forEach((q,i)=>q.disabled=value||(mode!=="mixed"&&mode!==String(values[i])));document.querySelectorAll("[data-qr-mode],[data-qr-subject]").forEach(b=>b.disabled=value);}
  function quantities(){return Object.fromEntries(qty.map((q,i)=>[values[i],mode!=="mixed"&&mode!==String(values[i])?0:Number(q.value)]));}
  function updateQty(){const q=quantities(),sum=Object.values(q).reduce((a,b)=>a+b,0);el("qrQuantitySummary").textContent=subject+" • "+sum+" chits • "+(values.reduce((sum,n)=>sum+n*q[n],0))+" total possible points • A4, 70 chits/page • "+Math.ceil(sum/70)+" page(s) (maximum "+MAX+" per batch)";}
  function changeMode(next){mode=next;document.querySelectorAll("[data-qr-mode]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.qrMode===mode)));qty.forEach((q,i)=>q.disabled=busy||(mode!=="mixed"&&mode!==String(values[i])));updateQty();}
  function showView(name){document.querySelectorAll("[data-qr-tab]").forEach(b=>b.setAttribute("aria-selected",String(b.dataset.qrTab===name)));document.querySelectorAll(".qr-view").forEach(v=>v.hidden=v.dataset.view!==name);page=0;renderMonitor();}
  function renderBatches(){
    const select=el("qrBatch"),filter=el("qrFilterBatch"),old=select.value,oldFilter=filter.value;
    select.replaceChildren(new Option("Select a batch",""));filter.replaceChildren(new Option("All batches",""));
    for(const b of allBatches){
      const text=subjectOf(b)+" · "+b.batchId.slice(0,10).toUpperCase()+" · "+b.total+" chits · "+formatDate(b.createdAt)+(b.pdfIssuedAt?" · PDF issued":" · Not issued");
      select.add(new Option(text,b.batchId));filter.add(new Option(text,b.batchId));
    }
    if(allBatches.some(b=>b.batchId===old))select.value=old;
    if(allBatches.some(b=>b.batchId===oldFilter))filter.value=oldFilter;
    el("qrPrint").disabled=busy||!select.value||!!allBatches.find(b=>b.batchId===select.value)?.pdfIssuedAt;
  }
  function renderMonitor(){
    const stats={generated:allCodes.length,redeemed:0,unused:0,disabled:0};
    for(const c of allCodes)if(c.status in stats)stats[c.status]++;
    for(const k of Object.keys(stats))el("qrKpi"+k).textContent=String(stats[k]);
    const term=el("qrFilterTerm"),lastTerm=term.value;
    const termList=[...new Set(allCodes.filter(c=>c.schoolYear&&c.termId).map(c=>c.schoolYear+" / "+(c.termName||c.termId)))].sort().reverse();
    term.replaceChildren(new Option("All terms",""));termList.forEach(t=>term.add(new Option(t,t)));if(termList.includes(lastTerm))term.value=lastTerm;
    const search=el("qrSearch").value.trim().toLowerCase(),statusFilter=el("qrFilterStatus").value,pointFilter=el("qrFilterPoints").value,batchFilter=el("qrFilterBatch").value,subjectFilter=el("qrFilterSubject").value;
    const visible=allCodes.filter(c=>(!subjectFilter||subjectOf(c)===subjectFilter)&&(statusFilter?c.status===statusFilter:c.status!=="disabled")&&(!pointFilter||String(c.points)===pointFilter)&&(!batchFilter||c.batchId===batchFilter)&&(!term.value||c.schoolYear+" / "+(c.termName||c.termId)===term.value)&&(!search||[c.fullName,c.studentId,c.section,c.batchId,c.id,c.serial].join(" ").toLowerCase().includes(search)));
    const unusedIds=new Set(allCodes.filter(c=>c.status==="unused").map(c=>c.id));for(const id of selected)if(!unusedIds.has(id))selected.delete(id);filteredUnused=visible.filter(c=>c.status==="unused").map(c=>c.id);bulkState();
    const size=50,count=Math.max(1,Math.ceil(visible.length/size));page=Math.min(page,count-1);
    const body=el("qrRows");body.replaceChildren();
    for(const c of visible.slice(page*size,page*size+size)){
      const tr=make("tr");const cell=(v)=>tr.appendChild(make("td",v));
      const pick=make("td");if(c.status==="unused"){const cb=make("input");cb.type="checkbox";cb.checked=selected.has(c.id);cb.disabled=deleting;cb.setAttribute("aria-label","Select chit "+c.serial);cb.onchange=()=>{cb.checked?selected.add(c.id):selected.delete(c.id);bulkState();};pick.append(cb);}tr.append(pick);
      cell(c.batchId.slice(0,8).toUpperCase()+" / "+c.serial);cell(subjectOf(c));cell(c.points+" pt"+(c.points!==1?"s":""));
      const st=make("td"),badge=make("span",c.status.toUpperCase(),"qr-badge");badge.dataset.status=c.status;st.append(badge);tr.append(st);
      cell(c.fullName||"—");cell(c.studentId||"—");cell(c.section||"—");cell(formatDate(c.redeemedAt));cell(c.termName?c.schoolYear+" · "+c.termName:"—");
      const action=make("td");
      if(c.status==="unused"){
        const open=make("button","Open QR");open.type="button";open.style.marginRight="5px";
        open.addEventListener("click",()=>{try{
          const url=window.RecitationQrPrint.redemptionUrl(c.id,redemptionPage());
          window.open(url,"_blank","noopener,noreferrer");
        }catch(e){status(e.message,true);}});
        action.append(open);
        const b=make("button","Delete");b.type="button";
        b.addEventListener("click",async()=>{if(!confirm("Permanently disable this unused "+c.points+"-point chit?"))return;b.disabled=true;try{const r=await call("disableQrChit",{code:c.id});status(r.status==="disabled"?"Chit disabled permanently.":r.status==="redeemed"?"This chit was redeemed before it could be disabled.":"Chit no longer exists.");}catch(e){status(e.message,true);b.disabled=false;}});
        action.append(b);
      }else action.textContent="—";
      tr.append(action);body.append(tr);
    }
    if(!visible.length){const tr=make("tr"),td=make("td","No matching QR codes.");td.colSpan=11;tr.append(td);body.append(tr);}
    el("qrPageLabel").textContent=(visible.length? page*size+1:0)+"–"+Math.min((page+1)*size,visible.length)+" of "+visible.length;
    el("qrPrev").disabled=page===0;el("qrNext").disabled=page>=count-1;
    renderTotals();
  }
  function renderTotals(){
    const filter=el("qrTotalsTerm"),prior=filter.value;
    const terms=[...new Set(totals.map(t=>t.schoolYear+" / "+t.termName))].sort().reverse();
    filter.replaceChildren(new Option("All terms",""));terms.forEach(t=>filter.add(new Option(t,t)));if(terms.includes(prior))filter.value=prior;
    const search=el("qrTotalsSearch").value.trim().toLowerCase();
    const body=el("qrTotalsRows");body.replaceChildren();
    const filtered=totals.filter(t=>(!filter.value||t.schoolYear+" / "+t.termName===filter.value)&&(!search||[t.fullName,t.studentId,t.section].join(" ").toLowerCase().includes(search))).sort((a,b)=>b.points-a.points||a.fullName.localeCompare(b.fullName));
    for(const t of filtered){const tr=make("tr");[t.fullName,t.studentId,t.section,t.schoolYear,t.termName,t.points].forEach(x=>tr.append(make("td",x)));body.append(tr);}
    if(!filtered.length){const tr=make("tr"),td=make("td","No successful redemptions for these filters.");td.colSpan=6;tr.append(td);body.append(tr);}
  }
  function redemptionPage(){
    let u;
    try{u=new URL(urlInput.value.trim());}catch{throw new Error("Enter the complete redemption page URL (including https://), or use the local file URL for testing.");}
    if(!["https:","http:","file:"].includes(u.protocol)||!u.pathname.endsWith("/redeem.html"))throw new Error("The URL must point to redeem.html.");
    u.hash="";u.search="";
    return u.href;
  }
  function refreshMonitor(){
    const logs=new Map(claimLogs.map(l=>[l.qrChitId,l]));
    const studentInfo=new Map(claimLogs.map(l=>[l.studentId,l]));
    allCodes=rawCodes.map(c=>{
      const l=logs.get(c.id);
      return l?{...c,studentId:l.studentId,fullName:l.fullName,section:l.section,termId:l.termId,termName:l.termName,schoolYear:l.schoolYear}:c;
    });
    totals=rawTotals.map(t=>({...t,fullName:t.fullName||studentInfo.get(t.studentId)?.fullName||t.studentId,section:t.section||studentInfo.get(t.studentId)?.section||""}));
    renderMonitor();
  }
  async function downloadBatch(id){
    const pageUrl=redemptionPage();
    const b=allBatches.find(b=>b.batchId===id);
    const batch=b||{batchId:id,total:0};
    const snap=await getDocs(query(collection(db,"qrChits"),where("batchId","==",id)));
    const records=snap.docs.map(d=>({...d.data(),id:d.id}));
    if(!b){const batchSnap=await getDocs(query(collection(db,"qrBatches"),where("batchId","==",id)));if(batchSnap.empty)throw new Error("Batch not found.");Object.assign(batch,batchSnap.docs[0].data());}
    if(records.some(c=>c.status!=="unused"))throw new Error("This batch contains used or disabled chits. Generate a new batch instead.");
    const pdf=printChits(batch,records,{pageUrl,save:false});
    await runTransaction(db,async tx=>{
      const ref=doc(db,"qrBatches",id), current=await tx.get(ref);
      if(!current.exists())throw new Error("Batch not found.");
      if(current.data().pdfIssuedAt)throw new Error("PDF already issued. Duplicate download blocked.");
      tx.update(ref,{pdfIssuedAt:serverTimestamp(),pdfIssuedBy:auth.currentUser.uid});
    });
    pdf.save(pdfFilename(subjectOf(batch)));
    status(subjectOf(batch)+" PDF downloaded. Batch "+id.slice(0,10).toUpperCase()+" contains "+batch.total+" registered QR codes. Duplicate downloads are blocked."+ (pageUrl.startsWith("file:")?" Local test URL: this PDF works on this computer only. Use a public URL before generating a new batch.":""));
  }
  el("qrSelectAll").onclick=()=>{filteredUnused.forEach(id=>selected.add(id));renderMonitor();};
  el("qrClearSelection").onclick=()=>{selected.clear();renderMonitor();};
  el("qrDeleteSelected").onclick=()=>bulkDelete([...selected]);
  el("qrDeleteBatch").onclick=()=>{const id=el("qrFilterBatch").value;if(id)bulkDelete(allCodes.filter(c=>c.status==="unused"&&c.batchId===id).map(c=>c.id));};
  el("qrDeleteAll").onclick=()=>bulkDelete(allCodes.filter(c=>c.status==="unused").map(c=>c.id));
  el("qrToggle").addEventListener("click",()=>{content.hidden=!content.hidden;el("qrToggle").textContent=content.hidden?"Open":"Close";el("qrToggle").setAttribute("aria-expanded",String(!content.hidden));});
  document.querySelectorAll("[data-qr-tab]").forEach(b=>b.addEventListener("click",()=>showView(b.dataset.qrTab)));
  document.querySelectorAll("[data-qr-mode]").forEach(b=>b.addEventListener("click",()=>changeMode(b.dataset.qrMode)));
  document.querySelectorAll("[data-qr-subject]").forEach(b=>b.addEventListener("click",()=>setSubject(b.dataset.qrSubject)));
  el("qrSaveSubjects").addEventListener("click",saveAssignments);
  qty.forEach(q=>q.addEventListener("input",updateQty));
  for(const id of ["qrSearch","qrFilterSubject","qrFilterStatus","qrFilterPoints","qrFilterBatch","qrFilterTerm"]){el(id).addEventListener(id==="qrSearch"?"input":"change",()=>{page=0;renderMonitor();});}
  el("qrTotalsSearch").addEventListener("input",renderTotals);el("qrTotalsTerm").addEventListener("change",renderTotals);
  el("qrPrev").addEventListener("click",()=>{page--;renderMonitor();});el("qrNext").addEventListener("click",()=>{page++;renderMonitor();});
  el("qrBatch").addEventListener("change",()=>{el("qrPrint").disabled=busy||!el("qrBatch").value||!!allBatches.find(b=>b.batchId===el("qrBatch").value)?.pdfIssuedAt;});
  el("qrGenerate").addEventListener("click",async()=>{
    if(busy)return;
    if(!settingsLoaded||![...savedAssignments.values()].includes(subject)){status("Assign sections to "+subject+" in Subject Settings first.",true);return;}
    let target;try{target=redemptionPage();}catch(e){status(e.message,true);return;}
    const q=quantities(),sum=Object.values(q).reduce((a,b)=>a+b,0);
    if(Object.values(q).some(n=>!Number.isInteger(n)||n<0)||sum<1||sum>MAX){status("Enter whole-number quantities totaling 1–"+MAX+" chits.",true);return;}
    if(pending&&(subjectOf(pending)!==subject||values.some(n=>(pending.quantities[n]??0)!==q[n]))){status("A previous generation request is pending. Restore its original subject and quantities or use Recover pending batch before generating a new one.",true);return;}
    if(!confirm("Register "+sum+" new redeemable "+subject+" QR chits?"+(target.startsWith("file:")?" The local QR link works on this computer only. Use your public URL before issuing a production batch.":"")))return;
    const request=pending||{requestId:window.RecitationQrApi.randomToken(),quantities:q,subject};savePending(request);setBusy(true);status("Registering QR chits in Firebase…");
    try{const result=await call("generateQrBatch",request);savePending(null);status("Batch registered. Preparing your print-ready PDF…");await downloadBatch(result.batchId);}catch(e){status((pending?"Registration not confirmed. Use Recover pending batch to safely retry. ":"Batch registered; check its issuance status under Previous batches. ")+e.message,true);}finally{setBusy(false);}
  });
  el("qrRecover").addEventListener("click",async()=>{
    if(busy)return;
    if(!pending){status("No pending generation request.");return;}
    setBusy(true);
    try{const result=await call("generateQrBatch",pending);savePending(null);await downloadBatch(result.batchId);}catch(e){status(e.message,true);}finally{setBusy(false);}
  });
  el("qrPrint").addEventListener("click",async()=>{if(busy||!el("qrBatch").value)return;setBusy(true);try{await downloadBatch(el("qrBatch").value);}catch(e){status(e.message,true);}finally{setBusy(false);}});
  function unsubscribe(){selected.clear();listeners.forEach(fn=>fn());listeners=[];rawCodes=[];claimLogs=[];rawTotals=[];allCodes=[];allBatches=[];totals=[];sectionNames=[];savedAssignments=new Map();draftAssignments=new Map();sectionsLoaded=false;settingsLoaded=false;assignmentDirty=false;savingSubjects=false;renderAssignments();renderBatches();renderMonitor();}
  let currentUser=null;
  const copyUid=el("qrCopyUid"),checkAccess=el("qrCheckAccess");
  copyUid.addEventListener("click",async()=>{
    const input=el("qrUid");
    input.focus();input.select();
    try{await navigator.clipboard.writeText(input.value);status("Teacher UID copied.");}
    catch{try{document.execCommand("copy");status("Teacher UID selected. Copy it using Ctrl+C.");}catch{status("Select and copy the teacher UID.");}}
  });
  async function connect(user){
    const token=++session;unsubscribe();root.hidden=true;adminUid=null;pending=null;status("");
    if(!user)return;
    root.hidden=false;
    let permitted=false;
    try{
      const result=await user.getIdTokenResult();
      if(result.claims.recitationAdmin===true)permitted=true;
      if(!permitted){
        const access=await getDoc(doc(db,"recitationAdmins",user.uid));
        permitted=access.exists()&&access.data().enabled===true;
      }
    }catch(e){/* Original rules may not yet contain the new admin allowlist. */}
    if(token!==session)return;
    if(!permitted){
      content.hidden=false;el("qrToggle").hidden=true;el("qrTabs").hidden=true;
      el("qrSetup").hidden=false;el("qrUid").value=user.uid;
      document.querySelectorAll(".qr-view").forEach(v=>v.hidden=true);
      status("Regular Admin remains available. To activate secure QR generation, add your teacher UID to Firestore and publish the included V14 rules (see instructions below).",true);
      return;
    }
    el("qrSetup").hidden=true;
    adminUid=user.uid;restorePending();el("qrToggle").hidden=false;el("qrTabs").hidden=false;showView("generate");
    if(pending)status("There is a pending generation request. Use Recover pending batch to retrieve it safely.");
    const err=e=>{content.hidden=false;status("Unable to load QR records. Verify the V14 Firestore rules are published: "+e.message,true);};
    listeners.push(onSnapshot(collection(db,"sections"),s=>{
      sectionNames=s.docs.map(d=>d.data().name).filter(n=>typeof n==="string"&&n.trim());sectionsLoaded=true;renderAssignments();
    },err));
    listeners.push(onSnapshot(doc(db,"settings","qrSubjectSections"),s=>{
      const d=s.exists()?s.data():{};
      const a=Array.isArray(d.ict8Sections)?d.ict8Sections:[],b=Array.isArray(d.ict10Sections)?d.ict10Sections:[];
      savedAssignments=new Map([...a.filter(n=>!b.includes(n)).map(n=>[n,"ICT 8"]),...b.filter(n=>!a.includes(n)).map(n=>[n,"ICT 10"])]);
      if(!assignmentDirty)draftAssignments=new Map(savedAssignments);
      settingsLoaded=true;renderAssignments();
    },err));
    listeners.push(onSnapshot(collection(db,"qrBatches"),s=>{allBatches=s.docs.map(d=>({...d.data(),batchId:d.id})).sort((a,b)=>time(b.createdAt)-time(a.createdAt));renderBatches();},err));
    listeners.push(onSnapshot(collection(db,"qrChits"),s=>{rawCodes=s.docs.map(d=>({...d.data(),id:d.id})).sort((a,b)=>time(b.createdAt)-time(a.createdAt)||a.batchId.localeCompare(b.batchId)||a.serial-b.serial);refreshMonitor();},err));
    listeners.push(onSnapshot(query(collection(db,"recitationLogs"),where("source","==","qr-chit")),s=>{claimLogs=s.docs.map(d=>d.data());refreshMonitor();},err));
    listeners.push(onSnapshot(collection(db,"qrStudentTotals"),s=>{rawTotals=s.docs.map(d=>d.data());refreshMonitor();},err));
  }
  checkAccess.addEventListener("click",()=>connect(currentUser));
  onIdTokenChanged(auth,user=>{currentUser=user;connect(user).catch(e=>{root.hidden=false;content.hidden=false;status("QR setup error: "+e.message,true);});});
  changeMode("mixed");setSubject("ICT 8");
}

window.mountRecitationQrAdmin=mountQrAdmin;
})();
