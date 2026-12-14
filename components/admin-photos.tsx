'use client';
// «Фото» in the control panel: find a place or a town, add pictures to its card, remove them.
import {useEffect,useMemo,useRef,useState} from 'react';
import {ChevronLeft,ImagePlus,MapPin,Search,Trash2} from 'lucide-react';
import {indexPlaces,searchPlaces,settlementPlaces,type SearchPlace} from '@/lib/place-search';
import {landmarkPlaces} from '@/lib/landmarks.mjs';
import {businessPlace} from '@/components/business-details';
import {siteUrl} from '@/lib/site-url';
import {CITIES} from '@/lib/cities.mjs';
import {districtPlace,type District} from '@/lib/map-places';
import type {AtlasLabel} from '@/lib/atlas-gl';
import type {Business} from '@/lib/live-store';
import {addPhoto,photoKey,removePhoto,shrinkPhoto,useAdminPhotos,type PlacePhoto} from '@/lib/place-photos';

export default function AdminPhotos({businesses,districts,labels,onShow}:{businesses:Business[];districts:District[];labels:AtlasLabel[];onShow:(lat:number,lon:number)=>void}){
 const [places,setPlaces]=useState<SearchPlace[]>([]),[text,setText]=useState(''),[place,setPlace]=useState<SearchPlace|null>(null);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState(''),[confirm,setConfirm]=useState('');
 const file=useRef<HTMLInputElement>(null);
 useEffect(()=>{let cancelled=false;fetch(siteUrl('/places.json')).then(r=>{if(!r.ok)throw Error();return r.json()}).then(data=>{if(!cancelled)setPlaces(data)}).catch(()=>{if(!cancelled)setError('Не удалось загрузить список мест')});return()=>{cancelled=true}},[]);
 // The same places the public map shows, so a photograph lands on the card a reader opens.
 const index=useMemo(()=>{
  const known=new Set(places.map(p=>p.id));
  const towns:SearchPlace[]=CITIES.slice(1).map(c=>({id:'city:'+c.name,lat:c.lat,lon:c.lon,tags:{name:c.name,'name:ru':c.name,alt_name:c.aliases.join(';'),'atlas:type':'city'}}));
  const townNames=new Set(towns.map(t=>t.tags.name));
  return indexPlaces([...towns,...places,...landmarkPlaces().filter((p:SearchPlace)=>!known.has(p.id)),...businesses.map(b=>businessPlace(b) as SearchPlace),
   ...districts.map(d=>districtPlace(d) as SearchPlace),...settlementPlaces(labels,known).filter(p=>!townNames.has(p.tags.name))].filter(p=>photoKey(p)));
 },[places,businesses,districts,labels]);
 const results=useMemo(()=>text.trim()?searchPlaces(index,{query:text,chip:'all',savedOnly:null,city:null,centre:{lat:40.6602,lon:70.3597}}).slice(0,30):[],[index,text]);
 const key=place?photoKey(place):'';
 const {photos,failed}=useAdminPhotos(key);
 const title=(p:SearchPlace)=>p.tags['name:ru']||p.tags.name||'Без названия';
 const about=(p:SearchPlace)=>p.tags['atlas:type']==='city'?'Город':[p.tags['addr:city'],p.tags['addr:street']].filter(Boolean).join(', ')||`${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
 function choose(p:SearchPlace|null){setPlace(p);setNotice('');setError('');setConfirm('');if(p)onShow(p.lat,p.lon)}
 async function upload(files:FileList|null){
  if(!place||!files?.length||busy)return;
  const list=[...files].slice(0,Math.max(0,8-photos.length));
  if(!list.length){setError('У места может быть не больше 8 фото. Удалите лишние.');return}
  setBusy(true);setError('');setNotice('');
  try{
   for(const picture of list)await addPhoto(key,title(place),await shrinkPhoto(picture));
   setNotice('Фото добавлено. Оно уже видно на карточке места.');
  }catch(cause){setError(cause instanceof Error&&!/permission|offline|unavailable/i.test(cause.message)?cause.message:'Не удалось сохранить фото. Проверьте соединение.')}
  finally{setBusy(false);if(file.current)file.current.value=''}
 }
 async function drop(photo:PlacePhoto){
  setBusy(true);setError('');setNotice('');
  try{await removePhoto(photo);setConfirm('');setNotice('Фото удалено')}catch{setError('Не удалось удалить фото')}finally{setBusy(false)}
 }
 const card=(photo:PlacePhoto)=><figure className="admin-photo" key={photo.id}><img src={photo.data} alt={photo.title}/><figcaption>
  {!place&&<strong>{photo.title}</strong>}
  {confirm===photo.id?<span className="admin-row"><button type="button" className="admin-button danger" disabled={busy} onClick={()=>drop(photo)}>Удалить фото</button><button type="button" className="admin-button" onClick={()=>setConfirm('')}>Отмена</button></span>
   :<button type="button" className="admin-button danger subtle" disabled={busy} onClick={()=>setConfirm(photo.id)}><Trash2 size={15}/>Удалить</button>}
 </figcaption></figure>;
 return <div className="admin-photos">
  {(error||failed)&&<p className="admin-message is-error" role="alert">{error||failed}</p>}
  {notice&&<p className="admin-message" role="status">{notice}</p>}
  {place?<>
   <button type="button" className="admin-back" onClick={()=>choose(null)}><ChevronLeft size={18}/>К поиску</button>
   <div className="admin-object-caption"><MapPin size={22}/><div><strong>{title(place)}</strong><small>{about(place)}</small></div></div>
   <input ref={file} type="file" accept="image/*" multiple hidden onChange={event=>upload(event.target.files)}/>
   <button type="button" className="admin-button primary" disabled={busy} onClick={()=>file.current?.click()}><ImagePlus size={18}/>{busy?'Загрузка…':'Загрузить фото'}</button>
   <p className="admin-help">Загружайте только свои снимки или те, которые разрешено публиковать. Фото уменьшается перед сохранением, не больше 8 на одно место.</p>
   {photos.length?photos.map(card):<p className="admin-help">У этого места пока нет фото.</p>}
  </>:<>
   <div className="admin-search"><Search size={18}/><input aria-label="Найти место" placeholder="Город, школа, магазин…" value={text} onChange={event=>setText(event.target.value)}/></div>
   {text.trim()?<div className="admin-list">{results.map(p=><button type="button" key={p.id} className="admin-list-item" onClick={()=>choose(p)}><MapPin size={18}/><span><strong>{title(p)}</strong><small>{about(p)}</small></span></button>)}
    {!results.length&&<p className="admin-help">Ничего не найдено</p>}</div>
   :<><p className="admin-help">Найдите место и добавьте к нему фото.</p>{photos.length>0&&<h2>Недавно загруженные</h2>}{photos.map(card)}</>}
  </>}
 </div>;
}
