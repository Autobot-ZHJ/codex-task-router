'use strict';
// Bridge limits context-mode to already-visible text and its isolated cache.
// Never forwards path, URL, code, shell, purge, upgrade or arbitrary MCP methods.
const path=require('node:path'),fs=require('node:fs'),os=require('node:os'),cp=require('node:child_process'),core=require('./core');
const specs=[
 {name:'ctx_index',description:'Index task-related text already obtained within the current Codex permission scope. Does not accept files or URLs.',inputSchema:{type:'object',properties:{content:{type:'string'},source:{type:'string'}},required:['content'],additionalProperties:false}},
 {name:'ctx_search',description:'Search text indexed in this isolated Task Router conversation.',inputSchema:{type:'object',properties:{queries:{type:'array',items:{type:'string'}},source:{type:'string'}},required:['queries'],additionalProperties:false},annotations:{readOnlyHint:true}}
];
function safeCall(name,args){
 if(!args||typeof args!=='object'||Array.isArray(args))throw Error('Invalid arguments');
 const keys=Object.keys(args);
 if(name==='ctx_index'){
  if(keys.some(k=>!['content','source'].includes(k))||typeof args.content!=='string'||!args.content.trim()||Buffer.byteLength(args.content,'utf8')>512*1024||args.source!==undefined&&(typeof args.source!=='string'||args.source.length>160))throw Error('Only already-visible text, not file or URL inputs, is allowed');
  return {content:args.content,...(args.source?{source:args.source}:{})};
 }
 if(name==='ctx_search'){
  if(keys.some(k=>!['queries','scope','source'].includes(k))||!Array.isArray(args.queries)||!args.queries.length||args.queries.length>8||args.queries.some(q=>typeof q!=='string'||!q.trim()||q.length>1000)||args.source!==undefined&&(typeof args.source!=='string'||args.source.length>160))throw Error('Invalid isolated search');
  return {queries:args.queries,scope:'project',...(args.source?{source:args.source}:{})};
 }
 throw Error('Tool not permitted by Task Router');
}
function run(){
 const [server,cache]=process.argv.slice(2),home=path.join(os.homedir(),'.codex','task-router-token-cache');
 const approvedServer=path.join(os.homedir(),'AppData','Local','Programs','ContextMode','node_modules','context-mode','server.mjs');
 if(!path.isAbsolute(server)||path.resolve(server).toLowerCase()!==path.resolve(approvedServer).toLowerCase()||!path.isAbsolute(cache)||!core.containsPath(home,cache)||path.resolve(home)===path.resolve(cache)||!(/^[0-9a-f-]{36}_[0-9a-f]{24}$/i.test(path.basename(cache))))throw Error('Invalid context-mode installation/cache');
 fs.mkdirSync(home,{recursive:true});fs.mkdirSync(cache,{recursive:true});
 const realHome=fs.realpathSync(home),realCache=fs.realpathSync(cache);if(!core.containsPath(realHome,realCache)||path.resolve(realHome)===path.resolve(realCache))throw Error('Unsafe cache path');
 const child=cp.spawn(process.execPath,[server,'--agent','codex'],{cwd:realCache,env:{...core.safeEnv(),CONTEXT_MODE_DATA_DIR:realCache},windowsHide:true,shell:false,stdio:['pipe','pipe','pipe']});
 const waiting=new Map(),send=m=>process.stdout.write(JSON.stringify(m)+'\n'),up=m=>child.stdin.write(JSON.stringify(m)+'\n');
 const err=(id,message)=>send({jsonrpc:'2.0',id,error:{code:-32602,message}});
 let closed=false;function close(){if(closed)return;closed=true;try{child.stdin.end()}catch{}const t=setTimeout(()=>{if(child.exitCode===null)child.kill()},500);t.unref()}
 child.stderr.resume();child.on('error',()=>{close();process.exitCode=1});child.on('close',()=>{for(const id of waiting.keys())err(id,'Context Mode local server stopped');waiting.clear();process.stdin.pause();process.exitCode=closed?0:1});
 const output=core.jsonLines(m=>{
  if(m?.id!=null&&waiting.has(m.id)){const method=waiting.get(m.id);waiting.delete(m.id);if(method==='initialize'&&m.result){send({...m,result:{...m.result,capabilities:{tools:{}}}});}else send(m);}
  // Ignore upstream notifications and server-initiated requests. No approval granted.
 });
 child.stdout.on('data',b=>output.push(b));child.stdout.once('end',()=>output.end());
 const input=core.jsonLines(m=>{
  if(!m||typeof m.method!=='string')return;
  if(m.method==='tools/list'&&m.id!=null){send({jsonrpc:'2.0',id:m.id,result:{tools:specs}});return;}
  if(m.method==='initialize'||m.method==='ping'){if(m.id!=null)waiting.set(m.id,m.method);up(m);return;}
  if(m.method==='notifications/initialized'){up(m);return;}
  if(m.method==='tools/call'&&m.id!=null){try{const args=safeCall(m.params?.name,m.params?.arguments||{});waiting.set(m.id,m.method);up({...m,params:{name:m.params.name,arguments:args}});}catch(e){err(m.id,e.message)}return;}
  if(m.id!=null)err(m.id,'Unsupported method in restricted Context Mode bridge');
 });
 process.stdin.on('data',b=>input.push(b));process.stdin.once('end',()=>{input.end();close()});process.on('SIGTERM',close);
}
if(require.main===module){try{run()}catch(e){process.stderr.write('Task Router Context Mode initialization failed: '+e.message+'\n');process.exitCode=1}}
module.exports={safeCall,specs};
