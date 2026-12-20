// All decisions use only closed bars up to the second touch.
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length;
const ema=(v,n)=>v.reduce((s,x)=>s+(x-s)*2/(1+n),v[0]);
const profiles={fast:[7,14,9,7,25,99,20],balanced:[14,20,9,9,21,50,20],slow:[20,30,14,20,50,200,30]};
const iso=t=>new Date(t).toISOString();
const edge=(b,d)=>d===1?b.h:-b.l;
const low=(b,d)=>-edge(b,-d);
const atr=a=>mean(a.slice(-14).map((b,i)=>Math.max(b.h-b.l,Math.abs(b.h-a.at(i-15).c),Math.abs(b.l-a.at(i-15).c))));
export function touch(a,d){
 const last=a.at(-1),pre=a.slice(-41,-1),unit=atr(pre);
 if(pre.length!==40||!(unit>0))return;
 const level=Math.max(...pre.map(b=>edge(b,d))),tol=.3*unit;
 if(edge(last,d)<level-tol||d*last.o>level+tol)return;
 const i=pre.findIndex(b=>edge(b,d)===level);
 if(i<5||i>36||pre.slice(0,i-2).some(b=>edge(b,d)>=level-tol))return;
 const gap=pre.slice(i+1),dip=gap.findIndex(b=>d*b.c<=level-.8*unit);
 if(dip<0||gap.slice(dip+1).some(b=>edge(b,d)>=level-tol)||d*gap.at(-1).c>=level-tol)return;
 const base=Math.min(...pre.slice(0,i).map(b=>low(b,d))),trough=Math.min(...gap.map(b=>low(b,d)));
 if(level-base<2*unit)return;
 return {level:level*d,first:pre[i].t,offset:40-i,atr:unit,depth:(level-trough)/(level-base),correction:trough*d};
}
function indicators(a,[r,p,n,s,m,l,v]){
 const c=a.map(x=>x.c),last=a.at(-1),tp=a.slice(-p).map(x=>(x.h+x.l+x.c)/3);
 const mid=mean(tp),dev=mean(tp.map(x=>Math.abs(x-mid)));
 let up=0,down=0,k=50,y=50;
 for(let i=1;i<c.length;i++){
  const x=c[i]-c[i-1];
  up=i<=r?up+Math.max(0,x)/r:up+(Math.max(0,x)-up)/r;
  down=i<=r?down+Math.max(0,-x)/r:down+(Math.max(0,-x)-down)/r;
  if(i>=c.length-50){
   const u=a.slice(i+1-n,i+1),hi=Math.max(...u.map(b=>b.h)),lo=Math.min(...u.map(b=>b.l));
   k=(2*k+(hi>lo?100*(c[i]-lo)/(hi-lo):50))/3;y=(2*y+k)/3;
  }
 }
 const vol=mean(a.slice(-v-1,-1).map(b=>b.v));
 return {rsi:up+down?100*up/(up+down):50,cci:dev?(tp.at(-1)-mid)/(.015*dev):0,k,d:y,j:3*k-2*y,
 fast:ema(c,s),mid:ema(c,m),slow:ema(c,l),volume:vol?last.v/vol:0};
}
export function decide(a,d,t){
 const last=a.at(-1),z=d*(last.c-t.level)/t.atr;
 const obv=a.slice(-t.offset).reduce((s,b,i)=>s+Math.sign(b.c-a.at(i-t.offset-1).c)*b.v,0);
 const flow=last.q>0&&Number.isFinite(last.tq)?2*last.tq/last.q-1:null;
 const fake=d*(edge(last,d)*d-t.level)>.15*t.atr&&z<-.15;
 const out={};
 for(const [name,params] of Object.entries(profiles)){
  const b=indicators(a.slice(-240),params),f=indicators(a.slice(-240-t.offset,-t.offset),params);
  const trend=d*(b.fast-b.mid)>0&&d*(b.mid-b.slow)>0;
  const momentum=d*(b.rsi-50)>0&&d*b.cci>0&&d*(b.k-b.d)>0;
  const weakening=[b.rsi-f.rsi,b.cci-f.cci,b.j-f.j].filter(x=>d*x<0).length;
  const push=b.volume>=1.2&&obv*d>0&&flow!==null&&d*flow>0;
  const reject=z<-.1&&d*(last.c-last.o)<0;
  const votes={
   A:momentum&&push&&trend&&z>=-.1?1:0,
   B:weakening>=2&&reject&&d*(b.k-b.d)<0?-1:0,
   C:t.depth<=.5&&trend&&d*(last.c-b.fast)>0&&obv*d>0?1:t.depth>=.75&&reject&&obv*d<0?-1:0,
   D:fake&&(obv*d<0||weakening>=2)?-1:0
  };
  const list=Object.values(votes),sum=list.reduce((s,x)=>s+x,0);
  const choice=Math.abs(sum)>=2&&!(list.includes(1)&&list.includes(-1))?Math.sign(sum):0;
  out[name]={first:f,second:b,votes,choice};
 }
 const picks=Object.values(out).map(x=>x.choice);
 const side=picks.filter(x=>x===1).length>=2&&!picks.includes(-1)?1:picks.filter(x=>x===-1).length>=2&&!picks.includes(1)?-1:0;
 const b=out.balanced.second,f=out.balanced.first;
 return {profiles:out,side,fake,obv,flow,features:[Math.min(t.depth,2),Math.max(-2,Math.min(2,z)),d*(b.rsi-f.rsi)/25,d*(b.cci-f.cci)/150,d*(b.j-f.j)/60,Math.min(b.volume,3)/2,d*Math.sign(obv),d*(flow??0),d*Math.sign(b.fast-b.mid),+fake]};
}
// The label is the first close two ATR away from entry within 24 bars.
export function label(bars,price,unit,d){
 for(const b of bars.slice(0,24))if(Math.abs(b.c-price)>=2*unit)return d*Math.sign(b.c-price);
 return 0;
}
export function estimate(pool,event,ms){
 const rows=pool.filter(x=>x.d===event.d&&x.regime===event.regime&&x.t+24*ms<event.t&&x.t>=event.t-300*ms)
 .map(x=>({y:x.y,dist:x.features.reduce((s,v,i)=>s+(v-event.features[i])**2,0)})).sort((a,b)=>a.dist-b.dist).slice(0,50);
 if(rows.length<30)return {n:rows.length,probabilities:null};
 const freq=y=>rows.filter(r=>r.y===y).length/rows.length;
 return {n:rows.length,probabilities:{break:freq(1),reject:freq(-1),flat:freq(0)}};
}
export function track(bars,price,d){
 const targets={3:null,5:null,10:null,20:null};let stop=null,mfe=0,mae=0;
 for(const [i,b] of bars.entries()){
  const best=100*(edge(b,d)/price-d),worst=100*(low(b,d)/price-d);
  mfe=Math.max(mfe,best);mae=Math.min(mae,worst);
  if(stop===null&&worst<=-2)stop=i+1;
  for(const k of Object.keys(targets))if(targets[k]===null&&best>=+k)targets[k]=i+1;
 }
 return {mfe,mae,stop,targets,order:Object.fromEntries(Object.entries(targets).map(([k,h])=>[k,h===null?(stop?'STOP':'OPEN'):h===stop?'AMBIGUOUS':stop&&stop<h?'STOP':'TARGET']))};
}
export function scan(symbol,rows,btc,ms,width){
 const events=[];
 for(let i=rows.length-96-width-300;i<rows.length;i++){
  if(i<280)continue;
  const a=rows.slice(i-279,i+1),last=rows[i];
  for(const d of [1,-1]){
   const t=touch(a,d);if(!t)continue;
   const regime=btc.get(last.t);if(!regime)continue;
   const decision=decide(a,d,t),future=rows.slice(i+1,i+97);
   events.push({symbol,t:last.t,d,regime,price:last.c,touch:t,decision,features:decision.features,age:rows.length-i-1,
    y:future.length>=24?label(future,last.c,t.atr,d):null,
    paths:future.length===96&&rows.length-i-1<96+width?{break:track(future,last.c,d),reject:track(future,last.c,-d)}:null});
  }
 }
 return events;
}
export function regimes(rows){
 const map=new Map();
 for(let i=239;i<rows.length;i++){
  const c=rows.slice(i-239,i+1).map(b=>b.c),gap=ema(c,50)/ema(c,200)-1;
  map.set(rows[i].t,gap>.005?'UP':gap<-.005?'DOWN':'RANGE');
 }
 return map;
}
export function record(e,pool,interval,ms,now){
 const {symbol,t,d,regime,decision,price,paths}=e;
 const side=d*decision.side,dir=side>0?'BUY':side<0?'SELL':'NO_SIGNAL';
 return {id:['ep-retest-v1',symbol,interval,d,t].join(':'),symbol,interval,direction:dir,score:0,
 pattern:d===1?'RETEST_V1_RESISTANCE':'RETEST_V1_SUPPORT',status:paths?'EVALUATED':'OBSERVED',
 candle_time:iso(t),created_at:iso(t+ms),updated_at:iso(now),data:{mode:'SHADOW',entry:price,regime,touch:e.touch,decision,
 estimate:estimate(pool,e,ms),horizon:96,stopPct:2,paths,outcome24:paths?e.y:null,observedAt:iso(now),reconstructed:e.age>0}};
}
