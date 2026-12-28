'use strict';
function parseMarkdown(text){
 const lines=String(text).replace(/\r\n/g,'\n').split('\n'),out=[];let fence=null,buf=[];
 for(const line of lines){
  if(fence!==null){if(/^\s*\x60{3,}\s*$/.test(line)){out.push({kind:'code',lang:fence,text:buf.join('\n')});fence=null;buf=[];}else buf.push(line);continue;}
  const f=line.match(/^\s*\x60{3,}([\w+.-]*)\s*$/);if(f){fence=f[1];continue;}
  const h=line.match(/^(#{1,6})\s+(.*)$/);if(h){out.push({kind:'heading',level:h[1].length,text:h[2]});continue;}
  const l=line.match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/);if(l){out.push({kind:'list',text:l[1]});continue;}
  if(line.startsWith('> ')){out.push({kind:'quote',text:line.slice(2)});continue;}
  out.push({kind:'text',text:line});
 }
 if(fence!==null)out.push({kind:'code',lang:fence,text:buf.join('\n')});return out;
}
function tokenizeCode(source,lang){
 const known=/^(py|python|c|cpp|c\+\+|h|java|js|javascript|ts|typescript|json|yaml|yml|bash|sh|powershell|ps1|matlab|m)$/i;
 if(!known.test(lang)||source.length>150000)return [{kind:'plain',text:source}];
 const keys=new Set('def class import from return if else elif for while in not and or try except finally with as yield raise pass break continue True False None int float bool void char double long short unsigned signed const static struct enum typedef union switch case default sizeof include public private protected new delete using namespace template auto bool nullptr true false null let var function async await throw catch export interface type extends implements const require module end function elseif otherwise switch case persistent global'.split(' '));
 const re=/(\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;let last=0,out=[];
 for(const m of source.matchAll(re)){if(m.index>last)out.push({kind:'plain',text:source.slice(last,m.index)});const x=m[0];let kind='plain';if(/^\/\/|^\/\*|^#/.test(x))kind='comment';else if(/^["']/.test(x))kind='string';else if(/^\d/.test(x))kind='number';else if(keys.has(x))kind='keyword';out.push({kind,text:x});last=m.index+x.length;}
 if(last<source.length)out.push({kind:'plain',text:source.slice(last)});return out;
}
function inlineMarkdown(parent,text){
 const re=/(\x60[^\x60]+\x60|\*\*[^*]+\*\*)/g;let pos=0;
 const append=(tag,t)=>{const e=document.createElement(tag);e.textContent=t;parent.appendChild(e)};
 for(const m of text.matchAll(re)){if(m.index>pos)append('span',text.slice(pos,m.index));append(m[0].startsWith('**')?'strong':'code',m[0].startsWith('**')?m[0].slice(2,-2):m[0].slice(1,-1));pos=m.index+m[0].length;}
 if(pos===0){parent.textContent=text;return;}if(pos<text.length)append('span',text.slice(pos));
}
function renderMarkdown(parent,text,copy){
 const blocks=parseMarkdown(text);
 if(blocks.length===1&&blocks[0].kind==='text'&&!/\x60|\*\*/.test(text)){parent.textContent=text;return;}
 for(const b of blocks){
  if(b.kind==='code'){const box=document.createElement('div');box.className='md-code-box';const head=document.createElement('div');head.className='md-code-head';const name=document.createElement('span');name.textContent=b.lang||'代码';head.appendChild(name);if(copy){const btn=document.createElement('button');btn.textContent='复制';btn.onclick=()=>copy(b.text);head.appendChild(btn);}box.appendChild(head);const pre=document.createElement('pre');pre.className='md-pre';const code=document.createElement('code');for(const t of tokenizeCode(b.text,b.lang)){const sp=document.createElement('span');sp.className='tok-'+t.kind;sp.textContent=t.text;code.appendChild(sp);}pre.appendChild(code);box.appendChild(pre);parent.appendChild(box);}
  else{const el=document.createElement(b.kind==='heading'?'h'+Math.min(6,b.level):b.kind==='quote'?'blockquote':'div');el.className='md-'+b.kind;inlineMarkdown(el,(b.kind==='list'?'• ':'')+b.text);if(b.text==='')el.className+=' md-empty';parent.appendChild(el);}
 }
}
function browserSource(){return [parseMarkdown,tokenizeCode,inlineMarkdown,renderMarkdown].map(f=>f.toString()).join('\n')+'\n';}
const CSS='.md-text,.md-list{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.5}.md-empty{height:0.55em}.md-heading{margin:10px 0 5px}.md-quote{border-left:3px solid var(--vscode-textBlockQuote-border);padding-left:8px;margin:4px 0;color:var(--vscode-descriptionForeground)}.md-code-box{border:1px solid var(--vscode-panel-border);border-radius:5px;overflow:hidden;margin:8px 0}.md-code-head{display:flex;justify-content:space-between;align-items:center;padding:3px 8px;background:var(--vscode-editorWidget-background);font-size:11px}.md-pre{white-space:pre!important;overflow:auto;max-height:420px;background:var(--vscode-textCodeBlock-background);margin:0;padding:9px;font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);border:0}.tok-keyword{color:var(--vscode-symbolIcon-keywordForeground,#569cd6)}.tok-string{color:var(--vscode-symbolIcon-stringForeground,#ce9178)}.tok-number{color:var(--vscode-symbolIcon-numberForeground,#b5cea8)}.tok-comment{color:var(--vscode-descriptionForeground);font-style:italic}code{font-family:var(--vscode-editor-font-family)}';
module.exports={parseMarkdown,tokenizeCode,browserSource,CSS};
