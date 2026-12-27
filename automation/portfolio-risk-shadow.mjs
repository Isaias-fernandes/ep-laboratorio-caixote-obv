import {pattern36} from './motor2-v2-shadow.mjs';
import {MS,iso,stamp,series,fresh,matched,logReturns,correlation,nextFullMinute,sameSource,riskRow,fundingCount,clone} from './portfolio-pairs-common.mjs';
export const RISK_VERSION='EP_ADAPTIVE_RISK_SHADOW_V1';
export const RISK_CONFIG={capitalUsd:10000,riskFraction:.005,totalRiskFraction:.02,peerRiskFraction:.01,grossCapFraction:1,maxPositions:5,atrPeriod:14,stopATR:1.5,minStopPct:.003,maxStopPct:.03,rewardR:2,breakevenAtR:1,horizonMinutes:1440,feePerSide:.0005,slippagePerSide:.0005,assumedAdverseFunding8h:.0001,correlationBars:61,correlationLimit:.7};
const minute=MS['1m'];
const id=(...parts)=>parts.join(':');
function atrRisk(bars){const r=bars.slice(-RISK_CONFIG.atrPeriod-1);if(r.length!==RISK_CONFIG.atrPeriod+1)return null; return r.slice(1).reduce((a,b,i)=>a+Math.max(b.h-b.l,Math.abs(b.h-r[i].c),Math.abs(b.l-r[i].c)),0)/RISK_CONFIG.atrPeriod/r.at(-1).c;}
function costFraction(entryT,exitT){return 2*(RISK_CONFIG.feePerSide+RISK_CONFIG.slippagePerSide)+fundingCount(entryT,exitT)*RISK_CONFIG.assumedAdverseFunding8h;}
function done(e,reason,price,time){const d=e.side==='BUY'?1:-1;e.status='COMPLETED';e.exitReason=reason;e.exitPrice=price;e.exitTime=time;
 e.grossPct=d*(price/e.entryPrice-1)*100;e.assumedCostPct=100*costFraction(e.entryTime,time);e.netPct=e.grossPct-e.assumedCostPct;e.netUsd=e.notionalUsd*e.netPct/100; return e;}
export function followRisk(event,bars,source,now){const e=clone(event);if(e.status!=='OPEN')return e;
 if(!sameSource(source,e.source)){e.status='UNVERIFIED';e.reason='SOURCE_CHANGED';return e;}
 const next=e.lastCandle==null?e.entryTime:e.lastCandle+minute;
 const closed=bars.filter(b=>b.t+minute<=now&&b.t>=next);
 if(!closed.length){if(now>next+minute&&bars.at(-1)?.t>=next+minute){e.status='UNVERIFIED';e.reason='GAP';}return e;}
 if(closed[0].t!==next){e.status='UNVERIFIED';e.reason='GAP';return e;}
 let expected=next;
 for(const b of closed){
  if(b.t!==expected){e.status='UNVERIFIED';e.reason='GAP';return e;} expected+=minute;
  if(e.entryPrice==null){if(b.t!==e.entryTime){e.status='UNVERIFIED';e.reason='ENTRY_MISSING';return e;}e.entryPrice=b.o;e.phase='TRACKING';}
  const sign=e.side==='BUY'?1:-1,p=e.entryPrice,op=sign*(b.o/p-1),fav=sign>0?b.h/p-1:1-b.l/p,adv=sign>0?b.l/p-1:1-b.h/p;
  e.mfePct=Math.max(e.mfePct??0,100*fav);e.maePct=Math.min(e.maePct??0,100*adv);e.lastCandle=b.t;e.lastPrice=b.c;
  const stop=e.activeStopReturn??-e.stopPct,target=e.targetPct;
  if(op<=stop)return done(e,'STOP_GAP_OPEN',b.o,b.t);
  if(op>=target)return done(e,'TARGET_OPEN',b.o,b.t);
  if(fav>=target&&adv<=stop){e.ambiguousIntrabar=true;return done(e,'AMBIGUOUS_STOP_CONSERVATIVE',p*(1+sign*stop),b.t+minute);}
  if(adv<=stop)return done(e,'STOP',p*(1+sign*stop),b.t+minute);
  if(fav>=target)return done(e,'TARGET',p*(1+sign*target),b.t+minute);
  if(b.t+minute>=e.entryTime+RISK_CONFIG.horizonMinutes*minute)return done(e,'TIMEOUT',b.c,b.t+minute);
  // Tightening is decided from a closed bar and applies only to later bars.
  if(sign*(b.c/p-1)>=e.stopPct*RISK_CONFIG.breakevenAtR){
    const protective=costFraction(e.entryTime,b.t+minute);
    const nextStop=Math.min(protective,e.targetPct-.000001);
    if(nextStop>stop){e.activeStopReturn=nextStop;e.protectiveStopActivatedAt=b.t+minute;}
  }
 }
 return e;
}
function riskCorr(a,b,now){const x=fresh(a,'1h',now,RISK_CONFIG.correlationBars),y=fresh(b,'1h',now,RISK_CONFIG.correlationBars);
 const xs=x&&y?matched(x,y,RISK_CONFIG.correlationBars,MS['1h']):null;
 return xs?correlation(logReturns(xs[0]),logReturns(xs[1])):null;}
