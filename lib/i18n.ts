// The interface language: Russian (the source, and the default), English or Tajik. The components
// are written in Russian; for another language this translates what they put on screen (text,
// placeholders, labels) with lib/i18n-dict.mjs, and keeps doing so as the screen changes.
// Switching reloads the page, so Russian is always exactly what the components wrote.
import {LINES} from './i18n-dict.mjs';

export type Lang='ru'|'en'|'tg';
export const LANGS:[Lang,string][]=[['ru','Русский'],['en','English'],['tg','Тоҷикӣ']];
const KEY='cavi:lang';

export function readLang():Lang{try{const v=localStorage.getItem(KEY);return v==='en'||v==='tg'?v:'ru'}catch{return 'ru'}}
export function writeLang(lang:Lang){if(lang===readLang())return;try{localStorage.setItem(KEY,lang)}catch{}location.reload()}

const exact=new Map<string,string>();
const patterns:{re:RegExp;to:string;order:number[]}[]=[];
function load(column:1|2){
 for(const line of LINES.split('\n')){
  const cells=line.split('|');
  if(cells.length!==3)continue;
  const [ru,to]=[cells[0],cells[column]];
  if(!ru.includes('{0}')){exact.set(ru,to);continue}
  const order:number[]=[];
  const source=ru.split(/(\{\d\})/).map(part=>{const m=/^\{(\d)\}$/.exec(part);if(m){order.push(+m[1]);return '(.+?)'}return part.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')}).join('');
  patterns.push({re:new RegExp('^'+source+'$'),to,order});
 }
 // The most literal pattern wins: «{0} ч {1} мин» before «{0} мин».
 patterns.sort((a,b)=>b.re.source.length-a.re.source.length);
}

/** One Russian interface string in the chosen language; anything unknown comes back unchanged. */
export function tr(text:string):string{
 if(!exact.size)return text;
 const [,lead,core,tail]=/^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;
 if(!core||!/[А-Яа-яЁё]/.test(core))return text;
 const known=exact.get(core.replace(/\s+/g,' '));
 if(known!==undefined)return lead+known+tail;
 if(core.includes(' · ')){const parts=core.split(' · '),done=parts.map(tr);if(done.some((p,i)=>p!==parts[i]))return lead+done.join(' · ')+tail}
 for(const {re,to,order} of patterns){
  const m=re.exec(core);if(!m)continue;
  const values:string[]=[];order.forEach((n,i)=>values[n]=tr(m[i+1]));
  return lead+to.replace(/\{(\d)\}/g,(_,n)=>values[+n]??'')+tail;
 }
 return text;
}

const ATTRIBUTES=['placeholder','aria-label','title'];
function translate(node:Node){
 if(node.nodeType===Node.TEXT_NODE){const value=node.nodeValue??'',next=tr(value);if(next!==value)node.nodeValue=next;return}
 if(!(node instanceof Element)||node.closest('[data-keep],script,style,canvas'))return;
 for(const name of ATTRIBUTES){const value=node.getAttribute(name);if(value){const next=tr(value);if(next!==value)node.setAttribute(name,next)}}
 node.childNodes.forEach(translate);
}

if(typeof document!=='undefined'){
 const lang=readLang();
 document.documentElement.lang=lang;
 if(lang!=='ru'){
  load(lang==='en'?1:2);
  const confirm=window.confirm.bind(window);window.confirm=message=>confirm(tr(message??''));
  new MutationObserver(records=>{
   for(const record of records){
    if(record.type==='childList')record.addedNodes.forEach(translate);
    else translate(record.target);
   }
  }).observe(document.documentElement,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:ATTRIBUTES});
  translate(document.documentElement);
 }
}
