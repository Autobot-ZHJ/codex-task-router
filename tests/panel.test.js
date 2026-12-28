'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),localRequire=createRequire(file);
function load(confirm='删除聊天'){
 const mock={exports:{}},vscode={window:{showWarningMessage:async()=>confirm}};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.panel=Panel;module.exports.html=html;', {require:id=>id==='vscode'?vscode:localRequire(id),module:mock,exports:mock.exports,__dirname,clearInterval,setInterval,clearTimeout,setTimeout});
 return mock.exports;
}
function setup(confirm,update=async()=>{}){
 const {panel:Panel}=load(confirm),messages=[],saved=[];
 const p=new Panel({appendLine(){}},{get(){return undefined},update:async(k,v)=>{saved.push(v);await update()}});
 p.view={webview:{postMessage(m){messages.push(m)}}};return {p,messages,saved};
}
test('chat initialization reports busy status after panel reload',async()=>{const {p,messages}=setup();p.busy=true;await p.chatAction({type:'chats-init'});assert.ok(messages.some(m=>m.type==='chats'));assert.ok(messages.some(m=>m.type==='busy'&&m.value===true));});
test('saving a draft does not block immediate run command',async()=>{let release;const {p}=setup(undefined,()=>new Promise(r=>{release=r}));const promise=p.chatAction({type:'chat-draft',chatId:p.chats.active.id,draft:'hello'});await Promise.resolve();await Promise.resolve();assert.equal(p.chatChanging,false);if(release)release();await promise;});
test('new, switch and confirmed local delete keep other chat',async()=>{const {p,saved}=setup();const a=p.chats.active.id;await p.chatAction({type:'chat-new',chatId:a,draft:'a draft',override:'quick'});const b=p.chats.active.id;assert.notEqual(a,b);await p.chatAction({type:'chat-select',chatId:b,target:a,draft:'b draft'});assert.equal(p.chats.active.draft,'a draft');await p.chatAction({type:'chat-delete',chatId:a});assert.equal(p.chats.active.id,b);assert.equal(p.chats.active.draft,'b draft');assert.ok(saved.length>=3);});
test('cancel deletion keeps original chat',async()=>{const {p}=setup('cancel');const a=p.chats.active.id;await p.chatAction({type:'chat-delete',chatId:a});assert.equal(p.chats.active.id,a);});
test('webview executes and renders chat picker/history; sends intentional new chat',()=>{
 const {html}=load(),rendered=html('t');assert.ok(rendered.includes('id="chat-new"'));assert.ok(rendered.includes('id="chat-delete"'));assert.ok(rendered.includes('id="quota-card"'));
 const script=rendered.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 let handler,posts=[];class Element{constructor(){this.children=[];this.value='';this.textContent='';this.checked=false;this.disabled=false;}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(){}}
 const elements=new Map(),document={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},createElement(){return new Element()}};
 const context={document,acquireVsCodeApi:()=>({postMessage(m){posts.push(m)}}),window:{addEventListener(_,fn){handler=fn}},clearTimeout,setTimeout};
 vm.runInNewContext(script,context);assert.ok(posts.some(m=>m.type==='chats-init'));handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'},{id:'b',title:'B'}],active:{id:'a',draft:'draft',override:'auto',mode:'read-only',useConfig:false,locked:false,hasSession:false,messages:[{role:'user',text:'hello'},{role:'assistant',text:'world',model:'gpt-6-luna'}]},syncInput:true}}});
 assert.equal(elements.get('chat-list').children.length,2);assert.equal(elements.get('chat-history').children[1].children[1].textContent,'world');assert.equal(elements.get('prompt').value,'draft');elements.get('chat-new').onclick();assert.equal(posts.at(-1).type,'chat-new');assert.equal(posts.at(-1).chatId,'a');
});
