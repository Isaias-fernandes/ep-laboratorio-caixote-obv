import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyRegime,assessEntryQuality,relativeStrength,collectInstitutionalContext,PERIODS} from './institutional-context-v1.mjs';
const NOW=Date.UTC(2026,11,27,16,0,30);
const SERIES=(tf,n=80,slope=0,base=100,now=NOW)=>Array.from({length:n},(_,i)=>{
  const v=base+slope*i,ms=PERIODS[tf];
  return {t:Math.floor(now/ms)*ms-(n-i)*ms,o:v-.05,c:v,h:v+.6,l:v-.6,v:100};
});
const RAW=(slope=0)=>({'1h':SERIES('1h',80,slope),'4h':SERIES('4h',80,slope)});
const SOURCES={'1h':'BINANCE_DATA','4h':'BINANCE'};
const regime=(raw=RAW(),observedAt=NOW,sources=SOURCES)=>classifyRegime({raw,sources,observedAt});
const qualify=(bars,observedAt=NOW,baselineSide='BUY')=>assessEntryQuality({bars,interval:'5m',source:'BINANCE_DATA',observedAt,baselineSide});
const breakout=()=>{const b=SERIES('5m',40);Object.assign(b.at(-1),{c:102,h:102.2,v:150});return b;};

test('H1/H4 aligned trends, range, transition and stress explicitly classified',()=>{
  assert.equal(regime(RAW(.35)).state,'UP');
  assert.equal(regime(RAW(-.35)).state,'DOWN');
  assert.equal(regime().state,'RANGE');
  const mixed=RAW(.35);mixed['4h']=SERIES('4h',80,-.35);
  assert.equal(regime(mixed).state,'TRANSITION');assert.equal(regime(mixed).riskGate,'ABSTAIN');
  const stressed=RAW(.35);Object.assign(stressed['1h'].at(-1),{c:155,h:156});
  assert.equal(regime(stressed).state,'STRESS');assert.equal(regime(stressed).riskGate,'ABSTAIN');
});
test('missing H4, stale H1, gaps, invalid bars and unknown source abstain',()=>{
  const raw=RAW(.35);delete raw['4h'];assert.equal(regime(raw).state,'UNKNOWN');assert.equal(regime(raw).riskGate,'ABSTAIN');
  const stale=RAW(.35);stale['1h'].pop();assert.equal(regime(stale).frames['1h'].health,'STALE');
  const gapped=RAW(.35);gapped['1h'].splice(-10,1);assert.equal(regime(gapped).frames['1h'].health,'GAP_OR_INVALID_OHLCV');
  const invalid=RAW(.35);invalid['1h'].at(-2).h=0;assert.equal(regime(invalid).frames['1h'].health,'GAP_OR_INVALID_OHLCV');
  assert.equal(regime(RAW(.35),NOW,{'1h':'BINANCE_DATA'}).frames['4h'].health,'MISSING_SOURCE');
});
test('forming bars excluded, including a very large spike',()=>{
  const base=RAW(.35),withOpen=structuredClone(base);
  for(const tf of ['1h','4h'])withOpen[tf].push({t:Math.floor(NOW/PERIODS[tf])*PERIODS[tf],o:100,h:10000,c:9999,l:99,v:1e8});
  assert.deepEqual(regime(base),regime(withOpen));
  const b=breakout(),open=structuredClone(b);open.push({t:Math.floor(NOW/PERIODS['5m'])*PERIODS['5m'],o:200,h:99999,c:99999,l:1,v:1e9});
  assert.deepEqual(qualify(b),qualify(open));
});
test('breakout candidate compares baseline without rewriting it',()=>{
  assert.equal(qualify(breakout()).candidateSide,'BUY');
  assert.equal(qualify(breakout()).sides.BUY.phase,'BREAKOUT_CONFIRMED');
  assert.equal(qualify(breakout()).baselineDecision,'PASS');
  assert.equal(qualify(breakout(),NOW,'SELL').baselineDecision,'VETO');
  assert.equal(qualify(breakout(),NOW,'NEUTRAL').baselineDecision,'NO_BASELINE');
  assert.equal(qualify(breakout()).sides.BUY.features.flowKind,'CANDLE_PROXY_NOT_ORDER_FLOW');
});
test('late/fake breaks rejected; genuine continuation separate',()=>{
  const fake=SERIES('5m',40);Object.assign(fake.at(-1),{h:104,c:100.2,v:150});assert.equal(qualify(fake).sides.BUY.phase,'FAKE_BREAK');assert.equal(qualify(fake).candidateSide,null);
  const late=SERIES('5m',40);Object.assign(late.at(-1),{h:110.2,c:110,v:150});assert.equal(qualify(late).sides.BUY.phase,'LATE');assert.equal(qualify(late).baselineDecision,'VETO');
  const cont=SERIES('5m',40);Object.assign(cont.at(-2),{h:102.2,c:102,v:150});Object.assign(cont.at(-1),{o:102,h:102.15,l:101.8,c:102.1,v:150});
  assert.equal(qualify(cont).sides.BUY.phase,'CONTINUATION');assert.equal(qualify(cont).candidateSide,'BUY');
  const failed=structuredClone(cont);Object.assign(failed.at(-1),{o:102,h:102.1,l:100,c:100.3,v:150});assert.equal(qualify(failed).sides.BUY.phase,'FAKE_BREAK');assert.equal(qualify(failed).candidateSide,null);
});
test('pressure before break uses only prior compression, close and volume',()=>{
  const b=SERIES('5m',40);
  for(let i=b.length-7;i<b.length-1;i++){const p=100.1+(i-b.length+7)*.04;Object.assign(b[i],{o:p-.01,c:p,h:p+.08,l:p-.08});}
  Object.assign(b.at(-1),{o:100.3,h:100.58,l:100.28,c:100.55,v:150});
  assert.equal(qualify(b).sides.BUY.phase,'EARLY_PRESSURE');assert.equal(qualify(b).candidateSide,'BUY');
  const noVol=structuredClone(b);noVol.at(-1).v=60;assert.equal(qualify(noVol).candidateSide,null);
});
test('stale/lagged/unordered observations cannot produce a live entry candidate',()=>{
  const b=breakout(),late=qualify(b,NOW+180000);assert.equal(late.health,'OK');assert.equal(late.decision,'ABSTAIN');assert.equal(late.candidateSide,null);assert.ok(late.reasons.includes('LATE_OBSERVATION'));
  const stale=qualify(b,NOW+300000);assert.equal(stale.health,'STALE');assert.equal(stale.baselineDecision,'UNAVAILABLE');
  const unordered=structuredClone(b);[unordered[10],unordered[11]]=[unordered[11],unordered[10]];assert.equal(qualify(unordered).health,'INVALID_TIMESTAMPS');
  const gapped=structuredClone(b);gapped.splice(-5,1);assert.equal(qualify(gapped).health,'GAP_OR_INVALID_OHLCV');
});
test('relative strength measures aligned same-venue excess return and rejects unavailable BTC',()=>{
  const rs=(raw=RAW(.6),btcRaw=RAW(),btcSources=SOURCES,symbol='ETHUSDT')=>relativeStrength({symbol,raw,sources:SOURCES,btcRaw,btcSources,observedAt:NOW});
  assert.equal(rs().state,'STRONG');
  assert.equal(rs(RAW(-.4)).state,'WEAK');
  assert.equal(rs(RAW(),RAW(),SOURCES,'BTCUSDT').state,'REFERENCE');
  assert.equal(rs(RAW(.6),{}).state,'UNKNOWN');
  assert.equal(rs(RAW(.6),RAW(),{'1h':'OKX','4h':'OKX'}).frames['1h'].health,'UNVERIFIED_OR_DIFFERENT_VENUE');
  const stale=RAW();stale['4h'].pop();assert.equal(rs(RAW(.6),stale).state,'UNKNOWN');
  assert.equal(rs(RAW(.6),RAW(),{'1h':'SHARED_H1_CACHE','4h':'BINANCE'}).state,'UNKNOWN');
});
test('institutional records preserve observation time, stable event key and BTC abstention',()=>{
  const raw={...RAW(.35),'5m':breakout()},sources={...SOURCES,'5m':'BINANCE'};
  const call=observedAt=>collectInstitutionalContext({symbol:'ETHUSDT',raw,sources,btcRaw:RAW(),btcSources:SOURCES,observedAt,baselineByTf:{'5m':'BUY'},intervals:['5m']});
  const a=call(NOW),b=call(NOW+30000);
  assert.equal(a.entryQuality['5m'].screenedCandidate,'BUY');assert.equal(a.regime.combinedGate,'TREND_BUY');
  assert.equal(a.records.length,3);
  assert.deepEqual(a.records.map(x=>x.pattern),['EP_REGIME_V1','EP_RELATIVE_STRENGTH_V1','EP_ENTRY_QUALITY_V1']);
  assert.deepEqual(a.records.map(x=>x.data.eventKey),b.records.map(x=>x.data.eventKey));
  assert.notEqual(a.records[2].id,b.records[2].id);assert.equal(a.records[2].created_at,new Date(NOW).toISOString());assert.equal(a.records[2].data.actualObservedAt,a.records[2].created_at);
  assert.equal(a.records[2].data.noRealOrders,true);assert.equal(a.records[2].status,'OBSERVATION');
  const absent=collectInstitutionalContext({symbol:'ETHUSDT',raw,sources,observedAt:NOW,baselineByTf:{'5m':'BUY'},intervals:['5m']});
  assert.equal(absent.entryQuality['5m'].candidateSide,'BUY');assert.equal(absent.entryQuality['5m'].screenedCandidate,null);assert.equal(absent.regime.combinedGate,'ABSTAIN');assert.equal(absent.relativeStrength.state,'UNKNOWN');
  assert.ok(absent.records.every(r=>JSON.stringify(r).length<10000));
});
