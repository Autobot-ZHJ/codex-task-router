'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file),m={exports:{}};
vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;module.exports.readerHtml=readerHtml;module.exports.Panel=Panel;', {require:id=>id==='vscode'?{}:local(id),module:m,exports:m.exports,__dirname,clearTimeout,setTimeout});
const rows=Array.from({length:10},(_,i)=>({role:['user','assistant','system'][i%3],text:'message '+i,model:'GPT',effort:'low'}));
function setup(reader){
 const markup=(reader?m.exports.readerHtml:m.exports.html)('t');
 const script=markup.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class Element{
  constructor(){this.children=[];this.className='';this.textContent='';this.value='';this.checked=false;this.disabled=false;this.clientHeight=200;this._top=0;this.attrs={};this.hidden=false;this.listeners={}}
  get scrollHeight(){return Math.max(this.clientHeight,this.children.length*100)}
  get scrollTop(){return this._top}
  set scrollTop(n){this._top=Math.max(0,Math.min(n,this.scrollHeight-this.clientHeight))}
  replaceChildren(){this.children=[];this._top=0}
  appendChild(el){this.children.push(el);return el}
  removeChild(el){this.children.splice(this.children.indexOf(el),1);this.scrollTop=this._top}
  get lastChild(){return this.children.at(-1)}
  setAttribute(k,v){this.attrs[k]=v}
  addEventListener(type,fn){this.listeners[type]=fn}
 }
 const ids=new Map(),posts=[],listeners={};
 const get=id=>{if(!ids.has(id))ids.set(id,new Element());return ids.get(id)};
 vm.runInNewContext(script,{document:{getElementById:get,createElement:()=>new Element()},window:{addEventListener:(type,fn)=>listeners[type]=fn},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)}),setTimeout,clearTimeout});
 const send=(type,value)=>listeners.message({data:{type,value}});
 const update=(messages,id='a',phase='idle',lastOutcome=null,busy=false)=>{
  const stats={turns:1,totalTokens:50,durationMs:1000,byModel:{}};
  if(reader)send('reader',{title:id,messages,stats,phase,busy,lastOutcome});
  else send('chats',{chats:[{id,title:id}],active:{id,title:id,draft:'',override:'auto',mode:'read-only',messages,lastOutcome},syncInput:false});
 };
 return {get,update,send,posts,markup,history:get(reader?'history':'chat-history')};
}
test('sidebar uses the same role styling and labels as editor reader',()=>{
 const a=setup(false),b=setup(true);a.update(rows.slice(0,3));b.update(rows.slice(0,3));
 assert.deepEqual(a.history.children.map(x=>x.className),b.history.children.map(x=>x.className));
 assert.deepEqual(a.history.children.map(x=>x.children[0].textContent),b.history.children.map(x=>x.children[0].textContent));
 for(const role of ['user','assistant','system'])assert.ok(a.markup.includes('.reader-'+role+'{'));
});
test('sidebar pause, append without node replacement and return latest',()=>{
 const a=setup(false);a.update(rows);assert.equal(a.history.scrollTop,800);
 const prior=a.history.children[1];a.history.scrollTop=200;a.history.onscroll?.();a.history.listeners.scroll?.();
 a.update([...rows,{role:'assistant',text:'next'}]);assert.equal(a.history.scrollTop,200);assert.equal(a.history.children[1],prior);
 assert.equal(a.get('chat-latest').hidden,false);a.get('chat-latest').onclick();assert.equal(a.history.scrollTop,900);
 a.update([...rows,{role:'assistant',text:'next'},{role:'user',text:'more'}]);assert.equal(a.history.scrollTop,1000);
 a.history.scrollTop=200;a.update(rows,'b');assert.equal(a.history.scrollTop,800);assert.notEqual(a.history.children[1],prior);
});
test('reader receives same run status labels and state as sidebar',()=>{
 const a=setup(false),b=setup(true);
 for(const [phase,busy,outcome] of [['idle',false,null],['preview',true,null],['preparing',true,null],['running',true,null],['idle',false,'response'],['idle',false,'warning'],['idle',false,'failure'],['idle',false,'cancelled']]){
  a.update(rows,'a',phase,outcome,busy);a.send('phase',phase);a.send('busy',busy);b.update(rows,'a',phase,outcome,busy);
  const side=a.get('run-state'),read=b.get('run-state');assert.equal(read.textContent,side.textContent);assert.equal(read.attrs['data-state'],side.attrs['data-state']);
 }
});
test('phase transitions broadcast to readers for the correct chat only',()=>{
 const p=new m.exports.Panel({appendLine(){}},{get(){},update:async()=>{}}),a=p.chats.active.id,b=p.chats.create().id;
 const capture=id=>{const messages=[];p.readerPanels.set(id,{webview:{postMessage:m=>messages.push(m)}});return messages};
 const first=capture(a),second=capture(b);
 p.chats.select(a);p.busy=true;p.setPhase('preparing');assert.equal(first.at(-1)?.value.phase,'preparing');assert.equal(second.at(-1)?.value.phase,'idle');
 p.setPhase('running');assert.equal(first.at(-1)?.value.busy,true);assert.equal(first.at(-1)?.value.phase,'running');assert.equal(second.at(-1)?.value.busy,false);
 p.chats.recordRun(a,{model:'GPT',level:'quick',effort:'low',outcome:'response',durationMs:100,usage:null});
 p.busy=false;p.setPhase('idle');assert.equal(first.at(-1)?.value.lastOutcome,'response');assert.equal(second.at(-1)?.value.lastOutcome,null);
});
