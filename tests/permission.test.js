'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const {ChatStore,historyForFreshSession}=require('../src/chats');
const ID='12345678-1234-1234-1234-123456789abc',NEXT='87654321-4321-4321-cba9-876543210abc';
const root=require('../src/core').pathKey(fs.realpathSync(__dirname));
function existing(mode='read-only',config=false){const s=new ChatStore(),id=s.active.id;s.bind(id,root,mode,config);s.begin(id,'prior marker 4821');s.attachSession(id,ID);s.add(id,'assistant','previous answer');return s}
test('legacy bound chat changes draft permission but preserves previous session until execution',()=>{
 const a=existing(),raw=a.snapshot();delete raw.chats[0].sessionMode;delete raw.chats[0].sessionUseConfig;
 const s=new ChatStore(raw),id=s.active.id;s.setDraft(id,{mode:'workspace-write',useConfig:true,draft:'next'});
 assert.equal(s.active.mode,'workspace-write');assert.equal(s.active.useConfig,true);assert.equal(s.active.sessionId,ID);
 const saved=s.snapshot();assert.equal(saved.chats[0].mode,'read-only');assert.equal(saved.chats[0].useConfig,false);const reloaded=new ChatStore(saved);assert.equal(reloaded.active.mode,'workspace-write');assert.equal(reloaded.active.useConfig,true);assert.equal(reloaded.active.sessionMode,'read-only');assert.equal(reloaded.active.sessionId,ID);
 reloaded.bind(id,root,'workspace-write',true);assert.equal(reloaded.active.sessionId,null);assert.equal(reloaded.active.messages.length,2);assert.equal(reloaded.active.sessionMode,'workspace-write');assert.equal(reloaded.active.sessionUseConfig,true);
});
test('policy downgrade and optional MCP change require new native session, same-policy keeps UUID',()=>{
 const s=existing('workspace-write',true),id=s.active.id;s.bind(id,root,'workspace-write',true);assert.equal(s.active.sessionId,ID);
 s.setDraft(id,{mode:'read-only',useConfig:true});assert.equal(s.active.useConfig,false);s.bind(id,root,'read-only',false);assert.equal(s.active.sessionId,null);s.attachSession(id,NEXT);s.bind(id,root,'read-only',false);assert.equal(s.active.sessionId,NEXT);
 assert.throws(()=>s.bind(id,root+'-other','read-only',false));assert.throws(()=>s.bind(id,root,'read-only',true));
 const w=existing('workspace-write',true);w.bind(w.active.id,root,'workspace-write',false);assert.equal(w.active.sessionId,null);
});
test('switch back before execution keeps prior native session; draft is not permission grant',()=>{
 const s=existing(),id=s.active.id;s.setDraft(id,{mode:'workspace-write',useConfig:true});s.setDraft(id,{mode:'read-only',useConfig:false});s.bind(id,root,'read-only',false);assert.equal(s.active.sessionId,ID);
});
test('fresh-session context is bounded, includes latest user/assistant history and excludes system messages',()=>{
 const rows=[{role:'user',text:'big'.repeat(10000)},{role:'system',text:'DO_NOT_INCLUDE'},{role:'assistant',text:'prior answer'},{role:'user',text:'marker 4821'}];
 const s=historyForFreshSession(rows);assert.ok(s.includes('marker 4821'));assert.ok(s.includes('prior answer'));assert.ok(!s.includes('DO_NOT_INCLUDE'));assert.ok(s.length<=12000);assert.equal(historyForFreshSession([]),'');
});
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function load(vscode={},child){const m={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;module.exports.Panel=Panel;', {require:id=>id==='vscode'?vscode:id==='node:child_process'&&child?child:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout,setInterval,clearInterval});return m.exports;}
test('bound session enables permission dropdown when idle, locks while executing, clears MCP on read-only',()=>{
 const {html}=load(),script=html('t').match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.disabled=false;this.checked=false;}replaceChildren(){this.children=[];}appendChild(x){this.children.push(x);}setAttribute(){}}
 const elements=new Map(),posts=[];let handler;const doc={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(m){posts.push(m)}}),setTimeout,clearTimeout});
 handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'draft',override:'quick',mode:'read-only',useConfig:false,locked:true,hasSession:true,sessionMode:'read-only',sessionUseConfig:false,messages:[]},syncInput:true}}});
 const mode=elements.get('mode'),config=elements.get('config');assert.equal(mode.disabled,false);assert.equal(config.disabled,true);mode.value='workspace-write';mode.onchange();assert.equal(config.disabled,false);config.checked=true;elements.get('run').onclick();assert.equal(posts.at(-1).mode,'workspace-write');assert.equal(posts.at(-1).useConfig,true);
 mode.value='read-only';mode.onchange();assert.equal(config.checked,false);handler({data:{type:'busy',value:true}});assert.equal(mode.disabled,true);handler({data:{type:'busy',value:false}});assert.equal(mode.disabled,false);elements.get('run').onclick();assert.equal(posts.at(-1).useConfig,false);
});
function setup(mode,config,approved,dirty=false,{afterChange=false,unsaved=false,statusError=false}={}){
 const s=existing(mode,config),data={'codexTaskRouter.chats.v1':s.snapshot()},wantedRoute={level:'quick',model:'gpt-6-luna',effort:'low',reason:'test'};
 let approvals=0,gitCalls=0,statusCalls=0,ran=[],errors=[],details=[];
 const child={spawn(){const p=new EventEmitter();p.stdout=new PassThrough();p.stderr=new PassThrough();p.stdin=new PassThrough();p.stdin.on('finish',()=>{p.stdout.end(JSON.stringify(wantedRoute));p.emit('close',0)});return p},execFile(file,args,opts,cb){gitCalls++;if(args.includes('rev-parse'))return cb(null,__dirname,'');statusCalls++;if(statusError)return cb(Error('status failed'),'','status failed');cb(null,afterChange&&statusCalls>1?' M other.txt':dirty?' M demo.txt\nA  staged.txt\n?? new.txt\n':'','')}};
 const vscode={workspace:{isTrusted:true,workspaceFolders:[{uri:{scheme:'file',fsPath:__dirname}}],textDocuments:unsaved?[{isDirty:true}]:[],getConfiguration(){return {get(key){return key==='codexPath'?process.execPath:'python'}}}},window:{showWarningMessage:async(_text,opts)=>{approvals++;details.push(opts.detail);return approved?'批准并执行':undefined},showErrorMessage:s=>errors.push(s)},commands:{executeCommand:async()=>{}}};
 const {Panel}=load(vscode,child),p=new Panel({appendLine(){},clear(){}},{get:(k,d)=>data[k]??d,update:async(k,v)=>{data[k]=v}});
 p.guardBeforeRun=async()=>true;p.run=async(exe,args,work,prompt,id)=>{ran.push({args,prompt});p.chats.attachSession(id,args.includes('resume')?ID:NEXT)};
 return {p,ran,errors,details,get approvals(){return approvals},get gitCalls(){return gitCalls}};
}
test('cancelled upgrade does not execute, reset session or consume history',async()=>{
 const o=setup('read-only',false,false),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',useConfig:true,override:'quick'});
 assert.equal(o.approvals,1);assert.equal(o.ran.length,0);assert.equal(o.p.chats.active.sessionId,ID);assert.equal(o.p.chats.active.messages.length,2);
});
test('approved upgrade checks Git before and after approval, starts new session with prior context',async()=>{
 const o=setup('read-only',false,true),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',useConfig:false,override:'quick'});
 assert.equal(o.approvals,1);assert.equal(o.gitCalls,4);assert.equal(o.ran.length,1);assert.ok(o.ran[0].args.includes('workspace-write'));assert.ok(o.ran[0].args.includes('never'));assert.ok(!o.ran[0].args.includes('resume'));assert.match(o.ran[0].prompt,/prior marker 4821/);assert.equal(o.p.chats.active.sessionId,NEXT);
});
test('downgrade from MCP-enabled write starts fresh read-only session without user config',async()=>{
 const o=setup('workspace-write',true,true),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'read-only',useConfig:true,override:'quick'});
 assert.equal(o.approvals,0);assert.equal(o.ran.length,1);assert.ok(o.ran[0].args.includes('read-only'));assert.ok(o.ran[0].args.includes('--ignore-user-config'));assert.ok(!o.ran[0].args.includes('resume'));assert.equal(o.p.chats.active.sessionId,NEXT);
});
test('dirty Git workspace permits confirmed write and protects existing changes',async()=>{
 const o=setup('read-only',false,true,true),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',override:'quick'});
 assert.equal(o.approvals,1);assert.equal(o.ran.length,1);assert.equal(o.gitCalls,4);assert.match(o.details[0],/未提交/);assert.match(o.details[0],/3/);assert.match(o.details[0],/demo.txt/);assert.match(o.ran[0].prompt,/保留.*已有/);assert.match(o.ran[0].prompt,/不.*stash/);assert.equal(o.p.chats.active.sessionId,NEXT);
 assert.ok(o.ran[0].args.includes('workspace-write'));assert.ok(!o.ran[0].args.includes('danger-full-access'));
});
test('dirty Git workspace still requires confirmation',async()=>{
 const o=setup('read-only',false,false,true),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',override:'quick'});
 assert.equal(o.approvals,1);assert.equal(o.ran.length,0);assert.equal(o.p.chats.active.sessionId,ID);
});
test('Git status changes during confirmation block launch',async()=>{
 const o=setup('read-only',false,true,true,{afterChange:true}),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',override:'quick'});
 assert.equal(o.approvals,1);assert.equal(o.ran.length,0);assert.match(o.errors[0],/确认期间/);
});
test('unsaved editor or unavailable Git status still blocks launch',async()=>{
 for(const options of [{unsaved:true},{statusError:true}]){const o=setup('read-only',false,true,true,options),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'workspace-write',override:'quick'});assert.equal(o.approvals,0);assert.equal(o.ran.length,0);assert.ok(o.errors.length);}
});


