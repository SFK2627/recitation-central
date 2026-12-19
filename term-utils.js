(function(){
const LEGACY_YEAR = "2026-2027";
const DEFAULT_CALENDAR = {term1Start:"2026-06-01",term2Start:"2026-09-07",term3Start:"2027-01-04"};
const TERM_KEYS = ["term1","term2","term3","outOfTerm"];
function validDate(s) {
  if(typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const n=new Date(s+"T00:00:00Z");
  return Number.isFinite(n.getTime()) && n.toISOString().slice(0,10)===s;
}
function dateKey(date=new Date()) {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone:"Asia/Manila",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(date);
  const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
  return p.year+"-"+p.month+"-"+p.day;
}
function nextYearStart(start) {
  const y=Number(start.slice(0,4))+1;
  const candidate=y+start.slice(4);
  return validDate(candidate)?candidate:y+"-03-01";
}
function validCalendar(c) {
  return !!c && [c.term1Start,c.term2Start,c.term3Start].every(validDate) &&
    c.term1Start<c.term2Start && c.term2Start<c.term3Start && c.term3Start<nextYearStart(c.term1Start);
}
function activeTerm(calendar=DEFAULT_CALENDAR, date=new Date()) {
  if(!validCalendar(calendar)) throw new Error("Invalid term calendar");
  const key=dateKey(date), y=Number(calendar.term1Start.slice(0,4)), schoolYear=y+"-"+(y+1);
  let id="outOfTerm";
  if(key>=calendar.term1Start && key<calendar.term2Start) id="term1";
  else if(key>=calendar.term2Start && key<calendar.term3Start) id="term2";
  else if(key>=calendar.term3Start && key<nextYearStart(calendar.term1Start)) id="term3";
  return {id,name:id==="outOfTerm"?"Outside Term":"Term "+id.slice(-1),schoolYear};
}
function termField(term) {
  return term.schoolYear===LEGACY_YEAR ? "termTotals."+term.id : "termTotalsByYear."+term.schoolYear+"."+term.id;
}
function number(v) { return typeof v==="number" && Number.isFinite(v) ? v : 0; }
function termPoints(student,term) {
  if(!student) return 0;
  if(term.id==="allTime") return number(student.totalPoints);
  if(term.schoolYear!==LEGACY_YEAR) return number(student.termTotalsByYear?.[term.schoolYear]?.[term.id]);
  const totals=student.termTotals||{};
  const explicit=number(totals[term.id]);
  if(term.id!=="term1") return explicit;
  const later=Object.values(student.termTotalsByYear||{}).reduce((sum,year)=>sum+TERM_KEYS.reduce((a,k)=>a+number(year?.[k]),0),0);
  const assigned=TERM_KEYS.reduce((a,k)=>a+number(totals[k]),0)+later;
  return explicit+Math.max(0,number(student.totalPoints)-assigned);
}
window.RecitationTerm={LEGACY_YEAR,DEFAULT_CALENDAR,activeTerm,termField,termPoints,validCalendar,dateKey};

})();
