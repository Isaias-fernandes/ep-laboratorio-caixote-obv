import test from 'node:test';
import assert from 'node:assert/strict';
import {trackExperiment} from '../automation/track-experiment.mjs';
test('snapshot first occurrence times at each complete horizon; old episode stays unknown',()=>{
 const t=Date.parse('2026-12-24T00:00:00Z'),ms=60000;
 const bars=Array.from({length:60},(_,i)=>({t:t+(i+1)*ms,o:100,h:i===2?110:101,l:i===4?90:99,c:i===0?100:101}));
 const e={status:'OPEN',entryTime:t,entry:100,side:'BUY'};
 trackExperiment(e,bars,ms,168*3600000,t+61*ms);
 assert.equal(e.fixedWindows[1].valid,true);
 assert.deepEqual(e.fixedWindows[1].excursionTiming,{mfeMinutes:3,maeMinutes:5,firstPositiveCloseMinutes:2});
 const old={status:'OPEN',entryTime:t,entry:100,side:'BUY',mfe:1,mae:-1,audit:{version:1,coverage:'COMPLETE',last:t+ms,observed:1,cells:{}}};
 trackExperiment(old,bars,ms,168*3600000,t+61*ms);
 assert.equal(old.fixedWindows[1].excursionTiming,undefined);
});
