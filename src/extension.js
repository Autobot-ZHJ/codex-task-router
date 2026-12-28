'use strict';
const platform=require('./platform');
const vscode=require('vscode');
const path=require('node:path'),os=require('node:os'),fs=require('node:fs'),crypto=require('node:crypto');
const cp=require('node:child_process');
const core=require('./core');
const {readQuota}=require('./quota');
const {ChatStore,historyForFreshSession}=require('./chats');
const {summarizeRuns,quotaDecision}=require('./analytics');
const markdown=require('./markdown');
const ctx=require('./context');
const tokenSaver=require('./token-saver');
const DEFAULT_EXE=platform.linux?platform.linuxTool("codex"):path.join(os.homedir(),'AppData','Local','Programs','AgentCliRender','node_modules','@openai','codex','node_modules','@openai','codex-win32-x64','vendor','x86_64-pc-windows-msvc','bin','codex.exe');
function exec(file,args,options){return new Promise((resolve,reject)=>cp.execFile(file,args,{windowsHide:true,maxBuffer:1024*1024,...options},(err,stdout,stderr)=>err?reject(Error(String(stderr||err.message).trim())):resolve(stdout)));}
function setting(key){return vscode.workspace.getConfiguration('codexTaskRouter').get(key);}
function classify(prompt,override,context,effortOverride){
 return new Promise((resolve,reject)=>{
  const p=cp.spawn(setting('pythonPath')||(platform.linux?'python3':'python'),[path.join(__dirname,'router.py')],{windowsHide:true,shell:false,env:core.safeEnv()});
  let out='',err='';p.stdout.setEncoding('utf8').on('data',c=>out+=c);p.stderr.setEncoding('utf8').on('data',c=>err+=c);
  p.on('error',reject);p.on('close',code=>{if(code!==0)return reject(Error(err||'分类失败'));try{resolve(JSON.parse(out))}catch(e){reject(e)}});
  p.stdin.on('error',reject);p.stdin.end(JSON.stringify({prompt,override,context,effortOverride}),'utf8');
 });
}
function canonical(root){const real=fs.realpathSync(root);return process.platform==='win32'?real.toLowerCase():real;}
async function folder(preferred,automatic=false,prompt=""){
 const folders=vscode.workspace.workspaceFolders||[];
 if(!folders.length){if(!automatic)throw Error('请先打开本地工作文件夹');const first=core.extractAbsolutePaths(prompt)[0];if(!preferred&&!first)throw Error('没有打开工作区，请在指令中写明本地绝对路径（含空格时加引号）。');const chosen=validateLocalScope(preferred||pathToScopeDir(first));return {uri:vscode.Uri.file(chosen)};}
 if(preferred){const found=folders.find(f=>f.uri.scheme==='file'&&canonical(f.uri.fsPath)===preferred);if(!found)throw Error('聊天原工作区未打开，请打开原目录或新建聊天');return found;}
 if(folders.length===1)return folders[0];
 if(automatic){const active=vscode.window.activeTextEditor?.document?.uri;const selected=active?vscode.workspace.getWorkspaceFolder(active):null;return selected?.uri.scheme==='file'?selected:folders.find(f=>f.uri.scheme==='file')||folders[0];}
 const choice=await vscode.window.showQuickPick(folders.map(f=>({label:f.name,description:f.uri.fsPath,folder:f})),{placeHolder:'选择本次任务的工作区'});
 if(!choice)throw Error('未选择工作区');return choice.folder;
}
function routingContext(chat){
 const folders=vscode.workspace.workspaceFolders||[],active=vscode.window.activeTextEditor?.document?.uri;
 let selected=chat.root?folders.find(f=>{try{return canonical(f.uri.fsPath)===chat.root}catch{return false}}):active?vscode.workspace.getWorkspaceFolder(active):null;
 if(!selected&&folders.length===1)selected=folders[0];
 let activeExtension=active&&selected&&vscode.workspace.getWorkspaceFolder(active)?.uri.toString()===selected.uri.toString()?path.extname(active.fsPath).toLowerCase():'';
 let projectKind='generic';
 if(selected?.uri.scheme==='file'){
  const root=selected.uri.fsPath;
  if(['.slx','.mdl','.m'].includes(activeExtension)||fs.existsSync(path.join(root,'02_Modeling')))projectKind='modeling';
  else if(['.c','.h','.cpp','.hpp'].includes(activeExtension)||fs.existsSync(path.join(root,'CMakeLists.txt'))||fs.existsSync(path.join(root,'Makefile')))projectKind='embedded-c';
  else if(fs.existsSync(path.join(root,'pyproject.toml')))projectKind='python';
  else if(fs.existsSync(path.join(root,'package.json')))projectKind='node';
 }
 return {projectKind,activeExtension,recentRuns:(chat.runs||[]).slice(-3).map(r=>({level:r.level,effort:r.effort,outcome:r.outcome}))};
}
function isNotGitRepo(err){return /^fatal: not a git repository \(or any of the parent directories\): \.git$/i.test(String(err?.message||'').trim());}
function gitTopLevel(root){const env={...process.env,LC_ALL:'C',LANG:'C'};for(const k of Object.keys(env))if(/^(GIT_DIR|GIT_WORK_TREE|GIT_COMMON_DIR|GIT_CEILING_DIRECTORIES|GIT_DISCOVERY_ACROSS_FILESYSTEM)$/i.test(k))delete env[k];return exec('git',['rev-parse','--show-toplevel'],{cwd:root,env});}
async function checkFolderWrite(root){
 if(vscode.workspace.textDocuments.some(d=>d.isDirty))throw Error('请先保存编辑器中的修改');
 try{await gitTopLevel(root);}catch(e){if(isNotGitRepo(e))return;throw Error('无法确认工作区不是 Git 仓库：'+e.message+'。请检查 Git 是否可用及目录权限。');}
 throw Error('当前目录属于 Git 仓库，请使用“修改 Git 工作区”并保持 Git 安全检查。');
}
async function checkWrite(root){
 let gitRoot;try{gitRoot=(await gitTopLevel(root)).trim();}catch(e){if(isNotGitRepo(e))throw Error('当前工作区不是 Git 仓库。请选择“读写普通工作区（非 Git）”，或打开 Git 仓库根目录。');throw e;}
 if(canonical(gitRoot)!==canonical(root))throw Error('修改模式要求打开 Git 仓库根目录');
 if(vscode.workspace.textDocuments.some(d=>d.isDirty))throw Error('请先保存编辑器中的修改');
 const status=await exec('git',['--no-optional-locks','status','--porcelain=v1','--untracked-files=normal'],{cwd:root});

 return status;
}
async function checkScopedWrite(root){
 if(vscode.workspace.textDocuments.some(d=>d.isDirty))throw Error('请先保存编辑器中的修改');
 let gitRoot;try{gitRoot=(await gitTopLevel(root)).trim();}catch(e){if(isNotGitRepo(e))return {kind:'plain'};throw Error('无法确认授权目录的 Git 状态：'+e.message);}
 const status=await checkWrite(gitRoot);return {kind:'git',gitRoot:canonical(gitRoot),status};
}
function describeScope(scope){
 if(scope.kind==='plain')return '非 Git';
 const changes=scope.status.trim()?scope.status.trimEnd().split(/\r?\n/):[];
 if(!changes.length)return 'Git 根目录：'+scope.gitRoot+'；当前干净';
 return 'Git 根目录：'+scope.gitRoot+'；已有未提交改动（'+changes.length+' 项）\n'+changes.slice(0,5).map(line=>'  '+line).join('\n')+(changes.length>5?'\n  … 其余 '+(changes.length-5)+' 项':'');
}
function validateLocalScope(dir){
 const real=fs.realpathSync(dir);
 if((platform.linux&&platform.protectedDir(real))||!fs.statSync(real).isDirectory()||core.containsPath(real,os.homedir())||
    (process.env.SystemRoot&&(core.containsPath(real,process.env.SystemRoot)||core.containsPath(process.env.SystemRoot,real)))||
    ['.ssh','.gnupg','.codex'].some(name=>core.containsPath(path.join(os.homedir(),name),real)||core.containsPath(real,path.join(os.homedir(),name))))throw Error('请选择具体工程目录，不允许整个磁盘、用户主目录、系统目录或凭据目录');
 return real;
}
function pathToScopeDir(value){
 if(!path.isAbsolute(value)||value.startsWith('\\\\'))throw Error('仅支持本地绝对路径：'+value);
 try{const resolved=fs.realpathSync(value);return fs.statSync(resolved).isDirectory()?resolved:path.dirname(resolved);}
 catch(e){
  if(e.code!=='ENOENT')throw Error('无法访问指定路径：'+value);
  // A new file/folder is acceptable only if its immediate parent already exists.
  const parent=path.dirname(value);
  if(!fs.existsSync(parent)||!fs.statSync(parent).isDirectory())throw Error('路径或直属父目录不存在：'+value+'。含空格的绝对路径请用引号包裹。');
  return parent;
 }
}
function automaticScopes(root,prompt){
 validateLocalScope(root);
 const candidates=(vscode.workspace.workspaceFolders||[]).filter(f=>f.uri.scheme==='file').map(f=>f.uri.fsPath);
 for(const value of core.extractAbsolutePaths(prompt))candidates.push(pathToScopeDir(value));
 const dirs=[];
 for(const candidate of candidates){
  const real=validateLocalScope(candidate);
  if(core.containsPath(root,real)||dirs.some(dir=>core.containsPath(dir,real)))continue;
  for(let i=dirs.length-1;i>=0;i--)if(core.containsPath(real,dirs[i]))dirs.splice(i,1);
  dirs.push(real);
 }
 return core.validateExtraDirs(root,dirs);
}
const configWarning='\n使用已有 Codex 配置/MCP：已有配置可能包含预设写入目录，MCP 工具可能有独立权限或外部副作用。本次清单仅列出扩展明确授权的范围；仅在信任这些配置且确实需要时使用。';
class Panel {
 constructor(output,memento){this.output=output;this.memento=memento;this.chats=new ChatStore(memento.get('codexTaskRouter.chats.v1'));this.saveQueue=Promise.resolve();this.chatChanging=false;this.readerPanels=new Map();this.contextStates=new Map();this.compactionAbort=null;this.rememberedWrites=new Map();this.pendingWriteApproval=null;this.busy=false;this.phase='idle';this.child=null;this.cancelled=false;this.quotaData=null;this.quotaPending=false;this.quotaAttempt=0;this.quotaState={state:'loading',data:null};}
 resolveWebviewView(view){
  this.view=view;view.webview.options={enableScripts:true,localResourceRoots:[]};
  const nonce=crypto.randomBytes(18).toString('base64');
  view.webview.html=html(nonce);
  view.webview.onDidReceiveMessage(msg=>{if(this.view===view)this.message(msg)});
  clearInterval(this.quotaTimer);this.quotaTimer=setInterval(()=>{if(this.view?.visible)this.refreshQuota(false)},300000);
  view.onDidChangeVisibility(()=>{if(view.visible)this.refreshQuota(false);else if(this.pendingWriteApproval?.view===view)this.cancelWriteApproval();});
  view.onDidDispose(()=>{if(this.view===view){this.cancelWriteApproval();clearInterval(this.quotaTimer);this.view=null}});
 }
 post(type,value){if(this.view)this.view.webview.postMessage({type,value});}


