'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const {ChatStore}=require('../src/chats');
test('custom chat title is persistent and not overwritten on first prompt',()=>{
 const s=new ChatStore(),id=s.active.id;s.rename(id,'  My project  ');s.begin(id,'first prompt');
 assert.equal(new ChatStore(s.snapshot()).active.title,'My project');assert.throws(()=>s.rename(id,'  '));assert.throws(()=>s.rename(id,'x'.repeat(81)));
});
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function load(vscode={}){const m={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;module.exports.Panel=Panel;', {require:id=>id==='vscode'?vscode:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout,setInterval,clearInterval});return m.exports;}
test('rename and search use chat identity and preserve unsent draft',async()=>{
 let picked,items;const {Panel}=load({window:{showInputBox:async()=> 'Renamed',showQuickPick:async list=>{items=list;return list.find(x=>x.id===picked)}}});
 const data={};const p=new Panel({appendLine(){}},{get:k=>data[k],update:async(k,v)=>{data[k]=v;}});
 const a=p.chats.active.id;await p.message({type:'chat-rename',chatId:a,draft:'unsent'});
 assert.equal(p.chats.active.title,'Renamed');assert.equal(p.chats.active.draft,'unsent');
 const b=p.chats.create().id;picked=a;await p.message({type:'chat-find',chatId:b,draft:'draft b'});
 assert.equal(p.chats.active.id,a);assert.equal(p.chats.get(b).draft,'draft b');assert.equal(items.length,2);
});
test('compact webview provides keyboard send, templates, quota summary, and log access',()=>{
 const {html}=load(),rendered=html('t');
 for(const id of ['chat-find','chat-rename','quota-summary','template','log','prompt-count'])assert.ok(rendered.includes('id="'+id+'"'),id);
 const script=rendered.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.checked=false;this.disabled=false;this.scrollTop=0;this.scrollHeight=100;this.clientHeight=50;}replaceChildren(){this.children=[];}appendChild(x){this.children.push(x);}setAttribute(){}focus(){}}
 const elements=new Map(),posts=[];let handler;
 const doc={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(m){posts.push(m)}}),setTimeout,clearTimeout});
 handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'draft',override:'quick',effortOverride:'xhigh',mode:'read-only',messages:[]},syncInput:true}}});
 const p=elements.get('prompt'),template=elements.get('template');template.value='review';template.onchange();assert.match(p.value,/^draft\n\n/);assert.ok(p.value.length>7);
 const before=posts.length;p.onkeydown({key:'Enter',ctrlKey:true,isComposing:true,preventDefault(){}});assert.equal(posts.length,before);
 p.onkeydown({key:'Enter',ctrlKey:true,preventDefault(){}});assert.equal(posts.at(-1).type,'run');assert.equal(posts.at(-1).effortOverride,'xhigh');
 handler({data:{type:'busy',value:true}});p.onkeydown({key:'Enter',ctrlKey:true,preventDefault(){}});assert.equal(posts.at(-1).type,'run');
 elements.get('log').onclick();assert.equal(posts.at(-1).type,'log');
 handler({data:{type:'quota',value:{state:'ready',data:{windows:[{label:'5h',remaining:32}],fetchedAt:Date.now()},threshold:0}}});assert.match(elements.get('quota-summary').textContent,/32%/);
});
test('manual scrolling is preserved on same chat update',()=>{
 const {html}=load(),script=html('t').match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.checked=false;this.disabled=false;this.scrollTop=0;this.scrollHeight=1000;this.clientHeight=100;}replaceChildren(){this.children=[];}appendChild(x){this.children.push(x);}setAttribute(){}focus(){}}
 const elements=new Map();let handler;const doc={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(){}}),setTimeout,clearTimeout});
 const state={chats:[{id:'a',title:'A'}],active:{id:'a',draft:'',override:'auto',mode:'read-only',messages:[]}};
 handler({data:{type:'chats',value:state}});const h=elements.get('chat-history');h.scrollTop=100;
 handler({data:{type:'chats',value:state}});assert.equal(h.scrollTop,100);
});
