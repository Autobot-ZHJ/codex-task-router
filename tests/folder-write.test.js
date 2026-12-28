'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module'),{EventEmitter}=require('node:events'),{PassThrough}=require('node:stream');
const core=require('../src/core'),{ChatStore}=require('../src/chats');
const route={level:'quick',model:'gpt-6-luna',effort:'low',reason:'local test'},ID='12345678-1234-1234-1234-123456789abc',ROOT=require('../src/core').pathKey(fs.realpathSync(__dirname));
test('ordinary folder mode keeps workspace sandbox, never approvals, no user config and skips only git repo requirement',()=>{
 const a=core.chatArgs(route,'folder-write',__dirname,false,null);
 assert.equal(a[a.indexOf('--sandbox')+1],'workspace-write');assert.equal(a[a.indexOf('-a')+1],'never');assert.ok(a.includes('--skip-git-repo-check'));assert.ok(a.includes('--ignore-user-config'));assert.ok(a.includes('sandbox_workspace_write.network_access=false'));assert.ok(!a.includes('danger-full-access'));assert.ok(!core.args(route,'folder-write',__dirname,true).includes('--ignore-user-config'));
 assert.ok(!core.args(route,'workspace-write',__dirname,false).includes('--skip-git-repo-check'));
 const b=core.chatArgs(route,'folder-write',__dirname,false,ID);assert.ok(b.includes('--skip-git-repo-check'));assert.deepEqual(b.slice(-3),['resume',ID,'-']);
});
test('ordinary folder mode persists independently and isolates native session across policy change',()=>{
 const s=new ChatStore(),id=s.active.id;s.setDraft(id,{mode:'folder-write',useConfig:true});assert.equal(s.active.mode,'folder-write');assert.equal(s.active.useConfig,true);s.bind(id,ROOT,'folder-write',true);s.attachSession(id,ID);
 const raw=s.snapshot();assert.equal(raw.chats[0].sessionId,null);const r=new ChatStore(raw);assert.equal(r.active.sessionId,ID);assert.equal(r.active.mode,'folder-write');assert.equal(r.active.sessionMode,'folder-write');
 r.setDraft(id,{mode:'read-only',useConfig:false});r.bind(id,ROOT,'read-only',false);assert.equal(r.active.sessionId,null);
 assert.throws(()=>r.bind(id,ROOT,'read-only',true));assert.throws(()=>r.bind(id,ROOT+'-other','folder-write',false));
});
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function load(vscode={},child){const m={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;module.exports.Panel=Panel;', {require:id=>id==='vscode'?vscode:id==='node:child_process'&&child?child:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout,setInterval,clearInterval});return m.exports;}
function setup({repo='plain',approved=true,dirty=false,afterRepo=false}={}){
 const data={},s=new ChatStore();data['codexTaskRouter.chats.v1']=s.snapshot();
 let approvals=[],gitCalls=0,ran=[],errors=[],posts=[];
 const child={spawn(){const p=new EventEmitter();p.stdout=new PassThrough();p.stderr=new PassThrough();p.stdin=new PassThrough();p.stdin.on('finish',()=>{p.stdout.end(JSON.stringify(route));p.emit('close',0)});return p},execFile(file,args,opts,cb){gitCalls++;if(args.includes('rev-parse')){if(repo==='git'||afterRepo&&gitCalls>1)cb(null,__dirname,'');else if(repo==='error')cb(Error('fatal: detected dubious ownership'),'','fatal: detected dubious ownership');else cb(Error('not git'),'','fatal: not a git repository (or any of the parent directories): .git\n');}else cb(null,'','')}};
 const vscode={workspace:{isTrusted:true,workspaceFolders:[{uri:{scheme:'file',fsPath:__dirname}}],textDocuments:dirty?[{isDirty:true}]:[],getConfiguration(){return {get(key){return key==='codexPath'?process.execPath:'python'}}}},window:{showWarningMessage:async(text,opts)=>{approvals.push({text,detail:opts.detail});return approved?'批准并执行':undefined},showErrorMessage:s=>errors.push(s)},commands:{executeCommand:async()=>{}}};
 const {Panel}=load(vscode,child),p=new Panel({appendLine(){},clear(){}},{get:(k,d)=>data[k]??d,update:async(k,v)=>{data[k]=v}});
 p.view={webview:{postMessage(m){posts.push(m)}}};p.guardBeforeRun=async()=>true;p.refreshQuota=async()=>{};p.run=async(exe,args,work,prompt,id)=>{ran.push({args,prompt});p.chats.attachSession(id,ID);p.chats.recordRun(id,{model:route.model,level:route.level,effort:route.effort,outcome:'response',durationMs:50,usage:{input_tokens:5,output_tokens:2}});p.sendChats(false)};
 return {p,ran,errors,approvals,posts,get gitCalls(){return gitCalls}};
}
async function run(o,mode='folder-write'){await o.p.message({type:'run',chatId:o.p.chats.active.id,prompt:'edit sample',mode,useConfig:false,override:'quick'});}
test('ordinary folder approval permits workspace write without git repository',async()=>{const o=setup();await run(o);assert.equal(o.approvals.length,1);assert.match(o.approvals[0].detail,/非 Git/);assert.match(o.approvals[0].detail,/备份/);assert.equal(o.gitCalls,2);assert.equal(o.ran.length,1);assert.ok(o.ran[0].args.includes('--skip-git-repo-check'));assert.match(o.ran[0].prompt,/非 Git/);assert.equal(o.p.chats.active.sessionMode,'folder-write');});
test('cancel ordinary folder approval does not launch',async()=>{const o=setup({approved:false});await run(o);assert.equal(o.approvals.length,1);assert.equal(o.ran.length,0);assert.equal(o.p.chats.active.sessionId,null);});
test('ordinary mode rejects Git worktrees, unverified Git errors, unsaved editors and repo created during approval',async()=>{for(const opts of [{repo:'git'},{repo:'error'},{dirty:true},{afterRepo:true}]){const o=setup(opts);await run(o);assert.equal(o.ran.length,0);assert.ok(o.errors.length,JSON.stringify(opts));}});
test('existing Git mode remains blocked for plain folder and explains new permission',async()=>{const o=setup();await run(o,'workspace-write');assert.equal(o.ran.length,0);assert.equal(o.approvals.length,0);assert.match(o.errors[0],/非 Git/);});
test('ordinary folder permission is selectable and MCP option is optional',()=>{
 const {html}=load(),markup=html('t');assert.ok(markup.includes('value="folder-write"'));const script=markup.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.disabled=false;this.checked=false;}replaceChildren(){this.children=[];}appendChild(x){this.children.push(x);}setAttribute(){}}
 const els=new Map(),posts=[];let handler;const doc={getElementById(id){if(!els.has(id))els.set(id,new Element());return els.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(m){posts.push(m)}}),setTimeout,clearTimeout});
 handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'draft',override:'quick',mode:'workspace-write',useConfig:true,locked:true,hasSession:true,sessionMode:'workspace-write',sessionUseConfig:true,messages:[]},syncInput:true}}});
 const mode=els.get('mode'),config=els.get('config');mode.value='folder-write';mode.onchange();assert.equal(config.disabled,false);assert.equal(config.checked,true);els.get('run').onclick();assert.equal(posts.at(-1).mode,'folder-write');assert.equal(posts.at(-1).useConfig,true);
});
test('question progress phases are emitted and final outcome is persisted with each chat',async()=>{const o=setup({repo:'git'});await run(o,'workspace-write');assert.equal(o.ran.length,1);assert.ok(o.posts.some(m=>m.type==='phase'&&m.value==='preparing'));assert.ok(o.posts.some(m=>m.type==='phase'&&m.value==='running'));assert.ok(o.posts.some(m=>m.type==='phase'&&m.value==='idle'));assert.equal(o.p.chats.view().active.lastOutcome,'response');assert.equal(new ChatStore(o.p.chats.snapshot()).view().active.lastOutcome,'response');});
test('question badge distinguishes preparing, active, preview, ended, warning, failure and cancelled',()=>{
 const {html}=load(),markup=html('t');assert.ok(markup.includes('id="run-state"'));const script=markup.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.checked=false;this.disabled=false;this.attrs={};}replaceChildren(){this.children=[];}appendChild(x){this.children.push(x);}setAttribute(k,v){this.attrs[k]=v;}}
 const els=new Map();let handler;const doc={getElementById(id){if(!els.has(id))els.set(id,new Element());return els.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(){}}),setTimeout,clearTimeout});
 const send=(type,value)=>handler({data:{type,value}}),render=lastOutcome=>send('chats',{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'draft',override:'quick',mode:'read-only',useConfig:false,messages:[],lastOutcome},syncInput:true});
 render(null);const badge=els.get('run-state');assert.match(badge.textContent,/等待/);send('phase','preparing');send('busy',true);assert.match(badge.textContent,/准备中/);send('phase','running');assert.match(badge.textContent,/对话进行中/);send('phase','preview');assert.match(badge.textContent,/预览中/);send('phase','idle');send('busy',false);
 for(const [outcome,label] of [['response',/已结束/],['warning',/告警/],['failure',/失败/],['cancelled',/停止/]]){render(outcome);assert.match(badge.textContent,label);}
});