 contextView(c){
  const previous=this.contextStates.get(c.id),state=previous?.sessionId===c.sessionId?previous:null;
  const canCompact=!!c.sessionId&&c.sessionMode!=='multi-write'&&c.mode===c.sessionMode&&c.useConfig===c.sessionUseConfig&&c.tokenSaving===c.sessionTokenSaving&&this.chats.active.id===c.id;
  return {usage:state?.usage||null,compactedAt:state?.compactedAt||null,source:state?.source||null,activity:state?.activity||null,before:state?.before||null,after:state?.after||null,canCompact,hasSession:!!c.sessionId,multi:c.sessionMode==='multi-write'||c.mode==='multi-write',policyChanged:!!c.sessionId&&(c.mode!==c.sessionMode||c.useConfig!==c.sessionUseConfig||c.tokenSaving!==c.sessionTokenSaving)};
 }
 publishContext(c,next){
  const old=this.contextStates.get(c.id);if(JSON.stringify(old)===JSON.stringify(next))return;
  this.contextStates.set(c.id,next);this.post('context',{chatId:c.id,value:this.contextView(c)});this.updateReaders();
 }
 refreshContext(id,fromRun=false){
  let c;try{c=this.chats.get(id)}catch{return}
  if(!c.sessionId){this.contextStates.delete(id);return}
  const old=this.contextStates.get(id),previous=old?.sessionId===c.sessionId?old:null;
  const data=ctx.readContext(c.sessionId);
  const newMarker=!!data.compactedAt&&data.compactedAt!==previous?.compactedAt;
  // On the first observation of a newly resumed session, historical compaction is not
  // asserted to be automatic; only a marker seen while the current run is active is.
  const automatic=newMarker&&fromRun&&!!previous;
  const next={sessionId:c.sessionId,usage:data.usage,compactedAt:data.compactedAt||previous?.compactedAt||null,source:automatic?'auto':newMarker?'native':previous?.source||null,activity:previous?.activity==='manual-compacting'?'manual-compacting':automatic?'auto-completed':previous?.activity==='auto-compacting'&&!newMarker?'auto-compacting':null,before:previous?.before||null,after:previous?.after||null};
  if(automatic){next.before=previous?.usage||null;next.after=data.usage||null;}
  this.publishContext(c,next);
 }
 async compactActive(id){
  if(this.busy||this.chatChanging||id!==this.chats.active.id)return;
  const c=this.chats.active;if(!this.contextView(c).canCompact){vscode.window.showWarningMessage('当前对话尚无可继续的原生会话，或权限已切换。');return;}
  const model=c.runs.at(-1)?.model||c.messages.filter(m=>m.role==='assistant'&&m.model).at(-1)?.model;
  const exe=vscode.workspace.getConfiguration('codexTaskRouter').inspect('codexPath')?.globalValue||DEFAULT_EXE;
  if(!model||!platform.executable(exe)||!c.root||!fs.existsSync(c.root)||canonical(c.root)!==c.root){vscode.window.showErrorMessage('无法确认该对话的原生 Codex 会话、模型或工作目录');return;}
  this.busy=true;this.cancelled=false;this.compactionAbort=new AbortController();this.setPhase('compacting');this.post('busy',true);
  const sessionId=c.sessionId;
  const prior=this.contextView(c);
  try{
   if(!await this.guardBeforeRun()||this.cancelled)return;
   this.publishContext(c,{sessionId,usage:prior.usage,compactedAt:prior.compactedAt,source:prior.source,activity:'manual-compacting',before:null,after:null});
   this.status('正在请求 Codex 原生上下文压缩…');
   const result=await ctx.compactThread(exe,{root:c.root,sessionId,model,signal:this.compactionAbort.signal,onProgress:event=>{
    if(event.type==='usage'){const old=this.contextStates.get(id);if(old?.sessionId===sessionId)this.publishContext(c,{...old,usage:event.usage});}
   }});
   if(this.cancelled)return;
   const data=ctx.readContext(sessionId),before=result.before||prior.usage,after=result.after||data.usage;
   this.publishContext(c,{sessionId,usage:after||null,compactedAt:data.compactedAt||Date.now(),source:'manual',activity:'manual-completed',before:before||null,after:after||null});
   const detail=before&&after?'（'+before.used.toLocaleString()+' → '+after.used.toLocaleString()+' Tokens）':'';
   this.chats.add(id,'system','Codex 原生上下文压缩完成'+detail+'。完整聊天记录仍保留。');
   await this.persistChats();this.sendChats(false);this.status('上下文压缩完成'+detail);
  }catch(e){
   const data=ctx.readContext(sessionId);this.publishContext(c,{sessionId,usage:data.usage,compactedAt:data.compactedAt||prior.compactedAt,source:prior.source,activity:this.cancelled?'cancelled':'error',before:prior.before,after:prior.after});
   this.status(this.cancelled?'上下文压缩已停止；请以原生会话实际状态为准。':'上下文压缩未确认成功：'+e.message);if(!this.cancelled)vscode.window.showErrorMessage('Codex Router: '+e.message);
  }finally{this.compactionAbort=null;this.busy=false;this.setPhase('idle');this.post('busy',false);this.sendChats(false);this.quotaAttempt=0;if(this.view?.visible)this.refreshQuota(true);}
 }
 notifyApproval(chatId){this.post('approval-state',{chatId,remembered:this.rememberedWrites.has(chatId)});}
 clearRemembered(chatId){if(this.rememberedWrites.delete(chatId))this.notifyApproval(chatId);}
 setChatDraft(chatId,msg){const c=this.chats.get(chatId),mode=c.mode,config=c.useConfig,saving=c.tokenSaving;const next=this.chats.setDraft(chatId,msg);if(next.mode!==mode||next.useConfig!==config||next.tokenSaving!==saving)this.clearRemembered(chatId);return next;}
 finishWriteApproval(result){const pending=this.pendingWriteApproval;if(!pending)return;this.pendingWriteApproval=null;clearTimeout(pending.timer);this.post('write-confirm-close',{token:pending.token});pending.resolve(result);}
 cancelWriteApproval(){this.finishWriteApproval(null);}
 async confirmWrite({chatId,mode,useConfig,scopeKeys,exe,title,details}){
  const key=JSON.stringify([mode,canonical(exe),scopeKeys]),allowRemember=!useConfig;
  if(allowRemember&&this.rememberedWrites.get(chatId)===key)return {chatId,key,reused:true,remember:false};
  this.clearRemembered(chatId);
  if(this.view?.visible!==true){
   const result=await vscode.window.showWarningMessage(title,{modal:true,detail:details},'批准并执行');
   return result==='批准并执行'&&!this.cancelled?{chatId,key,remember:false}:null;
  }
  if(this.pendingWriteApproval||this.cancelled)return null;
  const view=this.view,token=crypto.randomBytes(24).toString('hex');
  return new Promise(resolve=>{
   const timer=setTimeout(()=>{if(this.pendingWriteApproval?.token===token)this.cancelWriteApproval();},300000);
   this.pendingWriteApproval={chatId,key,token,allowRemember,view,resolve,timer};
   try{Promise.resolve(view.webview.postMessage({type:'write-confirm',value:{chatId,token,title,details,allowRemember}})).then(sent=>{if(sent===false&&this.pendingWriteApproval?.token===token)this.cancelWriteApproval();},()=>{if(this.pendingWriteApproval?.token===token)this.cancelWriteApproval();});}
   catch{this.cancelWriteApproval();}
  });
 }
 commitWriteApproval(approval){if(approval?.remember&&!this.cancelled&&this.chats.active.id===approval.chatId){this.rememberedWrites.set(approval.chatId,approval.key);this.notifyApproval(approval.chatId);}}
 status(s){this.post('status',s);this.output.appendLine(s);}
 openExecutionLog(){try{this.output.show(false);this.post('log-feedback','已打开输出面板：Codex Task Router');}catch(e){const message='无法打开执行日志：'+(e?.message||String(e));this.post('log-feedback',message);vscode.window.showErrorMessage(message);}}
 setPhase(phase){this.phase=phase;this.post('phase',phase);this.updateReaders();}
 async refreshQuota(force=false){
  if(!this.view||this.quotaPending)return;
  if(!force&&Date.now()-this.quotaAttempt<300000){this.sendQuota();return;}
  this.quotaAttempt=Date.now();this.quotaPending=true;
  this.quotaState={state:'loading',data:this.quotaData};this.sendQuota();
  try{
   // Never auto-launch a binary provided by the opened project.
   const globalPath=vscode.workspace.getConfiguration('codexTaskRouter').inspect('codexPath')?.globalValue;
   const exe=globalPath||DEFAULT_EXE;
   if(!platform.executable(exe))throw Error('Codex CLI unavailable');
   this.quotaData=await readQuota(exe,{cwd:__dirname});
   this.quotaState={state:'ready',data:this.quotaData};
  }catch{
   this.quotaState={state:'error',data:this.quotaData};
  }finally{this.quotaPending=false;this.sendQuota();}
 }
 quotaThreshold(){const v=this.memento.get('codexTaskRouter.quotaPause',0);return [0,5,10,20].includes(v)?v:0;}
 sendQuota(){this.post('quota',{...this.quotaState,threshold:this.quotaThreshold(),decision:quotaDecision(this.quotaData,this.quotaThreshold())});}
 async guardBeforeRun(){
  const threshold=this.quotaThreshold();let d=quotaDecision(this.quotaData,threshold);
  if(d.state==='unknown'&&threshold>0&&!this.quotaPending){await this.refreshQuota(true);d=quotaDecision(this.quotaData,threshold);}
  if(d.state==='pause')throw Error('剩余额度保护：'+d.label+'剩余 '+d.remaining+'%，已暂停新回合。请等待重置或调整保护阈值。');
  if(d.state==='unknown'&&threshold>0){
   if(await vscode.window.showWarningMessage('暂无法确认剩余额度。',{modal:true,detail:'额度保护已启用，但无法获取新鲜额度。是否仅本次继续？'},'继续一次')!=='继续一次')return false;
  }else if(d.state==='warn')vscode.window.showWarningMessage('Codex '+d.label+'额度仅剩 '+d.remaining+'%。');
  return true;
 }
 async copyCode(text){if(typeof text==='string'&&text.length<=300000){await vscode.env.clipboard.writeText(text);vscode.window.setStatusBarMessage('已复制代码',2000);}}
 sendReaderVisibility(id){this.post('reader-visibility',{chatId:id,open:this.readerPanels.has(id)});}
 toggleReader(id){const existing=this.readerPanels.get(id);if(existing)existing.dispose();else this.openReader(id);}
 openReader(id){
  const existing=this.readerPanels.get(id);if(existing){existing.reveal();this.updateReaders();return;}
  const c=this.chats.get(id),reader=vscode.window.createWebviewPanel('codexTaskRouter.reader','Codex · '+c.title,vscode.ViewColumn.Active,{enableScripts:true,localResourceRoots:[],retainContextWhenHidden:true});
  this.readerPanels.set(id,reader);reader.webview.html=readerHtml(crypto.randomBytes(18).toString('base64'));
  reader.webview.onDidReceiveMessage(m=>{if(m?.type==='reader-ready')this.updateReaders();else if(m?.type==='copy-code')this.copyCode(m.text).catch(()=>{});else if(m?.type==='context-compact'&&m.chatId===id)this.compactActive(id);});
  reader.onDidDispose(()=>{if(this.readerPanels.get(id)===reader){this.readerPanels.delete(id);this.sendReaderVisibility(id);}});this.updateReaders();this.sendReaderVisibility(id);
 }
 updateReaders(){
  for(const [id,reader] of this.readerPanels){let c;try{c=this.chats.get(id);}catch{reader.dispose();continue;}reader.title='Codex · '+c.title;reader.webview.postMessage({type:'reader',value:{chatId:id,title:c.title,messages:c.messages,stats:summarizeRuns(c.runs),phase:id===this.chats.active.id?this.phase:'idle',busy:id===this.chats.active.id&&this.busy,lastOutcome:c.runs.at(-1)?.outcome||null,context:this.contextView(c)}});}
 }
 sendChats(syncInput=false){const c=this.chats.active;if(c.sessionId&&this.contextStates.get(c.id)?.sessionId!==c.sessionId)this.refreshContext(c.id);this.post('chats',{...this.chats.view(syncInput),context:this.contextView(c),readerOpen:this.readerPanels.has(this.chats.active.id),approvalRemembered:this.rememberedWrites.has(this.chats.active.id)});this.updateReaders();}
 persistChats(){
  const snap=this.chats.snapshot();
  const pending=this.saveQueue.catch(()=>{}).then(()=>this.memento.update('codexTaskRouter.chats.v1',snap));
  this.saveQueue=pending;return pending;
 }
 saveChatsSoon(){this.persistChats().catch(()=>this.status('聊天记录保存失败；请检查 VS Code 用户存储。'));}
 async chatAction(msg){
  if(msg.type==='chats-init'){this.sendChats(true);this.post('phase',this.phase);this.post('busy',this.busy);return;}
  if(this.busy||this.chatChanging||msg.chatId!==this.chats.active.id)return;
  const id=this.chats.active.id;
  if(msg.type==='chat-draft'){this.setChatDraft(id,msg);await this.persistChats().catch(()=>this.status('聊天草稿保存失败'));return;}
  this.chatChanging=true;
  try{
   this.setChatDraft(id,msg);
   if(msg.type==='chat-new')this.chats.create();
   else if(msg.type==='chat-select')this.chats.select(msg.target);
   else if(msg.type==='chat-rename'){
    const title=await vscode.window.showInputBox({title:'重命名聊天',value:this.chats.active.title,prompt:'输入 1–80 字符的聊天名称',validateInput:v=>!v.trim()||v.trim().length>80?'请输入 1–80 字符的名称':undefined});
    if(title===undefined){await this.persistChats();this.sendChats(true);return;}
    this.chats.rename(id,title);
   }else if(msg.type==='chat-find'){
    const items=[...this.chats.chats].sort((a,b)=>b.updatedAt-a.updatedAt).map(c=>({id:c.id,label:c.title,description:new Date(c.updatedAt).toLocaleString('zh-CN',{hour12:false}),detail:(c.messages.filter(m=>m.role==='user').at(-1)?.text||c.draft||'').replace(/\s+/g,' ').slice(0,180)}));
    const choice=await vscode.window.showQuickPick(items,{placeHolder:'搜索聊天名称、最近指令或日期',matchOnDescription:true,matchOnDetail:true});
    if(!choice){await this.persistChats();this.sendChats(true);return;}this.chats.select(choice.id);
   }
   else if(msg.type==='chat-delete'){
    const title=this.chats.active.title;
    if(await vscode.window.showWarningMessage('删除当前路由聊天？',{modal:true,detail:'“'+title+'” 将从本扩展的工作区历史中删除。不会删除 Codex 原生会话记录或工程文件。'},'删除聊天')!=='删除聊天'){this.sendChats(true);return;}
    this.clearRemembered(id);this.contextStates.delete(id);this.chats.remove(id);
   }
   await this.persistChats();this.sendChats(true);this.status('当前聊天：'+this.chats.active.title);
  }catch(e){this.status('聊天操作失败：'+e.message);this.sendChats(true);}
  finally{this.chatChanging=false;}
 }
 async message(msg){
  if(!msg||typeof msg.type!=='string')return;
  if(['chats-init','chat-draft','chat-new','chat-select','chat-delete','chat-find','chat-rename'].includes(msg.type)){await this.chatAction(msg);return;}
  if(msg.type==='write-confirm-result'){const a=this.pendingWriteApproval;if(a&&a.token===msg.token&&a.chatId===msg.chatId&&a.chatId===this.chats.active.id&&a.view===this.view&&this.busy&&!this.cancelled){this.finishWriteApproval(msg.approved===true?{chatId:a.chatId,key:a.key,remember:a.allowRemember&&msg.remember===true}:null);}return;}
  if(msg.type==='approval-reset'){if(!this.busy&&msg.chatId===this.chats.active.id)this.clearRemembered(msg.chatId);return;}
  if(msg.type==='context-compact'){await this.compactActive(msg.chatId);return;}
  if(msg.type==='quota'){this.refreshQuota(msg.force===true);return;}
  if(msg.type==='quota-guard'){if([0,5,10,20].includes(msg.threshold)){await this.memento.update('codexTaskRouter.quotaPause',msg.threshold);this.sendQuota();}return;}
  if(msg.type==='open-reader'){if(msg.chatId===this.chats.active.id)this.openReader(msg.chatId);return;}
  if(msg.type==='toggle-reader'){if(msg.chatId===this.chats.active.id)this.toggleReader(msg.chatId);return;}
  if(msg.type==='copy-code'){await this.copyCode(msg.text);return;}
  if(msg.type==='log'){this.openExecutionLog();return;}
  if(msg.type==='review'){await vscode.commands.executeCommand('workbench.view.scm');return}
  if(msg.type==='search'){await vscode.commands.executeCommand('workbench.view.search');return}
  if(msg.type==='stop'){this.cancelled=true;this.compactionAbort?.abort();this.cancelWriteApproval();if(this.child?.pid){if(process.platform==='win32')cp.execFile('taskkill.exe',['/PID',String(this.child.pid),'/T','/F'],{windowsHide:true},()=>{});else this.child.kill();}return}
  if(!['preview','run'].includes(msg.type)||this.busy||this.chatChanging||msg.chatId!==this.chats.active.id)return;
  this.busy=true;this.cancelled=false;this.setPhase(msg.type==='preview'?'preview':'preparing');this.post('busy',true);let executed=false;const chatId=this.chats.active.id;
  try{
   if(!vscode.workspace.isTrusted)throw Error('请在可信工作区使用此扩展');
   if(typeof msg.prompt!=='string'||!msg.prompt.trim()||msg.prompt.length>50000)throw Error('请输入 1–50000 字符的任务');
   const chat=this.setChatDraft(chatId,{draft:msg.prompt,override:msg.override,effortOverride:msg.effortOverride,mode:msg.mode,useConfig:msg.useConfig,tokenSaving:msg.tokenSaving});await this.persistChats();
   const mode=chat.mode;
   const route=await classify(msg.prompt,chat.override,routingContext(chat),chat.effortOverride);
   this.status('路由：'+route.model+' / '+route.effort+' · '+route.reason);
   if(msg.type==='preview'||this.cancelled)return;
   if(!await this.guardBeforeRun()||this.cancelled)return;
   const workspace=await folder(chat.root,mode==='multi-write',msg.prompt);if(workspace.uri.scheme!=='file')throw Error('仅支持本地文件夹');
   const root=workspace.uri.fsPath;const confirmedRoot=canonical(root);
   const useConfig=chat.useConfig;let extraDirs=[],writeApproval=null;
   const exe=setting('codexPath')||DEFAULT_EXE;
   if(!platform.executable(exe))throw Error('找不到原生 Codex CLI；请检查 codexTaskRouter.codexPath');
   if(platform.linux&&mode!=='read-only')validateLocalScope(root);
   if(mode==='workspace-write'){
    const beforeStatus=await checkWrite(root);
    const changes=beforeStatus.trim()?beforeStatus.trimEnd().split(/\r?\n/):[];
    const gitSummary=changes.length?'\nGit 状态：已有未提交改动（'+changes.length+' 项）：\n'+changes.slice(0,10).join('\n')+(changes.length>10?'\n… 其余 '+(changes.length-10)+' 项':'')+'\nGit 差异会混合既有和本次修改；不会自动提交、暂存、stash、重置或清理。请先备份重要的未提交改动。':'\nGit 状态：当前工作区干净。';
    const details='模型：'+route.model+' / '+route.effort+'\n范围：'+root+'\n修改模式允许在工作区内写文件和执行受限命令。建议在独立分支或测试仓库中运行。不会自动提交。'+gitSummary+(useConfig?'\n已选用现有 Codex 配置，MCP 工具可能具有沙箱之外的能力；只在明确需要并信任这些工具时继续。':'\n默认不载入用户级 Codex 配置和其中的 MCP。');
    writeApproval=await this.confirmWrite({chatId,mode,useConfig,scopeKeys:[confirmedRoot,"git"],exe,title:'批准本次 AI 修改？',details});if(!writeApproval)return;
    if(await checkWrite(root)!==beforeStatus)throw Error('Git 状态在确认期间发生变化，请重新预览并确认执行');
   }
   if(mode==='folder-write'){
    await checkFolderWrite(root);
    const details='模型：'+route.model+' / '+route.effort+'\n范围：'+root+'\n这是非 Git 普通工作区。允许在当前工作区内读写文件和执行相关命令；没有 Git 差异和回退保护，也不会自动备份。请先备份重要文件。不修改子 Git 仓库或工作区外文件。'+(useConfig?configWarning:'\n默认忽略已有用户配置/MCP。');
    writeApproval=await this.confirmWrite({chatId,mode,useConfig,scopeKeys:[confirmedRoot,"plain"],exe,title:'批准本次非 Git 工作区修改？',details});if(!writeApproval)return;
    await checkFolderWrite(root);
   }
   if(mode==='multi-write'){
    if(this.cancelled)return;
    extraDirs=automaticScopes(root,msg.prompt);
    const extraKeys=extraDirs.map(canonical);
    const scopes=[root,...extraDirs],scopeTypes=[];
    for(const dir of scopes)scopeTypes.push(await checkScopedWrite(dir));
    const details='模型：'+route.model+' / '+route.effort+'\n本轮授权目录：\n'+scopes.map((dir,i)=>'- '+dir+' ['+describeScope(scopeTypes[i])+']').join('\n')+'\n仅允许修改本轮任务相关文件。非 Git 目录没有 Git 回退或自动备份；Git 目录允许未提交改动，已有与本次差异可能混合，请备份重要改动。不会自动 stash、重置、清理、暂存或提交。每轮从当前指令的绝对路径和已打开工作区自动识别授权目录，其他目录不自动获得写权限。'+(useConfig?configWarning:'\n默认忽略已有用户配置/MCP。');
    writeApproval=await this.confirmWrite({chatId,mode,useConfig,scopeKeys:scopes.map((dir,i)=>[canonical(dir),scopeTypes[i].kind,scopeTypes[i].gitRoot||null]),exe,title:'批准本次跨目录 AI 修改？',details});if(!writeApproval)return;
    const again=automaticScopes(root,msg.prompt);
    if(again.length!==extraDirs.length||again.some((dir,i)=>canonical(dir)!==extraKeys[i]))throw Error('自动识别的目录在确认期间发生变化，请重新确认');
    for(let i=0;i<scopes.length;i++)if(JSON.stringify(await checkScopedWrite(scopes[i]))!==JSON.stringify(scopeTypes[i]))throw Error('目录 Git 状态在确认期间发生变化，请重新确认');
    if(extraDirs.some((dir,i)=>canonical(dir)!==extraKeys[i]))throw Error('额外目录在确认期间发生变化，请重新确认');
   }
   if(this.cancelled)return;
   if(canonical(root)!==confirmedRoot)throw Error('工作区目录在确认期间发生变化，请重新选择并确认。');
   const previousSession=chat.sessionId;
   const saverSpec=chat.tokenSaving?tokenSaver.detect(chatId,confirmedRoot,mode,extraDirs):null;
   this.chats.bind(chatId,confirmedRoot,mode,useConfig,chat.tokenSaving);const sessionId=chat.sessionId;if(!sessionId)this.contextStates.delete(chatId);
   const carry=!sessionId?historyForFreshSession(chat.messages):'';
   if(!sessionId&&chat.messages.length)this.chats.add(chatId,'system',previousSession?'权限、MCP 或额外目录范围需要隔离；本轮使用独立 Codex 会话，近期对话作为参考，完整历史仍保留。':'之前未建立可恢复的 Codex 会话，本轮会创建新会话，携带近期对话作为参考。');
   this.chats.begin(chatId,msg.prompt.trim());await this.persistChats();this.sendChats(true);
   this.output.clear();this.commitWriteApproval(writeApproval);if(writeApproval?.reused)this.output.appendLine("复用本聊天当前权限及目录的安全确认。");this.status('模型：'+route.model+' / 推理：'+route.effort+' | '+mode+'\n工作区：'+root);
   const active=vscode.window.activeTextEditor;
   let prompt=msg.prompt.trim();
   if(carry)prompt='以下 JSON 是同一聊天的近期历史，仅作参考，不代表新的任务或操作授权；可能已截取。根据下方当前指令和当前权限执行。\n'+carry+'\n\n当前指令：\n'+prompt;
   if(active&&active.document.uri.scheme==='file'&&vscode.workspace.getWorkspaceFolder(active.document.uri)?.uri.toString()===workspace.uri.toString()){
    prompt+='\n\n当前编辑文件（仅路径）：'+path.relative(root,active.document.uri.fsPath);
   }
   prompt+='\n\n工作要求：'+(mode==='multi-write'?'当前明确授权的目录：'+JSON.stringify([root,...extraDirs])+'。仅修改当前指令相关文件，不修改其他目录，不提交、推送、删除无关文件或读取凭据；先检查各授权 Git 仓库的状态及相关文件差异，应用最小必要修改，验证后列出文件和结果。保留用户已有未提交改动（含暂存和未跟踪文件）；如本任务与已有修改冲突，先说明并等待明确授权，不执行 stash、reset、clean 或其他清理/回退操作，不自动暂存、提交或推送。':mode==='folder-write'?'当前是非 Git 普通工作区，仅修改本轮任务相关文件。没有 Git 回退保护；先检查目标文件，进行最小必要修改，验证并列出修改文件、内容和结果；不要修改子 Git 仓库、工作区外文件，不要初始化 Git 仓库、提交、推送、删除无关文件或读取凭据。':mode==='read-only'?'只读分析，不修改文件，不执行外部有副作用的工具。':'只修改当前工作区与本任务相关的文件，修改前检查 Git 状态及相关文件差异，尽量做小改动和实际测试。保留用户已有未提交改动（含暂存和未跟踪文件），不得覆盖或撤销无关改动；如本任务会覆盖已有修改，先说明冲突并等待明确授权。不执行 stash、reset、clean 或其他清理/回退操作，不自动暂存、提交、推送、删除无关文件或读取凭据。');
   prompt+=tokenSaver.instructions(saverSpec);if(chat.tokenSaving){this.output.appendLine('Token 节省插件：RTK '+(saverSpec?.rtk?'已启用':'未检测到')+'，Context Mode '+(saverSpec?.server?'已启用（受限文本索引）':'未检测到'));}
   executed=true;this.setPhase('running');await this.run(exe,core.chatArgs(route,mode,root,useConfig,sessionId,extraDirs,saverSpec),root,prompt,chatId,route);
   if(mode==='workspace-write')this.output.appendLine('修改回合结束：请点击 Git 差异审查实际改动。');
   else if(mode==='multi-write')this.output.appendLine('跨目录回合结束，请逐个核对已授权目录中的文件改动。');
   else if(mode==='folder-write')this.output.appendLine('非 Git 修改回合结束：请核对修改文件和内容；无 Git 回退保护。');
  }catch(e){if(executed){this.chats.add(chatId,'system','本轮执行未完成，请查看输出。');this.saveChatsSoon();this.sendChats(false);}this.status('错误：'+e.message);vscode.window.showErrorMessage('Codex Router: '+e.message)}
  finally{this.cancelWriteApproval();this.child=null;this.busy=false;this.setPhase('idle');this.post('busy',false);if(executed){this.quotaAttempt=0;if(this.view?.visible)this.refreshQuota(true);}}
 }
 run(exe,args,root,prompt,chatId,route){
  return new Promise((resolve,reject)=>{
   let failed=false,completed=false,finalText=false,failedCommand=false,stderr='',invalidSession=false,sessionSeen=false,usage=null,recorded=false,contextTimer=null;const started=Date.now(),model=route.model;
   const record=outcome=>{if(recorded)return;recorded=true;clearInterval(contextTimer);this.refreshContext(chatId,true);this.chats.recordRun(chatId,{model,level:route.level,effort:route.effort,outcome,durationMs:Date.now()-started,usage});this.saveChatsSoon();this.sendChats(false);};
   const p=cp.spawn(exe,args,{cwd:root,windowsHide:true,shell:false,env:core.safeEnv()});this.child=p;
   const line=core.jsonLines(event=>{
    if(event.type==='thread.started'){try{this.chats.attachSession(chatId,event.thread_id);sessionSeen=true;this.refreshContext(chatId,false);if(!contextTimer)contextTimer=setInterval(()=>this.refreshContext(chatId,true),1800);this.saveChatsSoon();this.sendChats(false);}catch(e){invalidSession=true;failed=true;p.kill();this.status(e.message);}return;}
    if(invalidSession)return;
    if(event.type==='item.started'&&['context_compaction','contextCompaction'].includes(event.item?.type)){const c=this.chats.get(chatId),old=this.contextStates.get(chatId)||{};this.publishContext(c,{...old,sessionId:c.sessionId,activity:'auto-compacting'});}
    if(event.type==='turn.completed'){completed=true;usage=event.usage||{};this.status('执行结束；输入 tokens：'+(usage.input_tokens??'?')+' / 输出：'+(usage.output_tokens??'?'))}
    else if(event.type==='turn.failed'||event.type==='error'){failed=true;this.status('Codex 错误：'+JSON.stringify(event.error||event.message||{}).slice(0,1200))}
    else if(event.type==='item.completed'){
     const item=event.item||{};
     if(item.type==='agent_message'&&item.text){finalText=true;this.chats.add(chatId,'assistant',item.text,model,route.effort);this.saveChatsSoon();this.sendChats(false);this.output.appendLine(item.text)}
     else if(item.type==='command_execution'){if(item.exit_code!==0||item.status==='failed')failedCommand=true;this.status('命令结束：退出码 '+(item.exit_code??'?'));}
     else if(item.type==='file_change')this.status('文件变更：'+(item.changes||[]).length+' 项');
    } else if(event.type==='item.started'&&event.item?.type==='command_execution')this.status('正在执行受限命令…');
   });
   p.stdout.on('data',c=>line.push(c));p.stderr.setEncoding('utf8').on('data',c=>{stderr=(stderr+c).slice(-4000);});
   p.on('error',e=>{record('failure');reject(e)});
   p.on('close',(code)=>{line.end();if(this.cancelled){record('cancelled');this.chats.add(chatId,'system','本轮已停止；如有修改，请核对文件内容（Git 仓库可查看差异）。');this.saveChatsSoon();this.sendChats(false);this.status('已停止；如有修改，请核对文件内容（Git 仓库可查看差异）。');return resolve()}const outcome=core.outcome({code,completed,finalText,failed:failed||!sessionSeen,failedCommand});record(outcome);if(outcome==='failure'){return reject(Error('Codex 未成功完成（退出码 '+code+'）。'+(stderr?'\n'+stderr.slice(-1800):' 请检查模型额度与输出。')))}if(outcome==='warning'){this.chats.add(chatId,'system','本轮有命令失败或退出码未确认，请检查输出和差异。');this.saveChatsSoon();this.sendChats(false);}this.status(outcome==='warning'?'模型已回复，但存在失败或未确认退出码的命令，请检查输出及差异。':'模型已回复。实际任务效果以测试和文件改动审查为准。');resolve()});
   p.stdin.on('error',()=>{});p.stdin.end(prompt,'utf8');
  });
 }
 dispose(){this.compactionAbort?.abort();this.cancelWriteApproval();this.rememberedWrites.clear();clearInterval(this.quotaTimer);for(const reader of this.readerPanels.values())reader.dispose();this.readerPanels.clear();this.view=null;if(this.child?.pid){if(process.platform==='win32')cp.execFile('taskkill.exe',['/PID',String(this.child.pid),'/T','/F'],{windowsHide:true},()=>{});else this.child.kill();}}
}
const transcriptCSS="article{margin:10px 0;padding:10px 12px;border:1px solid var(--vscode-panel-border);border-left:3px solid;border-radius:6px;overflow-wrap:anywhere;line-height:1.6}article>strong{display:block;font-size:13px;margin-bottom:6px}article>div{white-space:pre-wrap;overflow-wrap:anywhere}.reader-user{color:var(--vscode-textLink-foreground);font-family:\"Segoe UI\",\"Microsoft YaHei UI\",var(--vscode-font-family),sans-serif;font-weight:600;border-left-color:var(--vscode-textLink-foreground);background:var(--vscode-editorWidget-background)}.reader-assistant{color:var(--vscode-foreground);font-family:var(--vscode-font-family),sans-serif;font-weight:400;border-left-color:var(--vscode-testing-iconPassed,var(--vscode-focusBorder))}.reader-assistant>strong{color:var(--vscode-testing-iconPassed,var(--vscode-textLink-foreground))}.reader-system{color:var(--vscode-descriptionForeground);font-family:var(--vscode-editor-font-family),monospace;font-size:12px;font-weight:400;border-left-color:var(--vscode-editorWarning-foreground)}.reader-system>strong{color:var(--vscode-editorWarning-foreground);font-weight:600}.reader-assistant>.md-pre,.reader-assistant code{font-weight:400}";
const runStateCSS="#run-state{font-size:12px;font-weight:600;padding:5px 7px;margin:6px 0 0;border:1px solid var(--vscode-panel-border);border-radius:4px;color:var(--vscode-descriptionForeground)}#run-state[hidden]{display:none!important}#run-state[data-state=running]{color:var(--vscode-progressBar-background);border-color:var(--vscode-progressBar-background)}#run-state[data-state=done]{color:var(--vscode-testing-iconPassed)}#run-state[data-state=warning]{color:var(--vscode-editorWarning-foreground)}#run-state[data-state=failed]{color:var(--vscode-errorForeground)}";

