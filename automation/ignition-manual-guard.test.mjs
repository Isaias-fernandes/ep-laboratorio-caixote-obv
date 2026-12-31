import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const yaml=readFileSync(new URL('../.github/workflows/modelos-ab-auto.yml',import.meta.url),'utf8');
test('Radar requires manual explicit boolean opt-in; no native, push or pilot enablement',()=>{
 assert.match(yaml,/^\s+ep_ignition_shadow:\s*\n\s+description:.*\n\s+type: boolean\n\s+required: false\n\s+default: false/m);
 const x=yaml.match(/^\s+EP_IGNITION_SHADOW: \$\{\{\s*(.*?)\s*\}\}\s*$/m)?.[1];
 assert.equal(x,"github.event_name == 'workflow_dispatch' && inputs.ep_ignition_shadow == true && !inputs.ep_pilot_slot && '1' || '0'");
 // Truth matrix uses only booleans (typed input) and strings (slot). JS strict equality
 // mirrors the typed boolean result, without executing workflow or requesting any API.
 const guard=Function('github','inputs','return '+x.replaceAll(' == ',' === '));
 for(const event_name of ['schedule','push','workflow_dispatch']){
  for(const value of [false,true,undefined])for(const slot of ['',undefined,'2026-12-31T21:00:00.000Z']){
   const expected=event_name==='workflow_dispatch'&&value===true&&!slot?'1':'0';
   assert.equal(guard({event_name},{ep_ignition_shadow:value,ep_pilot_slot:slot}),expected);
  }
 }
});
