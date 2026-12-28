'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const ctx=require('../src/context');
const ID='01a2ba46-a844-7413-b9df-29d64806f1cf';
const usage=(used,window=258400)=>({last:{totalTokens:used},modelContextWindow:window});
const event=(used,window=258400)=>({type:'event_msg',timestamp:'2026-12-28T01:32:06Z',payload:{type:'token_count',info:{total_token_usage:{total_tokens:999999},last_token_usage:{total_tokens:used},model_context_window:window}}});
test('current usage uses native last tokens, not cumulative billing, and handles unknown',()=>{
 assert.deepEqual(ctx.normalizeUsage(usage(12377)),{used:12377,window:258400});
 assert.equal(ctx.normalizeUsage(usage(12377,null)),null);assert.equal(ctx.normalizeUsage(usage(-1)),null);
});
test('rollout metadata parsed without using transcript text; native compaction invalidates stale usage',()=>{
 const mark={type:'compacted',timestamp:'2026-12-28T01:33:00Z',payload:{message:'private'}};
 const before=ctx.parseRollout([JSON.stringify(event(12377)),JSON.stringify({type:'response_item',payload:{type:'token_count',info:{last_token_usage:{total_tokens:999999}}}})].join('\n'));
 assert.equal(before.usage.used,12377);
 const middle=ctx.parseRollout([JSON.stringify(event(12377)),JSON.stringify(mark)].join('\n'));assert.equal(middle.usage,null);assert.equal(middle.compactedAt,Date.parse(mark.timestamp));
 const after=ctx.parseRollout([JSON.stringify(event(12377)),JSON.stringify(mark),JSON.stringify(event(11736))].join('\n'));assert.equal(after.usage.used,11736);assert.equal(after.compactedAt,Date.parse(mark.timestamp));
});
test('locates only exact session UUID in native session date folders',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'router-context-')),day=path.join(home,'sessions','2026','12','28');fs.mkdirSync(day,{recursive:true});
 const file=path.join(day,'rollout-2026-12-28T09-32-04-'+ID+'.jsonl');fs.writeFileSync(file,JSON.stringify({type:'session_meta',payload:{id:ID}})+'\n'+JSON.stringify(event(12377))+'\n');
 t.after(()=>{fs.unlinkSync(file);fs.rmdirSync(day);fs.rmdirSync(path.dirname(day));fs.rmdirSync(path.dirname(path.dirname(day)));fs.rmdirSync(path.join(home,'sessions'));fs.rmdirSync(home)});
 assert.equal(ctx.readContext(ID,{home}).usage.used,12377);assert.equal(ctx.readContext('01a2ba46-a844-7413-b9df-29d64806f1c0',{home}).usage,null);
});
function mockServer({deny=false,wrong=false,failed=false}={}){
 const calls=[],children=[];let launches=0;
 function spawn(exe,args){launches++;const stage=launches,child=new EventEmitter();child.stdin=new PassThrough();child.stdout=new PassThrough();child.stderr=new PassThrough();child.exitCode=null;child.signalCode=null;child.kill=()=>{if(child.exitCode===null){child.exitCode=0;child.emit('close',0)}};children.push(child);
 const send=data=>queueMicrotask(()=>child.stdout.write(JSON.stringify(data)+'\n'));
 child.stdin.on('data',b=>{for(const line of b.toString().trim().split('\n')){const m=JSON.parse(line);calls.push({stage,m,args});if(m.method==='initialize')send({id:m.id,result:{}});else if(m.method==='config/read')send({id:m.id,result:{config:{model_provider:'openai',features:{hooks:false,plugins:false,apps:false},notify:[],mcp_servers:{simulink:{enabled:stage===1||deny}}}}});else if(m.method==='thread/resume'){send({id:m.id,result:{thread:{id:wrong?'other':ID},cwd:__dirname,modelProvider:'openai',sandbox:{type:'readOnly'}}});send({method:'thread/tokenUsage/updated',params:{threadId:ID,turnId:'old',tokenUsage:usage(12377)}})}else if(m.method==='thread/compact/start'){send({id:m.id,result:{}});send({method:'turn/started',params:{threadId:ID,turn:{id:'compact',status:'inProgress'}}});send({method:'item/started',params:{threadId:ID,turnId:'compact',item:{id:'c',type:'contextCompaction'}}});send({method:'thread/tokenUsage/updated',params:{threadId:ID,turnId:'compact',tokenUsage:usage(11736)}});send({method:'item/completed',params:{threadId:ID,turnId:'compact',item:{id:'c',type:'contextCompaction'}}});send({method:'turn/completed',params:{threadId:ID,turn:{id:'compact',status:failed?'failed':'completed'}}})}}});return child}
 return {spawn,calls,children};
}
test('manual compression uses native request and waits for matching completed event',async()=>{
 const o=mockServer(),result=await ctx.compactThread(process.execPath,{root:__dirname,sessionId:ID,model:'gpt-6-luna',spawn:o.spawn,timeoutMs:1000});
 assert.deepEqual(result.before,{used:12377,window:258400});assert.deepEqual(result.after,{used:11736,window:258400});
 const resume=o.calls.find(x=>x.m.method==='thread/resume');assert.equal(resume.m.params.sandbox,'read-only');assert.equal(resume.m.params.modelProvider,'openai');assert.ok(resume.args.includes('mcp_servers.simulink.enabled=false'));
 assert.equal(o.calls.filter(x=>x.m.method==='thread/compact/start').length,1);assert.ok(!o.calls.some(x=>x.m.method==='turn/start'));
});
test('unsafe tool configuration, wrong thread or failed compaction do not report success',async()=>{
 for(const opt of [{deny:true},{wrong:true},{failed:true}]){const o=mockServer(opt);await assert.rejects(()=>ctx.compactThread(process.execPath,{root:__dirname,sessionId:ID,model:'gpt-6-luna',spawn:o.spawn,timeoutMs:1000}));if(opt.deny||opt.wrong)assert.ok(!o.calls.some(x=>x.m.method==='thread/compact/start'));}
});
