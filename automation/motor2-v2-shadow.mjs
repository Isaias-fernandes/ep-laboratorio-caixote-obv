// Shadow only; baseline mirrors Motor 2 V2 (analytics main, 12 Dec 2026).
// Input is already validated and closed; do not discard its latest closed bar.
export function pattern36(c,dir){
  const result=(d,detail)=>({name:'Motor 2 V2 · '+detail,dir:d,ok:d!=='NEUTRAL'&&d===dir,strength:d==='NEUTRAL'?0:3,detail});
  const bars=(c||[]).slice(-36);
  if(bars.length<36||bars.some((x,i)=>![x.o,x.h,x.l,x.c,x.v,x.t].every(Number.isFinite)||
    x.l<=0||x.v<0||x.h<Math.max(x.o,x.c)||x.l>Math.min(x.o,x.c)||
    (i>0&&x.t-bars[i-1].t!==bars[1].t-bars[0].t)||bars[1].t<=bars[0].t))
    return result('NEUTRAL','histórico insuficiente ou inválido');
  const b=bars[35], a=bars[34], prev=bars.slice(0,35), base=prev.slice(-20);
  const high=xs=>Math.max(...xs.map(x=>x.h)), low=xs=>Math.min(...xs.map(x=>x.l));
  const atr=prev.slice(-14).reduce((s,x,i)=>s+Math.max(x.h-x.l,Math.abs(x.h-bars[20+i].c),Math.abs(x.l-bars[20+i].c)),0)/14;
  const volume=base.reduce((s,x)=>s+x.v,0)/20;
  if(!atr||!volume||!b.v)return result('NEUTRAL','sem liquidez ou variação');
  const rising=b.c>b.o&&b.c>a.c, flow=b.v>=1.2*volume;
  const buys=[], sells=[];
  if(a.c>bars[29].c&&a.c-a.o>=atr&&b.c<b.o&&b.o<a.c&&b.c>a.o&&b.o-b.c<=(a.c-a.o)*0.5)
    sells.push('Harami de baixa');
  const flag=prev.slice(-5), top=bars[29].c;
  if(rising&&flow&&top>=1.06*bars[21].c&&low(flag)>=top*.95&&a.c<top&&high(flag)<=bars[29].h&&b.c>high(flag))
    buys.push('Bull Flag');
  const peaks=[], bottoms=[];
  for(let i=1;i<34;i++){
    if(prev[i].h>prev[i-1].h&&prev[i].h>prev[i+1].h)peaks.push(i);
    if(prev[i].l<prev[i-1].l&&prev[i].l<prev[i+1].l)bottoms.push(i);
  }
  if(peaks.length>=3){
    const [i,j,k]=peaks.slice(-3);
    const support=low(prev.slice(i+1,k));
    if(j-i>=3&&k-j>=3&&prev[i].h>prev[j].h&&prev[j].h>prev[k].h&&a.c>=support&&b.c<support&&b.c<b.o)
      sells.push('Three Falling Peaks');
  }
  const resistance=high(base);
  if(rising&&flow&&b.c>resistance)buys.push('Rompimento de compra');
  const obv=n=>bars.slice(-n).reduce((s,x,i)=>s+Math.sign(x.c-bars[35-n+i].c)*x.v,0);
  if(bottoms.length>=3){
    const [i,j,k]=bottoms.slice(-3);
    if(j-i>=3&&k-j>=3&&prev[i].l<prev[j].l&&prev[j].l<prev[k].l&&
       rising&&flow&&b.c>=resistance-.5*atr&&b.c<=resistance&&obv(3)>0&&obv(10)>0)
      buys.push('TRV antecipado');
  }
  if(buys.length&&sells.length)return {...result('NEUTRAL','conflito'),matches:{BUY:buys,SELL:sells}};
  return {...(buys.length?result('BUY',buys.join(' + ')):sells.length?result('SELL',sells.join(' + ')):result('NEUTRAL','sem padrão')),matches:{BUY:buys,SELL:sells}};
}
export const VERSION='EP_M2_V2_SHADOW_1';
export const PERIODS={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000};
export const CONFIG={kdj:[9,3,3],jBuy:20,jSell:100,rsi:14,rsiBuy:30,rsiSell:70,cci:20,cciBuy:-100,cciSell:100,stoch:[9,3,3],ema:[7,25,99],setupBars:5,followBars:96,targets:[3,5,10,20],stop:3};
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const iso=t=>new Date(t).toISOString();
const valid=(r,ms)=>r.length>=120&&r.every((x,i)=>Number.isSafeInteger(x.t)&&x.t%ms===0&&(!i||x.t===r[i-1].t+ms)&&['h','l','o','c','v'].every(k=>Number.isFinite(x[k]))&&x.l>0&&x.v>=0&&x.l<=Math.min(x.o,x.c)&&x.h>=Math.max(x.o,x.c));
function ema(values,p){let e=mean(values.slice(0,p)),a=2/(p+1);for(const v of values.slice(p))e+=a*(v-e);return e;}
function indicators(bars){
  const close=bars.map(x=>x.c),tp=bars.slice(-20).map(x=>(x.h+x.l+x.c)/3),m=mean(tp),dev=mean(tp.map(v=>Math.abs(v-m)));
  let gain=0,loss=0;
  for(let i=1;i<=14;i++){const d=close[i]-close[i-1];gain+=Math.max(d,0)/14;loss+=Math.max(-d,0)/14;}
  for(let i=15;i<close.length;i++){const d=close[i]-close[i-1];gain=(gain*13+Math.max(d,0))/14;loss=(loss*13+Math.max(-d,0))/14;}
  let k=50,d=50;const rsv=[],stochK=[];
  for(let i=8;i<bars.length;i++){const w=bars.slice(i-8,i+1),h=Math.max(...w.map(x=>x.h)),l=Math.min(...w.map(x=>x.l)),v=h===l?50:100*(bars[i].c-l)/(h-l);k=(2*k+v)/3;d=(2*d+k)/3;rsv.push(v);if(rsv.length>=3)stochK.push(mean(rsv.slice(-3)));}
  return {j:3*k-2*d,k,d,rsi:loss?100-100/(1+gain/loss):gain?100:50,cci:dev?(tp.at(-1)-m)/(.015*dev):0,
    stochK:stochK.at(-1),stochD:mean(stochK.slice(-3)),ema7:ema(close,7),ema25:ema(close,25),ema99:ema(close,99),price:close.at(-1)};
}
export function extreme(x,side){return side==='BUY'?x.j<20&&x.rsi<30&&x.cci< -100&&x.stochK<20:x.j>100&&x.rsi>70&&x.cci>100&&x.stochK>80;}
export function aligned(x,side){return side==='BUY'?x.stochK>x.stochD&&x.price>x.ema7&&x.ema7>x.ema25&&x.ema25>x.ema99:x.stochK<x.stochD&&x.price<x.ema7&&x.ema7<x.ema25&&x.ema25<x.ema99;}
export function decision(bars){
  const base=pattern36(bars),now=indicators(bars),previous=[];
  for(let i=1;i<=CONFIG.setupBars;i++)previous.push({barsAgo:i,values:indicators(bars.slice(0,-i))});
  const side=base.dir,matches=base.matches??{BUY:[],SELL:[]};
  const setup=side==='NEUTRAL'?null:previous.find(x=>extreme(x.values,side))??null;
  const variants=[];
  if(side!=='NEUTRAL'){
    variants.push({variant:'BASELINE',side,patterns:matches[side]});
    if(extreme(now,side)&&aligned(now,side))variants.push({variant:'ALIGNED',side,patterns:matches[side]});
    if(setup&&aligned(now,side))variants.push({variant:'SEQUENTIAL',side,patterns:matches[side],setup});
  }
  return {base,now,variants};
}
// An entry is simulated only at the first full candle open at or after actual
// observation time. No credit for price moves before this point.
export function follow(event,bars,ms,observedAt,source){
  const e=structuredClone(event);if(e.status!=='OPEN')return e;
  const next=e.lastCandle==null?e.entryTime:e.lastCandle+ms;
  if(e.source!==source||bars[0].t>next){e.status='GAP';e.trackingStatus='UNVERIFIED';return e;}
  for(const b of bars){if(b.t<next||b.t+ms>observedAt)continue;
    if(e.entry==null){if(b.t!==e.entryTime){e.status='GAP';e.trackingStatus='UNVERIFIED';break;}e.entry=b.o;e.trackingStatus='TRACKING';}
    const favorable=100*(e.side==='BUY'?b.h/e.entry-1:1-b.l/e.entry),adverse=100*(e.side==='BUY'?b.l/e.entry-1:1-b.h/e.entry);
    if(favorable>e.mfe){e.mfe=favorable;e.minutesToMfe=(b.t+ms-e.entryTime)/60000;}
    if(adverse<e.mae){e.mae=adverse;e.minutesToMae=(b.t+ms-e.entryTime)/60000;}
    const hitStop=adverse<=-CONFIG.stop,opening=(e.side==='BUY'?1:-1)*(b.o/e.entry-1)*100;
    e.targetTimes??={};e.fixedWindows??={};
    if(e.firstPositiveCloseMinutes==null&&(e.side==='BUY'?b.c>e.entry:b.c<e.entry))e.firstPositiveCloseMinutes=(b.t+ms-e.entryTime)/60000;
    for(const target of CONFIG.targets){
      if(favorable>=target&&e.targetTimes[target]==null)e.targetTimes[target]=(b.t+ms-e.entryTime)/60000;
      if(e.targetBeforeStop[target])continue;
      if(opening<=-CONFIG.stop)e.targetBeforeStop[target]='STOP_FIRST';
      else if(opening>=target)e.targetBeforeStop[target]='TARGET_FIRST';
      else if(favorable>=target&&hitStop)e.targetBeforeStop[target]='AMBIGUOUS';
      else if(hitStop)e.targetBeforeStop[target]='STOP_FIRST';
      else if(favorable>=target)e.targetBeforeStop[target]='TARGET_FIRST';
    }
    for(const minutes of [60,240,1440,10080])if(b.t+ms-e.entryTime===minutes*60000)
      e.fixedWindows[minutes]={mfe:e.mfe,mae:e.mae,minutesToMfe:e.minutesToMfe??null,minutesToMae:e.minutesToMae??null,closeReturnPct:100*(e.side==='BUY'?b.c/e.entry-1:1-b.c/e.entry),targetBeforeStop:{...e.targetBeforeStop}};
    e.lastCandle=b.t;e.count++;
    if(e.count>=CONFIG.followBars){e.status='COMPLETED';e.trackingStatus='COMPLETED';for(const target of CONFIG.targets)e.targetBeforeStop[target]??='TIMEOUT';break;}
  }
  return e;
}
function row(e,now){return {id:e.id,symbol:e.symbol,interval:e.interval,direction:e.side,status:e.status,score:0,pattern:'EP_MOTOR2_V2_'+e.variant,candle_time:iso(e.candleTime),created_at:e.observedAt,updated_at:iso(now),data:e};}
export function collectShadow({symbol,raw,sources,observedAt,previous,skip=[]}){
  const now=Date.parse(observedAt),byTimeframe={},records=[];
  if(!Number.isFinite(now))throw Error('invalid observedAt');
  for(const [tf,ms] of Object.entries(PERIODS)){
    const prev=previous?.version===VERSION?previous.byTimeframe?.[tf]:null;if(skip.includes(tf)&&prev){byTimeframe[tf]=prev;continue;}
    const source=sources[tf],bars=(raw[tf]??[]).filter(x=>x.t+ms<=now).slice(-240);
    if(!source||!valid(bars,ms)){byTimeframe[tf]={...prev,health:'MISSING_OR_INVALID',checkedAt:observedAt};continue;}
    const latest=bars.at(-1).t,open=[];
    for(const event of prev?.open??[]){
      const e=follow(event,bars,ms,now,source);
      if(JSON.stringify(e)!==JSON.stringify(event))records.push(row(e,now));
      if(e.status==='OPEN')open.push(e);
    }
    const fresh=latest===Math.floor(now/ms)*ms-ms,previousTime=prev?.candleTime??null;
    let state={source,candleTime:previousTime,health:fresh?'OK':'STALE',checkedAt:observedAt,open,
      skippedBars:previousTime==null?null:Math.max(0,Math.floor((latest-previousTime)/ms)-1)};
    if(fresh&&(previousTime==null||latest>previousTime)){
      const reading=decision(bars),lagMs=now-latest-ms;
      const common={version:VERSION,source,symbol,interval:tf,candleTime:latest,observedAt,lagMs,capture:'LATEST_AVAILABLE',entryReference:'NEXT_FULL_CANDLE_OPEN_AFTER_OBSERVATION',config:CONFIG};
      for(const v of reading.variants){
        const e={...common,...v,eventKey:['m2v2-shadow',symbol,tf,v.variant,v.side,latest].join(':'),id:['m2v2-shadow',symbol,tf,v.variant,v.side,latest,now].join(':'),signals:reading.base.matches,features:reading.now,entryTime:Math.ceil(now/ms)*ms,entry:null,status:'OPEN',trackingStatus:'WAITING',mfe:0,mae:0,count:0,lastCandle:null,targetBeforeStop:{}};
        open.push(e);records.push(row(e,now));
      }
      state={...state,candleTime:latest,reading:{direction:reading.base.dir,patterns:reading.base.matches,features:reading.now,variants:reading.variants.map(v=>v.variant)},lagMs};
    }
    byTimeframe[tf]=state;
  }
  records.push({id:'m2v2-shadow:health:'+symbol,symbol,interval:'1m',direction:'NEUTRAL',status:'STATE',score:0,pattern:'EP_MOTOR2_V2_HEALTH',candle_time:iso(now),created_at:observedAt,updated_at:observedAt,data:{version:VERSION,observedAt,byTimeframe:Object.fromEntries(Object.entries(byTimeframe).map(([tf,s])=>[tf,{health:s.health,checkedAt:s.checkedAt,candleTime:s.candleTime??null,skippedBars:s.skippedBars??null,source:s.source??null,open:s.open?.length??0,reading:s.reading??null,lagMs:s.lagMs??null}]))}});
  return {snapshot:{version:VERSION,byTimeframe},records};
}
