import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('pilot universe excludes retired assets and preserves replacements',()=>{
 const source=readFileSync(new URL('../automation/collect-tidb-five-motors.mts',import.meta.url),'utf8');
 const line=source.match(/const assets = \[([^\]]+)\]/)?.[1];
 assert.ok(line);
 const assets=[...line.matchAll(/'([^']+)'/g)].map(m=>m[1]);
 assert.equal(assets.length,10); assert.equal(new Set(assets).size,10);
 for(const a of ['USDC','RLUSD','XAUT','USDG']) assert.ok(!assets.includes(a),a+' retired');
 for(const a of ['JTO','W','STRK']) assert.ok(assets.includes(a),a+' missing');
});
