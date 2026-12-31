import test from "node:test";
import assert from "node:assert/strict";
import {refreshPolicy} from "./pilot-dispatch-context.mjs";
test("native/manual fallback preserved exactly when context absent",()=>{
 for(const pilotSlot of [undefined,""]){
  assert.equal(refreshPolicy({pilotSlot,hasUsableContext:false}),"NATIVE_FALLBACK");
  assert.equal(refreshPolicy({pilotSlot,hasUsableContext:true}),"CONTEXT_READY");
 }
});
test("pilot no-context abstains instead of starting duplicate collector",()=>{
 for(const pilotSlot of ["2026-12-31T19:45:00.000Z","invalid-but-nonempty"]){
  assert.equal(refreshPolicy({pilotSlot,hasUsableContext:false}),"ABSTAIN_CONTEXT");
  assert.equal(refreshPolicy({pilotSlot,hasUsableContext:true}),"CONTEXT_READY");
 }
});
