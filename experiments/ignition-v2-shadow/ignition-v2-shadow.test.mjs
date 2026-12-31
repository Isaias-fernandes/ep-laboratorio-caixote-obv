import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateIgnition as evalRadar,evaluateIgnitionRow,toTiDBObservation,VERSION} from './ignition-v2-shadow.mjs';
const minute=60000, now=Date.UTC(2026,11,30,5,5,8), end=Math.floor(now/minute)*minute;
const bars=(ms,clock,n=140,dir=1)=>{const close=Math.floor(clock/ms)*ms;return Array.from({length:n},(_,i)=>{const c=100+dir*i*.01;return {t:close-(n-i)*ms,o:c-.005*dir,c,h:c+.03,l:c-.03,v:100,q:1000,tq:dir===1?650:350}})};
function fixture(d=1,clock=now){
 const a=bars(minute,clock,140,d);
 const last=a.at(-1),prev=a.at(-2);last.o=prev.c;last.c=prev.c+d*.5;last.h=Math.max(last.o,last.c)+.03;last.l=Math.min(last.o,last.c)-.03;last.v=180;last.q=1800;last.tq=d===1?1170:630;
 return {symbol:'ZECUSDT',source:'BINANCE_DATA',now:clock,m1:a,m5:bars(5*minute,clock,80,d),m15:bars(15*minute,clock,80,d)};
}
test('ZEC-like buy alert preserves actual detection and separately confirms M5/M15',()=>{
 const r=evalRadar(fixture());assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.direction,'BUY');assert.equal(r.event.baseline,true);assert.equal(r.event.quality.classification,'BOTH_ALIGNED');assert.equal(r.event.detectedAt,new Date(now).toISOString());assert.equal(r.event.candleCloseAt,new Date(end).toISOString());assert.equal(r.event.simulatedEntryNotBefore,new Date(end+minute).toISOString());assert.equal(r.event.features.flowAligned,true);assert.equal(r.event.mode,'SHADOW_ONLY');
});
test('sell alert symmetric with aligned flow',()=>{const r=evalRadar(fixture(-1));assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.direction,'SELL');assert.equal(r.event.features.flowAligned,true);});
test('bad flow, BTC opposed and M5/M15 opposed never veto prealert',()=>{
 const x=fixture();for(const b of x.m1.slice(-6))b.tq=b.q*.1;x.m5=bars(5*minute,now,80,-1);x.m15=bars(15*minute,now,80,-1);x.btc={availableAt:now-10,regime:'DOWN'};x.vpin={availableAt:end-1000,delta:-.2};
 const r=evalRadar(x);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.features.flowAligned,false);assert.equal(r.event.features.vpinProxyRising,false);assert.equal(r.event.quality.btc,'OPPOSED');assert.equal(r.event.quality.classification,'OPPOSED');
});
test('no flow and missing/stale higher TF are explicitly incomplete, not veto',()=>{
 const x=fixture();for(const b of x.m1){delete b.q;delete b.tq;}x.m5=null;x.m15=x.m15.slice(0,-1);const r=evalRadar(x);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.features.aggressiveFlow,null);assert.equal(r.event.quality.classification,'INCOMPLETE');assert.equal(r.event.quality.m15.reason,'STALE');assert.equal(r.event.quality.coverage.flow,'UNKNOWN');assert.equal(r.event.quality.coverage.completeness,'PARTIAL');
});
test('forming M1 and M5/M15 extremes are ignored, no lookahead',()=>{
 const x=fixture(),a=evalRadar(x);for(const [key,ms] of [['m1',minute],['m5',5*minute],['m15',15*minute]])x[key].push({t:Math.floor(now/ms)*ms,o:-1,h:99e99,l:-1,c:99e99,v:Infinity});
 const b=evalRadar(x);assert.deepEqual(a,b);
});
test('future bars and future flow/BTC context never contaminate',()=>{
 const x=fixture();x.m1.push({...x.m1.at(-1),t:end+minute});assert.equal(evalRadar(x).reason,'INVALID_TIME');x.m1.pop();x.vpin={availableAt:end+1,delta:1};x.btc={availableAt:now+1,regime:'UP'};const r=evalRadar(x);assert.equal(r.event.features.vpinProxyRising,null);assert.equal(r.event.quality.btc,'UNKNOWN');
});
test('stale, gap, invalid OHLCV, duplicate time and insufficient history abstain',()=>{
 const cases=[['STALE',x=>x.m1.pop()],['GAP',x=>x.m1.splice(-5,1)],['INVALID_OHLCV',x=>x.m1.at(-1).h=1],['INVALID_TIME',x=>x.m1[3].t=x.m1[2].t],['INSUFFICIENT_HISTORY',x=>x.m1=x.m1.slice(-59)]];
 for(const [reason,change] of cases){const x=fixture();change(x);assert.equal(evalRadar(x).reason,reason);}
});
test('dedup persists state, enforces 60min cooldown both directions, rejects rewind',()=>{
 const first=evalRadar(fixture());const dupe=evalRadar({...fixture(),state:first.state,now:now+1000});assert.equal(dupe.reason,'DUPLICATE_CANDLE');
 const next=evalRadar({...fixture(-1,now+59*minute),state:first.state});assert.equal(next.reason,'COOLDOWN');assert.equal(next.state.lastAlertCloseAt,end);
 const later=evalRadar({...fixture(1,now+60*minute),state:next.state});assert.equal(later.status,'PRE_ALERT');
 assert.equal(evalRadar({...fixture(),state:later.state}).reason,'OUT_OF_ORDER');
 assert.equal(evalRadar({...fixture(),source:'OKX',state:first.state}).reason,'INVALID_STATE');
});
test('volume route may generate acceleration-only alert without reducing baseline',()=>{
 const x=fixture();x.m1.at(-1).v=120;x.m1.at(-2).v=140;x.m1.at(-3).v=140;const r=evalRadar(x);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.baseline,false);assert.equal(r.event.accelerated,true);assert.equal(r.reason,'BREAKOUT_ACCELERATION');
 const y=fixture();y.m1.at(-1).v=101;assert.equal(evalRadar(y).reason,'VOLUME_NOT_CONFIRMED');
});
test('exhaustion and weakening labels, not prealert veto',()=>{
 const x=fixture();for(const b of x.m1.slice(-6,-3))b.tq=b.q*.9;for(const b of x.m1.slice(-3))b.tq=b.q*.4;
 const r=evalRadar(x);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.features.pressureWeakening,true);assert.equal(r.event.features.exhaustion,'HIGH');assert.ok(r.event.features.traveledPct>0);assert.ok(r.event.features.breakoutDistanceAtr>1.5);
});
test('adapter stable namespace, timestamps immutable and defensive clone',()=>{
 const r=evalRadar(fixture()),p=toTiDBObservation(r.event);assert.equal(p.pattern,VERSION);assert.equal(p.status,'OBSERVED');assert.equal(p.created_at,r.event.detectedAt);assert.equal(p.data.immutableReceipt,true);assert.equal(p.data.reconstructed,false);assert.equal(p.data.noRealOrders,true);assert.equal(p.candle_time,r.event.candleOpenAt);assert.equal(p.id,r.event.id);
 const altered=evalRadar({...fixture(),now:now+2000});assert.equal(altered.event.id,r.event.id);assert.notEqual(altered.event.observedAt,r.event.observedAt); // same ID, caller must preserve first receipt!
 assert.deepEqual(toTiDBObservation(altered.event,p),p);assert.throws(()=>toTiDBObservation(altered.event,{...p,id:'other'}),/INVALID_EXISTING/);
 assert.equal(r.state.lastAlertId,r.event.id);assert.ok(r.state.lastProcessedId.includes(String(end)));
 p.data.features.exhaustion='ALTERED';assert.notEqual(r.event.features.exhaustion,'ALTERED');
 assert.throws(()=>toTiDBObservation({...r.event,observedAt:r.event.candleOpenAt}),/INVALID/);
});
test('integration row accepts existing raw format, mismatched provider becomes unavailable',()=>{
 const x=fixture(),row={symbol:x.symbol,updatedAt:new Date(now-400).toISOString(),sources:{'1m':'BINANCE_DATA','5m':'BINANCE','15m':'OKX'},raw:{'1m':x.m1,'5m':x.m5,'15m':x.m15}};
 const r=evaluateIgnitionRow(row,null,now);assert.equal(r.status,'PRE_ALERT');assert.equal(r.event.quality.m5.status,'ALIGNED');assert.equal(r.event.quality.m15.reason,'MISSING_DATA');
 assert.equal(evaluateIgnitionRow({...row,updatedAt:new Date(now+1).toISOString()},null,now).reason,'INVALID_SCANNER_ROW');
});
test('state and input rows are not mutated by repeated evaluation',()=>{
 const x=fixture(),before=structuredClone(x);evalRadar(x);assert.deepEqual(x,before);
});

