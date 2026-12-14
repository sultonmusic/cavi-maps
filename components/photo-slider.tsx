'use client';
// The photographs on a place's card: the first one stands there, the others follow with a swipe.
// A tap opens the same strip over the whole screen.
import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {useBackLayer} from '@/lib/back';

export type SlidePhoto={id:string;src:string;credit?:ReactNode};

function Strip({photos,alt,start=0,onPick}:{photos:SlidePhoto[];alt:string;start?:number;onPick?:(index:number)=>void}){
 const [at,setAt]=useState(start),strip=useRef<HTMLDivElement>(null);
 useEffect(()=>{const el=strip.current;if(el)el.scrollLeft=start*el.clientWidth},[]);
 const show=(index:number)=>strip.current?.scrollTo({left:index*strip.current.clientWidth,behavior:'smooth'});
 const credit=photos[at]?.credit;
 return <>
  <div className="cv-slides" ref={strip} onScroll={event=>{const el=event.currentTarget;if(el.clientWidth)setAt(Math.round(el.scrollLeft/el.clientWidth))}}>
   {photos.map((photo,index)=><img key={photo.id} src={photo.src} alt={alt} draggable={false} onClick={()=>onPick?.(index)} onError={event=>{if(photos.length===1){const box=event.currentTarget.closest('figure');if(box)box.hidden=true}}}/>)}
  </div>
  {photos.length>1&&<div className="cv-dots">{photos.map((photo,index)=><button type="button" key={photo.id} className={index===at?'on':''} aria-label={`Фото ${index+1} из ${photos.length}`} aria-current={index===at||undefined} onClick={()=>show(index)}/>)}</div>}
  {credit&&<figcaption>{credit}</figcaption>}
 </>;
}

function Viewer({photos,alt,start,close}:{photos:SlidePhoto[];alt:string;start:number;close:()=>void}){
 useBackLayer(true,close);
 return createPortal(<figure className="cv-viewer" role="dialog" aria-modal="true" aria-label={alt} onKeyDown={event=>{event.stopPropagation();if(event.key==='Escape')close()}}>
  <Strip photos={photos} alt={alt} start={start}/>
  <button type="button" autoFocus className="cv-viewer-close" aria-label="Закрыть фото" onClick={close}><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
 </figure>,document.body);
}

export default function PhotoSlider({photos,alt}:{photos:SlidePhoto[];alt:string}){
 const [open,setOpen]=useState<number|null>(null);
 return <figure className="cv-city-photo cv-slider">
  <Strip photos={photos} alt={alt} onPick={setOpen}/>
  {open!==null&&<Viewer photos={photos} alt={alt} start={open} close={()=>setOpen(null)}/>}
 </figure>;
}
