// Pure shadow helpers. Inputs are closed, timestamped OHLC bars; no network or order API.
export const MS={'1m':60000,'15m':900000,'1h':3600000};
export const iso=t=>new Date(t).toISOString();
export const stamp=x=>typeof x==='number'?x:Date.parse(x);
export const mean=x=>x.reduce((a,b)=>a+b,0)/x.length;
export const variance=x=>{const m=mean(x);return mean(x.map(v=>(v-m)**2))};
export const cov=(a,b)=>{const x=mean(a),y=mean(b);return mean(a.map((v,i)=>(v-x)*(b[i]-y)))};
export function correlation(a,b){const s=Math.sqrt(variance(a)*variance(b));return s>0?cov(a,b)/s:null;}
export const validBar=(b,ms)=>b&&Number.isSafeInteger(b.t)&&b.t%ms===0&&['o','h','l','c'].every(k=>Number.isFinite(b[k])&&b[k]>0)&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c);
export function series(asset,tf,now){const ms=MS[tf]; const observed=stamp(asset?.observedAt??asset?.updatedAt??now);if(!Number.isFinite(observed)||observed>now||!asset?.sources?.[tf])return [];
 return (asset.raw?.[tf]??[]).filter(b=>validBar(b,ms)&&b.t+ms<=observed);
}
export function tail(rows,n,ms){const r=rows.slice(-n);return r.length===n&&r.every((b,i)=>!i||b.t===r[i-1].t+ms)?r:null;}
export function fresh(asset,tf,now,n){const ms=MS[tf],at=stamp(asset?.observedAt??asset?.updatedAt??now),r=tail(series(asset,tf,now),n,ms);return r&&r.at(-1).t===Math.floor(at/ms)*ms-ms?r:null;}
export function matched(a,b,n,ms){const t=Math.min(a.at(-1)?.t??-1,b.at(-1)?.t??-1);
 const x=tail(a.filter(c=>c.t<=t),n,ms),y=tail(b.filter(c=>c.t<=t),n,ms);
 return x&&y&&x.every((v,i)=>v.t===y[i].t)?[x,y]:null;}
export const logReturns=a=>a.slice(1).map((b,i)=>Math.log(b.c/a[i].c));
export const nextFullMinute=now=>(Math.floor(now/MS['1m'])+1)*MS['1m'];
export const sameSource=(a,b)=>!!a&&a===b;
export const underlyingVenue=s=>['BINANCE','BINANCE_DATA','BINANCE_SPOT'].includes(s)?'BINANCE_SPOT':['OKX','OKX_SPOT'].includes(s)?'OKX_SPOT':null;
export function riskRow(e,now,pattern){return {id:e.id,symbol:e.symbol,interval:e.interval??'1m',direction:e.side??'NEUTRAL',status:e.status,score:0,pattern,candle_time:iso(e.candleTime??now),created_at:e.observedAt??iso(now),updated_at:iso(now),data:e};}
export function fundingCount(entry,exit){return Math.max(0,Math.floor(exit/(8*3600000))-Math.floor(entry/(8*3600000)));}
export const clone=e=>JSON.parse(JSON.stringify(e));
