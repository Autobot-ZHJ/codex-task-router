const test=require('node:test'), assert=require('node:assert/strict');
const core=require('../src/core');
const route={level:'quick',model:'gpt-6-luna',effort:'low'};
test('readonly flags, direct OpenAI, no prompt interpolation',()=>{
 const a=core.args(route,'read-only','C:\\temp\\repo');
 assert.ok(a.includes('read-only')); assert.ok(a.includes('--json')); assert.ok(a.includes('--ignore-user-config'));
 assert.ok(a.includes('model_provider="openai"')); assert.equal(a.at(-1),'-'); assert.ok(!a.includes('--dangerously-bypass-approvals-and-sandbox'));
});
test('write uses constrained sandbox and no escalation',()=>{
 const a=core.args(route,'workspace-write','C:\\test');
 assert.ok(a.includes('workspace-write')); assert.ok(a.includes('never')); assert.ok(a.includes('sandbox_workspace_write.network_access=false'));
});
test('reject unsupported model',()=>assert.throws(()=>core.args({...route,model:'deepseek'},'read-only','x')));
test('reject unsafe mode',()=>assert.throws(()=>core.args(route,'danger-full-access','x')));
test('environment excludes external credentials',()=>{const env=core.safeEnv({PATH:'x',OpenAI_Base_Url:'bad',CHATANYWHERE_API_KEY:'secret',OPENAI_API_KEY:'secret',CODEX_API_KEY:'secret'});assert.equal(env.PATH,'x');assert.equal(Object.keys(env).length,2);assert.equal(env.PYTHONUTF8,'1');});
test('JSONL split and invalid lines handled',()=>{let events=[],lines=[];const stream=core.jsonLines(x=>events.push(x),x=>lines.push(x));stream.push('{"type":"turn.');stream.push('started"}\r\ninvalid\n{"type":"turn.completed"}');stream.end();assert.deepEqual(events.map(x=>x.type),['turn.started','turn.completed']);assert.deepEqual(lines,['invalid']);});
test('Windows uses configured elevated sandbox without disabling sandbox',()=>{const a=core.args(route,'read-only','X',false);assert.equal(a.includes('windows.sandbox="elevated"'),process.platform==='win32');});
test('failed commands produce warning not successful task claim',()=>{assert.equal(core.outcome({code:0,completed:true,finalText:true,failedCommand:true}), 'warning');});
test('missing final response is failure',()=>{assert.equal(core.outcome({code:0,completed:true,finalText:false}), 'failure');});
test('completed response is distinct from verified work',()=>{assert.equal(core.outcome({code:0,completed:true,finalText:true}), 'response');});
