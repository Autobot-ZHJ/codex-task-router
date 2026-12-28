'use strict';
// Native Codex context telemetry. Only the current, explicitly identified rollout's
// structured metadata is used; message text, reasoning and tool output are never returned.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),cp=require('node:child_process'),core=require('./core');
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const knownModels=new Set(Object.values(core.MODELS||{}).map(x=>x[0]).concat(['gpt-6-luna','gpt-6.2-sol','gpt-6.3-astra']));
function normalizeUsage(value){
 const used=value?.last?.totalTokens,window=value?.modelContextWindow;
 return Number.isSafeInteger(used)&&used>=0&&Number.isSafeInteger(window)&&window>0?{used,window}:null;
}
function parseRollout(text){
 let usage=null,compactedAt=null;
 for(const line of text.split(/\r?\n/)){
  if(!line.includes('"token_count"')&&!line.includes('"compacted"')&&!line.includes('"context_compacted"'))continue;
  let row;try{row=JSON.parse(line)}catch{continue}
  if(row.type==='compacted'||row.type==='event_msg'&&row.payload?.type==='context_compacted'){
   const at=Date.parse(row.timestamp);if(Number.isFinite(at))compactedAt=at;usage=null;continue;
  }
  if(row.type==='event_msg'&&row.payload?.type==='token_count'){
   const i=row.payload.info;
   const next=normalizeUsage({last:{totalTokens:i?.last_token_usage?.total_tokens},modelContextWindow:i?.model_context_window});
   if(next)usage=next;
  }
 }
 return {usage,compactedAt};
}
function datesForId(id){
 const timestamp=parseInt(id.replace(/-/g,'').slice(0,12),16),now=Date.now();
 if(!Number.isFinite(timestamp)||timestamp<Date.UTC(2020,0,1)||timestamp>now+2*86400000)return [];
 const dates=[];
 for(const offset of [0,-1,1]){
  const d=new Date(timestamp+offset*86400000),s=d.toISOString().slice(0,10).split('-');dates.push(s);
 }
 return dates;
}
function findRollout(id,home){
 if(!ID.test(id||''))return null;
 const base=path.join(home,'sessions');
 for(const parts of datesForId(id)){
  const dir=path.join(base,...parts);
  try{const name=fs.readdirSync(dir).find(n=>n.toLowerCase().endsWith('-'+id.toLowerCase()+'.jsonl'));if(name){const file=fs.realpathSync(path.join(dir,name)),realBase=fs.realpathSync(base);if(core.containsPath(realBase,file)&&fs.statSync(file).isFile())return file;}}catch{}
 }
 // Older non-time-ordered UUIDs: search directory names only, bounded.
 let examined=0;
 try{for(const y of fs.readdirSync(base,{withFileTypes:true}).filter(x=>x.isDirectory()&&/^\d{4}$/.test(x.name)).reverse()){
  for(const m of fs.readdirSync(path.join(base,y.name),{withFileTypes:true}).filter(x=>x.isDirectory()&&/^\d{2}$/.test(x.name)).reverse()){
   for(const d of fs.readdirSync(path.join(base,y.name,m.name),{withFileTypes:true}).filter(x=>x.isDirectory()&&/^\d{2}$/.test(x.name)).reverse()){
    if(++examined>400)return null;const dir=path.join(base,y.name,m.name,d.name);
    const n=fs.readdirSync(dir).find(n=>n.toLowerCase().endsWith('-'+id.toLowerCase()+'.jsonl'));
    if(n){const file=fs.realpathSync(path.join(dir,n));if(core.containsPath(fs.realpathSync(base),file)&&fs.statSync(file).isFile())return file;}
   }
  }
 }}catch{}
 return null;
}
function readContext(id,{home=process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),file=null}={}){
 const unknown={usage:null,compactedAt:null};
 if(!ID.test(id||''))return unknown;
 // Only a path resolved from the exact UUID is accepted; no caller-supplied history path.
 file=findRollout(id,home);if(!file)return unknown;
 let fd;
 try{
  fd=fs.openSync(file,'r');const size=fs.fstatSync(fd).size,head=Buffer.alloc(Math.min(size,512*1024));fs.readSync(fd,head,0,head.length,0);
  const first=head.toString('utf8').split(/\r?\n/,1)[0],meta=JSON.parse(first);if(meta.type!=='session_meta'||meta.payload?.id?.toLowerCase()!==id.toLowerCase())return unknown;
  const start=Math.max(0,size-8*1024*1024),tail=Buffer.alloc(size-start),n=fs.readSync(fd,tail,0,tail.length,start);
  let text=tail.subarray(0,n).toString('utf8');if(start>0){const i=text.indexOf('\n');text=i>=0?text.slice(i+1):''}
  return parseRollout(text);
 }catch{return unknown}finally{if(fd!==undefined)fs.closeSync(fd)}
}
const baseArgs=['app-server','--listen','stdio://','-c','model_provider="openai"','-c','notify=[]','--disable','hooks','--disable','plugins','--disable','apps','-c','sandbox_mode="read-only"','-c','approval_policy="never"'];
function createRpc(exe,root,extra,spawn,timeoutMs,signal){
 if(signal?.aborted)throw Error('压缩已取消');
 const child=spawn(exe,[...baseArgs,...extra],{cwd:root,env:core.safeEnv(),windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
 let serial=0,closed=false,failed=null,notify=()=>{},failure=()=>{};const waiting=new Map();
 function stop(error){
  if(failed||closed)return;failed=error;
  for(const w of waiting.values()){clearTimeout(w.timer);w.reject(error)}waiting.clear();failure(error);
 }
 function send(message){if(!closed&&!failed)child.stdin.write(JSON.stringify(message)+'\n','utf8');}
 function request(method,params){if(failed||closed)return Promise.reject(failed||Error('Codex 服务已关闭'));return new Promise((resolve,reject)=>{
  const id=++serial,timer=setTimeout(()=>{waiting.delete(id);reject(Error('Codex 接口超时：'+method));},timeoutMs);
  waiting.set(id,{resolve,reject,timer});try{send({id,method,params})}catch(e){clearTimeout(timer);waiting.delete(id);reject(e)}
 });}
 const abort=()=>stop(Error('压缩已取消'));signal?.addEventListener('abort',abort,{once:true});
 child.on('error',()=>stop(Error('无法启动 Codex app-server')));child.on('close',()=>stop(Error('Codex app-server 已退出')));child.stdin.on('error',()=>stop(Error('Codex app-server 通信失败')));child.stderr.resume();
 const lines=core.jsonLines(m=>{
  if(closed||failed||!m)return;
  // This client is for configuration reads and compaction only. Never approve tools.
  if(m.id!=null&&m.method){try{send({id:m.id,error:{code:-32601,message:'Unsupported request during context compaction'}})}catch{}stop(Error('压缩期间收到非预期工具请求，已停止'));return;}
  if(m.id!=null){const w=waiting.get(m.id);if(!w)return;waiting.delete(m.id);clearTimeout(w.timer);m.error?w.reject(Error('Codex 接口返回错误（'+String(m.error.code??'unknown')+'）')):w.resolve(m.result);return;}
  if(m.method)try{notify(m)}catch(e){stop(e)}
 });
 child.stdout.on('data',b=>lines.push(b));child.stdout.once('end',()=>lines.end());
 return {request,send,onNotify(fn){notify=fn},onFailure(fn){failure=fn;if(failed)fn(failed)},close(){if(closed)return;closed=true;signal?.removeEventListener('abort',abort);for(const w of waiting.values()){clearTimeout(w.timer);w.reject(Error('Codex 服务已关闭'))}waiting.clear();try{child.stdin.end()}catch{}if(child.exitCode===null&&child.signalCode===null){const t=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill()},500);t.unref();child.once('close',()=>clearTimeout(t));}}};
}
async function initialize(rpc,root){
 await rpc.request('initialize',{clientInfo:{name:'codex-task-router',version:'0.5.0'}});rpc.send({method:'initialized'});
 const result=await rpc.request('config/read',{includeLayers:false,cwd:root});
 if(!result?.config||typeof result.config!=='object')throw Error('无法验证 Codex 配置');
 return result.config;
}
function officialUrl(value){if(value==null||value==='')return true;try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&['chatgpt.com','api.openai.com','chat.openai.com'].includes(u.hostname)}catch{return false}}
function validateIsolated(c){
 if(c.model_provider!=='openai'||!officialUrl(c.openai_base_url)||!officialUrl(c.chatgpt_base_url))throw Error('原生压缩仅允许 OpenAI 登录及官方地址');
 if(c.features?.hooks!==false||c.features?.plugins!==false||c.features?.apps!==false||(c.notify!=null&&(!Array.isArray(c.notify)||c.notify.length)))throw Error('无法隔离现有插件、Hook 或通知命令');
 if(Object.values(c.mcp_servers||{}).some(s=>s?.enabled!==false))throw Error('无法安全禁用 MCP，未执行压缩');
}
async function compactThread(exe,{root,sessionId,model,spawn=cp.spawn,timeoutMs=120000,signal,onProgress=()=>{}}){
 if(!path.isAbsolute(exe)||path.extname(exe).toLowerCase()!=='.exe'||!path.isAbsolute(root)||!ID.test(sessionId||'')||!knownModels.has(model))throw Error('缺少有效的本地 Codex 会话或模型');
 let discovery,rpc,stage="读取配置";
 try{
  discovery=createRpc(exe,root,[],spawn,Math.min(timeoutMs,20000),signal);const initial=await initialize(discovery,root);const names=Object.keys(initial.mcp_servers||{});
  if(names.some(n=>!/^[A-Za-z0-9_-]{1,128}$/.test(n)))throw Error('MCP 名称无法安全隔离');
  discovery.close();discovery=null;stage="验证隔离配置";
  rpc=createRpc(exe,root,names.flatMap(n=>['-c','mcp_servers.'+n+'.enabled=false']),spawn,timeoutMs,signal);
  const config=await initialize(rpc,root);validateIsolated(config);
  let before=null,after=null,turnId=null,itemId=null,finishedItem=false,requested=false,resolveDone,rejectDone;
  const done=new Promise((resolve,reject)=>{resolveDone=resolve;rejectDone=reject});done.catch(()=>{});
  const timer=setTimeout(()=>rejectDone(Error('原生压缩未在限定时间内完成')),timeoutMs);
  rpc.onFailure(rejectDone);
  rpc.onNotify(m=>{
   const p=m.params;if(p?.threadId!==sessionId)return;
   if(m.method==='thread/tokenUsage/updated'){
    const value=normalizeUsage(p.tokenUsage);if(!value)return;if(!turnId||p.turnId!==turnId){if(!turnId)before=value;}else after=value;onProgress({type:'usage',usage:value});
   }else if(requested&&m.method==='turn/started'&&!turnId)turnId=p.turn?.id;
   else if(turnId&&p.turnId===turnId&&m.method==='item/started'&&p.item?.type==='contextCompaction'){itemId=p.item.id;onProgress({type:'compacting'});}
   else if(turnId&&p.turnId===turnId&&m.method==='item/completed'&&p.item?.type==='contextCompaction'&&(!itemId||p.item.id===itemId))finishedItem=true;
   else if(turnId&&m.method==='turn/completed'&&p.turn?.id===turnId){if(p.turn.status==='completed'&&finishedItem)resolveDone({before,after});else rejectDone(Error('Codex 未确认原生压缩完成'));}
  });
  try{
   stage="恢复原生会话";const resumed=await rpc.request('thread/resume',{threadId:sessionId,cwd:root,model,modelProvider:'openai',sandbox:'read-only',approvalPolicy:'never',excludeTurns:true});
   if(resumed?.thread?.id!==sessionId||resumed.modelProvider!=='openai'||resumed.sandbox?.type!=='readOnly'||!resumed.cwd||path.resolve(resumed.cwd).toLowerCase()!==path.resolve(root).toLowerCase())throw Error('无法确认原生会话及只读安全策略');
   stage="原生压缩";requested=true;await rpc.request('thread/compact/start',{threadId:sessionId});
   return await done;
  }finally{clearTimeout(timer)}
 }catch(e){throw Error(stage+"："+e.message)}finally{discovery?.close();rpc?.close()}
}
module.exports={normalizeUsage,parseRollout,findRollout,readContext,compactThread};