test('malformed new session policy is not resumed',()=>{const s=existing('workspace-write',true),raw=s.snapshot();delete raw.chats[0].sessionUseConfig;const restored=new ChatStore(raw);assert.equal(restored.active.sessionId,null);assert.equal(restored.active.messages.filter(m=>m.role==='user').length,1);});

test('preview never changes session policy or launches Codex',async()=>{const o=setup('read-only',false,true),id=o.p.chats.active.id;await o.p.message({type:'preview',chatId:id,prompt:'preview',mode:'workspace-write',useConfig:true,override:'quick'});assert.equal(o.approvals,0);assert.equal(o.gitCalls,0);assert.equal(o.ran.length,0);assert.equal(o.p.chats.active.sessionId,ID);assert.equal(o.p.chats.active.sessionMode,'read-only');});
test('unchanged read-only policy resumes same native session without duplicate history',async()=>{const o=setup('read-only',false,true),id=o.p.chats.active.id;await o.p.message({type:'run',chatId:id,prompt:'next',mode:'read-only',override:'quick'});assert.equal(o.ran.length,1);assert.ok(o.ran[0].args.includes('resume'));assert.ok(o.ran[0].args.includes(ID));assert.ok(!o.ran[0].prompt.includes('prior marker 4821'));assert.equal(o.p.chats.active.sessionId,ID);});
