'use strict';
const platform=require('./platform');
// Read-only account limit query via the official Codex app-server protocol.
// No token extraction, no thread or model request, no credit redemption.
const cp=require('node:child_process');
const path=require('node:path');
const core=require('./core');
function normalizeQuota(result){
 const fallback=result?.rateLimits;
 const pool=result?.rateLimitsByLimitId?.codex??((fallback?.limitId==null||fallback.limitId==='codex')?fallback:null);
 if(!pool)throw Error('Codex quota unavailable');
 const windows=[];
 for(const [key,defaultLabel] of [['primary','短周期'],['secondary','长周期']]){
  const w=pool[key],used=w?.usedPercent;
  if(typeof used!=='number'||!Number.isFinite(used)||used<0||used>100)continue;
  const mins=w.windowDurationMins;
  let label=defaultLabel;
  if(Number.isFinite(mins)&&mins>0)label=mins%1440===0?(mins/1440)+' 天':mins%60===0?(mins/60)+' 小时':mins+' 分钟';
  windows.push({label,remaining:Math.round((100-used)*10)/10,resetsAt:typeof w.resetsAt==='number'&&Number.isFinite(w.resetsAt)&&w.resetsAt>0?w.resetsAt:null});
 }
 if(!windows.length)throw Error('Codex quota unavailable');
 return {plan:typeof pool.planType==='string'?pool.planType:null,windows,fetchedAt:Date.now()};
}
function readQuota(exe,{cwd=__dirname,timeoutMs=20000}={}){
 return new Promise((resolve,reject)=>{
  if(typeof exe!=='string'||!platform.executable(exe))return reject(Error('Codex CLI unavailable'));
  const child=cp.spawn(exe,['app-server','--listen','stdio://','-c','model_provider="openai"'],{cwd,env:core.safeEnv(),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
  let done=false,initialized=false;
  const timer=setTimeout(()=>finish(Error('Codex quota timeout')),timeoutMs);
  function finish(error,data){
   if(done)return;done=true;clearTimeout(timer);
   if(!child.stdin.destroyed)child.stdin.end();
   const stop=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill()},1500);
   stop.unref();child.once('close',()=>clearTimeout(stop));
   if(error)reject(error);else resolve(data);
  }
  function send(message){if(!done)child.stdin.write(JSON.stringify(message)+'\n','utf8')}
  child.on('error',()=>finish(Error('Codex CLI unavailable')));
  child.on('close',()=>finish(Error('Codex quota server closed')));
  child.stdin.on('error',()=>finish(Error('Codex quota pipe unavailable')));
  child.stderr.resume();
  const line=core.jsonLines(m=>{
   if(done||!m||typeof m!=='object')return;
   if(m.id===1&&!initialized){
    if(m.error)return finish(Error('Codex quota initialization failed'));
    initialized=true;send({method:'initialized'});send({id:2,method:'account/rateLimits/read'});
   }else if(m.id===2&&initialized){
    if(m.error)return finish(Error('Codex quota unavailable'));
    try{finish(null,normalizeQuota(m.result))}catch(e){finish(e)}
   }
  });
  child.stdout.on('data',c=>line.push(c));child.stdout.once('end',()=>line.end());
  send({id:1,method:'initialize',params:{clientInfo:{name:'codex-task-router',version:'0.1.2'},capabilities:{experimentalApi:true}}});
 });
}
module.exports={normalizeQuota,readQuota};
