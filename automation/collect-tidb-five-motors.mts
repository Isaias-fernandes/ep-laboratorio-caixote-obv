// Official EP server motor formulas, copied without threshold changes.
import {buildFiveMotorReceipt,buildFiveMotorCandles} from "./five-motor-receipt-v1.mjs";
import {sendFollowupObservations} from "./five-followup-observations.mjs";

const avg = (a:number[]) => a.length ? a.reduce((s,x)=>s+x,0)/a.length : 0;
const clamp = (n:number,a:number,b:number) => Math.max(a,Math.min(b,n));

const ema = (v:number[],p:number) => {
  if (!v.length) return [];
  const k = 2/(p+1), out = [v[0]];
  for (let i=1;i<v.length;i++) out.push(v[i]*k + out[i-1]*(1-k));
  return out;
};

const rsi = (v:number[],p=7) => {
  if (v.length<=p) return 50;
  let g=0,l=0;
  for(let i=1;i<=p;i++){
    const d=v[i]-v[i-1];
    d>=0 ? g+=d : l-=d;
  }
  let ag=g/p, al=l/p;
  for(let i=p+1;i<v.length;i++){
    const d=v[i]-v[i-1];
    ag=(ag*(p-1)+Math.max(d,0))/p;
    al=(al*(p-1)+Math.max(-d,0))/p;
  }
  return al ? 100-100/(1+ag/al) : 100;
};

const cci = (c:any[],p=14) => {
  const t=c.map(x=>(x.h+x.l+x.c)/3).slice(-p);
  const m=avg(t), d=avg(t.map(x=>Math.abs(x-m)));
  return d ? (t.at(-1)-m)/(.015*d) : 0;
};

const vwap = (c:any[]) => {
  let pv=0,v=0;
  c.forEach(x=>{
    const tp=(x.h+x.l+x.c)/3;
    pv+=tp*x.v;
    v+=x.v;
  });
  return pv/(v||1);
};

const macd = (v:number[]) => {
  const a=ema(v,20), b=ema(v,30);
  const line=v.map((_,i)=>(a[i]??0)-(b[i]??0));
  const sig=ema(line,60);
  return (line.at(-1)??0)-(sig.at(-1)??0);
};

const pct = (a:number,b:number) => a ? ((b-a)/a)*100 : 0;

function score(x:any){
  let bull=0,bear=0;
  const add=(w:number,d:number)=>d>0?bull+=w:d<0?bear+=w:0;
  add(25,x.flow);
  if(Math.abs(x.flow)<.03){bull-=3;bear-=3}
  if(x.oiChange>.35)add(20,x.change);
  else if(x.oiChange<-.35)add(8,-x.change);
  if(x.vol>=1.5)add(15,x.flow);
  else if(x.vol<.8){bull-=4;bear-=4}
  add(15,x.price-x.vwap);
  add(6,x.macd);
  if(x.rsi>52&&x.rsi<80)add(2,1);
  if(x.rsi<48&&x.rsi>20)add(2,-1);
  if(x.cci>100)add(2,1);
  if(x.cci<-100)add(2,-1);
  if(x.funding>.08)add(5,-1);
  else if(x.funding<-.08)add(5,1);
  if(x.book>.08)add(8,1);
  if(x.book<-.08)add(8,-1);
  if(x.change>.4&&x.flow<-.04)bear+=12;
  if(x.change<-.4&&x.flow>.04)bull+=12;
  bull=clamp(Math.round(bull),0,100);
  bear=clamp(Math.round(bear),0,100);
  return {dir:bull>=bear?'BUY':'SELL',score:Math.max(bull,bear)};
}

