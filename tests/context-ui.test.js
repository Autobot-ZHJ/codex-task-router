'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file),ID='01a2ba46-a844-7413-b9df-29d64806f1cf';
function load(){
 const posts=[],calls=[],state={usage:{used:12377,window:258400},compactedAt:null},data={},mockCtx={readContext:()=>({...state}),async compactThread(exe,o){calls.push(o);o.onProgress({type:'compacting'});state.usage={used:11736,window:258400};state.compactedAt=Date.now();o.onProgress({type:'usage',usage:state.usage});return {before:{used:12377,window:258400},after:state.usage}}};
 const vscode={window:{showWarningMessage(){},showErrorMessage(){}},workspace:{getConfiguration(){return {inspect(){return {globalValue:process.execPath}}}}}};
 const m={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.Panel=Panel;module.exports.html=html;module.exports.readerHtml=readerHtml;', {require:id=>id==='vscode'?vscode:id==='./context'?mockCtx:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout,setInterval,clearInterval,AbortController});
 const p=new m.exports.Panel({appendLine(){}},{get:(k,d)=>data[k]??d,update:async(k,v)=>{data[k]=v}});p.view={webview:{postMessage:x=>posts.push(x)}};p.guardBeforeRun=async()=>true;p.refreshQuota=async()=>{};
 return {p,posts,calls,state,html:m.exports.html,readerHtml:m.exports.readerHtml,data};
}
function bind(p,mode='read-only'){const id=p.chats.active.id;p.chats.bind(id,require('../src/core').pathKey(fs.realpathSync(__dirname)),mode,false);p.chats.attachSession(id,ID);p.chats.begin(id,'first question');p.chats.add(id,'assistant','answer','gpt-6-luna','low');return id;}
test('manual compaction preserves session ID and complete transcript, stores only a system marker',async()=>{
 const {p,calls,posts,data}=load(),id=bind(p),original=JSON.stringify(p.chats.active.messages);
 p.refreshContext(id);await p.compactActive(id);
 assert.equal(calls.length,1);assert.equal(calls[0].sessionId,ID);assert.equal(p.chats.active.sessionId,ID);assert.equal(JSON.stringify(p.chats.active.messages.slice(0,2)),original);
 assert.match(p.chats.active.messages.at(-1).text,/压缩完成/);assert.equal(p.contextView(p.chats.active).usage.used,11736);assert.equal(p.contextView(p.chats.active).source,'manual');assert.equal(data['codexTaskRouter.chats.v1'].chats[0].messages.length,3);
 assert.ok(posts.some(m=>m.type==='phase'&&m.value==='compacting'));assert.equal(p.busy,false);
});
test('automatic compaction marker detected only during a native run with a new marker',()=>{
 const {p,state}=load(),id=bind(p);p.refreshContext(id);state.compactedAt=100;state.usage={used:9000,window:258400};p.refreshContext(id,true);
 const state2=p.contextView(p.chats.active);assert.equal(state2.source,'auto');assert.equal(state2.before.used,12377);assert.equal(state2.after.used,9000);
 p.refreshContext(id,true);assert.equal(p.contextView(p.chats.active).source,'auto');
});
test('no native session, different permission or cross-directory fresh session cannot manually compact',async()=>{
 const {p,calls}=load();assert.equal(p.contextView(p.chats.active).canCompact,false);const id=bind(p);p.chats.setDraft(id,{mode:'workspace-write'});assert.equal(p.contextView(p.chats.active).canCompact,false);await p.compactActive(id);assert.equal(calls.length,0);
 const b=p.chats.create().id;p.chats.bind(b,require('../src/core').pathKey(fs.realpathSync(__dirname)),'multi-write',false);p.chats.attachSession(b,ID);assert.equal(p.contextView(p.chats.active).canCompact,false);
});
function webview(markup){
 const script=markup.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];class El{constructor(){this.children=[];this.value='';this.textContent='';this.checked=false;this.disabled=false;this.hidden=false;this.clientHeight=100;this.scrollHeight=100;this.scrollTop=0}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(){}addEventListener(){}}
 const els=new Map(),posts=[];let handler;const get=id=>{if(!els.has(id))els.set(id,new El());return els.get(id)};
 vm.runInNewContext(script,{document:{getElementById:get,createElement:()=>new El()},window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)}),setTimeout,clearTimeout});
 return {get,posts,send:(type,value)=>handler({data:{type,value}})};
}
test('sidebar and reader display actual context percentage, auto status and native action',()=>{
 const {html,readerHtml}=load(),side=webview(html('t')),reader=webview(readerHtml('t')),context={usage:{used:50000,window:100000},hasSession:true,canCompact:true,source:'auto',compactedAt:Date.now()};
 side.send('chats',{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'',mode:'read-only',override:'auto',messages:[],hasSession:true,sessionMode:'read-only'},context,syncInput:true});
 reader.send('reader',{chatId:'a',title:'A',messages:[],stats:{turns:1,totalTokens:200,durationMs:1},phase:'idle',context});
 for(const v of [side,reader]){assert.equal(v.get('context-progress').value,50);assert.match(v.get('context-status').textContent,/自动压缩/);v.get('context-compact').onclick();assert.equal(v.posts.at(-1).type,'context-compact');assert.equal(v.posts.at(-1).chatId,'a');}
 side.send('busy',true);assert.equal(side.get('context-compact').disabled,true);
});
