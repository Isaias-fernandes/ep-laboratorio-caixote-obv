import test from 'node:test';
import assert from 'node:assert/strict';
import {confirm,update,persist,resume,motorContext,request,snapshotPersistedEvents,changedEvents} from './tidb-ab.mjs';
const event=(model,t,side='BUY')=>({symbol:'BTCUSDT',model,side,entryTime:t,entry:100,score:80,status:'OPEN',ruleVersion:'v',id:model+t});
test('confirmação única no B mais recente após A compatível',()=>{
  const a=[event('A',0),event('A',60000),event('B',120000)];
  confirm(a);confirm(a);assert.equal(a.length,4);assert.equal(a[3].leadMinutes,1);
  assert.equal(a[3].entryTime,120000);assert.equal(a[3].aId,'A60000');
});
test('sem par fora de prazo ou invertido',()=>{
  const a=[event('A',120000),event('B',0),event('B',180000,'SELL'),event('B',90000000)];
  confirm(a);assert.equal(a.length,4);
});
test('MFE e MAE por lado, sem usar candle de entrada nem candle aberto',()=>{
  for(const side of ['BUY','SELL']){
    const e=event('A',0,side);
    update(e,[[0,120,70],[60000,101,95],[120000,104,99],[180000,120,70]].map(([t,h,l])=>({t,h,l,o:100,c:100})),180000);
    assert.deepEqual([e.minutesToMfe,e.minutesToMae],side==='BUY'?[2,1]:[1,2]);
    assert.equal(e.audit.observed,2);
  }
});
test('contexto rejeita futuro, atrasado ou outro ativo',()=>{
  const row={symbol:'X',updatedAt:'2026-12-24T10:00Z'};
  const p={symbol:'X',status:'SIGNAL',checked_at:'2026-12-24T09:55Z'};
  assert.ok(motorContext(p,row));assert.equal(motorContext({...p,symbol:'Y'},row),null);
  for(const h of ['10:01','09:20'])assert.equal(motorContext({...p,checked_at:'2026-12-24T'+h+'Z'},row),null);
});
test('retoma por cursor e rejeita recibo incompleto',async()=>{
  const rows=[];
  await persist(Array.from({length:101},(_,i)=>event('A',i)),[],async(_,b)=>{
    rows.push(...b.signals.map(s=>({signal_id:s.id,pattern:s.pattern,payload:s.data})));
    return {storedSignals:b.signals.length};
  });
  const data=await resume(async()=>({rows:rows.splice(0,100)}));assert.equal(data.events.length,101);
  await assert.rejects(persist(data.events,[],async()=>({storedSignals:0})));
});

test('checkpoint M2 só avança depois dos recibos independentes',async()=>{
 const latest=[{symbol:'BTCUSDT',market:'CRIPTO',last:{t:0},updatedAt:'2026-12-27T00:01:00Z',m2Shadow:{version:'new'},m2ShadowPrior:{version:'old'}}];
 const shadow=[{id:'m2v2-test',pattern:'EP_MOTOR2_V2_BASELINE'}],pages=[];
 await persist([],latest,async(_,b)=>{pages.push(b.signals);return {storedSignals:b.signals.length};},[],shadow);
 assert.equal(pages[0][0].pattern,'EP_MOTOR2_V2_BASELINE');
 assert.equal(pages[1][0].data.m2Shadow.version,'new');
});
test('falha do shadow preserva checkpoint anterior sem bloquear persistência A/B',async()=>{
 const latest=[{symbol:'BTCUSDT',market:'CRIPTO',last:{t:0},updatedAt:'2026-12-27T00:01:00Z',m2Shadow:{version:'new'},m2ShadowPrior:{version:'old'}}];
 const shadow=[{id:'m2v2-test',pattern:'EP_MOTOR2_V2_BASELINE'}],pages=[];
 await assert.rejects(persist([event('A',0)],latest,async(_,b)=>{
   pages.push(b.signals);
   if(b.signals[0].pattern==='EP_MOTOR2_V2_BASELINE')throw Error('shadow fail');
   return {storedSignals:b.signals.length};
 },[],shadow),/shadow fail/);
 assert.equal(pages[0][0].pattern,'EP_AB_A');
 assert.equal(pages.at(-1)[0].data.m2Shadow.version,'old');
});

