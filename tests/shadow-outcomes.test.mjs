import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateOutcomes} from '../automation/shadow-outcomes.mjs';
const base={entry:100,direction:'BUY',start:0,step:60000,horizon:120000};
test('targets resolve independently',()=>{
 const r=evaluateOutcomes({...base,candles:[{t:0,high:106,low:100},{t:60000,high:107,low:98}]});
 assert.deepEqual(r.map(x=>x.status),['TARGET','TARGET','STOP','STOP','STOP']);
});
test('same candle target and stop is ambiguous',()=>{
 assert.equal(evaluateOutcomes({...base,candles:[{t:0,high:104,low:98}]} )[0].status,'AMBIGUOUS');
});
test('sell and missing candle',()=>{
 const r=evaluateOutcomes({...base,direction:'SELL',candles:[{t:0,high:100,low:96}]});
 assert.equal(r[0].status,'TARGET');assert.equal(r[1].status,'INCOMPLETE');
});
test('complete horizon without hit',()=>{
 assert.equal(evaluateOutcomes({...base,candles:[{t:0,high:101,low:100},{t:60000,high:101,low:100}]} )[0].status,'TIMEOUT');
});
