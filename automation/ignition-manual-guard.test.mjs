import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const yaml=readFileSync(new URL('../.github/workflows/modelos-ab-auto.yml',import.meta.url),'utf8');
test('Radar is observational, manual or explicit continuous opt-in; push always off',()=>{
 assert.match(yaml,/^\s+ep_ignition_shadow:\s*\n\s+description:.*\n\s+type: boolean\n\s+required: false\n\s+default: false/m);
 const x=yaml.match(/^\s+EP_IGNITION_SHADOW: \$\{\{\s*(.*?)\s*\}\}\s*$/m)?.[1];
 assert.equal(x,"(github.event_name == 'workflow_dispatch' && inputs.ep_ignition_shadow == true && !inputs.ep_pilot_slot || vars.EP_IGNITION_CONTINUOUS == '1' && (github.event_name == 'schedule' || github.event_name == 'workflow_dispatch' && inputs.ep_pilot_slot)) && '1' || '0'");
 const guard=Function('github','inputs','vars','return '+x.replaceAll(' == ',' === '));
 for(const event_name of ['schedule','push','workflow_dispatch']){
  for(const value of [false,true,undefined])for(const slot of ['',undefined,'2026-12-31T21:00:00.000Z'])for(const flag of ['',undefined,'0','1']){
   const manual=event_name==='workflow_dispatch'&&value===true&&!slot;
   const continuous=flag==='1'&&(event_name==='schedule'||event_name==='workflow_dispatch'&&!!slot);
   assert.equal(guard({event_name},{ep_ignition_shadow:value,ep_pilot_slot:slot},{EP_IGNITION_CONTINUOUS:flag}),manual||continuous?'1':'0');
  }
 }
});
