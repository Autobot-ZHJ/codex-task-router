'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ChatStore}=require('../src/chats');const core=require('../src/core');
const ID1='12345678-1234-1234-1234-123456789abc',ID2='87654321-4321-4321-4321-cba987654321';
const route={level:'quick',model:'gpt-6-luna',effort:'low'};
test('new chats isolate transcript, session and draft',()=>{
 const s=new ChatStore();const a=s.active.id;s.bind(a,'C:\\demo','read-only',false);s.begin(a,'first prompt');s.attachSession(a,ID1);s.add(a,'assistant','first answer','gpt-6-luna');s.setDraft(a,{draft:'draft a',override:'quick'});
 const b=s.create().id;s.bind(b,'C:\\demo','read-only',false);s.begin(b,'second prompt');s.attachSession(b,ID2);
 assert.equal(s.active.messages.length,1);assert.equal(s.active.sessionId,ID2);s.select(a);
 assert.equal(s.active.messages[1].text,'first answer');assert.equal(s.active.sessionId,ID1);assert.equal(s.active.draft,'draft a');assert.equal(s.active.override,'quick');
});
test('restoring from saved state keeps selected chat, title and conversation',()=>{
 const s=new ChatStore();const a=s.active.id;s.begin(a,'Explain a function');s.bind(a,'C:\\demo','read-only',false);s.attachSession(a,ID1);s.add(a,'assistant','answer');
 const b=s.create().id;s.setDraft(b,{draft:'not sent',override:'complex'});const restored=new ChatStore(JSON.parse(JSON.stringify(s.snapshot())));
 assert.equal(restored.active.id,b);assert.equal(restored.active.draft,'not sent');restored.select(a);assert.equal(restored.active.title,'Explain a function');assert.equal(restored.active.sessionId,ID1);assert.equal(restored.active.messages.at(-1).text,'answer');
});
test('delete removes only chosen chat and last deletion creates an empty chat',()=>{
 const s=new ChatStore();const a=s.active.id;const b=s.create().id;s.begin(b,'b');s.remove(a);assert.equal(s.active.id,b);assert.equal(s.active.messages.length,1);s.remove(b);assert.notEqual(s.active.id,b);assert.equal(s.active.messages.length,0);
});
test('bound chat cannot change project but can select new turn permissions',()=>{
 const s=new ChatStore();const a=s.active.id;s.bind(a,'C:\\demo','read-only',false);s.attachSession(a,ID1);assert.throws(()=>s.bind(a,'D:\\other','read-only',false));s.setDraft(a,{mode:'workspace-write',useConfig:true,override:'complex'});assert.equal(s.active.mode,'workspace-write');assert.equal(s.active.useConfig,true);assert.equal(s.active.override,'complex');assert.equal(s.active.sessionId,ID1);s.bind(a,'C:\\demo','workspace-write',true);assert.equal(s.active.sessionId,null);
});
test('session UUID validated and never silently replaced',()=>{
 const s=new ChatStore(),a=s.active.id;assert.throws(()=>s.attachSession(a,'--last'));assert.throws(()=>s.attachSession(a,ID1));s.bind(a,'C:\\demo','read-only',false);s.attachSession(a,ID1);assert.throws(()=>s.attachSession(a,ID2));assert.equal(s.active.sessionId,ID1);
});
test('invalid persisted state does not select unknown chat',()=>{const s=new ChatStore({version:1,activeId:'missing',chats:[]});assert.ok(s.active.id);assert.throws(()=>s.select('missing'));});
test('chat invocation persists fresh session and resume uses only explicit valid UUID',()=>{
 const a=core.chatArgs(route,'read-only','C:\\demo',false,null);assert.ok(!a.includes('--ephemeral'));assert.ok(a.includes('--no-subagents'));assert.equal(a.at(-1),'-');
 const b=core.chatArgs(route,'read-only','C:\\demo',false,ID1);assert.deepEqual(b.slice(-3),['resume',ID1,'-']);assert.ok(!b.includes('--ephemeral'));assert.ok(!b.includes('--no-subagents'));assert.ok(b.includes('read-only'));assert.ok(b.includes('never'));assert.throws(()=>core.chatArgs(route,'read-only','C:\\demo',false,'--last'));
});
test('new task keeps old single-shot function ephemeral for compatibility',()=>assert.ok(core.args(route,'read-only','C:\\demo').includes('--ephemeral')));
