import test from 'node:test';import assert from 'node:assert/strict';import {anticipate,PERIODS} from '../automation/oscillator-anticipation.mjs';
test('buy reversal votes independently and together',()=>{let a=anticipate({rsi:31,cci:-110,k:21,d:25,j:13},{rsi:28,cci:-150,k:18,d:25,j:4});assert.equal(a.length,5);assert.ok(a.every(x=>x.direction==='BUY'));});
test('sell reversal votes independently and together',()=>{let a=anticipate({rsi:69,cci:110,k:79,d:75,j:87},{rsi:72,cci:150,k:82,d:75,j:96});assert.equal(a.length,5);assert.ok(a.every(x=>x.direction==='SELL'));});
test('no reversal or missing inputs yields no candidate',()=>{assert.deepEqual(anticipate({rsi:20},{}),[]);let a={rsi:50,cci:0,k:50,d:50,j:50};assert.deepEqual(anticipate(a,a),[]);assert.deepEqual(PERIODS,[1,5,15,30,60]);});
