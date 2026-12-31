// Radar de eventos oficial, experimental, separado do EP: pure deterministic read-only.
// No fetch, scheduler, database, alerts, orders or direction inference.
// Official calendar verified 2026-12-31; knownAt creation cannot be backdated.
// See official-events.README.md for record contract and limitations.
const CALENDAR_VERIFIED_AT="2026-12-31T20:28:21Z";
function parseUtc(s){if(typeof s!=="string"||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s))return null;const n=Date.parse(s);return Number.isFinite(n)&&new Date(n).toISOString()===(s.length===20?s.slice(0,-1)+".000Z":s)?n:null}

function nyTime(day,hour,minute=0){const s=day+"T"+String(hour).padStart(2,"0")+":"+String(minute).padStart(2,"0")+":00Z",local=parseUtc(s);if(local===null)throw Error("invalid calendar day");const fmt=new Intl.DateTimeFormat("en-CA",{timeZone:"America/New_York",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hourCycle:"h23"});let candidate=local;for(let i=0;i<3;i++){const p=Object.fromEntries(fmt.formatToParts(new Date(candidate)).map(x=>[x.type,x.value]));let actual=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second);if(actual===local)return new Date(candidate).toISOString();candidate+=local-actual}throw Error("unresolvable NY time")}

function officialSource(value){return typeof value==="string"&&/^https:\/\/(?:(?:www\.)?(?:federalreserve\.gov|sec\.gov|bls\.gov|bea\.gov)|(?:www\.|home\.)?treasury\.gov)\/[^\\\s#]+$/.test(value)}

function calendar2027(knownAt=CALENDAR_VERIFIED_AT){const checked=parseUtc(knownAt),publishedAt="2026-11-12T17:45:00Z";if(checked===null||checked<parseUtc(CALENDAR_VERIFIED_AT))throw Error("knownAt must be actual verified acquisition time after publication");const source="https://www.federalreserve.gov/newsevents/pressreleases/monetary20261112a.htm",calendarSource="https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm",timeSource="https://www.federalreserve.gov/newsevents/pressreleases/monetary20250905a.htm";const meetings=[["01-26","01-27"],["03-16","03-17"],["04-27","04-28"],["06-08","06-09"],["07-27","07-28"],["09-14","09-15"],["10-26","10-27"],["11-16","11-17"]],rows=[];for(const [a,b] of meetings){const first="2027-"+a,last="2027-"+b,common={source,calendarSource,timeSource,publishedAt,knownAt,tentative:true,revision:1};if(a==="10-26"){rows.push({...common,timeSource:null,id:"fomc-2027-10-strategy",kind:"FOMC_STRATEGY",title:"FOMC monetary policy strategy meeting",startAt:nyTime(first,0),endAt:nyTime("2027-10-28",0),precision:"DATE_RANGE",note:"Full local meeting days; no routine rate decision or policy statement assumed."})}else{for(const [kind,h,m,t] of [["FOMC_DECISION",14,0,"FOMC policy decision (usual time)"],["FOMC_PRESS",14,30,"FOMC chair press conference (usual time)"]]){const startAt=nyTime(last,h,m);rows.push({...common,id:"fomc-"+last+"-"+kind,kind,title:t,startAt,endAt:startAt,precision:"USUAL_TIME_NOT_CONFIRMED"})}}}return rows}

function eventRadar(records,asOf,windows={}){
const now=parseUtc(asOf);if(now===null)throw Error("asOf requires exact UTC timestamp");
const cfg={preMinutes:60,postMinutes:120,newsPostMinutes:120,...windows};for(const k of ["preMinutes","postMinutes","newsPostMinutes"])if(!Number.isFinite(cfg[k])||cfg[k]<0||cfg[k]>1440)throw Error("invalid window "+k);
if(!Array.isArray(records))throw Error("records must be array");
const latest=new Map(),invalidKnown=new Set(),conflicted=new Set();
for(const r of records){if(!r||parseUtc(r.knownAt)===null||parseUtc(r.knownAt)>now)continue;const known=parseUtc(r.knownAt),pub=parseUtc(r.publishedAt);
if(typeof r.id!=="string"||!r.id||pub===null||pub>known||!officialSource(r.source)||!Number.isSafeInteger(r.revision)||r.revision<1||!["FOMC_DECISION","FOMC_PRESS","FOMC_STRATEGY","NEWS"].includes(r.kind)||(r.kind!=="NEWS"&&!/^https:\/\/(?:www\.)?federalreserve\.gov\//.test(r.source))){invalidKnown.add(typeof r.id==="string"?r.id:"invalid");continue}
let prev=latest.get(r.id);
if(!prev||known>parseUtc(prev.knownAt)||known===parseUtc(prev.knownAt)&&r.revision>prev.revision){latest.set(r.id,r);conflicted.delete(r.id)}
else if(known===parseUtc(prev.knownAt)&&r.revision===prev.revision&&JSON.stringify(r)!==JSON.stringify(prev)){conflicted.add(r.id)}}
const active=[],knownCalendar=[],knownNews=[];let cancelled=0,invalidWindow=0;
for(const [id,r] of latest){if(conflicted.has(id)||invalidKnown.has(id))continue;if(r.cancelled===true){cancelled++;continue}if(typeof r.title!=="string"||!r.title.trim()){invalidWindow++;continue}
const news=r.kind==="NEWS",start=news?parseUtc(r.publishedAt):parseUtc(r.startAt),end=news?start:parseUtc(r.endAt);if(start===null||end===null||end<start||news&&start>now){invalidWindow++;continue}
(news?knownNews:knownCalendar).push(id);const pre=news?0:cfg.preMinutes,post=news?cfg.newsPostMinutes:cfg.postMinutes;
if(now<start-pre*60000||now>end+post*60000)continue;active.push({id:r.id,kind:r.kind,title:r.title,source:r.source,knownAt:r.knownAt,publishedAt:r.publishedAt,startAt:new Date(start).toISOString(),endAt:new Date(end).toISOString(),phase:now<start?"PRE":now>end?"POST":"EVENT",tentative:news?false:r.tentative!==false,precision:news?"PUBLISHED_TIMESTAMP":r.precision??"UNVERIFIED",risk:"VOLATILITY_CONTEXT",direction:null})}
active.sort((a,b)=>a.startAt.localeCompare(b.startAt)||a.id.localeCompare(b.id));return {asOf,riskStatus:active.length?"EVENT_WINDOW":"NO_KNOWN_ACTIVE_WINDOW",direction:null,noRealOrders:true,coverage:{knownCalendar:knownCalendar.length,knownNews:knownNews.length,cancelled,invalidKnown:invalidKnown.size,conflicted:conflicted.size,invalidWindow,completeness:"UNVERIFIED"},events:active}}

export {CALENDAR_VERIFIED_AT,parseUtc,nyTime,officialSource,calendar2027,eventRadar};
