// A/B experimental dispatcher must not run the official collector concurrently.
export function refreshPolicy({pilotSlot,hasUsableContext}){
  if(hasUsableContext)return "CONTEXT_READY";
  if(typeof pilotSlot==="string"&&pilotSlot.length>0)return "ABSTAIN_CONTEXT";
  return "NATIVE_FALLBACK";
}
