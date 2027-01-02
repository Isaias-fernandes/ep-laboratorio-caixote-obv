import assert from 'node:assert/strict';
import {PILOT,LAB,PRIORITY,GROUPS,planExpansion,auditCoverage} from './coverage-plan.mjs';
assert.equal(PILOT.length,10);
assert.equal(LAB.length,60);
assert.equal(new Set([...PILOT,...LAB]).size,70);
assert.equal(GROUPS.flat().length,60);
assert.equal(new Set(GROUPS.flat()).size,60);
assert.deepEqual(planExpansion().expansion,[]);
assert.deepEqual(planExpansion({mode:'MANUAL_FOUR'}).expansion,PRIORITY);
assert.throws(()=>planExpansion({mode:'ROTATE_TEN',slot:'2027-01-02T00:00:00.000Z'}));
const slots=Array.from({length:6},(_,i)=>new Date(Date.parse('2027-01-02T00:00:00Z')+i*300000).toISOString());
assert.equal(new Set(slots.flatMap(slot=>planExpansion({mode:'ROTATE_TEN',slot,capacityApproved:true}).expansion)).size,60);
const now=Date.parse('2027-01-02T01:00:00Z');
const coverage=auditCoverage([
  {symbol:'QNTUSDT',observedAt:'2027-01-02T00:59:00Z',status:'SIGNAL'},
  {symbol:'BTCUSDT',observedAt:'2027-01-02T00:00:00Z',status:'NO_SIGNAL'},
  {symbol:'ZECUSDT',observedAt:'2027-01-02T00:58:00Z',status:'INSUFFICIENT_DATA'},
  {symbol:'ETHUSDT',observedAt:'2027-01-02T01:01:00Z',status:'SIGNAL'}
],now);
assert.deepEqual(coverage.lab,{VALID:1,STALE:1,MISSING:57,INSUFFICIENT_DATA:1});
console.log('10 coverage assertions passed');
