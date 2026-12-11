import {test} from 'node:test';
import assert from 'node:assert/strict';
import {trackExperiment} from '../automation/track-experiment.mjs';
test('parallel stops do not change original cells',()=>{
 const e={entry:100,entryTime:0,direction:'BUY'};
 trackExperiment(e,[{t:60000,o:100,h:104,l:98.5,c:103}],60000,120000,120000);
 assert.equal(e.audit.cells[3].outcome,'TARGET');
 assert.equal(e.audit.stopMatrix.cells['1:3'].outcome,'AMBIGUOUS');
 assert.equal(e.audit.stopMatrix.cells['2:3'].outcome,'TARGET');
 assert.equal(Object.keys(e.audit.stopMatrix.cells).length,20);
});
test('do not backfill old episodes',()=>{
 const e={entry:100,entryTime:0,direction:'SELL',audit:{version:1,observed:1,last:60000,coverage:'COMPLETE',cells:{}}};
 trackExperiment(e,[],60000,120000,120000);
 assert.equal(e.audit.stopMatrix,undefined);
});
