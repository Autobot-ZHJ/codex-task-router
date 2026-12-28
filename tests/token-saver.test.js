'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {ChatStore}=require('../src/chats'),core=require('../src/core'),saver=require('../src/token-saver'),bridge=require('../src/context-mode-bridge');
const ID='12345678-1234-1234-1234-123456789abc',root=path.resolve(__dirname),route={level:'quick',model:'gpt-6-luna',effort:'low'};
test('token saver enabled by default, independent from permissions, persists manual off',()=>{
 const store=new ChatStore(),id=store.active.id;assert.equal(store.active.tokenSaving,true);store.setDraft(id,{mode:'read-only',tokenSaving:false});assert.equal(store.active.tokenSaving,false);assert.equal(new ChatStore(store.snapshot()).active.tokenSaving,false);
});
test('changing saving policy isolates a native session without deleting transcript',()=>{
 const store=new ChatStore(),id=store.active.id;store.bind(id,root,'read-only',false);store.attachSession(id,ID);store.begin(id,'old question');store.setDraft(id,{tokenSaving:false});store.bind(id,root,'read-only',false);assert.equal(store.active.sessionId,null);assert.equal(store.active.messages[0].text,'old question');
});
test('safe plugin arguments preserve original read-only sandbox and explicit host adapter',()=>{
 const s={rtk:path.join(root,'rtk.exe'),node:path.join(root,'node.exe'),server:path.join(root,'server.mjs'),bridge:path.join(root,'context-mode-bridge.js'),cache:path.join(root,'cache')};
 const a=core.chatArgs(route,'read-only',root,false,null,[],s);assert.equal(a[a.indexOf('--sandbox')+1],'read-only');assert.equal(a[a.indexOf('-a')+1],'never');assert.ok(a.includes('--ignore-user-config'));assert.ok(a.some(x=>x.includes('mcp_servers.router_context_mode.command')));assert.ok(a.some(x=>x.includes('ctx_index')&&x.includes('ctx_search')));assert.ok(!a.some(x=>x.includes('danger-full-access')));
 const b=core.chatArgs(route,'read-only',root,false,null,[],null);assert.ok(!b.some(x=>x.includes('router_context_mode')));
 assert.match(saver.instructions(s),/rtk/);assert.match(saver.instructions(s),/ctx_search/);
});
test('bridge exposes only in-memory-supplied text index and isolated search, denies files, URLs, execute, purge',()=>{
 assert.deepEqual(bridge.safeCall('ctx_index',{content:'hello',source:'log'}),{content:'hello',source:'log'});
 assert.deepEqual(bridge.safeCall('ctx_search',{queries:['hello'],scope:'project'}),{queries:['hello'],scope:'project'});
 for(const [name,args] of [['ctx_index',{path:'C:/secret.txt'}],['ctx_index',{url:'https://example.com'}],['ctx_index',{content:'hello',path:'C:/secret.txt'}],['ctx_execute',{code:'whoami'}],['ctx_batch',{}],['ctx_purge',{}],['ctx_resume',{}]])assert.throws(()=>bridge.safeCall(name,args));
});


test('webview default checked, toggle remains independent of read-only and sends persisted choice',()=>{
 const vm=require('node:vm'),fs=require('node:fs'),{createRequire}=require('node:module'),file=path.join(__dirname,'../src/extension.js'),local=createRequire(file),m={exports:{}};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;', {require:id=>id==='vscode'?{}:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout});
 const html=m.exports.html('t');assert.match(html,/<input id="token-saving" type="checkbox" checked>/);
 class El{constructor(){this.children=[];this.value='';this.textContent='';this.checked=false;this.disabled=false;this.hidden=false;this.scrollTop=0;this.scrollHeight=100;this.clientHeight=50;}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(){}}
 const els=new Map(),posts=[];let handler;const get=id=>{if(!els.has(id))els.set(id,new El());return els.get(id)};
 vm.runInNewContext(html.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1],{document:{getElementById:get,createElement:()=>new El()},window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)}),setTimeout,clearTimeout});
 handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'test',override:'auto',mode:'read-only',messages:[],tokenSaving:true},syncInput:true}}});
 const box=get('token-saving');assert.equal(box.checked,true);assert.equal(box.disabled,false);assert.equal(get('config').disabled,true);box.checked=false;box.onchange();assert.equal(posts.at(-1).tokenSaving,false);get('run').onclick();assert.equal(posts.at(-1).type,'run');assert.equal(posts.at(-1).tokenSaving,false);assert.equal(posts.at(-1).mode,'read-only');
});
