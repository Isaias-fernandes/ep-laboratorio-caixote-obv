// Optional observer integration. Does not touch A/B objects, checkpoints, scores or orders.
import {evaluateIgnitionRow,toTiDBObservation,VERSION} from '../experiments/ignition-v2-shadow/ignition-v2-shadow.mjs';
import {calendar2027,eventRadar,CALENDAR_VERIFIED_AT} from '../experiments/ignition-v2/official-events.mjs';
export const CONTRACT='EP_IGNITION_V2_ATOMIC_V1';
const BASE='https://ep-whale-api.isaiasf59.workers.dev';
const RESUME='/ingest/ignition-v2/resume', COMMIT='/ingest/ignition-v2/commit';
const safe=s=>typeof s==='string'&&/^[A-Z0-9_.:-]{1,40}$/.test(s);
const iso=t=>new Date(t).toISOString();
const canon=s=>['BINANCE','BINANCE_DATA'].includes(s)?'BINANCE_SPOT':s;
export const stateKey=(symbol,source)=>[VERSION,'STATE',symbol,source].join('|');
export async function ignitionRequest(path,body,{fetcher=fetch,token=process.env.EP_SIGNAL_INGEST_TOKEN}={}){
 if(!token||!(path===RESUME&&!body||path===COMMIT&&body))throw Error('Ignition route unavailable');
 const r=await fetcher(BASE+path,{method:body?'POST':'GET',redirect:'error',signal:AbortSignal.timeout(5000),
  headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 // No retry: next scan resumes via confirmed checkpoint. An uncertain commit is not a failed signal.
 if(!r.ok)throw Error('Ignition HTTP '+r.status);
 const v=await r.json();if(v?.ok!==true||v.contract!==CONTRACT)throw Error('Ignition atomic contract unavailable');
 return v;
}
const inactive=()=>({enabled:false,start:async()=>({status:'DISABLED'}),observe:()=>({status:'DISABLED'}),flush:async()=>({status:'DISABLED'})});
export function createIgnitionCollector({enabled=process.env.EP_IGNITION_SHADOW==='1',call=ignitionRequest,clock=Date.now,warn=console.warn}={}){
 if(!enabled)return inactive();
 let ready=false;
 const previous=new Map(),pending=new Map();
 return {
  enabled:true,
  async start(){
   try{
    const r=await call(RESUME);
    if(r?.ok!==true||r.contract!==CONTRACT||!Array.isArray(r.rows)||r.rows.length>200)throw Error('Invalid ignition resume');
    for(const x of r.rows){
     const s=x?.payload,k=x?.stateKey;
     if(s?.version!==VERSION||!safe(s.symbol)||!safe(s.source)||k!==stateKey(s.symbol,s.source)||previous.has(k)||
      !Number.isSafeInteger(s.lastProcessedCloseAt)||s.lastProcessedCloseAt%60000!==0||
      s.lastProcessedId!==[VERSION,s.symbol,s.source,s.lastProcessedCloseAt].join('|')||
      s.lastAlertCloseAt!==null&&(!Number.isSafeInteger(s.lastAlertCloseAt)||s.lastAlertCloseAt>s.lastProcessedCloseAt||
      !['BUY','SELL'].some(d=>s.lastAlertId===[VERSION,s.symbol,s.source,s.lastAlertCloseAt,d].join('|'))))throw Error('Invalid ignition state');
     previous.set(k,s);
    }
    ready=true;return {status:'READY',states:previous.size};
   }catch{ready=false;previous.clear();warn('Ignition shadow unavailable; A/B unaffected');return {status:'UNAVAILABLE'}}
  },
  observe(row){
   if(!ready)return {status:'UNAVAILABLE'};
   try{
    const detectedAt=clock(),source=canon(row?.sources?.['1m']);
    if(!safe(row?.symbol)||!safe(source))return {status:'ABSTAIN',reason:'INVALID_SOURCE'};
    const k=stateKey(row.symbol,source);
    // Only one new observation per symbol/source within a scan. Never replay historical bars.
    if(pending.has(k))return {status:'ABSTAIN',reason:'DUPLICATE_SCAN_ASSET'};
    const prior=previous.get(k)??null;
    const normalized={...row,sources:Object.fromEntries(Object.entries(row.sources).map(([t,s])=>[t,canon(s)]))};
    let eventRisk=null;
    try{if(detectedAt>=Date.parse(CALENDAR_VERIFIED_AT))eventRisk=eventRadar(calendar2027(),iso(detectedAt));}catch{/* unknown, not a veto */}
    const result=evaluateIgnitionRow(normalized,prior,detectedAt,{eventRisk});
    if(result.status==='ABSTAIN')return result;
    const state={...result.state,observationAt:iso(detectedAt),coverage:{mode:'LATEST_CLOSED_M1_ONLY',
       missedM1SincePrior:prior?Math.max(0,(result.state.lastProcessedCloseAt-prior.lastProcessedCloseAt)/60000-1):null,
       sourceProvider:row.sources['1m'],acquiredAt:row.updatedAt},
       lastObservationStatus:result.status,lastObservationReason:result.reason??null,watch:result.status==='WATCH'?result.watch:null};
    // WATCH is a state-only observation, never a signal or receipt history.
    const event=result.event?toTiDBObservation(result.event):null;
    if(event){event.data.sourceProvider=row.sources['1m'];event.data.acquiredAt=row.updatedAt;}
    const transition={stateKey:k,expectedPreviousId:prior?.lastProcessedId??null,state,event};
    pending.set(k,transition);
    return result;
   }catch{warn('Ignition shadow asset failure; A/B unaffected');return {status:'ABSTAIN',reason:'OBSERVER_FAILURE'}}
  },
  async flush(){
   if(!ready)return {status:'UNAVAILABLE',acknowledged:0};
   const transitions=[...pending.values()];
   let acked=0;
   try{
    // At most five bounded requests after official persist. Each batch commits atomically; no market requests.
    if(!transitions.length)return {status:'EMPTY',acknowledged:0};
    if(transitions.length>100)throw Error('Ignition capacity exceeded');
    for(let offset=0;offset<transitions.length;offset+=20){
    const batch=transitions.slice(offset,offset+20), body={contract:CONTRACT,transitions:batch};
    if(Buffer.byteLength(JSON.stringify(body))>900000)throw Error('Ignition batch too large');
    const r=await call(COMMIT,body);
    if(r?.ok!==true||r.contract!==CONTRACT||!Array.isArray(r.acks)||r.acks.length!==batch.length)throw Error('Invalid ignition ACK');
    const received=new Map();
    for(const ack of r.acks){
     const expected=pending.get(ack?.stateKey);
     if(!expected||!batch.includes(expected)||received.has(ack.stateKey)||ack.lastProcessedId!==expected.state.lastProcessedId||
      ack.receiptId!==(expected.event?.id??null)||(!expected.event&&ack.firstObservedAt!==null)||
      (expected.event&&(!Number.isFinite(Date.parse(ack.firstObservedAt))||Date.parse(ack.firstObservedAt)>Date.parse(expected.event.created_at))))throw Error('Invalid ignition ACK identity');
     received.set(ack.stateKey,ack);
    }
    for(const t of batch){previous.set(t.stateKey,t.state);pending.delete(t.stateKey);acked++;}
    }
    return {status:'COMMITTED',acknowledged:acked};
   }catch{ready=false;pending.clear();warn('Ignition receipt not confirmed; resume next scan; A/B unaffected');return {status:acked?'PARTIAL':'UNCONFIRMED',acknowledged:acked}}
  }
 };
}
