import {backtestOscillators} from './backtest-oscillator-anticipation.mjs';
import {writeFileSync} from 'node:fs';
const assets=['BTC','ETH','SOL','BNB','XRP','ADA','DOGE','AVAX','LINK','DOT','LTC','BCH','TRX','UNI','AAVE','SUI','NEAR','APT','ARB','OP','XLM','HBAR','PEPE','ETC','ATOM','TIA','XTZ','LDO','SEI','FIL','INJ','RUNE','ALGO','FET','GALA','SAND','MANA','CRV','DYDX','JUP','WIF','BONK','SHIB','GRT','STX','IMX','RENDER','THETA','VET','ZEC','JTO','W','STRK'];
const periods={1:'1m',5:'5m',15:'15m',30:'30m',60:'1h'};
const now=Date.now(),summary=[],errors=[];
for(const asset of assets)for(const [m,interval] of Object.entries(periods)){
 try{const q=new URLSearchParams({symbol:asset+'USDT',interval,limit:'1000'});let data;
 for(const base of ['https://data-api.binance.vision','https://api.binance.com']){try{const res=await fetch(base+'/api/v3/klines?'+q,{signal:AbortSignal.timeout(15000)});if(res.ok){data=await res.json();break;}}catch{}}
 if(!Array.isArray(data)||data.length<52)throw Error('insufficient candles');
 const candles=data.map(x=>({t:+x[0],high:+x[2],low:+x[3],close:+x[4]}));
 const rows=backtestOscillators(candles,{minutes:+m,now});const groups={};
 for(const row of rows)for(const cell of row.matrix){const key=[row.variant,row.direction,cell.stop,cell.target].join('|');const g=groups[key]??={signals:0,counts:{},mae:0,mfe:0};g.signals++;g.counts[cell.status]=(g.counts[cell.status]||0)+1;g.mae+=cell.mae;g.mfe+=cell.mfe;}
 summary.push({asset,minutes:+m,first:candles[0].t,last:candles.at(-1).t,candles:candles.length,signals:rows.length,groups});console.log(asset,interval,rows.length);
 }catch(e){errors.push({asset,interval,error:e.message});}
}
writeFileSync('oscillator-backtest-report.json',JSON.stringify({generatedAt:new Date().toISOString(),scope:'recent 1000 candles per asset and period; not full 2024–2026',summary,errors},null,2));console.log('Completed',summary.length,'errors',errors.length);if(!summary.length)process.exitCode=1;
