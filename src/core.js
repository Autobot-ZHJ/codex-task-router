'use strict';
const {StringDecoder}=require('node:string_decoder');
const path=require('node:path');
const tokenSaver=require('./token-saver');
const EFFORTS=Object.freeze(['low','medium','high','xhigh']);
const MODELS=Object.freeze({quick:['gpt-6-luna','low'],standard:['gpt-6.2-sol','medium'],complex:['gpt-6.3-astra','high']});
function pathKey(p){const normalized=path.resolve(p);return process.platform==='win32'?normalized.toLowerCase():normalized;}
function containsPath(a,b){const rel=path.relative(pathKey(a),pathKey(b));return !rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel));}
function validateExtraDirs(root,dirs){
 if(!Array.isArray(dirs)||dirs.length>12)throw Error('最多识别 12 个额外目录');
 const all=[root];for(const dir of dirs){
  if(typeof dir!=='string'||!path.isAbsolute(dir)||dir.includes('\0')||pathKey(dir)===pathKey(path.parse(dir).root))throw Error('必须选择具体的绝对文件夹，不能选择磁盘根目录');
  if(containsPath(root,dir)||all.slice(1).some(p=>containsPath(p,dir)||containsPath(dir,p)))throw Error('额外目录不能重复、包含或位于已授权目录内');
  all.push(dir);
 }
 return dirs;
}
// Only parse literal local absolute paths from the current user instruction.
// A path with spaces or punctuation must be quoted.
function extractAbsolutePaths(text,platform=process.platform){
 if(typeof text!=='string')return [];
 const re=platform==='linux'
  ? /["'\x60\u201c\u2018](\/(?!\/)[^"'\x60\u201d\u2019\r\n]*)["'\x60\u201d\u2019]|(?:^|[\s(=\uff0c\u3002\uff1b\uff1a])(?:\/(?!\/))([^\s"'\x60<>|,;:\uff0c\u3002\uff1b\uff1a\uff01\uff1f\u3001()\[\]{}\u201c\u201d\u2018\u2019]+|(?=\s|$))/gu
  : /["'\x60“”‘’]([A-Za-z]:[\\/][^"'\x60“”‘’\r\n]+)["'\x60“”‘’]|([A-Za-z]:[\\/][^\s"'\x60<>|,;:，。；：？！、（）()\[\]{}“”‘’]*)/g;
 return [...new Set(Array.from(text.matchAll(re),m=>m[1]||(platform==='linux'?'/'+m[2]:m[2])))];
}
function args(route,mode,root,useConfig=false,extraDirs=[],saverSpec=null){
 if(!route || !Object.hasOwn(MODELS,route.level)||MODELS[route.level][0]!==route.model||!EFFORTS.includes(route.effort))throw Error('模型或推理强度不在 OpenAI 白名单');
 if(!['read-only','workspace-write','folder-write','multi-write'].includes(mode))throw Error('不安全的模式');
 if(typeof root!=='string'||!root)throw Error('无工作区');
 if(useConfig&&mode==='read-only')throw Error('只读任务不能启用额外 MCP 配置');
 if(mode==='multi-write')validateExtraDirs(root,extraDirs);else if(!Array.isArray(extraDirs)||extraDirs.length)throw Error('额外目录只允许在多目录读写模式下使用');
 const a=['-a','never','exec','--json','--ephemeral','--no-subagents','--color','never','--sandbox',mode==='read-only'?'read-only':'workspace-write','-C',root,'--model',route.model,'-c','model_provider="openai"','-c','model_reasoning_effort="'+route.effort+'"','-c','sandbox_workspace_write.network_access=false'];
 if(!useConfig){a.push('--ignore-user-config');if(process.platform==='win32')a.push('-c','windows.sandbox="elevated"');}
 if(mode!=='workspace-write')a.push('--skip-git-repo-check');
 for(const dir of extraDirs)a.push('--add-dir',dir);
 a.push(...tokenSaver.args(saverSpec));a.push('-');return a;
}
function safeEnv(env=process.env){
 const clean={};
 for(const [k,v] of Object.entries(env))if(!/^(OPENAI_API_KEY|OPENAI_BASE_URL|OPENAI_API_BASE|CHATGPT_BASE_URL|CODEX_API_KEY|CHATANYWHERE_API_KEY)$/i.test(k)&&k.toUpperCase()!=='PYTHONUTF8')clean[k]=v;
 clean.PYTHONUTF8='1';return clean;
}
function jsonLines(onEvent,onInvalid=()=>{}){
 let tail='';const decoder=new StringDecoder('utf8');
 function line(s){if(!s.trim())return;let data;try{data=JSON.parse(s)}catch{onInvalid(s);return}onEvent(data)}
 function consume(s){tail+=s;const parts=tail.split('\n');tail=parts.pop();for(const l of parts)line(l.replace(/\r$/,''));}
 return {push(chunk){consume(typeof chunk==='string'?chunk:decoder.write(chunk));},end(){consume(decoder.end());if(tail)line(tail);tail='';}};
}
function outcome({code,completed,finalText,failed,failedCommand}){if(code!==0||!completed||!finalText||failed)return 'failure';return failedCommand?'warning':'response';}
function chatArgs(route,mode,root,useConfig=false,sessionId=null,extraDirs=[],saverSpec=null){
 if(mode==='multi-write'&&sessionId!==null)throw Error('多目录模式每轮独立授权，不恢复旧原生会话');
 if(sessionId!==null&&!require('./chats').isUuid(sessionId))throw Error('无效的 Codex 会话 ID');
 const a=args(route,mode,root,useConfig,extraDirs,saverSpec).filter(x=>x!=='--ephemeral'&&(!sessionId||x!=='--no-subagents'));
 if(sessionId){a.pop();a.push('resume',sessionId,'-');}
 return a;
}
module.exports={pathKey,args,chatArgs,safeEnv,jsonLines,outcome,validateExtraDirs,containsPath,extractAbsolutePaths};