function structure(c:any[],dir:string){
  if(c.length<25)return false;
  const last=c.at(-1);
  const prev=c.slice(-21,-1);
  const hi=Math.max(...prev.map(x=>x.h));
  const lo=Math.min(...prev.map(x=>x.l));
  const recent=c.slice(-8);
  const sl=(recent.at(-1).c-recent[0].c)/(recent[0].c||1);
  return dir==='BUY'
    ? (last.c>hi || (sl>0&&recent.at(-1).h>recent[0].h&&recent.at(-1).l>recent[0].l))
    : (last.c<lo || (sl<0&&recent.at(-1).l<recent[0].l&&recent.at(-1).h<recent[0].h));
}

function motorFingerprint(x:any,dir:string,sc:number){
  const technical=(dir==='BUY'
    ? x.macd>0&&x.price>x.vwap&&x.rsi>=50
    : x.macd<0&&x.price<x.vwap&&x.rsi<=50) && sc>=70;

  const st=structure(x.candles,dir);
  const buyFlow=(x.flow>.02?1:0)+(x.book>.04?1:0)+(x.oiChange>.2&&x.change>0?1:0)+(x.vol>=1.2?1:0);
  const sellFlow=(x.flow<-.02?1:0)+(x.book<-.04?1:0)+(x.oiChange>.2&&x.change<0?1:0)+(x.vol>=1.2?1:0);
  const flow=dir==='BUY'?buyFlow>=2:sellFlow>=2;

  const close=x.candles.map((z:any)=>z.c);
  const m21=avg(close.slice(-21));
  const volatility=dir==='BUY'?x.price>m21:x.price<m21;

  const w=close.slice(-20);
  const mid=avg(w);
  const sd=Math.sqrt(avg(w.map((n:number)=>(n-mid)**2)));
  const squeeze=dir==='BUY'?x.price>mid+2*sd:x.price<mid-2*sd;

  const list=[
    {id:'technical',name:'Técnico principal',ok:technical,strength:clamp(Math.round(sc),0,100)},
    {id:'structure',name:'Estrutura / microtendência',ok:st,strength:st?100:0},
    {id:'volatility',name:'Volatilidade / Supersinal',ok:volatility,strength:volatility?100:0},
    {id:'squeeze',name:'Bollinger / Keltner',ok:squeeze,strength:squeeze?100:0},
    {id:'flow',name:'Volume / fluxo',ok:flow,strength:clamp((dir==='BUY'?buyFlow:sellFlow)*25,0,100)}
  ];

  const active=list.filter(m=>m.ok).map(m=>m.id);
  return {
    count:active.length,
    active,
    list,
    signature:list.map(m=>m.ok?'1':'0').join(''),
    direction:dir
  };
}

const spotBase = 'https://data-api.binance.vision';
const futuresBase = 'https://fapi.binance.com';
const worker = 'https://ep-whale-api.isaiasf59.workers.dev';
const assets = ['HYPE','WLFI','TRUMP','JTO','JASMY','LIT','OKB','RE','W','STRK'];
const observedAt = new Date().toISOString();
const token = process.env.EP_SIGNAL_INGEST_TOKEN;
if (!token) throw Error('Missing TiDB ingest token');

// Reserve time within the four-minute runner limit for ingestion and shutdown.
const marketDeadline = AbortSignal.timeout(170000);
async function json(url: string, options: RequestInit = {}) {
  let reply = await fetch(url, { ...options, signal: options.method === 'POST' ? AbortSignal.timeout(15000) : AbortSignal.any([marketDeadline, AbortSignal.timeout(15000)]) });
  if ([429, 502, 503, 504].includes(reply.status)) {
    const delay = Number(reply.headers.get('retry-after') || 1);
    if (Number.isFinite(delay) && delay >= 0 && delay <= 5) {
      await reply.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, Math.max(1, delay) * 1000));
      reply = await fetch(url, { ...options, signal: options.method === 'POST' ? AbortSignal.timeout(15000) : AbortSignal.any([marketDeadline, AbortSignal.timeout(15000)]) });
    }
  }
  if (!reply.ok) throw Error(`HTTP ${reply.status} on ${new URL(url).pathname}`);
  return reply.json();
}

