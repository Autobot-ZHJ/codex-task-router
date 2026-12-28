'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
function detect(chatId,root,mode,extraDirs=[]){
 const platform=require('./platform'),base=path.join(os.homedir(),'AppData','Local','Programs');
 const rtk=platform.linux?platform.linuxTool('rtk'):path.join(base,'RTK','rtk.exe');
 const node=platform.linux?platform.linuxTool('node'):path.join(base,'AgentCliRender','node.exe');
 const server=platform.server,bridge=path.join(__dirname,'context-mode-bridge.js');
 const check=p=>{try{return fs.statSync(p).isFile()}catch{return false}};
 const result={rtk:check(rtk)?rtk:null};
 if(check(node)&&check(server)&&check(bridge)&&/^[0-9a-f-]{36}$/i.test(chatId)){
  const hash=crypto.createHash('sha256').update(JSON.stringify([root,mode,extraDirs])).digest('hex').slice(0,24);
  Object.assign(result,{node,server,bridge,cache:path.join(os.homedir(),'.codex','task-router-token-cache',chatId+'_'+hash)});
 }
 return result;
}
function args(s){
 if(!s?.node||!s.server||!s.bridge||!s.cache)return [];
 for(const p of [s.node,s.server,s.bridge,s.cache])if(!path.isAbsolute(p))throw Error('Invalid local token saver path');
 return ['-c','mcp_servers.router_context_mode.command='+JSON.stringify(s.node),'-c','mcp_servers.router_context_mode.args='+JSON.stringify([s.bridge,s.server,s.cache]),'-c','mcp_servers.router_context_mode.enabled_tools=["ctx_index","ctx_search"]','-c','mcp_servers.router_context_mode.default_tools_approval_mode="auto"','-c','mcp_servers.router_context_mode.tools.ctx_index.approval_mode="approve"'];
}
function instructions(s){
 if(!s)return '\n\nToken 节省模式：关闭；不要主动使用 Task Router 的 RTK 或受限 Context Mode。';
 const rows=['\n\nToken 节省模式：已启用。在原有权限和沙箱内执行，不得提升权限或访问无关文件。尽量定位相关函数，避免重复读取完整文件和长日志，回答准确简洁。'];
 if(s.rtk)rows.push('对已允许的 git status/diff/log、代码搜索、测试和编译日志，优先使用本地 RTK 对应子命令（'+(process.platform==='linux'?"'"+s.rtk.replaceAll("'","'\\''")+"'":'PowerShell: & '+JSON.stringify(s.rtk))+' git status 等）。保留错误和必要上下文，压缩不足时用原始命令核对；失败不要改变沙箱权限。');
 if(s.node&&s.server&&s.bridge&&s.cache)rows.push('本次可使用独立的 router_context_mode MCP：ctx_index 仅把已经获准读取、当前任务实际需要的文本索引到本聊天隔离缓存；ctx_search 检索该缓存，避免多轮反复读取。不要索引凭据、个人资料或不相关代码，不接受文件路径、URL 或命令执行。');
 return rows.join('\n');
}
module.exports={detect,args,instructions};