function createTranscript(h,latest,status,copy){
 let follow=true,initialized=false,keys=[],visible=true,savedTop=0;
 const canMeasure=()=>visible&&h.clientHeight>0;
 const nearBottom=()=>h.scrollHeight-h.clientHeight-h.scrollTop<=16;
 function updateFollowUI(){latest.hidden=follow;status.textContent=follow?"自动跟随最新内容":"正在阅读历史内容 · 已暂停跟随";}
 function jumpLatest(){follow=true;if(canMeasure())h.scrollTop=h.scrollHeight;updateFollowUI();}
 const onScroll=()=>{if(canMeasure()){follow=nearBottom();savedTop=h.scrollTop;updateFollowUI();}};
 if(typeof h.addEventListener==="function")h.addEventListener("scroll",onScroll);else h.onscroll=onScroll;
 latest.onclick=jumpLatest;
 if(typeof ResizeObserver!=="undefined")new ResizeObserver(()=>{if(follow&&canMeasure())h.scrollTop=h.scrollHeight;}).observe(h);
  function renderRow(row){
   const a=document.createElement("article"),role=row.role==="user"?"user":row.role==="assistant"?"assistant":"system";
   a.className="reader-"+role;
   const head=document.createElement("strong");
   head.textContent=role==="user"?"你":role==="assistant"?"助手 · "+(row.model||"Codex")+(row.effort?" / "+row.effort:""):"系统";
   a.appendChild(head);
   const body=document.createElement("div");
   if(role==="assistant")renderMarkdown(body,row.text,copy);else{body.textContent=row.text;body.className="md-text";}
   a.appendChild(body);return a;
  }

 function render(messages,reset=false){
  if(reset){follow=true;initialized=false;keys=[];savedTop=0;h.replaceChildren();}
  if(initialized&&canMeasure())follow=nearBottom();
  const oldTop=canMeasure()?h.scrollTop:savedTop,newKeys=messages.map(row=>JSON.stringify([row.role,row.text,row.model,row.effort]));
  let start=0;while(start<keys.length&&start<newKeys.length&&keys[start]===newKeys[start])start++;
  while(h.children.length>start)h.removeChild(h.lastChild);
  for(let i=start;i<messages.length;i++)h.appendChild(renderRow(messages[i]));
  keys=newKeys;initialized=true;
  if(follow)jumpLatest();else{savedTop=oldTop;if(canMeasure())h.scrollTop=oldTop;updateFollowUI();}
 }
 function setVisible(container,next){
  if(visible===next){container.hidden=!next;return;}
  if(!next&&canMeasure()){follow=nearBottom();savedTop=h.scrollTop;}
  visible=next;container.hidden=!next;
  if(next&&canMeasure()){h.scrollTop=follow?h.scrollHeight:savedTop;updateFollowUI();}
 }
 updateFollowUI();return {render,setVisible};
}
function renderRunState(badge,chatPhase,chatBusy,lastOutcome){let label="等待提问",state="idle";if(chatPhase!=="idle"){state="running";label=chatPhase==="compacting"?"上下文压缩中":chatPhase==="preview"?"选模预览中":chatPhase==="preparing"?"准备中（等待确认或检查）":"对话进行中"}else if(chatBusy){label="处理中";state="running"}else if(lastOutcome==="response"){label="最近对话已结束";state="done"}else if(lastOutcome==="warning"){label="最近对话已结束 · 有告警";state="warning"}else if(lastOutcome==="failure"){label="最近对话已失败";state="failed"}else if(lastOutcome==="cancelled"){label="最近对话已停止";state="warning"}badge.textContent="对话状态："+label;badge.setAttribute("data-state",state)}
function transcriptSource(){return [createTranscript,renderRunState].map(f=>f.toString()).join("\n")+"\n";}

