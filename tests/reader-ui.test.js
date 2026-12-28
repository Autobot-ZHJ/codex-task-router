'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file),m={exports:{}};
vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.readerHtml=readerHtml;', {require:id=>id==='vscode'?{}:local(id),module:m,exports:m.exports,__dirname});
const html=m.exports.readerHtml('test');
const script=html.match(/<script nonce="test">([\s\S]*?)<\/script>/)[1];
function setup(){
 class Element {
  constructor(){this.children=[];this.className='';this.textContent='';this.clientHeight=200;this._top=0;this.listeners={};this.hidden=false}
  get scrollHeight(){return Math.max(this.clientHeight,this.children.length*100)}
  get scrollTop(){return this._top}
  set scrollTop(n){this._top=Math.max(0,Math.min(n,this.scrollHeight-this.clientHeight))}
  replaceChildren(){this.children=[];this._top=0}
  appendChild(el){this.children.push(el);return el}
  removeChild(el){this.children.splice(this.children.indexOf(el),1);this.scrollTop=this._top}
  get lastChild(){return this.children.at(-1)}
  addEventListener(type,fn){this.listeners[type]=fn}
  setAttribute(){}
 }
 const ids=new Map(),posts=[],listeners={};
 const get=id=>{if(!ids.has(id))ids.set(id,new Element());return ids.get(id)};
 const context={document:{getElementById:get,createElement:()=>new Element()},window:{addEventListener:(type,fn)=>listeners[type]=fn},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)})};
 vm.runInNewContext(script,context);
 const update=messages=>listeners.message({data:{type:'reader',value:{title:'Chat',stats:{turns:1,totalTokens:50,durationMs:1000},messages}}});
 return {get,update,posts,history:get('history')};
}
const rows=Array.from({length:10},(_,i)=>({role:['user','assistant','system'][i%3],text:'message '+i,model:'GPT',effort:'low'}));
test('each role gets distinct style, label and safe text',()=>{
 const {update,history}=setup();update(rows.slice(0,3));
 assert.deepEqual(history.children.map(el=>el.className),['reader-user','reader-assistant','reader-system']);
 assert.notEqual(history.children[0].children[0].textContent,history.children[2].children[0].textContent);
 assert.match(history.children[1].children[0].textContent,/GPT \/ low/);
 for(const role of ['user','assistant','system'])assert.match(html,new RegExp('\\.reader-'+role+'\\s*\\{[^}]*color:[^}]*font[^}]*\\}'));
});
test('initial reader opens at bottom and automatically follows new messages',()=>{
 const {update,history}=setup();update(rows);assert.equal(history.scrollTop,800);
 update([...rows,{role:'assistant',text:'next'}]);assert.equal(history.scrollTop,900);
});
test('manual history scroll keeps position and existing DOM on append or unchanged update',()=>{
 const {update,history,get}=setup();update(rows);const el=history.children[2];history.scrollTop=200;
 history.listeners.scroll?.();update([...rows,{role:'system',text:'next'}]);assert.equal(history.scrollTop,200);
 assert.equal(history.children[2],el);assert.equal(get('reader-latest').hidden,false);
 update([...rows,{role:'system',text:'next'}]);assert.equal(history.children[2],el);assert.equal(history.scrollTop,200);
});
test('manual scroll to bottom and latest button resume auto follow',()=>{
 const {update,history,get}=setup();update(rows);history.scrollTop=200;history.listeners.scroll?.();
 get('reader-latest').onclick();assert.equal(history.scrollTop,800);
 update([...rows,{role:'assistant',text:'next'}]);assert.equal(history.scrollTop,900);
 history.scrollTop=200;history.listeners.scroll?.();history.scrollTop=900;history.listeners.scroll?.();
 update([...rows,{role:'assistant',text:'next'},{role:'user',text:'more'}]);assert.equal(history.scrollTop,1000);
});
test('assistant Markdown code copy remains active and changed message is refreshed',()=>{
 const {update,history,posts}=setup();
 const text='~~~'; const fence=String.fromCharCode(96).repeat(3);
 update([{role:'assistant',text:fence+'js\nconst x=1;\n'+fence}]);
 const button=history.children[0].children[1].children[0].children[0].children[1];
 button.onclick();assert.equal(posts.at(-1).type,'copy-code');assert.equal(posts.at(-1).text,'const x=1;');
 update([{role:'assistant',text:'updated'}]);assert.equal(history.children[0].children[1].textContent,'updated');
});
