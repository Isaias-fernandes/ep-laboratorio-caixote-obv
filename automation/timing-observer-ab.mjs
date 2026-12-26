// Independent observation only: no changes to A/B selection or official engines.
import { observeCycle } from '../quality/ep-timing-cycle-v1.mjs';
export const VERSION='EP_TIMING_INTEGRATION_V1';
export const INTERVALS={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000};
const WARMUP=96;
const sides=['BUY','SELL'];
const iso=ms=>new Date(ms).toISOString();
const contiguous=(bars,ms)=>bars.every((c,i)=>Number.isSafeInteger(c.t)&&c.t%ms===0&&(!i||c.t===bars[i-1].t+ms)&&
  ['o','h','l','c','v'].every(k=>Number.isFinite(c[k]))&&c.l>0&&c.v>=0&&c.l<=Math.min(c.o,c.c)&&c.h>=Math.max(c.o,c.c));
const same=(a,b)=>a?.state===b.state&&a?.cycleState===b.cycleState&&a?.breakoutLevel===b.breakoutLevel;

// A restarted collector establishes only the latest baseline; subsequent runs
// walk skipped closed candles in order, not pretending historical catch-up was live.
export function collectTiming({symbol,raw,sources={},observedAt,previous}){
  const now=Date.parse(observedAt);
  if(!Number.isFinite(now))throw Error('Invalid timing observation timestamp');
  const byTimeframe={},observations=[];
  for(const [tf,ms] of Object.entries(INTERVALS)){
    const rows=(raw[tf]??[]).filter(c=>c.t+ms<=now);
    if(rows.length<WARMUP||!contiguous(rows,ms)){
      byTimeframe[tf]={BUY:{state:'INSUFFICIENT_DATA',cycleState:'INSUFFICIENT_DATA'},SELL:{state:'INSUFFICIENT_DATA',cycleState:'INSUFFICIENT_DATA'}};
      continue;
    }
    const latest=rows.at(-1).t;
    byTimeframe[tf]={};
    for(const side of sides){
      const saved=previous?.version===VERSION?previous.byTimeframe?.[tf]?.[side]:null;
      const sameSource=saved?.source===sources[tf];
      const oldTime=saved?.candleTime;
      if(sameSource&&oldTime===latest){
        byTimeframe[tf][side]=saved;
        continue;
      }
      const index=rows.findIndex(c=>c.t===oldTime);
      const recoverable=sameSource&&index>=WARMUP-2&&index<rows.length-1;
      let prior=recoverable?saved:null;
      const reset=Boolean(saved&&!recoverable);
      const start=recoverable?index+1:rows.length-1;
      for(let i=start;i<rows.length;i++){
        const c=rows[i];
        const measured=observeCycle(rows.slice(i-WARMUP+1,i+1),side,prior);
        const result={...measured,cycleState:measured.cycleState??measured.state,candleTime:c.t,
          candleCloseTime:iso(c.t+ms),observedAt,source:sources[tf]??null,
          capture:i===rows.length-1?'LATEST_AVAILABLE':'CATCHUP_RECONSTRUCTION',
          lagMs:now-(c.t+ms),resetAfterGapOrSourceChange:reset&&i===start};
        if(!prior||!same(prior,result)||result.resetAfterGapOrSourceChange){
          observations.push({id:['ep-timing-v1',symbol,tf,side,c.t].join(':'),symbol,interval:tf,direction:side,
            status:'OBSERVATION',score:0,pattern:'EP_TIMING_OBSERVATION_V1',
            candle_time:iso(c.t),created_at:observedAt,updated_at:observedAt,
            data:{...result,version:VERSION,symbol,interval:tf,side,ruleThresholds:'PROVISIONAL',previousState:prior?.cycleState??null}});
        }
        // Never carry a breakout across a candle where measurement itself was invalid.
        prior=result.state==='INSUFFICIENT_DATA'?{...result,breakoutLevel:null}:result;
      }
      byTimeframe[tf][side]=prior;
    }
  }
  return {snapshot:{version:VERSION,byTimeframe},observations};
}
export function timingForSide(snapshot,side){
  if(!snapshot||!sides.includes(side))return null;
  return {version:VERSION,byTimeframe:Object.fromEntries(Object.entries(snapshot.byTimeframe).map(([tf,values])=>[tf,values[side]]))};
}
