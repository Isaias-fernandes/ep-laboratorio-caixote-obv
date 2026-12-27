import {resume,persist,confirm,update,motorContext} from './tidb-ab.mjs';
import {collectShadow,PERIODS} from './motor2-v2-shadow.mjs';
import {collectTiming,timingForSide} from './timing-observer-ab.mjs';
import {readJson} from './json-store.mjs';
import {recoverMinutes} from './recover-candles.mjs';
import {contiguous} from '../lab-signal-engine.mjs';
const sharedCache=readJson('data/quality/state.json',{pairs:{}});
const RULE_VERSION='models-ab-v4-coverage';

import {SYMBOLS as CRYPTO} from '../market-universe.mjs';
 
const TF=['1m','5m','15m','30m','1h'];
const TF_MS={'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000};
const MAX_AGE_MS=7*24*3600e3;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const avg=a=>a.length?a.reduce((s,v)=>s+v,0)/a.length:null;
const pct=(a,b)=>a?((b-a)/a)*100:null;

function ema(v,p){if(v.length<p)return null;const k=2/(p+1);let e=avg(v.slice(0,p));for(let i=p;i<v.length;i++)e=v[i]*k+e*(1-k);return e}
function rsi(v,p=14){if(v.length<p+1)return null;let g=0,l=0;for(let i=v.length-p;i<v.length;i++){const d=v[i]-v[i-1];if(d>=0)g+=d;else l-=d}if(!l)return 100;return 100-(100/(1+(g/p)/(l/p)))}
function atr(c,p=14){if(c.length<p+1)return null;const tr=[];for(let i=1;i<c.length;i++)tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)));return avg(tr.slice(-p))}
function obv(c){let v=0,a=[0];for(let i=1;i<c.length;i++){if(c[i].c>c[i-1].c)v+=c[i].v;else if(c[i].c<c[i-1].c)v-=c[i].v;a.push(v)}return a}
function vwap(c){let pv=0,v=0;for(const x of c){const tp=(x.h+x.l+x.c)/3;pv+=tp*x.v;v+=x.v}return v?pv/v:null}
function boll(v,p=20,m=2){const a=v.slice(-p);if(a.length<p)return{};const mid=avg(a),sd=Math.sqrt(avg(a.map(x=>(x-mid)**2))),up=mid+m*sd,lo=mid-m*sd;return{mid,up,lo,bbw:mid?(up-lo)/mid*100:null}}
function adx(c,p=14){if(c.length<p*2+1)return null;const tr=[],plus=[],minus=[];for(let i=1;i<c.length;i++){const up=c[i].h-c[i-1].h,dn=c[i-1].l-c[i].l;plus.push(up>dn&&up>0?up:0);minus.push(dn>up&&dn>0?dn:0);tr.push(Math.max(c[i].h-c[i].l,Math.abs(c[i].h-c[i-1].c),Math.abs(c[i].l-c[i-1].c)))}const dx=[];for(let i=p-1;i<tr.length;i++){const T=tr.slice(i-p+1,i+1).reduce((a,b)=>a+b,0),P=plus.slice(i-p+1,i+1).reduce((a,b)=>a+b,0),M=minus.slice(i-p+1,i+1).reduce((a,b)=>a+b,0),pi=T?100*P/T:0,mi=T?100*M/T:0;dx.push(pi+mi?100*Math.abs(pi-mi)/(pi+mi):0)}return avg(dx.slice(-p))}
function macd(v){if(v.length<35)return{hist:null};const seq=p=>{const k=2/(p+1),o=[v[0]];for(let i=1;i<v.length;i++)o.push(v[i]*k+o[i-1]*(1-k));return o};const a=seq(12),b=seq(26),d=v.map((_,i)=>a[i]-b[i]),k=2/10;let s=d[0];for(let i=1;i<d.length;i++)s=d[i]*k+s*(1-k);return{dif:d.at(-1),signal:s,hist:d.at(-1)-s}}
function snapshot(c){const close=c.map(x=>x.c),o=obv(c),last=c.at(-1),A=atr(c),B=boll(close),vw=vwap(c.slice(-Math.min(c.length,240)));return{time:last.t,price:last.c,e9:ema(close,9),e21:ema(close,21),e50:ema(close,50),e200:ema(close,200),rsi:rsi(close),atr:A,atrPct:last.c&&A!=null?100*A/last.c:null,vwap:vw,vwapSide:vw==null?'NA':last.c>vw?'ACIMA':last.c<vw?'ABAIXO':'NA',obvSlope:o.length>10?o.at(-1)-o.at(-11):0,bbw:B.bbw,macd:macd(close),adx:adx(c),volumeRatio:(()=>{const m=avg(c.slice(-21,-1).map(x=>x.v));return m?last.v/m:null})()}}
function cats(tf,mode,side='BUY'){
  const dir=side==='SELL'?-1:1;let C={};
  if(mode==='A'){
    const a=[tf.m1,tf.m5,tf.m15];
    C.tendencia=a.filter(x=>dir>0?(x.price>x.vwap&&x.e9>x.e21):(x.price<x.vwap&&x.e9<x.e21)).length/3;
    C.momentum=a.filter(x=>dir>0?(x.rsi>=50&&x.rsi<80):(x.rsi<=50&&x.rsi>20)).length/3;
    C.fluxo=a.filter(x=>dir>0?x.obvSlope>0:x.obvSlope<0).length/3;
    const bbw=[tf.m5.bbw,tf.m15.bbw].filter(Number.isFinite);C.volatilidade=bbw.length?1:0;
    const exp=Number.isFinite(tf.m5.bbw)&&Number.isFinite(tf.m15.bbw)&&(tf.m5.bbw>tf.m15.bbw*.65);C.estrutura=exp?1:.5;
  } else {
    const a=[tf.m15,tf.m30,tf.h1];
    C.tendencia=a.filter(x=>dir>0?(x.price>x.e200&&x.e21>x.e50):(x.price<x.e200&&x.e21<x.e50)).length/3;
    C.momentum=a.filter(x=>dir>0?x.macd.hist>0:x.macd.hist<0).length/3;
    C.fluxo=a.filter(x=>dir>0?x.obvSlope>0:x.obvSlope<0).length/3;
    C.volatilidade=a.filter(x=>Number.isFinite(x.adx)&&x.adx>=20&&Number.isFinite(x.atrPct)).length/3;
    C.estrutura=a.filter(x=>Number.isFinite(x.bbw)).length/3;
  }
  const total=Math.round(Object.values(C).reduce((a,b)=>a+b,0)/5*100);
  return{side,total,state:total>=80?'FORTE':total>=60?'PROMISSOR':total>=40?'OBSERVACAO':'NEUTRO',categorias:C};
}
function choose(tf,mode){const buy=cats(tf,mode,'BUY'),sell=cats(tf,mode,'SELL');return buy.total>=sell.total?buy:sell}
async function json(url,headers={}){const r=await fetch(url,{headers,signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(`${r.status} ${url}`);return r.json()}
async function crypto(symbol,interval){const cached=sharedCache.pairs[symbol]?.cache||[],ms=TF_MS[interval];if(interval==='1h'&&cached.length>=260&&cached.at(-1).t===Math.floor(Date.now()/ms)*ms-ms)return{source:'SHARED_H1_CACHE',rows:cached.slice(-260)};const errs=[];for(const base of ['https://data-api.binance.vision','https://api.binance.com']){try{await sleep(70);const j=await json(`${base}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=260`);return{source:base.includes('vision')?'BINANCE_DATA':'BINANCE',rows:j.map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5]}))}}catch(e){errs.push(e.message)}}throw Error(errs.join(' | '))}
function load(){if(fs.existsSync(OUT))return readJson(OUT,{events:[],latest:[]});if(fs.existsSync(OUT+'.gz'))return JSON.parse(gunzipSync(fs.readFileSync(OUT+'.gz')).toString('utf8'));return{events:[],latest:[]};}
import {loadActive} from './experiment-storage.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {gunzipSync} from 'node:zlib';
const OUT=path.resolve('data/modelos-ab-auto.json');
function eventKey(symbol,model,r){return`${symbol}|${model}|${r.side}|${r.state}`}
async function analyzeAsset(market,symbol,fetcher){const raw={};const src={};const now=Date.now();for(const interval of TF){const g=await fetcher(symbol,interval);raw[interval]=g.rows.filter(x=>x.t+TF_MS[interval]<=now).slice(-240);if(raw[interval].length!==240||!contiguous(raw[interval],TF_MS[interval])||raw[interval].at(-1).t!==Math.floor(now/TF_MS[interval])*TF_MS[interval]-TF_MS[interval])throw Error(`candles incompletos ou desatualizados: ${symbol} ${interval}`);src[interval]=g.source}if(raw['1m'].length<200||raw['5m'].length<200||raw['15m'].length<200||raw['30m'].length<200||raw['1h'].length<200)throw Error(`historico insuficiente para EMA200: M1=${raw['1m'].length} M5=${raw['5m'].length} M15=${raw['15m'].length} M30=${raw['30m'].length} H1=${raw['1h'].length}`);const tf={m1:snapshot(raw['1m']),m5:snapshot(raw['5m']),m15:snapshot(raw['15m']),m30:snapshot(raw['30m']),h1:snapshot(raw['1h'])},A=choose(tf,'A'),B=choose(tf,'B'),last=raw['1m'].at(-1);return{market,symbol,updatedAt:new Date().toISOString(),price:last.c,A,B,tf,sources:src,last,m1:raw['1m'],raw}}
// Universo adicional apenas no estudo A/B. Não altera a lista oficial.
const pilotOnly=['HYPEUSDT','WLFIUSDT','TRUMPUSDT','JTOUSDT','JASMYUSDT',
  'LITUSDT','OKBUSDT','REUSDT','WUSDT','STRKUSDT'];
