// Experimental observations only. No official engine decisions, orders, network, or storage.
// Every decision uses only contiguous CLOSED OHLCV available by observedAt. Thresholds are
// provisional hypotheses for prospective comparison, not calibrated odds or trade advice.
export const VERSION='EP_INSTITUTIONAL_CONTEXT_V1';
export const PERIODS=Object.freeze({'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000});
export const CONFIG=Object.freeze({
  regime:{minBars:60,fast:20,slow:50,slopeBars:6,trendAtr:0.35,stressAtrMultiple:1.8,stressShockAtr:3,stressMinAtrPct:1.5},
  entry:{minBars:36,lookback:20,recentBreakBars:3,nearAtr:0.65,lateExtensionAtr:1.8,lateShockAtr:2.5,volumeRatio:1.2,compressionRatio:0.9,maxLagMs:{'1m':60000,'5m':180000,'15m':300000,'30m':300000,'1h':600000,'4h':900000}},
  strength:{minH1:49,minH4:7,threshold6hPct:.4,threshold24hPct:1}
});
const iso=t=>new Date(t).toISOString();
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const sum=a=>a.reduce((s,x)=>s+x,0);
const median=a=>{const b=[...a].sort((x,y)=>x-y),i=b.length>>1;return b.length%2?b[i]:(b[i-1]+b[i])/2;};
const round=n=>Number.isFinite(n)?Math.round(n*1e6)/1e6:null;
const time=n=>typeof n==='number'?n:Date.parse(n);
const finiteBar=b=>b&&Number.isSafeInteger(b.t)&&['o','h','l','c','v'].every(k=>Number.isFinite(b[k]))&&b.l>0&&b.o>0&&b.c>0&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&b.v>=0;
const rawSource=s=>typeof s==='string'&&s.trim()?s:null;
const venue=s=>['BINANCE','BINANCE_DATA','BINANCE_SPOT'].includes(s)?'BINANCE_SPOT':s==='OKX'||s==='OKX_SPOT'?'OKX_SPOT':null;
const ema=(v,p)=>{let e=mean(v.slice(0,p)),a=2/(p+1);for(const c of v.slice(p))e+=a*(c-e);return e;};
const tr=(b,i)=>Math.max(b[i].h-b[i].l,Math.abs(b[i].h-b[i-1].c),Math.abs(b[i].l-b[i-1].c));
const atr=(b,p=14)=>mean(Array.from({length:p},(_,i)=>tr(b,b.length-p+i)));
const signedObv=(bars,n,side)=>sum(bars.slice(-n).map((v,i)=>Math.sign(v.c-bars[bars.length-n-1+i].c)*v.v))*side;
const bad=(health,source,now,more={})=>({health,source:source??null,observedAt:Number.isFinite(now)?iso(now):null,candleTime:null,candleCloseTime:null,lagMs:null,...more});
function validated(rows,interval,source,observedAt,minBars,maxBars=240){
  const now=time(observedAt),ms=PERIODS[interval],s=rawSource(source);
  if(!Number.isFinite(now)||!ms)return {...bad('INVALID_TIME',s,now),bars:[]};
  if(!s)return {...bad('MISSING_SOURCE',s,now),bars:[]};
  if(!Array.isArray(rows)||!rows.length)return {...bad('MISSING_CANDLES',s,now),bars:[]};
  // Validate ordering/timestamp of every supplied row; ignore the unclosed latest candle,
  // never silently drop malformed closed candles or reorder timestamps.
  if(rows.some((b,i)=>!b||!Number.isSafeInteger(b.t)||b.t%ms!==0||(i>0&&b.t<=rows[i-1].t)))return {...bad('INVALID_TIMESTAMPS',s,now),bars:[]};
  const bars=rows.filter(b=>b.t+ms<=now).slice(-maxBars);
  const t=bars.at(-1)?.t;
  const meta=t==null?bad('INSUFFICIENT_CLOSED',s,now):bad('INSUFFICIENT_CLOSED',s,now,{candleTime:t,candleCloseTime:iso(t+ms),lagMs:now-t-ms});
  if(bars.length<minBars)return {...meta,bars:[]};
  if(bars.some((b,i)=>!finiteBar(b)||(i>0&&b.t!==bars[i-1].t+ms)))return {...meta,health:'GAP_OR_INVALID_OHLCV',bars:[]};
  if(t!==Math.floor(now/ms)*ms-ms)return {...meta,health:'STALE',bars:[]};
  return {...meta,health:'OK',bars};
}
function publicMeta(v){const {bars,...meta}=v;return meta;}
function regimeFrame(v){
  if(v.health!=='OK')return {...publicMeta(v),state:'UNKNOWN'};
  const b=v.bars,c=b.map(x=>x.c),last=b.at(-1),a=atr(b),aPrev=atr(b.slice(0,-1));
  if(!(sum(b.slice(-20).map(x=>x.v))>0))return {...publicMeta(v),state:'UNKNOWN',health:'NO_LIQUIDITY'};
  const historical=[];
  for(let i=b.length-31;i<b.length-1;i++)if(i>=15)historical.push(atr(b.slice(0,i+1))/b[i].c*100);
  const aPct=100*a/last.c,base=median(historical),multiple=base>0?aPct/base:null;
  const shock=aPrev>0?Math.abs(last.c-b.at(-2).c)/aPrev:null;
  if(!(a>0)||!Number.isFinite(base)||!(base>0))return {...publicMeta(v),state:'UNKNOWN',health:'INSUFFICIENT_VARIATION'};
  const f=ema(c,CONFIG.regime.fast),s=ema(c,CONFIG.regime.slow),fPrior=ema(c.slice(0,-CONFIG.regime.slopeBars),CONFIG.regime.fast);
  const trend=(f-s)/a,slope=(f-fPrior)/a;
  const stressed=(multiple>=CONFIG.regime.stressAtrMultiple&&aPct>=CONFIG.regime.stressMinAtrPct)||shock>=CONFIG.regime.stressShockAtr;
  const state=stressed?'STRESS':trend>=CONFIG.regime.trendAtr&&slope>0&&last.c>f?'UP':trend<=-CONFIG.regime.trendAtr&&slope<0&&last.c<f?'DOWN':'RANGE';
  return {...publicMeta(v),state,features:{ema20:round(f),ema50:round(s),trendAtr:round(trend),slopeAtr:round(slope),atrPct:round(aPct),atrMedianPct:round(base),atrMultiple:round(multiple),shockAtr:round(shock)}};
}
export function classifyRegime({raw={},sources={},observedAt}={}){
  const frames=Object.fromEntries(['1h','4h'].map(tf=>[tf,regimeFrame(validated(raw[tf],tf,sources[tf],observedAt,CONFIG.regime.minBars))]));
  const a=frames['1h'].state,b=frames['4h'].state;
  let state=a==='UNKNOWN'||b==='UNKNOWN'?'UNKNOWN':a==='STRESS'||b==='STRESS'?'STRESS':a===b?a:'TRANSITION';
  // Risk remains explicitly blocked on missing context, discordant trends or stress.
  const riskGate=state==='UP'?'TREND_BUY':state==='DOWN'?'TREND_SELL':state==='RANGE'?'RANGE_STUDY_ONLY':'ABSTAIN';
  return {version:VERSION,observedAt:Number.isFinite(time(observedAt))?iso(time(observedAt)):null,state,riskGate,frames,thresholds:'PROVISIONAL'};
}
function phase(b,side){
  const q=CONFIG.entry,x=b.at(-1),p=b.at(-2),i=b.length-1;
  const a=atr(b.slice(0,-1)),vol=mean(b.slice(-21,-1).map(v=>v.v));
  if(!(a>0&&vol>0))return {phase:'UNKNOWN',eligible:false,reason:'INSUFFICIENT_VARIATION'};
  const levelAt=j=>side===1?Math.max(...b.slice(j-q.lookback,j).map(v=>v.h)):Math.min(...b.slice(j-q.lookback,j).map(v=>v.l));
  const level=levelAt(i),distance=side*(x.c-level)/a;
  const w=side===1?x.h:x.l,wick=side*(w-level)/a;
  const crossed=side*(p.c-level)<=0&&distance>0;
  const volumeRatio=x.v/vol,obv3=signedObv(b,3,side),obv10=signedObv(b,10,side);
  const candleMove=side*(x.c-p.c)/a,bodyMove=side*(x.c-x.o)/a;
  const ranges=b.slice(-7,-1).map(v=>v.h-v.l),older=b.slice(-21,-7).map(v=>v.h-v.l);
  const compression=mean(older)>0?mean(ranges)/mean(older):null;
  let previousBreak=null;
  for(let j=i-1;j>=i-q.recentBreakBars;j--){
    const lvl=levelAt(j),prior=b[j-1];
    if(side*(b[j].c-lvl)>0&&side*(prior.c-lvl)<=0){
      const intact=b.slice(j,i).every(v=>side*(v.c-lvl)>0);
      if(intact){previousBreak={barsAgo:i-j,level:lvl,distance:side*(x.c-lvl)/a};break;}
    }
  }
  const flow=obv3>0&&obv10>0,volumeOk=volumeRatio>=q.volumeRatio;
  const fake=wick>0.1&&distance<=0 || previousBreak&&previousBreak.distance<=0;
  const extension=previousBreak?previousBreak.distance:distance;
  const late=(extension>q.lateExtensionAtr)||(candleMove>q.lateShockAtr&&distance>0);
  const continuing=!!previousBreak&&previousBreak.distance>0&&flow&&bodyMove>0;
  const pressure=distance<=0&&distance>=-q.nearAtr&&candleMove>0&&flow&&volumeOk&&compression!=null&&compression<=q.compressionRatio;
  const pName=fake?'FAKE_BREAK':late?'LATE':crossed?(flow&&volumeOk&&bodyMove>0?'BREAKOUT_CONFIRMED':'BREAKOUT_UNCONFIRMED'):continuing?'CONTINUATION':pressure?'EARLY_PRESSURE':'OBSERVE';
  return {phase:pName,eligible:['EARLY_PRESSURE','BREAKOUT_CONFIRMED','CONTINUATION'].includes(pName),features:{level:round(level),distanceAtr:round(distance),wickAtr:round(wick),volumeRatio:round(volumeRatio),obv3:round(obv3),obv10:round(obv10),compressionRatio:round(compression),candleMoveAtr:round(candleMove),previousBreak:previousBreak?{barsAgo:previousBreak.barsAgo,level:round(previousBreak.level),distanceAtr:round(previousBreak.distance)}:null,flowKind:'CANDLE_PROXY_NOT_ORDER_FLOW'}};
}
function sideName(x){const s=typeof x==='object'&&x!==null?x.side??x.direction??x.dir:x;return ['BUY','SELL'].includes(s)?s:null;}
export function assessEntryQuality({bars,interval,source,observedAt,baselineSide}={}){
  const baseline=sideName(baselineSide),v=validated(bars,interval,source,observedAt,CONFIG.entry.minBars);
  const base={version:VERSION,interval,...publicMeta(v),baselineSide:baseline,thresholds:'PROVISIONAL'};
  if(v.health!=='OK')return {...base,decision:'ABSTAIN',candidateSide:null,baselineDecision:baseline?'UNAVAILABLE':'NO_BASELINE',reasons:[v.health],sides:null};
  const sides={BUY:phase(v.bars,1),SELL:phase(v.bars,-1)},lagged=v.lagMs>=CONFIG.entry.maxLagMs[interval];
  const eligible=Object.keys(sides).filter(s=>sides[s].eligible);
  const candidateSide=!lagged&&eligible.length===1?eligible[0]:null;
  const why=lagged?'LATE_OBSERVATION':eligible.length>1?'CONFLICT':!eligible.length?'NO_ELIGIBLE_PHASE':null;
  const baselineDecision=!baseline?'NO_BASELINE':lagged?'UNAVAILABLE':candidateSide===baseline?'PASS':'VETO';
  return {...base,decision:candidateSide?'CANDIDATE':'ABSTAIN',candidateSide,baselineDecision,reasons:why?[why]:[],sides};
}
function relativeFrame(a,b,lookbacks){
  const out={asset:publicMeta(a),btc:publicMeta(b),health:'OK',returns:{}};
  if(a.health!=='OK'||b.health!=='OK')return {...out,health:'MISSING_OR_STALE_CONTEXT'};
  if(a.candleTime!==b.candleTime)return {...out,health:'MISALIGNED_TIMESTAMP'};
  if(!(sum(a.bars.slice(-6).map(x=>x.v))>0&&sum(b.bars.slice(-6).map(x=>x.v))>0))return {...out,health:'NO_LIQUIDITY'};
  // Compare only known same-venue spot feeds; a generic cache cannot prove venue.
  if(!venue(a.source)||venue(a.source)!==venue(b.source))return {...out,health:'UNVERIFIED_OR_DIFFERENT_VENUE'};
  for(const [key,n] of Object.entries(lookbacks)){
    const x1=a.bars.at(-1),x0=a.bars.at(-1-n),y1=b.bars.at(-1),y0=b.bars.at(-1-n);
    if(!x0||!y0||x0.t!==y0.t||x1.t!==y1.t)return {...out,health:'MISALIGNED_LOOKBACK'};
    const ar=x1.c/x0.c,br=y1.c/y0.c;
    out.returns[key]={assetPct:round((ar-1)*100),btcPct:round((br-1)*100),relativePct:round((ar/br-1)*100)};
  }
  return out;
}
export function relativeStrength({symbol,raw={},sources={},btcRaw={},btcSources={},observedAt}={}){
  const t=time(observedAt);
  const h1=relativeFrame(validated(raw['1h'],'1h',sources['1h'],observedAt,CONFIG.strength.minH1),validated(btcRaw['1h'],'1h',btcSources['1h'],observedAt,CONFIG.strength.minH1),{'6h':6,'24h':24});
  const h4=relativeFrame(validated(raw['4h'],'4h',sources['4h'],observedAt,CONFIG.strength.minH4),validated(btcRaw['4h'],'4h',btcSources['4h'],observedAt,CONFIG.strength.minH4),{'24h':6});
  const base={version:VERSION,reference:'BTCUSDT',observedAt:Number.isFinite(t)?iso(t):null,frames:{'1h':h1,'4h':h4},thresholds:'PROVISIONAL'};
  if(h1.health!=='OK'||h4.health!=='OK')return {...base,state:'UNKNOWN',candidateSide:null};
  if(symbol==='BTCUSDT')return {...base,state:'REFERENCE',candidateSide:null};
  const a=h1.returns['6h'].relativePct,b=h1.returns['24h'].relativePct,c=h4.returns['24h'].relativePct;
  const strong=a>=CONFIG.strength.threshold6hPct&&b>=CONFIG.strength.threshold24hPct&&c>=CONFIG.strength.threshold24hPct;
  const weak=a<=-CONFIG.strength.threshold6hPct&&b<=-CONFIG.strength.threshold24hPct&&c<=-CONFIG.strength.threshold24hPct;
  return {...base,state:strong?'STRONG':weak?'WEAK':'NEUTRAL',candidateSide:strong?'BUY':weak?'SELL':null};
}
function record({pattern,symbol,interval,observation,now,candleTime,direction,status}){
  const t=candleTime??null,key=[pattern,symbol,interval,t??'NO_CANDLE'].join(':');
  return {id:[key,now].join(':'),symbol,interval,direction:direction??'NEUTRAL',status:status??'OBSERVATION',score:0,pattern,candle_time:iso(t??now),created_at:iso(now),updated_at:iso(now),data:{...observation,eventKey:key,actualObservedAt:iso(now),candleTime:t,capture:status==='ABSTAIN'?'ABSTENTION_OBSERVATION':'LATEST_AVAILABLE_OBSERVATION',noRealOrders:true}};
}
export function collectInstitutionalContext({symbol,raw={},sources={},btcRaw={},btcSources={},observedAt,baselineByTf={},intervals=Object.keys(PERIODS)}={}){
  const now=time(observedAt);if(!Number.isFinite(now)||typeof symbol!=='string'||!/^[A-Z0-9]{2,20}$/.test(symbol))throw Error('Invalid institutional observation identity');
  const assetRegime=classifyRegime({raw,sources,observedAt});
  const marketRegime=classifyRegime({raw:btcRaw,sources:btcSources,observedAt});
  const btcRiskClear=!['UNKNOWN','STRESS','TRANSITION'].includes(marketRegime.state);
  const regime={...assetRegime,btcContext:{state:marketRegime.state,riskGate:marketRegime.riskGate,frames:Object.fromEntries(Object.entries(marketRegime.frames).map(([tf,f])=>[tf,{health:f.health,candleTime:f.candleTime,lagMs:f.lagMs,source:f.source}]))},
    combinedGate:btcRiskClear?assetRegime.riskGate:'ABSTAIN'};
  const strength=relativeStrength({symbol,raw,sources,btcRaw,btcSources,observedAt});
  const entryQuality={};const records=[];
  records.push(record({pattern:'EP_REGIME_V1',symbol,interval:'1h',observation:regime,now,candleTime:regime.frames['1h'].candleTime,status:regime.combinedGate==='ABSTAIN'?'ABSTAIN':'OBSERVATION'}));
  records.push(record({pattern:'EP_RELATIVE_STRENGTH_V1',symbol,interval:'1h',observation:strength,now,candleTime:strength.frames['1h'].asset.candleTime,direction:strength.candidateSide,status:strength.state==='UNKNOWN'?'ABSTAIN':'OBSERVATION'}));
  for(const tf of [...new Set(intervals)]){
    if(!PERIODS[tf])continue;
    const q=assessEntryQuality({bars:raw[tf],interval:tf,source:sources[tf],observedAt,baselineSide:baselineByTf[tf]});
    const candidate=q.candidateSide;
    const trendAligned=!!candidate&&regime.combinedGate==='TREND_'+candidate;
    // Separate raw candidate and regime-screened candidate; never mutate baseline.
    const screenedCandidate=trendAligned?candidate:null;
    const reading={...q,regimeState:regime.state,regimeGate:regime.riskGate,combinedRegimeGate:regime.combinedGate,screenedCandidate};
    entryQuality[tf]=reading;
    records.push(record({pattern:'EP_ENTRY_QUALITY_V1',symbol,interval:tf,observation:reading,now,candleTime:q.candleTime,direction:candidate,status:candidate?'OBSERVATION':'ABSTAIN'}));
  }
  return {version:VERSION,regime,entryQuality,relativeStrength:strength,records};
}