const okxAssets = new Set(['LIT', 'OKB', 'RE', 'JTO', 'JASMY', 'W', 'STRK']);

async function captureCandles(request:()=>Promise<any>) {
  const candleRequestStartedMs=Date.now();
  const value=await request();
  return {value,candleRequestStartedMs,candleReceivedMs:Date.now()};
}
async function binanceInputs(symbol: string) {
  const [capture,...rest]=await Promise.all([
    captureCandles(()=>json(`${spotBase}/api/v3/klines?symbol=${symbol}&interval=5m&limit=220`)),
    json(`${spotBase}/api/v3/ticker/24hr?symbol=${symbol}`),
    json(`${spotBase}/api/v3/depth?symbol=${symbol}&limit=100`),
    json(`${futuresBase}/fapi/v1/premiumIndex?symbol=${symbol}`),
    json(`${futuresBase}/futures/data/openInterestHist?symbol=${symbol}&period=5m&limit=30`),
  ]);
  return [capture.value,...rest,capture];
}

async function okx(path: string) {
  const payload = await json('https://www.okx.com' + path);
  if (payload.code !== '0' || !Array.isArray(payload.data) || !payload.data.length) {
    throw Error('OKX data unavailable on ' + path.split('?')[0]);
  }
  return payload.data;
}

async function okxInputs(asset: string) {
  const spot = asset + '-USDT';
  const swap = spot + '-SWAP';
  const [capture, [ticker], [book], [funding], interest] = await Promise.all([
    captureCandles(()=>okx(`/api/v5/market/candles?instId=${spot}&bar=5m&limit=220`)),
    okx(`/api/v5/market/ticker?instId=${spot}`),
    okx(`/api/v5/market/books?instId=${spot}&sz=100`),
    okx(`/api/v5/public/funding-rate?instId=${swap}`),
    okx(`/api/v5/rubik/stat/contracts/open-interest-history?instId=${swap}&period=5m&limit=30`),
  ]);
  const raw=capture.value;
  const confirmedTimes=raw.filter(row=>String(row[8])==="1").map(row=>Number(row[0]));
  const klines = raw.reverse().map(row => [...row.slice(0, 6), null, null, null, 0]);
  const start = Number(klines.at(-20)?.[0]);
  if (!start) throw Error('Incomplete OKX M5 history');
  const barsByTime = new Map(klines.slice(-20).map(row => [Number(row[0]), row]));
  const seen = new Set<string>();
  let cursor = '';
  let covered = false;
  for (let page = 0; page < 90; page++) {
    const trades = await okx(`/api/v5/market/history-trades?instId=${spot}&limit=100` +
      (cursor ? '&after=' + encodeURIComponent(cursor) : ''));
    for (const trade of trades) {
      const time = Number(trade.ts);
      const quantity = Number(trade.sz);
      if (!Number.isFinite(time) || !(quantity > 0) || !['buy', 'sell'].includes(trade.side)) {
        throw Error('Invalid OKX taker trade');
      }
      if (time < start) covered = true;
      const bar = barsByTime.get(Math.floor(time / 300000) * 300000);
      if (bar && trade.side === 'buy' && !seen.has(trade.tradeId)) bar[9] += quantity;
      seen.add(trade.tradeId);
    }
    if (covered) break;
    const next = trades.at(-1).tradeId;
    if (!next || next === cursor) break;
    cursor = next;
    await new Promise(resolve => setTimeout(resolve, 1600));
  }
  if (!covered) throw Error('Incomplete pair-level OKX taker trade history');
  if (klines.slice(-20).some(row => Number(row[9]) > Number(row[5]) * 1.001)) {
    throw Error('OKX candle and taker volume disagree');
  }

  const open24h = Number(ticker.open24h);
  const change = open24h > 0 ? (Number(ticker.last) / open24h - 1) * 100 : NaN;
  const oi = interest.map(row => ({ timestamp: row[0], sumOpenInterest: row[1] }))
    .sort((left, right) => Number(left.timestamp) - Number(right.timestamp));
  return [klines, { lastPrice: ticker.last, priceChangePercent: change },
    book, { lastFundingRate: funding.fundingRate }, oi,{...capture,confirmedTimes}];
}

