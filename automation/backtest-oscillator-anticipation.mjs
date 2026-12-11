import {anticipate,PERIODS} from './oscillator-anticipation.mjs';
import {evaluateOutcomes} from './shadow-outcomes.mjs';
// Input: contiguous closed candles with t (opening ms), high, low, close.
export function oscillatorSeries(candles){
 let gain=0,loss=0,k=50,d=50;
 return candles.map((c,i)=>{
 const delta=i?c.close-candles[i-1].close:0;
 if(i<=14){gain+=Math.max(delta,0)/14;loss+=Math.max(-delta,0)/14;}else{gain=(gain*13+Math.max(delta,0))/14;loss=(loss*13+Math.max(-delta,0))/14;}
 const rsi=loss===0?(gain===0?50:100):100-100/(1+gain/loss);
 const w=candles.slice(Math.max(0,i-8),i+1),hi=Math.max(...w.map(x=>x.high)),lo=Math.min(...w.map(x=>x.low));
 const rsv=hi===lo?50:100*(c.close-lo)/(hi-lo);if(i>=8){k=(2*k+rsv)/3;d=(2*d+k)/3;}
 const tp=candles.slice(Math.max(0,i-19),i+1).map(x=>(x.high+x.low+x.close)/3),mean=tp.reduce((a,b)=>a+b,0)/tp.length,dev=tp.reduce((a,b)=>a+Math.abs(b-mean),0)/tp.length;
 return i<50?null:{rsi,cci:dev===0?0:(tp.at(-1)-mean)/(.015*dev),k,d,j:3*k-2*d};
 });
}
export function backtestOscillators(candles,{minutes,horizonMinutes=1440,now=Date.now()}){
 if(!PERIODS.includes(minutes))throw Error('Unsupported period');
 const step=minutes*60000,rows=[],closed=candles.filter(c=>c.t+step<=now);
 let segment=[];
 for(const c of closed){
 if(![c.t,c.high,c.low,c.close].every(Number.isFinite)||c.low<=0||c.high<c.close||c.low>c.close){segment=[];continue;}
 if(segment.length&&c.t!==segment.at(-1).t+step)segment=[];
 segment.push(c);
 if(segment.length<52)continue;
 const series=oscillatorSeries(segment),current=series.at(-1),previous=series.at(-2);
 for(const signal of anticipate(current,previous)){
 const start=c.t+step;
 const matrix=[1,2,3,5].flatMap(stop=>evaluateOutcomes({entry:c.close,direction:signal.direction,candles:closed,start,step,horizon:horizonMinutes*60000,stop}).map(result=>({...result,stop})));
 rows.push({...signal,minutes,signalAt:start,entry:c.close,matrix});
 }
 }
 return rows;
}
