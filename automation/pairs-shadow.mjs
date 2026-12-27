import {MS,iso,stamp,series,fresh,matched,mean,variance,cov,correlation,logReturns,nextFullMinute,underlyingVenue,sameSource,riskRow,fundingCount,clone} from './portfolio-pairs-common.mjs';
export const PAIRS_VERSION='EP_STATISTICAL_PAIRS_SHADOW_V1';
export const PAIRS_CONFIG={reference:'BTCUSDT',alts:['ETHUSDT','AAVEUSDT','XRPUSDT','ZECUSDT','NEARUSDT'],trainingBars:120,correlationMin:.7,betaMin:.25,betaMax:3,ar1Max:.98,entryZ:2,maxEntryZ:3.5,exitZ:.5,stopZ:4,stopNetPct:3,targetNetPct:1.5,horizonMinutes:1440,grossUsd:1000,maxOpenPairs:2,feePerSide:.0005,slippagePerSide:.0005,assumedAdverseFunding8h:.0001};
const minute=MS['1m'];
const cfg=PAIRS_CONFIG;
const spread=(alt,btc,model)=>Math.log(alt)-model.intercept-model.beta*Math.log(btc);
const zScore=(alt,btc,model)=>(spread(alt,btc,model)-model.residualMean)/model.residualStd;
const pairId=s=>s+'~'+cfg.reference;
export function fitPair(alt,btc){
 if(!Array.isArray(alt)||!Array.isArray(btc)||alt.length!==cfg.trainingBars+1||btc.length!==alt.length||alt.some((b,i)=>!Number.isFinite(b.c)||b.c<=0||!Number.isFinite(btc[i].c)||btc[i].c<=0||b.t!==btc[i].t||(i&&b.t!==alt[i-1].t+MS['1h'])))return {decision:'INSUFFICIENT_SYNC_HISTORY'};
 // Train exclusively on the preceding 120 closes, leaving the signal candle untouched.
 const a=alt.slice(0,-1),b=btc.slice(0,-1),y=a.map(x=>Math.log(x.c)),x=b.map(z=>Math.log(z.c));
 const corr=correlation(logReturns(a),logReturns(b)),vx=variance(x);
 if(!(vx>0)||corr==null)return {decision:'NO_VARIATION',corr};
 const beta=cov(x,y)/vx,intercept=mean(y)-beta*mean(x);
 const residual=y.map((v,i)=>v-intercept-beta*x[i]),residualMean=mean(residual),residualStd=Math.sqrt(variance(residual));
 if(!(residualStd>1e-8))return {decision:'NO_RESIDUAL_VARIATION',corr,beta};
 const lag=residual.slice(0,-1),lead=residual.slice(1),ar1=variance(lag)>0?cov(lag,lead)/variance(lag):null;
 const model={beta,intercept,residualMean,residualStd,trainingStart:a[0].t,trainingEnd:a.at(-1).t,corr,ar1,halfLifeHours:ar1>0&&ar1<1?Math.log(.5)/Math.log(ar1):null};
 const z=zScore(alt.at(-1).c,btc.at(-1).c,model);
 const relativeReturnPct=100*((alt.at(-1).c/a.at(-1).c-1)-beta*(btc.at(-1).c/b.at(-1).c-1));
 if(!(corr>=cfg.correlationMin&&beta>=cfg.betaMin&&beta<=cfg.betaMax&&ar1>0&&ar1<cfg.ar1Max))return {decision:'MODEL_GATE_ABSTAIN',model,z,relativeReturnPct};
 if(Math.abs(z)>cfg.maxEntryZ)return {decision:'EXTREME_SPREAD_ABSTAIN',model,z,relativeReturnPct};
 return {decision:Math.abs(z)>=cfg.entryZ?'CANDIDATE':'NO_DISLOCATION',model,z,relativeReturnPct,side:z<0?'BUY':'SELL'};
}
function netAt(e,alt,btc,time){
 const direction=e.side==='BUY'?1:-1;
 const grossUsd=e.altUsd*direction*(alt/e.altEntry-1)+e.btcUsd*(-direction)*(btc/e.btcEntry-1);
 const assumedCostUsd=cfg.grossUsd*(2*(cfg.feePerSide+cfg.slippagePerSide)+fundingCount(e.entryTime,time)*cfg.assumedAdverseFunding8h);
 return {grossUsd,assumedCostUsd,netUsd:grossUsd-assumedCostUsd,netPct:100*(grossUsd-assumedCostUsd)/cfg.grossUsd};
}
function finish(e,reason,a,b,t){Object.assign(e,netAt(e,a,b,t),{status:'COMPLETED',exitReason:reason,altExit:a,btcExit:b,exitTime:t});return e;}
export function followPair(event,altBars,btcBars,altSource,btcSource,now){
 const e=clone(event);if(e.status!=='OPEN')return e;
 if(!sameSource(e.altSource,altSource)||!sameSource(e.btcSource,btcSource)){e.status='UNVERIFIED';e.reason='SOURCE_CHANGED';return e;}
 const next=e.lastCandle==null?e.entryTime:e.lastCandle+minute;
 // Only compare paired, synchronized bars. Later bars on one leg alone are not an exit or a fabricated simultaneous return.
 const end=Math.min(altBars.at(-1)?.t??-1,btcBars.at(-1)?.t??-1,Math.floor(now/minute)*minute-minute);
 if(end<next)return e;
 const m=new Map(btcBars.filter(x=>x.t>=next&&x.t<=end).map(x=>[x.t,x]));
 const a=altBars.filter(x=>x.t>=next&&x.t<=end);
 let expected=next;
 for(const x of a){
   const y=m.get(x.t);
   if(x.t!==expected||!y){e.status='UNVERIFIED';e.reason='PAIR_GAP';return e;}
   expected+=minute;
   if(e.altEntry==null){if(x.t!==e.entryTime){e.status='UNVERIFIED';e.reason='PAIR_ENTRY_MISSING';return e;}e.altEntry=x.o;e.btcEntry=y.o;e.phase='TRACKING';}
   // Exit after a close trigger only at the next synchronized open. No independent-leg high/low combination is a real joint price.
   if(e.pendingExit)return finish(e,e.pendingExit.reason,x.o,y.o,x.t);
   const z=zScore(x.c,y.c,e.model),p=netAt(e,x.c,y.c,x.t+minute);
   e.lastCandle=x.t;e.lastZ=z;e.mfeClosePct=Math.max(e.mfeClosePct??0,p.netPct);e.maeClosePct=Math.min(e.maeClosePct??0,p.netPct);
   const direction=e.side==='BUY'?1:-1;
   const reason=direction*z<=-cfg.stopZ||p.netPct<=-cfg.stopNetPct?'PAIR_STOP_CLOSE':direction*z>=-cfg.exitZ?'REVERSION_CLOSE':p.netPct>=cfg.targetNetPct?'PAIR_TARGET_CLOSE':x.t+minute>=e.entryTime+cfg.horizonMinutes*minute?'PAIR_TIMEOUT_CLOSE':null;
   if(reason)e.pendingExit={reason,triggerCloseTime:x.t+minute,triggerZ:z,triggerNetPct:p.netPct};
 }
 if(expected<=end){e.status='UNVERIFIED';e.reason='PAIR_GAP';}
 return e;
}
export function collectPairsShadow({assets=[],observedAt,previous}){
 const now=stamp(observedAt);if(!Number.isFinite(now))throw Error('invalid observedAt');
 const map=new Map(assets.map(x=>[x.symbol,x])),btc=map.get(cfg.reference),records=[];
 const old=previous?.version===PAIRS_VERSION?previous:{},open=[],seen={...(old.seen??{})},unverified=[...(old.unverified??[])];let completedCount=old.completedCount??0,netUsd=old.netUsd??0;
 const decision=(symbol,t,result,extra={})=>records.push(riskRow({id:['pairs-v1',symbol,'decision',t,now].join(':'),eventKey:['pairs-v1',symbol,t].join(':'),version:PAIRS_VERSION,symbol,interval:'1h',side:result.side??'NEUTRAL',candleTime:t,observedAt:iso(now),status:'STATE',...result,...extra},now,'EP_STATISTICAL_PAIRS_DECISION'));
 for(const original of old.open??[]){
  const alt=map.get(original.symbol);
  if(!alt||!btc){open.push(original);continue;}
  const e=followPair(original,series(alt,'1m',now),series(btc,'1m',now),alt.sources?.['1m'],btc.sources?.['1m'],now);
  if(JSON.stringify(e)!==JSON.stringify(original))records.push(riskRow(e,now,'EP_STATISTICAL_PAIRS_TRADE'));
  if(e.status==='OPEN')open.push(e);
  else if(e.status==='UNVERIFIED')unverified.push({id:e.id,symbol:e.symbol,reason:e.reason});
  else if(e.status==='COMPLETED'){completedCount++;netUsd+=e.netUsd;}
 }
 const globalClosed=Math.floor(now/MS['1h'])*MS['1h']-MS['1h'];
 for(const symbol of cfg.alts){
  const alt=map.get(symbol);if(!alt||!btc)continue;
  const a=fresh(alt,'1h',now,cfg.trainingBars+1),b=fresh(btc,'1h',now,cfg.trainingBars+1);
  const synced=a&&b?matched(a,b,cfg.trainingBars+1,MS['1h']):null;
  if(!synced||synced[0].at(-1).t!==globalClosed)continue; // Retry only when a genuinely current synchronized H1 snapshot arrives.
  const candle=synced[0].at(-1).t;if((seen[symbol]??-1)>=candle)continue;seen[symbol]=candle;
  const result=fitPair(...synced);
  if(result.decision!=='CANDIDATE'){decision(symbol,candle,result);continue;}
  const altSource=alt.sources?.['1m'],btcSource=btc.sources?.['1m'],venue=underlyingVenue(altSource);
  if(!venue||venue!==underlyingVenue(btcSource)||venue!==underlyingVenue(alt.sources?.['1h'])||venue!==underlyingVenue(btc.sources?.['1h'])){decision(symbol,candle,result,{decision:'VENUE_MISMATCH'});continue;}
  if(!series(alt,'1m',now).length||!series(btc,'1m',now).length){decision(symbol,candle,result,{decision:'MISSING_EXECUTION_BARS'});continue;}
  if(open.some(e=>e.symbol===symbol)||unverified.some(e=>e.symbol===symbol)||open.length+unverified.length>=cfg.maxOpenPairs){decision(symbol,candle,result,{decision:'PAIR_EXPOSURE_CAP'});continue;}
  const altUsd=cfg.grossUsd/(1+result.model.beta),btcUsd=cfg.grossUsd-altUsd,key=['pairs-v1',symbol,candle].join(':');
  const e={id:key+':'+now,eventKey:key,version:PAIRS_VERSION,symbol,pair:pairId(symbol),reference:cfg.reference,interval:'1h',side:result.side,candleTime:candle,observedAt:iso(now),entryTime:nextFullMinute(now),status:'OPEN',phase:'WAITING',model:result.model,entrySignalZ:result.z,relativeReturnPct:result.relativeReturnPct,altUsd,btcUsd,altSource,btcSource,altEntry:null,btcEntry:null,lastCandle:null,lagMs:now-(candle+MS['1h']),config:cfg,entryReference:'NEXT_SYNC_M1_OPEN_AFTER_ACTUAL_OBSERVATION',pathMode:'SIMULATED_JOINT_CLOSE_TO_NEXT_OPEN',intrabarUnobservable:true,mfeClosePct:0,maeClosePct:0};
  open.push(e);records.push(riskRow(e,now,'EP_STATISTICAL_PAIRS_TRADE'));decision(symbol,candle,result,{decision:'ADMITTED',eventId:e.id});
 }
 const snapshot={version:PAIRS_VERSION,seen,open,unverified,completedCount,netUsd};
 const metrics={openPairs:open.length,unverifiedCount:unverified.length,completedCount,verifiedNetUsd:netUsd,complete:!unverified.length,marking:'SYNCHRONIZED_CLOSED_MINUTE_PRICES_ONLY',modelLimit:'CORRELATION_AND_AR1_GATES_NOT_PROOF_OF_COINTEGRATION'};
 records.push(riskRow({id:'pairs-v1:health',version:PAIRS_VERSION,symbol:cfg.reference,status:'STATE',side:'NEUTRAL',observedAt:iso(now),config:cfg,metrics},now,'EP_STATISTICAL_PAIRS_HEALTH'));
 return {snapshot,records,metrics};
}
