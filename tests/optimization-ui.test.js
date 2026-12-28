'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const {createRequire}=require('node:module');
const f=path.join(__dirname,'../src/extension.js'),local=createRequire(f);
function load(){
 const tabs=[],mock={exports:{}},vscode={ViewColumn:{Active:1},window:{showWarningMessage:async()=>undefined,createWebviewPanel(type,title,col,opts){let close;const p={title,closed:false,webview:{html:'',messages:[],postMessage(m){this.messages.push(m)},onDidReceiveMessage(){}},onDidDispose(fn){close=fn},reveal(){},dispose(){this.closed=true;close?.()}};tabs.push(p);return p}}};
 vm.runInNewContext(fs.readFileSync(f,'utf8')+'\nmodule.exports.panel=Panel;module.exports.readerHtml=readerHtml;', {require:id=>id==='vscode'?vscode:local(id),module:mock,exports:mock.exports,__dirname,clearInterval,setInterval,clearTimeout,setTimeout});
 const d={};const p=new mock.exports.panel({appendLine(){}},{get:(k,def)=>d[k]??def,update:async(k,v)=>{d[k]=v}});return {p,tabs,readerHtml:mock.exports.readerHtml,d};
}
test('independent editor readers show only the chosen chat and close on deletion',()=>{
 const {p,tabs,readerHtml}=load();const a=p.chats.active.id;p.chats.begin(a,'Alpha');p.openReader(a);const b=p.chats.create().id;p.chats.begin(b,'Beta');p.openReader(b);p.updateReaders();assert.equal(tabs.length,2);assert.equal(tabs[0].webview.messages.at(-1).value.messages[0].text,'Alpha');assert.equal(tabs[1].webview.messages.at(-1).value.messages[0].text,'Beta');p.chats.remove(a);p.updateReaders();assert.equal(tabs[0].closed,true);assert.equal(tabs[1].closed,false);const html=readerHtml('abc');assert.ok(html.includes('id="history"'));new vm.Script(html.match(/<script nonce="abc">([\s\S]*?)<\/script>/)[1]);
});
test('fresh quota threshold blocks new run, not active process',async()=>{const {p,d}=load();d['codexTaskRouter.quotaPause']=10;p.quotaData={fetchedAt:Date.now(),windows:[{label:'5 小时',remaining:8}]};await assert.rejects(()=>p.guardBeforeRun(),/暂停/);assert.equal(p.child,null);});
test('quota pause disabled allows low nonzero quota',async()=>{const {p}=load();p.quotaData={fetchedAt:Date.now(),windows:[{label:'5 小时',remaining:5}]};assert.equal(await p.guardBeforeRun(),true);});
