(function(){
function init({db,fs}){
window.recitationRedeemStarted=true;
const api=window.RecitationQrApi.create({db,fs});
const call=(name,data)=>api[name](data);
const el=id=>document.getElementById(id);
const code=new URLSearchParams(location.hash.slice(1)).get("code")||"";
const validCode=/^[A-Za-z0-9_-]{43}$/.test(code);
let claimed=null;
let audio=null,sound=true,busy=false,checked=false;
try{sound=localStorage.getItem("rcChitSound")!=="off";}catch{}
function renderSound(){const ready=sound&&audio?.state==="running";el("soundButton").setAttribute("aria-pressed",String(Boolean(ready)));el("soundButton").setAttribute("aria-label",ready?"Mute sound":"Enable sound");el("soundLabel").textContent=!sound?"Off":ready?"On":"Enable";}
async function unlock(){
  if(!sound)return;
  try{const C=window.AudioContext||window.webkitAudioContext;if(!C)return;audio=audio||new C();if(audio.state==="suspended")await audio.resume();renderSound();}catch{}
}
function tone(success){
  if(!sound||!audio||audio.state!=="running")return;
  try{
    const frequencies=success?[523.25,659.25,783.99,1046.5]:[329.63,246.94];
    frequencies.forEach((freq,i)=>{
      const t=audio.currentTime+.02+i*.105,osc=audio.createOscillator(),gain=audio.createGain();
      osc.type="sine";osc.frequency.setValueAtTime(freq,t);gain.gain.setValueAtTime(.001,t);gain.gain.exponentialRampToValueAtTime(.12,t+.025);gain.gain.exponentialRampToValueAtTime(.001,t+.25);osc.connect(gain);gain.connect(audio.destination);osc.start(t);osc.stop(t+.26);
    });
  }catch{}
}
el("soundButton").addEventListener("click",()=>{sound=!(sound&&audio?.state==="running");try{localStorage.setItem("rcChitSound",sound?"on":"off");}catch{}renderSound();if(sound)unlock().then(()=>tone(document.body.dataset.view!=="errorView"));});
renderSound();
function show(view){for(const id of ["loadingView","claimView","successView","errorView"])el(id).hidden=id!==view;document.body.dataset.view=view;}
function text(id,v){el(id).textContent=v;}
const errors={
  redeemed:["QR CODE ALREADY REDEEMED!","This QR code has already been claimed and cannot be used again."],
  invalid:["INVALID QR CODE","This QR code is invalid or unrecognized. Ask your teacher for an official recitation chit."],
  disabled:["QR CODE DISABLED","This QR code is no longer active. Please contact your teacher."],
  "term-inactive":["NO ACTIVE TERM","Redemption is unavailable until your teacher sets the active academic term."],
  connection:["UNABLE TO VERIFY QR","The server response could not be confirmed. Check your connection and try again. If your claim was already completed, the code will be marked redeemed."]
};
function rejection(type){
  const [title,description]=errors[type]||errors.connection;
  text("errorTitle",title);text("errorExplanation",description);
  el("retryButton").hidden=type!=="connection"&&type!=="term-inactive";
  text("errorConfirmation",type==="connection"?"No new retry has been submitted. Check the chit status before trying again.":"No additional points were added.");
  show("errorView");tone(false);
}
function confetti(){
  if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const c=el("confetti");c.replaceChildren();
  for(let i=0;i<21;i++){const n=document.createElement("i");n.style.setProperty("--x",(i*47%100)+"%");n.style.setProperty("--c",["#9df3d6","#9ac9ff","#f5db9a","#c5b5ff"][i%4]);n.style.setProperty("--delay",(i%7)*.045+"s");n.style.setProperty("--dx",((i%5)-2)*19+"px");c.append(n);}
}
function success(data){
  claimed=data;
  text("successName",data.fullName);text("successId","Student ID: "+data.studentId);
  text("receivedPoints","+"+data.points);text("receivedUnit",data.points===1?"POINT":"POINTS");
  text("totalPoints",String(data.total));text("totalTerm",data.termName+" · "+data.schoolYear);
  show("successView");confetti();tone(true);
}
async function inspect(){
  if(!validCode){rejection("invalid");return;}
  show("loadingView");
  try{
    const r=await call("inspectQrChit",{code});
    if(r.status!=="unused"){rejection(r.status);return;}
    checked=true;
    text("subjectTitle",r.subject);document.title="Claim Recitation Points · "+r.subject;
    text("subjectHint","For Grade "+(r.subject==="ICT 10"?"10":"8")+" students only.");
    const mark=el("subjectMark");
    if(r.subject==="ICT 10"){
      mark.innerHTML='<svg width="32" height="25" viewBox="0 0 32 25" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="4" y="3" width="26" height="19" rx="3"/><rect x="1" y="9" width="5" height="7" rx="1" fill="currentColor"/><rect x="12" y="8" width="9" height="9" rx="1"/><path d="M8 6h18M8 19h18M14 6v2m3-2v2m3-2v2m-6 9v2m3-2v2m3-2v2"/><circle cx="26" cy="12" r="1.6"/></svg>';
    }else mark.textContent="</>";
    text("pointValue",String(r.points));text("pointUnit",r.points===1?"POINT":"POINTS");el("pointValue").parentElement.dataset.points=String(r.points);
    text("formError","");show("claimView");
  }catch(e){console.error("QR verification could not be completed.",e.code||"");rejection("connection");}
}
el("claimForm").addEventListener("submit",async e=>{
  e.preventDefault();if(busy||!checked)return;
  const id=el("studentId").value.trim();
  if(!id||id.length>128||id.includes("/")){text("formError","Please enter a valid Student ID.");el("studentId").focus();return;}
  // Unlock sound within the user gesture, before the server response.
  unlock();busy=true;el("claimButton").disabled=true;el("studentId").disabled=true;el("claimButton").textContent="VERIFYING…";text("formError","");
  try{
    const r=await call("redeemQrChit",{code,studentId:id});
    if(r.status==="success"){success(r);return;}
    if(r.status==="student-not-found"){text("formError","Student ID not found. Check your ID and try again.");tone(false);return;}
    if(r.status==="wrong-subject"){text("formError","This "+r.subject+" chit is exclusive to Grade "+(r.subject==="ICT 10"?"10":"8")+". Your section is not eligible.");tone(false);return;}
    if(r.status==="section-unassigned"){text("formError","Your section is not assigned to a subject yet. Please ask your ICT teacher. This chit has not been used.");tone(false);return;}
    rejection(r.status);
  }catch(e){if(e.code==="invalid-argument"){text("formError","Invalid Student ID. Check your ID and try again.");tone(false);}else{console.error("QR claim response not confirmed.",e.code||"");rejection("connection");}}
  finally{busy=false;el("claimButton").disabled=false;el("studentId").disabled=false;el("claimButton").textContent="CLAIM POINTS →";}
});
el("retryButton").addEventListener("click",()=>{unlock();inspect();});
function done(){
  if(claimed){try{sessionStorage.setItem("rcStudentId",claimed.studentId);}catch{}}
  location.replace(new URL("student.html",location.href).href);
}
el("successDone").addEventListener("click",done);el("errorDone").addEventListener("click",done);
inspect();

}
window.initRecitationRedeem=init;
})();