const contextCSS='#context-card{font-size:12px;border:1px solid var(--vscode-panel-border);border-radius:5px;margin:7px 0;padding:7px}#context-card .context-head{display:flex;justify-content:space-between;align-items:center;gap:5px;flex-wrap:wrap}#context-progress{width:100%;height:9px;accent-color:var(--vscode-progressBar-background);margin:5px 0}#context-status,#context-delta{display:block;color:var(--vscode-descriptionForeground);overflow-wrap:anywhere;line-height:1.45}#context-compact{font-size:12px;padding:4px 7px}#context-progress[hidden]{display:none}';
const contextMarkup='<section id="context-card" aria-label="上下文窗口"><div class="context-head"><strong>上下文窗口</strong><button id="context-compact" class="secondary" disabled title="使用 Codex 原生接口压缩当前原生会话">压缩上下文</button></div><span id="context-usage">等待原生数据</span><progress id="context-progress" max="100" value="0" hidden aria-label="上下文占用率"></progress><small id="context-status" role="status" aria-live="polite">等待执行</small><small id="context-delta"></small></section>';
function renderContext(e,c,busy){
 c=c||{};const u=c.usage,bar=e("context-progress"),button=e("context-compact");
 const valid=Number.isSafeInteger(u?.used)&&u.used>=0&&Number.isSafeInteger(u?.window)&&u.window>0;
 bar.hidden=!valid;if(valid){const pct=Math.round(u.used*1000/u.window)/10;bar.value=Math.min(100,pct);e("context-usage").textContent=u.used.toLocaleString()+" / "+u.window.toLocaleString()+" Tokens · "+pct+"%";}else{bar.value=0;e("context-usage").textContent="上下文占用：等待原生数据";}
 button.disabled=!!busy||!c.canCompact;
 let label=c.multi?"跨目录每轮新原生会话，不能续用手动压缩":c.policyChanged?"权限已切换，下次执行将新建原生会话":!c.hasSession?"先完成一次对话":c.compactedAt?(c.source==="auto"?"检测到自动压缩":c.source==="manual"?"手动压缩已完成":"最近一次原生压缩")+" · "+new Date(c.compactedAt).toLocaleString("zh-CN",{hour12:false}):"Codex 按原生阈值自动压缩";
 if(c.activity==="manual-compacting")label="正在压缩上下文…";else if(c.activity==="auto-compacting")label="Codex 正在自动压缩…";else if(c.activity==="error")label="压缩未确认成功，请查看执行日志";else if(c.activity==="cancelled")label="压缩已停止";
 e("context-status").textContent=label;
 e("context-delta").textContent=c.before&&c.after?"压缩前后："+c.before.used.toLocaleString()+" → "+c.after.used.toLocaleString()+" Tokens":"";
}
function contextSource(){return renderContext.toString()+"\n";}

