// Light, dark or «as the phone»: kept on this device and applied as data-theme on <html>.
// Only the interface changes colour; the map itself keeps its own palette.
export type Theme='light'|'dark'|'auto';
const KEY='cavi:theme';
const listeners=new Set<()=>void>();

export function readTheme():Theme{
 try{const v=localStorage.getItem(KEY);return v==='dark'||v==='auto'?v:'light'}catch{return 'light'}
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

if(typeof window!=='undefined'){
 applyTheme();
 try{matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{if(readTheme()==='auto')applyTheme('auto')})}catch{}
}