async function evaluate(asset: string) {
  const symbol = asset + 'USDT';
  const primary = okxAssets.has(asset);
  try {
    return await evaluateVenue(asset, symbol, primary);
  } catch (error) {
    if (marketDeadline.aborted) throw error;
    console.warn(asset + ': fonte primária indisponível ou incompleta, verificando alternativa');
    return evaluateVenue(asset, symbol, !primary);
  }
}
async function evaluateVenue(asset: string, symbol: string, useOkx: boolean) {
  const marketReadStartedMs=Date.now();
  const inputs = useOkx ? await okxInputs(asset) : await binanceInputs(symbol);
  const observedMs=Date.now(); // actual receipt observation AFTER all inputs (including OKX trade pagination)
  const [klines, ticker, depth, funding, oi, capture] = inputs;
  if (!Array.isArray(klines) || klines.length !== 220 || !Array.isArray(oi) ||
      oi.length < 2 || !Array.isArray(depth.bids) || !depth.bids.length ||
      !Array.isArray(depth.asks) || !depth.asks.length) throw Error('Incomplete market data');
  const candles = klines.map(row => {
    const [t,o,h,l,c,v,tb] = [0,1,2,3,4,5,9].map(index => Number(row[index]));
    if (![t,o,h,l,c,v,tb].every(Number.isFinite) || l <= 0 || v < 0 || tb < 0) {
      throw Error('Invalid candle');
    }
    return {t,o,h,l,c,v,tb};
  });
  const last = candles.at(-1)!;
  if (Math.abs(Date.now() - last.t) > 600000 || candles.some((bar, index) =>
    index > 0 && bar.t - candles[index - 1].t !== 300000)) throw Error('Stale or discontinuous M5 data');

  const price = Number(ticker.lastPrice);
  const change = Number(ticker.priceChangePercent);
  const firstOi = Number(oi[0].sumOpenInterest);
  const lastOi = Number(oi.at(-1).sumOpenInterest);
  const fundingRate = funding.lastFundingRate;
  if (!(price > 0) || !Number.isFinite(change) || !(firstOi > 0) || !(lastOi > 0) ||
      typeof fundingRate !== 'string' || !fundingRate.trim() || !Number.isFinite(Number(fundingRate)) ||
      Math.abs(Date.now() - Number(oi.at(-1).timestamp)) > 900000) throw Error('Incomplete ticker or derivatives data');

  const bids = depth.bids.reduce((sum: number, row: string[]) => sum + Number(row[1]), 0);
  const asks = depth.asks.reduce((sum: number, row: string[]) => sum + Number(row[1]), 0);
  if (!(bids > 0) || !(asks > 0)) throw Error('Invalid order book');
  const recent = candles.slice(-20);
  const total = recent.reduce((sum, bar) => sum + bar.v, 0);
  if (!(total > 0)) throw Error('No taker trading volume');
  const close = candles.map(bar => bar.c);
  const volumeAverage = avg(candles.slice(-21, -1).map(bar => bar.v));
  const x = {
    candles, price, change, funding: Number(fundingRate) * 100,
    oiChange: (lastOi - firstOi) / firstOi * 100,
    book: (bids - asks) / (bids + asks),
    flow: recent.reduce((sum, bar) => sum + 2 * bar.tb - bar.v, 0) / total,
    vol: last.v / (volumeAverage || last.v || 1),
    rsi: rsi(close), cci: cci(candles), macd: macd(close), vwap: vwap(candles.slice(-80)),
  };
  const result = score(x);
  const fingerprint = motorFingerprint(x, result.dir, result.score);
  return { symbol, source: useOkx ? 'okx-spot-swap' : 'binance-spot-usdm', candleTime: new Date(last.t).toISOString(), fingerprint, result, receiptInput:{symbol,source:useOkx?"okx-spot-swap":"binance-spot-usdm",observedMs,marketReadStartedMs,candleRequestStartedMs:capture.candleRequestStartedMs,candleReceivedMs:capture.candleReceivedMs,confirmedTimes:capture.confirmedTimes,officialTickerPrice:price,candles} };
}

