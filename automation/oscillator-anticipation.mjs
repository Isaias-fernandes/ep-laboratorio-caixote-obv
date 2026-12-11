// Shadow-only oscillator reversal candidates; no production motor changes.
export function anticipate({rsi,cci,k,d,j}, previous){
 const values=[rsi,cci,k,d,j,previous?.rsi,previous?.cci,previous?.k,previous?.d,previous?.j];
 if(!values.every(Number.isFinite)||rsi<0||rsi>100||previous.rsi<0||previous.rsi>100)return [];
 const buy={RSI:previous.rsi<=35&&rsi>previous.rsi,CCI:previous.cci<=-100&&cci>previous.cci,KDJ:previous.k<=25&&previous.j<=20&&j>previous.j&&k>previous.k};
 const sell={RSI:previous.rsi>=65&&rsi<previous.rsi,CCI:previous.cci>=100&&cci<previous.cci,KDJ:previous.k>=75&&previous.j>=80&&j<previous.j&&k<previous.k};
 return Object.entries({BUY:buy,SELL:sell}).flatMap(([direction,votes])=>{const active=Object.keys(votes).filter(k=>votes[k]);return [...active.map(variant=>({direction,variant})),...(active.length>=2?[{direction,variant:'CONSENSUS_2_OF_3'}]:[]),...(active.length===3?[{direction,variant:'CONSENSUS_3_OF_3'}]:[])];});
}
export const PERIODS=[1,5,15,30,60];
