import test from 'node:test';
import assert from 'node:assert/strict';
import {createIgnitionCollector,CONTRACT,stateKey,ignitionRequest} from './ignition-v2-collector.mjs';
const M=60000,clock0=Date.UTC(2027,0,27,19,0,8);
const rows=(tf,now,n=160)=>Array.from({length:n},(_,i)=>{const c=100+i*.01;return {t:Math.floor(now/tf)*tf-(n-i)*tf,o:c-.005,h:c+.03,l:c-.03,c,v:100}});
function fixture(now=clock0,{watch=false,symbol='ZECUSDT',source='BINANCE_DATA'}={}){
 const a=rows(M,now),last=a.at(-1);last.c+=.5;last.h=last.c+.03;last.v=180;
 if(watch){a.at(-5).h=last.c+1;a.at(-3).v=a.at(-2).v=160;for(let i=50;i<115;i++){const b=a[i],delta=i%2?.04:-.04;b.o+=delta;b.c+=delta;b.h+=delta;b.l+=delta}}
 return {symbol,updatedAt:new Date(now-200).toISOString(),sources:{'1m':source,'5m':source,'15m':source},raw:{'1m':a,'5m':rows(5*M,now,80),'15m':rows(15*M,now,80)}};
}
function fakeTransport({lost=false,badAck=false,unavailable=false}={}){
 const db=new Map(),receipts=new Map(),calls=[];
 return {db,receipts,calls,async call(path,body){
  calls.push({path,body});
  if(unavailable)throw Error('unavailable');
  if(path.endsWith('/resume'))return {ok:true,contract:CONTRACT,rows:[...db].map(([stateKey,payload])=>({stateKey,payload}))};
  assert.equal(path,'/ingest/ignition-v2/commit');
  for(const t of body.transitions){assert.equal(t.expectedPreviousId,db.get(t.stateKey)?.lastProcessedId??null);if(t.event&&!receipts.has(t.event.id))receipts.set(t.event.id,t.event);db.set(t.stateKey,t.state);}
  if(lost)throw Error('response lost');
  return {ok:true,contract:CONTRACT,acks:body.transitions.map(t=>({stateKey:t.stateKey,lastProcessedId:badAck?'bad':t.state.lastProcessedId,receiptId:t.event?.id??null,firstObservedAt:t.event?.created_at??null}))};
 }};
}
test('default OFF no transport or mutation',async()=>{
 const f=fakeTransport(),c=createIgnitionCollector({enabled:false,call:f.call,warn:()=>{}}),row=fixture(),before=structuredClone(row);
 assert.equal((await c.start()).status,'DISABLED');assert.equal(c.observe(row).status,'DISABLED');assert.equal((await c.flush()).status,'DISABLED');assert.equal(f.calls.length,0);assert.deepEqual(row,before);
});
test('unsupported/404 resume fails closed with zero writes',async()=>{
 const f=fakeTransport({unavailable:true}),c=createIgnitionCollector({enabled:true,call:f.call,warn:()=>{}});
 assert.equal((await c.start()).status,'UNAVAILABLE');assert.equal(c.observe(fixture()).status,'UNAVAILABLE');assert.equal((await c.flush()).status,'UNAVAILABLE');assert.equal(f.calls.length,1);
});
test('real row, canonical source, actual observed timestamp, coverage and calendar only context',async()=>{
 let now=clock0;const f=fakeTransport(),c=createIgnitionCollector({enabled:true,clock:()=>now,call:f.call,warn:()=>{}}),row=fixture(),before=structuredClone(row);
 await c.start();const r=c.observe(row);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.source,'BINANCE_SPOT');assert.equal(r.event.quality.eventRisk.status,'EVENT_WINDOW');assert.equal(r.event.quality.coverage.flow,'UNKNOWN');assert.deepEqual(row,before);
 assert.equal(f.calls.length,1);assert.equal(c.observe(row).reason,'DUPLICATE_SCAN_ASSET');
 assert.equal((await c.flush()).acknowledged,1);const e=[...f.receipts.values()][0];assert.equal(e.created_at,new Date(now).toISOString());assert.equal(e.data.sourceProvider,'BINANCE_DATA');
 // A later scan resumes prior checkpoint and aliases the Binance endpoint, recording missed M1.
 now+=15*M;const next=createIgnitionCollector({enabled:true,clock:()=>now,call:f.call,warn:()=>{}});
 await next.start();assert.equal(next.observe(fixture(now,{source:'BINANCE'})).reason,'COOLDOWN');await next.flush();
 const state=f.db.get(stateKey('ZECUSDT','BINANCE_SPOT'));assert.equal(state.coverage.missedM1SincePrior,14);assert.equal(f.receipts.size,1);assert.equal(state.lastAlertId,e.id);
});
test('WATCH state-only, no signal receipt',async()=>{
 const f=fakeTransport(),c=createIgnitionCollector({enabled:true,clock:()=>clock0,call:f.call,warn:()=>{}});
 await c.start();assert.equal(c.observe(fixture(clock0,{watch:true})).status,'WATCH');
 await c.flush();assert.equal(f.receipts.size,0);const s=[...f.db.values()][0];assert.equal(s.watch.direction,null);assert.equal(s.watch.canPersistSignal,false);assert.equal(s.lastAlertId,null);
});
test('ACK loss resumes safely, no duplicate or mutable first receipt',async()=>{
 const f=fakeTransport({lost:true}),c=createIgnitionCollector({enabled:true,clock:()=>clock0,call:f.call,warn:()=>{}});
 await c.start();c.observe(fixture());assert.equal((await c.flush()).status,'UNCONFIRMED');assert.equal(f.receipts.size,1);
 const next=createIgnitionCollector({enabled:true,clock:()=>clock0+1000,call:f.call,warn:()=>{}});
 await next.start();assert.equal(next.observe(fixture(clock0+1000)).reason,'DUPLICATE_CANDLE');assert.equal((await next.flush()).status,'EMPTY');assert.equal(f.receipts.size,1);
});
test('wrong ACK never counted as committed',async()=>{
 const f=fakeTransport({badAck:true}),c=createIgnitionCollector({enabled:true,clock:()=>clock0,call:f.call,warn:()=>{}});
 await c.start();c.observe(fixture());assert.deepEqual(await c.flush(),{status:'UNCONFIRMED',acknowledged:0});
});
test('stale and gap M1 abstain; no checkpoint advance',async()=>{
 const f=fakeTransport(),c=createIgnitionCollector({enabled:true,clock:()=>clock0,call:f.call,warn:()=>{}});
 await c.start();const x=fixture();x.raw['1m'].pop();assert.equal(c.observe(x).reason,'STALE');const y=fixture();y.raw['1m'].splice(-4,1);assert.equal(c.observe(y).reason,'GAP');assert.equal((await c.flush()).status,'EMPTY');assert.equal(f.db.size,0);
});
test('transport only allowed paths and fixed host, no redirect/retry',async()=>{
 let n=0;const fetcher=async(url,opts)=>{n++;assert.ok(url.endsWith('/ingest/ignition-v2/resume'));assert.equal(opts.redirect,'error');return new Response('{}',{status:503})};
 await assert.rejects(()=>ignitionRequest('/ingest/h1',{}, {fetcher,token:'fake'}));await assert.rejects(()=>ignitionRequest('/ingest/ignition-v2/resume',null,{fetcher,token:'fake'}));assert.equal(n,1);
});

test('bounded batches: later failure preserves only acknowledged earlier count',async()=>{
 const f=fakeTransport();let post=0;
 const c=createIgnitionCollector({enabled:true,clock:()=>clock0,warn:()=>{},call:async(path,body)=>{if(body&&++post===2)throw Error('second batch timeout');return f.call(path,body)}});
 await c.start();for(let i=0;i<21;i++)c.observe(fixture(clock0,{symbol:'TEST'+i+'USDT'}));
 assert.deepEqual(await c.flush(),{status:'PARTIAL',acknowledged:20});assert.equal(f.db.size,20);
});
