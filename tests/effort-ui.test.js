'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
test('webview effort selection restores and sends independently from model',()=>{
 const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file),m={exports:{}};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.html=html;', {require:id=>id==='vscode'?{}:local(id),module:m,exports:m.exports,__dirname,process,clearTimeout,setTimeout});
 const html=m.exports.html('t'),script=html.match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];for(const e of ['auto','low','medium','high','xhigh'])assert.ok(html.includes('value="'+e+'"'));
 class Element{constructor(){this.value='';this.children=[];this.textContent='';this.disabled=false;this.checked=false;}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(){}}
 const elements=new Map(),posts=[];let handler;const doc={getElementById(id){if(!elements.has(id))elements.set(id,new Element());return elements.get(id)},createElement(){return new Element()}};
 vm.runInNewContext(script,{document:doc,window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage(m){posts.push(m)}}),setTimeout,clearTimeout});
 handler({data:{type:'chats',value:{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'hello',override:'quick',effortOverride:'xhigh',mode:'read-only',useConfig:false,messages:[]},syncInput:true}}});
 assert.equal(elements.get('level').value,'quick');assert.equal(elements.get('effort').value,'xhigh');elements.get('preview').onclick();assert.equal(posts.at(-1).override,'quick');assert.equal(posts.at(-1).effortOverride,'xhigh');elements.get('effort').value='medium';elements.get('run').onclick();assert.equal(posts.at(-1).effortOverride,'medium');
});
