/** Independent receipts for official five-motor observations, never executable orders. */
const M5=300000, M1=60000;
const iso=t=>new Date(t).toISOString();
const sources=new Set(['okx-spot-swap','binance-spot-usdm']);
const validBar=b=>!!b&&Number.isSafeInteger(b.t)&&b.t%M5===0&&['o','h','l','c','v'].every(k=>Number.isFinite(b[k]))&&b.l>0&&b.o>0&&b.c>0&&b.h>=Math.max(b.o,b.c)&&b.l<=Math.min(b.o,b.c)&&b.v>=0;
const knownTimes=x=>Number.isSafeInteger(x.marketReadStartedMs)&&x.marketReadStartedMs<=x.candleRequestStartedMs&&Number.isSafeInteger(x.observedMs)&&Number.isSafeInteger(x.candleRequestStartedMs)&&Number.isSafeInteger(x.candleReceivedMs)&&x.candleRequestStartedMs<=x.candleReceivedMs&&x.candleReceivedMs<=x.observedMs;
const closedAtFetch=(bar,x)=>bar.t+M5<=x.marketReadStartedMs&&bar.t+M5<=x.candleReceivedMs&&(x.source==='okx-spot-swap'?x.confirmedTimes?.includes(bar.t):true);
const candleFields=b=>({open:b.o,high:b.h,low:b.l,close:b.c,volume:b.v});
function metaOK(x){
 return /^[A-Z0-9]{2,20}$/.test(x.symbol)&&sources.has(x.source)&&knownTimes(x);
}
function base(pattern,id,x,candle,direction,score,data){
 return {id,symbol:x.symbol,interval:'5m',direction,score,status:'OBSERVATION',pattern,candle_time:iso(candle.t),created_at:iso(x.observedMs),updated_at:iso(x.observedMs),data};
}
/** Correlate only official workflow_dispatch input with the receipt's real observation.
 * Missing/invalid metadata never suppresses a valid observation or changes its identity.
 */
export function pilotDispatchProvenance({slot,runId,eventName,workflowKey='five-motors'},observedMs){
 const t=typeof slot==='string'?Date.parse(slot):NaN;
 if(eventName!=='workflow_dispatch'||workflowKey!=='five-motors'||!Number.isSafeInteger(t)||t%M5!==0||iso(t)!==slot||
    !Number.isSafeInteger(observedMs)||observedMs<t||typeof runId!=='string'||!/^\d{1,20}$/.test(runId))return null;
 return {workflowKey,dispatchSlot:slot,workflowRunId:runId,runName:`EP_PILOT_V2 five-motors ${slot}`};
}
/** Build only an actual observation, with explicit forming snapshot vs closed reference. */
export function buildFiveMotorReceipt(x,official){
 const b=x.candles?.at(-1);
 if(!metaOK(x)||!validBar(b)||b.t>x.candleReceivedMs||x.observedMs-b.t>600000||
    official?.pattern!=='EP_ANALITICO_5_MOTORES'||official.symbol!==x.symbol||
    official.candle_time!==iso(b.t)||official.id!==`ep-tidb-motors:${x.symbol}:${iso(b.t)}`||
    !['BUY','SELL'].includes(official.direction)||!Number.isFinite(official.score)||!Number.isFinite(x.officialTickerPrice)||x.officialTickerPrice<=0)return null;
 const pattern='EP_FIVE_MOTOR_RECEIPT_V1',confirmed=!!closedAtFetch(b,x);
 const dispatch=x.pilotDispatch?pilotDispatchProvenance(x.pilotDispatch,x.observedMs):null;
 const nextM5=Math.floor(x.observedMs/M5)*M5+M5,nextM1=Math.floor(x.observedMs/M1)*M1+M1;
 return base(pattern,`ep-five-receipt-v1:${official.id}:${official.direction}`,x,b,official.direction,official.score,{
   receiptVersion:pattern,officialSignalId:official.id,officialStatus:official.status,officialScore:official.score,fingerprint:official.data?.fingerprint??null,observedAt:iso(x.observedMs),firstObservation:true,observationScope:'FIRST_RECEIPT_AFTER_DEPLOYMENT',
   candleOpenAt:iso(b.t),candleCloseAt:iso(b.t+M5),candleWasClosedAtObservation:b.t+M5<=x.observedMs,candleConfirmedAtAcquisition:confirmed,
   marketReadStartedAt:iso(x.marketReadStartedMs),candleRequestStartedAt:iso(x.candleRequestStartedMs),candleReceivedAt:iso(x.candleReceivedMs),
   source:x.source,priceInstrument:'SPOT',derivativeContextInstrument:x.source==='okx-spot-swap'?'USDT_SWAP':'USD_M_PERPETUAL',
   referencePrice:b.c,referenceType:confirmed?'SIGNAL_CANDLE_CLOSE_REFERENCE':'SIGNAL_CANDLE_LAST_PRICE_SNAPSHOT_REFERENCE',
   officialTickerPrice:x.officialTickerPrice,referenceCandle:candleFields(b),
   ...(dispatch?{pilotDispatch:dispatch}:{}),entryStatus:'PENDING_SAME_SOURCE_CLOSED_CANDLE',prospectiveEntryNotBeforeM1:iso(nextM1),prospectiveEntryNotBeforeM5:iso(nextM5),noRealOrders:true
 });
}
/** Source-scoped archive. Known watermark advances strictly in chronological order;
 * unknown watermark retains the original six-bar bootstrap without historical claims. */
export function buildFiveMotorCandles(x,archiveAfter=null){
 if(!metaOK(x)||!Array.isArray(x.candles)||!x.candles.length)return [];
 const closed=x.candles.filter(b=>validBar(b)&&closedAtFetch(b,x));
 const after=typeof archiveAfter==='string'?Date.parse(archiveAfter):NaN;
 const usable=Number.isSafeInteger(after)&&after%M5===0&&new Date(after).toISOString()===archiveAfter&&after<=x.marketReadStartedMs;
 const selected=usable?closed.filter(b=>b.t>after).slice(0,220):closed.slice(-6);
 if(!selected.length||selected.some((b,i)=>i>0&&b.t!==selected[i-1].t+M5))return [];
 const pattern='EP_FIVE_MOTOR_CANDLE_V1';
 return selected.map(b=>base(pattern,`ep-five-candle-v1:${x.source}:${x.symbol}:${iso(b.t)}`,x,b,'UNKNOWN',0,{
   receiptVersion:pattern,source:x.source,priceInstrument:'SPOT',candleConfirmedAtAcquisition:true,candleOpenAt:iso(b.t),candleCloseAt:iso(b.t+M5),observedAt:iso(x.observedMs),
   marketReadStartedAt:iso(x.marketReadStartedMs),candleRequestStartedAt:iso(x.candleRequestStartedMs),candleReceivedAt:iso(x.candleReceivedMs),...candleFields(b),noRealOrders:true
 }));
}
