'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{createRequire}=require('node:module');
const file=path.join(__dirname,'../src/extension.js'),local=createRequire(file);
function setup(){
 const posts=[],m={exports:{}},vscode={window:{showWarningMessage:async()=> '批准并执行'}};
 vm.runInNewContext(fs.readFileSync(file,'utf8')+'\nmodule.exports.Panel=Panel;module.exports.html=html;', {require:id=>id==='vscode'?vscode:local(id),module:m,exports:m.exports,__dirname,process,setTimeout,clearTimeout});
 const p=new m.exports.Panel({appendLine(){}},{get(){},update:async()=>{}});p.view={visible:true,webview:{postMessage(msg){posts.push(msg);return Promise.resolve(true)}}};p.busy=true;
 const id=p.chats.active.id,ask=(mode='workspace-write',scopes=['root'],config=false)=>p.confirmWrite({chatId:id,mode,useConfig:config,scopeKeys:scopes,exe:process.execPath,title:'Confirm',details:'details'});
 const respond=async(remember,approved=true,token)=>{const request=posts.filter(x=>x.type==='write-confirm').at(-1);assert.ok(request);await p.message({type:'write-confirm-result',chatId:id,token:token??request.value.token,approved,remember});};
 return {p,id,ask,respond,posts,html:m.exports.html};
}
test('checkbox is opt-in: approval with unchecked box never remembers',async()=>{
 const {p,ask,respond,posts}=setup();const pending=ask();assert.equal(posts.at(-1).type,'write-confirm');assert.equal(posts.at(-1).value.allowRemember,true);await respond(false);const a=await pending;assert.ok(a);assert.equal(a.remember,false);p.commitWriteApproval(a);const next=ask();assert.equal(posts.at(-1).type,'write-confirm');await respond(false,false);assert.equal(await next,null);
});
test('remember only exact chat permission and scope, revoke when scope changes',async()=>{
 const {p,ask,respond,posts}=setup();const pending=ask();await respond(true);const a=await pending;assert.equal(a.remember,true);p.commitWriteApproval(a);
 const before=posts.filter(x=>x.type==='write-confirm').length;const reused=await ask();assert.equal(reused.reused,true);assert.equal(posts.filter(x=>x.type==='write-confirm').length,before);
 const next=ask('workspace-write',['root','new']);assert.equal(posts.at(-1).type,'write-confirm');await respond(false,false);assert.equal(await next,null);
 const old=ask();assert.equal(posts.at(-1).type,'write-confirm');await respond(false,false);assert.equal(await old,null);
});
test('MCP never suppresses confirmation; forged or cancelled response cannot grant',async()=>{
 const {p,ask,respond,posts}=setup();const pending=ask('multi-write',['root'],true);assert.equal(posts.at(-1).value.allowRemember,false);
 await respond(true,true,'wrong');assert.ok(p.pendingWriteApproval);await respond(true);const a=await pending;assert.equal(a.remember,false);p.commitWriteApproval(a);
 const next=ask();await respond(true,false);assert.equal(await next,null);assert.equal(p.rememberedWrites.size,0);
});
test('explicit reset restores prompt; pending cancellation resolves with no grant',async()=>{
 const {p,id,ask,respond,posts}=setup();const first=ask();await respond(true);p.commitWriteApproval(await first);p.busy=false;await p.message({type:'approval-reset',chatId:id});assert.equal(p.rememberedWrites.size,0);p.busy=true;
 const next=ask();assert.equal(posts.at(-1).type,'write-confirm');p.cancelWriteApproval();assert.equal(await next,null);
});
test('webview confirmation contains unchecked checkbox and reset control',()=>{
 const {html}=setup();const markup=html('t');assert.match(markup,/<input id="confirm-remember" type="checkbox"(?![^>]*checked)[^>]*>/);assert.ok(markup.includes('不再提醒'));assert.ok(markup.includes('id="approval-reset"'));
});


test('dialog resets checkbox on every open and posts explicit result with nonce',()=>{
 const {html}=setup(),script=html('t').match(/<script nonce="t">([\s\S]*?)<\/script>/)[1];
 class El{constructor(){this.value='';this.children=[];this.textContent='';this.checked=false;this.disabled=false;this.hidden=false;this.open=false;}replaceChildren(){this.children=[]}appendChild(x){this.children.push(x)}setAttribute(){}showModal(){this.open=true}close(){this.open=false}focus(){}}
 const elements=new Map(),posts=[];let handler;const get=id=>{if(!elements.has(id))elements.set(id,new El());return elements.get(id)};
 vm.runInNewContext(script,{document:{getElementById:get,createElement:()=>new El()},window:{addEventListener(_,fn){handler=fn}},acquireVsCodeApi:()=>({postMessage:m=>posts.push(m)}),setTimeout,clearTimeout});
 const send=(type,value)=>handler({data:{type,value}});
 send('chats',{chats:[{id:'a',title:'A'}],active:{id:'a',draft:'',override:'auto',mode:'workspace-write',messages:[]},syncInput:true});
 send('write-confirm',{chatId:'a',token:'nonce1',title:'test',details:'<b>literal</b>',allowRemember:true});
 const box=get('confirm-remember');assert.equal(box.checked,false);assert.equal(get('confirm-dialog').open,true);assert.equal(get('confirm-details').textContent,'<b>literal</b>');
 box.checked=true;get('confirm-approve').onclick();assert.equal(posts.at(-1).remember,true);assert.equal(posts.at(-1).token,'nonce1');send('write-confirm-close',{token:'nonce1'});assert.equal(get('confirm-dialog').open,false);
 send('write-confirm',{chatId:'a',token:'nonce2',title:'test',details:'new',allowRemember:false});assert.equal(box.checked,false);assert.equal(box.disabled,true);get('confirm-cancel').onclick();assert.equal(posts.at(-1).approved,false);assert.equal(posts.at(-1).remember,false);
});
test('permission or MCP change revokes remembered approval even before executing',async()=>{
 const {p,id,ask,respond}=setup();p.setChatDraft(id,{mode:'workspace-write',useConfig:false});const first=ask();await respond(true);p.commitWriteApproval(await first);assert.equal(p.rememberedWrites.size,1);
 p.setChatDraft(id,{mode:'folder-write',useConfig:false});assert.equal(p.rememberedWrites.size,0);
 p.setChatDraft(id,{mode:'workspace-write',useConfig:false});const next=ask();await respond(true);p.commitWriteApproval(await next);p.setChatDraft(id,{mode:'workspace-write',useConfig:true});assert.equal(p.rememberedWrites.size,0);
});
