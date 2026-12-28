'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const core=require('../src/core'),platform=require('../src/platform');
test('Linux scopes preserve case and quoted paths, excluding URLs and relative paths',()=>{
 const prompt='修改 “/home/me/A B” 和 /tmp/Proj，/tmp/proj /tmp/Proj https://host/path ./relative/file //server/share';
 for(const prompt of ['edit "/"','edit /','edit / now'])assert.deepEqual(core.extractAbsolutePaths(prompt,'linux'),['/']);
 assert.deepEqual(core.extractAbsolutePaths(prompt,'linux'),['/home/me/A B','/tmp/Proj','/tmp/proj']);
});
test('Linux CLI validation requires a real executable file',()=>{
 assert.ok(platform.executable(process.execPath,'linux'));
 for(const p of ['codex',__dirname,__filename+'.missing'])assert.ok(!platform.executable(p,'linux'));
 if(platform.linux)assert.ok(!platform.executable(__filename));
});
test('Linux scope guards distinguish system paths from project names',()=>{
 for(const dir of ['/','/etc','/usr/bin','/proc/self','/tmp','/dev'])assert.ok(platform.protectedDir(dir));
 for(const dir of ['/tmp/project','/home/me/etc','/usrwork'])assert.ok(!platform.protectedDir(dir));
 if(platform.linux)assert.ok(!core.containsPath('/tmp/Project','/tmp/project/a'));
});
