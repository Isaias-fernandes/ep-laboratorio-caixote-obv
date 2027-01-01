// Independent post-ACK observation. No additional market reads, no real orders.
export function makeFollowupObservations(results) {
 return results.flatMap(item=>{
  if(item.status!=='fulfilled')return [];
  const v=item.value,i=v.receiptInput;
  return [{producer:'SERVER_COLLECTOR',producerInstance:'five-motor-v1',source:v.source,priceInstrument:'SPOT',symbol:v.symbol,
   coverage:'COMPLETE',direction:v.result.dir,score:v.result.score,signature:v.fingerprint.signature,
   referencePrice:i.officialTickerPrice,observedAt:new Date(i.observedMs).toISOString(),candleOpenAt:v.candleTime,noRealOrders:true}];
 });
}
export async function sendFollowupObservations({results,enabled,eventName,pilotSlot,token,worker,deadline,fetcher=fetch,clock=Date.now}) {
 if(enabled!=='1'||eventName!=='workflow_dispatch'||pilotSlot)return {status:'OFF',acknowledged:0};
 const observations=makeFollowupObservations(results);
 if(!observations.length)return {status:'EMPTY',acknowledged:0};
 if(deadline-clock()<12000)return {status:'SKIPPED_DEADLINE',acknowledged:0};
 try{
  const res=await fetcher(worker+'/ingest/five-followup/observe',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({observations}),signal:AbortSignal.timeout(10000)});
  if(!res.ok)return {status:'HTTP_'+res.status,acknowledged:0};
  const b=await res.json();
  if(b.ok!==true||b.storage!=='TiDB'||!Array.isArray(b.acks)||b.acks.length!==observations.length||new Set(b.acks.map(x=>x.id)).size!==observations.length)return {status:'INVALID_ACK',acknowledged:0};
  return {status:'COMMITTED',acknowledged:b.acks.length,transitions:b.acks.reduce((n,x)=>n+x.events,0),replays:b.acks.filter(x=>x.replay).length};
 }catch{return {status:'UNAVAILABLE',acknowledged:0}}
}
