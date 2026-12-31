import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFiveMotorReceipt,buildFiveMotorCandles} from './five-motor-receipt-v1.mjs';
const close=Date.UTC(2026,11,30,18,0),M5=300000;
const mk=(source='binance-spot-usdm')=>{
 const candles=Array.from({length:8},(_,i)=>({t:close+(i-7)*M5,o:100,h:102,l:99,c:101,v:10}));
 return {symbol:'BTCUSDT',source,candles,marketReadStartedMs:close+10000,candleRequestStartedMs:close+10010,candleReceivedMs:close+11000,observedMs:close+123456,officialTickerPrice:103,confirmedTimes:candles.slice(0,-1).map(b=>b.t)};
};
const official=x=>{const ts=new Date(x.candles.at(-1).t).toISOString();return {pattern:'EP_ANALITICO_5_MOTORES',symbol:x.symbol,candle_time:ts,id:'ep-tidb-motors:'+x.symbol+':'+ts,direction:'BUY',score:83,status:'CONFIRMED'}};
test('forming snapshot is never a closed reference or entry, actual observation preserved',()=>{
 const x=mk(),orig=official(x),r=buildFiveMotorReceipt(x,orig);
 assert.equal(r.id,'ep-five-receipt-v1:'+orig.id+':BUY');
 assert.equal(r.data.officialSignalId,orig.id);assert.equal(r.direction,orig.direction);assert.equal(r.score,orig.score);
 assert.equal(r.data.referencePrice,101);assert.equal(r.data.officialTickerPrice,103);
 assert.equal(r.data.referenceType,'SIGNAL_CANDLE_LAST_PRICE_SNAPSHOT_REFERENCE');
 assert.equal(r.data.candleConfirmedAtAcquisition,false);assert.equal(r.data.candleWasClosedAtObservation,false);
 assert.equal(r.created_at,new Date(x.observedMs).toISOString());
 assert.equal(r.data.observedAt,r.created_at);assert.equal(r.data.priceInstrument,'SPOT');
 assert.equal(r.data.entryStatus,'PENDING_SAME_SOURCE_CLOSED_CANDLE');assert.equal('entryPrice' in r.data,false);
 assert.equal(r.data.prospectiveEntryNotBeforeM5,new Date(close+M5).toISOString());
 assert.equal(orig.status,'CONFIRMED');
});
test('forming at request but closed by observation remains snapshot',()=>{
 const x=mk();x.observedMs=close+M5+1;
 const r=buildFiveMotorReceipt(x,official(x));
 assert.equal(r.data.candleWasClosedAtObservation,true);assert.equal(r.data.candleConfirmedAtAcquisition,false);
 assert.equal(r.data.referenceType,'SIGNAL_CANDLE_LAST_PRICE_SNAPSHOT_REFERENCE');
});
test('closed before market read can be a closed reference; stable repeat id',()=>{
 const x=mk();x.candles.pop();
 const a=buildFiveMotorReceipt(x,official(x));x.observedMs+=1000;
 const b=buildFiveMotorReceipt(x,official(x));
 assert.equal(a.id,b.id);assert.notEqual(a.created_at,b.created_at);
 assert.equal(a.data.referenceType,'SIGNAL_CANDLE_CLOSE_REFERENCE');
});
test('source candle archive is at most six contiguous closed spot candles, open excluded',()=>{
 for(const source of ['binance-spot-usdm','okx-spot-swap']){
  const x=mk(source),rows=buildFiveMotorCandles(x);
  assert.equal(rows.length,6);assert.equal(rows.at(-1).candle_time,new Date(close-M5).toISOString());
  assert.ok(rows.every(r=>r.pattern==='EP_FIVE_MOTOR_CANDLE_V1'&&r.data.priceInstrument==='SPOT'&&r.data.source===source&&r.data.candleConfirmedAtAcquisition===true&&r.score===0&&r.direction==='UNKNOWN'));
  assert.equal(rows.at(-1).id,'ep-five-candle-v1:'+source+':BTCUSDT:'+new Date(close-M5).toISOString());
 }
});
test('OKX explicit unconfirmed candle rejected even if prior timestamp',()=>{
 const x=mk('okx-spot-swap');x.confirmedTimes=x.confirmedTimes.filter(t=>t!==close-2*M5);
 assert.deepEqual(buildFiveMotorCandles(x),[]);
});
test('future, invalid or gapped observations do not fabricate receipt/candle rows',()=>{
 let x=mk();x.candles.at(-1).t=close+M5;assert.equal(buildFiveMotorReceipt(x,official(x)),null);
 x=mk();x.candles.at(-1).h=0;assert.equal(buildFiveMotorReceipt(x,official(x)),null);
 x=mk();x.candles.splice(-3,1);assert.deepEqual(buildFiveMotorCandles(x),[]);
 x=mk();x.observedMs=x.candleReceivedMs-1;assert.equal(buildFiveMotorReceipt(x,official(x)),null);assert.deepEqual(buildFiveMotorCandles(x),[]);
});

