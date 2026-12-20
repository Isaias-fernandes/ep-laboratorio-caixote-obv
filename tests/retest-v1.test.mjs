import test from 'node:test';
import assert from 'node:assert/strict';
import {touch,decide,estimate,track,label,scan,record,regimes} from '../automation/retest-v1.mjs';
const bars=Array.from({length:900},(_,i)=>({t:i*60000,o:99,c:99,h:100,l:98,v:100,q:100,tq:45}));
bars[791]={...bars[791],h:106,c:104};
bars[800]={...bars[800],h:107,c:104,o:105};
const a=bars.slice(521,801);
test('separate attacks, reject consecutive touches, mirror support',()=>{
 const t=touch(a,1);assert.equal(t.level,106);
 assert.equal(touch(a.map(b=>({...b,o:200-b.o,h:200-b.l,l:200-b.h,c:200-b.c})), -1).level,94);
 assert.equal(touch([...a.slice(0,-2),a.at(-1),a.at(-1)],1),undefined);
 const x=decide(a,1,t);assert.equal(x.fake,true);
 assert.equal(Object.keys(x.profiles).length,3);
 for(const p of Object.values(x.profiles))assert.deepEqual(Object.keys(p.votes),['A','B','C','D']);
});
test('no future leakage, immutable event key and separate outcomes',()=>{
 const btc=regimes(bars), all=scan('X',bars,btc,60000,180),past=scan('X',bars.slice(0,801),btc,60000,180);
 const get=arr=>arr.find(e=>e.t===800*60000&&e.d===1);
 assert.deepEqual(get(all).decision,get(past).decision);
 const x=record(get(all),all,'1m',60000,1e9),y=record(get(past),past,'1m',60000,1e9);
 assert.equal(x.id,y.id);assert.ok(x.data.paths);assert.equal(y.data.paths,null);
 assert.equal(x.direction,y.direction);assert.equal(x.data.regime,'RANGE');
});
test('ambiguous intrabar, opposite sides and neutral outcome',()=>{
 const p=track([{h:104,l:97},{h:107,l:100}],100,1);
 assert.equal(p.order[3],'AMBIGUOUS');assert.equal(p.order[5],'STOP');
 assert.equal(track([{h:101,l:96}],100,-1).order[3],'TARGET');
 assert.equal(label([{c:101}],100,1,1),0);assert.equal(label([{c:97}],100,1,-1),1);
});
test('neighbors must have ended before entry, same regime and side',()=>{
 const e={d:1,t:100,regime:'DOWN',features:[0]},p=Array.from({length:30},()=>({...e,t:60,y:-1}));
 assert.equal(estimate(p.slice(1),e,1).probabilities,null);
 assert.equal(estimate([...p,{...e,t:80,y:1},{...e,t:60,regime:'UP',y:1}],e,1).probabilities.reject,1);
});
