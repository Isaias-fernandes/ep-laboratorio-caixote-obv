// Experimental only. Candles must start after the actual signal observation.
export function evaluateOutcomes({entry,direction,candles,start,step,horizon,stop=1,targets=[3,5,10,20,50]}) {
 if (!(entry>0 && step>0 && horizon>0 && stop>0 && Number.isFinite(start)) || !['BUY','SELL'].includes(direction)) throw Error('Invalid experiment parameters');
 const sign=direction==='BUY'?1:-1;
 const results=targets.map(target=>({target,status:'PENDING',minutes:null,mae:0,mfe:0}));
 let expected=start;
 for(const c of candles){
  if(c.t<start)continue;
  if(c.t>=start+horizon)break;
  if(c.t!==expected || !Number.isFinite(c.high)||!Number.isFinite(c.low)||c.low<=0||c.high<c.low)break;
  const favorable=100*sign*((sign===1?c.high:c.low)/entry-1);
  const adverse=100*sign*((sign===1?c.low:c.high)/entry-1);
  for(const r of results){
   if(r.status!=='PENDING')continue;
   r.mae=Math.min(r.mae,adverse);r.mfe=Math.max(r.mfe,favorable);
   const hit=favorable>=r.target-1e-9, stopped=adverse<=-stop+1e-9;
   if(hit||stopped){r.status=hit&&stopped?'AMBIGUOUS':hit?'TARGET':'STOP';r.minutes=(c.t+step-start)/60000;}
  }
  expected+=step;
 }
 for(const r of results)if(r.status==='PENDING')r.status=expected>=start+horizon?'TIMEOUT':'INCOMPLETE';
 return results;
}
