(function(){
const THEMES={
  1:{ink:[12,112,97],light:[231,248,240],label:"1 POINT"},
  2:{ink:[28,81,166],light:[234,242,255],label:"2 POINTS"},
  3:{ink:[111,56,151],light:[246,236,255],label:"3 POINTS"},
  5:{ink:[180,83,9],light:[255,237,213],label:"5 POINTS"}
};
function redemptionUrl(code,pageUrl=location.href){
  // The secret stays in the URL fragment, not in the hosting server's request logs.
  const url=new URL("redeem.html",pageUrl);
  url.hash="code="+encodeURIComponent(code);
  return url.href;
}
function pdfFilename(subject="ICT 8",date=new Date()){
  if(subject instanceof Date){date=subject;subject="ICT 8";}
  if(!["ICT 8","ICT 10"].includes(subject))throw new Error("Invalid subject.");
  const parts=Object.fromEntries(new Intl.DateTimeFormat("en-US",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h12"}).formatToParts(date).map(({type,value})=>[type,value]));
  return `${subject.replace(" ","")}_Recitation-Chits_${parts.year}-${parts.month}-${parts.day}_${parts.hour}-${parts.minute}-${parts.second}-${parts.dayPeriod}.pdf`;
}
function printChits(batch,chits,{pageUrl=location.href,jsPDF=window.jspdf?.jsPDF,qrFactory=window.qrcode,save=true}={}){
  if(typeof jsPDF!=="function"||typeof qrFactory!=="function")throw new Error("PDF/QR libraries did not load. Check internet and retry.");
  if(!batch||!Array.isArray(chits)||chits.length!==batch.total)throw new Error("Batch records are incomplete. Reload the batch before printing.");
  if(new Set(chits.map(c=>c.id)).size!==chits.length||chits.some(c=>!THEMES[c.points]))throw new Error("Invalid batch records.");
  const subject=batch.subject===undefined?"ICT 8":batch.subject;
  if(!["ICT 8","ICT 10"].includes(subject)||chits.some(c=>(c.subject===undefined?"ICT 8":c.subject)!==subject))throw new Error("Batch contains mismatched subjects. Printing is blocked.");
  const doc=new jsPDF({orientation:"portrait",unit:"mm",format:"a4",compress:true});
  const ordered=[...chits].sort((a,b)=>a.serial-b.serial);
  // A4 portrait: 7 columns x 10 rows (70 square chits per sheet).
  // Center the grid automatically: 198.5 mm wide, with 5.75 mm side margins.
  // Preserve the QR quiet zone, serial label, point band and safe cutting space.
  const w=27.5,h=27.5,gapX=1,gapY=1,top=6.5,cols=7,rows=10;
  const perPage=cols*rows;
  const gridWidth=cols*w+(cols-1)*gapX;
  const left=(doc.internal.pageSize.getWidth()-gridWidth)/2;
  const stroke=(rgb)=>doc.setDrawColor(...rgb);
  const fill=(rgb)=>doc.setFillColor(...rgb);
  const ink=(rgb)=>doc.setTextColor(...rgb);
  function txt(value,x,y,size,bold=false,opts={}){
    doc.setFont("helvetica",bold?"bold":"normal");doc.setFontSize(size);doc.text(String(value),x,y,opts);
  }
  // Compact white vector artwork, entirely inside the existing header band.
  function electronics(x,y){
    stroke([255,255,255]);fill([255,255,255]);doc.setLineWidth(.13);
    // Microcontroller board silhouette, USB connector, pin headers and IC.
    doc.roundedRect(x+1.15,y+.73,4.65,2.76,.35,.35,"S");
    doc.rect(x+.8,y+1.52,1.03,1.18,"F");
    doc.rect(x+2.5,y+1.5,1.6,1.26,"S");
    for(let j=0;j<5;j++){
      doc.circle(x+1.87+j*.70,y+1.04,.10,"F");
      doc.circle(x+1.87+j*.70,y+3.15,.10,"F");
    }
    doc.circle(x+5.12,y+1.87,.28,"S");
    doc.circle(x+5.12,y+2.57,.13,"F");
    // Integrated circuit and its pins.
    const cx=x+w-3.05,cy=y+2.1;
    doc.rect(cx-1.05,cy-.83,2.1,1.66,"S");
    for(let j=0;j<3;j++){
      const px=cx-.65+j*.65;
      doc.line(px,cy-.83,px,cy-1.32);
      doc.line(px,cy+.83,px,cy+1.32);
    }
    doc.circle(cx-.58,cy-.43,.13,"F");
  }
  ordered.forEach((c,i)=>{
    if(i&&i%perPage===0)doc.addPage();
    const index=i%perPage,x=left+(index%cols)*(w+gapX),y=top+Math.floor(index/cols)*(h+gapY);
    const theme=THEMES[c.points];
    fill([255,255,255]);stroke(theme.ink);doc.setLineWidth(.18);doc.rect(x,y,w,h,"FD");
    fill(theme.ink);doc.rect(x+.1,y+.1,w-.2,4.1,"F");
    ink([255,255,255]);txt(subject,x+w/2,y+3.1,8,true,{align:"center"});
    if(subject==="ICT 10")electronics(x,y);else{txt("</>",x+1.2,y+2.9,5,true);txt("{}",x+w-3.7,y+2.9,5,true);}
    const qr=qrFactory(0,"M");qr.addData(redemptionUrl(c.id,pageUrl));qr.make();
    const modules=qr.getModuleCount(),square=17,cell=square/(modules+8),qx=x+(w-square)/2,qy=y+4.5;
    ink(theme.ink);txt(batch.batchId.slice(0,7).toUpperCase()+" / "+String(c.serial).padStart(3,"0"),x+w/2,y+23.5,4.8,false,{align:"center"});
    fill(theme.light);doc.rect(x+.1,y+24.3,w-.2,3.1,"F");
    ink(theme.ink);txt(c.points+" RECITATION "+(c.points===1?"POINT":"POINTS"),x+w/2,y+26.65,5.2,true,{align:"center"});
    fill([255,255,255]);doc.rect(qx,qy,square,square,"F");
    fill([0,0,0]);
    // Vector modules with four-module quiet zone; no raster image or interpolation.
    for(let row=0;row<modules;row++){
      for(let col=0;col<modules;){
        if(!qr.isDark(row,col)){col++;continue;}
        let end=col+1;while(end<modules&&qr.isDark(row,end))end++;
        doc.rect(qx+(4+col)*cell,qy+(4+row)*cell,(end-col)*cell,cell,"F");col=end;
      }
    }
    // Cutting guides outside artwork.
    stroke([150,160,170]);doc.setLineWidth(.12);
    for(const [xx,yy,dx,dy] of [[x,y,-.8,0],[x,y,0,-.8],[x+w,y,.8,0],[x+w,y,0,-.8],[x,y+h,-.8,0],[x,y+h,0,.8],[x+w,y+h,.8,0],[x+w,y+h,0,.8]])doc.line(xx,yy,xx+dx,yy+dy);
  });
  const pages=doc.getNumberOfPages();
  for(let p=1;p<=pages;p++){doc.setPage(p);ink([110,120,135]);txt("RECITATION CENTRAL  |  "+subject+"  |  "+batch.batchId.slice(0,12).toUpperCase()+"  |  "+p+" / "+pages,105,294,6.2,false,{align:"center"});}
  if(save)doc.save(pdfFilename(subject));
  return doc;
}

window.RecitationQrPrint={redemptionUrl,printChits,pdfFilename};
})();
