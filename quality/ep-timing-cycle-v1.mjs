// Experimental observer; closed contiguous candles only, no persistence or orders.
import { classifyTiming } from './ep-timing-v1.mjs';
export function observeCycle(c,side='BUY',previous=null){
 const timing=classifyTiming(c,side);
 if(timing.state==='INSUFFICIENT_DATA')return timing;
 const d=side==='BUY'?1:-1, x=c.at(-1),p=c.at(-2),base=c.slice(-21,-1);
 const level=previous?.breakoutLevel??(d===1?Math.max(...base.map(b=>b.h)):Math.min(...base.map(b=>b.l)));
 const crossed=d*(x.c-level)>0&&d*(p.c-level)<=0;
 const flow=timing.obv3>0, weakening=timing.obv3<=0&&timing.volumeRatio<1;
 const broken=previous?.breakoutLevel!=null;
 const failed=broken&&d*(x.c-level)<0;
 const pivot=d===1?Math.min(...c.slice(-6,-1).map(b=>b.l)):Math.max(...c.slice(-6,-1).map(b=>b.h));
 const reversal=d*(x.c-pivot)<0&&timing.obv3<0&&timing.obv10<0;
 const state=reversal?'REVERSAL_CANDIDATE':failed?'FAILED_BREAKOUT':crossed?(flow&&timing.volumeRatio>=1.2?'BREAKOUT_CONFIRMED':'BREAKOUT_UNCONFIRMED'):weakening?'WEAKENING':broken&&flow&&d*(x.c-level)>0?'CONTINUATION':timing.state;
 return {...timing,cycleVersion:'EP_TIMING_CYCLE_V1',cycleState:state,breakoutLevel:failed||reversal?null:crossed||broken?level:null,referenceLevel:level,pivot};
}
// Caller must maintain previous state per symbol, timeframe and side; reset on gaps.
// Thresholds provisional. Reversal is a candidate, not a guaranteed outcome.
