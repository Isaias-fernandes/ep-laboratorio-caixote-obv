// Pure experimental classifier. Supply only closed, ordered, contiguous candles as of signal time.
export function classifyTiming(c, side='BUY') {
 if (!['BUY','SELL'].includes(side)||!Array.isArray(c)||c.length<30||c.some(x=>!['o','h','l','c','v'].every(k=>Number.isFinite(x[k]))||x.l<=0||x.h<x.l||x.v<0)) return {state:'INSUFFICIENT_DATA'};
 const d=side==='BUY'?1:-1, last=c.at(-1), prev=c.at(-2), base=c.slice(-21,-1);
 const avg=a=>a.reduce((s,x)=>s+x,0)/a.length;
 const atr=avg(c.slice(-15,-1).map((x,i)=>Math.max(x.h-x.l,Math.abs(x.h-c[c.length-16+i].c),Math.abs(x.l-c[c.length-16+i].c))));
 const vol=avg(base.map(x=>x.v)); if(!(atr>0&&vol>0))return {state:'INSUFFICIENT_DATA'};
 let k=50,j=50,dd=50,oldK=50,oldD=50;
 for(let i=8;i<c.length;i++){const w=c.slice(i-8,i+1),hi=Math.max(...w.map(x=>x.h)),lo=Math.min(...w.map(x=>x.l));oldK=k;oldD=dd;k=(2*k+(hi>lo?100*(c[i].c-lo)/(hi-lo):50))/3;dd=(2*dd+k)/3;j=3*k-2*dd;}
 const low=Math.min(...base.map(x=>x.l)),high=Math.max(...base.map(x=>x.h));
 const extension=d===1?(last.c-low)/atr:(high-last.c)/atr;
 const room=d===1?(high-last.c)/atr:(last.c-low)/atr;
 const obv=n=>c.slice(-n).reduce((s,x,i)=>s+Math.sign(x.c-c[c.length-n+i-1].c)*x.v,0)*d;
 const flow=obv(3)>0&&obv(10)>0, volumeRatio=last.v/vol, acceleration=last.v>prev.v;
 const cross=d===1?oldK<=oldD&&k>dd:oldK>=oldD&&k<dd;
 const extreme=d===1?j>=85:j<=15;
 const late=extension>=2.5&&(extreme||room<=0.5);
 const early=!late&&extension<=1.5&&flow&&acceleration&&volumeRatio>=1.2&&cross;
 const confirmed=!late&&flow&&volumeRatio>=1.2&&d*(last.c-prev.c)>0;
 return {version:'EP_TIMING_V1',side,state:late?'LATE':early?'EARLY':confirmed?'CONFIRMED':'OBSERVE',extensionATR:extension,roomATR:room,volumeRatio,obv3:obv(3),obv10:obv(10),k,d:dd,j,cross,acceleration};
}
// Provisional thresholds, not calibrated. No storage, orders, or official engine mutation.