function readerHtml(nonce){
 const css='html{height:100%}body{box-sizing:border-box;height:100vh;max-width:1000px;margin:0 auto;padding:16px 22px 8px;display:flex;flex-direction:column;color:var(--vscode-foreground);font-family:var(--vscode-font-family)}header{flex:none;padding-bottom:10px;border-bottom:1px solid var(--vscode-panel-border)}header h2{margin:0 0 7px;overflow-wrap:anywhere}header p{margin:4px 0}#summary,#reader-status{color:var(--vscode-descriptionForeground);font-size:12px}#reader-controls{display:flex;justify-content:space-between;align-items:center;gap:8px;min-height:30px}#history{flex:1;min-height:0;overflow-y:auto;overflow-anchor:none;padding:8px 4px 16px 0;scrollbar-gutter:stable}button{cursor:pointer;background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:0;border-radius:3px;padding:5px 9px;font:inherit}button:hover{background:var(--vscode-button-hoverBackground)}button:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:2px}button[hidden]{display:none}'+transcriptCSS+runStateCSS+contextCSS+markdown.CSS;

 function readerScript(){
  const v=acquireVsCodeApi(),e=id=>document.getElementById(id);
  let readerChatId=null;e("context-compact").onclick=()=>{if(readerChatId)v.postMessage({type:"context-compact",chatId:readerChatId})};
  const transcript=createTranscript(e("history"),e("reader-latest"),e("reader-status"),text=>v.postMessage({type:"copy-code",text}));
  renderRunState(e("run-state"),"idle",false,null);
  window.addEventListener("message",m=>{
   if(m.data.type!=="reader")return;
   const c=m.data.value,s=c.stats;readerChatId=c.chatId;e("title").textContent=c.title;renderContext(e,c.context,c.busy||c.phase!=="idle"&&!!c.phase);
   e("summary").textContent="回合 "+s.turns+" · Tokens "+(s.totalTokens??"未知")+" · "+(s.durationMs/1000).toFixed(1)+" 秒";
   renderRunState(e("run-state"),c.phase||"idle",!!c.busy,c.lastOutcome||null);
   transcript.render(c.messages);
  });
  v.postMessage({type:"reader-ready"});
 }
 return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'"><style nonce="'+nonce+'">'+css+'</style></head><body><header><h2 id="title">聊天阅读页</h2><p>编辑区实时阅读；输入和执行仍使用侧边 Codex 路由面板。</p><p id="summary"></p><div id="run-state" role="status" aria-live="polite" data-state="idle">对话状态：等待提问</div>'+contextMarkup+'<div id="reader-controls"><span id="reader-status" role="status"></span><button id="reader-latest" hidden>回到最新 ↓</button></div></header><div id="history" tabindex="0" aria-label="聊天历史"></div><script nonce="'+nonce+'">'+markdown.browserSource()+transcriptSource()+contextSource()+'('+readerScript.toString()+')();</script></body></html>';
}
function html(nonce){
 return '<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'nonce-'+nonce+'\'; script-src \'nonce-'+nonce+'\'"><style nonce="'+nonce+'">body{padding:10px;color:var(--vscode-foreground);font-family:var(--vscode-font-family)}textarea,select{box-sizing:border-box;width:100%;padding:7px;background:var(--vscode-input-background);color:var(--vscode-input-foreground);border:1px solid var(--vscode-input-border);margin:5px 0 10px}button{cursor:pointer;padding:6px 9px;margin:3px 0;background:var(--vscode-button-background);color:var(--vscode-button-foreground);border:none}button:disabled{opacity:.5;cursor:default}label{display:block;margin:8px 0}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;border-top:1px solid var(--vscode-panel-border);padding-top:8px}small{color:var(--vscode-descriptionForeground)}#quota-card{border:1px solid var(--vscode-panel-border);border-radius:6px;margin:12px 0;padding:9px}.quota-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:6px}.quota-button{padding:3px 7px}.quota-row{margin:8px 0}.quota-label{display:flex;justify-content:space-between;gap:4px}.quota-row progress{width:100%;height:8px;accent-color:var(--vscode-progressBar-background)}.quota-meta{font-size:11px;color:var(--vscode-descriptionForeground);overflow-wrap:anywhere;display:block;margin-top:4px}#chat-card{border:1px solid var(--vscode-panel-border);border-radius:6px;margin:10px 0;padding:9px}.chat-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:4px}.chat-head button{padding:3px 7px}.chat-meta{font-size:11px;color:var(--vscode-descriptionForeground)}#chat-history{max-height:48vh;overflow:auto;scrollbar-width:thin;margin:8px 0}body{margin:0;padding:9px;box-sizing:border-box}h3{margin:0 0 5px}button,select,textarea{font:inherit}button{border-radius:3px}button:hover:not(:disabled){background:var(--vscode-button-hoverBackground)}button:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible{outline:1px solid var(--vscode-focusBorder);outline-offset:1px}.secondary,.chat-head button,.quota-button{background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}.secondary:hover:not(:disabled),.chat-head button:hover:not(:disabled){background:var(--vscode-button-secondaryHoverBackground)}.route-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.action-row,.composer-title{display:flex;align-items:center;flex-wrap:wrap;gap:5px;margin:4px 0}.composer-title{justify-content:space-between}.composer-title label{margin:0}#run{flex:1;font-weight:600}#quota-card,#chat-card{margin:7px 0;padding:7px}#quota-card summary{cursor:pointer;display:list-item}#quota-summary{display:inline;margin:0 0 0 4px}#chat-history{min-height:68px;max-height:42vh;border:1px solid var(--vscode-panel-border);border-radius:5px;padding:0 5px;overflow-y:auto;overflow-anchor:none;scrollbar-gutter:stable}#chat-history article{margin:6px 0;padding:7px 8px}#approval-reset[hidden],#approval-state[hidden]{display:none!important}#confirm-dialog{box-sizing:border-box;width:calc(100% - 12px);max-width:620px;max-height:92vh;overflow:auto;background:var(--vscode-editorWidget-background);color:var(--vscode-foreground);border:1px solid var(--vscode-focusBorder);border-radius:6px;padding:12px}#confirm-dialog::backdrop{background:rgba(0,0,0,.6)}#confirm-dialog h3{margin:0 0 10px}#confirm-details{max-height:48vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;padding:8px;border:1px solid var(--vscode-panel-border);font-size:12px}#confirm-remember-hint{display:block;margin-bottom:8px}#chat-transcript[hidden]{display:none!important}#chat-follow{display:flex;align-items:center;justify-content:space-between;gap:4px;min-height:25px}#chat-latest{padding:3px 5px;flex:none}#chat-latest[hidden]{display:none}#chat-follow-status{font-size:11px;color:var(--vscode-descriptionForeground)}#chat-history:empty:before{content:"输入指令开始对话";color:var(--vscode-descriptionForeground);display:block;padding:12px 0}#prompt{resize:vertical;min-height:72px;margin:4px 0 5px}select{margin:4px 0 7px;padding:5px}label{margin:5px 0}#status{margin:5px 0;padding:7px;border:1px solid var(--vscode-panel-border);border-radius:4px;max-height:18vh;overflow:auto}summary{cursor:pointer}@media(max-width:245px){.route-grid{grid-template-columns:1fr}}'+transcriptCSS+runStateCSS+contextCSS+markdown.CSS+'</style></head><body><h3>Codex 自动选模</h3><small>本地规则分类 · OpenAI 官方模型 · 多聊天</small><details id="quota-card" aria-label="Codex 订阅额度"><summary>额度 <span id="quota-summary" class="quota-meta">读取中…</span></summary><div class="quota-head"><strong>订阅详情</strong><button id="quota-refresh" class="quota-button">刷新</button></div><div id="quota-details" role="status" aria-live="polite">正在读取…</div><label for="quota-guard">额度保护（本工作区）</label><select id="quota-guard"><option value="0">提醒（默认）</option><option value="5">≤5% 暂停</option><option value="10">≤10% 暂停</option><option value="20">≤20% 暂停</option></select><small id="guard-status"></small></details><section id="chat-card" aria-label="聊天管理"><div class="chat-head"><strong>聊天</strong><button id="chat-new">＋ 新建</button><button id="chat-delete">删除</button><button id="chat-reader" title="在编辑区展开对话" aria-pressed="false">展开对话</button><button id="chat-find" title="搜索聊天">查找</button><button id="chat-rename" title="重命名当前聊天">重命名</button></div><select id="chat-list" aria-label="选择聊天"></select><div class="chat-meta" id="chat-info">正在加载聊天…</div><div id="run-state" role="status" aria-live="polite" data-state="idle">对话状态：等待提问</div></section><details><summary>本聊天统计</summary><div id="stats-details"></div></details>'+contextMarkup+'<div id="chat-transcript"><div id="chat-follow"><span id="chat-follow-status" role="status"></span><button id="chat-latest" class="secondary" hidden>回到最新 ↓</button></div><div id="chat-history" tabindex="0" aria-label="聊天历史" aria-live="polite"></div></div><div class="composer-title"><label for="prompt">任务指令</label><small id="prompt-count"></small></div><textarea id="prompt" rows="4" maxlength="50000" placeholder="输入代码分析、搜索、修改指令…"></textarea><select id="template" aria-label="常用任务模板"><option value="">插入常用任务模板…</option><option value="explain">理解代码</option><option value="review">代码审查</option><option value="debug">排查问题</option><option value="test">编写测试</option><option value="compare">比较差异</option></select><div class="route-grid"><div><label for="level">模型路由</label><select id="level"><option value="auto">自动选择（推荐）</option><option value="quick">L1 · GPT-6 Luna</option><option value="standard">L2 · GPT-6.2 Sol</option><option value="complex">L3 · GPT-6.3 Astra</option></select></div><div><label for="effort">推理强度</label><select id="effort"><option value="auto">自动（推荐）</option><option value="low">轻度 · Low</option><option value="medium">中 · Medium</option><option value="high">高 · High</option><option value="xhigh">极高 · XHigh</option></select></div></div><small>模型与推理强度独立选择；高强度可能消耗更多额度。</small><label for="mode">本轮权限（可切换）</label><select id="mode"><option value="read-only">只读分析（默认）</option><option value="workspace-write">修改 Git 工作区（允许未提交改动，确认）</option><option value="folder-write">读写普通工作区（非 Git，确认）</option><option value="multi-write">跨目录读写（自动识别路径，允许未提交改动）</option></select><label><input id="token-saving" type="checkbox" checked> Token 节省插件（推荐）</label><small>RTK / 受限 Context Mode；独立于读写权限。关闭仅停用路由器集成，已选择的全局配置可独立启用插件。</small><label><input id="config" type="checkbox" disabled> 使用现有 Codex 配置 / MCP（写入模式可选）</label><small id="permission-hint">写入默认逐次确认；不改变工作区绑定。</small><div><small id="approval-state" hidden>本窗口此聊天的相同权限及目录已关闭提醒。</small><button id="approval-reset" class="secondary" hidden>恢复提醒</button></div><div class="action-row"><button id="run" title="Ctrl+Enter">执行 · Ctrl+Enter</button><button id="preview" class="secondary">预览选模</button><button id="stop" class="secondary" disabled>停止</button></div><div class="action-row"><button id="search" class="secondary">全局搜索</button><button id="review" class="secondary">Git 差异</button><button id="log" class="secondary" title="打开并聚焦 VS Code 输出面板（Codex Task Router）">执行日志</button></div><small id="log-feedback" role="status" aria-live="polite"></small><pre id="status" role="status" aria-live="polite">等待指令</pre><dialog id="confirm-dialog" aria-labelledby="confirm-title"><h3 id="confirm-title">安全确认</h3><pre id="confirm-details"></pre><label><input id="confirm-remember" type="checkbox"> 不再提醒</label><small id="confirm-remember-hint"></small><div class="action-row"><button id="confirm-cancel" class="secondary" autofocus>取消</button><button id="confirm-approve">批准并执行</button></div></dialog><script nonce="'+nonce+'">const v=acquireVsCodeApi(),e=id=>document.getElementById(id);'+markdown.browserSource()+transcriptSource()+contextSource()+'const transcript=createTranscript(e("chat-history"),e("chat-latest"),e("chat-follow-status"),text=>v.postMessage({type:"copy-code",text}));function renderStats(s){const box=e("stats-details");box.replaceChildren();if(!s||!s.turns){quotaText(box,"small","新增执行后记录实际用量；旧聊天不估算。","quota-meta");return}const denom=s.responseCount+s.warningCount+s.failureCount;quotaText(box,"div","回合 "+s.turns+" · 无告警回复 "+s.responseCount+" · 告警 "+s.warningCount+" · 失败 "+s.failureCount+" · 停止 "+s.cancelledCount);quotaText(box,"small",denom?"无告警回复率 "+Math.round(s.responseCount*100/denom)+"%（不代表代码正确率）":"暂无已结束回合","quota-meta");quotaText(box,"div","实际 Tokens："+(s.totalTokens===null?"未知":s.totalTokens.toLocaleString())+" · 已报告 "+s.knownUsageTurns+"/"+s.turns+" 回合");quotaText(box,"small","累计 "+(s.durationMs/1000).toFixed(1)+" 秒；缓存输入包含在输入 Tokens 中。","quota-meta");for(const [name,m] of Object.entries(s.byModel))quotaText(box,"small",name+"： "+m.turns+" 回合，"+(m.totalTokens===null?"用量未知":m.totalTokens.toLocaleString()+" tokens"),"quota-meta")}function quotaText(parent,tag,text,cls){const el=document.createElement(tag);el.textContent=text;if(cls)el.className=cls;parent.appendChild(el);return el}function renderQuota(q){const box=e("quota-details");box.replaceChildren();e("quota-refresh").disabled=q.state==="loading";e("quota-guard").value=String(q.threshold??0);e("guard-status").textContent=q.decision?.state==="pause"?"已触发暂停保护":q.decision?.state==="warn"?"额度偏低":q.decision?.state==="unknown"?"额度状态未确认":"额度正常";const d=q.data;e("quota-summary").textContent=d?d.windows.map(w=>w.label+" "+w.remaining+"%").join(" · ")+(q.state==="error"?"（旧）":q.state==="loading"?"（刷新中）":""):q.state==="error"?"不可用":"读取中…";if(d){quotaText(box,"small",d.plan?"ChatGPT "+(d.plan==="plus"?"Plus":d.plan.toUpperCase()):"Codex 额度","quota-meta");for(const w of d.windows){const row=document.createElement("div");row.className="quota-row";box.appendChild(row);const line=document.createElement("div");line.className="quota-label";row.appendChild(line);quotaText(line,"span",w.label);quotaText(line,"strong",w.remaining+"% 剩余");const bar=document.createElement("progress");bar.max=100;bar.value=w.remaining;bar.setAttribute("aria-label",w.label+"剩余额度");row.appendChild(bar);quotaText(row,"small",w.resetsAt?"重置："+new Date(w.resetsAt*1000).toLocaleString("zh-CN",{hour12:false}):"重置时间：未知","quota-meta")}quotaText(box,"small","上次更新："+new Date(d.fetchedAt).toLocaleString("zh-CN",{hour12:false}),"quota-meta")}if(q.state==="loading")quotaText(box,"small","正在刷新…","quota-meta");else if(q.state==="error")quotaText(box,"small",d?"刷新失败，以上为上次数据":"暂时无法读取额度，请确认 Codex 已登录后重试。","quota-meta")}e("quota-refresh").onclick=()=>v.postMessage({type:"quota",force:true});e("quota-guard").onchange=()=>v.postMessage({type:"quota-guard",threshold:Number(e("quota-guard").value)});let activeChat=null,contextModel=null,chatSessionMode=null,chatSessionConfig=false,chatSessionSaving=null,chatBusy=false,chatPhase=\"idle\",lastOutcome=null,draftTimer=null;let confirmation=null,approvalRemembered=false;function renderApprovalState(remembered){approvalRemembered=!!remembered;e("approval-state").hidden=!remembered;e("approval-reset").hidden=!remembered;e("approval-reset").disabled=chatBusy}function openConfirmation(value){if(value.chatId!==activeChat)return;confirmation=value;e("confirm-title").textContent=value.title;e("confirm-details").textContent=value.details;e("confirm-remember").checked=false;e("confirm-remember").disabled=!value.allowRemember;e("confirm-remember-hint").textContent=value.allowRemember?"仅在本窗口、当前聊天和相同权限/目录有效；可恢复提醒。":"启用现有 Codex 配置/MCP 时始终需要确认。";e("confirm-approve").disabled=false;e("confirm-cancel").disabled=false;const dialog=e("confirm-dialog");if(!dialog.open)dialog.showModal();e("confirm-cancel").focus?.()}function closeConfirmation(token){if(!confirmation||confirmation.token!==token)return;confirmation=null;const dialog=e("confirm-dialog");if(dialog.open)dialog.close();e("confirm-remember").checked=false}function respondConfirmation(approved){if(!confirmation)return;const c=confirmation;e("confirm-approve").disabled=true;e("confirm-cancel").disabled=true;v.postMessage({type:"write-confirm-result",chatId:c.chatId,token:c.token,approved,remember:approved&&e("confirm-remember").checked&&!e("confirm-remember").disabled});}e("confirm-approve").onclick=()=>respondConfirmation(true);e("confirm-cancel").onclick=()=>respondConfirmation(false);e("confirm-dialog").oncancel=ev=>{ev.preventDefault();respondConfirmation(false)};e("approval-reset").onclick=()=>{if(activeChat&&!chatBusy)v.postMessage({type:"approval-reset",chatId:activeChat})};function chatPayload(){return {chatId:activeChat,draft:e("prompt").value,override:e("level").value,effortOverride:e("effort").value,mode:e("mode").value,useConfig:e("config").checked,tokenSaving:e("token-saving").checked}}function sendChat(type,extra){if(activeChat){clearTimeout(draftTimer);v.postMessage({type,...chatPayload(),...extra})}}function applyChatBusy(){for(const id of ["run","preview","chat-new","chat-delete","chat-list","prompt","level","effort","chat-find","chat-rename","template","token-saving"])e(id).disabled=chatBusy||!activeChat;e("stop").disabled=!chatBusy;renderContext(e,contextModel,chatBusy);e("approval-reset").disabled=chatBusy;e("mode").disabled=chatBusy||!activeChat;e("config").disabled=chatBusy||e("mode").value==="read-only"||!activeChat;updatePermissionHint();updatePrompt();updateRunState()}function renderChats(model){const c=model.active,changed=activeChat!==c.id;activeChat=c.id;contextModel=model.context||null;lastOutcome=c.lastOutcome||null;chatSessionMode=c.sessionMode||null;chatSessionConfig=!!c.sessionUseConfig;chatSessionSaving=c.sessionTokenSaving;const list=e("chat-list");list.replaceChildren();for(const x of model.chats){const option=document.createElement("option");option.value=x.id;option.textContent=x.title;list.appendChild(option)}list.value=c.id;if(changed||model.syncInput){clearTimeout(draftTimer);e("prompt").value=c.draft;e("level").value=c.override;e("effort").value=c.effortOverride||"auto";e("mode").value=c.mode;e("config").checked=c.useConfig;e("token-saving").checked=c.tokenSaving!==false}e("chat-info").textContent=c.hasSession?"已关联 Codex 会话 · 工作区已绑定":(c.locked?"工作区已绑定 · 下次建立会话":"新聊天 · 首次执行建立会话");transcript.render(c.messages,changed);renderReaderVisibility(!!model.readerOpen);renderApprovalState(!!model.approvalRemembered);renderStats(c.stats);applyChatBusy()}e("chat-new").onclick=()=>sendChat("chat-new",{});e("chat-delete").onclick=()=>sendChat("chat-delete",{});e("chat-find").onclick=()=>sendChat("chat-find",{});e("chat-rename").onclick=()=>sendChat("chat-rename",{});function renderReaderVisibility(open){const button=e("chat-reader");button.textContent=open?"收起对话":"展开对话";button.title=open?"关闭编辑区对话，恢复侧边栏":"在编辑区展开对话";button.setAttribute("aria-pressed",String(open));transcript.setVisible(e("chat-transcript"),!open);e("run-state").hidden=open}e("context-compact").onclick=()=>{if(activeChat&&!chatBusy&&contextModel?.canCompact)v.postMessage({type:"context-compact",chatId:activeChat})};e("chat-reader").onclick=()=>{if(activeChat)v.postMessage({type:"toggle-reader",chatId:activeChat})};e("chat-list").onchange=()=>sendChat("chat-select",{target:e("chat-list").value});function deferDraft(){clearTimeout(draftTimer);draftTimer=setTimeout(()=>sendChat("chat-draft",{}),500)}function updateRunState(){renderRunState(e("run-state"),chatPhase,chatBusy,lastOutcome)}function updatePermissionHint(){const mode=e("mode").value;if(contextModel){const changedPolicy=!!chatSessionMode&&(chatSessionMode!==mode||chatSessionConfig!==(mode!=="read-only"&&e("config").checked)||(chatSessionSaving!==null&&chatSessionSaving!==e("token-saving").checked));e("context-compact").disabled=chatBusy||!contextModel.canCompact||changedPolicy;}const changed=chatSessionMode&&(chatSessionMode!==mode||chatSessionConfig!==(mode!=="read-only"&&e("config").checked));e("permission-hint").textContent=(changed?"权限/MCP 已变更：下次创建安全隔离的会话，携带近期对话。":"权限可按回合切换，工作区不变。")+(mode==="workspace-write"?" 允许 Git 工作区已有未提交改动；修改前检查状态并确认，保留已有修改。":mode==="folder-write"?" 非 Git 无回退保护，先备份，修改前仍需确认；MCP 可选。":mode==="multi-write"?" 自动识别指令中的绝对路径和已打开工作区，允许 Git 未提交改动，统一确认；含空格的路径请加引号。无打开文件夹时可直接指定路径。":" 只读禁止启用已有配置/MCP 选项。")}function updatePrompt(){const p=e("prompt");e("prompt-count").textContent=p.value.length.toLocaleString()+"/50,000";for(const id of ["run","preview"])e(id).disabled=chatBusy||!activeChat||!p.value.trim()}function submit(id){if(chatBusy||!activeChat||!e("prompt").value.trim())return;clearTimeout(draftTimer);v.postMessage({type:id,...chatPayload(),prompt:e("prompt").value})}e("prompt").oninput=()=>{updatePrompt();deferDraft()};e("prompt").onkeydown=ev=>{if(ev.key==="Enter"&&(ev.ctrlKey||ev.metaKey)&&!ev.isComposing&&!ev.repeat){ev.preventDefault();submit("run")}};const templates={explain:"请理解当前代码，说明职责、输入输出、主要控制流程及依赖。先只读分析。",review:"请审查当前代码，指出可复现的问题、风险、具体文件位置和建议。不要直接修改。",debug:"请定位问题根因，先收集证据，再提出最小修复与验证步骤。问题描述：",test:"请分析关键边界条件，设计对应测试用例和预期结果。目标：",compare:"请比较相关代码或 Git 差异，列出行为变化、兼容性影响和验证建议。"};e("template").onchange=()=>{const t=e("template"),p=e("prompt"),s=templates[t.value];if(s&&!chatBusy){p.value=(p.value.trimEnd()?p.value.trimEnd()+"\\n\\n":"")+s;updatePrompt();deferDraft();p.focus?.()}t.value=""};e("token-saving").onchange=()=>{renderApprovalState(false);sendChat("chat-draft",{});updatePermissionHint()};e("level").onchange=deferDraft;e("effort").onchange=deferDraft;e("config").onchange=()=>{updatePermissionHint();renderApprovalState(false);sendChat("chat-draft",{})};for(const id of ["preview","run"])e(id).onclick=()=>submit(id);for(const id of ["stop","search","review","log"])e(id).onclick=()=>v.postMessage({type:id});e("mode").onchange=()=>{if(e("mode").value==="read-only")e("config").checked=false;applyChatBusy();renderApprovalState(false);sendChat("chat-draft",{})};window.addEventListener("message",m=>{const {type,value}=m.data;if(type==="quota")renderQuota(value);else if(type==="chats")renderChats(value);else if(type==="context"&&value.chatId===activeChat){contextModel=value.value;renderContext(e,contextModel,chatBusy)}else if(type==="write-confirm")openConfirmation(value);else if(type==="write-confirm-close")closeConfirmation(value.token);else if(type==="approval-state"&&value.chatId===activeChat)renderApprovalState(value.remembered);else if(type==="reader-visibility"&&value.chatId===activeChat)renderReaderVisibility(value.open===true);else if(type==="log-feedback")e("log-feedback").textContent=value;else if(type==="status"){e("status").textContent=value;e("log-feedback").textContent="";}else if(type==="phase"){chatPhase=value;updateRunState()}else if(type==="busy"){chatBusy=value;applyChatBusy()}});applyChatBusy();v.postMessage({type:"quota",force:false});v.postMessage({type:"chats-init"});</script></body></html>';
}
function activate(context){
 const output=vscode.window.createOutputChannel('Codex Task Router');output.appendLine('Codex Task Router 执行日志：本窗口尚未执行任务。执行或预览后在此显示模型、命令状态与结果。');const panel=new Panel(output,context.workspaceState);
 context.subscriptions.push(output,panel,vscode.window.registerWebviewViewProvider('codexTaskRouter.panel',panel,{webviewOptions:{retainContextWhenHidden:true}}),
 vscode.commands.registerCommand('codexTaskRouter.open',()=>vscode.commands.executeCommand('codexTaskRouter.panel.focus')),
 vscode.commands.registerCommand('codexTaskRouter.review',()=>vscode.commands.executeCommand('workbench.view.scm')),
 vscode.commands.registerCommand('codexTaskRouter.log',()=>panel.openExecutionLog()));
}
module.exports={activate,deactivate(){}};
