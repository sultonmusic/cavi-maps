// Light, dark or «as the phone»: kept on this device and applied as data-theme on <html>.
// In the dark theme the map is dimmed to a night palette too (app/ui.css).
export type Theme='light'|'dark'|'auto';
const KEY='cavi:theme';
const listeners=new Set<()=>void>();

export function readTheme():Theme{
 try{const v=localStorage.getItem(KEY);return v==='dark'||v==='light'?v:'auto'}catch{return 'auto'}
}
function systemDark(){try{return matchMedia('(prefers-color-scheme: dark)').matches}catch{return false}}
export function applyTheme(theme:Theme=readTheme()){
 if(typeof document==='undefined')return;
 const dark=theme==='dark'||(theme==='auto'&&systemDark());
 document.documentElement.dataset.theme=dark?'dark':'light';
 const meta=document.querySelector('meta[name=theme-color]');
 if(meta)meta.setAttribute('content',dark?'#17181b':'#ffffff');
}
export function writeTheme(theme:Theme){
 try{localStorage.setItem(KEY,theme)}catch{}
 applyTheme(theme);listeners.forEach(f=>f());
}
export function onThemeChange(f:()=>void){listeners.add(f);return()=>{listeners.delete(f)}}
export const THEME_LABELS:Record<Theme,string>={light:'Светлая тема',dark:'Тёмная тема',auto:'Как в системе'};

// Larger text for those who asked for it: kept on this device, applied as data-text on <html>.
export type TextSize='normal'|'large';
const TEXT_KEY='cavi:text';
export function readTextSize():TextSize{try{return localStorage.getItem(TEXT_KEY)==='large'?'large':'normal'}catch{return 'normal'}}
export function applyTextSize(size:TextSize=readTextSize()){if(typeof document!=='undefined')document.documentElement.dataset.text=size}
export function writeTextSize(size:TextSize){try{localStorage.setItem(TEXT_KEY,size)}catch{}applyTextSize(size);listeners.forEach(f=>f())}

if(typeof window!=='undefined'){
 applyTheme();applyTextSize();
 try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(readTheme()==='auto')applyTheme('auto')})}catch{}
}
