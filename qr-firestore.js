(function(){
  const SUBJECTS=["ICT 8","ICT 10"];
  const subjectOf=d=>d?.subject===undefined?"ICT 8":d.subject;
  const TOKEN=/^[A-Za-z0-9_-]{43}$/;
  function randomToken(){
    return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
  }
  function ledgerId(studentId,schoolYear,termId){return studentId+"|"+schoolYear+"|"+termId;}
  const validId=id=>typeof id==="string"&&id.length>0&&id.length<=128&&!/[\/\u0000-\u001f\u007f]/.test(id)&&id!=="."&&id!=="..";
  function create({db,auth,fs}){
    const {doc,getDoc,getDocFromServer,runTransaction,serverTimestamp,increment}=fs;
    const serverRead=getDocFromServer||getDoc;
    const time=()=>serverTimestamp();
    const ref=(col,id)=>doc(db,col,id);
    async function generateQrBatch({requestId,quantities,subject="ICT 8"}){
      if(!auth?.currentUser)throw new Error("Please sign in as a teacher first.");
      if(!SUBJECTS.includes(subject))throw new Error("Select ICT 8 or ICT 10.");
      if(!TOKEN.test(requestId))throw new Error("Invalid generation request.");
      const uid=auth.currentUser.uid;
      const q={};
      let total=0;
      for(const n of [1,2,3,5]){
        const v=quantities?.[n]??0;
        if(!Number.isSafeInteger(v)||v<0||v>400)throw new Error("Enter valid whole-number quantities.");
        q[n]=v;total+=v;
      }
      if(total<1||total>400)throw new Error("Generate 1–400 chits per batch.");
      const batchId=requestId,batchRef=ref("qrBatches",batchId),tokens=[];
      for(const points of [1,2,3,5])for(let i=0;i<q[points];i++)tokens.push({code:randomToken(),points,serial:tokens.length+1});
      if(new Set(tokens.map(t=>t.code)).size!==tokens.length)throw new Error("Unique token generation failed. Please retry.");
      await runTransaction(db,async tx=>{
        const previous=await tx.get(batchRef);
        if(previous.exists()){
          const d=previous.data();
          if(d.createdBy!==uid||subjectOf(d)!==subject||[1,2,3,5].some(n=>(d.quantities[n]??0)!==q[n]))throw new Error("This request already belongs to a different batch.");
          return;
        }
        tx.set(batchRef,{batchId,subject,quantities:q,total,createdBy:uid,createdAt:time()});
        tokens.forEach(t=>tx.set(ref("qrChits",t.code),{batchId,subject,serial:t.serial,points:t.points,status:"unused",createdBy:uid,createdAt:time()}));
      });
      return {batchId,total,subject};
    }
    async function inspectQrChit({code}){
      if(!TOKEN.test(code))return {status:"invalid"};
      const s=await serverRead(ref("qrChits",code));
      if(!s.exists())return {status:"invalid"};
      const d=s.data();
      if(d.status==="redeemed")return {status:"redeemed"};
      if(d.status!=="unused")return {status:"disabled"};
      return [1,2,3,5].includes(d.points)&&SUBJECTS.includes(subjectOf(d))?{status:"unused",points:d.points,subject:subjectOf(d)}:{status:"invalid"};
    }
    async function disableQrChit({code}){
      if(!auth?.currentUser)throw new Error("Please sign in first.");
      if(!TOKEN.test(code))return {status:"invalid"};
      const qr=ref("qrChits",code);
      try{return await runTransaction(db,async tx=>{
        const snap=await tx.get(qr);
        if(!snap.exists())return {status:"invalid"};
        const status=snap.data().status;
        if(status!=="unused")return {status};
        tx.update(qr,{status:"disabled",disabledAt:time(),disabledBy:auth.currentUser.uid});
        return {status:"disabled"};
      });}catch(error){
        if(["permission-denied","aborted","failed-precondition"].includes(error.code)){
          const current=await inspectQrChit({code});
          if(current.status!=="unused")return current;
        }
        throw error;
      }
    }
    async function redeemOnce({code,studentId}){
      if(!TOKEN.test(code))return {status:"invalid"};
      if(!validId(studentId))return {status:"student-not-found"};
      const qr=ref("qrChits",code),studentRef=ref("students",studentId);
      return runTransaction(db,async tx=>{
        const chitSnap=await tx.get(qr);
        if(!chitSnap.exists())return {status:"invalid"};
        const chit=chitSnap.data();
        if(chit.status==="redeemed")return {status:"redeemed"};
        if(chit.status!=="unused")return {status:"disabled"};
        if(![1,2,3,5].includes(chit.points))return {status:"invalid"};
        const studentSnap=await tx.get(studentRef);
        if(!studentSnap.exists())return {status:"student-not-found"};
        const student=studentSnap.data();
        if(typeof student.fullName!=="string"||!student.fullName.trim())return {status:"student-not-found"};
        const subject=subjectOf(chit);
        if(!SUBJECTS.includes(subject))return {status:"invalid"};
        const subjectSettings=await tx.get(ref("settings","qrSubjectSections"));
        const settings=subjectSettings.exists()?subjectSettings.data():{};
        const section=student.section||"";
        const allowed=subject==="ICT 8"?settings.ict8Sections:settings.ict10Sections;
        const other=subject==="ICT 8"?settings.ict10Sections:settings.ict8Sections;
        if(!section||!Array.isArray(allowed)||!allowed.includes(section)||Array.isArray(other)&&other.includes(section)){
          const assigned=Array.isArray(other)&&other.includes(section);
          return {status:assigned?"wrong-subject":"section-unassigned",subject};
        }
        const cal=await tx.get(ref("settings","termCalendar"));
        let term;
        try{term=window.RecitationTerm.activeTerm(cal.exists()?cal.data():window.RecitationTerm.DEFAULT_CALENDAR);}catch{return {status:"term-inactive"};}
        if(term.id==="outOfTerm")return {status:"term-inactive"};
        const ledger=ref("qrStudentTotals",ledgerId(studentId,term.schoolYear,term.id));
        const existing=await tx.get(ledger);
        const old=existing.exists()?existing.data().points:0;
        if(!Number.isSafeInteger(old)||old<0)throw new Error("Point ledger requires teacher review.");
        const points=chit.points,name=student.fullName,total=old+points;
        // Security rules independently validate every field and require all four writes.
        tx.update(qr,{status:"redeemed",redeemedAt:time()});
        tx.update(studentRef,{totalPoints:increment(points),[window.RecitationTerm.termField(term)]:increment(points),latestAt:time(),latestPoints:points,latestTermId:term.id,latestTermName:term.name,updatedAt:time(),lastQrChit:code});
        tx.set(ref("recitationLogs","qr_"+code),{studentId,fullName:name,section,points,activity:"QR Chit Redemption",termId:term.id,termName:term.name,schoolYear:term.schoolYear,qrChitId:code,batchId:chit.batchId,createdAt:time(),source:"qr-chit"});
        tx.set(ledger,{studentId,schoolYear:term.schoolYear,termId:term.id,termName:term.name,points:total,lastQrChit:code,updatedAt:time()});
        return {status:"success",studentId,fullName:name,subject,points,total:window.RecitationTerm.termPoints(student,term)+points,termId:term.id,termName:term.name,schoolYear:term.schoolYear};
      });
    }
    async function redeemQrChit(data){
      // Firestore can reject a stale concurrent commit at rules evaluation instead of
      // returning an ABORTED retry. A server re-read distinguishes a consumed chit.
      for(let attempt=0;attempt<3;attempt++){
        try{return await redeemOnce(data);}
        catch(error){
          if(!["permission-denied","aborted","failed-precondition"].includes(error.code))throw error;
          const current=await inspectQrChit({code:data.code});
          if(current.status!=="unused")return current;
          if(attempt===2)throw error;
          await new Promise(resolve=>setTimeout(resolve,80+attempt*120));
        }
      }
    }
    return {generateQrBatch,inspectQrChit,disableQrChit,redeemQrChit};
  }
  window.RecitationQrApi={create,randomToken,ledgerId,subjectOf,SUBJECTS};
})();
