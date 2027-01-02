// Independent rollout plan. Not imported by the official collector. No network, credentials or writes.
export const PILOT = Object.freeze(["HYPEUSDT","WLFIUSDT","TRUMPUSDT","JTOUSDT","JASMYUSDT","LITUSDT","OKBUSDT","REUSDT","WUSDT","STRKUSDT"]);
export const LAB = Object.freeze(["BTCUSDT","ETHUSDT","SOLUSDT","BNBUSDT","XRPUSDT","ADAUSDT","DOGEUSDT","AVAXUSDT","LINKUSDT","DOTUSDT","LTCUSDT","BCHUSDT","TRXUSDT","UNIUSDT","AAVEUSDT","SUIUSDT","NEARUSDT","APTUSDT","ARBUSDT","OPUSDT","XLMUSDT","HBARUSDT","PEPEUSDT","ETCUSDT","ATOMUSDT","TIAUSDT","XTZUSDT","LDOUSDT","SEIUSDT","FILUSDT","INJUSDT","RUNEUSDT","ALGOUSDT","FETUSDT","GALAUSDT","SANDUSDT","MANAUSDT","CRVUSDT","DYDXUSDT","JUPUSDT","WIFUSDT","BONKUSDT","SHIBUSDT","STXUSDT","IMXUSDT","RENDERUSDT","THETAUSDT","VETUSDT","ZECUSDT","PAXGUSDT","TAOUSDT","QNTUSDT","DASHUSDT","COMPUSDT","POLUSDT","PYTHUSDT","ENAUSDT","ONDOUSDT","WLDUSDT","RSRUSDT"]);
export const PRIORITY = Object.freeze(["QNTUSDT","ZECUSDT","BTCUSDT","ETHUSDT"]);
const FIVE_MIN = 300000;
const canonical = [...PRIORITY, ...LAB.filter(s=>!PRIORITY.includes(s))];
export const GROUPS = Object.freeze(Array.from({length:6},(_,i)=>Object.freeze(canonical.slice(i*10,i*10+10))));
export function planExpansion({mode='OFF',slot,capacityApproved=false}={}) {
  if (mode==='OFF') return {pilot:[...PILOT],expansion:[],mode,reason:'DEFAULT_OFF'};
  if (mode==='MANUAL_FOUR') return {pilot:[...PILOT],expansion:[...PRIORITY],mode,reason:'MANUAL_VALIDATION_ONLY'};
  if (mode!=='ROTATE_TEN'||capacityApproved!==true) throw Error('unapproved mode or capacity');
  const t=Date.parse(slot);
  if (!Number.isFinite(t)||t%FIVE_MIN!==0||new Date(t).toISOString()!==slot) throw Error('invalid UTC slot');
  const group=(t/FIVE_MIN)%GROUPS.length;
  return {pilot:[...PILOT],expansion:[...GROUPS[group]],mode,group,nominalExpansionMinutes:30};
}
export function auditCoverage(records, now, maxAgeMinutes=30) {
  if(!Number.isFinite(now)||!Number.isFinite(maxAgeMinutes)||maxAgeMinutes<=0)throw Error('invalid audit time');
  const latest=new Map();
  for(const r of records) {
    if(!LAB.includes(r.symbol)&&!PILOT.includes(r.symbol))continue;
    const time=Date.parse(r.observedAt);
    if(!Number.isFinite(time)||time>now)continue;
    const previous=latest.get(r.symbol);
    // An ambiguous duplicate cannot hide a failed evaluation.
    if(!previous||time>previous.time||(time===previous.time&&r.status==='INSUFFICIENT_DATA'))latest.set(r.symbol,{...r,time});
  }
  const bySymbol=[...PILOT,...LAB].map(symbol=>{
    const r=latest.get(symbol);
    const ageMinutes=r?(now-r.time)/60000:null;
    let status='MISSING';
    if(r)status=r.status!=='SIGNAL'&&r.status!=='NO_SIGNAL'?'INSUFFICIENT_DATA':ageMinutes>maxAgeMinutes?'STALE':'VALID';
    return {symbol,cohort:PILOT.includes(symbol)?'PILOT10':'LAB60',ageMinutes,status};
  });
  const tally=rows=>Object.fromEntries(['VALID','STALE','MISSING','INSUFFICIENT_DATA'].map(k=>[k,rows.filter(r=>r.status===k).length]));
  return {pilot:tally(bySymbol.filter(x=>x.cohort==='PILOT10')),lab:tally(bySymbol.filter(x=>x.cohort==='LAB60')),bySymbol};
}
