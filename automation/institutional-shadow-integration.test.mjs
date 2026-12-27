import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareH4Cache,reusableH4,H4_MS,combineFlowContext,trackInstitutional,collectInstitutionalCycle} from './institutional-shadow-integration.mjs';
const ms=60000,widths={'1m':60000,'1h':3600000,'4h':14400000};
const d=Date.parse('2026-12-27T16:00:00.000Z'),iso=t=>new Date(t).toISOString();
const bar=(t,o=100,h=101,l=99,c=100,v=100)=>({t,o,h,l,c,v});
const bars=(tf,now,n=100)=>Array.from({length:n},(_,i)=>bar(Math.floor(now/widths[tf])*widths[tf]-(n-i)*widths[tf]));
const asset=(now=d+20000)=>({symbol:'BTCUSDT',observedAt:iso(now),raw:{'1m':bars('1m',now),'1h':bars('1h',now),'4h':bars('4h',now)},sources:{'1m':'BINANCE_DATA','1h':'BINANCE_DATA','4h':'BINANCE_DATA'},m2Shadow:{byTimeframe:{}}});
function regime(now){const frames=Object.fromEntries(['1h','4h'].map(tf=>[tf,{health:'OK',candleTime:Math.floor(now/widths[tf])*widths[tf]-widths[tf]}]));return {state:'UP',combinedGate:'TREND_BUY',frames,btcContext:{frames}};}
function ctx(a){return {regime:regime(Date.parse(a.observedAt)),entryQuality:{'1m':{health:'OK',candidateSide:'BUY',screenedCandidate:'BUY',candleTime:a.raw['1m'].at(-1).t,sides:{BUY:{phase:'EARLY_PRESSURE'}},baselineSide:'BUY',baselineDecision:'PASS',combinedRegimeGate:'TREND_BUY'}},records:[]};}
test('H4 cache excludes forming candles and is reusable only until next close',()=>{
 const now=d+1000,input=bars('4h',now,96);input.push(bar(d));const c=prepareH4Cache(input,'BINANCE_DATA',iso(now));
 assert.equal(c.bars.length,96);assert.equal(c.bars.at(-1).t,d-H4_MS);assert.equal(reusableH4(c,now+5000),true);assert.equal(reusableH4(c,d+H4_MS),false);
 const invalid=input.slice();invalid.splice(40,1);assert.equal(prepareH4Cache(invalid,'BINANCE_DATA',iso(now)),null);
});
test('combined flow is candidate only with verified fresh bid/ask flow and both regimes',()=>{
 const now=d+20000,a=asset(now),context=ctx(a),flow={rows:[{symbol:'BTCUSDT',status:'OK',fresh:true,venue:'BINANCE_UM',payload:{observedAt:now-5000,metrics:{flowFresh:true,bookFresh:true,aggressiveImbalance:.25,bookImbalance:.1},provenance:{flow:{marketAt:now-10000},book:{marketAt:now-6000}}}}]};
 const b=combineFlowContext({asset:a,context,flowSnapshot:flow,observedAt:iso(now)});assert.equal(b.direction,'BUY');assert.equal(b.data.flowValid,true);assert.equal(b.data.priceEvaluation,'SPOT_PROXY_NOT_FUTURES_PNL');
 const stale=structuredClone(flow);stale.rows[0].payload.provenance.flow.marketAt=now+1;assert.equal(combineFlowContext({asset:a,context,flowSnapshot:stale,observedAt:iso(now)}).data.flowValid,false);
 assert.equal(combineFlowContext({asset:a,context,flowSnapshot:flow,observedAt:iso(now+360000)}).status,'ABSTAIN');
});
test('candidate tracker deduplicates per candle and never credits pre-observation price',()=>{
 const a=asset(),context=ctx(a),now=Date.parse(a.observedAt);
 const first=trackInstitutional({asset:a,context,observedAt:a.observedAt});assert.equal(first.records.length,3);assert.ok(first.records.every(r=>r.data.entryTime===d+ms&&r.data.entry===null));
 const same=trackInstitutional({asset:a,context,previous:first.state,observedAt:a.observedAt});assert.equal(same.records.length,0);assert.equal(same.state.open.length,3);
 const later=asset(d+2*ms+20000);later.raw['1m'][later.raw['1m'].length-1]=bar(d+ms,100,104,99,103,200);
 const updated=trackInstitutional({asset:later,context:{regime:regime(Date.parse(later.observedAt)),entryQuality:{},records:[]},previous:first.state,observedAt:later.observedAt});
 assert.equal(updated.records.length,3);assert.ok(updated.records.every(r=>r.data.entry===100&&r.data.count===1&&r.data.mfe>3.9));
});
test('cycle isolates failed components and preserves their previous checkpoints',()=>{
 const a=asset(),previous={portfolio:{old:true},pairs:{old:true}};
 const out=collectInstitutionalCycle({assets:[a],observedAt:a.observedAt,previous,components:{collectInstitutionalContext:()=>ctx(a),collectPortfolioRisk:()=>{throw Error('risk fail')},collectPairsShadow:()=>({snapshot:{new:true},records:[]})}});
 assert.equal(out.snapshot.portfolio.old,true);assert.equal(out.snapshot.pairs.new,true);assert.equal(out.summary.errors[0].module,'portfolio');assert.ok(out.records.some(r=>r.pattern==='EP_INSTITUTIONAL_CYCLE_HEALTH_V1'));
});
