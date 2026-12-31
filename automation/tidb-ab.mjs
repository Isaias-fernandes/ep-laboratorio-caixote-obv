import {trackExperiment} from './track-experiment.mjs';
const base='https://ep-whale-api.isaiasf59.workers.dev';
const day=86400000;
const iso=t=>new Date(t).toISOString();
// A retry sends the exact same stable IDs, payload and observedAt; the TiDB
// insert/update guard is idempotent for this endpoint. Never retry a 4xx other
// than a transient 429, and never retry unknown POST routes.
const transient=new Set([429,502,503,504]);
export async function request(path,body,{fetcher=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms)),token=process.env.EP_SIGNAL_INGEST_TOKEN}={}){
  if(!token)throw Error('Token de ingestão ausente');
  const payload=body?JSON.stringify(body):undefined;
  const retryable=!body||path==='/ingest/h1';
  const delays=[1000,3000];
  for(let attempt=0;;attempt++){
    let r;
    try{
      r=await fetcher(base+path,{redirect:'error',signal:AbortSignal.timeout(30000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        ...(body?{method:'POST',body:payload}:{})});
    }catch(error){
      // A timeout may mean the batch committed. Reusing its exact content is safe.
      if(!retryable||attempt>=delays.length||!['TimeoutError','AbortError','TypeError'].includes(error?.name))throw error;
      console.warn('TiDB A/B transport retry',path.split('?')[0],attempt+1);
      await wait(delays[attempt]);continue;
    }
    if(!r.ok){
      if(retryable&&transient.has(r.status)&&attempt<delays.length){
        // Honor simple Retry-After seconds, but keep recovery bounded.
        const raw=r.headers?.get?.('retry-after'),after=raw?Number(raw):NaN;
        if(Number.isFinite(after)&&after>15)throw Object.assign(Error('TiDB A/B HTTP '+r.status),{status:r.status});
        console.warn('TiDB A/B retry',path.split('?')[0],r.status,attempt+1);
        await wait(Math.max(delays[attempt],Number.isFinite(after)&&after>=0?after*1000:0));continue;
      }
      throw Object.assign(Error('TiDB A/B HTTP '+r.status),{status:r.status});
    }
    const result=await r.json();
    if(result.ok!==true)throw Error('Resposta inválida');
    return result;
  }
}
// Capture only remotely acknowledged state before any signal is updated.
// A fallback snapshot is intentionally not treated as already persisted.
export function snapshotPersistedEvents(events){
  return new Map(events.map(e=>[e.id,JSON.stringify(e)]));
}
export function changedEvents(events,baseline){
  if(!baseline)return events;
  return events.filter(e=>baseline.get(e.id)!==JSON.stringify(e));
}
export async function resume(call=request){
  const events=[],latest=[];
  let after='';
  for(;;){
    const {rows}=await call('/ingest/models-ab/resume?after='+encodeURIComponent(after));
    if(!Array.isArray(rows))throw Error('Estado ausente');
    for(const row of rows){
      if(!row.signal_id.startsWith('ep-ab-v1:')||!row.payload)throw Error('Registro inesperado');
      (row.pattern==='EP_AB_STATE'?latest:events).push(row.payload);
    }
    if(rows.length<100)return {events,latest};
    if(after===rows.at(-1).signal_id)throw Error('Cursor repetido');
    after=rows.at(-1).signal_id;
  }
}
export function confirm(events){
  const seen=new Set(events.filter(x=>x.model==='A_B').map(x=>x.bId));
  const index=new Map();
  for(const e of events.filter(x=>x.model==='A')){
    const key=[e.ruleVersion,e.symbol,e.side].join('|');
    if(!index.has(key))index.set(key,[]);
    index.get(key).push(e);
  }
  for(const b of events.filter(x=>x.model==='B'&&x.status==='OPEN'&&!seen.has(x.id))){
    const a=index.get([b.ruleVersion,b.symbol,b.side].join('|'))?.filter(x=>
      x.entryTime<=b.entryTime&&b.entryTime-x.entryTime<=day).sort((x,y)=>y.entryTime-x.entryTime)[0];
    if(!a)continue;
    events.push({...structuredClone(b),id:'pair:'+b.id,model:'A_B',aId:a.id,bId:b.id,
      leadMinutes:(b.entryTime-a.entryTime)/60000,aScore:a.score,bScore:b.score,
      ...(a.timingV1?{timingAtA:a.timingV1}:{}),...(b.timingV1?{timingAtB:b.timingV1}:{})});
    seen.add(b.id);
  }
}
export function update(e,candles,now=Date.now()){
  if(e.status==='CLOSED')return;
  let high=e.mfe||0,low=e.mae||0;
  const start=e.audit?.last??e.entryTime;
  for(const c of candles){
    if(c.t<=start||c.t>=e.entryTime+60000+7*day||c.t+60000>now)continue;
    const buy=e.side==='BUY';
    const fav=100*(buy?c.h/e.entry-1:1-c.l/e.entry);
    const adv=100*(buy?c.l/e.entry-1:1-c.h/e.entry);
    if(fav>high){high=fav;e.minutesToMfe=(c.t-e.entryTime)/60000}
    if(adv<low){low=adv;e.minutesToMae=(c.t-e.entryTime)/60000}
  }
  trackExperiment(e,candles.filter(c=>c.t+60000<=now),60000,7*day,now);
}
export async function persist(events,latest,call=request,timingObservations=[],shadowRecords=[],institutionalRecords=[],baseline=null){
  const observedAt=iso(Date.now());
  async function send(records,stage){
    let page=[],size=0,acknowledged=0;
    async function flush(){
      if(!page.length)return;
      let receipt;
      try{receipt=await call('/ingest/h1',{source:'ep-lab-h1-v1',observedAt,candles:[],signals:page});}
      catch(error){throw Error('TiDB '+stage+' ('+acknowledged+'/'+records.length+' acknowledged): '+error.message,{cause:error});}
      if(receipt.storedSignals!==page.length)throw Error('Lote A/B incompleto: '+stage);
      acknowledged+=page.length;
      page=[];size=0;
    }
    for(const r of records){
      const n=Buffer.byteLength(JSON.stringify(r))+1;
      if(n>900000)throw Error('Evento grande demais');
      if(size+n>900000||page.length>=100)await flush();
      page.push(r);size+=n;
    }
    await flush();
    console.log('TiDB A/B stage',stage,acknowledged+'/'+records.length);
  }
  const changed=changedEvents(events,baseline);
  console.log('TiDB A/B delta',changed.length+'/'+events.length);
  await send(changed.map(e=>({id:'ep-ab-v1:'+e.id,symbol:e.symbol,interval:'1m',direction:e.side,
    status:e.status,score:e.score,pattern:'EP_AB_'+e.model,candle_time:iso(e.entryTime),
    created_at:iso(e.entryTime+60000),updated_at:observedAt,data:e})),'events');
  // Write the transition history before advancing its checkpoint in TiDB.
  await send(timingObservations,'timing');
  // Shadow receipts precede their independent state checkpoint.
  let shadowWriteError=null;
  try{await send(shadowRecords,'motor2-shadow');}catch(e){shadowWriteError=e;console.error('M2 shadow receipt failure:',e.message);}
  let institutionalWriteError=null;
  try{await send(institutionalRecords,'institutional');}catch(e){institutionalWriteError=e;console.error('Institutional receipt failure:',e.message);}
  // A/B continues independently; preserve the affected experimental checkpoint on failure.
  await send(latest.filter(r=>!r.stale).map(({symbol,market,A,B,ruleVersion,last,updatedAt,motorContext,timingV1,m2Shadow,m2ShadowPrior,institutionalH4,institutionalGlobal,institutionalGlobalPrior,institutionalTrack,institutionalTrackPrior})=>({
    id:'ep-ab-v1:state:'+symbol,symbol,interval:'1m',direction:'NEUTRAL',status:'STATE',score:0,
    pattern:'EP_AB_STATE',candle_time:iso(last.t),created_at:updatedAt,updated_at:observedAt,
    data:{symbol,market,A,B,ruleVersion,updatedAt,motorContext,...(timingV1?{timingV1}:{}),...((shadowWriteError?m2ShadowPrior:m2Shadow)?{m2Shadow:shadowWriteError?m2ShadowPrior:m2Shadow}:{}),...(institutionalH4?{institutionalH4}:{}),...((institutionalWriteError?institutionalTrackPrior:institutionalTrack)?{institutionalTrack:institutionalWriteError?institutionalTrackPrior:institutionalTrack}:{}),...((institutionalWriteError?institutionalGlobalPrior:institutionalGlobal)?{institutionalGlobal:institutionalWriteError?institutionalGlobalPrior:institutionalGlobal}:{})}})),'checkpoints');
  console.log('TiDB M2 shadow receipts: '+(shadowWriteError?'PARTIAL/FAILED':shadowRecords.length+' records'));
  console.log('TiDB timing receipts: '+timingObservations.length+' observations; '+latest.filter(x=>x.timingV1&&!x.stale).length+' checkpoints');
  console.log('TiDB institutional receipts: '+(institutionalWriteError?'PARTIAL/FAILED':institutionalRecords.length+' records'));
  if(shadowWriteError)throw shadowWriteError;
  if(institutionalWriteError)throw institutionalWriteError;
}
export function motorContext(p,row){
  const age=Date.parse(row.updatedAt)-Date.parse(p?.checked_at);
  if(p?.symbol!==row.symbol||!Number.isFinite(age)||age<0||age>1800000||
    !['SIGNAL','NO_SIGNAL'].includes(p.status))return null;
  return {status:p.status,checkedAt:p.checked_at,direction:p.direction,score:p.score,motors:p.motors};
}
