import {appendFileSync} from "node:fs";
import {SYMBOLS} from '../market-universe.mjs';
import {contiguous} from '../lab-signal-engine.mjs';
import {fetchClosedCandles} from './market-candles.mjs';
import {scan,regimes,record} from './retest-v1.mjs';
const token=process.env.EP_SIGNAL_INGEST_TOKEN;
if(!token)throw Error('Missing ingest configuration');
const now=Date.now(),observedAt=new Date(now).toISOString();
const api='https://ep-whale-api.isaiasf59.workers.dev/ingest/h1';
async function send(signals){
 const body=JSON.stringify({source:'ep-lab-h1-v1',observedAt,candles:[],signals});
 if(Buffer.byteLength(body)>850000)throw Error('Oversize batch');
 for(let n=0;n<3;n++){
  try{
   const res=await fetch(api,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body,signal:AbortSignal.timeout(40000)});
   if(!res.ok)throw Error('Ingest HTTP '+res.status);
   const r=await res.json();
   if(r.ok&&r.storedSignals===signals.length)return;
   throw Error('Missing receipt');
  }catch(e){if(n===2)throw e;await new Promise(r=>setTimeout(r,2000*(n+1)))}
 }
}
let failed=false;
for(const [interval,min] of Object.entries({'1m':1,'5m':5,'15m':15,'30m':30,'1h':60})){
 try{
 const ms=min*60000,width=Math.ceil(180/min),series=new Map();
 for(let i=0;i<SYMBOLS.length;i+=5){
  await Promise.all(SYMBOLS.slice(i,i+5).map(async symbol=>{
   try{
    const rows=await fetchClosedCandles(symbol,interval,900,now,ms);
    if(rows.length<280+96+width+300||!contiguous(rows,ms))throw Error('Incomplete series');
    series.set(symbol,rows);
   }catch(e){console.warn(interval,symbol,e.message)}
  }));
  await new Promise(r=>setTimeout(r,450));
 }
 if(!series.has('BTCUSDT'))throw Error('BTC reference unavailable');
 const btc=regimes(series.get('BTCUSDT'));
 const pool=SYMBOLS.flatMap(s=>series.has(s)?scan(s,series.get(s),btc,ms,width):[]);
 const rows=pool.filter(e=>e.age<width||e.paths).map(e=>record(e,pool,interval,ms,now));
 const evaluated=rows.filter(r=>r.data.paths),live=rows.filter(r=>!r.data.paths);
 for(let i=0;i<rows.length;i+=80)await send(rows.slice(i,i+80));
 console.log(JSON.stringify({interval,assets:series.size,missing:SYMBOLS.filter(s=>!series.has(s)),acknowledged:rows.length,observations:live.length,abstained:live.filter(x=>x.direction==='NO_SIGNAL').length,evaluated:evaluated.length,estimates:rows.filter(r=>r.data.estimate.probabilities).length}));
 if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,report(interval,evaluated,series.size));
 if(series.size<SYMBOLS.length)failed=true;
 }catch(e){console.error(interval,e.message);failed=true}
}
if(failed)process.exitCode=1;

function report(interval,rows,count){
 let s='\n## '+interval+' · '+count+' de '+SYMBOLS.length+' pares\n\n';
 s+='Janela móvel de 3 horas de encerramentos após 96 velas. Pode repetir casos entre execuções. Alvo de 3% e stop de 2%, sem custos. Oportunidade perdida usa a direção observada depois do alerta e serve apenas para diagnóstico.\n\n';
 s+='|Regime BTC|Perfil|Teste|Sinais|Alvo antes|Stop antes|Mesma vela|Sem desfecho|Abstenções|Oportunidades perdidas|\n|---|---|---|---:|---:|---:|---:|---:|---:|---:|\n';
 for(const regime of ['UP','DOWN','RANGE']){
  const cohort=rows.filter(r=>r.data.regime===regime);
  if(!cohort.length)continue;
  for(const profile of ['fast','balanced','slow','combined']){
   for(const arm of profile==='combined'?['consensus']:['A','B','C','D']){
    const n={STOP:0,TARGET:0,AMBIGUOUS:0,OPEN:0,skip:0,miss:0};
    for(const {data} of cohort){
     const choice=profile==='combined'?data.decision.side:data.decision.profiles[profile].votes[arm];
     if(!choice){
      n.skip++;
      if(data.outcome24&&data.paths[data.outcome24>0?'break':'reject'].order[3]==='TARGET')n.miss++;
     }else n[data.paths[choice>0?'break':'reject'].order[3]]++;
    }
    s+='|'+[regime,profile,arm,cohort.length-n.skip,n.TARGET,n.STOP,n.AMBIGUOUS,n.OPEN,n.skip,n.miss].join('|')+'|\n';
   }
  }
 }
 return s;
}