test('official event window is directionless optional context with freshness and provenance, no veto',()=>{
 const x=fixture(),asOf=new Date(now-10).toISOString(),base=evalRadar(x);
 const eventRisk={asOf,riskStatus:'EVENT_WINDOW',direction:null,noRealOrders:true,coverage:{completeness:'UNVERIFIED'},events:[{id:'fomc-test',knownAt:asOf,publishedAt:asOf,direction:null}]};
 const r=evalRadar({...x,eventRisk});assert.equal(r.event.id,base.event.id);assert.equal(r.event.quality.eventRisk.status,'EVENT_WINDOW');assert.deepEqual(r.event.quality.eventRisk.eventIds,['fomc-test']);
 assert.equal(evalRadar({...x,eventRisk:{...eventRisk,asOf:new Date(now-61000).toISOString()}}).event.quality.eventRisk.status,'UNKNOWN');
 assert.equal(evalRadar({...x,eventRisk:{...eventRisk,events:[{...eventRisk.events[0],knownAt:new Date(now+1).toISOString()}]}}).event.quality.eventRisk.status,'UNKNOWN');
 assert.equal(evalRadar({...x,eventRisk:{...eventRisk,riskStatus:'NO_KNOWN_ACTIVE_WINDOW',events:[]}}).event.quality.eventRisk.coverage,'UNVERIFIED');
});

test('pre-breakout WATCH emits no signal/receipt, direction or cooldown',()=>{
 const x=fixture();const a=x.m1;
 // Prior wick keeps current close inside the causal 20-bar bounds.
 a.at(-5).h=a.at(-1).c+1;
 a.at(-3).v=a.at(-2).v=160;
 // Prehistory has higher variability than recent compressed closes.
 for(let i=50;i<115;i++){const b=a[i],delta=i%2?.04:-.04;b.o+=delta;b.c+=delta;b.h+=delta;b.l+=delta;}
 const r=evalRadar(x);assert.equal(r.status,'WATCH');assert.equal(r.event,null);assert.equal(r.watch.direction,null);assert.equal(r.watch.canPersistSignal,false);assert.equal(r.state.lastAlertCloseAt,null);assert.throws(()=>toTiDBObservation(r.watch),/INVALID/);
 const later=evalRadar({...fixture(1,now+minute),state:r.state});assert.equal(later.status,'PRE_ALERT');
});
