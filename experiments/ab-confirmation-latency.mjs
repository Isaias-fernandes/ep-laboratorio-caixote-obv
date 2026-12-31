// Independent, read-only offline evaluator. No production imports, writes, or signals.
// Usage: supply only authorized TiDB read pages as a JSON array via stdin.
// node experiments/ab-confirmation-latency.mjs 2026-12-24T18:41:00.000Z 2026-12-31T18:41:00.000Z < pages.json
// Pages are a list of {rows:[...]} from /analytics/records?table=ep_lab_signal_log.
// Never commit pages or results. Document page offsets, gaps, and sampling scope separately.
// createdAt bounds are ISO UTC. This is a historical close simulation, not an execution simulation.
import {readFileSync} from 'node:fs';
function summarize(pages, since, until) {
  const flatten=pages.flatMap(p=>Array.isArray(p)?p:p.rows??[]);
  const byId=new Map();
  for(const r of flatten){
    if(r.pattern!=="EP_AB_A_B"||!r.signal_id)continue;
    const p=r.payload;
    if(!p||p.ruleVersion!=="models-ab-v4-coverage"||p.model!=="A_B"||!Number.isFinite(p.leadMinutes)||p.leadMinutes<0||p.createdAt<since||p.createdAt>=until||!["BUY","SELL"].includes(r.direction))continue;
    if(!byId.has(r.signal_id)||r.updated_at>=byId.get(r.signal_id).updated_at)byId.set(r.signal_id,r)
  }
  const all=[...byId.values()];
  const median=xs=>{const s=xs.slice().sort((a,b)=>a-b);return s.length?(s[(s.length-1)>>1]+s[s.length>>1])/2:null};
  const mean=xs=>xs.length?xs.reduce((s,x)=>s+x,0)/xs.length:null;
  const fresh=r=>{const b=r.payload.timingAtB?.byTimeframe?.["1m"];return b?.capture==="LATEST_AVAILABLE"&&b.lagMs>=0&&b.lagMs<=60000};
  function group(rows){
    const windows={};
    for(const h of [1,4,24]){
      const ww=rows.map(r=>r.payload.fixedWindows?.[h]).filter(w=>w?.valid===true&&w.costPct===0.2&&[w.mae,w.mfe,w.netPct].every(Number.isFinite));
      windows[h]={n:ww.length,maeMedian:median(ww.map(w=>Math.abs(w.mae))),mfeMedian:median(ww.map(w=>w.mfe)),netMean:mean(ww.map(w=>w.netPct))};
    }
    const audit=rows.filter(r=>r.payload.audit?.coverage==="COMPLETE").map(r=>r.payload.audit.cells?.["3"]?.outcome);
    return {n:rows.length,assets:new Set(rows.map(r=>r.symbol)).size,windows,target:audit.filter(x=>x==="TARGET").length,stop:audit.filter(x=>x==="STOP").length,auditOther:audit.filter(x=>!["TARGET","STOP"].includes(x)).length,auditExcluded:rows.length-audit.length};
  }
  let results=[];
  for(const dir of ["BUY","SELL"]){
    const rows=all.filter(r=>r.direction===dir);
    for(const [label,filter] of [["simultaneous",r=>r.payload.leadMinutes===0],["sequential_baseline",r=>r.payload.leadMinutes>0],...[15,30,60,120].map(n=>["le_"+n,r=>r.payload.leadMinutes>0&&r.payload.leadMinutes<=n])]){
      const groupRows=rows.filter(filter);results.push({direction:dir,label,all:group(groupRows),freshB:group(groupRows.filter(fresh))})
    }
  }
  return {n:all.length,assets:new Set(all.map(r=>r.symbol)).size,results,note:"Retrospective stored close simulation from B, not observed fill. Cumulative sequential cuts exclude simultaneous. Target/stop counts cover complete audit tracking, not fixed-window returns. Sample coverage is bounded by provided pages; report pages unavailable and no extrapolation."}
}
const [since,until]=process.argv.slice(2);
if(!since||!until||!Number.isFinite(Date.parse(since))||!Number.isFinite(Date.parse(until))||Date.parse(since)>=Date.parse(until))throw Error('Provide valid UTC since and until');
const pages=JSON.parse(readFileSync(0,'utf8'));
if(!Array.isArray(pages))throw Error('Expected JSON array of read-only pages');
console.log(JSON.stringify(summarize(pages,new Date(since).toISOString(),new Date(until).toISOString()),null,2));
