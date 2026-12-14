'use client';
// The photographs on a place's card: the first one stands there, the others follow with a swipe.
import {useRef,useState} from 'react';

export default function PhotoSlider({photos,alt}:{photos:{id:string;src:string}[];alt:string}){
 const [at,setAt]=useState(0),strip=useRef<HTMLDivElement>(null);
 const show=(index:number)=>strip.current?.scrollTo({left:index*strip.current.clientWidth,behavior:'smooth'});
 return <div className="cv-city-photo cv-slider">
  <div className="cv-slides" ref={strip} onScroll={event=>{const el=event.currentTarget;if(el.clientWidth)setAt(Math.round(el.scrollLeft/el.clientWidth))}}>
   {photos.map(photo=><img key={photo.id} src={photo.src} alt={alt} draggable={false}/>)}
  </div>
  {photos.length>1&&<div className="cv-dots">{photos.map((photo,index)=><button type="button" key={photo.id} className={index===at?'on':''} aria-label={`Фото ${index+1} из ${photos.length}`} aria-current={index===at||undefined} onClick={()=>show(index)}/>)}</div>}
 </div>;
}
