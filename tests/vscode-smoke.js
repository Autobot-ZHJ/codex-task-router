const assert=require('node:assert/strict');
const vscode=require('vscode');
exports.run=async function(){
 const ext=vscode.extensions.getExtension('local-engineering.codex-task-router');
 assert.ok(ext,'extension not registered');
 await ext.activate();
 assert.ok(ext.isActive,'extension not active');
 const cmds=await vscode.commands.getCommands(true);
 assert.ok(cmds.includes('codexTaskRouter.open'));
 assert.ok(cmds.includes('codexTaskRouter.review'));
 assert.ok(cmds.includes('codexTaskRouter.log'));
 await vscode.commands.executeCommand('codexTaskRouter.open');
 await new Promise(r=>setTimeout(r,1000));
 await vscode.commands.executeCommand('codexTaskRouter.log');
 console.log('VS Code integration activation and panel command PASS');
 console.log('Codex Router log command execution PASS');
};
