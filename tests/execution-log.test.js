'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function load(vscode){const m={exports:{}};vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.Panel=Panel;module.exports.html=html;', {require:id=>id==='vscode'?vscode:local(id),module:m,exports:m.exports,__dirname,clearTimeout,setTimeout});return m.exports}
test('execution log click explicitly focuses Output and acknowledges the action even while busy',async()=>{
 const shown=[],posts=[],p=new (load({window:{}}).Panel)({appendLine(){},show(preserve){shown.push(preserve)}},{get(){}});p.view={webview:{postMessage(m){posts.push(m)}}};p.busy=true;
 await p.message({type:'log'});assert.deepEqual(shown,[false]);assert.equal(posts.at(-1).type,'log-feedback');assert.match(posts.at(-1).value,/Codex Task Router/);assert.equal(p.busy,true);
});
test('opening log failure is surfaced instead of silently rejecting',async()=>{
 const posts=[],errors=[],p=new (load({window:{showErrorMessage:s=>errors.push(s)}}).Panel)({appendLine(){},show(){throw Error('test unavailable')}},{get(){}});p.view={webview:{postMessage(m){posts.push(m)}}};
 await p.message({type:'log'});assert.equal(posts.at(-1).type,'log-feedback');assert.match(posts.at(-1).value,/无法打开/);assert.equal(errors.length,1);
});
test('log command registered and empty output channel clearly explains no current task',()=>{
 const added=[],shown=[],registered=new Map(),output={appendLine:t=>added.push(t),show:f=>shown.push(f),dispose(){}};
 const vscode={window:{createOutputChannel:()=>output,registerWebviewViewProvider(){}},commands:{registerCommand:(key,fn)=>registered.set(key,fn)}};
 const ext=load(vscode);ext.activate({workspaceState:{get(){}},subscriptions:[]});
 assert.match(added[0],/尚未执行任务/);assert.ok(registered.has('codexTaskRouter.log'));registered.get('codexTaskRouter.log')();assert.deepEqual(shown,[false]);
 const manifest=JSON.parse(fs.readFileSync(path.join(__dirname,'../package.json'),'utf8'));assert.ok(manifest.contributes.commands.some(c=>c.command==='codexTaskRouter.log'));
});
