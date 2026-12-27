// Experimental orchestration. No official signal/score/ordering changes.
import {collectInstitutionalContext} from './institutional-context-v1.mjs';
import {collectPortfolioRisk} from './portfolio-risk-shadow.mjs';
import {collectPairsShadow} from './pairs-shadow.mjs';
import {follow,PERIODS as TRACK_PERIODS} from './motor2-v2-shadow.mjs';
const iso=t=>new Date(t).toISOString();
export const H4_MS=14400000;
const isoTime=t=>Number.isFinite(Date.parse(t));
export function prepareH4Cache(rows,source,acquiredAt){
 const now=Date.parse(acquiredAt);
 if(!source||!Number.isFinite(now))return null;
 const b=(rows??[]).filter(x=>x.t+H4_MS<=now).slice(-96);
 if(b.length<60||b.at(-1).t!==Math.floor(now/H4_MS)*H4_MS-H4_MS||!b.every((x,i)=>Number.isSafeInteger(x.t)&&x.t%H4_MS===0&&(!i||x.t===b[i-1].t+H4_MS)&&['o','h','l','c','v'].every(k=>Number.isFinite(x[k]))&&x.l>0&&x.v>=0&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c)))return null;
 return {version:'EP_H4_CONTEXT_CACHE_V1',source,acquiredAt,bars:b};
}
export function reusableH4(cache,now=Date.now()){
 return cache?.version==='EP_H4_CONTEXT_CACHE_V1'&&isoTime(cache.acquiredAt)&&Date.parse(cache.acquiredAt)<=now&&cache.bars?.length>=60&&cache.bars.at(-1)?.t===Math.floor(now/H4_MS)*H4_MS-H4_MS&&prepareH4Cache(cache.bars,cache.source,iso(now))!==null;
}
function baselineMap(a){const result={};for(const [tf,v] of Object.entries(a.m2Shadow?.byTimeframe??{})){
 const width=TRACK_PERIODS[tf],now=Date.parse(a.observedAt);if(width&&v.health==='OK'&&v.candleTime===Math.floor(now/width)*width-width&&['BUY','SELL'].includes(v.reading?.direction))result[tf]=v.reading.direction;
 }return result;}
