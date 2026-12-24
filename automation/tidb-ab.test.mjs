import test from 'node:test';
import assert from 'node:assert/strict';
import {confirm,update,persist,resume,motorContext} from './tidb-ab.mjs';
const event=(model,t,side='BUY')=>({symbol:'BTCUSDT',model,side,entryTime:t,entry:100,score:80,status:'OPEN',ruleVersion:'v',id:model+t});
test('confirmação única no B mais recente após A compatível',()=>{
  const a=[event('A',0),event('A',60000),event('B',120000)];
  confirm(a);confirm(a);assert.equal(a.length,4);assert.equal(a[3].leadMinutes,1);
  assert.equal(a[3].entryTime,120000);assert.equal(a[3].aId,'A60000');
});
test('sem par fora de prazo ou invertido',()=>{
  const a=[event('A',120000),event('B',0),event('B',180000,'SELL'),event('B',90000000)];
  confirm(a);assert.equal(a.length,4);
});
test('MFE e MAE por lado, sem usar candle de entrada nem candle aberto',()=>{
  for(const side of ['BUY','SELL']){
    const e=event('A',0,side);
    update(e,[[0,120,70],[60000,101,95],[120000,104,99],[180000,120,70]].map(([t,h,l])=>({t,h,l,o:100,c:100})),180000);
    assert.deepEqual([e.minutesToMfe,e.minutesToMae],side==='BUY'?[2,1]:[1,2]);
    assert.equal(e.audit.observed,2);
  }
});
test('contexto rejeita futuro, atrasado ou outro ativo',()=>{
  const row={symbol:'X',updatedAt:'2026-12-24T10:00Z'};
  const p={symbol:'X',status:'SIGNAL',checked_at:'2026-12-24T09:55Z'};
  assert.ok(motorContext(p,row));assert.equal(motorContext({...p,symbol:'Y'},row),null);
  for(const h of ['10:01','09:20'])assert.equal(motorContext({...p,checked_at:'2026-12-24T'+h+'Z'},row),null);
});
test('retoma por cursor e rejeita recibo incompleto',async()=>{
  const rows=[];
  await persist(Array.from({length:101},(_,i)=>event('A',i)),[],async(_,b)=>{
    rows.push(...b.signals.map(s=>({signal_id:s.id,pattern:s.pattern,payload:s.data})));
    return {storedSignals:b.signals.length};
  });
  const data=await resume(async()=>({rows:rows.splice(0,100)}));assert.equal(data.events.length,101);
  await assert.rejects(persist(data.events,[],async()=>({storedSignals:0})));
});
