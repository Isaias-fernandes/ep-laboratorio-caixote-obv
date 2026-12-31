import {execFileSync} from 'node:child_process';
import {evaluateIgnition} from './ignition-v2-shadow.mjs';
import assert from 'node:assert/strict';
const py=String.raw`import urllib.request,io,zipfile,csv,json,time,urllib.error
result=[]
for year in ['2025','2026']:
 for s in ['ZECUSDT','BTCUSDT']:
  u=f'https://data.binance.vision/data/futures/um/daily/klines/{s}/1m/{s}-1m-{year}-11-15.zip'
  for k in range(4):
   try:
    with urllib.request.urlopen(u,timeout=40) as r:raw=r.read()
    break
   except urllib.error.HTTPError as e:
    if e.code!=429 or k==3:raise
    time.sleep(10*(k+1))
  z=zipfile.ZipFile(io.BytesIO(raw));a=[[float(x[i]) for i in [0,1,2,3,4,5,7,10]] for x in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if x[0].isdigit()]
  assert len(a)==1440 and all(y[0]-x[0]==60000 for x,y in zip(a,a[1:]))
  result.append([year,s,a])
print(json.dumps(result))`;
const raw=JSON.parse(execFileSync('python',['-B','-c',py],{maxBuffer:8e6}));
const ms=60000;
function agg(a,n){let g=[];for(let j=0;j+n<=a.length;j+=n){const s=a.slice(j,j+n);g.push({t:s[0].t,o:s[0].o,c:s.at(-1).c,h:Math.max(...s.map(x=>x.h)),l:Math.min(...s.map(x=>x.l)),v:s.reduce((z,x)=>z+x.v,0),q:s.reduce((z,x)=>z+x.q,0),tq:s.reduce((z,x)=>z+x.tq,0)})}return g}
const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:null;
const median=a=>{a.sort((a,b)=>a-b);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null};
for(const [year,s,data] of raw){
 const a=data.map(([t,o,h,l,c,v,q,tq])=>({t,o,h,l,c,v,q,tq})),b5=agg(a,5),b15=agg(a,15);
 let state=null,altState=null,lastBaseline=-Infinity,baselineCandidates=0,missedRaw=0,baseline=[],radar=[],baselineRoute=0,extraRoute=0,watches=0;
 for(let i=60;i<a.length-61;i++){
  const b=a[i],now=b.t+ms+1000,prior=a.slice(i-20,i),meanV=avg(prior.map(x=>x.v));
  let side=b.c>Math.max(...prior.map(x=>x.h))?1:b.c<Math.min(...prior.map(x=>x.l))?-1:0;
  let cand=side!==0&&meanV>0&&b.v/meanV>=1.5;
  if(cand){baselineCandidates++;if(i-lastBaseline>=60){baseline.push([i,side]);lastBaseline=i;}}
  const x={symbol:s,source:'BINANCE_UM_ARCHIVE',now,m1:a.slice(Math.max(0,i-159),i+1),m5:b5.filter(b=>b.t+5*ms<=now).slice(-80),m15:b15.filter(b=>b.t+15*ms<=now).slice(-80),state};
  const r=evaluateIgnition(x),alt=evaluateIgnition({...x,state:altState,m5:null,m15:null,btc:{regime:side===1?'DOWN':'UP',availableAt:now},vpin:{delta:-1,availableAt:b.t+ms}});
  assert.equal(r.status,alt.status);assert.equal(r.event?.id,alt.event?.id);
  if(cand&&!r.event&&r.reason!=='COOLDOWN')missedRaw++;
  state=r.state;altState=alt.state;if(r.status==='WATCH')watches++;
  if(r.event){radar.push([i,r.event.direction==='BUY'?1:-1]);r.event.baseline?baselineRoute++:extraRoute++;}
 }
 function summarize(events){let o=[];for(const [i,d] of events){const e=a[i+2].o,w=a.slice(i+2,i+62);o.push([100*d*((d===1?Math.max(...w.map(x=>x.h)):Math.min(...w.map(x=>x.l)))/e-1),-100*d*((d===1?Math.min(...w.map(x=>x.l)):Math.max(...w.map(x=>x.h)))/e-1),100*d*(w.at(-1).c/e-1)-.2]);}return {n:o.length,MFE:median(o.map(x=>x[0])),MAE:median(o.map(x=>x[1])),meanNet:avg(o.map(x=>x[2]))}}
 console.log(JSON.stringify({year,s,minutes:a.length,baselineCandidates,missedRaw,baselineRoute,extraRoute,watches,baseline:summarize(baseline),radar:summarize(radar),qualityNoVeto:true}));
}
