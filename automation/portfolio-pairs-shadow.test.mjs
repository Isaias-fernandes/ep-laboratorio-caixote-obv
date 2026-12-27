import test from 'node:test';
import assert from 'node:assert/strict';
import {collectPortfolioRisk,followRisk,RISK_CONFIG,RISK_VERSION} from './portfolio-risk-shadow.mjs';
import {collectPairsShadow,followPair,fitPair,PAIRS_CONFIG,PAIRS_VERSION} from './pairs-shadow.mjs';
const m=60000,h=60*m,q=15*m,T=200*h;
const bar=(t,o=100,hi=o+0.4,lo=o-0.4,c=o,v=10)=>({t,o,h:hi,l:lo,c,v});
function breakout(ms,n=61){return Array.from({length:n},(_,i)=>{
 const t=T-n*ms+i*ms, p=100+Math.sin(i*.9)*.2+i*.01;
 return i===n-1?bar(t,p,p+1.2,p-.25,p+1.1,50):bar(t,p,p+.25,p-.25,p+.05,10);
 });}
function asset(symbol){return {symbol,observedAt:new Date(T).toISOString(),sources:{'1m':'BINANCE','15m':'BINANCE','1h':'BINANCE'},raw:{'1m':[bar(T-m)],'15m':breakout(q),'1h':breakout(h)}};}
function riskEvent(){return {id:'e',eventKey:'rk',symbol:'ETHUSDT',interval:'1h',side:'BUY',source:'BINANCE',status:'OPEN',phase:'WAITING',entryTime:T,entryPrice:null,lastCandle:null,stopPct:.01,targetPct:.02,notionalUsd:1000,riskUsd:12};}
test('risk births only after actual observation, no M15/H1 duplicate and no repeated replay',()=>{
 const input={assets:[asset('ETHUSDT')],observedAt:new Date(T+1000).toISOString()};
 const a=collectPortfolioRisk(input),trades=a.records.filter(r=>r.pattern==='EP_ADAPTIVE_RISK_TRADE');
 assert.equal(trades.length,1);assert.equal(trades[0].data.entryTime,T+m);assert.equal(trades[0].data.interval,'1h');
 assert.ok(trades[0].data.riskUsd<=RISK_CONFIG.capitalUsd*RISK_CONFIG.riskFraction+.001);
 assert.equal(a.records.filter(r=>r.data.decision==='DUPLICATE_SYMBOL_CONTEXT').length,1);
 const b=collectPortfolioRisk({...input,observedAt:new Date(T+2000).toISOString(),previous:a.snapshot});
 assert.equal(b.records.filter(r=>r.pattern==='EP_ADAPTIVE_RISK_TRADE').length,0);assert.equal(b.snapshot.open.length,1);
});
test('portfolio risk is constrained across highly correlated contemporaneous symbols',()=>{
 const r=collectPortfolioRisk({assets:['AAAUSDT','BBBUSDT','CCCUSDT'].map(asset),observedAt:new Date(T+1000).toISOString()});
 assert.ok(r.snapshot.open.length<=2);assert.ok(r.metrics.openGrossUsd<=RISK_CONFIG.capitalUsd);assert.ok(r.metrics.openRiskUsd<=RISK_CONFIG.capitalUsd*RISK_CONFIG.totalRiskFraction+.001);
 assert.ok(r.records.some(x=>x.data.decision==='CORRELATION_LIMIT'||x.data.decision==='GROSS_CAP'));
});
test('stop + target touched in same minute uses conservative ambiguous outcome and costs',()=>{
 const e=followRisk(riskEvent(),[bar(T,100,103,98,100)],'BINANCE',T+m);
 assert.equal(e.exitReason,'AMBIGUOUS_STOP_CONSERVATIVE');assert.equal(e.ambiguousIntrabar,true);assert.ok(e.netPct < -1);
 const again=followRisk(e,[bar(T+m,100,104,100,103)],'BINANCE',T+2*m);assert.deepEqual(again,e);
});
test('risk does not fill before full candle close; gap is unverified',()=>{
 const w=followRisk(riskEvent(),[bar(T)],'BINANCE',T+1000);assert.equal(w.entryPrice,null);
 const e=followRisk(riskEvent(),[bar(T+m)],'BINANCE',T+2*m);assert.equal(e.status,'UNVERIFIED');assert.equal(e.reason,'GAP');
});
test('completed portfolio record is applied once, gap excludes result and reserves gross',()=>{
 const e=riskEvent(),p={version:RISK_VERSION,open:[e],seen:{'ETHUSDT:1h':T-h,'ETHUSDT:15m':T-q}};
 const a=asset('ETHUSDT');a.observedAt=new Date(T+m).toISOString();a.raw['1m']=[bar(T,100,103,100,101)];
 const x=collectPortfolioRisk({assets:[a],observedAt:new Date(T+m).toISOString(),previous:p});
 assert.equal(x.snapshot.closedCount,1);assert.ok(x.snapshot.realizedNetUsd>0);
 const y=collectPortfolioRisk({assets:[a],observedAt:new Date(T+m).toISOString(),previous:x.snapshot});
 assert.equal(y.snapshot.closedCount,1);assert.equal(y.snapshot.realizedNetUsd,x.snapshot.realizedNetUsd);
 a.observedAt=new Date(T+2*m).toISOString();a.raw['1m']=[bar(T+m)];
 const z=collectPortfolioRisk({assets:[a],observedAt:new Date(T+2*m).toISOString(),previous:p});
 assert.equal(z.snapshot.unverified.length,1);assert.equal(z.snapshot.closedCount,0);assert.equal(z.metrics.complete,false);assert.equal(z.metrics.uncertainGrossUsd,1000);
});
function modelBars(sign=1){
 let seed=1234;const rand=()=>{seed=(1664525*seed+1013904223)>>>0;return seed/2**32-.5;};let x=4,r=0;const alt=[],btc=[];
 for(let i=0;i<121;i++){
  x+=.001+.03*rand();r=.75*r+.002*rand();const t=T-(121-i)*h;
  btc.push(bar(t,Math.exp(x),Math.exp(x)*1.001,Math.exp(x)*.999,Math.exp(x)));
  let offset=r;
  if(i===120){const vals=alt.map((b,j)=>Math.log(b.c)-1.2*Math.log(btc[j].c)-.1),mu=vals.reduce((s,v)=>s+v,0)/vals.length,sd=Math.sqrt(vals.reduce((s,v)=>s+(v-mu)**2,0)/vals.length);offset=mu+sign*2.6*sd;}
  const p=Math.exp(.1+1.2*x+offset);alt.push(bar(t,p,p*1.001,p*.999,p));
 }
 return [alt,btc];
}
test('pairs training excludes signal candle, beta stays fixed when final observation changes',()=>{
 const [a,b]=modelBars(1),r=fitPair(a,b),[a2,b2]=modelBars(-1),s=fitPair(a2,b2);
 assert.equal(r.model.beta,s.model.beta);assert.equal(r.model.trainingEnd,T-2*h);assert.notEqual(r.z,s.z);assert.ok(r.model.corr>.7);
 assert.equal(r.decision,'CANDIDATE');assert.equal(s.decision,'CANDIDATE');assert.equal(r.side,'SELL');assert.equal(s.side,'BUY');
});
const pe={id:'p',symbol:'ETHUSDT',side:'BUY',status:'OPEN',entryTime:T,altEntry:null,btcEntry:null,altSource:'BINANCE',btcSource:'BINANCE',altUsd:500,btcUsd:500,lastCandle:null,model:{beta:1,intercept:0,residualMean:0,residualStd:.01}};
test('pairs use simultaneous open and next simultaneous open after a close trigger',()=>{
 const a=[bar(T,97,99,96,98),bar(T+m,98,101,97,100),bar(T+2*m,100.5,101,100,101)],b=[bar(T),bar(T+m),bar(T+2*m)];
 const p=followPair(pe,a.slice(0,2),b.slice(0,2),'BINANCE','BINANCE',T+2*m);
 assert.equal(p.status,'OPEN');assert.equal(p.pendingExit.reason,'REVERSION_CLOSE');assert.equal(p.altEntry,97);
 const e=followPair(p,a,b,'BINANCE','BINANCE',T+3*m);
 assert.equal(e.status,'COMPLETED');assert.equal(e.altExit,100.5);assert.equal(e.exitTime,T+2*m);assert.ok(e.netUsd>0);
});
test('missing mate at a minute is not a valid joint outcome; missing BTC preserves state',()=>{
 const e=followPair(pe,[bar(T),bar(T+2*m)],[bar(T),bar(T+m),bar(T+2*m)],'BINANCE','BINANCE',T+3*m);
 assert.equal(e.status,'UNVERIFIED');assert.equal(e.reason,'PAIR_GAP');
 const x=collectPairsShadow({assets:[asset('ETHUSDT')],observedAt:new Date(T+3*m).toISOString(),previous:{version:PAIRS_VERSION,open:[pe],seen:{ETHUSDT:T-h}}});
 assert.deepEqual(x.snapshot.open,[pe]);assert.equal(x.snapshot.completedCount,0);
});
test('pairs no duplicated event key, actual observation leads to future entry time',()=>{
 const [a,b]=modelBars(1),obs=new Date(T+1000).toISOString();
 const assets=[{...asset('ETHUSDT'),raw:{'1h':a,'1m':[bar(T-m)]}},{...asset('BTCUSDT'),raw:{'1h':b,'1m':[bar(T-m)]}}];
 const p=collectPairsShadow({assets,observedAt:obs});
 assert.equal(p.snapshot.open.length,1);assert.equal(p.snapshot.open[0].entryTime,T+m);
 assert.equal(p.snapshot.open[0].altUsd+p.snapshot.open[0].btcUsd,PAIRS_CONFIG.grossUsd);
 const q=collectPairsShadow({assets,observedAt:new Date(T+2000).toISOString(),previous:p.snapshot});
 assert.equal(q.records.filter(x=>x.pattern==='EP_STATISTICAL_PAIRS_TRADE').length,0);assert.equal(q.snapshot.open.length,1);
});

test('adaptive protection uses completed close and never alters the triggering candle',()=>{
 const a=bar(T,100,101.5,99.5,101.2);
 const x=followRisk(riskEvent(),[a],'BINANCE',T+m);
 assert.equal(x.status,'OPEN');assert.equal(x.protectiveStopActivatedAt,T+m);assert.ok(x.activeStopReturn>0);
 const y=followRisk(x,[a,bar(T+m,100.1,100.5,99.5,99.8)],'BINANCE',T+2*m);
 assert.equal(y.status,'COMPLETED');assert.equal(y.exitReason,'STOP_GAP_OPEN');assert.ok(y.netPct<0);
});