const okxSymbols=new Set(['LITUSDT','OKBUSDT','REUSDT']);
async function okx(symbol,interval){
  const inst=symbol.slice(0,-4)+'-USDT';
  const bar=interval==='1h'?'1H':interval==='4h'?'4H':interval;
  await sleep(120);
  const p=await json('https://www.okx.com/api/v5/market/candles?instId='+inst+'&bar='+bar+'&limit=260');
  if(p.code!=='0'||!Array.isArray(p.data))throw Error('OKX indisponível '+inst);
  const rows=p.data.filter(x=>x[8]==='1').map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5]})).sort((a,b)=>a.t-b.t);
  if(rows.some(x=>!Object.values(x).every(Number.isFinite)||x.l<=0||x.v<0||
      x.l>Math.min(x.o,x.c)||x.h<Math.max(x.o,x.c)))throw Error('OHLCV inválido');
  return {source:'OKX',rows};
}
async function main(){
  let prev=await resume();
  if(!prev.latest.length&&!prev.events.length){
    const old=load();
    prev={latest:old.latest||[],events:loadActive('models-ab',old.events||[],Date.now(),MAX_AGE_MS)
      .filter(e=>e.status==='OPEN'&&e.ruleVersion===RULE_VERSION)
      .map(e=>({...e,legacy:true}))};
  }
  const events=prev.events,prevMap=new Map(prev.latest.map(x=>[x.symbol,x]));
  const latest=[],errors=[],timingObservations=[],shadowRecords=[];
  let ok=0, pilot=[];
  try{
    const p=await json('https://ep-whale-api.isaiasf59.workers.dev/analytics/five-motors');
    if(p.ok&&Array.isArray(p.pairs))pilot=p.pairs;
  }catch{console.warn('Contexto dos cinco motores indisponível')}
  if(!pilot.some(p=>motorContext(p,{symbol:p.symbol,updatedAt:new Date().toISOString()}))){
    // O agendamento independente pode atrasar. Atualize apenas quando não há avaliação utilizável.
    console.log('Estado do piloto',pilot.map(p=>[p.symbol,p.status,p.checked_at]));
    try{
      await import('./collect-tidb-five-motors.mts');
    }catch(err){console.warn('Piloto não atualizado:',err.message)}
  }
  for(const e of events)if(e.ruleVersion!==RULE_VERSION)e.status='CLOSED';
  for(const symbol of new Set([...CRYPTO,...pilotOnly])){
    if(symbol===pilotOnly[0]){
      try{
        const fresh=await json('https://ep-whale-api.isaiasf59.workers.dev/analytics/five-motors');
        if(fresh.ok&&Array.isArray(fresh.pairs))pilot=fresh.pairs;
        console.log('Avaliações do piloto',pilot.map(p=>[p.symbol,p.status,p.checked_at]));
      }catch{console.warn('Sem nova leitura do piloto')}
    }
    try{
      const row=await analyzeAsset('CRIPTO',symbol,okxSymbols.has(symbol)?okx:crypto);
      const context=motorContext(pilot.find(p=>p.symbol===symbol),row);
      const open=events.filter(e=>e.symbol===symbol&&e.status==='OPEN');
      const checkpoint=open.length?Math.min(...open.map(e=>e.audit?.last??e.entryTime)):null;
      let follow=row.m1;
      if(checkpoint!=null&&follow[0].t>checkpoint+60000){
        try{if(okxSymbols.has(symbol))throw Error("OKX gap");follow=await recoverMinutes(symbol,checkpoint)}
        catch{
          for(const e of open)if((e.audit?.last??e.entryTime)+60000<follow[0].t)e.auditGap=true;
          console.warn(symbol,'Lacuna M1, amostra parcial');
        }
      }
      for(const e of open)update(e,follow);
      const before=prevMap.get(symbol);
      const timing=collectTiming({symbol,raw:row.raw,sources:row.sources,observedAt:row.updatedAt,previous:before?.timingV1});
      timingObservations.push(...timing.observations);
      row.timingV1=timing.snapshot;
      // Independent shadow; only H4 needs an additional market request on a new candle.
      row.m2Shadow=before?.m2Shadow;row.m2ShadowPrior=before?.m2Shadow;
      try{
        const raw={...row.raw},sources={...row.sources},skip=[];
        const lastH4=before?.m2Shadow?.byTimeframe?.['4h'];
        const h4ms=PERIODS['4h'];
        if(lastH4?.health==='OK'&&lastH4.candleTime===Math.floor(Date.now()/h4ms)*h4ms-h4ms)skip.push('4h');
        else try{const g=await (okxSymbols.has(symbol)?okx:crypto)(symbol,'4h');raw['4h']=g.rows;sources['4h']=g.source;}catch(e){console.warn(symbol,'Shadow H4:',String(e.message).slice(0,120));}
        const shadow=collectShadow({symbol,raw,sources,observedAt:new Date().toISOString(),previous:before?.m2Shadow,skip});
        row.m2Shadow=shadow.snapshot;shadowRecords.push(...shadow.records);
      }catch(e){console.warn(symbol,'Shadow M2:',String(e.message).slice(0,120));}
      for(const model of ['A','B']){
        const r=row[model],prior=before?.[model];
        if(!['PROMISSOR','FORTE'].includes(r.state))continue;
        if(prior&&before.ruleVersion===RULE_VERSION&&eventKey(symbol,model,prior)===eventKey(symbol,model,r))continue;
        const id=[RULE_VERSION,'CRIPTO',symbol,model,row.last.t,r.side,r.state].join('|');
        if(events.some(e=>e.id===id))continue;
        events.push({id,ruleVersion:RULE_VERSION,market:'CRIPTO',symbol,model,state:r.state,
          side:r.side,score:r.total,entry:row.last.c,entryTime:row.last.t,createdMs:row.last.t,
          createdAt:new Date(row.last.t+60000).toISOString(),observedAt:row.updatedAt,
          entryReference:'SIGNAL_CLOSE_SIMULATION',status:'OPEN',mfe:0,mae:0,lastPrice:row.last.c,
          lastProcessedMs:row.last.t,targets:{},targetTimes:{},categories:r.categorias,
          context:row.tf,sources:row.sources,motorContext:context,timingV1:timingForSide(row.timingV1,r.side)});
      }
      const {raw,m1,...summary}=row;
      latest.push({...summary,ruleVersion:RULE_VERSION,motorContext:context});
      ok++;
    }catch(err){errors.push(symbol);console.warn(symbol,String(err.message).slice(0,120))}
  }
  if(!ok)throw Error('Nenhum ativo atualizado');
  confirm(events);
  await persist(events,latest,undefined,timingObservations,shadowRecords);
  console.log({analyzed:ok,failed:errors.length,events:events.length,
    shadowRecords:shadowRecords.length,timingObservations:timingObservations.length,timingAssets:latest.filter(x=>x.timingV1).length,
    pilotReceived:pilot.length,withMotors:latest.filter(x=>x.motorContext).length,pairs:events.filter(x=>x.model==='A_B').length});
}
main().catch(e=>{console.error(e.message);process.exitCode=1});