'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function setupPanel(){
 const tabs=[],posts=[],mock={exports:{}},vscode={ViewColumn:{Active:1},window:{createWebviewPanel(){let close;const p={closed:false,webview:{postMessage(){},onDidReceiveMessage(){}},onDidDispose(fn){close=fn},reveal(){},dispose(){this.closed=true;close?.()}};tabs.push(p);return p}}};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.Panel=Panel;module.exports.html=html;', {require:id=>id==='vscode'?vscode:local(id),module:mock,exports:mock.exports,__dirname});
 const p=new mock.exports.Panel({appendLine(){}},{get(){},update:async()=>{}});p.view={webview:{postMessage(m){posts.push(m)}}};
 return {p,tabs,posts,html:mock.exports.html};
}
test('toggle opens and closes the editor, external close also restores sidebar',async()=>{
 const {p,tabs,posts}=setupPanel(),id=p.chats.active.id;
 await p.message({type:'toggle-reader',chatId:id});assert.equal(tabs.length,1);assert.equal(posts.at(-1).type,'reader-visibility');assert.equal(posts.at(-1).value.open,true);
 p.busy=true;await p.message({type:'toggle-reader',chatId:id});assert.equal(tabs[0].closed,true);assert.equal(posts.at(-1).value.open,false);assert.equal(p.busy,true);
 await p.message({type:'toggle-reader',chatId:id});tabs[1].dispose();assert.equal(posts.at(-1).value.open,false);assert.equal(p.readerPanels.has(id),false);
});
test('sidebar visibility is scoped to active chat and included on new panel initialization',()=>{
 const {p,posts,tabs}=setupPanel(),a=p.chats.active.id;p.openReader(a);p.sendChats(true);assert.equal(posts.at(-1).value.readerOpen,true);
 const b=p.chats.create().id;p.sendChats(true);assert.equal(posts.at(-1).value.readerOpen,false);
 p.chats.select(a);p.sendChats(true);assert.equal(posts.at(-1).value.readerOpen,true);
 p.chats.select(b);p.openReader(b);tabs[0].dispose();p.sendChats(true);assert.equal(posts.at(-1).value.readerOpen,true);
});
test('sidebar button reflects real lifecycle, hides only transcript and leaves prompt',()=>{
 const {html}=setupPanel(),markup=html('t'),script=markup.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.children=[];this.value='';this.textContent='';this.checked=false;this.disabled=false;this.hidden=false;this.scrollTop=0;this.scrollHeight=1000;this.clientHeight=100;this.attrs={}}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(k,v){this.attrs[k]=v}}
 const ids=new Map(),posts=[];let handler;const get=id=>{if(!ids.has(id))ids.set(id,new Element());return ids.get(id)};
 vm.runInNewContext(script,{document:{getElementById:get,createElement:()=>new Element()},window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)}),setTimeout,clearTimeout});
 const send=(type,value)=>handler({data:{type,value}}),render=(id,readerOpen)=>send('chats',{readerOpen,chats:[{id,title:id}],active:{id,title:id,draft:'draft',override:'auto',mode:'read-only',messages:[]},syncInput:true});
 render('a',false);const btn=get('chat-reader'),wrapper=get('chat-transcript'),badge=get('run-state');assert.match(badge.textContent,/^对话状态：/);assert.equal(badge.hidden,false);assert.equal(btn.textContent,'展开对话');assert.equal(wrapper.hidden,false);
 btn.onclick();assert.equal(posts.at(-1).type,'toggle-reader');send('reader-visibility',{chatId:'a',open:true});assert.equal(btn.textContent,'收起对话');assert.equal(wrapper.hidden,true);assert.equal(badge.hidden,true);assert.equal(get('prompt').disabled,false);send('phase','running');send('busy',true);assert.match(badge.textContent,/对话进行中/);
 send('reader-visibility',{chatId:'a',open:false});assert.equal(btn.textContent,'展开对话');assert.equal(wrapper.hidden,false);assert.equal(badge.hidden,false);assert.match(badge.textContent,/对话进行中/);
 render('b',true);send('reader-visibility',{chatId:'a',open:false});assert.equal(wrapper.hidden,true);assert.equal(badge.hidden,true);assert.equal(btn.textContent,'收起对话');render('c',false);assert.equal(wrapper.hidden,false);assert.equal(badge.hidden,false);
 assert.match(markup,/id="chat-transcript"[\s\S]*?id="chat-history"[\s\S]*?<\/div><\/div><div class="composer-title"/);
});
