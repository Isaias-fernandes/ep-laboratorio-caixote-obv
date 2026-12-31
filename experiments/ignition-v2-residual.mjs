// Radar de Ignição V2: retrospective PARTIAL evaluator, no reads/writes/network.
// Input JSON from authorized EP TiDB /analytics/candles, object keyed by symbol,
// values are candle arrays. Keep all market history/results in TiDB; do not commit input/output.
// node experiments/ignition-v2-residual.mjs 15 < authorized-pages.json
// M5 selected windows are excluded (selection must be CONTINUOUS).
// BTC is the beta reference only; no veto of its direction.
// This tests a one-source taker-volume proxy; NOT verified spot vs perpet futures,
// NOT OI or funding. No real orders, leverage, fees beyond fixed 0.2%.
// Historical candle availability before trade is theoretical; not contemporaneous observation receipt.
import {readFileSync} from 'node:fs';
function assess(ds,mins=15){
  if (![5,15].includes(mins)) throw Error('M5 or M15 required');
  const dt=mins*60000,L=1440/mins,H=L,cool=60/mins;
  const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
  const med=a=>{let b=a.slice().sort((x,y)=>x-y);return b.length?(b[(b.length-1)>>1]+b[b.length>>1])/2:null};
  const base=ds.BTCUSDT;if(!base)return {error:'no BTC'};
  const btc=new Map(base.map(c=>[Date.parse(c.candleTime),c]));
  let out=[],details=[];
  for(const [sym,bars] of Object.entries(ds)){
    if(sym==='BTCUSDT')continue;
    let ar=bars.map(c=>({...c,t:Date.parse(c.candleTime),btc:btc.get(Date.parse(c.candleTime))}));
    const ret=(i,b)=>Math.log((b?ar[i].btc.close:ar[i].close)/(b?ar[i-1].btc.close:ar[i-1].close));
    let results={raw:[],residual:[],residual_flow:[]},last={raw:-Infinity,residual:-Infinity,residual_flow:-Infinity};
    let eligible=0,gap=0;
    for(let i=L+4;i<ar.length-H;i++){
      let w=ar.slice(i-L-3,i+1),f=ar.slice(i+1,i+1+H);
      if(!w.every((c,j)=>c.btc&&c.selection==='CONTINUOUS'&&c.btc.selection==='CONTINUOUS'&&(j===0||c.t===w[j-1].t+dt))||f.length!==H||!f.every((c,j)=>c.selection==='CONTINUOUS'&&c.t===ar[i].t+(j+1)*dt)){gap++;continue}
      let x=[],y=[];
      for(let j=i-L-2;j<=i-3;j++){x.push(ret(j,true));y.push(ret(j,false))}
      let xm=mean(x),ym=mean(y),vx=mean(x.map(v=>(v-xm)**2));if(vx<=0)continue;
      let beta=mean(x.map((v,j)=>(v-xm)*(y[j]-ym)))/vx,alpha=ym-beta*xm,sigma=Math.sqrt(mean(y.map((v,j)=>(v-alpha-beta*x[j])**2)));
      if(!(sigma>0))continue;
      let z=[i-2,i-1,i].reduce((s,j)=>s+ret(j,false)-alpha-beta*ret(j,true),0)/(sigma*Math.sqrt(3));
      let q=ar.slice(i-2,i+1);
      if(!q.every(c=>Number.isFinite(c.quoteVolume)&&c.quoteVolume>0&&Number.isFinite(c.takerBuyQuoteVolume)&&c.takerBuyQuoteVolume>=0&&c.takerBuyQuoteVolume<=c.quoteVolume))continue;
      let flow=2*q.reduce((s,c)=>s+c.takerBuyQuoteVolume,0)/q.reduce((s,c)=>s+c.quoteVolume,0)-1;
      eligible++;
      const p=ar.slice(i-20,i);
      if(ar[i].volume<1.2*mean(p.map(c=>c.volume)))continue;
      let dir=ar[i].close>Math.max(...p.map(c=>c.high))?1:ar[i].close<Math.min(...p.map(c=>c.low))?-1:0;
      if(!dir)continue;
      let entry=f[0].open,F=f.map(c=>100*(dir===1?c.high/entry-1:1-c.low/entry)),A=f.map(c=>100*(dir===1?1-c.low/entry:c.high/entry-1));
      let targets={};
      for(let t of [3,5,10]){
        let result='PENDING';
        for(let j=0;j<f.length;j++){
          if(F[j]>=t&&A[j]>=3){result='AMBIGUOUS';break}
          if(A[j]>=3){result='STOP';break}
          if(F[j]>=t){result='TARGET';break}
        }
        targets[t]=result;
      }
      let r={dir,entryTime:f[0].candleTime,beta,z,flow,mae:Math.max(0,...A),mfe:Math.max(0,...F),net:dir*100*(f.at(-1).close/entry-1)-.2,targets};
      for(let [k,ok] of [['raw',true],['residual',dir*z>=1],['residual_flow',dir*z>=1&&dir*flow>=.1]])if(ok&&i-last[k]>=cool){results[k].push(r);last[k]=i;}
    }
    for(let [variant,rows] of Object.entries(results)){
      for(let side of [0,1,-1]){
        let r=rows.filter(x=>side===0||x.dir===side), targets={};
        for(let target of [3,5,10])targets[target]=Object.fromEntries(['TARGET','STOP','PENDING','AMBIGUOUS'].map(t=>[t,r.filter(x=>x.targets[target]===t).length]));
        out.push({sym,variant,side,n:r.length,eligible,gap,mae:med(r.map(x=>x.mae)),mfe:med(r.map(x=>x.mfe)),net:r.length?mean(r.map(x=>x.net)):null,targets});
      }
      details.push({sym,variant,rows});
    }
  }
  return {bars:Object.fromEntries(Object.entries(ds).map(([s,b])=>[s,b.length])),out,details};
}
const ds=JSON.parse(readFileSync(0,'utf8'));
const valid=c=>[c.open,c.high,c.low,c.close].every(x=>Number.isFinite(x)&&x>0)&&Number.isFinite(c.volume)&&c.volume>=0&&c.low<=Math.min(c.open,c.close)&&c.high>=Math.max(c.open,c.close);
for(const [s,a] of Object.entries(ds)){
 if(!a.every(valid)||a.some((c,i)=>i&&Date.parse(c.candleTime)<=Date.parse(a[i-1].candleTime)))throw Error('Invalid OHLC or nonmonotonic timestamps: '+s);
}
const result=assess(ds,Number(process.argv[2]??15));
if(result.error)throw Error(result.error);
console.log(JSON.stringify({bars:result.bars,out:result.out},null,2));
