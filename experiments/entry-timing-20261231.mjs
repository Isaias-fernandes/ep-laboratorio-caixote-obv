// Read-only retrospective experiment. Run from repository root:
// node experiments/entry-timing-20261231.mjs
// Requires Node 20+ and Python 3 stdlib; downloads public archived Binance UM candles in memory.
// Outputs only aggregates. Never writes historical data, changes motors, or places orders.
import {execFileSync} from 'node:child_process';
import {touch,decide,regimes} from '../automation/retest-v1.mjs';
const python = String.raw`import urllib.request,io,zipfile,csv,json,concurrent.futures,sys
def get(item):
 s,m=item
 u=f'https://data.binance.vision/data/futures/um/monthly/klines/{s}/5m/{s}-5m-{sys.argv[1]}-{m}.zip'
 try:
  with urllib.request.urlopen(u,timeout=35) as r: raw=r.read()
  z=zipfile.ZipFile(io.BytesIO(raw))
  return s,m,[[int(x[0]),*[float(x[i]) for i in [1,2,3,4,5,7,10]]] for x in csv.reader(io.TextIOWrapper(z.open(z.namelist()[0]))) if x[0].isdigit()]
 except Exception as e:return s,m,str(e)
with concurrent.futures.ThreadPoolExecutor(max_workers=6) as e: print(json.dumps(list(e.map(get,[(s,m) for s in sys.argv[2].split(',') for m in ['10','11']]))))`;
const syms='BTCUSDT,ETHUSDT,ZECUSDT,AAVEUSDT,UNIUSDT,TIAUSDT,QNTUSDT,SANDUSDT,XLMUSDT';
const median = a => {a.sort((a,b)=>a-b);return a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null};
const stats=x=>({n:x.length,mae:median(x.map(r=>r.mae)),mfe:median(x.map(r=>r.mfe)),mean:x.length?x.reduce((s,r)=>s+r.net,0)/x.length:null,target:x.filter(r=>r.first==='TARGET').length,stop:x.filter(r=>r.first==='STOP').length,amb:x.filter(r=>r.first==='AMB').length});
function outcome(rows,j,d,h) {
 const entry=rows[j].o,f=rows.slice(j,j+h);let mfe=0,mae=0,first='OPEN';
 for(const b of f){const fav=100*d*((d===1?b.h:b.l)/entry-1),adv=-100*d*((d===1?b.l:b.h)/entry-1);mfe=Math.max(fav,mfe);mae=Math.max(adv,mae);if(first==='OPEN'){if(fav>=3&&adv>=3)first='AMB';else if(fav>=3)first='TARGET';else if(adv>=3)first='STOP'}}
 return {mfe,mae,net:100*d*(f.at(-1).c/entry-1)-.2,first};
}
const filters={baseline:r=>true,flow:r=>r.flow,notLate:r=>!r.late,btc:r=>r.btcOk,all:r=>r.flow&&!r.late&&r.btcOk};
for(const y of ['2025','2026']){
 const raw=JSON.parse(execFileSync('python',['-B','-c',python,y,syms],{maxBuffer:80e6}));
 const m=new Map();for(const [s,mo,r] of raw){if(typeof r==='string')throw Error(s+' '+mo+' '+r);if(r.length!==(mo==='10'?8928:8640))throw Error('Incomplete '+s+' '+mo);m.set(s,[...(m.get(s)||[]),...r.map(([t,o,h,l,c,v,q,tq])=>({t,o,h,l,c,v,q,tq}))]);}
 const btc=regimes(m.get('BTCUSDT')),base=[],delay=[];
 for(const [symbol,rows] of m)for(let i=280;i<rows.length-48;i++){
  const a=rows.slice(i-279,i+1),last=a.at(-1),regime=btc.get(last.t);
  if(!regime||rows[i+48].t-a[0].t!==327*300000||rows[i+1].t-last.t!==300000)continue;
  for(const side of [1,-1]){
   const t=touch(a,side);if(!t)continue;const dec=decide(a,side,t),d=dec.side*side;if(!d)continue;
   const flow=d*dec.flow>=.1,late=d*(last.c-a.at(-7).c)/t.atr>2&&d*(last.c-t.level)/t.atr>.75,btcOk=regime==='RANGE'||(d===1?regime==='UP':regime==='DOWN');
   const baseline=[12,48].map(h=>outcome(rows,i+1,d,h));
   base.push({symbol,d,regime,flow,late,btcOk,baseline});
   if(i>=rows.length-52||rows[i+52].t-a[0].t!==331*300000)continue;
   let j=null;
   for(let k=i+1;k<=i+3;k++){const b=rows[k],edge=d===1?b.l:b.h;if(d*(edge-last.c)<=-.25*t.atr&&d*(b.c-b.o)>0&&d*(b.c-last.c)>=-.25*t.atr&&d*(2*b.tq/b.q-1)>0){j=k+1;break}}
   delay.push({symbol,d,baseline,delay:j===null?null:[12,48].map(h=>outcome(rows,j,d,h)),wait:j===null?null:j-i-1});
  }
 }
 for(const d of [0,1,-1])for(let h=0;h<2;h++){
  const g=base.filter(x=>!d||x.d===d),g2=delay.filter(x=>!d||x.d===d),matched=g2.filter(x=>x.delay!==null);
  for(const [f,fn] of Object.entries(filters)){const x=g.filter(fn).map(r=>r.baseline[h]);console.log(JSON.stringify({experiment:'filters',y,d,h:h?240:60,f,base:g.length,...stats(x)}))}
  for(const group of ['baselineAll','baselineMatched','delay']){const x=(group==='baselineAll'?g2:matched).map(r=>r[group==='delay'?'delay':'baseline'][h]);console.log(JSON.stringify({experiment:'timing',y,d,h:h?240:60,group,base:g2.length,...stats(x),medianWaitMinutes:5*median(matched.map(x=>x.wait))}))}
 }
}
