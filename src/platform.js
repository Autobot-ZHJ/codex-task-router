'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const linux=process.platform==='linux';
function executable(file,platform=process.platform){
 if(typeof file!=='string'||!path.isAbsolute(file))return false;
 if(platform==='win32'&&path.extname(file).toLowerCase()!=='.exe')return false;
 try{fs.accessSync(file,fs.constants.X_OK);return fs.statSync(file).isFile()}catch{return false}
}
function linuxTool(name){
 const dirs=[path.join(os.homedir(),'.local','bin'),'/usr/local/bin','/usr/bin'];
 return dirs.map(dir=>path.join(dir,name)).find(file=>executable(file))||'';
}
function protectedDir(dir){
 return dir==='/'||/^\/(?:etc|usr|bin|sbin|boot|dev|proc|sys|run|lib\d*|root)(?:\/|$)/.test(dir)
  || /^\/(?:tmp|var|opt|mnt|media|srv|home)$/.test(dir);
}
const server=path.join(os.homedir(),...(linux?['.local','share']:['AppData','Local','Programs']),'ContextMode','node_modules','context-mode','server.mjs');
module.exports={linux,linuxTool,executable,protectedDir,server};
