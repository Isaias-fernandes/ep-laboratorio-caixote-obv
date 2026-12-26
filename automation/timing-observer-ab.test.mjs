import test from 'node:test';
import assert from 'node:assert/strict';
import {collectTiming,timingForSide,VERSION} from './timing-observer-ab.mjs';
import {confirm,persist,resume} from './tidb-ab.mjs';
const ms=60000;
const candle=(t,c=100,v=10)=>({t,o:c,h:c+1,l:c-1,c,v});
const history=Array.from({length:110},(_,i)=>candle(i*ms));
const base=(raw,previous,observedAt=raw.at(-1).t+ms,source='BINANCE_DATA')=>collectTiming({symbol:'ZECUSDT',raw:{'1m':raw},sources:{'1m':source},observedAt:new Date(observedAt).toISOString(),previous});
test('first scan sees only latest closed bar, both directions; no open candles or fake history',()=>{
  const a=base([...history,candle(110*ms,500)],undefined,110*ms);
  assert.equal(a.observations.length,2);
  assert.ok(a.observations.every(x=>x.candle_time===new Date(109*ms).toISOString()&&x.data.capture==='LATEST_AVAILABLE'));
  assert.equal(a.snapshot.version,VERSION);
  assert.equal(a.snapshot.byTimeframe['5m'].BUY.state,'INSUFFICIENT_DATA');
  assert.ok(timingForSide(a.snapshot,'SELL').byTimeframe['1m'].side==='SELL');
  assert.equal(base(history,a.snapshot).observations.length,0);
});
test('replays missed closed candles in order, detects breakout then failed breakout without hindsight',()=>{
  const a=base(history);
  const next=[...history,candle(110*ms,105,40),candle(111*ms,99,10)];
  const b=base(next,a.snapshot);
  const buy=b.observations.filter(r=>r.direction==='BUY');
  assert.ok(buy.some(r=>r.data.cycleState==='BREAKOUT_CONFIRMED'&&r.data.capture==='CATCHUP_RECONSTRUCTION'));
  assert.ok(buy.some(r=>r.data.cycleState==='FAILED_BREAKOUT'&&r.data.capture==='LATEST_AVAILABLE'));
  assert.equal(b.snapshot.byTimeframe['1m'].BUY.breakoutLevel,null);
  assert.equal(new Set(b.observations.map(r=>r.id)).size,b.observations.length);
});
test('gap, duplicate and source change are never bridged into prior breakout',()=>{
  const a=base([...history,candle(110*ms,105,40)]);
  const bad=base([...history,candle(110*ms),candle(112*ms)],a.snapshot);
  assert.equal(bad.snapshot.byTimeframe['1m'].BUY.state,'INSUFFICIENT_DATA');
  const source=base([...history,candle(110*ms,105),candle(111*ms,99)],a.snapshot,112*ms,'OKX');
  assert.ok(source.observations.every(r=>r.data.resetAfterGapOrSourceChange));
  assert.notEqual(source.snapshot.byTimeframe['1m'].BUY.cycleState,'FAILED_BREAKOUT');
  const later=Array.from({length:110},(_,i)=>candle((500+i)*ms));
  assert.ok(base(later,a.snapshot).observations.every(r=>r.data.resetAfterGapOrSourceChange));
});
test('A/B confirmation freezes each model timing separately, no retroactive A timing',()=>{
  const a=base(history),b=base([...history,candle(110*ms,105,40)],a.snapshot);
  const event=(id,model,t,timingV1)=>({id,model,entryTime:t,side:'BUY',symbol:'ZECUSDT',ruleVersion:'v',status:'OPEN',score:80,timingV1});
  const list=[event('A','A',109*ms,timingForSide(a.snapshot,'BUY')),event('B','B',110*ms,timingForSide(b.snapshot,'BUY'))];
  confirm(list);
  assert.equal(list.length,3);
  assert.equal(list[2].leadMinutes,1);
  assert.equal(list[2].timingAtA.byTimeframe['1m'].candleTime,109*ms);
  assert.equal(list[2].timingAtB.byTimeframe['1m'].candleTime,110*ms);
  const legacy=[event('old','A',109*ms),event('new','B',110*ms,timingForSide(b.snapshot,'BUY'))];confirm(legacy);
  assert.equal(legacy[2].timingAtA,undefined);
});
test('TiDB receipt required for observation history before saving checkpoint; resumes snapshot',async()=>{
  const a=base(history),rows=[];
  const latest=[{symbol:'ZECUSDT',last:history.at(-1),updatedAt:new Date(110*ms).toISOString(),timingV1:a.snapshot}];
  const send=async(path,b)=>{
    assert.equal(path,'/ingest/h1');
    assert.ok(b.signals.every(r=>['EP_TIMING_OBSERVATION_V1','EP_AB_STATE'].includes(r.pattern)));
    rows.push(...b.signals);return {storedSignals:b.signals.length};
  };
  await persist([],latest,send,a.observations);
  assert.deepEqual(rows.map(r=>r.pattern),['EP_TIMING_OBSERVATION_V1','EP_TIMING_OBSERVATION_V1','EP_AB_STATE']);
  assert.equal(rows[0].created_at,new Date(110*ms).toISOString());
  const restored=await resume(async()=>({rows:rows.filter(r=>r.pattern==='EP_AB_STATE').map(r=>({signal_id:r.id,pattern:r.pattern,payload:r.data}))}));
  assert.deepEqual(restored.latest[0].timingV1,a.snapshot);
  let calls=0;
  await assert.rejects(persist([],latest,async()=>{calls++;return {storedSignals:0}},a.observations));
  assert.equal(calls,1);
});