test('institutional receipt failure retains only affected global checkpoint and still saves A/B and M2',async()=>{
 const latest=[{symbol:'BTCUSDT',market:'CRIPTO',last:{t:0},updatedAt:'2026-12-27T00:01:00Z',m2Shadow:{version:'m2-new'},m2ShadowPrior:{version:'m2-old'},institutionalGlobal:{portfolio:{new:true}},institutionalGlobalPrior:{portfolio:{old:true}}}];
 const shadow=[{id:'m2v2-test',pattern:'EP_MOTOR2_V2_BASELINE'}],institutional=[{id:'test-inst',pattern:'EP_INSTITUTIONAL_TEST'}],pages=[];
 await assert.rejects(persist([event('A',0)],latest,async(_,b)=>{
   pages.push(b.signals);
   if(b.signals[0].pattern==='EP_INSTITUTIONAL_TEST')throw Error('institutional fail');
   return {storedSignals:b.signals.length};
 },[],shadow,institutional),/institutional fail/);
 assert.equal(pages[0][0].pattern,'EP_AB_A');
 assert.equal(pages.at(-1)[0].data.m2Shadow.version,'m2-new');
 assert.equal(pages.at(-1)[0].data.institutionalGlobal.portfolio.old,true);
});
test('delta persists newly born, updated and closed records, omitting exact acknowledged rows',async()=>{
  const unchanged=event('A',0),updated=event('A',1),closed=event('B',2);
  const events=[unchanged,updated,closed], old=snapshotPersistedEvents(events);
  updated.audit={last:60000};closed.status='CLOSED';
  events.push(event('B',3));
  assert.deepEqual(changedEvents(events,old).map(x=>x.id),[updated.id,closed.id,events[3].id]);
  const pages=[];
  await persist(events,[],async(_,b)=>{pages.push(...b.signals);return{storedSignals:b.signals.length}},[],[],[],old);
  assert.equal(pages.length,3);assert.ok(pages.some(x=>x.status==='CLOSED'));
  assert.deepEqual(changedEvents(events,new Map()),events);
});
test('retry reuses exact serialized write; transient 503 recovers with bounded delay',async()=>{
 const sent=[],waits=[];
 const response=await request('/ingest/h1',{signals:[{id:'x'}],observedAt:'fixed'},{
   token:'fake',wait:async ms=>waits.push(ms),
   fetcher:async(_,o)=>{sent.push(o.body);return sent.length===1?{ok:false,status:503,headers:new Headers() }:{ok:true,json:async()=>({ok:true,storedSignals:1})}}
 });
 assert.equal(response.storedSignals,1);assert.deepEqual(waits,[1000]);
 assert.equal(sent.length,2);assert.equal(sent[0],sent[1]);
});
test('403 and unknown POST not retried; repeated 503 limited',async()=>{
 for(const [status,path,attempts] of [[403,'/ingest/h1',1],[503,'/unknown',1],[503,'/ingest/h1',3]]){
   let calls=0;
   await assert.rejects(request(path,{signals:[]},{token:'fake',wait:async()=>{},fetcher:async()=>{calls++;return{ok:false,status,headers:new Headers()}}}),/HTTP/);
   assert.equal(calls,attempts);
 }
});
test('failed event batch reports stage progress and never advances checkpoint',async()=>{
 const latest=[{symbol:'BTCUSDT',market:'CRIPTO',last:{t:0},updatedAt:'2026-12-27T00:01:00Z'}];
 let calls=0;
 await assert.rejects(persist(Array.from({length:101},(_,i)=>event('A',i)),latest,async(_,b)=>{
   calls++;if(calls===2)throw Error('503');return{storedSignals:b.signals.length};
 }),/events \(100\/101 acknowledged\)/);
 assert.equal(calls,2);
});
