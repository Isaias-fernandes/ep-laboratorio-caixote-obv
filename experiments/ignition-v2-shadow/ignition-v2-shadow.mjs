// Experimental only: deterministic, side-effect-free, no network or order execution.
export const VERSION='EP_IGNITION_V2';
const M1=60000, M5=300000,M15=900000;
const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
const std=x=>Math.sqrt(mean(x.map(y=>(y-mean(x))**2)));
const ema=(v,n)=>v.reduce((a,b)=>a+2/(n+1)*(b-a),v[0]);
const iso=t=>new Date(t).toISOString();
const finite=Number.isFinite;
const fail=(state,reason)=>({mode:'SHADOW_ONLY',status:'ABSTAIN',reason,event:null,state});
const validId=s=>typeof s==='string'&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(s);
function closedWindow(rows,ms,now,min,cap=160,maxLag=90000){
 if(!Array.isArray(rows))return {reason:'MISSING_DATA'};
 if(!rows.length)return {reason:'MISSING_DATA'};
 // Require sorted unique open times; at most one forming row, ignored without inspecting OHLCV.
 for(let i=0;i<rows.length;i++){
  const t=rows[i]?.t;
  if(!Number.isSafeInteger(t)||t<0||t%ms!==0||t>now||(i&&t<=rows[i-1].t))return {reason:'INVALID_TIME'};
 }
 const closed=rows.filter(b=>b.t+ms<=now).slice(-cap);
 if(closed.length<min)return {reason:'INSUFFICIENT_HISTORY'};
 const end=closed.at(-1).t+ms;
 // A feed missing an entire closed bar is stale, even if age is below maxLag.
 if(end!==Math.floor(now/ms)*ms||now-end>maxLag)return {reason:'STALE'};
 for(let i=0;i<closed.length;i++){
  const b=closed[i];
  if(i&&b.t!==closed[i-1].t+ms)return {reason:'GAP'};
  if(![b.o,b.h,b.l,b.c,b.v].every(finite)||Math.min(b.o,b.h,b.l,b.c)<=0||b.v<0||b.h<Math.max(b.o,b.c,b.l)||b.l>Math.min(b.o,b.c,b.h))return {reason:'INVALID_OHLCV'};
 }
 return {closed,end};
}
function ratio(n,d){return finite(n)&&finite(d)&&d>0?n/d:null}
function flow(a){
 if(!a.length||a.some(b=>!finite(b.q)||!finite(b.tq)||b.q<0||b.tq<0||b.tq>b.q))return null;
 return ratio(a.reduce((s,b)=>s+2*b.tq-b.q,0),a.reduce((s,b)=>s+b.q,0));
}
function atr(a){
 const x=a.slice(-15);return mean(x.slice(1).map((b,i)=>Math.max(b.h-b.l,Math.abs(b.h-x[i].c),Math.abs(b.l-x[i].c))));
}
function causalCusum(a){
 if(a.length<122)return null;
 const r=a.map((b,i)=>i?Math.log(b.c/a[i-1].c):0),n=60;let up=0,down=0,trigger=0;
 for(let i=61;i<r.length;i++){
  const s=std(r.slice(i-n,i));
  if(!finite(s)||s<=0){up=down=0;trigger=0;continue}
  const z=r[i]/s;
  up=Math.max(0,up+z-.25);down=Math.max(0,down-z-.25);
  trigger=up>=3?1:down>=3?-1:0;
  if(trigger)up=down=0;
 }
 return trigger===1?'BUY':trigger===-1?'SELL':'NONE';
}
function features(a,d,level,vpin){
 const b=a.at(-1),prior=a.slice(0,-1),unit=atr(prior),r=a.map((b,i)=>i?Math.log(b.c/a[i-1].c):0);
 const vol=ratio(b.v,mean(prior.slice(-20).map(b=>b.v))),accel=ratio(mean(a.slice(-3).map(b=>b.v)),mean(a.slice(-27,-3).map(b=>b.v)));
 const comp=r.length>=86?ratio(std(r.slice(-13,-1)),std(r.slice(-85,-13))):null;
 const nowFlow=flow(a.slice(-3)),beforeFlow=flow(a.slice(-6,-3));
 const extreme=d===1?Math.min(...prior.slice(-60).map(b=>b.l)):Math.max(...prior.slice(-60).map(b=>b.h));
 const traveled=100*d*(b.c/extreme-1),distance=unit>0?d*(b.c-level)/unit:null;
 const weakening=nowFlow===null||beforeFlow===null?null:d*nowFlow<d*beforeFlow&&d*nowFlow<.1;
 const exhaust=distance===null||weakening===null?'UNKNOWN':distance>=1.5&&weakening?'HIGH':distance>=1.5||weakening?'WATCH':'LOW';
 return {relativeVolume:vol,volumeAcceleration:accel,compression:comp,cusum:causalCusum(a),
  aggressiveFlow:nowFlow,flowAligned:nowFlow===null?null:d*nowFlow>=.1,previousAggressiveFlow:beforeFlow,
  vpinProxyRising:Number.isSafeInteger(vpin?.availableAt)&&vpin.availableAt>=0&&vpin.availableAt<=b.t+M1&&b.t+M1-vpin.availableAt<=15*M1&&finite(vpin?.delta)?vpin.delta>0:null,
  causalExtreme:{price:extreme,lookbackBars:60},traveledPct:traveled,breakoutDistanceAtr:distance,
  pressureWeakening:weakening,exhaustion:exhaust};
}
function confirmation(rows,ms,now,d){
 const w=closedWindow(rows,ms,now,26,80,ms);
 if(!w.closed)return {status:'UNAVAILABLE',reason:w.reason};
 const a=w.closed,c=a.map(b=>b.c),gap=d*(ema(c,7)-ema(c,25)),momentum=d*(c.at(-1)-c.at(-4));
 const q=flow(a.slice(-3));
 return {status:gap>0&&momentum>0?'ALIGNED':gap<0&&momentum<0?'OPPOSED':'MIXED',
  closeAt:iso(w.end),directionalFlow:q===null?null:d*q,emaDirection:Math.sign(gap),momentumDirection:Math.sign(momentum)};
}
function optionalContext(ctx,now,d){
 if(!ctx||!Number.isSafeInteger(ctx.availableAt)||ctx.availableAt<0||ctx.availableAt>now||now-ctx.availableAt>900000)return 'UNKNOWN';
 if(!['UP','DOWN','RANGE'].includes(ctx.regime))return 'UNKNOWN';
 return ctx.regime==='RANGE'?'RANGE':(d===1?ctx.regime==='UP':ctx.regime==='DOWN')?'ALIGNED':'OPPOSED';
}
// Adapter for output of the independently authored official-events radar; no calendar copied here.
// Only contemporaneous, directionless context; never a veto. No event risk means UNKNOWN, not safe.
function eventContext(r,now){
 const at=typeof r?.asOf==='string'?Date.parse(r.asOf):NaN;
 if(!finite(at)||at>now||now-at>60000||r.noRealOrders!==true||r.direction!==null||!['EVENT_WINDOW','NO_KNOWN_ACTIVE_WINDOW'].includes(r.riskStatus)||!Array.isArray(r.events))return {status:'UNKNOWN',coverage:'UNVERIFIED',eventIds:[]};
 if(r.events.some(e=>!validId(e?.id)||!finite(Date.parse(e.knownAt))||!finite(Date.parse(e.publishedAt))||Date.parse(e.knownAt)>at||Date.parse(e.publishedAt)>Date.parse(e.knownAt)||e.direction!==null))return {status:'UNKNOWN',coverage:'UNVERIFIED',eventIds:[]};
 if((r.riskStatus==='EVENT_WINDOW')!==Boolean(r.events.length))return {status:'UNKNOWN',coverage:'UNVERIFIED',eventIds:[]};
 return {status:r.riskStatus,asOf:iso(at),coverage:'UNVERIFIED',eventIds:r.events.map(e=>e.id)};
}
export function evaluateIgnition(input){
 const {symbol,source,now,m1,m5,m15,state=null,vpin=null,btc=null,eventRisk=null}=input??{};
 if(!validId(symbol)||!validId(source)||!Number.isSafeInteger(now)||now<0||now>8640000000000000)return fail(state,'INVALID_INPUT');
 if(state&&(state.version!==VERSION||state.symbol!==symbol||state.source!==source||!Number.isSafeInteger(state.lastProcessedCloseAt)||state.lastProcessedCloseAt%M1!==0||
   !(state.lastAlertCloseAt===null||Number.isSafeInteger(state.lastAlertCloseAt)&&state.lastAlertCloseAt%M1===0&&state.lastAlertCloseAt<=state.lastProcessedCloseAt&&typeof state.lastAlertId==='string')||typeof state.lastProcessedId!=='string'))return fail(state,'INVALID_STATE');
 const w=closedWindow(m1,M1,now,61);
 if(!w.closed)return fail(state,w.reason);
 if(state&&w.end<=state.lastProcessedCloseAt)return fail(state,w.end===state.lastProcessedCloseAt?'DUPLICATE_CANDLE':'OUT_OF_ORDER');
 const a=w.closed,b=a.at(-1),p=a.slice(-21,-1);
 const high=Math.max(...p.map(b=>b.h)),low=Math.min(...p.map(b=>b.l)),d=b.c>high?1:b.c<low?-1:0;
 const next={version:VERSION,symbol,source,lastProcessedCloseAt:w.end,lastProcessedId:[VERSION,symbol,source,w.end].join('|'),lastAlertCloseAt:state?.lastAlertCloseAt??null,lastAlertId:state?.lastAlertId??null};
 if(!d){
  const pre=features(a,1,high,vpin);
  if(['BUY','SELL'].includes(pre.cusum)&&pre.compression!==null&&pre.compression<=1&&pre.volumeAcceleration!==null&&pre.volumeAcceleration>=1.2)
   return {mode:'SHADOW_ONLY',status:'WATCH',reason:'COMPRESSED_ACCELERATION_WITH_CUSUM',event:null,state:next,
    watch:{direction:null,observedAt:iso(now),candleCloseAt:iso(w.end),compression:pre.compression,volumeAcceleration:pre.volumeAcceleration,
     cusumPressure:pre.cusum,noRealOrders:true,canPersistSignal:false}};
  return {mode:'SHADOW_ONLY',status:'NO_ALERT',reason:'NO_BREAKOUT',event:null,state:next};
 }
 const level=d===1?high:low;
 const f=features(a,d,level,vpin);
 const baseline=f.relativeVolume!==null&&f.relativeVolume>=1.5;
 // Additional acceleration route is experimental; neither route suppresses baseline alerts.
 const accelerated=f.relativeVolume!==null&&f.relativeVolume>=1&&f.volumeAcceleration!==null&&f.volumeAcceleration>=1.2;
 if(!baseline&&!accelerated)return {mode:'SHADOW_ONLY',status:'NO_ALERT',reason:'VOLUME_NOT_CONFIRMED',event:null,state:next};
 if(next.lastAlertCloseAt!==null&&w.end-next.lastAlertCloseAt<60*M1)return {mode:'SHADOW_ONLY',status:'NO_ALERT',reason:'COOLDOWN',event:null,state:next};
 const direction=d===1?'BUY':'SELL',q5=confirmation(m5,M5,now,d),q15=confirmation(m15,M15,now,d);
 const quality=q5.status==='ALIGNED'&&q15.status==='ALIGNED'?'BOTH_ALIGNED':
  [q5.status,q15.status].includes('OPPOSED')?'OPPOSED':
  [q5.status,q15.status].includes('UNAVAILABLE')?'INCOMPLETE':'MIXED';
 const detectedAt=iso(now),candleCloseAt=iso(w.end),btcStatus=optionalContext(btc,now,d),risk=eventContext(eventRisk,now);
 const coverage={flow:f.aggressiveFlow===null?'UNKNOWN':'AVAILABLE',vpin:f.vpinProxyRising===null?'UNKNOWN':'AVAILABLE',btc:btcStatus==='UNKNOWN'?'UNKNOWN':'AVAILABLE',m5:q5.status==='UNAVAILABLE'?'UNKNOWN':'AVAILABLE',m15:q15.status==='UNAVAILABLE'?'UNKNOWN':'AVAILABLE',events:risk.status==='UNKNOWN'?'UNKNOWN':'AVAILABLE'};
 coverage.completeness=Object.values(coverage).every(v=>v==='AVAILABLE')?'COMPLETE':'PARTIAL';
 const event={
  id:[VERSION,symbol,source,w.end,direction].join('|'),version:VERSION,mode:'SHADOW_ONLY',symbol,source,direction,
  candleOpenAt:iso(b.t),candleCloseAt,detectedAt,observedAt:detectedAt,
  simulatedEntryNotBefore:iso((Math.floor(now/M1)+1)*M1),referencePrice:b.c,
  referenceType:'CLOSED_M1_SIGNAL_REFERENCE_NOT_ENTRY',baseline,accelerated,level,
  quality:{classification:quality,m5:q5,m15:q15,btc:btcStatus,eventRisk:risk,coverage},
  features:f,noRealOrders:true
 };
 return {mode:'SHADOW_ONLY',status:'PRE_ALERT',reason:baseline?'BREAKOUT_VOLUME':'BREAKOUT_ACCELERATION',event,state:{...next,lastAlertCloseAt:w.end,lastAlertId:event.id}};
}
// Pure adapter. The caller MUST atomically preserve first receipt and stable ID, avoid UPDATE of observedAt,
// persist state separately, and never call the production writer from this module.
export function toTiDBObservation(event,existing=null){
 if(event?.version!==VERSION||event.mode!=='SHADOW_ONLY'||!event.noRealOrders||!validId(event.symbol)||!validId(event.source)||
 !['BUY','SELL'].includes(event.direction)||!finite(event.referencePrice)||event.referencePrice<=0||
 ![event.candleOpenAt,event.candleCloseAt,event.observedAt,event.detectedAt,event.simulatedEntryNotBefore].every(t=>typeof t==='string'&&finite(Date.parse(t)))||
 event.observedAt!==event.detectedAt||Date.parse(event.candleCloseAt)-Date.parse(event.candleOpenAt)!==M1||
 Date.parse(event.observedAt)<Date.parse(event.candleCloseAt)||Date.parse(event.simulatedEntryNotBefore)<=Date.parse(event.observedAt)||
 event.id!==[VERSION,event.symbol,event.source,Date.parse(event.candleCloseAt),event.direction].join('|'))throw new TypeError('INVALID_IGNITION_EVENT');
 if(existing!==null){
  if(existing.id!==event.id||existing.pattern!==VERSION||existing.data?.immutableReceipt!==true||!finite(Date.parse(existing.data.observedAt))||existing.created_at!==existing.data.observedAt)throw new TypeError('INVALID_EXISTING_RECEIPT');
  return structuredClone(existing); // preserve first observation on retry; storage must also enforce atomic insert-only.
 }
 return {id:event.id,symbol:event.symbol,interval:'1m',direction:event.direction,score:0,pattern:VERSION,status:'OBSERVED',
  candle_time:event.candleOpenAt,created_at:event.observedAt,updated_at:event.observedAt,
  data:structuredClone({...event,storage:'TiDB',immutableReceipt:true,observedAt:event.observedAt,reconstructed:false,noRealOrders:true})};
}

// Adapter to scanner row.raw and row.sources; caller supplies actual clock at evaluation.
// Mismatched confirmation venues are explicitly unavailable (not a veto).
// Current scanner returns OHLCV only, so q/tq and VPIN may be unknown.
export function evaluateIgnitionRow(row,previous,detectedAt,context={}){
 if(!row||!row.raw||!row.sources||!Number.isSafeInteger(detectedAt)||typeof row.updatedAt!=='string'||
   !finite(Date.parse(row.updatedAt))||Date.parse(row.updatedAt)>detectedAt)return fail(previous,'INVALID_SCANNER_ROW');
 const source=row.sources['1m'];
 const compatible=s=>s===source||(['BINANCE','BINANCE_DATA'].includes(s)&&['BINANCE','BINANCE_DATA'].includes(source));
 return evaluateIgnition({symbol:row.symbol,source,now:detectedAt,m1:row.raw['1m'],
  m5:compatible(row.sources['5m'])?row.raw['5m']:null,m15:compatible(row.sources['15m'])?row.raw['15m']:null,
  state:previous,btc:context.btc,vpin:context.vpin,eventRisk:context.eventRisk});
}