test('exact observation boundary requires following full candle',()=>{
 const x=mk();x.observedMs=close+M5;
 const r=buildFiveMotorReceipt(x,official(x));
 assert.equal(r.data.prospectiveEntryNotBeforeM1,new Date(x.observedMs+60000).toISOString());
 assert.equal(r.data.prospectiveEntryNotBeforeM5,new Date(x.observedMs+M5).toISOString());
});

test('known source watermark stores only new closed bars in order, not six duplicates',()=>{
 const x=mk('okx-spot-swap'),after=new Date(close-4*M5).toISOString();
 const rows=buildFiveMotorCandles(x,after);
 assert.deepEqual(rows.map(e=>Date.parse(e.candle_time)),[close-3*M5,close-2*M5,close-M5]);
 assert.deepEqual(buildFiveMotorCandles(x,new Date(close-M5).toISOString()),[]);
});
test('stale watermark recovers already fetched history without using future/foreign candles',()=>{
 const x=mk(),after=new Date(close-8*M5).toISOString();
 const rows=buildFiveMotorCandles(x,after);
 assert.equal(rows.length,7);
 assert.ok(rows.every(e=>e.data.source===x.source&&Date.parse(e.candle_time)+M5<=x.marketReadStartedMs));
 assert.equal(buildFiveMotorCandles(x,'invalid').length,6);
});
test('known watermark cannot bridge a hole in confirmed candles',()=>{
 const x=mk('okx-spot-swap');x.confirmedTimes=x.confirmedTimes.filter(t=>t!==close-3*M5);
 assert.deepEqual(buildFiveMotorCandles(x,new Date(close-7*M5).toISOString()),[]);
});

test('pilot dispatch provenance attaches only to valid workflow receipt, no identity or price change',()=>{
 const x=mk(),sig=official(x),native=buildFiveMotorReceipt(x,sig),input={slot:new Date(close).toISOString(),runId:'12345',eventName:'workflow_dispatch'};
 const row=buildFiveMotorReceipt({...x,pilotDispatch:input},sig);
 assert.deepEqual(row.data.pilotDispatch,{workflowKey:'five-motors',dispatchSlot:input.slot,workflowRunId:'12345',runName:'EP_PILOT_V2 five-motors '+input.slot});
 const copy=structuredClone(row);delete copy.data.pilotDispatch;
 assert.deepEqual(copy,native);
 for(const invalid of [{...input,eventName:'schedule'},{...input,runId:'abc'},{...input,slot:new Date(close+M5).toISOString()},{...input,slot:'bad'}]){
  assert.deepEqual(buildFiveMotorReceipt({...x,pilotDispatch:invalid},sig),native);
 }
 const retry=buildFiveMotorReceipt({...x,observedMs:x.observedMs+1000,pilotDispatch:{...input,runId:'67890'}},sig);
 assert.equal(row.id,retry.id);
});
