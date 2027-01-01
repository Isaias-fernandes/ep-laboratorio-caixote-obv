// Reuse already fetched, closed A/B candles; no extra market requests.
const GROUPS=[['HYPEUSDT','WLFIUSDT','TRUMPUSDT','JTOUSDT'],['JASMYUSDT','LITUSDT','OKBUSDT','REUSDT'],['WUSDT','STRKUSDT']];
const SOURCE={BINANCE_DATA:'binance-spot-usdm',BINANCE:'binance-spot-usdm',OKX:'okx-spot-swap'};
const time=t=>Date.parse(t),iso=t=>new Date(t).toISOString();
export function groupFor(now){return GROUPS[Math.floor(now/(15*60000))%GROUPS.length].slice()}
export function selectM1(row,minutes){
 const provider=row?.sources?.['1m'],source=SOURCE[provider],observed=time(row?.updatedAt),candles=new Map((row?.m1??[]).map(b=>[b.t,b]));
 if(!source||!Number.isFinite(observed))return [];
 return minutes.filter(m=>m.symbol===row.symbol&&m.source===source).flatMap(m=>{
  const b=candles.get(time(m.openAt));if(!b||b.t+60000>observed||![b.o,b.h,b.l,b.c,b.v].every(Number.isFinite)||b.l<=0||b.h<Math.max(b.o,b.c)||b.l>Math.min(b.o,b.c)||b.v<0)return [];
  return [{symbol:row.symbol,source,provider,priceInstrument:'SPOT',resolutionMinutes:1,closed:true,noRealOrders:true,receiptId:m.receiptId,openAt:iso(b.t),closeAt:iso(b.t+60000),acquiredAt:row.updatedAt,open:b.o,high:b.h,low:b.l,close:b.c,volume:b.v}];
 });
}
export function createM1Followup({enabled=process.env.EP_FIVE_FOLLOWUP_M1_CAPTURE==='1',token=process.env.EP_SIGNAL_INGEST_TOKEN,worker='https://ep-whale-api.isaiasf59.workers.dev',fetcher=fetch,clock=Date.now}={}){
 let minutes=[],pending=[],planStatus='OFF';
 async function post(path,body,ms){
  const r=await fetcher(worker+'/ingest/five-followup/'+path,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(ms)});
  if(!r.ok)throw Error('HTTP '+r.status);
  const x=await r.json();if(x.ok!==true||x.storage!=='TiDB')throw Error('invalid ACK');return x;
 }
 return {
  async start(){
   if(!enabled||!token)return {status:'OFF'};
   try{const x=await post('m1-plan',{symbols:groupFor(clock())},12000);
    if(!Array.isArray(x.minutes)||x.minutes.length>480||x.requested!==x.minutes.length)throw Error('invalid plan');
    minutes=x.minutes;planStatus='READY';return {status:planStatus,requested:minutes.length};
   }catch{planStatus='UNAVAILABLE';return {status:planStatus}}
  },
  observe(row){if(planStatus==='READY')pending.push(...selectM1(row,minutes));},
  async flush(){
   if(planStatus!=='READY')return {status:planStatus,acknowledged:0};
   const deadline=clock()+40000;let ack=0,inserted=0;
   try{
    for(let i=0;i<pending.length;i+=60){
     const remaining=deadline-clock();if(remaining<6000)break;
     const batch=pending.slice(i,i+60),x=await post('m1-commit',{bars:batch},Math.min(12000,remaining));
     if(x.acknowledged!==batch.length||!Number.isInteger(x.inserted)||x.inserted<0||x.inserted>x.acknowledged)throw Error('invalid ACK');
     ack+=x.acknowledged;inserted+=x.inserted;
    }
   }catch{return {status:'PARTIAL',requested:minutes.length,available:pending.length,acknowledged:ack,inserted}}
   return {status:ack===minutes.length?'COMPLETE':'PARTIAL',requested:minutes.length,available:pending.length,acknowledged:ack,inserted,unavailable:minutes.length-pending.length};
  }
 };
}