function healthRow(summary,observedAt){
 return {id:'ep-institutional-cycle-health-v1',symbol:'BTCUSDT',interval:'1h',direction:'NEUTRAL',score:0,status:'STATE',pattern:'EP_INSTITUTIONAL_CYCLE_HEALTH_V1',candle_time:observedAt,created_at:observedAt,updated_at:observedAt,data:{version:'EP_INSTITUTIONAL_INTEGRATION_V1',observedAt,...summary}};
}
export function collectInstitutionalCycle({assets,observedAt,previous,previousByAsset={},flowSnapshot,components={collectInstitutionalContext,collectPortfolioRisk,collectPairsShadow}}){
 const now=Date.parse(observedAt);
 if(!Number.isFinite(now))throw Error('invalid institutional observation');
 const btc=assets.find(x=>x.symbol==='BTCUSDT');
 const records=[],byAsset={},snapshot={portfolio:previous?.portfolio,pairs:previous?.pairs},errors=[],summary={assets:assets.length,contextAssets:0,contextRecords:0,portfolioRecords:0,pairRecords:0,flowAvailable:0,flowRegimeRecords:0,trackedRecords:0,contextSuppressed:0,capacityAbstentions:0,btcAvailable:!!btc};
 for(const a of assets){
  try{
   const context=components.collectInstitutionalContext({symbol:a.symbol,raw:a.raw,sources:a.sources,btcRaw:btc?.raw,btcSources:btc?.sources,observedAt:a.observedAt,baselineByTf:baselineMap(a)});
   if(!Array.isArray(context.records))throw Error('invalid context records');
   summary.contextAssets++;
   const combined=combineFlowContext({asset:a,context,flowSnapshot,observedAt});
   if(combined){summary.flowRegimeRecords++;if(combined.data.flowValid)summary.flowAvailable++;}
   const tracked=trackInstitutional({asset:a,context,combined,previous:previousByAsset[a.symbol],observedAt});
   const observations=dedupObservations(context.records.concat(combined?[combined]:[]),tracked.state.contextSeen,a.h4AcquiredAt,btc?.h4AcquiredAt);
   tracked.state.contextSeen=observations.seen;
   records.push(...observations.records,...tracked.records);
   summary.contextRecords+=observations.records.length;summary.contextSuppressed+=observations.suppressed;summary.trackedRecords+=tracked.records.length;summary.capacityAbstentions+=tracked.capacityAbstentions;
   byAsset[a.symbol]=tracked.state;
  }catch(e){byAsset[a.symbol]=previousByAsset[a.symbol];errors.push({module:'context',symbol:a.symbol,error:String(e.message).slice(0,120)});}
 }
 if(btc){
  for(const [key,fn,count] of [['portfolio',components.collectPortfolioRisk,'portfolioRecords'],['pairs',components.collectPairsShadow,'pairRecords']]){
   try{const out=fn({assets,observedAt,previous:previous?.[key]});if(!out||!Array.isArray(out.records)||!out.snapshot)throw Error('invalid '+key+' result');
    records.push(...out.records);snapshot[key]=out.snapshot;summary[count]=out.records.length;
   }catch(e){errors.push({module:key,error:String(e.message).slice(0,120)});}
  }
 }
 records.push(healthRow({...summary,errors},observedAt));return {records,snapshot,byAsset,summary:{...summary,errors}};
}
const FLOW_PAIRS=new Set(['BTCUSDT','ETHUSDT','AAVEUSDT','XRPUSDT','ZECUSDT','NEARUSDT']);
function ms(v){return typeof v==='number'?v:Date.parse(v);}
function currentFrame(f,tf,now){const width=TRACK_PERIODS[tf];return f?.health==='OK'&&f.candleTime===Math.floor(now/width)*width-width;}
export function combineFlowContext({asset,context,flowSnapshot,observedAt}){
 if(!FLOW_PAIRS.has(asset.symbol))return null;
 const now=ms(observedAt),r=flowSnapshot?.rows?.find(x=>x.symbol===asset.symbol),p=r?.payload,m=p?.metrics??{},flowAt=ms(p?.provenance?.flow?.marketAt??p?.provenance?.stats?.marketAt),bookAt=ms(p?.provenance?.book?.marketAt),providerObserved=ms(p?.observedAt??r?.observed_at);
 const within=t=>Number.isFinite(t)&&t<=now&&now-t<=240000;
 const flowValid=!!(r?.fresh&&r.status==='OK'&&m.flowFresh===true&&m.bookFresh===true&&within(providerObserved)&&within(flowAt)&&within(bookAt)&&Number.isFinite(m.aggressiveImbalance)&&Math.abs(m.aggressiveImbalance)<=1&&Number.isFinite(m.bookImbalance)&&Math.abs(m.bookImbalance)<=1);
 const regime=context.regime,assetFresh=['1h','4h'].every(tf=>currentFrame(regime.frames?.[tf],tf,now)),btcFresh=['1h','4h'].every(tf=>currentFrame(regime.btcContext?.frames?.[tf],tf,now));
 const gate=assetFresh&&btcFresh?regime.combinedGate:'ABSTAIN';
 const side=flowValid&&gate==='TREND_BUY'&&m.aggressiveImbalance>=.10&&m.bookImbalance>=.05?'BUY':
   flowValid&&gate==='TREND_SELL'&&m.aggressiveImbalance<=-.10&&m.bookImbalance<=-.05?'SELL':null;
 const t=Number.isFinite(providerObserved)?Math.floor(providerObserved/60000)*60000:Math.floor(now/60000)*60000;
 const key=['ep-flow-regime-v1',asset.symbol,t].join(':');
 return {id:[key,now].join(':'),symbol:asset.symbol,interval:'1m',direction:side??'NEUTRAL',status:side?'OBSERVATION':'ABSTAIN',score:0,pattern:'EP_FLOW_REGIME_V1',candle_time:iso(t),created_at:observedAt,updated_at:observedAt,data:{version:'EP_FLOW_REGIME_V1',eventKey:key,observedAt,flowObservedAt:Number.isFinite(providerObserved)?iso(providerObserved):null,flowMarketAt:Number.isFinite(flowAt)?iso(flowAt):null,bookMarketAt:Number.isFinite(bookAt)?iso(bookAt):null,flowValid,regime:regime.state,gate,candidateSide:side,mode:'SHADOW_ONLY',flowVenue:r?.venue??null,priceEvaluation:'SPOT_PROXY_NOT_FUTURES_PNL',reason:!flowValid?'FLOW_UNAVAILABLE_OR_STALE':gate==='ABSTAIN'?'REGIME_UNAVAILABLE_OR_STALE':!side?'FLOW_NOT_ALIGNED':'PROVISIONAL_CANDIDATE',aggressiveImbalance:flowValid?m.aggressiveImbalance:null,bookImbalance:flowValid?m.bookImbalance:null,thresholds:{aggressiveImbalance:.10,bookImbalance:.05,status:'PROVISIONAL'},noRealOrders:true}};
}
// Causal, immutable receipts; repeated observations of the same unchanged
// candle/health/candidate are not counted as new signals. Retain only last keys.
function dedupObservations(records,previous={},h4AcquiredAt,btcH4AcquiredAt){
 const seen={...previous},out=[];let suppressed=0;
 for(const r of records){const d=r.data??{},k=[r.pattern,r.interval].join(':');
  const sig=JSON.stringify([d.eventKey??r.id,r.status,r.direction,d.health??null,d.state??null,d.regimeState??null,d.combinedGate??null,d.combinedRegimeGate??null,d.screenedCandidate??null,d.reason??null,d.baselineDecision??null,d.flowValid??null]);
  if(seen[k]===sig){suppressed++;continue;}seen[k]=sig;
  out.push({...r,data:{...d,h4AcquiredAt:h4AcquiredAt??null,btcH4AcquiredAt:btcH4AcquiredAt??null}});
 }return {records:out,seen,suppressed};
}
function eventRow(e,now){return {id:e.id,symbol:e.symbol,interval:e.interval,direction:e.side,status:e.status,score:0,pattern:e.pattern,candle_time:iso(e.candleTime),created_at:e.observedAt,updated_at:iso(now),data:e};}
function closedValid(raw,tf,now){
 const ms=TRACK_PERIODS[tf],bars=(raw[tf]??[]).filter(b=>b.t+ms<=now);
 if(!bars.length||!bars.every((b,i)=>Number.isSafeInteger(b.t)&&b.t%ms===0&&(!i||b.t===bars[i-1].t+ms)&&['o','h','l','c','v'].every(k=>Number.isFinite(b[k]))&&b.l>0&&b.o>0&&b.c>0&&b.v>=0&&b.l<=Math.min(b.o,b.c)&&b.h>=Math.max(b.o,b.c)))return [];
 return bars;
}
export function trackInstitutional({asset,context,combined,previous,observedAt}){
 const now=ms(observedAt),assetNow=ms(asset.observedAt),state={version:'EP_INSTITUTIONAL_TRACK_V1',lastSeen:{...(previous?.lastSeen??{})},contextSeen:{...(previous?.contextSeen??{})},open:[]},records=[];
 let capacityAbstentions=0;
 const valid=Object.fromEntries(Object.keys(TRACK_PERIODS).map(tf=>[tf,closedValid(asset.raw,tf,assetNow)]));
 for(const open of previous?.open??[]){
  const tf=open.interval,b=valid[tf],src=asset.sources[tf];let e=open;
  if(b?.length&&src)e=follow(open,b,TRACK_PERIODS[tf],assetNow,src);
  if(JSON.stringify(e)!==JSON.stringify(open))records.push(eventRow(e,now));
  if(e.status==='OPEN')state.open.push(e);
 }
 function birth(pattern,tf,side,candleTime,detectedAt,details,allowFlow=false){
  if(!['BUY','SELL'].includes(side)||!Number.isSafeInteger(candleTime)||!Number.isFinite(detectedAt)||detectedAt>now)return;
  const width=TRACK_PERIODS[tf],src=asset.sources[tf];if(!width||!src)return;
  if(!allowFlow&&(!valid[tf]?.length||valid[tf].at(-1).t!==candleTime||candleTime+width>detectedAt))return;
  const key=[pattern,tf,side].join(':');if(state.lastSeen[key]>=candleTime)return;
  // Mark a capped birth explicitly as skipped; never open a retroactive one.
  state.lastSeen[key]=candleTime;if(state.open.length>=96){capacityAbstentions++;return;}
  const observed=iso(detectedAt),eventKey=[pattern,asset.symbol,tf,side,candleTime].join(':');
  const event={version:state.version,pattern,id:[eventKey,detectedAt].join(':'),eventKey,symbol:asset.symbol,interval:tf,side,source:src,candleTime,observedAt:observed,lagMs:allowFlow?null:detectedAt-candleTime-width,capture:'LATEST_AVAILABLE',entryReference:'NEXT_FULL_CANDLE_OPEN_AFTER_OBSERVATION',entryTime:Math.ceil(detectedAt/width)*width,entry:null,status:'OPEN',trackingStatus:'WAITING',mfe:0,mae:0,count:0,lastCandle:null,targetBeforeStop:{},details,noRealOrders:true};
  state.open.push(event);records.push(eventRow(event,now));
 }
 for(const [tf,q] of Object.entries(context.entryQuality??{})){
  if(q.health!=='OK')continue;
  birth('EP_EXP_ENTRY_QUALITY_RAW_V1',tf,q.candidateSide,q.candleTime,assetNow,{phase:q.sides?.[q.candidateSide]?.phase,gate:q.combinedRegimeGate});
  birth('EP_EXP_ENTRY_QUALITY_REGIME_V1',tf,q.screenedCandidate,q.candleTime,assetNow,{phase:q.sides?.[q.screenedCandidate]?.phase,gate:q.combinedRegimeGate});
  if(q.baselineDecision!=='UNAVAILABLE'&&context.regime.combinedGate==='TREND_'+q.baselineSide)birth('EP_EXP_REGIME_M2_V1',tf,q.baselineSide,q.candleTime,assetNow,{gate:context.regime.combinedGate});
 }
 const r=context.relativeStrength,relT=r?.frames?.['1h']?.asset?.candleTime;
 if(r?.frames?.['1h']?.health==='OK'&&r?.frames?.['4h']?.health==='OK')birth('EP_EXP_RELATIVE_STRENGTH_V1','1h',r.candidateSide,relT,assetNow,{state:r.state,relative:r.frames['1h'].returns});
 if(combined?.data?.candidateSide&&combined.data.flowValid)birth('EP_EXP_FLOW_REGIME_V1','1m',combined.data.candidateSide,Date.parse(combined.candle_time),now,{flowEventKey:combined.data.eventKey,gate:combined.data.gate,flowVenue:combined.data.flowVenue,priceEvaluation:'SPOT_PROXY_NOT_FUTURES_PNL'},true);
 return {records,state,capacityAbstentions};
}
