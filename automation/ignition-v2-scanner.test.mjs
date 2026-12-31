// Runs actual scanner entry logic with mocked market/TiDB modules and no real network.
import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const asURL=s=>'data:text/javascript;base64,'+Buffer.from(s).toString('base64');
const integrationSource=fs.readFileSync(new URL('./ignition-v2-collector.mjs',import.meta.url),'utf8');
const modelSource=fs.readFileSync(new URL('../experiments/ignition-v2-shadow/ignition-v2-shadow.mjs',import.meta.url),'utf8');
const calendarSource=fs.readFileSync(new URL('../experiments/ignition-v2/official-events.mjs',import.meta.url),'utf8');
const scannerSource=fs.readFileSync(new URL('./scan-modelos-ab-all-assets.mjs',import.meta.url),'utf8');
const pilotSource=fs.readFileSync(new URL('./pilot-dispatch-context.mjs',import.meta.url),'utf8');
const integrationURL=asURL(integrationSource.replace('../experiments/ignition-v2-shadow/ignition-v2-shadow.mjs',asURL(modelSource)).replace('../experiments/ignition-v2/official-events.mjs',asURL(calendarSource)));
const time=Date.UTC(2027,0,27,19,0,8),RealDate=Date;
const paths={
 './pilot-dispatch-context.mjs':pilotSource,
 './collect-tidb-five-motors.mts':"globalThis.__h.log.push('NATIVE_FALLBACK_COLLECTOR');",
 './tidb-ab.mjs':"export const resume=async()=>({events:[],latest:[{symbol:'BTCUSDT'}]});export const snapshotPersistedEvents=()=>new Map();export const confirm=()=>{};export const update=()=>{};export const motorContext=()=>globalThis.__h.mode.includes('no-context')?null:({status:'NO_SIGNAL'});export const request=async()=>({});export const persist=async(events,latest)=>{globalThis.__h.log.push('OFFICIAL_PERSIST');globalThis.__h.official=structuredClone({events,latest});};",
 './institutional-shadow-integration.mjs':"export const H4_MS=14400000;export const collectInstitutionalCycle=()=>({records:[],byAsset:{},snapshot:{},summary:{}});export const prepareH4Cache=()=>null;export const reusableH4=()=>false;",
 './motor2-v2-shadow.mjs':"export const collectShadow=()=>({records:[],snapshot:{}});",
 './timing-observer-ab.mjs':"export const collectTiming=()=>({observations:[],snapshot:{}});export const timingForSide=()=>null;",
 './json-store.mjs':"export const readJson=()=>({pairs:{}});",
 './recover-candles.mjs':"export const recoverMinutes=()=>[];",
 '../lab-signal-engine.mjs':"export const contiguous=(a,ms)=>a.every((b,i)=>i===0||b.t===a[i-1].t+ms);",
 './experiment-storage.mjs':"export const loadActive=()=>[];",
 '../market-universe.mjs':"export const SYMBOLS=['BTCUSDT'];",
 './ignition-v2-collector.mjs':"import {createIgnitionCollector as create,CONTRACT} from '"+integrationURL+"';globalThis.__h.log.push('RADAR_IMPORT');export const createIgnitionCollector=()=>create({enabled:true,clock:Date.now,warn:()=>{},call:async(path,b)=>{const h=globalThis.__h;h.log.push(path);if(h.mode==='unavailable'||h.mode==='flush-fail'&&b)throw Error('mock failure');if(!b)return {ok:true,contract:CONTRACT,rows:[]};return {ok:true,contract:CONTRACT,acks:b.transitions.map(t=>({stateKey:t.stateKey,lastProcessedId:t.state.lastProcessedId,receiptId:t.event?.id??null,firstObservedAt:t.event?.created_at??null}))};}});"
};
function market(url){
 const u=new URL(url);
 if(u.pathname.endsWith('five-motors-current'))return {ok:true,pairs:[{symbol:'BTCUSDT'}]};
 const tf=u.searchParams.get('interval')||u.searchParams.get('bar'),ms=({'1m':60000,'5m':300000,'15m':900000,'30m':1800000,'1h':3600000,'4h':14400000,'1H':3600000,'4H':14400000})[tf];
 assert.ok(ms,'unexpected external call '+url);const end=Math.floor(time/ms)*ms;
 const rows=Array.from({length:260},(_,i)=>{const c=100+i*.01;return [end-(260-i)*ms,c-.005,c+.03,c-.03,c,100,0,0,'1']});
 rows.at(-1)[4]+=.5;rows.at(-1)[2]=rows.at(-1)[4]+.03;rows.at(-1)[5]=200;
 return u.hostname==='www.okx.com'?{code:'0',data:rows}:rows;
}
async function run(mode){
 globalThis.__h={mode,log:[],official:null};
 const oldFetch=globalThis.fetch,oldDate=globalThis.Date,oldTimeout=globalThis.setTimeout,oldEnv=process.env.EP_IGNITION_SHADOW,oldSlot=process.env.EP_PILOT_DISPATCH_SLOT;
 globalThis.fetch=async url=>Response.json(market(url));globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[time]))}static now(){return time}};
 globalThis.setTimeout=(f,ms,...args)=>oldTimeout(f,0,...args);
 if(mode==='off'||mode.includes('no-context'))delete process.env.EP_IGNITION_SHADOW;else process.env.EP_IGNITION_SHADOW='1';
 if(mode==='pilot-no-context')process.env.EP_PILOT_DISPATCH_SLOT='mock-slot';else delete process.env.EP_PILOT_DISPATCH_SLOT;
 try{
  let src=scannerSource;for(const [p,stub] of Object.entries(paths))src=src.replaceAll("'"+p+"'","'"+asURL(stub)+"'");
  src=src.replace("main().catch(e=>{console.error(e.message);process.exitCode=1});","await main();");
  await import(asURL(src+"\n// "+mode));
  return structuredClone(globalThis.__h);
 }finally{globalThis.fetch=oldFetch;globalThis.Date=oldDate;globalThis.setTimeout=oldTimeout;if(oldEnv===undefined)delete process.env.EP_IGNITION_SHADOW;else process.env.EP_IGNITION_SHADOW=oldEnv;if(oldSlot===undefined)delete process.env.EP_PILOT_DISPATCH_SLOT;else process.env.EP_PILOT_DISPATCH_SLOT=oldSlot;delete globalThis.__h;}
}
test('actual scanner entry mocked: OFF no import; success and failures preserve A/B',async()=>{
 const off=await run('off');assert.deepEqual(off.log,['OFFICIAL_PERSIST']);assert.ok(off.official.latest.length>0);
 const on=await run('on');assert.deepEqual(on.official,off.official);assert.ok(on.log.indexOf('OFFICIAL_PERSIST')<on.log.indexOf('/ingest/ignition-v2/commit'));assert.equal(on.log[0],'RADAR_IMPORT');
 const fail=await run('unavailable');assert.deepEqual(fail.official,off.official);assert.ok(!fail.log.includes('/ingest/ignition-v2/commit'));
 const flushFail=await run('flush-fail');assert.deepEqual(flushFail.official,off.official);assert.ok(flushFail.log.indexOf('OFFICIAL_PERSIST')<flushFail.log.indexOf('/ingest/ignition-v2/commit'));
});

test('combined real scanner slot guard: pilot avoids duplicate native collection; native fallback retained',async()=>{
 const pilot=await run('pilot-no-context');assert.deepEqual(pilot.log,['OFFICIAL_PERSIST']);assert.ok(pilot.official.latest.length>0);
 const native=await run('native-no-context');assert.deepEqual(native.log,['NATIVE_FALLBACK_COLLECTOR','OFFICIAL_PERSIST']);assert.deepEqual(native.official,pilot.official);
});
