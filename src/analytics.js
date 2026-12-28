'use strict';
const valid=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:null;
function normalizeRun(r){
 if(!r||!['quick','standard','complex'].includes(r.level)||!['response','warning','failure','cancelled'].includes(r.outcome)||typeof r.model!=='string')throw Error('Invalid run');
 const u=r.usage||{};
 return {model:r.model,level:r.level,effort:['low','medium','high','xhigh'].includes(r.effort)?r.effort:null,outcome:r.outcome,durationMs:valid(r.durationMs)??0,at:valid(r.at)??Date.now(),input:valid(u.input_tokens??r.input),cached:valid(u.cached_input_tokens??r.cached),output:valid(u.output_tokens??r.output),reasoning:valid(u.reasoning_output_tokens??r.reasoning)};
}
function summarizeRuns(runs){
 const s={turns:0,responseCount:0,warningCount:0,failureCount:0,cancelledCount:0,knownUsageTurns:0,totalTokens:null,input:0,cached:0,output:0,reasoning:0,durationMs:0,byModel:{}};
 for(const r of runs||[]){
  s.turns++;s[r.outcome+'Count']++;s.durationMs+=r.durationMs;
  const m=s.byModel[r.model]??={turns:0,knownUsageTurns:0,totalTokens:null};m.turns++;
  if(r.input!==null&&r.output!==null){s.knownUsageTurns++;m.knownUsageTurns++;const n=r.input+r.output;s.totalTokens=(s.totalTokens??0)+n;m.totalTokens=(m.totalTokens??0)+n;s.input+=r.input;s.output+=r.output;s.cached+=r.cached??0;s.reasoning+=r.reasoning??0;}
 }
 return s;
}
function quotaDecision(data,threshold=0,now=Date.now()){
 if(!data||!Number.isFinite(data.fetchedAt)||data.fetchedAt>now+60000||now-data.fetchedAt>300000)return {state:'unknown'};
 const w=(data.windows||[]).filter(x=>typeof x.remaining==='number'&&x.remaining>=0&&x.remaining<=100).sort((a,b)=>a.remaining-b.remaining)[0];
 if(!w)return {state:'unknown'};
 const limit=Number.isFinite(threshold)&&threshold>0?threshold:0;
 if(w.remaining<=limit)return {state:'pause',remaining:w.remaining,label:w.label};
 if(w.remaining<=10)return {state:'warn',remaining:w.remaining,label:w.label};
 return {state:'ok',remaining:w.remaining,label:w.label};
}
module.exports={normalizeRun,summarizeRuns,quotaDecision};
