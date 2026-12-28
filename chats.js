'use strict';
const {randomUUID}=require('node:crypto');
const {normalizeRun,summarizeRuns}=require('./analytics');
const isUuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const modes=['read-only','workspace-write','folder-write','multi-write'],overrides=['auto','quick','standard','complex'],efforts=['auto','low','medium','high','xhigh'];
function copy(x){return JSON.parse(JSON.stringify(x));}
function defaults(){return {id:randomUUID(),title:'新聊天',customTitle:false,draft:'',override:'auto',effortOverride:'auto',mode:'read-only',useConfig:false,tokenSaving:true,sessionTokenSaving:null,sessionId:null,sessionMode:null,sessionUseConfig:false,root:null,messages:[],runs:[],updatedAt:Date.now()};}
class ChatStore{
 constructor(saved){
  this.chats=[];
  if(saved?.version===1&&Array.isArray(saved.chats)){
   const seen=new Set();
   for(const raw of saved.chats){
    if(!raw||!isUuid(raw.id)||seen.has(raw.id))continue;seen.add(raw.id);
    const c={...defaults(),id:raw.id,title:typeof raw.title==='string'?raw.title:'新聊天',customTitle:raw.customTitle===true,draft:typeof raw.draft==='string'?raw.draft:'',override:overrides.includes(raw.override)?raw.override:'auto',effortOverride:efforts.includes(raw.effortOverride)?raw.effortOverride:'auto',mode:modes.includes(raw.mode)?raw.mode:'read-only',useConfig:modes.includes(raw.mode)&&raw.mode!=='read-only'&&raw.useConfig===true,tokenSaving:raw.tokenSaving!==false,sessionTokenSaving:typeof raw.sessionTokenSaving==='boolean'?raw.sessionTokenSaving:false,sessionId:raw.sessionMode==='multi-write'?null:raw.sessionMode==='folder-write'?(isUuid(raw.folderSessionId)?raw.folderSessionId:null):(isUuid(raw.sessionId)?raw.sessionId:null),root:typeof raw.root==='string'&&raw.root?raw.root:null,messages:Array.isArray(raw.messages)?raw.messages.filter(m=>m&&['user','assistant','system'].includes(m.role)&&typeof m.text==='string').map(m=>({role:m.role,text:m.text,model:typeof m.model==='string'?m.model:undefined,effort:efforts.includes(m.effort)&&m.effort!=='auto'?m.effort:undefined})):[],updatedAt:Number.isFinite(raw.updatedAt)?raw.updatedAt:Date.now()};
    if(Array.isArray(raw.runs))for(const run of raw.runs){try{c.runs.push(normalizeRun(run))}catch{}}
    // Migrate legacy state: before 0.4.1 the draft policy was locked to the session.
    if(modes.includes(raw.selectedMode)){c.mode=raw.selectedMode;c.useConfig=c.mode!=='read-only'&&raw.selectedUseConfig===true;}
    const oldPolicy=!Object.hasOwn(raw,'sessionMode');
    const priorMode=oldPolicy?raw.mode:raw.sessionMode;
    const priorConfig=oldPolicy?raw.useConfig:raw.sessionUseConfig;
    if(c.sessionId&&c.root&&modes.includes(priorMode)&&(oldPolicy||typeof priorConfig==='boolean')&&(priorMode!=='read-only'||priorConfig!==true)){
     c.sessionMode=priorMode;c.sessionUseConfig=priorMode!=='read-only'&&priorConfig===true;
    }
    // Never resume a session without both its original workspace and known security policy.
    if(c.sessionId&&(!c.root||!c.sessionMode)){c.sessionId=null;c.messages.push({role:'system',text:'会话缺少原工作区或已知权限绑定，不能自动恢复。'});}
    this.chats.push(c);
   }
  }
  if(!this.chats.length)this.chats.push(defaults());
  this.activeId=this.chats.some(c=>c.id===saved?.activeId)?saved.activeId:this.chats[0].id;
 }
 get active(){return this.get(this.activeId);}
 get(id){const c=this.chats.find(c=>c.id===id);if(!c)throw Error('聊天不存在');return c;}
 create(){const c=defaults();this.chats.unshift(c);this.activeId=c.id;return c;}
 rename(id,title){const c=this.get(id);if(typeof title!=='string'||!title.trim()||title.trim().length>80)throw Error('请输入 1–80 字符的聊天名称');c.title=title.trim().replace(/\s+/g,' ');c.customTitle=true;c.updatedAt=Date.now();return c;}
 select(id){this.get(id);this.activeId=id;return this.active;}
 remove(id){this.get(id);this.chats=this.chats.filter(c=>c.id!==id);if(!this.chats.length)this.create();else if(this.activeId===id)this.activeId=this.chats[0].id;return this.active;}
 setDraft(id,{draft,override,effortOverride,mode,useConfig,tokenSaving}={}){
  const c=this.get(id);if(typeof draft==='string')c.draft=draft.slice(0,50000);
  if(overrides.includes(override))c.override=override;
  if(efforts.includes(effortOverride))c.effortOverride=effortOverride;
  if(modes.includes(mode)){c.mode=mode;c.useConfig=mode!=='read-only'&&useConfig===true;}
  if(typeof tokenSaving==='boolean')c.tokenSaving=tokenSaving;
  return c;
 }
 bind(id,root,mode,useConfig,tokenSaving){
  const c=this.get(id);const saving=typeof tokenSaving==='boolean'?tokenSaving:c.tokenSaving;
  if(typeof root!=='string'||!root||!modes.includes(mode)||(mode==='read-only'&&useConfig))throw Error('无效的聊天权限或工作区');
  if(c.root&&c.root!==root)throw Error('聊天已绑定原工作区，请打开原目录或新建聊天');
  // Changing policy only on an approved run, never on draft changes or preview.
  // A fresh Codex session avoids inheriting tools or configuration from the old policy.
  if(c.sessionId&&(mode==='multi-write'||c.sessionMode!==mode||c.sessionUseConfig!==Boolean(useConfig)||c.sessionTokenSaving!==saving))c.sessionId=null;
  c.root=root;c.mode=mode;c.useConfig=Boolean(useConfig);c.sessionMode=mode;c.sessionUseConfig=Boolean(useConfig);c.tokenSaving=saving;c.sessionTokenSaving=saving;return c;
 }
 attachSession(id,sessionId){
  if(!isUuid(sessionId))throw Error('无效的 Codex 会话 ID');
  const c=this.get(id);if(!c.root||!modes.includes(c.sessionMode))throw Error('会话缺少已绑定的工作区或权限');if(c.sessionId&&c.sessionId.toLowerCase()!==sessionId.toLowerCase())throw Error('Codex 返回了不同会话，已停止');
  c.sessionId=sessionId;return c;
 }
 begin(id,text){if(typeof text!=='string'||!text.trim())throw Error('请输入指令');const c=this.get(id);if(!c.customTitle&&!c.messages.some(m=>m.role==='user'))c.title=text.trim().replace(/\s+/g,' ').slice(0,36);c.draft='';return this.add(id,'user',text);}
 add(id,role,text,model,effort){if(!['user','assistant','system'].includes(role)||typeof text!=='string')throw Error('无效消息');const c=this.get(id);c.messages.push({role,text,...(typeof model==='string'?{model}:{}),...(efforts.includes(effort)&&effort!=='auto'?{effort}:{})});c.updatedAt=Date.now();return c;}
 recordRun(id,run){const c=this.get(id);c.runs.push(normalizeRun(run));c.updatedAt=Date.now();return c;}
 // Persist legacy mode fields as the security policy of the saved session. A rollback
 // to an older extension cannot inadvertently resume the UUID with a pending policy.
 snapshot(){return copy({version:1,activeId:this.activeId,chats:this.chats.map(c=>({...c,selectedMode:c.mode,selectedUseConfig:c.useConfig,sessionId:['folder-write','multi-write'].includes(c.sessionMode)?null:c.sessionId,folderSessionId:c.sessionMode==='folder-write'?c.sessionId:null,mode:c.sessionId?c.sessionMode:c.mode,useConfig:c.sessionId?c.sessionUseConfig:c.useConfig}))});}
 view(syncInput=false){
  const c=this.active;
  return copy({chats:this.chats.map(x=>({id:x.id,title:x.title,updatedAt:x.updatedAt})),active:{id:c.id,title:c.title,draft:c.draft,override:c.override,effortOverride:c.effortOverride,mode:c.mode,useConfig:c.useConfig,tokenSaving:c.tokenSaving,sessionTokenSaving:c.sessionTokenSaving,locked:!!c.root,hasSession:!!c.sessionId,sessionMode:c.sessionId?c.sessionMode:null,sessionUseConfig:c.sessionId?c.sessionUseConfig:false,messages:c.messages,lastOutcome:c.runs.at(-1)?.outcome||null,stats:summarizeRuns(c.runs)},syncInput});
 }
}
// Recent, bounded transcript, only when starting a new native session.
function historyForFreshSession(messages){
 const rows=[];
 for(const m of messages.slice().reverse()){
  if(!['user','assistant'].includes(m.role)||typeof m.text!=='string')continue;
  const entry={role:m.role,text:m.text.length>3000?m.text.slice(0,3000)+'…（已截取）':m.text};
  if(JSON.stringify([entry,...rows]).length>12000)break;
  rows.unshift(entry);if(rows.length>=12)break;
 }
 return rows.length?JSON.stringify(rows):'';
}
module.exports={ChatStore,isUuid,historyForFreshSession};