function baseline(asset,now){
 const candidates=[];
 for(const interval of ['1h','15m']){
  const b=fresh(asset,interval,now,36);if(!b)continue;
  const r=pattern36(b);if(['BUY','SELL'].includes(r.dir))candidates.push({interval,side:r.dir,candleTime:b.at(-1).t,patterns:r.matches?.[r.dir]??[],bars:b});
 }
 return candidates;
}
// Called once AFTER the scan. Decision time is now, never backdated to a candle.
export function collectPortfolioRisk({assets=[],observedAt,previous}){
 const now=stamp(observedAt);if(!Number.isFinite(now))throw Error('invalid observedAt');
 const cfg=RISK_CONFIG,bySymbol=new Map(assets.map(a=>[a.symbol,a])),records=[];
 const old=previous?.version===RISK_VERSION?previous:{},open=[],unverified=[...(old.unverified??[])],seen={...(old.seen??{})};
 let realized=old.realizedNetUsd??0,closedCount=old.closedCount??0,peak=old.peakVerifiedEquityUsd??cfg.capitalUsd,drawdown=old.maxVerifiedRealizedDrawdownPct??0;
 // If a symbol is temporarily absent, keep reservation and previous state; absence is not a completed trade.
 for(const original of old.open??[]){
   const a=bySymbol.get(original.symbol);
   if(!a){open.push(original);continue;}
   const e=followRisk(original,series(a,'1m',now),a.sources?.['1m'],now);
   if(JSON.stringify(e)!==JSON.stringify(original))records.push(riskRow(e,now,'EP_ADAPTIVE_RISK_TRADE'));
   if(e.status==='OPEN')open.push(e);
   else if(e.status==='UNVERIFIED')unverified.push({id:e.id,symbol:e.symbol,riskUsd:e.riskUsd,notionalUsd:e.notionalUsd,reason:e.reason});
   else if(e.status==='COMPLETED'){realized+=e.netUsd;closedCount++;}
 }
 const equity=cfg.capitalUsd+realized;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,100*(peak-equity)/peak);
 // A missing payoff reserves its full hypothetical gross instead of silently earning zero or reusing capital.
 const uncertainGross=unverified.reduce((s,e)=>s+e.notionalUsd,0);
 const budget=Math.max(0,Math.min(cfg.capitalUsd,equity-uncertainGross));
 const decision=(a,c,reason,extra={})=>{const k=id('risk-v1',a.symbol,c.interval,c.side,c.candleTime);records.push(riskRow({id:id(k,'decision',now),eventKey:k,version:RISK_VERSION,symbol:a.symbol,interval:c.interval,side:c.side,candleTime:c.candleTime,observedAt:iso(now),status:'STATE',decision:reason,patterns:c.patterns,...extra},now,'EP_ADAPTIVE_RISK_DECISION'));};
 for(const a of [...assets].sort((x,y)=>x.symbol.localeCompare(y.symbol))){
  const all=baseline(a,now);
  // Consume each observed baseline exactly once; a rejected signal cannot be retried after its candle ages.
  const novel=all.filter(c=>(seen[id(a.symbol,c.interval)]??-1)<c.candleTime);
  for(const c of novel)seen[id(a.symbol,c.interval)]=c.candleTime;
  if(!novel.length)continue;
  if(new Set(all.map(c=>c.side)).size>1){for(const c of novel)decision(a,c,'CONFLICT');continue;}
  // Prefer H1 among simultaneous observations; no double count on M15/H1 for one symbol.
  const c=novel[0];for(const x of novel.slice(1))decision(a,x,'DUPLICATE_SYMBOL_CONTEXT');
  if(open.some(e=>e.symbol===a.symbol)||unverified.some(e=>e.symbol===a.symbol)){decision(a,c,'SYMBOL_RESERVED');continue;}
  const observed=stamp(a.observedAt??a.updatedAt??now),lagMs=now-(c.candleTime+MS[c.interval]);
  if(observed>now||lagMs<0||lagMs>MS[c.interval]+5*minute){decision(a,c,'STALE_CONTEXT',{lagMs});continue;}
  if(!a.sources?.['1m']||!series(a,'1m',now).length){decision(a,c,'MISSING_EXECUTION_SOURCE');continue;}
  const atr=atrRisk(c.bars),stopPct=atr==null?null:Math.max(cfg.minStopPct,atr*cfg.stopATR);
  if(stopPct==null||stopPct>cfg.maxStopPct){decision(a,c,'VOLATILITY_ABSTAIN',{atrPct:atr==null?null:atr*100});continue;}
  if(budget<=0||open.length>=cfg.maxPositions){decision(a,c,'PORTFOLIO_LIMIT');continue;}
  const riskUsd=budget*cfg.riskFraction;
  const currentRisk=open.reduce((s,e)=>s+e.riskUsd,0);
  if(currentRisk+riskUsd>budget*cfg.totalRiskFraction+1e-9){decision(a,c,'PORTFOLIO_RISK_LIMIT');continue;}
  let peerRisk=0,invalid=false;
  for(const e of open){const corr=riskCorr(a,bySymbol.get(e.symbol),now);if(corr==null){invalid=true;break;}if(Math.abs(corr)>=cfg.correlationLimit)peerRisk+=e.riskUsd;}
  if(invalid||peerRisk+riskUsd>budget*cfg.peerRiskFraction+1e-9){decision(a,c,invalid?'CORRELATION_UNKNOWN':'CORRELATION_LIMIT');continue;}
  const worstCost=2*(cfg.feePerSide+cfg.slippagePerSide)+Math.ceil(cfg.horizonMinutes/480)*cfg.assumedAdverseFunding8h;
  const desired=riskUsd/(stopPct+worstCost);
  const usedGross=open.reduce((s,e)=>s+e.notionalUsd,0);
  const notionalUsd=Math.min(desired,budget*cfg.grossCapFraction-usedGross);
  if(!(notionalUsd>=10)){decision(a,c,'GROSS_CAP');continue;}
  const key=id('risk-v1',a.symbol,c.interval,c.side,c.candleTime);
  const e={id:id(key,now),eventKey:key,version:RISK_VERSION,symbol:a.symbol,interval:c.interval,side:c.side,candleTime:c.candleTime,observedAt:iso(now),source:a.sources['1m'],status:'OPEN',phase:'WAITING',entryTime:nextFullMinute(now),entryPrice:null,lastCandle:null,patterns:c.patterns,atrPct:100*atr,stopPct,targetPct:stopPct*cfg.rewardR,notionalUsd,riskUsd:notionalUsd*(stopPct+worstCost),config:cfg,lagMs,entryReference:'NEXT_FULL_M1_OPEN_AFTER_ACTUAL_COLLECTOR_OBSERVATION',pathMode:'SIMULATED_CLOSED_BARS',mfePct:0,maePct:0};open.push(e);records.push(riskRow(e,now,'EP_ADAPTIVE_RISK_TRADE'));decision(a,c,'ADMITTED',{eventId:e.id,lagMs});
 }
 const metrics={verifiedRealizedNetUsd:realized,verifiedRealizedEquityUsd:equity,closedCount,peakVerifiedEquityUsd:peak,maxVerifiedRealizedDrawdownPct:drawdown,unverifiedCount:unverified.length,uncertainGrossUsd:uncertainGross,openPositions:open.length,openGrossUsd:open.reduce((s,e)=>s+e.notionalUsd,0),openRiskUsd:open.reduce((s,e)=>s+e.riskUsd,0),complete:!unverified.length,drawdownMethod:'REALIZED_CHECKPOINTS_ONLY_NOT_MARK_TO_MARKET'};
 const snapshot={version:RISK_VERSION,seen,open,unverified,realizedNetUsd:realized,closedCount,peakVerifiedEquityUsd:peak,maxVerifiedRealizedDrawdownPct:drawdown};
 records.push(riskRow({id:'risk-v1:health',version:RISK_VERSION,symbol:'BTCUSDT',side:'NEUTRAL',status:'STATE',observedAt:iso(now),config:cfg,metrics},now,'EP_ADAPTIVE_RISK_HEALTH'));
 return {snapshot,records,metrics};
}
