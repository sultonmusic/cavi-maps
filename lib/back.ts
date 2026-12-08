// «Назад» on the phone closes one thing at a time (a settings page, a card, the route), instead of
// leaving the app. Every open layer holds one browser history entry; going back closes the newest one.
// Works the same in the Android app (its WebView goes back through history) and in a browser.
import {useEffect,useRef} from 'react';

type Layer={close():void};
const layers:Layer[]=[];
/** History entries this module added and has not yet taken back. */
let depth=0;
/** Entries being removed by our own history.go(); its popstate is not a press of «Назад». */
let leaving:number|null=null;
let queued=false;
let url='';

/** The map calls this whenever it rewrites the address, so going back never restores an old one. */
export function keepUrl(href:string){url=href}

function sync(){
 queued=false;
 if(leaving!==null)return;
 while(depth<layers.length){history.pushState({cv:++depth},'',url||location.href)}
 if(depth>layers.length){leaving=layers.length;history.go(layers.length-depth)}
}
function plan(){if(!queued){queued=true;setTimeout(sync,0)}}

if(typeof window!=='undefined')window.addEventListener('popstate',event=>{
 if(leaving!==null){depth=leaving;leaving=null}
 else if(depth>0){depth--;layers.pop()?.close()}
 else return;
 event.stopImmediatePropagation();
 if(url)history.replaceState(history.state,'',url);
 plan();
},true);

/** While `active`, «Назад» calls `close` instead of leaving. The latest layer opened closes first. */
export function useBackLayer(active:boolean,close:()=>void){
 const latest=useRef(close);latest.current=close;
 useEffect(()=>{
  if(!active)return;
  const layer:Layer={close:()=>latest.current()};
  layers.push(layer);plan();
  return()=>{const i=layers.indexOf(layer);if(i>=0){layers.splice(i,1);plan()}};
 },[active]);
}