// Query only the actual provider chosen for each successful asset, not both
// potential venues; bounded lookup after market collection, before primary write.
async function readWatermarks(sourcePairs:string[]){
  if(!sourcePairs.length)return {} as Record<string,string|null>;
  try{
    const reply=await fetch(worker+'/ingest/five-motor-watermarks?pairs='+encodeURIComponent(sourcePairs.join(',')),{
      headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!reply.ok)throw Error('HTTP '+reply.status);
    const body=await reply.json();
    if(body.ok!==true||!body.watermarks||typeof body.watermarks!=='object')throw Error('invalid response');
    const result=Object.fromEntries(sourcePairs.filter(key=>Object.hasOwn(body.watermarks,key)).map(key=>[key,body.watermarks[key]]));
    console.log('TiDB source watermarks',Object.keys(result).length+'/'+sourcePairs.length,'known; existing',Object.values(result).filter(value=>typeof value==='string').length);
    if(Object.keys(result).length<sourcePairs.length)console.warn('Source watermark partial; bootstrap for remaining sources');
    return result as Record<string,string|null>;
  }catch(error){console.warn('Watermarks unavailable; six-bar bootstrap only:',String((error as Error).message).slice(0,100));return {} as Record<string,string|null>;}
}
// Stagger starts while allowing long trade history scans to overlap.
const results = await Promise.allSettled(assets.map(async (asset, index) => {
  await new Promise(resolve => setTimeout(resolve, index * 650));
  return evaluate(asset);
}));
const evaluations = results.map((item, index) => {
  const symbol = assets[index] + 'USDT';
  const value = item.status === 'fulfilled' ? item.value : undefined;
  return {
    id: 'ep-tidb-motors-current:' + symbol, symbol, interval: '5m',
    direction: value?.result.dir ?? 'UNKNOWN', score: value?.result.score ?? 0,
    status: value ? (value.fingerprint.count >= 2 ? 'SIGNAL' : 'NO_SIGNAL') : 'INSUFFICIENT_DATA',
    pattern: 'EP_ANALITICO_5_MOTORES_STATUS',
    candle_time: value?.candleTime ?? observedAt, created_at: observedAt, updated_at: observedAt,
    data: value ? { source: value.source, fingerprint: value.fingerprint } : {},
  };
});
const signals = results.flatMap((item, index) => {
  const asset = assets[index];
  if (item.status === 'rejected') {
    console.warn(`${asset}: dados insuficientes (${item.reason.message})`);
    return [];
  }
  const { symbol, source, candleTime, fingerprint, result } = item.value;
  console.log(`${symbol}: ${fingerprint.count}/5, ${result.dir}, score ${result.score}`);
  if (fingerprint.count < 2) return [];
  return [{
    id: `ep-tidb-motors:${symbol}:${candleTime}`,
    symbol, interval: '5m', direction: result.dir, score: result.score,
    status: fingerprint.count >= 4 ? 'CONFIRMED' : fingerprint.count === 3 ? 'STRONG' : 'INITIAL',
    pattern: 'EP_ANALITICO_5_MOTORES', candle_time: candleTime,
    created_at: observedAt, updated_at: observedAt,
    data: { source, fingerprint },
  }];
});

const officialBySymbol=new Map(signals.map(s=>[s.symbol,s]));
const observationReceipts=[], sourceCandles=[], catchupCandles=[];
const sourcePairs=results.flatMap(item=>item.status==='fulfilled'?[item.value.source+':'+item.value.symbol]:[]);
const watermarks=await readWatermarks(sourcePairs);
for(const item of results){
  if(item.status!=='fulfilled')continue;
  const input=item.value.receiptInput, official=officialBySymbol.get(item.value.symbol);
  const key=input.source+':'+input.symbol;
  const mark=watermarks[key]??null;
  const archive=buildFiveMotorCandles(input,mark);
  // If source history cannot reach watermark, preserve the gap explicitly in logs.
  if(mark&&archive.length&&Date.parse(archive[0].candle_time)>Date.parse(mark)+300000)
    console.warn('Source archive gap remains',key,mark,archive[0].candle_time);
  // Store the oldest new bars in the primary write so an interrupted catch-up
  // is resumable without jumping the watermark over an unacknowledged span.
  sourceCandles.push(...archive.slice(0,6));
  catchupCandles.push(...archive.slice(6));
  if(official){
    const birth=buildFiveMotorReceipt({...input,pilotDispatch:{slot:process.env.EP_PILOT_DISPATCH_SLOT,runId:process.env.GITHUB_RUN_ID,eventName:process.env.GITHUB_EVENT_NAME}},official);
    if(birth)observationReceipts.push(birth);else console.warn(item.value.symbol+": observation receipt provenance invalid; official signal retained");
  }
}
const records = [...evaluations, ...signals, ...observationReceipts, ...sourceCandles];
const receipt = await json(worker + '/ingest/h1', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
  body: JSON.stringify({ source: 'ep-lab-h1-v1', observedAt, candles: [], signals: records }),
});
if (!receipt.ok || receipt.storedSignals !== records.length) throw Error('Unexpected TiDB acknowledgement');
// Official signals have already been durably acknowledged. Catch-up is bounded
// by the original four-minute workflow, uses no extra market requests, and
// resumes from next cycle's watermark on error or deadline.
const archiveStop=Date.parse(observedAt)+215000;
let caughtUp=0;
for(let i=0;i<catchupCandles.length&&Date.now()+8000<archiveStop;i+=100){
  const page=catchupCandles.slice(i,i+100);
  try{
    const res=await fetch(worker+'/ingest/h1',{method:'POST',redirect:'error',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({source:'ep-lab-h1-v1',observedAt,candles:[],signals:page}),
      signal:AbortSignal.timeout(Math.min(10000,archiveStop-Date.now()))});
    if(!res.ok)throw Error('HTTP '+res.status);
    const ack=await res.json();if(ack.ok!==true||ack.storedSignals!==page.length)throw Error('invalid acknowledgement');
    caughtUp+=page.length;
  }catch(e){console.warn('Source archive catch-up incomplete',caughtUp+'/'+catchupCandles.length,String((e as Error).message).slice(0,100));break;}
}
console.log(`TiDB acknowledged ${signals.length} signals and ${evaluations.length} evaluations; ${results.filter(item => item.status === 'fulfilled').length}/10 evaluated; additional ${observationReceipts.length} observation receipts and ${sourceCandles.length+caughtUp} source candles`);
console.log('TiDB source archive catch-up',caughtUp+'/'+catchupCandles.length);


if (!results.some(item => item.status === 'fulfilled')) throw Error('No valid market evaluations, check market data sources');


// Isolated manual follow-up after the official acknowledgement; default OFF.
const followup=await sendFollowupObservations({results,enabled:process.env.EP_FOLLOWUP_ENABLED,eventName:process.env.GITHUB_EVENT_NAME,pilotSlot:process.env.EP_PILOT_DISPATCH_SLOT,token,worker,deadline:Date.parse(observedAt)+235000});
console.log('EP five-motor follow-up',JSON.stringify(followup));
