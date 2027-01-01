import {resume,persist,confirm,update,motorContext,request,snapshotPersistedEvents} from './tidb-ab.mjs';
import {collectInstitutionalCycle,prepareH4Cache,reusableH4,H4_MS} from './institutional-shadow-integration.mjs';
import {collectShadow} from './motor2-v2-shadow.mjs';
import {collectTiming,timingForSide} from './timing-observer-ab.mjs';
import {readJson} from './json-store.mjs';
import {recoverMinutes} from './recover-candles.mjs';
import {contiguous} from '../lab-signal-engine.mjs';
import {refreshPolicy} from './pilot-dispatch-context.mjs';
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
async function crypto(symbol,interval,ignoreCache=false){const cached=sharedCache.pairs[symbol]?.cache||[],ms=TF_MS[interval];if(!ignoreCache&&interval==='1h'&&cached.length>=260&&cached.at(-1).t===Math.floor(Date.now()/ms)*ms-ms)return{source:'SHARED_H1_CACHE',rows:cached.slice(-260)};const errs=[];for(const base of ['https://data-api.binance.vision','https://api.binance.com']){try{await sleep(70);const j=await json(`${base}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=260`);return{source:base.includes('vision')?'BINANCE_DATA':'BINANCE',rows:j.map(x=>({t:+x[0],o:+x[1],h:+x[2],l:+x[3],c:+x[4],v:+x[5]}))}}catch(e){errs.push(e.message)}}throw Error(errs.join(' | '))}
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
  const persistedBaseline=snapshotPersistedEvents(prev.events);
  if(!prev.latest.length&&!prev.events.length){
    const old=load();
    prev={latest:old.latest||[],events:loadActive('models-ab',old.events||[],Date.now(),MAX_AGE_MS)
      .filter(e=>e.status==='OPEN'&&e.ruleVersion===RULE_VERSION)
      .map(e=>({...e,legacy:true}))};
  }
  const events=prev.events,prevMap=new Map(prev.latest.map(x=>[x.symbol,x]));
  const latest=[],errors=[],timingObservations=[],shadowRecords=[],institutionalAssets=[];
  // Radar shadow is opt-in and isolated; no import, read, write or additional market call when off.
  let ignition=null;
  if(process.env.EP_IGNITION_SHADOW==='1')try{
    const {createIgnitionCollector}=await import('./ignition-v2-collector.mjs');
    ignition=createIgnitionCollector();await ignition.start();
  }catch{console.warn('Ignition shadow disabled for scan; A/B unaffected');ignition=null;}
  let m1Followup=null;
  if(process.env.EP_FIVE_FOLLOWUP_M1_CAPTURE==='1')try{
    const {createM1Followup}=await import('./five-followup-m1-capture.mjs');
    m1Followup=createM1Followup();console.log('M1 follow-up plan:',JSON.stringify(await m1Followup.start()));
  }catch{console.warn('M1 follow-up unavailable; A/B unaffected');m1Followup=null;}
  let ok=0, pilot=[];
  try{
    const p=await json('https://ep-whale-api.isaiasf59.workers.dev/analytics/five-motors-current');
    if(p.ok&&Array.isArray(p.pairs))pilot=p.pairs;
  }catch{console.warn('Contexto dos cinco motores indisponível')}
  const hasUsableContext=pilot.some(p=>motorContext(p,{symbol:p.symbol,updatedAt:new Date().toISOString()}));
  const refresh=refreshPolicy({pilotSlot:process.env.EP_PILOT_DISPATCH_SLOT,hasUsableContext});
  if(refresh==="ABSTAIN_CONTEXT"){console.log("Pilot dispatch: no usable context yet; no duplicate five-motor collection; later read preserved");}
  if(refresh==="NATIVE_FALLBACK"){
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
        const fresh=await json('https://ep-whale-api.isaiasf59.workers.dev/analytics/five-motors-current');
        if(fresh.ok&&Array.isArray(fresh.pairs))pilot=fresh.pairs;
        console.log('Avaliações do piloto',pilot.map(p=>[p.symbol,p.status,p.checked_at]));
      }catch{console.warn('Sem nova leitura do piloto')}
    }
    try{
      const row=await analyzeAsset('CRIPTO',symbol,okxSymbols.has(symbol)?okx:crypto);
      // Per-asset detection before later H4/flow work; no mutation of raw or A/B state.
      try{ignition?.observe(row);}catch{console.warn('Ignition shadow observation skipped');}
      try{m1Followup?.observe(row);}catch{console.warn('M1 follow-up observation skipped');}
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
      // H4 context is shared with M2. The bounded cache is stored only in TiDB,
      // and reused solely while the expected closed H4 bar is unchanged.
      row.m2Shadow=before?.m2Shadow;row.m2ShadowPrior=before?.m2Shadow;
      row.institutionalH4=before?.institutionalH4;
      row.institutionalTrack=before?.institutionalTrack;row.institutionalTrackPrior=before?.institutionalTrack;
      const institutionalRaw={...row.raw},institutionalSources={...row.sources};
      const skip=[],lastH4=before?.m2Shadow?.byTimeframe?.['4h'];
      const h4StillCurrent=lastH4?.health==='OK'&&lastH4.candleTime===Math.floor(Date.now()/H4_MS)*H4_MS-H4_MS;
      if(h4StillCurrent)skip.push('4h');
      try{
        // On a new H4 candle, M2 also needs its full source history. If the
        // M2 state is current, 96 cached H4 candles suffice for regime analysis.
        if(h4StillCurrent&&reusableH4(row.institutionalH4)){
          institutionalRaw['4h']=row.institutionalH4.bars;institutionalSources['4h']=row.institutionalH4.source;
        }else{
          const g=await (okxSymbols.has(symbol)?okx:crypto)(symbol,'4h');
          const acquiredAt=new Date().toISOString();
          const cache=prepareH4Cache(g.rows,g.source,acquiredAt);
          if(cache){row.institutionalH4=cache;institutionalRaw['4h']=g.rows;institutionalSources['4h']=g.source;}
          else console.warn(symbol,'Institutional H4 invalid or stale');
        }
      }catch(e){console.warn(symbol,'Shadow H4:',String(e.message).slice(0,120));}
      const institutionalObservedAt=new Date().toISOString();
      try{
        const shadow=collectShadow({symbol,raw:institutionalRaw,sources:institutionalSources,observedAt:institutionalObservedAt,previous:before?.m2Shadow,skip});
        row.m2Shadow=shadow.snapshot;shadowRecords.push(...shadow.records);
      }catch(e){console.warn(symbol,'Shadow M2:',String(e.message).slice(0,120));}
      // Generic shared-cache labels cannot establish venue for statistical pairs.
      // Refresh only the six-symbol pilot directly if necessary; do not alter A/B or M2 inputs.
      if(['BTCUSDT','ETHUSDT','AAVEUSDT','XRPUSDT','ZECUSDT','NEARUSDT'].includes(symbol)&&institutionalSources['1h']==='SHARED_H1_CACHE'){
        try{const g=await crypto(symbol,'1h',true);institutionalRaw['1h']=g.rows;institutionalSources['1h']=g.source;}
        catch(e){console.warn(symbol,'Institutional H1 direct:',String(e.message).slice(0,120));}
      }
      const institutionalActualAt=new Date().toISOString();
      // Per-asset timestamps are frozen at acquisition; global simulations
      // must establish entries no earlier than actual observation timestamps.
      institutionalAssets.push({symbol,raw:institutionalRaw,sources:institutionalSources,observedAt:institutionalActualAt,m2Shadow:row.m2Shadow,h4AcquiredAt:row.institutionalH4?.acquiredAt??null});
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
  const beforeGlobal=prevMap.get('BTCUSDT')?.institutionalGlobal;
  const btcState=latest.find(x=>x.symbol==='BTCUSDT');
  let flowSnapshot=null,institutionalRecords=[];
  try{flowSnapshot=await request('/ingest/flow/latest');}
  catch(e){console.warn('Institutional flow unavailable:',String(e.message).slice(0,120));}
  try{
    const study=collectInstitutionalCycle({assets:institutionalAssets,observedAt:new Date().toISOString(),previous:beforeGlobal,previousByAsset:Object.fromEntries([...prevMap].map(([symbol,value])=>[symbol,value.institutionalTrack])),flowSnapshot});
    institutionalRecords=study.records;
    for(const row of latest)if(study.byAsset[row.symbol])row.institutionalTrack=study.byAsset[row.symbol];
    if(btcState){btcState.institutionalGlobal=study.snapshot;btcState.institutionalGlobalPrior=beforeGlobal;}
    console.log('Institutional cycle:',JSON.stringify(study.summary));
  }catch(e){
    if(btcState){btcState.institutionalGlobal=beforeGlobal;btcState.institutionalGlobalPrior=beforeGlobal;}
    console.warn('Institutional cycle failure:',String(e.message).slice(0,120));
  }
  await persist(events,latest,undefined,timingObservations,shadowRecords,institutionalRecords,persistedBaseline);
  // A/B commits first, experimental receipts/independent state are never sent through its writer.
  try{if(ignition)console.log('Ignition shadow:',JSON.stringify(await ignition.flush()));}
  catch{console.warn('Ignition shadow commit unconfirmed; A/B already persisted');}
  try{if(m1Followup)console.log('M1 follow-up TiDB:',JSON.stringify(await m1Followup.flush()));}catch{console.warn('M1 follow-up unconfirmed; A/B already persisted');}
  console.log({analyzed:ok,failed:errors.length,events:events.length,
    institutionalRecords:institutionalRecords.length,shadowRecords:shadowRecords.length,timingObservations:timingObservations.length,timingAssets:latest.filter(x=>x.timingV1).length,
    pilotReceived:pilot.length,withMotors:latest.filter(x=>x.motorContext).length,pairs:events.filter(x=>x.model==='A_B').length});
}
main().catch(e=>{console.error(e.message);process.exitCode=1});